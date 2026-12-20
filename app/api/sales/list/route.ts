import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Sales from '@/models/Sales';
import { checkAnyServerPermission } from '@/lib/auth/serverAuth';
import {
  applyScope,
  buildCaseInsensitiveExactRegex,
  resolveSalesScope,
} from '@/lib/auth/salesScope';
import {
  enumerateDateKeysDMY,
  escapeRegex,
  normalizeDateToDMY,
  parseDateToLocal,
  roundCurrency,
} from '@/lib/dateUtils';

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
    const startDate = searchParams.get('startDate');
    const endDate = searchParams.get('endDate');
    const seller = (searchParams.get('seller') || '').trim();
    const saletype = searchParams.get('saletype');
    const paymentmethod = (searchParams.get('paymentmethod') || '').trim().toLowerCase();
    const customerId = (searchParams.get('customerId') || '').trim();
    const customerName = (searchParams.get('customerName') || '').trim();
    const search = (searchParams.get('search') || '').trim();

    const { scope, error: scopeError } = resolveSalesScope(auth, {
      deviceParam: searchParams.get('deviceId'),
      scopeParam: searchParams.get('scope'),
    });
    if (scopeError || !scope) {
      return scopeError!;
    }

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
    if (startDate || endDate) {
      const parsedStart = startDate ? parseDateToLocal(startDate) : null;
      const parsedEnd = endDate ? parseDateToLocal(endDate) : null;
      if (startDate && !parsedStart) {
        return NextResponse.json({ error: 'Invalid startDate parameter' }, { status: 400 });
      }
      if (endDate && !parsedEnd) {
        return NextResponse.json({ error: 'Invalid endDate parameter' }, { status: 400 });
      }
      const start = parsedStart || parsedEnd!;
      const end = parsedEnd || parsedStart!;
      const keys = enumerateDateKeysDMY(start, end, 1096);
      if (!keys) {
        return NextResponse.json(
          { error: 'Invalid date range (start must be on or before end, max 3 years)' },
          { status: 400 }
        );
      }
      query.saledate = keys.length === 1 ? keys[0] : { $in: keys };
    } else if (date) {
      const normalizedDate = normalizeDateToDMY(date);
      if (!normalizedDate) {
        return NextResponse.json({ error: 'Invalid date parameter' }, { status: 400 });
      }
      query.saledate = normalizedDate;
    }
    const andParts: Record<string, unknown>[] = [];
    if (seller) query.seller = buildCaseInsensitiveExactRegex(seller);
    if (saletype && saletype !== 'all') query.saletype = saletype;
    if (paymentmethod && paymentmethod !== 'all') query.paymentmethod = paymentmethod;
    if (customerId && customerName) {
      andParts.push({
        $or: [
          { customerId },
          { customerName: buildCaseInsensitiveExactRegex(customerName) },
        ],
      });
    } else if (customerId) {
      query.customerId = customerId;
    } else if (customerName) {
      query.customerName = buildCaseInsensitiveExactRegex(customerName);
    }
    if (search) {
      const safePattern = escapeRegex(search);
      const numericSaleNo = /^\d+$/.test(search) ? parseInt(search, 10) : null;
      if (numericSaleNo !== null && Number.isFinite(numericSaleNo)) {
        andParts.push({
          $or: [
            { sale_no: numericSaleNo },
            { productname: { $regex: safePattern, $options: 'i' } },
            { customerName: { $regex: safePattern, $options: 'i' } },
          ],
        });
      } else {
        andParts.push({
          $or: [
            { productname: { $regex: safePattern, $options: 'i' } },
            { customerName: { $regex: safePattern, $options: 'i' } },
          ],
        });
      }
    }

    const baseQuery: Record<string, unknown> =
      andParts.length > 0
        ? Object.keys(query).length > 0
          ? { $and: [query, ...andParts] }
          : andParts.length === 1
          ? andParts[0]
          : { $and: andParts }
        : query;

    const scopedQuery = applyScope(baseQuery, scope);

    const [total, totalAmountResult, sales] = await Promise.all([
      Sales.countDocuments(scopedQuery),
      Sales.aggregate([
        { $match: scopedQuery },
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
      Sales.find(scopedQuery)
        .sort({ sale_no: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
    ]);

    const totalAmount =
      totalAmountResult.length > 0 ? roundCurrency(totalAmountResult[0].totalAmount || 0) : 0;

    return NextResponse.json({
      sales,
      scope: {
        label: scope.label,
        currentDeviceId: scope.currentDeviceId,
        canViewAllDevices: scope.canViewAllDevices,
        canViewOthers: scope.canViewOthers,
      },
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
