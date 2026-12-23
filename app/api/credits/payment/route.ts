import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import connectDB from '@/lib/mongodb';
import Credit from '@/models/Credit';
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
    if (!auth.authorized) {
      return auth.response!;
    }

    const body = await req.json().catch(() => null);
    const creditId = typeof body?.creditId === 'string' ? body.creditId : '';
    const rawAmount = parseFiniteNumber(body?.amount);
    const paymentMethod =
      typeof body?.paymentMethod === 'string' ? body.paymentMethod.trim().toLowerCase() : '';

    if (!creditId || !mongoose.Types.ObjectId.isValid(creditId)) {
      return NextResponse.json(
        { success: false, message: 'Valid credit ID is required' },
        { status: 400 }
      );
    }

    const paymentAmount = rawAmount !== null ? roundCurrency(rawAmount) : null;
    if (paymentAmount === null || paymentAmount <= 0) {
      return NextResponse.json(
        { success: false, message: 'Payment amount must be at least ₦0.01' },
        { status: 400 }
      );
    }

    if (!VALID_PAYMENT_METHODS.has(paymentMethod)) {
      return NextResponse.json(
        { success: false, message: 'Invalid payment method' },
        { status: 400 }
      );
    }

    const storeTz = await getStoreTimezone();
    let paymentDate = formatDateDMYInTimeZone(new Date(), storeTz);
    if (typeof body?.paymentDate === 'string' && body.paymentDate.trim()) {
      const normalized = normalizeDateToDMY(body.paymentDate);
      if (!normalized) {
        return NextResponse.json(
          { success: false, message: 'Invalid paymentDate format' },
          { status: 400 }
        );
      }
      paymentDate = normalized;
    }

    await connectDB();

    // Atomic conditional update: only succeed if credit exists, is not paid, and amountRemaining >= paymentAmount
    const existing = await Credit.findById(creditId).lean();
    if (!existing) {
      return NextResponse.json({ success: false, message: 'Credit not found' }, { status: 404 });
    }

    if (existing.status === 'paid' || existing.amountRemaining <= 0.001) {
      return NextResponse.json(
        { success: false, message: 'This credit is already fully paid' },
        { status: 400 }
      );
    }

    if (paymentAmount > roundCurrency(existing.amountRemaining) + 0.001) {
      return NextResponse.json(
        {
          success: false,
          message: `Payment exceeds remaining balance of ₦${roundCurrency(existing.amountRemaining).toLocaleString()}`,
        },
        { status: 400 }
      );
    }

    const newAmountPaid = roundCurrency(existing.amountPaid + paymentAmount);
    const rawRemaining = roundCurrency(existing.amount - newAmountPaid);
    const newAmountRemaining = rawRemaining <= 0.009 ? 0 : rawRemaining;
    const newStatus: 'paid' | 'partial' = newAmountRemaining === 0 ? 'paid' : 'partial';

    // Optimistic concurrency guard on amountPaid & amountRemaining prevents lost-update races
    const updated = await Credit.findOneAndUpdate(
      {
        _id: creditId,
        status: { $ne: 'paid' },
        amountPaid: existing.amountPaid,
        amountRemaining: existing.amountRemaining,
      },
      {
        $set: {
          amountPaid: newAmountPaid,
          amountRemaining: newAmountRemaining,
          status: newStatus,
        },
        $push: {
          payments: {
            amount: paymentAmount,
            paymentDate,
            paymentMethod,
          },
        },
      },
      { new: true, runValidators: true }
    ).lean();

    if (!updated) {
      return NextResponse.json(
        { success: false, message: 'Credit was updated concurrently; please refresh and retry' },
        { status: 409 }
      );
    }

    return NextResponse.json({ success: true, credit: updated });
  } catch {
    return NextResponse.json(
      { success: false, message: 'Failed to record payment' },
      { status: 500 }
    );
  }
}
