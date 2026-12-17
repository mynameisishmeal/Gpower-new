import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import Product from '@/models/Product';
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
      return NextResponse.json({ error: 'Valid product ID is required' }, { status: 400 });
    }

    const updates: Record<string, unknown> = {};

    if (body.productname !== undefined) {
      const name = typeof body.productname === 'string' ? body.productname.trim() : '';
      if (!name) {
        return NextResponse.json({ error: 'Product name cannot be empty' }, { status: 400 });
      }
      updates.productname = name;
    }

    if (body.productprice !== undefined) {
      const price = parseFiniteNumber(body.productprice);
      if (price === null || price < 0) {
        return NextResponse.json({ error: 'Valid non-negative product price is required' }, { status: 400 });
      }
      updates.productprice = price;
    }

    if (body.productweight !== undefined) {
      const weight = parseFiniteNumber(body.productweight);
      if (weight === null || weight < 0) {
        return NextResponse.json({ error: 'Valid non-negative product weight is required' }, { status: 400 });
      }
      updates.productweight = weight;
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'No valid update fields provided' }, { status: 400 });
    }

    await dbConnect();

    if (typeof updates.productname === 'string') {
      const duplicate = await Product.findOne({
        _id: { $ne: id },
        productname: { $regex: new RegExp(`^${escapeRegex(updates.productname)}$`, 'i') },
      }).lean();
      if (duplicate) {
        return NextResponse.json(
          { error: `Product "${duplicate.productname}" already exists` },
          { status: 409 }
        );
      }
    }

    const updated = await Product.findByIdAndUpdate(
      id,
      { $set: updates },
      { new: true, runValidators: true }
    ).lean();

    if (!updated) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, product: updated });
  } catch {
    return NextResponse.json({ error: 'Failed to update product' }, { status: 500 });
  }
}
