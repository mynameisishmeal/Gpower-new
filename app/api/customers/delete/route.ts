import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import Customer from '@/models/Customer';
import Credit from '@/models/Credit';
import { checkServerPermission } from '@/lib/auth/serverAuth';

export async function DELETE(request: Request) {
  try {
    const auth = await checkServerPermission(request, 'canManageCustomers');
    if (!auth.authorized) {
      return auth.response!;
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Valid customer ID is required' }, { status: 400 });
    }

    await dbConnect();

    const openCredits = await Credit.countDocuments({
      customerId: id,
      status: { $ne: 'paid' },
    });
    if (openCredits > 0) {
      return NextResponse.json(
        {
          error: 'Cannot delete customer with unpaid credit balances. Settle their credits first.',
        },
        { status: 409 }
      );
    }

    const deleted = await Customer.findByIdAndDelete(id).lean();
    if (!deleted) {
      return NextResponse.json({ error: 'Customer not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: 'Failed to delete customer' }, { status: 500 });
  }
}
