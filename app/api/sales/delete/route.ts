import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import { checkServerPermission } from '@/lib/auth/serverAuth';
import { applyScope, resolveSalesScope } from '@/lib/auth/salesScope';
import { normalizeDateToDMY } from '@/lib/dateUtils';
import { reverseAndDeleteSales } from '@/lib/salesReversal';

export async function DELETE(request: Request) {
  try {
    const auth = await checkServerPermission(request, 'canManageReceipts');
    if (!auth.authorized) {
      return auth.response!;
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    const sharedid = searchParams.get('sharedid');
    const saledate = searchParams.get('saledate');
    const deviceParam = searchParams.get('deviceId');

    const { scope, error: scopeError } = resolveSalesScope(auth, {
      deviceParam,
      scopeParam: searchParams.get('scope'),
      includeLegacy: !deviceParam && Boolean(id || sharedid),
    });
    if (scopeError || !scope) {
      return scopeError!;
    }

    const query: Record<string, unknown> = {};

    if (id) {
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return NextResponse.json({ error: 'Invalid sale ID' }, { status: 400 });
      }
      query._id = id;
    } else if (sharedid && sharedid.trim()) {
      query.sharedid = sharedid.trim();
    } else if (saledate) {
      const normalized = normalizeDateToDMY(saledate);
      if (!normalized) {
        return NextResponse.json({ error: 'Invalid saledate format' }, { status: 400 });
      }
      query.saledate = normalized;
    } else {
      return NextResponse.json(
        { error: 'Provide id, sharedid, or saledate to delete' },
        { status: 400 }
      );
    }

    await dbConnect();
    const result = await reverseAndDeleteSales(applyScope(query, scope), {
      singleRow: Boolean(id),
    });

    if (result.blockedByPaidCredit || result.blockedBySplitReceipt) {
      return NextResponse.json({ success: false, error: result.error }, { status: 409 });
    }

    if (result.deletedCount === 0) {
      return NextResponse.json({ success: false, error: 'No matching sales found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, deletedCount: result.deletedCount });
  } catch {
    return NextResponse.json({ error: 'Failed to delete sales' }, { status: 500 });
  }
}
