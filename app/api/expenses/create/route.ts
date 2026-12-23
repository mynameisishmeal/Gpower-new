import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import Expense from '@/models/Expense';
import { checkServerPermission } from '@/lib/auth/serverAuth';
import {
  formatDateDMYInTimeZone,
  normalizeDateToDMY,
  parseFiniteNumber,
  roundCurrency,
} from '@/lib/dateUtils';
import { getStoreTimezone } from '@/lib/storeTime';

const VALID_PAYMENT_METHODS = new Set(['cash', 'transfer', 'card']);

export async function POST(req: NextRequest) {
  try {
    const auth = await checkServerPermission(req, 'canManageFinance');
    if (!auth.authorized || !auth.user) {
      return auth.response!;
    }

    const body = await req.json().catch(() => null);
    const description = typeof body?.description === 'string' ? body.description.trim() : '';
    const rawAmount = parseFiniteNumber(body?.amount);
    const roundedAmount = rawAmount !== null ? roundCurrency(rawAmount) : null;
    const category = typeof body?.category === 'string' ? body.category.trim() : '';
    const paymentMethod =
      typeof body?.paymentMethod === 'string' ? body.paymentMethod.trim().toLowerCase() : 'cash';
    const notes = typeof body?.notes === 'string' ? body.notes.trim() : '';

    if (!description) {
      return NextResponse.json(
        { success: false, message: 'Expense description is required' },
        { status: 400 }
      );
    }

    if (roundedAmount === null || roundedAmount <= 0) {
      return NextResponse.json(
        { success: false, message: 'Expense amount must be at least ₦0.01' },
        { status: 400 }
      );
    }

    if (!category) {
      return NextResponse.json(
        { success: false, message: 'Expense category is required' },
        { status: 400 }
      );
    }

    if (!VALID_PAYMENT_METHODS.has(paymentMethod)) {
      return NextResponse.json(
        { success: false, message: 'Invalid payment method' },
        { status: 400 }
      );
    }

    let expenseDate: string;
    if (typeof body?.expenseDate === 'string' && body.expenseDate.trim()) {
      const normalized = normalizeDateToDMY(body.expenseDate);
      if (!normalized) {
        return NextResponse.json(
          { success: false, message: 'Invalid expense date format' },
          { status: 400 }
        );
      }
      expenseDate = normalized;
    } else {
      const storeTz = await getStoreTimezone();
      expenseDate = formatDateDMYInTimeZone(new Date(), storeTz);
    }

    await connectDB();

    const expense = await Expense.create({
      description,
      amount: roundedAmount,
      category,
      expenseDate,
      paymentMethod,
      addedBy: auth.user.email,
      notes,
    });

    return NextResponse.json({ success: true, expense }, { status: 201 });
  } catch {
    return NextResponse.json(
      { success: false, message: 'Failed to create expense' },
      { status: 500 }
    );
  }
}
