import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Product from '@/models/Product';
import Stock from '@/models/Stock';
import { checkServerPermission } from '@/lib/auth/serverAuth';
import { escapeRegex, parseFiniteNumber } from '@/lib/dateUtils';

const BARCODE_RE = /^[a-zA-Z0-9._-]{3,64}$/;

export async function POST(request: Request) {
  try {
    const auth = await checkServerPermission(request, 'canManageInventory');
    if (!auth.authorized || !auth.user) {
      return auth.response!;
    }

    const body = await request.json().catch(() => null);
    const productname = typeof body?.productname === 'string' ? body.productname.trim() : '';
    const barcode = typeof body?.barcode === 'string' ? body.barcode.trim() : '';
    const productprice = parseFiniteNumber(body?.productprice);
    const productweight = parseFiniteNumber(body?.productweight);

    if (!productname) {
      return NextResponse.json({ error: 'Product name is required' }, { status: 400 });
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
      productname: { $regex: new RegExp(`^${escapeRegex(productname)}$`, 'i') },
    }).lean();
    if (duplicate) {
      return NextResponse.json(
        { error: `Product "${duplicate.productname}" already exists` },
        { status: 409 }
      );
    }

    if (barcode) {
      const [dupProductBarcode, dupStockBarcode] = await Promise.all([
        Product.findOne({ barcode }).select('productname').lean(),
        Stock.findOne({ barcode }).select('stockname').lean(),
      ]);
      if (dupProductBarcode || dupStockBarcode) {
        return NextResponse.json(
          {
            error: `Barcode "${barcode}" is already assigned to "${
              dupProductBarcode?.productname || dupStockBarcode?.stockname
            }"`,
          },
          { status: 409 }
        );
      }
    }

    const product = await Product.create({
      productname,
      ...(barcode ? { barcode } : {}),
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
