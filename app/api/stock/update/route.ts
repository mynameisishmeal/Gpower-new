import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import Stock from '@/models/Stock';
import { checkServerPermission } from '@/lib/auth/serverAuth';
import { escapeRegex, parseFiniteNumber } from '@/lib/dateUtils';

export async function PUT(request: Request) {
  try {
    const auth = await checkServerPermission(request, 'canManageInventory');
    if (!auth.authorized) {
      return auth.response!;
    }

    const body = await request.json().catch(() => null);
    const id = typeof body?.id === 'string' ? body.id : '';

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Valid stock ID is required' }, { status: 400 });
    }

    const updates: Record<string, unknown> = {};

    if (body.stockname !== undefined) {
      const name = typeof body.stockname === 'string' ? body.stockname.trim() : '';
      if (!name) {
        return NextResponse.json({ error: 'Stock name cannot be empty' }, { status: 400 });
      }
      updates.stockname = name;
    }

    if (body.stockprice !== undefined) {
      const price = parseFiniteNumber(body.stockprice);
      if (price === null || price < 0) {
        return NextResponse.json({ error: 'Valid non-negative stock price is required' }, { status: 400 });
      }
      updates.stockprice = price;
    }

    // Use parseFiniteNumber (float) instead of parseInt so fractional cartons (e.g. 9.5) are preserved
    if (body.stockquantity !== undefined) {
      const qty = parseFiniteNumber(body.stockquantity);
      if (qty === null || qty < 0) {
        return NextResponse.json({ error: 'Valid non-negative stock quantity is required' }, { status: 400 });
      }
      updates.stockquantity = qty;
    }

    if (body.stockweight !== undefined) {
      const weight = parseFiniteNumber(body.stockweight);
      if (weight === null || weight < 0) {
        return NextResponse.json({ error: 'Valid non-negative stock weight is required' }, { status: 400 });
      }
      updates.stockweight = weight;
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'No valid update fields provided' }, { status: 400 });
    }

    await dbConnect();

    if (typeof updates.stockname === 'string') {
      const duplicate = await Stock.findOne({
        _id: { $ne: id },
        stockname: { $regex: new RegExp(`^${escapeRegex(updates.stockname)}$`, 'i') },
      }).lean();
      if (duplicate) {
        return NextResponse.json(
          { error: `Stock item "${duplicate.stockname}" already exists` },
          { status: 409 }
        );
      }
    }

    const updated = await Stock.findByIdAndUpdate(
      id,
      { $set: updates },
      { new: true, runValidators: true }
    ).lean();

    if (!updated) {
      return NextResponse.json({ error: 'Stock item not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, stock: updated });
  } catch {
    return NextResponse.json({ error: 'Failed to update stock' }, { status: 500 });
  }
}
