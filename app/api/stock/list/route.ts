import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Stock from '@/models/Stock';
import { checkAnyServerPermission } from '@/lib/auth/serverAuth';
import {
  buildCatalogVisibilityFilter,
  canBypassVisibilityForInventory,
  resolveEffectiveCatalogRestrictions,
} from '@/lib/catalogVisibility';

export async function GET(request: NextRequest) {
  try {
    const auth = await checkAnyServerPermission(request, [
      'canViewInventory',
      'canManageInventory',
      'canSell',
      'canViewDashboard',
      'canViewAnalytics',
    ]);
    if (!auth.authorized) {
      return auth.response!;
    }

    await dbConnect();

    const bypass = canBypassVisibilityForInventory(auth, request);
    const filter = bypass
      ? {}
      : buildCatalogVisibilityFilter(await resolveEffectiveCatalogRestrictions(auth), 'Cartons');

    const stocks = await Stock.find(filter)
      .select('stockname category barcode stockprice stockquantity stockweight')
      .sort({ stockname: 1 })
      .lean();

    const categories = Array.from(
      new Set(
        stocks
          .map((s) => (typeof s.category === 'string' ? s.category.trim() : ''))
          .filter(Boolean)
      )
    ).sort((a, b) => a.localeCompare(b));

    return NextResponse.json({
      success: true,
      stocks,
      categories,
    });
  } catch (error) {
    console.error('Stock list error:', error);
    return NextResponse.json(
      { success: false, message: 'Failed to load stock items' },
      { status: 500 }
    );
  }
}
