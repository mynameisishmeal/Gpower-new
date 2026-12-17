import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import Customer from '@/models/Customer';
import { checkAnyServerPermission } from '@/lib/auth/serverAuth';

export async function GET(request: Request) {
  try {
    const auth = await checkAnyServerPermission(request, [
      'canViewCustomers',
      'canManageCustomers',
      'canSell',
    ]);
    if (!auth.authorized) {
      return auth.response!;
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Valid customer ID is required' }, { status: 400 });
    }

    await dbConnect();
    const customer = await Customer.findById(id).lean();

    if (!customer) {
      return NextResponse.json({ error: 'Customer not found' }, { status: 404 });
    }

    return NextResponse.json({ customer });
  } catch {
    return NextResponse.json({ error: 'Failed to fetch customer' }, { status: 500 });
  }
}
