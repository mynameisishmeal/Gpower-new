import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Sales from '@/models/Sales';
import { checkAnyServerPermission } from '@/lib/auth/serverAuth';
import { normalizeDateToDMY } from '@/lib/dateUtils';

const MAX_LIMIT = 500;

export async function GET(request: Request) {
  try {
    const auth = await checkAnyServerPermission(request, [
      'canViewSales',
      'canManageReceipts',
      'canViewAnalytics',
      'canViewCustomers',
    ]);
    if (!auth.authorized) {
      return auth.response!;
    }

    await dbConnect();
    const { searchParams } = new URL(request.url);
    const date = searchParams.get('date');
    const seller = searchParams.get('seller');
    const saletype = searchParams.get('saletype');
    const paymentmethod = searchParams.get('paymentmethod');
    const customerId = searchParams.get('customerId');

    // Clamp pagination safely
    const parsedPage = parseInt(searchParams.get('page') || '1', 10);
    const parsedLimit = parseInt(searchParams.get('limit') || '100', 10);
    const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
    const limit =
      Number.isFinite(parsedLimit) && parsedLimit >= 1
        ? Math.min(parsedLimit, MAX_LIMIT)
        : 100;
    const skip = (page - 1) * limit;

    const query: Record<string, unknown> = {};
    if (date) {
      const normalizedDate = normalizeDateToDMY(date);
      if (!normalizedDate) {
        return NextResponse.json({ error: 'Invalid date parameter' }, { status: 400 });
      }
      query.saledate = normalizedDate;
    }
    if (seller) query.seller = seller;
    if (saletype && saletype !== 'all') query.saletype = saletype;
    if (paymentmethod) query.paymentmethod = paymentmethod;
    if (customerId) query.customerId = customerId;

    const [total, totalAmountResult, sales] = await Promise.all([
      Sales.countDocuments(query),
      Sales.aggregate([
        { $match: query },
        {
          $group: {
            _id: null,
            totalAmount: {
              $sum: {
                $convert: { input: '$producttotal', to: 'double', onError: 0, onNull: 0 },
              },
            },
          },
        },
      ]),
      Sales.find(query)
        .sort({ sale_no: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
    ]);

    const totalAmount = totalAmountResult.length > 0 ? totalAmountResult[0].totalAmount : 0;

    return NextResponse.json({
      sales,
      pagination: {
        total,
        page,
        limit,
        totalPages: total === 0 ? 1 : Math.ceil(total / limit),
        totalAmount,
      },
    });
  } catch {
    return NextResponse.json({ error: 'Failed to fetch sales' }, { status: 500 });
  }
}
