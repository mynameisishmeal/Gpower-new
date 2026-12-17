import mongoose from 'mongoose';
import Sales from '@/models/Sales';
import Stock from '@/models/Stock';
import Product from '@/models/Product';
import Customer from '@/models/Customer';
import Credit from '@/models/Credit';
import { escapeRegex, roundCurrency } from './dateUtils';

export interface SaleReversalResult {
  deletedCount: number;
  blockedByPaidCredit?: boolean;
  blockedBySplitReceipt?: boolean;
  error?: string;
}

/**
 * Deletes matching Sales records while safely reversing stock quantities,
 * customer purchase totals, and unpaid linked credit records.
 * Uses atomic per-document findOneAndDelete claiming so concurrent delete
 * requests never double-restore stock or double-deduct customer balances.
 */
export async function reverseAndDeleteSales(
  query: Record<string, unknown>
): Promise<SaleReversalResult> {
  const candidates = await Sales.find(query).lean();
  if (candidates.length === 0) {
    return { deletedCount: 0 };
  }

  // Prevent single-row deletion on split-payment or credit-linked receipts (must delete full sharedid)
  if ('_id' in query && candidates.length === 1 && candidates[0].sharedid) {
    const sid = candidates[0].sharedid;
    const siblingRows = await Sales.find({ sharedid: sid })
      .select('_id paymentmethod')
      .lean();
    const distinctMethods = new Set(siblingRows.map((r) => r.paymentmethod));
    const hasLinkedCredit = await Credit.exists({ saleId: sid });

    if (distinctMethods.size > 1 || hasLinkedCredit) {
      return {
        deletedCount: 0,
        blockedBySplitReceipt: true,
        error:
          'Split-payment or credit receipts must be deleted as a complete receipt (by sharedid), not by individual row.',
      };
    }
  }

  const candidateSharedIds = Array.from(
    new Set(candidates.map((s) => s.sharedid).filter((id): id is string => Boolean(id)))
  );

  // Guard against silently deleting a sale whose linked credit already collected payments
  if (candidateSharedIds.length > 0) {
    const paidCredits = await Credit.find({
      saleId: { $in: candidateSharedIds },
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

  // Atomically claim and delete each document so concurrent calls never double-reverse
  const deletedRows: typeof candidates = [];
  for (const doc of candidates) {
    const claimed = await Sales.findOneAndDelete({ _id: doc._id }).lean();
    if (claimed) {
      deletedRows.push(claimed);
    }
  }

  if (deletedRows.length === 0) {
    return { deletedCount: 0 };
  }

  // Group actually-deleted rows by sharedid so split-payment duplicates do not double-restore stock
  const bySharedId = new Map<string, typeof deletedRows>();
  for (const row of deletedRows) {
    const key = row.sharedid || String(row._id);
    const list = bySharedId.get(key) || [];
    list.push(row);
    bySharedId.set(key, list);
  }

  const stockRestores = new Map<string, number>();
  const productRestores = new Map<string, number>();
  const customerDeductions = new Map<string, number>();

  for (const [, rows] of bySharedId) {
    const distinctMethods = new Set(rows.map((r) => r.paymentmethod));
    const splitFactor = Math.max(1, distinctMethods.size);

    // Sum unrounded quantities per product within this receipt, then divide once by splitFactor
    const receiptCartons = new Map<string, number>();
    const receiptKilos = new Map<string, number>();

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
        if ((row.saletype || 'Cartons') === 'Cartons') {
          receiptCartons.set(row.productname, (receiptCartons.get(row.productname) || 0) + qty);
        } else if (row.saletype === 'Kilos' && row.weightDeducted === true) {
          receiptKilos.set(row.productname, (receiptKilos.get(row.productname) || 0) + qty);
        }
      }
    }

    for (const [name, rawSum] of receiptCartons) {
      stockRestores.set(name, (stockRestores.get(name) || 0) + rawSum / splitFactor);
    }
    for (const [name, rawSum] of receiptKilos) {
      productRestores.set(name, (productRestores.get(name) || 0) + rawSum / splitFactor);
    }
  }

  // Restore stock for deleted carton sales (rounded once after full aggregation; tolerates legacy leading/trailing spaces)
  for (const [stockname, rawQty] of stockRestores) {
    const qty = roundCurrency(rawQty);
    if (qty > 0) {
      const restored = await Stock.findOneAndUpdate({ stockname }, { $inc: { stockquantity: qty } });
      if (!restored && stockname.trim()) {
        await Stock.findOneAndUpdate(
          { stockname: { $regex: new RegExp(`^\\s*${escapeRegex(stockname.trim())}\\s*$`) } },
          { $inc: { stockquantity: qty } }
        );
      }
    }
  }

  // Restore product weight only for kilo sales that originally deducted productweight
  for (const [productname, rawQty] of productRestores) {
    const qty = roundCurrency(rawQty);
    if (qty > 0) {
      const restored = await Product.findOneAndUpdate(
        { productname },
        { $inc: { productweight: qty } }
      );
      if (!restored && productname.trim()) {
        await Product.findOneAndUpdate(
          { productname: { $regex: new RegExp(`^\\s*${escapeRegex(productname.trim())}\\s*$`) } },
          { $inc: { productweight: qty } }
        );
      }
    }
  }

  // Atomically subtract from customer totalPurchases (clamped at 0, safe on malformed IDs)
  for (const [customerId, amount] of customerDeductions) {
    if (amount > 0 && mongoose.Types.ObjectId.isValid(customerId)) {
      await Customer.updateOne({ _id: customerId }, [
        {
          $set: {
            totalPurchases: {
              $max: [
                0,
                {
                  $round: [{ $subtract: [{ $ifNull: ['$totalPurchases', 0] }, amount] }, 2],
                },
              ],
            },
          },
        },
      ]);
    }
  }

  // Delete unpaid linked credit records for fully removed sharedIds
  const deletedSharedIds = Array.from(
    new Set(deletedRows.map((s) => s.sharedid).filter((id): id is string => Boolean(id)))
  );
  for (const sid of deletedSharedIds) {
    const remainingRows = await Sales.countDocuments({ sharedid: sid });
    if (remainingRows === 0) {
      await Credit.deleteMany({ saleId: sid, amountPaid: 0 });
    }
  }

  return { deletedCount: deletedRows.length };
}
