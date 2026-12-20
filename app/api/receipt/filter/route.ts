import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Sales from '@/models/Sales';
import { checkServerPermission } from '@/lib/auth/serverAuth';
import {
  applyScope,
  buildCaseInsensitiveExactRegex,
  resolveSalesScope,
} from '@/lib/auth/salesScope';
import { normalizeDateToDMY } from '@/lib/dateUtils';
import { reverseAndDeleteSales } from '@/lib/salesReversal';

export async function GET(request: Request) {
  try {
    const auth = await checkServerPermission(request, 'canManageReceipts');
    if (!auth.authorized) {
      return auth.response!;
    }

    await dbConnect();
    const { searchParams } = new URL(request.url);
    const date = searchParams.get('date');
    const seller = searchParams.get('seller');
    const saletype = searchParams.get('saletype');
    const paymentmethod = searchParams.get('paymentmethod');
    const sharedid = searchParams.get('sharedid');

    const { scope, error: scopeError } = resolveSalesScope(auth, {
      deviceParam: searchParams.get('deviceId'),
      scopeParam: searchParams.get('scope'),
    });
    if (scopeError || !scope) {
      return scopeError!;
    }

    const query: Record<string, unknown> = {};
    if (date) {
      const normalized = normalizeDateToDMY(date);
      if (!normalized) {
        return NextResponse.json(
          { success: false, message: 'Invalid date format' },
          { status: 400 }
        );
      }
      query.saledate = normalized;
    }
    if (seller && seller.trim()) query.seller = buildCaseInsensitiveExactRegex(seller);
    if (saletype && saletype !== 'all') query.saletype = saletype;
    const normalizedPayment = (paymentmethod || '').trim().toLowerCase();
    if (normalizedPayment && normalizedPayment !== 'all') query.paymentmethod = normalizedPayment;
    if (sharedid && sharedid.trim()) query.sharedid = sharedid.trim();

    const sales = await Sales.find(applyScope(query, scope))
      .sort({ regtime: -1, sale_no: -1, _id: -1 })
      .limit(500)
      .lean();

    const grouped = sales.reduce<Record<string, typeof sales>>((acc, sale) => {
      const key = sale.sharedid || String(sale._id);
      if (!acc[key]) acc[key] = [];
      acc[key].push(sale);
      return acc;
    }, {});

    return NextResponse.json({
      success: true,
      sales,
      grouped,
      scope: {
        label: scope.label,
        currentDeviceId: scope.currentDeviceId,
        canViewAllDevices: scope.canViewAllDevices,
        canViewOthers: scope.canViewOthers,
      },
    });
  } catch {
    return NextResponse.json(
      { success: false, message: 'Failed to filter receipts' },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const auth = await checkServerPermission(request, 'canManageReceipts');
    if (!auth.authorized) {
      return auth.response!;
    }

    await dbConnect();
    const { searchParams } = new URL(request.url);
    const sharedid = searchParams.get('sharedid');
    const date = searchParams.get('date');

    // Receipt deletion is limited to the sales the user is allowed to see (device + seller scope)
    const deviceParam = searchParams.get('deviceId');
    const { scope, error: scopeError } = resolveSalesScope(auth, {
      deviceParam,
      scopeParam: searchParams.get('scope'),
      includeLegacy: !deviceParam && Boolean(sharedid && sharedid.trim()),
    });
    if (scopeError || !scope) {
      return scopeError!;
    }

    let query: Record<string, unknown> | null = null;
    if (sharedid && sharedid.trim()) {
      query = { sharedid: sharedid.trim() };
    } else if (date) {
      const normalized = normalizeDateToDMY(date);
      if (!normalized) {
        return NextResponse.json(
          { success: false, message: 'Invalid date format' },
          { status: 400 }
        );
      }
      query = { saledate: normalized };
    }

    if (!query) {
      return NextResponse.json(
        { success: false, message: 'No filter provided' },
        { status: 400 }
      );
    }

    const result = await reverseAndDeleteSales(applyScope(query, scope));
    if (result.blockedByPaidCredit) {
      return NextResponse.json(
        { success: false, message: result.error },
        { status: 409 }
      );
    }

    if (result.deletedCount === 0) {
      return NextResponse.json(
        { success: false, message: 'No matching receipts found to delete', deletedCount: 0 },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      deletedCount: result.deletedCount,
      message: `Deleted ${result.deletedCount} sale record(s) and reversed inventory`,
    });
  } catch {
    return NextResponse.json(
      { success: false, message: 'Failed to delete receipts' },
      { status: 500 }
    );
  }
}
