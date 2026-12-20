import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Device from '@/models/Device';
import { requireSuperAdmin } from '@/lib/auth/serverAuth';
import { isValidDeviceId } from '@/lib/device';
import { sanitizeCatalogRestrictions } from '@/lib/catalogVisibility';

/**
 * Super Admin: rename a device and/or update its hidden categories/products (`catalogRestrictions`).
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireSuperAdmin();
    if (!auth.authorized) {
      return auth.response!;
    }

    const body = await request.json().catch(() => null);
    const deviceId = body?.deviceId;
    if (!isValidDeviceId(deviceId)) {
      return NextResponse.json(
        { success: false, message: 'Valid deviceId is required' },
        { status: 400 }
      );
    }

    const setOps: Record<string, unknown> = {};

    if (body?.name !== undefined) {
      const rawName = typeof body.name === 'string' ? body.name : '';
      const name = rawName.trim().replace(/\s+/g, ' ').slice(0, 60);
      if (!name) {
        return NextResponse.json(
          { success: false, message: 'Device name cannot be empty' },
          { status: 400 }
        );
      }
      setOps.name = name;
    }

    if (body?.catalogRestrictions !== undefined) {
      setOps.catalogRestrictions = sanitizeCatalogRestrictions(body.catalogRestrictions);
    }

    if (Object.keys(setOps).length === 0) {
      return NextResponse.json(
        { success: false, message: 'Provide a device name or catalogRestrictions to update' },
        { status: 400 }
      );
    }

    await dbConnect();
    const updated = await Device.findOneAndUpdate(
      { deviceId },
      { $set: setOps },
      { new: true, runValidators: true }
    ).lean();

    if (!updated) {
      return NextResponse.json({ success: false, message: 'Device not found' }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      device: {
        deviceId,
        name: updated.name,
        catalogRestrictions: sanitizeCatalogRestrictions(updated.catalogRestrictions),
      },
    });
  } catch (error) {
    console.error('[Devices Update] Error:', error);
    return NextResponse.json(
      { success: false, message: 'Failed to update device' },
      { status: 500 }
    );
  }
}
