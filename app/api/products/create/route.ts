import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Product from '@/models/Product';
import { checkServerPermission } from '@/lib/auth/serverAuth';
import { escapeRegex, parseFiniteNumber } from '@/lib/dateUtils';

export async function POST(request: Request) {
  try {
    const auth = await checkServerPermission(request, 'canManageInventory');
    if (!auth.authorized || !auth.user) {
      return auth.response!;
    }

    const body = await request.json().catch(() => null);
    const productname = typeof body?.productname === 'string' ? body.productname.trim() : '';
    const productprice = parseFiniteNumber(body?.productprice);
    const productweight = parseFiniteNumber(body?.productweight);

    if (!productname) {
      return NextResponse.json({ error: 'Product name is required' }, { status: 400 });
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

    const product = await Product.create({
      productname,
      email: auth.user.email,
      productprice,
      productweight,
    });

    return NextResponse.json({ success: true, product }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Failed to create product' }, { status: 500 });
  }
}
