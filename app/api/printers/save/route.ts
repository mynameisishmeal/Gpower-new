import { NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import Printer from '@/models/Printer';
import { checkAnyServerPermission } from '@/lib/auth/serverAuth';

export async function POST(request: Request) {
  try {
    const auth = await checkAnyServerPermission(request, [
      'canManagePrinters',
      'canSell',
      'canViewSettings',
    ]);
    if (!auth.authorized || !auth.user) {
      return auth.response!;
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ success: false, error: 'Invalid payload' }, { status: 400 });
    }

    const serviceUUID = typeof body.serviceUUID === 'string' ? body.serviceUUID.trim() : '';
    const characteristicUUID =
      typeof body.characteristicUUID === 'string' ? body.characteristicUUID.trim() : '';
    const printerName = typeof body.printerName === 'string' ? body.printerName.trim() : '';
    const printerType =
      body.printerType === 'wired' || body.printerType === 'network'
        ? body.printerType
        : 'bluetooth';

    await connectDB();
    const userEmail = auth.user.email.trim().toLowerCase();

    const printer = await Printer.findOneAndUpdate(
      { email: userEmail },
      {
        $set: {
          email: userEmail,
          serviceUUID,
          characteristicUUID,
          printerName,
          printerType,
        },
      },
      { upsert: true, new: true }
    ).lean();

    return NextResponse.json({ success: true, printer });
  } catch {
    return NextResponse.json(
      { success: false, error: 'Failed to save printer configuration' },
      { status: 500 }
    );
  }
}
