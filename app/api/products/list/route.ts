import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Product from '@/models/Product';
import { checkAnyServerPermission } from '@/lib/auth/serverAuth';

export async function GET(request: Request) {
  try {
    const auth = await checkAnyServerPermission(request, [
      'canViewInventory',
      'canManageInventory',
      'canSell',
      'canViewAnalytics',
    ]);
    if (!auth.authorized) {
      return auth.response!;
    }

    await dbConnect();
    const products = await Product.find({}).sort({ productname: 1 }).lean();

    const productsWithDefaults = products.map((p) => ({
      ...p,
      productweight: p.productweight || 0,
      productquantity: p.productquantity || 0,
    }));

    return NextResponse.json({ products: productsWithDefaults });
  } catch (error) {
    console.error('Products list error:', error);
    return NextResponse.json({ error: 'Failed to fetch products' }, { status: 500 });
  }
}
