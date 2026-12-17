// Script to find, merge references, and remove duplicate customers
// Usage: node scripts/removeDuplicateCustomers.js

const mongoose = require('mongoose');
require('dotenv').config({ path: '.env.local' });

function pickFirstNonEmpty(docs, field) {
  for (const doc of docs) {
    if (typeof doc[field] === 'string' && doc[field].trim().length > 0) {
      return doc[field].trim();
    }
  }
  return undefined;
}

async function removeDuplicates() {
  try {
    if (!process.env.MONGODB_URI) {
      throw new Error('MONGODB_URI is not set in .env.local');
    }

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
                email: '$email',
                address: '$address',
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

    let totalRemoved = 0;

    if (duplicates.length === 0) {
      console.log('✅ No duplicate customers found!\n');
    } else {
      console.log(`⚠️  Found ${duplicates.length} duplicate customer names:\n`);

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

        // Preserve contact info from duplicate records if missing on the kept record
        const mergedPhone = pickFirstNonEmpty(dup.docs, 'phone');
        const mergedEmail = pickFirstNonEmpty(dup.docs, 'email')?.toLowerCase();
        const mergedAddress = pickFirstNonEmpty(dup.docs, 'address');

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

          // Delete duplicates BEFORE writing merged phone onto the kept doc (avoids sparse unique collision)
          const result = await customers.deleteMany({ _id: { $in: idsToRemove } });
          totalRemoved += result.deletedCount;

          const setFields = {
            totalPurchases: mergedPurchases,
            ...(latestPurchase ? { lastPurchaseDate: latestPurchase } : {}),
            ...(mergedPhone ? { phone: mergedPhone } : {}),
            ...(mergedEmail ? { email: mergedEmail } : {}),
            ...(mergedAddress ? { address: mergedAddress } : {}),
          };

          await customers.updateOne({ _id: kept._id }, { $set: setFields });

          console.log(`   🗑️  Removed ${result.deletedCount} duplicate(s) of "${kept.name}"`);
        }
      }

      console.log(`\n🎉 Cleanup complete! Removed ${totalRemoved} duplicates.\n`);
    }

    // Always ensure unique indexes exist (aligned with models/Customer.ts)
    try {
      await customers.createIndex(
        { name: 1 },
        {
          unique: true,
          collation: { locale: 'en', strength: 2 },
          name: 'name_unique_case_insensitive',
        }
      );
      console.log('✅ Unique name index verified');
    } catch (e) {
      console.log(`⚠️  Name index skipped: ${e.message}`);
    }

    try {
      await customers.createIndex({ phone: 1 }, { unique: true, sparse: true });
      console.log('✅ Unique phone index verified');
    } catch (e) {
      console.log(`⚠️  Phone index skipped: ${e.message}`);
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
