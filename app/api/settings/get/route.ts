import { NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import Settings from '@/models/Settings';
import { requireAuth, isSuperAdminRole } from '@/lib/auth/serverAuth';

export async function GET() {
  try {
    const auth = await requireAuth();
    if (!auth.authorized || !auth.user) {
      return auth.response!;
    }

    await connectDB();

    let settings = await Settings.findOne({ singletonKey: 'global' }).lean();
    if (!settings) {
      // Fall back to any legacy settings document created before singletonKey existed
      const legacy = await Settings.findOne().lean();
      if (legacy) {
        await Settings.updateOne({ _id: legacy._id }, { $set: { singletonKey: 'global' } });
        settings = { ...legacy, singletonKey: 'global' };
      } else {
        settings = await Settings.findOneAndUpdate(
          { singletonKey: 'global' },
          {
            $setOnInsert: {
              singletonKey: 'global',
              storeName: 'GPOWER CRM',
              timezone: 'Africa/Lagos',
              receiptFooter: 'Thank you!',
              lowStockThreshold: 10,
              inventoryAlertsEnabled: false,
              saleAlertsEnabled: false,
            },
          },
          { upsert: true, new: true }
        ).lean();
      }
    }

    if (settings && !settings.timezone) {
      settings = { ...settings, timezone: 'Africa/Lagos' };
    }

    // Strip admin-only alert targets and tunnel diagnostics for non-Super-Admin callers
    if (settings && !isSuperAdminRole(auth.user.role)) {
      const {
        alertEmail: _ae,
        alertTelegram: _at,
        cloudflareTunnel: _cf,
        ...safeSettings
      } = settings;
      void _ae;
      void _at;
      void _cf;
      return NextResponse.json({ success: true, settings: safeSettings });
    }

    return NextResponse.json({ success: true, settings });
  } catch {
    return NextResponse.json(
      { success: false, message: 'Failed to load settings' },
      { status: 500 }
    );
  }
}
