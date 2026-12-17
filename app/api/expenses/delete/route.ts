import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import connectDB from '@/lib/mongodb';
import Expense from '@/models/Expense';
import { checkServerPermission } from '@/lib/auth/serverAuth';

export async function DELETE(req: NextRequest) {
  try {
    const auth = await checkServerPermission(req, 'canManageFinance');
    if (!auth.authorized) {
      return auth.response!;
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json(
        { success: false, message: 'Valid expense ID is required' },
        { status: 400 }
      );
    }

    await connectDB();
    const deleted = await Expense.findByIdAndDelete(id).lean();
    if (!deleted) {
      return NextResponse.json(
        { success: false, message: 'Expense not found' },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json(
      { success: false, message: 'Failed to delete expense' },
      { status: 500 }
    );
  }
}
