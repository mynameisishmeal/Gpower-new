import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import connectDB from '@/lib/mongodb';
import User from '@/models/User';
import { requireSuperAdmin } from '@/lib/auth/serverAuth';
import { isValidDeviceId } from '@/lib/device';
import { sanitizeCatalogRestrictions } from '@/lib/catalogVisibility';

const ALLOWED_PERMISSION_KEYS = [
  'canViewDashboard',
  'canSell',
  'canViewSales',
  'canReprint',
  'canManageReceipts',
  'canViewInventory',
  'canManageInventory',
  'canViewCustomers',
  'canManageCustomers',
  'canViewFinance',
  'canManageFinance',
  'canViewAnalytics',
  'canManageUsers',
  'canManagePrinters',
  'canViewSettings',
  'canViewAllDevices',
  'canViewOthersSales',
] as const;

export async function POST(req: NextRequest) {
  try {
    const auth = await requireSuperAdmin();
    if (!auth.authorized) {
      return auth.response!;
    }

    const body = await req.json().catch(() => null);
    const userId = body?.userId;
    const permissions = body?.permissions;

    if (typeof userId !== 'string' || !mongoose.Types.ObjectId.isValid(userId)) {
      return NextResponse.json(
        { success: false, message: 'Valid User ID is required' },
        { status: 400 }
      );
    }

    if (
      permissions !== undefined &&
      (!permissions || typeof permissions !== 'object' || Array.isArray(permissions))
    ) {
      return NextResponse.json(
        { success: false, message: 'Valid permissions object is required' },
        { status: 400 }
      );
    }

    // Build dot-notation $set so partial permission payloads never wipe unspecified keys
    const setOps: Record<string, unknown> = {};
    if (permissions && typeof permissions === 'object') {
      for (const key of ALLOWED_PERMISSION_KEYS) {
        if (typeof (permissions as Record<string, unknown>)[key] === 'boolean') {
          setOps[`permissions.${key}`] = (permissions as Record<string, boolean>)[key];
        }
      }
    }

    // Super Admin assigns which extra devices this user may view (own device is always included)
    if (Array.isArray(body?.allowedDeviceIds)) {
      setOps.allowedDeviceIds = Array.from(
        new Set(
          (body.allowedDeviceIds as unknown[]).filter(
            (id): id is string => isValidDeviceId(id)
          )
        )
      ).slice(0, 100);
    }

    // Super Admin assigns which categories, sale types, or specific items are hidden for this user
    if (body?.catalogRestrictions !== undefined) {
      setOps.catalogRestrictions = sanitizeCatalogRestrictions(body.catalogRestrictions);
    }

    if (Object.keys(setOps).length === 0) {
      return NextResponse.json(
        { success: false, message: 'No valid permission or visibility updates provided' },
        { status: 400 }
      );
    }

    await connectDB();
    const user = await User.findByIdAndUpdate(
      userId,
      { $set: setOps },
      { new: true, runValidators: true }
    )
      .select('-password')
      .lean();

    if (!user) {
      return NextResponse.json({ success: false, message: 'User not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, user });
  } catch {
    return NextResponse.json(
      { success: false, message: 'Failed to update permissions' },
      { status: 500 }
    );
  }
}
