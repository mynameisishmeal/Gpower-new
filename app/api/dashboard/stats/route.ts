import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Sales from '@/models/Sales';
import Stock from '@/models/Stock';
import User from '@/models/User';
import Settings from '@/models/Settings';
import { checkServerPermission } from '@/lib/auth/serverAuth';
import { applyScope, resolveSalesScope } from '@/lib/auth/salesScope';
import {
  buildCatalogVisibilityFilter,
  resolveEffectiveCatalogRestrictions,
} from '@/lib/catalogVisibility';
import { formatDateDMYInTimeZone, roundCurrency } from '@/lib/dateUtils';
import { getStoreTimezone } from '@/lib/storeTime';

export async function GET(request: Request) {
  try {
    const auth = await checkServerPermission(request, 'canViewDashboard');
    if (!auth.authorized) {
      return auth.response!;
    }

    await dbConnect();
    const url = new URL(request.url);
    const { scope, error: scopeError } = resolveSalesScope(auth, {
      deviceParam: url.searchParams.get('deviceId'),
      scopeParam: url.searchParams.get('scope'),
    });
    if (scopeError || !scope) {
      return scopeError!;
    }
    const storeTz = await getStoreTimezone();
    const todayString = formatDateDMYInTimeZone(new Date(), storeTz);

    const [settingsDoc, salesAgg, activeUsers] = await Promise.all([
      Settings.findOne({ singletonKey: 'global' }).select('lowStockThreshold').lean(),
      Sales.aggregate([
        { $match: applyScope({ saledate: todayString }, scope) },
        {
          $group: {
            _id: { $ifNull: ['$sharedid', '$_id'] },
            revenue: {
              $sum: {
                $convert: { input: '$producttotal', to: 'double', onError: 0, onNull: 0 },
              },
            },
            distinctMethods: { $addToSet: '$paymentmethod' },
            rawQuantity: {
              $sum: {
                $convert: { input: '$productquantity', to: 'double', onError: 0, onNull: 0 },
              },
            },
          },
        },
        {
          $project: {
            revenue: 1,
            adjustedQuantity: {
              $divide: [
                '$rawQuantity',
                { $max: [1, { $size: '$distinctMethods' }] },
              ],
            },
          },
        },
        {
          $group: {
            _id: null,
            todayRevenue: { $sum: '$revenue' },
            productsSold: { $sum: '$adjustedQuantity' },
            transactionsToday: { $sum: 1 },
          },
        },
      ]),
      User.countDocuments(),
    ]);

    const lowStockThreshold = settingsDoc?.lowStockThreshold ?? 10;
    const visibility = await resolveEffectiveCatalogRestrictions(auth);
    const visStockFilter = buildCatalogVisibilityFilter(visibility, 'Cartons');
    const lowStockFilter =
      Object.keys(visStockFilter).length > 0
        ? { $and: [{ stockquantity: { $lt: lowStockThreshold } }, visStockFilter] }
        : { stockquantity: { $lt: lowStockThreshold } };
    const lowStockDocs = await Stock.find(lowStockFilter)
      .select('_id stockname stockquantity category')
      .sort({ stockquantity: 1, stockname: 1 })
      .lean();
    const lowStockItems = lowStockDocs.map((doc) => ({
      id: String(doc._id),
      name: String(doc.stockname || ''),
      quantity: roundCurrency(Number(doc.stockquantity) || 0),
      category: typeof doc.category === 'string' ? doc.category : '',
    }));
    const lowStock = lowStockItems.length;

    const aggRow = salesAgg[0];

    return NextResponse.json({
      success: true,
      data: {
        scopeLabel: scope.label,
        todayRevenue: roundCurrency(aggRow?.todayRevenue || 0),
        productsSold: roundCurrency(aggRow?.productsSold || 0),
        transactionsToday: aggRow?.transactionsToday || 0,
        activeUsers,
        lowStock,
        lowStockThreshold,
        lowStockItems,
      },
    });
  } catch {
    return NextResponse.json(
      { success: false, message: 'Failed to load dashboard stats' },
      { status: 500 }
    );
  }
}
