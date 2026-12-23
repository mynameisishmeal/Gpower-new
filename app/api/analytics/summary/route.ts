import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Sales from '@/models/Sales';
import Product from '@/models/Product';
import Stock from '@/models/Stock';
import Customer from '@/models/Customer';
import Expense from '@/models/Expense';
import User from '@/models/User';
import Settings from '@/models/Settings';
import { checkServerPermission } from '@/lib/auth/serverAuth';
import {
  buildCaseInsensitiveExactRegex,
  resolveSalesScope,
} from '@/lib/auth/salesScope';
import {
  buildCatalogVisibilityFilter,
  isCatalogItemHidden,
  resolveEffectiveCatalogRestrictions,
} from '@/lib/catalogVisibility';
import {
  enumerateDateKeysDMY,
  formatDateDMY,
  formatDateDMYInTimeZone,
  formatDateISO,
  getTodayLocalInTimeZone,
  parseDateToLocal,
  roundCurrency,
} from '@/lib/dateUtils';
import { getStoreTimezone } from '@/lib/storeTime';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

type PresetType =
  | 'today'
  | 'yesterday'
  | '7d'
  | '30d'
  | '90d'
  | 'this_month'
  | 'last_month'
  | 'this_year'
  | 'all'
  | 'custom';

type GroupByType = 'day' | 'week' | 'month';

function addDays(d: Date, delta: number): Date {
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  next.setDate(next.getDate() + delta);
  return next;
}

function resolveDateRange(
  presetParam: string | null,
  startParam: string | null,
  endParam: string | null,
  daysParam: string | null,
  storeTz: string
): {
  preset: PresetType;
  start: Date | null;
  end: Date | null;
  error?: string;
} {
  const today = getTodayLocalInTimeZone(storeTz);

  // Explicit custom dates take precedence when preset is custom or omitted
  if (
    (presetParam === 'custom' || (!presetParam && (startParam || endParam))) &&
    (startParam || endParam)
  ) {
    const parsedStart = startParam ? parseDateToLocal(startParam) : null;
    const parsedEnd = endParam ? parseDateToLocal(endParam) : null;
    if (startParam && !parsedStart) {
      return { preset: 'custom', start: null, end: null, error: 'Invalid start date' };
    }
    if (endParam && !parsedEnd) {
      return { preset: 'custom', start: null, end: null, error: 'Invalid end date' };
    }
    const start = parsedStart || parsedEnd || today;
    const end = parsedEnd || parsedStart || today;
    if (start.getTime() > end.getTime()) {
      return {
        preset: 'custom',
        start: null,
        end: null,
        error: 'Start date cannot be after end date',
      };
    }
    return { preset: 'custom', start, end };
  }

  // Legacy ?days=N fallback when no preset is specified
  if (!presetParam && daysParam) {
    const rawDays = parseInt(daysParam, 10);
    const days = Number.isFinite(rawDays) ? Math.min(365, Math.max(1, rawDays)) : 7;
    return {
      preset: days === 7 ? '7d' : days === 30 ? '30d' : days === 90 ? '90d' : 'custom',
      start: addDays(today, -(days - 1)),
      end: today,
    };
  }

  switch (presetParam) {
    case 'today':
      return { preset: 'today', start: today, end: today };
    case 'yesterday': {
      const y = addDays(today, -1);
      return { preset: 'yesterday', start: y, end: y };
    }
    case '7d':
      return { preset: '7d', start: addDays(today, -6), end: today };
    case '30d':
    case null:
    case '':
      return { preset: '30d', start: addDays(today, -29), end: today };
    case '90d':
      return { preset: '90d', start: addDays(today, -89), end: today };
    case 'this_month':
      return {
        preset: 'this_month',
        start: new Date(today.getFullYear(), today.getMonth(), 1),
        end: today,
      };
    case 'last_month': {
      const start = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      const end = new Date(today.getFullYear(), today.getMonth(), 0);
      return { preset: 'last_month', start, end };
    }
    case 'this_year':
      return {
        preset: 'this_year',
        start: new Date(today.getFullYear(), 0, 1),
        end: today,
      };
    case 'all':
      return { preset: 'all', start: null, end: null };
    default:
      return { preset: '30d', start: addDays(today, -29), end: today };
  }
}

