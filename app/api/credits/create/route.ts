import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import Credit from '@/models/Credit';
import { checkServerPermission } from '@/lib/auth/serverAuth';
import { formatDateDMY, normalizeDateToDMY, parseFiniteNumber, roundCurrency } from '@/lib/dateUtils';

export async function POST(req: NextRequest) {
  try {
    const auth = await checkServerPermission(req, 'canManageFinance');
    if (!auth.authorized) {
      return auth.response!;
    }

    const body = await req.json().catch(() => null);
    const customerId = typeof body?.customerId === 'string' ? body.customerId.trim() : '';
    const customerName = typeof body?.customerName === 'string' ? body.customerName.trim() : '';
    const saleId = typeof body?.saleId === 'string' ? body.saleId.trim() : '';
    const amount = parseFiniteNumber(body?.amount);

    if (!customerId || !customerName || !saleId) {
      return NextResponse.json(
        { success: false, message: 'customerId, customerName, and saleId are required' },
        { status: 400 }
      );
    }

    if (amount === null || amount <= 0) {
      return NextResponse.json(
        { success: false, message: 'Credit amount must be a positive number' },
        { status: 400 }
      );
    }

    const saleDate =
      typeof body?.saleDate === 'string' && body.saleDate.trim()
        ? normalizeDateToDMY(body.saleDate) || formatDateDMY(new Date())
        : formatDateDMY(new Date());

    const dueDate =
      typeof body?.dueDate === 'string' && body.dueDate.trim()
        ? normalizeDateToDMY(body.dueDate) || body.dueDate.trim()
        : undefined;

    await connectDB();

    const roundedAmount = roundCurrency(amount);
    const credit = await Credit.create({
      customerId,
      customerName,
      saleId,
      amount: roundedAmount,
      amountPaid: 0,
      amountRemaining: roundedAmount,
      status: 'pending',
      saleDate,
      dueDate,
      payments: [],
    });

    return NextResponse.json({ success: true, credit }, { status: 201 });
  } catch {
    return NextResponse.json(
      { success: false, message: 'Failed to create credit record' },
      { status: 500 }
    );
  }
}
