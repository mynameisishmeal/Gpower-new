// Script to find, merge references, and remove duplicate customers
// Usage: node scripts/removeDuplicateCustomers.js

const mongoose = require('mongoose');
require('dotenv').config({ path: '.env.local' });

async function removeDuplicates() {
  try {
    console.log('🔌 Connecting to MongoDB...');

    await mongoose.connect(process.env.MONGODB_URI, {
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 45000,
    });

    console.log('✅ Connected to MongoDB\n');

    const db = mongoose.connection.db;
    const customers = db.collection('customers');
    const sales = db.collection('sales');
    const credits = db.collection('credits');

    console.log('🔍 Finding duplicate customers...\n');

    const duplicates = await customers
      .aggregate([
        {
          $group: {
            _id: { $toLower: { $trim: { input: { $ifNull: ['$name', ''] } } } },
            count: { $sum: 1 },
            docs: {
              $push: {
                _id: '$_id',
                name: '$name',
                phone: '$phone',
                totalPurchases: '$totalPurchases',
                lastPurchaseDate: '$lastPurchaseDate',
                createdAt: '$createdAt',
              },
            },
          },
        },
        { $match: { count: { $gt: 1 } } },
      ])
      .toArray();

    if (duplicates.length === 0) {
      console.log('✅ No duplicate customers found!\n');
      await mongoose.connection.close();
      process.exit(0);
    }

    console.log(`⚠️  Found ${duplicates.length} duplicate customer names:\n`);

    let totalRemoved = 0;

    for (const dup of duplicates) {
      dup.docs.sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));
      const kept = dup.docs[0];
      const keptIdStr = kept._id.toString();
      const duplicatesToRemove = dup.docs.slice(1);
      const idsToRemove = duplicatesToRemove.map((doc) => doc._id);
      const idStrsToRemove = duplicatesToRemove.map((doc) => doc._id.toString());

      const mergedPurchases = dup.docs.reduce(
        (sum, doc) => sum + (Number(doc.totalPurchases) || 0),
        0
      );
      const latestPurchase = dup.docs
        .map((doc) => (doc.lastPurchaseDate ? new Date(doc.lastPurchaseDate) : null))
        .filter(Boolean)
        .sort((a, b) => b - a)[0];

      // Reassign Sales and Credits referencing duplicate customer IDs before deleting
      if (idStrsToRemove.length > 0) {
        const salesRes = await sales.updateMany(
          { customerId: { $in: idStrsToRemove } },
          { $set: { customerId: keptIdStr, customerName: kept.name } }
        );
        const creditsRes = await credits.updateMany(
          { customerId: { $in: idStrsToRemove } },
          { $set: { customerId: keptIdStr, customerName: kept.name } }
        );
        console.log(
          `   🔗 Migrated ${salesRes.modifiedCount} sales and ${creditsRes.modifiedCount} credits to ${kept.name}`
        );

        await customers.updateOne(
          { _id: kept._id },
          {
            $set: {
              totalPurchases: mergedPurchases,
              ...(latestPurchase ? { lastPurchaseDate: latestPurchase } : {}),
            },
          }
        );

        const result = await customers.deleteMany({ _id: { $in: idsToRemove } });
        totalRemoved += result.deletedCount;
        console.log(`   🗑️  Removed ${result.deletedCount} duplicate(s) of "${kept.name}"`);
      }
    }

    console.log(`\n🎉 Cleanup complete! Removed ${totalRemoved} duplicates.\n`);

    try {
      await customers.createIndex(
        { name: 1 },
        {
          unique: true,
          collation: { locale: 'en', strength: 2 },
          name: 'name_unique_case_insensitive',
        }
      );
      console.log('✅ Unique name index created');
    } catch {
      console.log('⚠️  Name index already exists');
    }

    try {
      await customers.createIndex({ phone: 1 }, { unique: true, sparse: true, name: 'phone_unique' });
      console.log('✅ Unique phone index created');
    } catch {
      console.log('⚠️  Phone index already exists');
    }

    await mongoose.connection.close();
    console.log('🔌 Disconnected from MongoDB');
    process.exit(0);
  } catch (error) {
    console.error('❌ Error:', error.message);
    process.exit(1);
  }
}

removeDuplicates();