function getBucketInfo(d: Date, groupBy: GroupByType): { key: string; label: string; fullDate: string } {
  if (groupBy === 'month') {
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = `${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`;
    return { key, label, fullDate: label };
  }

  if (groupBy === 'week') {
    // Monday-based week start
    const dayOfWeek = d.getDay();
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = addDays(d, diffToMonday);
    const sunday = addDays(monday, 6);
    const key = formatDateISO(monday);
    const label = `${MONTH_NAMES[monday.getMonth()]} ${monday.getDate()}`;
    const fullDate = `${MONTH_NAMES[monday.getMonth()]} ${monday.getDate()} - ${MONTH_NAMES[sunday.getMonth()]} ${sunday.getDate()}, ${sunday.getFullYear()}`;
    return { key, label, fullDate };
  }

  return {
    key: formatDateDMY(d),
    label: `${DAY_NAMES[d.getDay()]}, ${MONTH_NAMES[d.getMonth()]} ${d.getDate()}`,
    fullDate: d.toLocaleDateString(),
  };
}

export async function GET(request: Request) {
  try {
    const auth = await checkServerPermission(request, 'canViewAnalytics');
    if (!auth.authorized) {
      return auth.response!;
    }

    const { searchParams } = new URL(request.url);
    const { scope, error: scopeError } = resolveSalesScope(auth, {
      deviceParam: searchParams.get('deviceId'),
      scopeParam: searchParams.get('scope'),
    });
    if (scopeError || !scope) {
      return scopeError!;
    }
    const scopeMatch: Record<string, unknown> =
      scope.clauses.length > 0 ? { $and: scope.clauses } : {};
    const presetParam = searchParams.get('preset');
    const startParam = searchParams.get('startDate');
    const endParam = searchParams.get('endDate');
    const daysParam = searchParams.get('days');
    const seller = (searchParams.get('seller') || '').trim();
    const saletype = (searchParams.get('saletype') || 'all').trim();
    const paymentmethod = (searchParams.get('paymentmethod') || '').trim().toLowerCase();
    const product = (searchParams.get('product') || '').trim();
    const customerId = (searchParams.get('customerId') || '').trim();
    const requestedGroupBy = (searchParams.get('groupBy') || 'auto').trim();
    const topMetric = searchParams.get('topMetric') === 'quantity' ? 'quantity' : 'revenue';
    const includeOptions = searchParams.get('includeOptions') === '1';

    const rawTop = parseInt(searchParams.get('top') || '10', 10);
    const topCount = Number.isFinite(rawTop) ? Math.min(50, Math.max(1, rawTop)) : 10;

    const storeTz = await getStoreTimezone();
    const range = resolveDateRange(presetParam, startParam, endParam, daysParam, storeTz);
    if (range.error) {
      return NextResponse.json({ success: false, message: range.error }, { status: 400 });
    }

    let periodDateKeys: string[] | null = null;
    let prevDateKeys: string[] | null = null;
    let spanDays = 0;

    if (range.start && range.end) {
      periodDateKeys = enumerateDateKeysDMY(range.start, range.end, 1096);
      if (!periodDateKeys) {
        return NextResponse.json(
          { success: false, message: 'Date range cannot exceed 3 years (1096 days)' },
          { status: 400 }
        );
      }
      spanDays = periodDateKeys.length;

      // Previous period comparison for ranges up to 366 days
      if (spanDays <= 366) {
        const prevEnd = addDays(range.start, -1);
        const prevStart = addDays(prevEnd, -(spanDays - 1));
        prevDateKeys = enumerateDateKeysDMY(prevStart, prevEnd, 366);
      }
    }

    let effectiveGroupBy: GroupByType;
    if (requestedGroupBy === 'day' || requestedGroupBy === 'week' || requestedGroupBy === 'month') {
      effectiveGroupBy = requestedGroupBy;
    } else if (!range.start || !range.end) {
      effectiveGroupBy = 'month';
    } else if (spanDays <= 45) {
      effectiveGroupBy = 'day';
    } else if (spanDays <= 180) {
      effectiveGroupBy = 'week';
    } else {
      effectiveGroupBy = 'month';
    }

    await dbConnect();

    const todayStr = formatDateDMYInTimeZone(new Date(), storeTz);

    // Build shared non-date sales filter (always constrained by the viewer's device/seller scope)
    const baseSalesFilter: Record<string, unknown> = { ...scopeMatch };
    if (seller) baseSalesFilter.seller = buildCaseInsensitiveExactRegex(seller);
    if (saletype && saletype !== 'all') baseSalesFilter.saletype = saletype;
    if (paymentmethod && paymentmethod !== 'all') baseSalesFilter.paymentmethod = paymentmethod;
    if (product) baseSalesFilter.productname = product;
    if (customerId) baseSalesFilter.customerId = customerId;

    const salesMatch: Record<string, unknown> = { ...baseSalesFilter };
    if (periodDateKeys) {
      salesMatch.saledate = { $in: periodDateKeys };
    }

    const prevSalesMatch: Record<string, unknown> | null = prevDateKeys
      ? { ...baseSalesFilter, saledate: { $in: prevDateKeys } }
      : null;

    const expenseMatch: Record<string, unknown> = {};
    if (periodDateKeys) {
      expenseMatch.expenseDate = { $in: periodDateKeys };
    }
    if (paymentmethod && paymentmethod !== 'all' && paymentmethod !== 'credit') {
      expenseMatch.paymentMethod = paymentmethod;
    }

    const amountExpr = {
      $convert: { input: '$producttotal', to: 'double', onError: 0, onNull: 0 },
    };
    const qtyExpr = {
      $convert: { input: '$productquantity', to: 'double', onError: 0, onNull: 0 },
    };
    const discountExpr = {
      $convert: { input: '$discount', to: 'double', onError: 0, onNull: 0 },
    };

    const catalogVis = await resolveEffectiveCatalogRestrictions(auth);
    const visStockFilter = buildCatalogVisibilityFilter(catalogVis, 'Cartons');
    const visProductFilter = buildCatalogVisibilityFilter(catalogVis, 'Kilos');

    const [
      settingsDoc,
      periodSummaryAgg,
      prevSummaryAgg,
      todayAgg,
      trendAgg,
      topProductsAgg,
      paymentAgg,
      saleTypeAgg,
      sellerAgg,
      customerAgg,
      expenseAgg,
      totalKiloProducts,
      totalCartonStocks,
      totalCustomers,
    ] = await Promise.all([
      Settings.findOne({ singletonKey: 'global' }).select('lowStockThreshold').lean(),
      Sales.aggregate([
        { $match: salesMatch },
        {
          $group: {
            _id: null,
            totalSales: { $sum: amountExpr },
            totalDiscount: { $sum: discountExpr },
            lineItems: { $sum: 1 },
            receiptIds: { $addToSet: '$sharedid' },
          },
        },
        {
          $project: {
            totalSales: 1,
            totalDiscount: 1,
            lineItems: 1,
            receiptCount: { $size: '$receiptIds' },
          },
        },
      ]),
      prevSalesMatch
        ? Sales.aggregate([
            { $match: prevSalesMatch },
            {
              $group: {
                _id: null,
                totalSales: { $sum: amountExpr },
                receiptIds: { $addToSet: '$sharedid' },
              },
            },
            {
              $project: {
                totalSales: 1,
                receiptCount: { $size: '$receiptIds' },
              },
            },
          ])
        : Promise.resolve([]),
      Sales.aggregate([
        { $match: { saledate: todayStr, ...scopeMatch } },
        { $group: { _id: null, todaySales: { $sum: amountExpr } } },
      ]),
      Sales.aggregate([
        { $match: salesMatch },
        {
          $group: {
            _id: '$saledate',
            sales: { $sum: amountExpr },
            receiptIds: { $addToSet: '$sharedid' },
          },
        },
      ]),
      // Accurate per-product revenue AND split-payment-safe quantity sold
      Sales.aggregate([
        { $match: salesMatch },
        {
          $group: {
            _id: {
              productname: { $ifNull: ['$productname', 'Unknown Product'] },
              sharedid: '$sharedid',
            },
            revenue: { $sum: amountExpr },
            rawQty: { $sum: qtyExpr },
            methods: { $addToSet: '$paymentmethod' },
          },
        },
        {
          $project: {
            productname: '$_id.productname',
            revenue: 1,
            quantity: {
              $divide: ['$rawQty', { $max: [1, { $size: '$methods' }] }],
            },
          },
        },
        {
          $group: {
            _id: '$productname',
            value: { $sum: '$revenue' },
            quantity: { $sum: '$quantity' },
          },
        },
        { $sort: topMetric === 'quantity' ? { quantity: -1, value: -1 } : { value: -1 } },
        { $limit: topCount },
      ]),
      Sales.aggregate([
        { $match: salesMatch },
        {
          $group: {
            _id: { $ifNull: ['$paymentmethod', 'Unknown'] },
            value: { $sum: amountExpr },
            receiptIds: { $addToSet: '$sharedid' },
          },
        },
        {
          $project: {
            value: 1,
            receiptCount: { $size: '$receiptIds' },
          },
        },
        { $sort: { value: -1 } },
      ]),
      Sales.aggregate([
        { $match: salesMatch },
        {
          $group: {
            _id: {
              saletype: { $ifNull: ['$saletype', 'Unknown'] },
              sharedid: '$sharedid',
            },
            revenue: { $sum: amountExpr },
            rawQty: { $sum: qtyExpr },
            methods: { $addToSet: '$paymentmethod' },
          },
        },
        {
          $project: {
            saletype: '$_id.saletype',
            revenue: 1,
            quantity: {
              $divide: ['$rawQty', { $max: [1, { $size: '$methods' }] }],
            },
          },
        },
        {
          $group: {
            _id: '$saletype',
            value: { $sum: '$revenue' },
            quantity: { $sum: '$quantity' },
          },
        },
        { $sort: { value: -1 } },
      ]),
      Sales.aggregate([
        { $match: salesMatch },
        {
          $group: {
            _id: { $ifNull: ['$seller', 'Unknown'] },
            value: { $sum: amountExpr },
            receiptIds: { $addToSet: '$sharedid' },
          },
        },
        {
          $project: {
            value: 1,
            receiptCount: { $size: '$receiptIds' },
          },
        },
        { $sort: { value: -1 } },
        { $limit: 15 },
      ]),
      Sales.aggregate([
        {
          $match: {
            ...salesMatch,
            customerName: { $exists: true, $nin: ['', null] },
          },
        },
        {
          $group: {
            _id: {
              customerId: { $ifNull: ['$customerId', ''] },
              customerName: '$customerName',
            },
            value: { $sum: amountExpr },
            receiptIds: { $addToSet: '$sharedid' },
          },
        },
        {
          $project: {
            customerId: '$_id.customerId',
            name: '$_id.customerName',
            value: 1,
            receiptCount: { $size: '$receiptIds' },
          },
        },
        { $sort: { value: -1 } },
        { $limit: 10 },
      ]),
      Expense.aggregate([
        { $match: expenseMatch },
        {
          $group: {
            _id: null,
            totalExpenses: { $sum: '$amount' },
            expenseCount: { $sum: 1 },
          },
        },
      ]),
      Product.countDocuments(visProductFilter),
      Stock.countDocuments(visStockFilter),
      Customer.countDocuments(),
    ]);

    const totalProducts = totalKiloProducts + totalCartonStocks;
    const lowStockThreshold = settingsDoc?.lowStockThreshold ?? 10;
    const lowStockFilter =
      Object.keys(visStockFilter).length > 0
        ? { $and: [{ stockquantity: { $lt: lowStockThreshold } }, visStockFilter] }
        : { stockquantity: { $lt: lowStockThreshold } };
    const lowStock = await Stock.countDocuments(lowStockFilter);

    // Build chronological trend buckets (day, week, or month)
    const bucketMap = new Map<
      string,
      { label: string; fullDate: string; sales: number; receiptIds: Set<string> }
    >();

    if (range.start && range.end) {
      const cursor = new Date(range.start.getTime());
      while (cursor.getTime() <= range.end.getTime()) {
        const info = getBucketInfo(cursor, effectiveGroupBy);
        if (!bucketMap.has(info.key)) {
          bucketMap.set(info.key, {
            label: info.label,
            fullDate: info.fullDate,
            sales: 0,
            receiptIds: new Set<string>(),
          });
        }
        cursor.setDate(cursor.getDate() + 1);
      }
    }

    const parsedTrendRows: Array<{
      dateObj: Date;
      sales: number;
      receiptIds: string[];
    }> = [];

    for (const row of trendAgg) {
      if (!row._id) continue;
      const dateObj = parseDateToLocal(String(row._id));
      if (!dateObj) continue;
      parsedTrendRows.push({
        dateObj,
        sales: Number(row.sales) || 0,
        receiptIds: Array.isArray(row.receiptIds) ? row.receiptIds.map(String) : [],
      });
    }

    if (!range.start || !range.end) {
      parsedTrendRows.sort((a, b) => a.dateObj.getTime() - b.dateObj.getTime());
    }

    for (const row of parsedTrendRows) {
      const info = getBucketInfo(row.dateObj, effectiveGroupBy);
      let bucket = bucketMap.get(info.key);
      if (!bucket) {
        bucket = {
          label: info.label,
          fullDate: info.fullDate,
          sales: 0,
          receiptIds: new Set<string>(),
        };
        bucketMap.set(info.key, bucket);
      }
      bucket.sales = roundCurrency(bucket.sales + row.sales);
      for (const rid of row.receiptIds) {
        bucket.receiptIds.add(rid);
      }
    }

    const weekSales = Array.from(bucketMap.values()).map((b) => ({
      date: b.label,
      sales: roundCurrency(b.sales),
      receipts: b.receiptIds.size,
      fullDate: b.fullDate,
    }));

    const totalSales = roundCurrency(periodSummaryAgg[0]?.totalSales || 0);
    const totalDiscount = roundCurrency(periodSummaryAgg[0]?.totalDiscount || 0);
    const receiptCount = Number(periodSummaryAgg[0]?.receiptCount) || 0;
    const lineItemCount = Number(periodSummaryAgg[0]?.lineItems) || 0;
    const avgOrderValue = receiptCount > 0 ? roundCurrency(totalSales / receiptCount) : 0;

    const prevTotalSales =
      prevSalesMatch !== null ? roundCurrency(prevSummaryAgg[0]?.totalSales || 0) : null;
    const prevReceiptCount =
      prevSalesMatch !== null ? Number(prevSummaryAgg[0]?.receiptCount) || 0 : null;

    const salesChangePct =
      prevTotalSales !== null && prevTotalSales > 0
        ? roundCurrency(((totalSales - prevTotalSales) / prevTotalSales) * 100)
        : prevTotalSales === 0 && totalSales > 0
        ? 100
        : null;

    const receiptsChangePct =
      prevReceiptCount !== null && prevReceiptCount > 0
        ? roundCurrency(((receiptCount - prevReceiptCount) / prevReceiptCount) * 100)
        : prevReceiptCount === 0 && receiptCount > 0
        ? 100
        : null;

    const totalExpenses = roundCurrency(expenseAgg[0]?.totalExpenses || 0);
    const expenseCount = Number(expenseAgg[0]?.expenseCount) || 0;
    const netRevenue = roundCurrency(totalSales - totalExpenses);

    let filterOptions:
      | {
          sellers: string[];
          products: string[];
          customers: Array<{ id: string; name: string }>;
        }
      | undefined;

    if (includeOptions) {
      const [userDocs, distinctSellers, stockDocs, productDocs, distinctProducts, customerDocs] =
        await Promise.all([
          scope.isSuperAdmin
            ? User.find({}).select('email').sort({ email: 1 }).lean()
            : Promise.resolve([] as Array<{ email?: string }>),
          Sales.distinct('seller', scopeMatch),
          Stock.find({}).select('_id stockname category').lean(),
          Product.find({}).select('_id productname category').lean(),
          Sales.distinct('productname', scopeMatch),
          Customer.find({}).select('_id name').sort({ name: 1 }).lean(),
        ]);

      const sellerSet = new Set<string>();
      for (const u of userDocs) {
        if (typeof u.email === 'string' && u.email.trim()) sellerSet.add(u.email.trim());
      }
      for (const s of distinctSellers) {
        if (typeof s === 'string' && s.trim()) sellerSet.add(s.trim());
      }

      const productSet = new Set<string>();
      const hiddenNamesLower = new Set<string>();
      for (const st of stockDocs) {
        const name = typeof st.stockname === 'string' ? st.stockname.trim() : '';
        if (!name) continue;
        if (isCatalogItemHidden(catalogVis, { id: String(st._id), saleType: 'Cartons', category: st.category })) {
          hiddenNamesLower.add(name.toLowerCase());
        } else {
          productSet.add(name);
        }
      }
      for (const pr of productDocs) {
        const name = typeof pr.productname === 'string' ? pr.productname.trim() : '';
        if (!name) continue;
        if (isCatalogItemHidden(catalogVis, { id: String(pr._id), saleType: 'Kilos', category: pr.category })) {
          hiddenNamesLower.add(name.toLowerCase());
        } else {
          productSet.add(name);
        }
      }
      for (const p of distinctProducts) {
        if (typeof p === 'string' && p.trim() && !hiddenNamesLower.has(p.trim().toLowerCase())) {
          productSet.add(p.trim());
        }
      }

      filterOptions = {
        sellers: Array.from(sellerSet).sort((a, b) => a.localeCompare(b)),
        products: Array.from(productSet).sort((a, b) => a.localeCompare(b)),
        customers: customerDocs
          .filter((c) => typeof c.name === 'string' && c.name.trim())
          .map((c) => ({
            id: String(c._id),
            name: c.name.trim(),
          })),
      };
    }

    const requestedDevice = (searchParams.get('deviceId') || '').trim();
    const requestedScope = (searchParams.get('scope') || '').trim();
    const expensesAreStoreWide = Boolean(
      seller ||
        (saletype && saletype !== 'all') ||
        product ||
        customerId ||
        paymentmethod === 'credit' ||
        !scope.canViewAllDevices ||
        (requestedDevice && requestedDevice !== 'all') ||
        requestedScope === 'mine' ||
        !scope.canViewOthers
    );

    return NextResponse.json({
      success: true,
      data: {
        scope: {
          label: scope.label,
          canViewAllDevices: scope.canViewAllDevices,
          canViewOthers: scope.canViewOthers,
        },
        expensesAreStoreWide,
        totalSales,
        todaySales: roundCurrency(todayAgg[0]?.todaySales || 0),
        totalDiscount,
        receiptCount,
        lineItemCount,
        avgOrderValue,
        totalExpenses,
        expenseCount,
        netRevenue,
        previousPeriod:
          prevTotalSales !== null
            ? {
                totalSales: prevTotalSales,
                receiptCount: prevReceiptCount || 0,
                salesChangePct,
                receiptsChangePct,
              }
            : null,
        totalProducts,
        lowStock,
        totalCustomers,
        effectiveGroupBy,
        appliedRange: {
          preset: range.preset,
          startDate: range.start ? formatDateISO(range.start) : null,
          endDate: range.end ? formatDateISO(range.end) : null,
        },
        weekSales,
        topProducts: topProductsAgg.map((row) => ({
          name: String(row._id || 'Unknown Product'),
          value: roundCurrency(row.value || 0),
          quantity: roundCurrency(row.quantity || 0),
        })),
        paymentMethods: paymentAgg.map((row) => ({
          name: String(row._id || 'Unknown'),
          value: roundCurrency(row.value || 0),
          receiptCount: Number(row.receiptCount) || 0,
        })),
        salesByType: saleTypeAgg.map((row) => ({
          name: String(row._id || 'Unknown'),
          value: roundCurrency(row.value || 0),
          quantity: roundCurrency(row.quantity || 0),
        })),
        salesBySeller: sellerAgg.map((row) => ({
          name: String(row._id || 'Unknown'),
          value: roundCurrency(row.value || 0),
          receiptCount: Number(row.receiptCount) || 0,
        })),
        topCustomers: customerAgg.map((row) => ({
          id: String(row.customerId || ''),
          name: String(row.name || 'Walk-in'),
          value: roundCurrency(row.value || 0),
          receiptCount: Number(row.receiptCount) || 0,
        })),
        ...(filterOptions ? { filterOptions } : {}),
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
