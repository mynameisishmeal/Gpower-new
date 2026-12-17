import Sales from '@/models/Sales';
import Stock from '@/models/Stock';
import Product from '@/models/Product';
import Customer from '@/models/Customer';
import Credit from '@/models/Credit';
import { roundCurrency } from './dateUtils';

export interface SaleReversalResult {
  deletedCount: number;
  blockedByPaidCredit?: boolean;
  error?: string;
}

/**
 * Deletes matching Sales records while safely reversing stock quantities,
 * customer purchase totals, and unpaid linked credit records.
 */
export async function reverseAndDeleteSales(
  query: Record<string, unknown>
): Promise<SaleReversalResult> {
  const salesToDelete = await Sales.find(query).lean();
  if (salesToDelete.length === 0) {
    return { deletedCount: 0 };
  }

  const sharedIds = Array.from(
    new Set(salesToDelete.map((s) => s.sharedid).filter((id): id is string => Boolean(id)))
  );

  // Guard against silently deleting a sale whose linked credit already collected payments
  if (sharedIds.length > 0) {
    const paidCredits = await Credit.find({
      saleId: { $in: sharedIds },
      amountPaid: { $gt: 0 },
    })
      .select('saleId customerName amountPaid')
      .lean();

    if (paidCredits.length > 0) {
      return {
        deletedCount: 0,
        blockedByPaidCredit: true,
        error:
          'Cannot delete sale(s) with recorded credit payments. Adjust or settle the credit record first.',
      };
    }
  }

  // Group rows by sharedid so split-payment duplicates do not double-restore stock
  const bySharedId = new Map<string, typeof salesToDelete>();
  for (const row of salesToDelete) {
    const key = row.sharedid || String(row._id);
    const list = bySharedId.get(key) || [];
    list.push(row);
    bySharedId.set(key, list);
  }

  const stockRestores = new Map<string, number>();
  const productRestores = new Map<string, number>();
  const customerDeductions = new Map<string, number>();

  for (const [, rows] of bySharedId) {
    // Detect how many distinct payment methods split this sharedid transaction
    const distinctMethods = new Set(rows.map((r) => r.paymentmethod));
    const splitFactor = Math.max(1, distinctMethods.size);

    for (const row of rows) {
      const qty = parseFloat(String(row.productquantity)) || 0;
      const amount = parseFloat(String(row.producttotal)) || 0;

      if (row.customerId && amount > 0) {
        customerDeductions.set(
          row.customerId,
          roundCurrency((customerDeductions.get(row.customerId) || 0) + amount)
        );
      }

      if (qty > 0 && row.productname) {
        const effectiveQty = qty / splitFactor;
        if ((row.saletype || 'Cartons') === 'Cartons') {
          stockRestores.set(
            row.productname,
            roundCurrency((stockRestores.get(row.productname) || 0) + effectiveQty)
          );
        } else if (row.saletype === 'Kilos') {
          productRestores.set(
            row.productname,
            roundCurrency((productRestores.get(row.productname) || 0) + effectiveQty)
          );
        }
      }
    }
  }

  const idsToDelete = salesToDelete.map((s) => s._id);
  const deleteRes = await Sales.deleteMany({ _id: { $in: idsToDelete } });

  // Restore stock for deleted carton sales
  for (const [stockname, qty] of stockRestores) {
    if (qty > 0) {
      await Stock.findOneAndUpdate({ stockname }, { $inc: { stockquantity: qty } });
    }
  }

  // Restore product weight if kilo sales existed (create-kilo decrements productweight)
  for (const [productname, qty] of productRestores) {
    if (qty > 0) {
      await Product.findOneAndUpdate({ productname }, { $inc: { productweight: qty } });
    }
  }

  // Subtract from customer totalPurchases (clamped at 0)
  for (const [customerId, amount] of customerDeductions) {
    if (amount > 0) {
      const customer = await Customer.findById(customerId);
      if (customer) {
        customer.totalPurchases = Math.max(
          0,
          roundCurrency((customer.totalPurchases || 0) - amount)
        );
        await customer.save();
      }
    }
  }

  // Delete unpaid linked credit records for fully removed sharedIds
  if (sharedIds.length > 0) {
    for (const sid of sharedIds) {
      const remainingRows = await Sales.countDocuments({ sharedid: sid });
      if (remainingRows === 0) {
        await Credit.deleteMany({ saleId: sid, amountPaid: 0 });
      }
    }
  }

  return { deletedCount: deleteRes.deletedCount || 0 };
}
