import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import Product from '@/models/Product';
import Stock from '@/models/Stock';
import { checkServerPermission } from '@/lib/auth/serverAuth';
import { generateUniqueSerialBarcode } from '@/lib/barcode';
import {
  buildWhitespaceTolerantExactRegex,
  hasInvalidWhitespace,
  normalizeName,
  parseFiniteNumber,
} from '@/lib/dateUtils';

const BARCODE_RE = /^[a-zA-Z0-9._-]{3,64}$/;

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
    const unsets: Record<string, 1> = {};

    if (body.productname !== undefined) {
      const rawName = typeof body.productname === 'string' ? body.productname : '';
      const name = normalizeName(rawName);
      if (!name) {
        return NextResponse.json({ error: 'Product name cannot be empty' }, { status: 400 });
      }
      if (hasInvalidWhitespace(rawName)) {
        return NextResponse.json(
          { error: 'Product name cannot start/end with spaces or contain extra spaces' },
          { status: 400 }
        );
      }
      updates.productname = name;
    }

    if (body.category !== undefined) {
      if (body.category === null || body.category === '') {
        unsets.category = 1;
      } else if (typeof body.category !== 'string') {
        return NextResponse.json({ error: 'Category must be a string' }, { status: 400 });
      } else {
        const cleanCat = normalizeName(body.category).slice(0, 60);
        if (!cleanCat) {
          unsets.category = 1;
        } else {
          updates.category = cleanCat;
        }
      }
    }

    let ensureSerialIfMissing = false;
    if (body.barcode !== undefined) {
      if (body.barcode === null || body.barcode === '') {
        // Never leave a product without a scannable barcode; keep existing or assign a serial
        ensureSerialIfMissing = true;
      } else if (typeof body.barcode !== 'string') {
        return NextResponse.json(
          { error: 'Barcode must be a string' },
          { status: 400 }
        );
      } else {
        const barcode = body.barcode.trim();
        if (!barcode) {
          ensureSerialIfMissing = true;
        } else if (!BARCODE_RE.test(barcode)) {
          return NextResponse.json(
            { error: 'Barcode must be 3-64 characters (letters, digits, ., _, or -)' },
            { status: 400 }
          );
        } else {
          updates.barcode = barcode;
        }
      }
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

    if (Object.keys(updates).length === 0 && Object.keys(unsets).length === 0 && !ensureSerialIfMissing) {
      return NextResponse.json({ error: 'No valid update fields provided' }, { status: 400 });
    }

    await dbConnect();

    if (ensureSerialIfMissing && typeof updates.barcode !== 'string') {
      const current = await Product.findById(id).select('barcode').lean();
      if (!current) {
        return NextResponse.json({ error: 'Product not found' }, { status: 404 });
      }
      if (!current.barcode || !String(current.barcode).trim()) {
        updates.barcode = await generateUniqueSerialBarcode();
      }
    }

    if (Object.keys(updates).length === 0 && Object.keys(unsets).length === 0) {
      const existing = await Product.findById(id).lean();
      if (!existing) {
        return NextResponse.json({ error: 'Product not found' }, { status: 404 });
      }
      return NextResponse.json({ success: true, product: existing });
    }

    if (typeof updates.productname === 'string') {
      const duplicate = await Product.findOne({
        _id: { $ne: id },
        productname: { $regex: buildWhitespaceTolerantExactRegex(updates.productname) },
      }).lean();
      if (duplicate) {
        return NextResponse.json(
          { error: `Product "${duplicate.productname}" already exists` },
          { status: 409 }
        );
      }
    }

    if (typeof updates.barcode === 'string') {
      const [dupProductBarcode, dupStockBarcode] = await Promise.all([
        Product.findOne({ _id: { $ne: id }, barcode: updates.barcode }).select('productname').lean(),
        Stock.findOne({ barcode: updates.barcode }).select('stockname').lean(),
      ]);
      if (dupProductBarcode || dupStockBarcode) {
        return NextResponse.json(
          {
            error: `Barcode "${updates.barcode}" is already assigned to "${
              dupProductBarcode?.productname || dupStockBarcode?.stockname
            }"`,
          },
          { status: 409 }
        );
      }
    }

    const updateDoc: Record<string, unknown> = {};
    if (Object.keys(updates).length > 0) updateDoc.$set = updates;
    if (Object.keys(unsets).length > 0) updateDoc.$unset = unsets;

    const updated = await Product.findByIdAndUpdate(id, updateDoc, {
      new: true,
      runValidators: true,
    }).lean();

    if (!updated) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, product: updated });
  } catch (error: unknown) {
    if ((error as { code?: number })?.code === 11000) {
      return NextResponse.json({ error: 'Duplicate product name or barcode' }, { status: 409 });
    }
    return NextResponse.json({ error: 'Failed to update product' }, { status: 500 });
  }
}
