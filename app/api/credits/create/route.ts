import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import connectDB from '@/lib/mongodb';
import Credit from '@/models/Credit';
import Customer from '@/models/Customer';
import { checkServerPermission } from '@/lib/auth/serverAuth';
import { formatDateDMYInTimeZone, normalizeDateToDMY, parseFiniteNumber, roundCurrency } from '@/lib/dateUtils';
import { getStoreTimezone } from '@/lib/storeTime';

export async function POST(req: NextRequest) {
  try {
    const auth = await checkServerPermission(req, 'canManageFinance');
    if (!auth.authorized) {
      return auth.response!;
    }

    const body = await req.json().catch(() => null);
    const customerId = typeof body?.customerId === 'string' ? body.customerId.trim() : '';
    const rawCustomerName = typeof body?.customerName === 'string' ? body.customerName.trim() : '';
    const saleId = typeof body?.saleId === 'string' ? body.saleId.trim() : '';
    const rawAmount = parseFiniteNumber(body?.amount);
    const roundedAmount = rawAmount !== null ? roundCurrency(rawAmount) : null;

    if (!customerId || !mongoose.Types.ObjectId.isValid(customerId) || !saleId) {
      return NextResponse.json(
        { success: false, message: 'Valid customerId and saleId are required' },
        { status: 400 }
      );
    }

    if (roundedAmount === null || roundedAmount <= 0) {
      return NextResponse.json(
        { success: false, message: 'Credit amount must be at least ₦0.01' },
        { status: 400 }
      );
    }

    const storeTz = await getStoreTimezone();
    let saleDate = formatDateDMYInTimeZone(new Date(), storeTz);
    if (typeof body?.saleDate === 'string' && body.saleDate.trim()) {
      const normalized = normalizeDateToDMY(body.saleDate);
      if (!normalized) {
        return NextResponse.json(
          { success: false, message: 'Invalid saleDate format' },
          { status: 400 }
        );
      }
      saleDate = normalized;
    }

    let dueDate: string | undefined;
    if (typeof body?.dueDate === 'string' && body.dueDate.trim()) {
      const normalizedDue = normalizeDateToDMY(body.dueDate);
      if (!normalizedDue) {
        return NextResponse.json(
          { success: false, message: 'Invalid dueDate format' },
          { status: 400 }
        );
      }
      dueDate = normalizedDue;
    }

    await connectDB();

    const customer = await Customer.findById(customerId).select('name').lean();
    if (!customer) {
      return NextResponse.json(
        { success: false, message: 'Customer not found' },
        { status: 404 }
      );
    }

    const credit = await Credit.create({
      customerId,
      customerName: customer.name || rawCustomerName,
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
