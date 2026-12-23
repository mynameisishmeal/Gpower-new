import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import Settings from '@/models/Settings';
import { requireSuperAdmin } from '@/lib/auth/serverAuth';
import { isValidTimeZone, parseFiniteNumber } from '@/lib/dateUtils';
import { invalidateStoreTimezoneCache } from '@/lib/storeTime';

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

    if (body.timezone !== undefined) {
      if (typeof body.timezone !== 'string' || !isValidTimeZone(body.timezone)) {
        return NextResponse.json(
          { success: false, message: 'Invalid timezone (expected an IANA timezone like Africa/Lagos)' },
          { status: 400 }
        );
      }
      updates.timezone = body.timezone.trim();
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

    if (body.serverEndpoints !== undefined) {
      if (!Array.isArray(body.serverEndpoints) || body.serverEndpoints.length > 20) {
        return NextResponse.json(
          { success: false, message: 'serverEndpoints must be an array of at most 20 servers' },
          { status: 400 }
        );
      }
      const VALID_TYPES = new Set(['local-pc', 'cloudflare', 'vps', 'vercel', 'custom']);
      const seenIds = new Set<string>();
      const cleanedServers: Array<{
        id: string;
        name: string;
        url: string;
        type: 'local-pc' | 'cloudflare' | 'vps' | 'vercel' | 'custom';
        priority: number;
        enabled: boolean;
      }> = [];

      for (let i = 0; i < body.serverEndpoints.length; i++) {
        const entry = body.serverEndpoints[i] as Record<string, unknown> | null;
        if (!entry || typeof entry !== 'object') {
          return NextResponse.json(
            { success: false, message: `Invalid server entry at index ${i}` },
            { status: 400 }
          );
        }
        const name = typeof entry.name === 'string' ? entry.name.trim() : '';
        const rawUrl = typeof entry.url === 'string' ? entry.url.trim().replace(/\/+$/, '') : '';
        const type =
          typeof entry.type === 'string' && VALID_TYPES.has(entry.type)
            ? (entry.type as 'local-pc' | 'cloudflare' | 'vps' | 'vercel' | 'custom')
            : 'custom';
        const priority = parseFiniteNumber(entry.priority ?? i + 1);
        const enabled = typeof entry.enabled === 'boolean' ? entry.enabled : true;
        const id =
          typeof entry.id === 'string' && entry.id.trim()
            ? entry.id.trim().slice(0, 64)
            : `srv-${i + 1}`;

        if (!name || name.length > 80) {
          return NextResponse.json(
            { success: false, message: 'Each server must have a name (1-80 chars)' },
            { status: 400 }
          );
        }
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(rawUrl);
        } catch {
          return NextResponse.json(
            { success: false, message: `Invalid URL for server "${name}"` },
            { status: 400 }
          );
        }
        if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
          return NextResponse.json(
            { success: false, message: `Server "${name}" URL must use http:// or https://` },
            { status: 400 }
          );
        }
        if (priority === null || !Number.isInteger(priority) || priority < 1 || priority > 99) {
          return NextResponse.json(
            { success: false, message: `Priority for "${name}" must be an integer between 1 and 99` },
            { status: 400 }
          );
        }
        const uniqueId = seenIds.has(id) ? `${id}-${i + 1}` : id;
        seenIds.add(uniqueId);

        cleanedServers.push({
          id: uniqueId,
          name,
          url: parsedUrl.origin + parsedUrl.pathname.replace(/\/+$/, ''),
          type,
          priority,
          enabled,
        });
      }

      cleanedServers.sort((a, b) => a.priority - b.priority);
      updates.serverEndpoints = cleanedServers;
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

    if (updates.timezone) {
      invalidateStoreTimezoneCache();
    }

    return NextResponse.json({ success: true, settings });
  } catch {
    return NextResponse.json(
      { success: false, message: 'Failed to update settings' },
      { status: 500 }
    );
  }
}
