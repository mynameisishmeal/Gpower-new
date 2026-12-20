import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Product from '@/models/Product';
import { checkAnyServerPermission } from '@/lib/auth/serverAuth';
import {
  buildCatalogVisibilityFilter,
  canBypassVisibilityForInventory,
  resolveEffectiveCatalogRestrictions,
} from '@/lib/catalogVisibility';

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
    const bypass = canBypassVisibilityForInventory(auth, request);
    const filter = bypass
      ? {}
      : buildCatalogVisibilityFilter(await resolveEffectiveCatalogRestrictions(auth), 'Kilos');

    const products = await Product.find(filter).sort({ productname: 1 }).lean();

    const productsWithDefaults = products.map((p) => ({
      ...p,
      category: typeof p.category === 'string' ? p.category : '',
      productweight: p.productweight || 0,
      productquantity: p.productquantity || 0,
    }));

    const categories = Array.from(
      new Set(
        productsWithDefaults
          .map((p) => p.category.trim())
          .filter(Boolean)
      )
    ).sort((a, b) => a.localeCompare(b));

    return NextResponse.json({ products: productsWithDefaults, categories });
  } catch (error) {
    console.error('Products list error:', error);
    return NextResponse.json({ error: 'Failed to fetch products' }, { status: 500 });
  }
}
