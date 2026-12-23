import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { checkServerPermission } from '@/lib/auth/serverAuth';
import { backfillMissingBarcodes } from '@/lib/barcode';

export async function POST(request: Request) {
  try {
    const auth = await checkServerPermission(request, 'canManageInventory');
    if (!auth.authorized) {
      return auth.response!;
    }

    await dbConnect();
    const result = await backfillMissingBarcodes();

    return NextResponse.json({
      success: true,
      message:
        result.totalUpdated > 0
          ? `Assigned serial barcodes to ${result.totalUpdated} item(s) (${result.stocksUpdated} carton, ${result.productsUpdated} kilo).`
          : 'All stock and product items already have barcodes.',
      ...result,
    });
  } catch (error: unknown) {
    console.error('[Barcode Backfill Error]', error);
    return NextResponse.json(
      { success: false, message: 'Failed to backfill missing barcodes' },
      { status: 500 }
    );
  }
}
