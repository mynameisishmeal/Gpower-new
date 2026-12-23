import { NextResponse } from 'next/server';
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

export async function POST(request: Request) {
  try {
    const auth = await checkServerPermission(request, 'canManageInventory');
    if (!auth.authorized || !auth.user) {
      return auth.response!;
    }

    const body = await request.json().catch(() => null);
    const rawProductname = typeof body?.productname === 'string' ? body.productname : '';
    const productname = normalizeName(rawProductname);
    const category = typeof body?.category === 'string' ? normalizeName(body.category).slice(0, 60) : '';
    const barcode = typeof body?.barcode === 'string' ? body.barcode.trim() : '';
    const productprice = parseFiniteNumber(body?.productprice);
    const productweight = parseFiniteNumber(body?.productweight);

    if (!productname) {
      return NextResponse.json({ error: 'Product name is required' }, { status: 400 });
    }
    if (hasInvalidWhitespace(rawProductname)) {
      return NextResponse.json(
        { error: 'Product name cannot start/end with spaces or contain extra spaces' },
        { status: 400 }
      );
    }
    if (barcode && !BARCODE_RE.test(barcode)) {
      return NextResponse.json(
        { error: 'Barcode must be 3-64 characters (letters, digits, ., _, or -)' },
        { status: 400 }
      );
    }
    if (productprice === null || productprice < 0) {
      return NextResponse.json({ error: 'Valid non-negative product price is required' }, { status: 400 });
    }
    if (productweight === null || productweight < 0) {
      return NextResponse.json({ error: 'Valid non-negative product weight is required' }, { status: 400 });
    }

    await dbConnect();

    const duplicate = await Product.findOne({
      productname: { $regex: buildWhitespaceTolerantExactRegex(productname) },
    }).lean();
    if (duplicate) {
      return NextResponse.json(
        { error: `Product "${duplicate.productname}" already exists` },
        { status: 409 }
      );
    }

    let finalBarcode = barcode;
    if (finalBarcode) {
      const [dupProductBarcode, dupStockBarcode] = await Promise.all([
        Product.findOne({ barcode: finalBarcode }).select('productname').lean(),
        Stock.findOne({ barcode: finalBarcode }).select('stockname').lean(),
      ]);
      if (dupProductBarcode || dupStockBarcode) {
        return NextResponse.json(
          {
            error: `Barcode "${finalBarcode}" is already assigned to "${
              dupProductBarcode?.productname || dupStockBarcode?.stockname
            }"`,
          },
          { status: 409 }
        );
      }
    } else {
      // Automatically assign the next sequential EAN-13 serial barcode so every product is scannable
      finalBarcode = await generateUniqueSerialBarcode();
    }

    const product = await Product.create({
      productname,
      ...(category ? { category } : {}),
      barcode: finalBarcode,
      email: auth.user.email,
      productprice,
      productweight,
    });

    return NextResponse.json({ success: true, product }, { status: 201 });
  } catch (error: unknown) {
    if ((error as { code?: number })?.code === 11000) {
      return NextResponse.json({ error: 'Duplicate product name or barcode' }, { status: 409 });
    }
    return NextResponse.json({ error: 'Failed to create product' }, { status: 500 });
  }
}
