import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Sales from '@/models/Sales';
import Stock from '@/models/Stock';
import User from '@/models/User';
import Settings from '@/models/Settings';
import { checkServerPermission } from '@/lib/auth/serverAuth';
import { formatDateDMY, roundCurrency } from '@/lib/dateUtils';

export async function GET(request: Request) {
  try {
    const auth = await checkServerPermission(request, 'canViewDashboard');
    if (!auth.authorized) {
      return auth.response!;
    }

    await dbConnect();
    const todayString = formatDateDMY(new Date());

    const [settingsDoc, salesAgg, activeUsers] = await Promise.all([
      Settings.findOne({ singletonKey: 'global' }).select('lowStockThreshold').lean(),
      Sales.aggregate([
        { $match: { saledate: todayString } },
        {
          $group: {
            _id: '$sharedid',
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
    const lowStock = await Stock.countDocuments({
      stockquantity: { $lt: lowStockThreshold },
    });

    const aggRow = salesAgg[0];

    return NextResponse.json({
      success: true,
      data: {
        todayRevenue: roundCurrency(aggRow?.todayRevenue || 0),
        productsSold: roundCurrency(aggRow?.productsSold || 0),
        transactionsToday: aggRow?.transactionsToday || 0,
        activeUsers,
        lowStock,
        lowStockThreshold,
      },
    });
  } catch {
    return NextResponse.json(
      { success: false, message: 'Failed to load dashboard stats' },
      { status: 500 }
    );
  }
}
