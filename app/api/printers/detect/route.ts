import { NextResponse } from 'next/server';
import os from 'os';
import { getInstalledWindowsPrinters } from '@/lib/printer';
import { checkAnyServerPermission } from '@/lib/auth/serverAuth';

export async function GET(request: Request) {
  try {
    const auth = await checkAnyServerPermission(request, [
      'canManagePrinters',
      'canSell',
      'canViewSettings',
    ]);
    if (!auth.authorized) {
      return auth.response!;
    }

    if (os.platform() !== 'win32') {
      return NextResponse.json({
        success: true,
        printers: [],
        message: 'Automatic printer detection is only supported on Windows',
      });
    }

    const printers = await getInstalledWindowsPrinters();
    return NextResponse.json({ success: true, printers });
  } catch (error) {
    console.error('[Printers Detect] Error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to detect printers', printers: [] },
      { status: 500 }
    );
  }
}
