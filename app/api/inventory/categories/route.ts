import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import Stock from '@/models/Stock';
import Product from '@/models/Product';
import { checkServerPermission, requireAuth } from '@/lib/auth/serverAuth';
import { normalizeName } from '@/lib/dateUtils';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/** Returns sorted distinct categories currently used across Stock (Cartons) and Product (Kilos). */
export async function GET() {
  try {
    const auth = await requireAuth();
    if (!auth.authorized) {
      return auth.response!;
    }

    await dbConnect();
    const [stockCats, productCats] = await Promise.all([
      Stock.distinct('category'),
      Product.distinct('category'),
    ]);

    const merged = new Map<string, string>();
    for (const raw of [...stockCats, ...productCats]) {
      if (typeof raw !== 'string') continue;
      const clean = normalizeName(raw).slice(0, 60);
      if (!clean) continue;
      const lower = clean.toLowerCase();
      if (!merged.has(lower)) merged.set(lower, clean);
    }

    const categories = Array.from(merged.values()).sort((a, b) => a.localeCompare(b));
    return NextResponse.json({ success: true, categories });
  } catch {
    return NextResponse.json(
      { success: false, message: 'Failed to load categories' },
      { status: 500 }
    );
  }
}

/** Bulk-assign or clear a category on selected Stock (Carton) and/or Product (Kilo) items. */
export async function POST(request: Request) {
  try {
    const auth = await checkServerPermission(request, 'canManageInventory');
    if (!auth.authorized) {
      return auth.response!;
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ success: false, message: 'Invalid JSON body' }, { status: 400 });
    }

    const rawCategory = typeof body.category === 'string' ? normalizeName(body.category).slice(0, 60) : '';
    const stockIds = Array.isArray(body.stockIds)
      ? body.stockIds
          .filter((id: unknown): id is string => typeof id === 'string' && mongoose.Types.ObjectId.isValid(id))
          .slice(0, 500)
      : [];
    const productIds = Array.isArray(body.productIds)
      ? body.productIds
          .filter((id: unknown): id is string => typeof id === 'string' && mongoose.Types.ObjectId.isValid(id))
          .slice(0, 500)
      : [];

    if (stockIds.length === 0 && productIds.length === 0) {
      return NextResponse.json(
        { success: false, message: 'Select at least one stock or product item' },
        { status: 400 }
      );
    }

    await dbConnect();
    const updateOp = rawCategory
      ? { $set: { category: rawCategory } }
      : { $unset: { category: 1 } };

    const [stockRes, prodRes] = await Promise.all([
      stockIds.length > 0
        ? Stock.updateMany({ _id: { $in: stockIds } }, updateOp)
        : Promise.resolve({ modifiedCount: 0 }),
      productIds.length > 0
        ? Product.updateMany({ _id: { $in: productIds } }, updateOp)
        : Promise.resolve({ modifiedCount: 0 }),
    ]);

    return NextResponse.json({
      success: true,
      category: rawCategory,
      updatedStocks: stockRes.modifiedCount ?? 0,
      updatedProducts: prodRes.modifiedCount ?? 0,
    });
  } catch {
    return NextResponse.json(
      { success: false, message: 'Failed to update categories' },
      { status: 500 }
    );
  }
}
