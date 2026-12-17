import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Customer from '@/models/Customer';
import { checkAnyServerPermission } from '@/lib/auth/serverAuth';

export async function GET(request: Request) {
  try {
    const auth = await checkAnyServerPermission(request, [
      'canViewCustomers',
      'canManageCustomers',
      'canSell',
      'canViewAnalytics',
    ]);
    if (!auth.authorized) {
      return auth.response!;
    }

    await dbConnect();
    const customers = await Customer.find({})
      .select('name email phone address totalPurchases lastPurchaseDate createdAt')
      .sort({ name: 1 })
      .lean();
    return NextResponse.json({ customers });
  } catch {
    return NextResponse.json({ error: 'Failed to fetch customers' }, { status: 500 });
  }
}
