import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import Settings from '@/models/Settings';
import { requireSuperAdmin } from '@/lib/auth/serverAuth';
import { parseFiniteNumber } from '@/lib/dateUtils';

const STRING_FIELDS = [
  'storeName',
  'storeLogo',
  'storeAddress',
  'receiptFooter',
  'receiptDisclaimer',
  'alertEmail',
  'alertTelegram',
] as const;

const BOOLEAN_FIELDS = [
  'inventoryAlertsEnabled',
  'saleAlertsEnabled',
  'showLogo',
  'showDateTime',
  'showSeller',
  'showCustomer',
  'showDiscount',
  'showPaymentMethod',
  'autoCut',
] as const;

const SIZE_FIELDS = [
  'headerTextSize',
  'storeNameSize',
  'addressSize',
  'itemsSize',
  'priceSize',
  'totalSize',
  'footerSize',
] as const;

export async function POST(req: NextRequest) {
  try {
    const auth = await requireSuperAdmin();
    if (!auth.authorized) {
      return auth.response!;
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { success: false, message: 'Invalid settings payload' },
        { status: 400 }
      );
    }

    const updates: Record<string, unknown> = {};

    for (const field of STRING_FIELDS) {
      if (typeof body[field] === 'string') {
        const val = body[field].trim();
        if (field === 'alertEmail' && val && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) {
          return NextResponse.json(
            { success: false, message: 'Invalid alert email address' },
            { status: 400 }
          );
        }
        if (field === 'storeName' && !val) {
          return NextResponse.json(
            { success: false, message: 'Store name cannot be empty' },
            { status: 400 }
          );
        }
        updates[field] = val;
      }
    }

    for (const field of BOOLEAN_FIELDS) {
      if (typeof body[field] === 'boolean') {
        updates[field] = body[field];
      }
    }

    for (const field of SIZE_FIELDS) {
      if (body[field] !== undefined) {
        const num = parseFiniteNumber(body[field]);
        if (num === null || !Number.isInteger(num) || num < 0 || num > 3) {
          return NextResponse.json(
            { success: false, message: `${field} must be an integer between 0 and 3` },
            { status: 400 }
          );
        }
        updates[field] = num;
      }
    }

    if (body.lowStockThreshold !== undefined) {
      const threshold = parseFiniteNumber(body.lowStockThreshold);
      if (threshold === null || threshold < 1) {
        return NextResponse.json(
          { success: false, message: 'lowStockThreshold must be at least 1' },
          { status: 400 }
        );
      }
      updates.lowStockThreshold = Math.floor(threshold);
    }

    if (body.paperWidth !== undefined) {
      const width = parseFiniteNumber(body.paperWidth);
      if (width !== 58 && width !== 80) {
        return NextResponse.json(
          { success: false, message: 'paperWidth must be 58 or 80' },
          { status: 400 }
        );
      }
      updates.paperWidth = width;
    }

    if (body.lineSpacing !== undefined) {
      const spacing = parseFiniteNumber(body.lineSpacing);
      if (spacing === null || !Number.isInteger(spacing) || spacing < 0 || spacing > 2) {
        return NextResponse.json(
          { success: false, message: 'lineSpacing must be 0, 1, or 2' },
          { status: 400 }
        );
      }
      updates.lineSpacing = spacing;
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json(
        { success: false, message: 'No valid settings fields provided to update' },
        { status: 400 }
      );
    }

    await connectDB();

    // Normalize legacy document to singletonKey if present
    let target = await Settings.findOne({ singletonKey: 'global' }).select('_id').lean();
    if (!target) {
      const legacy = await Settings.findOne().select('_id').lean();
      if (legacy) {
        await Settings.updateOne({ _id: legacy._id }, { $set: { singletonKey: 'global' } });
        target = legacy;
      }
    }

    const settings = await Settings.findOneAndUpdate(
      { singletonKey: 'global' },
      { $set: updates, $setOnInsert: { singletonKey: 'global' } },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    ).lean();

    return NextResponse.json({ success: true, settings });
  } catch {
    return NextResponse.json(
      { success: false, message: 'Failed to update settings' },
      { status: 500 }
    );
  }
}
