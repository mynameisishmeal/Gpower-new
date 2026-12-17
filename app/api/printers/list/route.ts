import { NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import Printer from '@/models/Printer';
import { checkAnyServerPermission } from '@/lib/auth/serverAuth';

export async function GET(request: Request) {
  try {
    const auth = await checkAnyServerPermission(request, [
      'canManagePrinters',
      'canSell',
      'canViewSettings',
    ]);
    if (!auth.authorized || !auth.user) {
      return auth.response!;
    }

    await connectDB();
    const currentUserEmail = auth.user.email.trim().toLowerCase();
    const printers = await Printer.find({}).lean();

    return NextResponse.json({
      success: true,
      printers: printers.map((p) => ({
        _id: p._id,
        email: p.email,
        serviceUUID: p.serviceUUID,
        characteristicUUID: p.characteristicUUID,
        printerName: p.printerName || '',
        printerType: p.printerType || 'bluetooth',
        isOwned: (p.email || '').trim().toLowerCase() === currentUserEmail,
      })),
    });
  } catch {
    return NextResponse.json(
      { success: false, error: 'Failed to fetch printers' },
      { status: 500 }
    );
  }
}
