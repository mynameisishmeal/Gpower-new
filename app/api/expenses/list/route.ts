import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import Expense from '@/models/Expense';
import { checkAnyServerPermission } from '@/lib/auth/serverAuth';
import { normalizeDateToDMY } from '@/lib/dateUtils';

export async function GET(req: NextRequest) {
  try {
    const auth = await checkAnyServerPermission(req, ['canViewFinance', 'canManageFinance']);
    if (!auth.authorized) {
      return auth.response!;
    }

    await connectDB();
    const { searchParams } = new URL(req.url);
    const date = searchParams.get('date');
    const category = searchParams.get('category');

    const filter: Record<string, unknown> = {};
    if (date) {
      const normalized = normalizeDateToDMY(date);
      if (!normalized) {
        return NextResponse.json(
          { success: false, message: 'Invalid date parameter' },
          { status: 400 }
        );
      }
      filter.expenseDate = normalized;
    }
    if (category && category.trim()) {
      filter.category = category.trim();
    }

    const expenses = await Expense.find(filter).sort({ createdAt: -1 }).lean();

    return NextResponse.json({ success: true, expenses });
  } catch {
    return NextResponse.json(
      { success: false, message: 'Failed to load expenses' },
      { status: 500 }
    );
  }
}
