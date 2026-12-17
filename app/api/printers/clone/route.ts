import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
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
    const printerId = body?.printerId;

    if (typeof printerId !== 'string' || !mongoose.Types.ObjectId.isValid(printerId)) {
      return NextResponse.json(
        { success: false, error: 'Valid printerId is required' },
        { status: 400 }
      );
    }

    await connectDB();
    const sourcePrinter = await Printer.findById(printerId).lean();
    if (!sourcePrinter) {
      return NextResponse.json({ success: false, error: 'Printer not found' }, { status: 404 });
    }

    // Always clone into the authenticated user's own profile
    const targetEmail = auth.user.email.trim().toLowerCase();
    const printer = await Printer.findOneAndUpdate(
      { email: targetEmail },
      {
        $set: {
          email: targetEmail,
          serviceUUID: sourcePrinter.serviceUUID || '',
          characteristicUUID: sourcePrinter.characteristicUUID || '',
          printerName: sourcePrinter.printerName || '',
          printerType: sourcePrinter.printerType || 'bluetooth',
        },
      },
      { upsert: true, new: true }
    ).lean();

    return NextResponse.json({ success: true, printer });
  } catch {
    return NextResponse.json(
      { success: false, error: 'Failed to clone printer' },
      { status: 500 }
    );
  }
}
