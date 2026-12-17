import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Sales from '@/models/Sales';
import Product from '@/models/Product';
import Stock from '@/models/Stock';
import Customer from '@/models/Customer';
import Settings from '@/models/Settings';
import { checkServerPermission } from '@/lib/auth/serverAuth';
import { formatDateDMY, roundCurrency } from '@/lib/dateUtils';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export async function GET(request: Request) {
  try {
    const auth = await checkServerPermission(request, 'canViewAnalytics');
    if (!auth.authorized) {
      return auth.response!;
    }

    const { searchParams } = new URL(request.url);
    const rawDays = parseInt(searchParams.get('days') || '7', 10);
    const rawTop = parseInt(searchParams.get('top') || '5', 10);
    const days = Number.isFinite(rawDays) ? Math.min(365, Math.max(1, rawDays)) : 7;
    const topCount = Number.isFinite(rawTop) ? Math.min(50, Math.max(1, rawTop)) : 5;

    await dbConnect();

    const todayStr = formatDateDMY(new Date());
    const dateLabels: Array<{ dateKey: string; label: string; fullDate: string }> = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      dateLabels.push({
        dateKey: formatDateDMY(d),
        label: `${DAY_NAMES[d.getDay()]}, ${MONTH_NAMES[d.getMonth()]} ${d.getDate()}`,
        fullDate: d.toLocaleDateString(),
      });
    }
    const targetDateKeys = dateLabels.map((d) => d.dateKey);

    const amountExpr = {
      $convert: { input: '$producttotal', to: 'double', onError: 0, onNull: 0 },
    };

    const [
      settingsDoc,
      totalsAgg,
      todayAgg,
      trendAgg,
      topProductsAgg,
      paymentAgg,
      saleTypeAgg,
      totalProducts,
      totalCustomers,
    ] = await Promise.all([
      Settings.findOne().select('lowStockThreshold').lean(),
      Sales.aggregate([{ $group: { _id: null, totalSales: { $sum: amountExpr } } }]),
      Sales.aggregate([
        { $match: { saledate: todayStr } },
        { $group: { _id: null, todaySales: { $sum: amountExpr } } },
      ]),
      Sales.aggregate([
        { $match: { saledate: { $in: targetDateKeys } } },
        { $group: { _id: '$saledate', sales: { $sum: amountExpr } } },
      ]),
      Sales.aggregate([
        {
          $group: {
            _id: { $ifNull: ['$productname', 'Unknown Product'] },
            value: { $sum: amountExpr },
          },
        },
        { $sort: { value: -1 } },
        { $limit: topCount },
      ]),
      Sales.aggregate([
        {
          $group: {
            _id: { $ifNull: ['$paymentmethod', 'Unknown'] },
            value: { $sum: amountExpr },
          },
        },
        { $sort: { value: -1 } },
      ]),
      Sales.aggregate([
        {
          $group: {
            _id: { $ifNull: ['$saletype', 'Unknown'] },
            value: { $sum: amountExpr },
          },
        },
        { $sort: { value: -1 } },
      ]),
      Product.countDocuments(),
      Customer.countDocuments(),
    ]);

    const lowStockThreshold = settingsDoc?.lowStockThreshold ?? 10;
    const lowStock = await Stock.countDocuments({ stockquantity: { $lt: lowStockThreshold } });

    const trendMap = new Map<string, number>();
    for (const row of trendAgg) {
      if (row._id) trendMap.set(String(row._id), roundCurrency(row.sales || 0));
    }

    const weekSales = dateLabels.map(({ dateKey, label, fullDate }) => ({
      date: label,
      sales: trendMap.get(dateKey) || 0,
      fullDate,
    }));

    return NextResponse.json({
      success: true,
      data: {
        totalSales: roundCurrency(totalsAgg[0]?.totalSales || 0),
        todaySales: roundCurrency(todayAgg[0]?.todaySales || 0),
        totalProducts,
        lowStock,
        totalCustomers,
        weekSales,
        topProducts: topProductsAgg.map((row) => ({
          name: String(row._id || 'Unknown Product'),
          value: roundCurrency(row.value || 0),
        })),
        paymentMethods: paymentAgg.map((row) => ({
          name: String(row._id || 'Unknown'),
          value: roundCurrency(row.value || 0),
        })),
        salesByType: saleTypeAgg.map((row) => ({
          name: String(row._id || 'Unknown'),
          value: roundCurrency(row.value || 0),
        })),
      },
    });
  } catch (error) {
    console.error('[Analytics Summary] Error:', error);
    return NextResponse.json(
      { success: false, message: 'Failed to load analytics summary' },
      { status: 500 }
    );
  }
}
