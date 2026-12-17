import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Stock from '@/models/Stock';
import { checkAnyServerPermission } from '@/lib/auth/serverAuth';

export async function GET(request: NextRequest) {
  try {
    const auth = await checkAnyServerPermission(request, [
      'canViewInventory',
      'canManageInventory',
      'canSell',
      'canViewDashboard',
      'canViewAnalytics',
    ]);
    if (!auth.authorized) {
      return auth.response!;
    }

    await dbConnect();

    const stocks = await Stock.find({})
      .select('stockname barcode stockprice stockquantity stockweight')
      .sort({ stockname: 1 })
      .lean();

    return NextResponse.json({
      success: true,
      stocks,
    });
  } catch (error) {
    console.error('Stock list error:', error);
    return NextResponse.json(
      { success: false, message: 'Failed to load stock items' },
      { status: 500 }
    );
  }
}
