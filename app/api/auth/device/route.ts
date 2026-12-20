import { NextRequest, NextResponse } from 'next/server';
import { isSuperAdminRole, requireAuth } from '@/lib/auth/serverAuth';
import { createSession, getSessionCookieOptions } from '@/lib/auth/session';
import dbConnect from '@/lib/mongodb';
import Device from '@/models/Device';
import { registerDevice, sanitizeDeviceInput } from '@/lib/device';
import { getDeviceCatalogRestrictions, sanitizeCatalogRestrictions } from '@/lib/catalogVisibility';

export const dynamic = 'force-dynamic';

/**
 * Binds the current signed session to a device (used for sessions created before devices existed,
 * or when a permitted user refreshes their terminal binding). Re-issues the signed session cookie.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth();
    if (!auth.authorized || !auth.user) {
      return auth.response!;
    }

    const body = await request.json().catch(() => null);
    const input = sanitizeDeviceInput(body);
    if (!input) {
      return NextResponse.json(
        { success: false, message: 'A valid deviceId is required' },
        { status: 400 }
      );
    }

    await dbConnect();

    const isSuperAdmin = isSuperAdminRole(auth.user.role);
    const perms = (auth.user.permissions || {}) as Record<string, boolean | undefined>;
    const canViewAllDevices = isSuperAdmin || perms.canViewAllDevices === true;
    const allowedDeviceIds = Array.isArray(auth.user.allowedDeviceIds)
      ? auth.user.allowedDeviceIds
      : [];
    const currentDeviceId = auth.device?.deviceId || '';
    const userEmail = (auth.user.email || '').trim().toLowerCase();

    const existingDevice = await Device.findOne({ deviceId: input.deviceId }).lean();
    if (existingDevice) {
      const isSameDevice = currentDeviceId === input.deviceId;
      const isLegacySelfOwned =
        !currentDeviceId &&
        (!existingDevice.lastSellerEmail ||
          existingDevice.lastSellerEmail.trim().toLowerCase() === userEmail);
      const isPermitted =
        isSameDevice ||
        canViewAllDevices ||
        allowedDeviceIds.includes(input.deviceId) ||
        isLegacySelfOwned;

      if (!isPermitted) {
        return NextResponse.json(
          {
            success: false,
            message: 'Forbidden: You cannot re-bind your session to another terminal.',
          },
          { status: 403 }
        );
      }
    }

    const device = await registerDevice(input, userEmail);
    const deviceCatalogRestrictions = await getDeviceCatalogRestrictions(device.deviceId).catch(
      () => sanitizeCatalogRestrictions(null)
    );

    const token = await createSession({
      userId: String(auth.user._id),
      email: userEmail,
      role: auth.user.role,
      firstname: auth.user.firstname,
      lastname: auth.user.lastname,
      ...device,
    });

    const response = NextResponse.json({
      success: true,
      device,
      deviceCatalogRestrictions,
      ...(body?.includeToken === true ? { token } : {}),
    });
    response.cookies.set('session', token, getSessionCookieOptions(request));
    return response;
  } catch (error) {
    console.error('[Auth Device] Failed to bind device:', error);
    return NextResponse.json(
      { success: false, message: 'Failed to bind device' },
      { status: 500 }
    );
  }
}
