import Counter from '@/models/Counter';
import Stock from '@/models/Stock';
import Product from '@/models/Product';

export const PRODUCT_SERIAL_COUNTER_ID = 'product_serial';

/**
 * Computes a valid 13-digit GS1 in-store EAN-13 barcode from a positive integer serial:
 *   prefix "20" + 10-digit zero-padded serial + EAN-13 check digit.
 * Example: seq 1 -> "2000000000015", seq 2 -> "2000000000022".
 * Scans cleanly on camera scanners, USB/BT laser guns, and Z108 thermal barcode printers.
 */
export function formatSequentialEan13(seq: number): string {
  const safeSeq = Math.max(1, Math.floor(seq));
  const serialPart = String(safeSeq).padStart(10, '0').slice(-10);
  const body12 = `20${serialPart}`;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const digit = parseInt(body12[i], 10);
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  const checkDigit = (10 - (sum % 10)) % 10;
  return `${body12}${checkDigit}`;
}

/**
 * Atomically allocates the next unused sequential EAN-13 serial barcode across both
 * `stocks` (Cartons) and `products` (Kilos).
 */
export async function generateUniqueSerialBarcode(): Promise<string> {
  for (let attempt = 0; attempt < 25; attempt++) {
    const updated = await Counter.findOneAndUpdate(
      { _id: PRODUCT_SERIAL_COUNTER_ID },
      { $inc: { seq: 1 } },
      { new: true, upsert: true }
    ).lean();

    const seq = typeof updated?.seq === 'number' && Number.isFinite(updated.seq) ? updated.seq : 1;
    const candidate = formatSequentialEan13(seq);

    const [inStock, inProduct] = await Promise.all([
      Stock.exists({ barcode: candidate }),
      Product.exists({ barcode: candidate }),
    ]);

    if (!inStock && !inProduct) {
      return candidate;
    }
  }
  throw new Error('Could not allocate a unique sequential barcode; please retry');
}

const MISSING_BARCODE_FILTER = {
  $or: [{ barcode: { $exists: false } }, { barcode: null }, { barcode: '' }],
};

export interface BarcodeBackfillResult {
  stocksUpdated: number;
  productsUpdated: number;
  totalUpdated: number;
}

/**
 * Assigns sequential EAN-13 serial barcodes to all existing Stock and Product records
 * that do not yet have a barcode, using atomic counter range reservation + bulkWrite
 * so it completes in a couple of round trips even for large catalogs and never overwrites
 * existing barcodes.
 */
export async function backfillMissingBarcodes(): Promise<BarcodeBackfillResult> {
  const [missingStocks, missingProducts, existingStockCodes, existingProductCodes] =
    await Promise.all([
      Stock.find(MISSING_BARCODE_FILTER).select('_id').sort({ regtime: 1, _id: 1 }).lean(),
      Product.find(MISSING_BARCODE_FILTER).select('_id').sort({ regtime: 1, _id: 1 }).lean(),
      Stock.find({ barcode: { $exists: true, $nin: [null, ''] } }).select('barcode').lean(),
      Product.find({ barcode: { $exists: true, $nin: [null, ''] } }).select('barcode').lean(),
    ]);

  const totalNeeded = missingStocks.length + missingProducts.length;
  if (totalNeeded === 0) {
    return { stocksUpdated: 0, productsUpdated: 0, totalUpdated: 0 };
  }

  const usedCodes = new Set<string>();
  for (const d of existingStockCodes) {
    if (typeof d.barcode === 'string' && d.barcode.trim()) usedCodes.add(d.barcode.trim());
  }
  for (const d of existingProductCodes) {
    if (typeof d.barcode === 'string' && d.barcode.trim()) usedCodes.add(d.barcode.trim());
  }

  // Reserve a contiguous block of sequential serials atomically
  const allocated: string[] = [];
  while (allocated.length < totalNeeded) {
    const remaining = totalNeeded - allocated.length;
    const counterDoc = await Counter.findOneAndUpdate(
      { _id: PRODUCT_SERIAL_COUNTER_ID },
      { $inc: { seq: remaining } },
      { new: true, upsert: true }
    ).lean();
    const endSeq =
      typeof counterDoc?.seq === 'number' && Number.isFinite(counterDoc.seq)
        ? counterDoc.seq
        : remaining;
    const startSeq = Math.max(1, endSeq - remaining + 1);
    for (let seq = startSeq; seq <= endSeq && allocated.length < totalNeeded; seq++) {
      const code = formatSequentialEan13(seq);
      if (!usedCodes.has(code)) {
        usedCodes.add(code);
        allocated.push(code);
      }
    }
  }

  let idx = 0;
  let stocksUpdated = 0;
  if (missingStocks.length > 0) {
    const stockOps = missingStocks.map((doc) => ({
      updateOne: {
        filter: { _id: doc._id, ...MISSING_BARCODE_FILTER },
        update: { $set: { barcode: allocated[idx++] } },
      },
    }));
    const res = await Stock.bulkWrite(stockOps, { ordered: false });
    stocksUpdated = res.modifiedCount || 0;
  }

  let productsUpdated = 0;
  if (missingProducts.length > 0) {
    const prodOps = missingProducts.map((doc) => ({
      updateOne: {
        filter: { _id: doc._id, ...MISSING_BARCODE_FILTER },
        update: { $set: { barcode: allocated[idx++] } },
      },
    }));
    const res = await Product.bulkWrite(prodOps, { ordered: false });
    productsUpdated = res.modifiedCount || 0;
  }

  return {
    stocksUpdated,
    productsUpdated,
    totalUpdated: stocksUpdated + productsUpdated,
  };
}
