import { NextResponse } from 'next/server';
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

export async function POST(request: Request) {
  try {
    const auth = await checkServerPermission(request, 'canManageInventory');
    if (!auth.authorized || !auth.user) {
      return auth.response!;
    }

    const body = await request.json().catch(() => null);
    const rawStockname = typeof body?.stockname === 'string' ? body.stockname : '';
    const stockname = normalizeName(rawStockname);
    const category = typeof body?.category === 'string' ? normalizeName(body.category).slice(0, 60) : '';
    const barcode = typeof body?.barcode === 'string' ? body.barcode.trim() : '';
    const stockprice = parseFiniteNumber(body?.stockprice);
    const stockquantity = parseFiniteNumber(body?.stockquantity);
    const stockweight = parseFiniteNumber(body?.stockweight);

    if (!stockname) {
      return NextResponse.json({ error: 'Stock name is required' }, { status: 400 });
    }
    if (hasInvalidWhitespace(rawStockname)) {
      return NextResponse.json(
        { error: 'Stock name cannot start/end with spaces or contain extra spaces' },
        { status: 400 }
      );
    }
    if (barcode && !BARCODE_RE.test(barcode)) {
      return NextResponse.json(
        { error: 'Barcode must be 3-64 characters (letters, digits, ., _, or -)' },
        { status: 400 }
      );
    }
    if (stockprice === null || stockprice < 0) {
      return NextResponse.json({ error: 'Valid non-negative stock price is required' }, { status: 400 });
    }
    if (stockquantity === null || stockquantity < 0) {
      return NextResponse.json({ error: 'Valid non-negative stock quantity is required' }, { status: 400 });
    }
    if (stockweight === null || stockweight < 0) {
      return NextResponse.json({ error: 'Valid non-negative stock weight is required' }, { status: 400 });
    }

    await dbConnect();

    const duplicate = await Stock.findOne({
      stockname: { $regex: buildWhitespaceTolerantExactRegex(stockname) },
    }).lean();
    if (duplicate) {
      return NextResponse.json(
        { error: `Stock item "${duplicate.stockname}" already exists` },
        { status: 409 }
      );
    }

    let finalBarcode = barcode;
    if (finalBarcode) {
      const [dupStockBarcode, dupProductBarcode] = await Promise.all([
        Stock.findOne({ barcode: finalBarcode }).select('stockname').lean(),
        Product.findOne({ barcode: finalBarcode }).select('productname').lean(),
      ]);
      if (dupStockBarcode || dupProductBarcode) {
        return NextResponse.json(
          {
            error: `Barcode "${finalBarcode}" is already assigned to "${
              dupStockBarcode?.stockname || dupProductBarcode?.productname
            }"`,
          },
          { status: 409 }
        );
      }
    } else {
      // Automatically assign the next sequential EAN-13 serial barcode so every stock item is scannable
      finalBarcode = await generateUniqueSerialBarcode();
    }

    const stock = await Stock.create({
      stockname,
      ...(category ? { category } : {}),
      barcode: finalBarcode,
      email: auth.user.email,
      stockprice,
      stockquantity,
      stockweight,
    });

    return NextResponse.json({ success: true, stock }, { status: 201 });
  } catch (error: unknown) {
    if ((error as { code?: number })?.code === 11000) {
      return NextResponse.json({ error: 'Duplicate stock name or barcode' }, { status: 409 });
    }
    return NextResponse.json({ error: 'Failed to create stock' }, { status: 500 });
  }
}
