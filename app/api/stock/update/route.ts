import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import Stock from '@/models/Stock';
import Product from '@/models/Product';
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
      return NextResponse.json({ error: 'Valid stock ID is required' }, { status: 400 });
    }

    const updates: Record<string, unknown> = {};
    const unsets: Record<string, 1> = {};

    if (body.stockname !== undefined) {
      const rawName = typeof body.stockname === 'string' ? body.stockname : '';
      const name = normalizeName(rawName);
      if (!name) {
        return NextResponse.json({ error: 'Stock name cannot be empty' }, { status: 400 });
      }
      if (hasInvalidWhitespace(rawName)) {
        return NextResponse.json(
          { error: 'Stock name cannot start/end with spaces or contain extra spaces' },
          { status: 400 }
        );
      }
      updates.stockname = name;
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
        // Never leave a stock item without a scannable barcode; keep existing or assign a serial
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

    if (Object.keys(updates).length === 0 && Object.keys(unsets).length === 0 && !ensureSerialIfMissing) {
      return NextResponse.json({ error: 'No valid update fields provided' }, { status: 400 });
    }

    await dbConnect();

    if (ensureSerialIfMissing && typeof updates.barcode !== 'string') {
      const current = await Stock.findById(id).select('barcode').lean();
      if (!current) {
        return NextResponse.json({ error: 'Stock item not found' }, { status: 404 });
      }
      if (!current.barcode || !String(current.barcode).trim()) {
        updates.barcode = await generateUniqueSerialBarcode();
      }
    }

    if (Object.keys(updates).length === 0 && Object.keys(unsets).length === 0) {
      const existing = await Stock.findById(id).lean();
      if (!existing) {
        return NextResponse.json({ error: 'Stock item not found' }, { status: 404 });
      }
      return NextResponse.json({ success: true, stock: existing });
    }

    if (typeof updates.stockname === 'string') {
      const duplicate = await Stock.findOne({
        _id: { $ne: id },
        stockname: { $regex: buildWhitespaceTolerantExactRegex(updates.stockname) },
      }).lean();
      if (duplicate) {
        return NextResponse.json(
          { error: `Stock item "${duplicate.stockname}" already exists` },
          { status: 409 }
        );
      }
    }

    if (typeof updates.barcode === 'string') {
      const [dupStockBarcode, dupProductBarcode] = await Promise.all([
        Stock.findOne({ _id: { $ne: id }, barcode: updates.barcode }).select('stockname').lean(),
        Product.findOne({ barcode: updates.barcode }).select('productname').lean(),
      ]);
      if (dupStockBarcode || dupProductBarcode) {
        return NextResponse.json(
          {
            error: `Barcode "${updates.barcode}" is already assigned to "${
              dupStockBarcode?.stockname || dupProductBarcode?.productname
            }"`,
          },
          { status: 409 }
        );
      }
    }

    const updateDoc: Record<string, unknown> = {};
    if (Object.keys(updates).length > 0) updateDoc.$set = updates;
    if (Object.keys(unsets).length > 0) updateDoc.$unset = unsets;

    const updated = await Stock.findByIdAndUpdate(id, updateDoc, {
      new: true,
      runValidators: true,
    }).lean();

    if (!updated) {
      return NextResponse.json({ error: 'Stock item not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, stock: updated });
  } catch (error: unknown) {
    if ((error as { code?: number })?.code === 11000) {
      return NextResponse.json({ error: 'Duplicate stock name or barcode' }, { status: 409 });
    }
    return NextResponse.json({ error: 'Failed to update stock' }, { status: 500 });
  }
}
