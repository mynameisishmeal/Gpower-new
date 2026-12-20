import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Device from '@/models/Device';
import { requireAuth, isSuperAdminRole } from '@/lib/auth/serverAuth';
import { sanitizeCatalogRestrictions } from '@/lib/catalogVisibility';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * Lists the devices the signed-in user may filter by.
 *  - Super Admin (or canViewAllDevices): every registered device
 *  - Everyone else: their own device + devices assigned by the Super Admin
 */
export async function GET() {
  try {
    const auth = await requireAuth();
    if (!auth.authorized || !auth.user) {
      return auth.response!;
    }

    await dbConnect();
    const perms = (auth.user.permissions || {}) as Record<string, boolean | undefined>;
    const isSuperAdmin = isSuperAdminRole(auth.user.role);
    const canViewAllDevices = isSuperAdmin || perms.canViewAllDevices === true;
    const canViewOthers = isSuperAdmin || perms.canViewOthersSales !== false;
    const currentDeviceId = auth.device?.deviceId || '';

    const query: Record<string, unknown> = canViewAllDevices
      ? {}
      : {
          deviceId: {
            $in: Array.from(
              new Set(
                [currentDeviceId, ...(auth.user.allowedDeviceIds || [])].filter(Boolean)
              )
            ),
          },
        };

    const docs = await Device.find(query).sort({ lastSeenAt: -1 }).limit(200).lean();

    return NextResponse.json({
      success: true,
      currentDeviceId,
      canViewAllDevices,
      canViewOthers,
      isSuperAdmin,
      devices: docs.map((d) => ({
        deviceId: d.deviceId,
        name: d.name,
        type: d.type,
        lastSeenAt: d.lastSeenAt,
        lastSellerEmail: d.lastSellerEmail || '',
        isCurrent: d.deviceId === currentDeviceId,
        ...(isSuperAdmin
          ? { catalogRestrictions: sanitizeCatalogRestrictions(d.catalogRestrictions) }
          : {}),
      })),
    });
  } catch {
    return NextResponse.json(
      { success: false, message: 'Failed to load devices' },
      { status: 500 }
    );
  }
}
