import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Device from '@/models/Device';
import { requireSuperAdmin } from '@/lib/auth/serverAuth';
import { isValidDeviceId } from '@/lib/device';

/** Super Admin: rename a device so every seller/screen shows a friendly name (e.g. "Counter 1"). */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireSuperAdmin();
    if (!auth.authorized) {
      return auth.response!;
    }

    const body = await request.json().catch(() => null);
    const deviceId = body?.deviceId;
    const rawName = typeof body?.name === 'string' ? body.name : '';
    const name = rawName.trim().replace(/\s+/g, ' ').slice(0, 60);

    if (!isValidDeviceId(deviceId) || !name) {
      return NextResponse.json(
        { success: false, message: 'Valid deviceId and non-empty name are required' },
        { status: 400 }
      );
    }

    await dbConnect();
    const updated = await Device.findOneAndUpdate(
      { deviceId },
      { $set: { name } },
      { new: true, runValidators: true }
    ).lean();

    if (!updated) {
      return NextResponse.json({ success: false, message: 'Device not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, device: { deviceId, name: updated.name } });
  } catch (error) {
    console.error('[Devices Update] Error:', error);
    return NextResponse.json(
      { success: false, message: 'Failed to update device name' },
      { status: 500 }
    );
  }
}
