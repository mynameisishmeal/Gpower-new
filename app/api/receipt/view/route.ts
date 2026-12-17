import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Sales from '@/models/Sales';
import { checkAnyServerPermission } from '@/lib/auth/serverAuth';

export async function GET(request: Request) {
  try {
    const auth = await checkAnyServerPermission(request, [
      'canViewSales',
      'canSell',
      'canManageReceipts',
    ]);
    if (!auth.authorized) {
      return auth.response!;
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id')?.trim();

    if (!id) {
      return NextResponse.json({ error: 'Receipt ID is required' }, { status: 400 });
    }

    await dbConnect();
    const sales = await Sales.find({ sharedid: id }).lean();
    if (sales.length === 0) {
      return NextResponse.json({ error: 'Receipt not found', sales: [] }, { status: 404 });
    }

    return NextResponse.json({ sales });
  } catch {
    return NextResponse.json({ error: 'Failed to fetch receipt' }, { status: 500 });
  }
}
