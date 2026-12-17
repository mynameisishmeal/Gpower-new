import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import Stock from '@/models/Stock';
import { checkServerPermission } from '@/lib/auth/serverAuth';

export async function DELETE(request: Request) {
  try {
    const auth = await checkServerPermission(request, 'canManageInventory');
    if (!auth.authorized) {
      return auth.response!;
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Valid stock ID is required' }, { status: 400 });
    }

    await dbConnect();
    const deleted = await Stock.findByIdAndDelete(id).lean();
    if (!deleted) {
      return NextResponse.json({ error: 'Stock item not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: 'Failed to delete stock' }, { status: 500 });
  }
}
