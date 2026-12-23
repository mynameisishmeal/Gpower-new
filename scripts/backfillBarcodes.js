// Assigns sequential GS1 in-store EAN-13 serial barcodes to all existing Stock and Product
// documents that do not yet have a barcode using atomic batch allocation + bulkWrite.
// Usage: node scripts/backfillBarcodes.js

const mongoose = require('mongoose');
require('dotenv').config({ path: '.env.local' });

const PRODUCT_SERIAL_COUNTER_ID = 'product_serial';

function formatSequentialEan13(seq) {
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

async function run() {
  if (!process.env.MONGODB_URI) {
    throw new Error('MONGODB_URI is not set in .env.local');
  }

  console.log('Connecting to MongoDB...');
  await mongoose.connect(process.env.MONGODB_URI, {
    serverSelectionTimeoutMS: 10000,
    socketTimeoutMS: 45000,
  });

  const db = mongoose.connection.db;
  const missingFilter = {
    $or: [{ barcode: { $exists: false } }, { barcode: null }, { barcode: '' }],
  };

  const [missingStocks, missingProducts, existingStockCodes, existingProductCodes] =
    await Promise.all([
      db
        .collection('stocks')
        .find(missingFilter, { projection: { _id: 1 } })
        .sort({ regtime: 1, _id: 1 })
        .toArray(),
      db
        .collection('products')
        .find(missingFilter, { projection: { _id: 1 } })
        .sort({ regtime: 1, _id: 1 })
        .toArray(),
      db
        .collection('stocks')
        .find({ barcode: { $exists: true, $nin: [null, ''] } }, { projection: { barcode: 1 } })
        .toArray(),
      db
        .collection('products')
        .find({ barcode: { $exists: true, $nin: [null, ''] } }, { projection: { barcode: 1 } })
        .toArray(),
    ]);

  const totalNeeded = missingStocks.length + missingProducts.length;
  console.log(
    `Found ${missingStocks.length} carton stock item(s) and ${missingProducts.length} kilo product(s) without barcodes.`
  );

  if (totalNeeded === 0) {
    console.log('All stock and product items already have barcodes.');
    await mongoose.connection.close();
    return;
  }

  const usedCodes = new Set();
  for (const d of existingStockCodes) {
    if (typeof d.barcode === 'string' && d.barcode.trim()) usedCodes.add(d.barcode.trim());
  }
  for (const d of existingProductCodes) {
    if (typeof d.barcode === 'string' && d.barcode.trim()) usedCodes.add(d.barcode.trim());
  }

  const counters = db.collection('counters');
  const allocated = [];
  while (allocated.length < totalNeeded) {
    const remaining = totalNeeded - allocated.length;
    const res = await counters.findOneAndUpdate(
      { _id: PRODUCT_SERIAL_COUNTER_ID },
      { $inc: { seq: remaining } },
      { upsert: true, returnDocument: 'after' }
    );
    const endSeq = res && typeof res.seq === 'number' ? res.seq : remaining;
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
    const ops = missingStocks.map((doc) => ({
      updateOne: {
        filter: { _id: doc._id, ...missingFilter },
        update: { $set: { barcode: allocated[idx++] } },
      },
    }));
    const r = await db.collection('stocks').bulkWrite(ops, { ordered: false });
    stocksUpdated = r.modifiedCount || 0;
  }

  let productsUpdated = 0;
  if (missingProducts.length > 0) {
    const ops = missingProducts.map((doc) => ({
      updateOne: {
        filter: { _id: doc._id, ...missingFilter },
        update: { $set: { barcode: allocated[idx++] } },
      },
    }));
    const r = await db.collection('products').bulkWrite(ops, { ordered: false });
    productsUpdated = r.modifiedCount || 0;
  }

  const counterDoc = await counters.findOne({ _id: PRODUCT_SERIAL_COUNTER_ID });
  console.log(
    `Done! Assigned serial barcodes to ${stocksUpdated} carton stock item(s) and ${productsUpdated} kilo product(s). Current serial counter: ${counterDoc?.seq ?? 0}`
  );

  await mongoose.connection.close();
}

run().catch((err) => {
  console.error('Backfill failed:', err);
  process.exit(1);
});
