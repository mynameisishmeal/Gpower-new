// Run this script once to create/repair database indexes
// Usage: node scripts/buildIndexes.js

const mongoose = require('mongoose');
require('dotenv').config({ path: '.env.local' });

async function buildIndexes() {
  try {
    if (!process.env.MONGODB_URI) {
      throw new Error('MONGODB_URI is not set in .env.local');
    }

    console.log('🔌 Connecting to MongoDB...');

    await mongoose.connect(process.env.MONGODB_URI, {
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 45000,
    });

    console.log('✅ Connected to MongoDB');
    const db = mongoose.connection.db;

    console.log('\n📊 Building indexes...\n');

    // User indexes
    console.log('Building User indexes...');
    try {
      await db.collection('users').createIndex({ email: 1 }, { unique: true });
    } catch (e) {
      console.log(`⚠️  User email unique index skipped: ${e.message}`);
    }
    console.log('✅ User indexes created');

    // Stock indexes
    console.log('Building Stock indexes...');
    await db.collection('stocks').createIndex({ stockname: 1 });
    await db.collection('stocks').createIndex({ category: 1 });
    await db.collection('stocks').createIndex({ stockquantity: 1 });
    await db.collection('stocks').createIndex({ regtime: -1 });
    await db.collection('stocks').createIndex({ stockname: 1, regtime: -1 });
    await db.collection('stocks').createIndex({ barcode: 1 }, { unique: true, sparse: true });
    console.log('✅ Stock indexes created');

    // Product indexes
    console.log('Building Product indexes...');
    await db.collection('products').createIndex({ productname: 1 });
    await db.collection('products').createIndex({ category: 1 });
    await db.collection('products').createIndex({ regtime: -1 });
    await db.collection('products').createIndex({ productname: 1, regtime: -1 });
    await db.collection('products').createIndex({ barcode: 1 }, { unique: true, sparse: true });
    console.log('✅ Product indexes created');

    // Customer indexes (avoid conflicting non-unique name_1 vs collated unique name index)
    console.log('Building Customer indexes...');
    try {
      await db.collection('customers').createIndex({ email: 1 }, { sparse: true });
    } catch (e) {
      console.log(`⚠️  Customer email index skipped: ${e.message}`);
    }
    try {
      await db.collection('customers').createIndex({ phone: 1 }, { unique: true, sparse: true });
    } catch (e) {
      console.log(`⚠️  Customer phone unique index skipped: ${e.message}`);
    }
    await db.collection('customers').createIndex({ createdAt: -1 });
    await db.collection('customers').createIndex({ lastPurchaseDate: -1 });
    await db.collection('customers').createIndex({ name: 1, createdAt: -1 });
    try {
      await db.collection('customers').createIndex(
        { name: 1 },
        { unique: true, collation: { locale: 'en', strength: 2 }, name: 'name_unique_case_insensitive' }
      );
    } catch {
      console.log('⚠️  Case-insensitive unique name index already exists or has duplicates');
    }
    try {
      await db.collection('customers').createIndex({ name: 'text', email: 'text' });
    } catch {
      console.log('⚠️  Text index already exists, skipping...');
    }
    console.log('✅ Customer indexes created');

    // Sales indexes (drop broken legacy unique sale_no index so multi-item & split-payment sales succeed)
    console.log('Building Sales indexes...');
    try {
      const existingSalesIndexes = await db.collection('sales').indexes();
      for (const idx of existingSalesIndexes) {
        if (idx.unique && idx.key && Object.keys(idx.key).length === 1 && idx.key.sale_no !== undefined) {
          console.log(`🗑️  Dropping broken unique sale_no index: ${idx.name}`);
          await db.collection('sales').dropIndex(idx.name);
        }
      }
    } catch (e) {
      console.log('⚠️  Could not inspect/drop legacy unique sale_no index:', e.message);
    }

    await db.collection('sales').createIndex({ sale_no: -1, _id: -1 });
    await db.collection('sales').createIndex({ saledate: -1 });
    await db.collection('sales').createIndex({ seller: 1 });
    await db.collection('sales').createIndex({ sharedid: 1 });
    await db.collection('sales').createIndex({ productname: 1 });
    await db.collection('sales').createIndex({ paymentmethod: 1 });
    await db.collection('sales').createIndex({ saletype: 1 });
    await db.collection('sales').createIndex({ customerName: 1 });
    await db.collection('sales').createIndex({ customerId: 1 });
    await db.collection('sales').createIndex({ regtime: -1 });
    await db.collection('sales').createIndex({ saledate: -1, seller: 1 });
    await db.collection('sales').createIndex({ seller: 1, saledate: -1 });
    await db.collection('sales').createIndex({ sharedid: 1, saledate: -1 });
    await db.collection('sales').createIndex({ clientRequestId: 1 }, { sparse: true });
    await db.collection('sales').createIndex({ deviceId: 1 });
    await db.collection('sales').createIndex({ deviceId: 1, saledate: -1 });
    await db.collection('sales').createIndex({ deviceId: 1, seller: 1, saledate: -1 });
    await db.collection('devices').createIndex({ deviceId: 1 }, { unique: true });
    console.log('✅ Sales indexes created');

    // Credit indexes
    console.log('Building Credit indexes...');
    await db.collection('credits').createIndex({ customerId: 1 });
    await db.collection('credits').createIndex({ customerName: 1 });
    await db.collection('credits').createIndex({ saleId: 1 });
    await db.collection('credits').createIndex({ status: 1 });
    await db.collection('credits').createIndex({ saleDate: -1 });
    console.log('✅ Credit indexes created');

    // Expense indexes
    console.log('Building Expense indexes...');
    await db.collection('expenses').createIndex({ expenseDate: -1 });
    await db.collection('expenses').createIndex({ category: 1 });
    console.log('✅ Expense indexes created');

    // Printer indexes
    console.log('Building Printer indexes...');
    await db.collection('printers').createIndex({ email: 1 });
    console.log('✅ Printer indexes created');

    // Settings singleton index
    console.log('Building Settings indexes...');
    try {
      await db.collection('settings').createIndex({ singletonKey: 1 }, { unique: true });
    } catch (e) {
      console.log(`⚠️  Settings singletonKey index skipped: ${e.message}`);
    }
    console.log('✅ Settings indexes created');

    // IdempotencyKey indexes (matches models/IdempotencyKey.ts: _id is the key, createdAt TTL is 7 days)
    console.log('Building IdempotencyKey indexes...');
    try {
      const existingIdemIndexes = await db.collection('idempotencykeys').indexes();
      for (const idx of existingIdemIndexes) {
        if (idx.name === 'key_1' || idx.name === 'expiresAt_1') {
          console.log(`🗑️  Dropping obsolete IdempotencyKey index: ${idx.name}`);
          await db.collection('idempotencykeys').dropIndex(idx.name);
        }
      }
    } catch (e) {
      console.log(`⚠️  IdempotencyKey legacy index cleanup skipped: ${e.message}`);
    }
    try {
      await db
        .collection('idempotencykeys')
        .createIndex({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 7 });
    } catch (e) {
      console.log(`⚠️  IdempotencyKey TTL index skipped: ${e.message}`);
    }
    console.log('✅ IdempotencyKey indexes created');

    // MoniepointPayment indexes (matches models/MoniepointPayment.ts)
    console.log('Building MoniepointPayment indexes...');
    try {
      await db.collection('moniepointpayments').createIndex({ reference: 1 }, { unique: true });
      await db.collection('moniepointpayments').createIndex({ status: 1 });
      await db.collection('moniepointpayments').createIndex({ createdAt: -1 });
    } catch (e) {
      console.log(`⚠️  MoniepointPayment index skipped: ${e.message}`);
    }
    console.log('✅ MoniepointPayment indexes created');

    console.log('\n🎉 All indexes built successfully!\n');

    await mongoose.connection.close();
    console.log('🔌 Disconnected from MongoDB');
    process.exit(0);
  } catch (error) {
    console.error('❌ Error building indexes:', error.message);
    process.exit(1);
  }
}

buildIndexes();
