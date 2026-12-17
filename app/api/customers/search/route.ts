import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Customer from '@/models/Customer';
import { ApiResponse } from '@/types';
import { checkAnyServerPermission } from '@/lib/auth/serverAuth';
import { escapeRegex } from '@/lib/dateUtils';

export async function GET(request: NextRequest) {
  try {
    const auth = await checkAnyServerPermission(request, [
      'canViewCustomers',
      'canManageCustomers',
      'canSell',
    ]);
    if (!auth.authorized) {
      return auth.response!;
    }

    await dbConnect();

    const searchParams = request.nextUrl.searchParams;
    const rawQuery = (searchParams.get('q') || '').trim();

    if (!rawQuery || rawQuery.length < 2) {
      return NextResponse.json<ApiResponse>({
        success: true,
        data: [],
      });
    }

    const safeQuery = escapeRegex(rawQuery.slice(0, 100));

    const customers = await Customer.find({
      name: { $regex: safeQuery, $options: 'i' },
    })
      .select('name email phone totalPurchases lastPurchaseDate')
      .sort({ lastPurchaseDate: -1 })
      .limit(10)
      .lean();

    return NextResponse.json<ApiResponse>({
      success: true,
      data: customers,
    });
  } catch (error) {
    console.error('Customer search error:', error);
    return NextResponse.json<ApiResponse>(
      { success: false, message: 'Failed to search customers' },
      { status: 500 }
    );
  }
}
