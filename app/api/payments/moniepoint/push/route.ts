import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import dbConnect from '@/lib/mongodb';
import MoniepointPayment from '@/models/MoniepointPayment';
import { checkServerPermission } from '@/lib/auth/serverAuth';
import { parseFiniteNumber, roundCurrency } from '@/lib/dateUtils';
import {
  getDefaultMoniepointTerminalId,
  isMoniepointConfigured,
  pushPaymentToTerminal,
} from '@/lib/moniepoint';

export async function POST(request: NextRequest) {
  try {
    const auth = await checkServerPermission(request, 'canSell');
    if (!auth.authorized || !auth.user) {
      return auth.response!;
    }

    if (!isMoniepointConfigured()) {
      return NextResponse.json(
        {
          success: false,
          code: 'MONIEPOINT_NOT_CONFIGURED',
          message:
            'Moniepoint is not configured on the server. Set MONIEPOINT_CLIENT_ID and MONIEPOINT_CLIENT_SECRET.',
        },
        { status: 503 }
      );
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { success: false, message: 'Invalid request body' },
        { status: 400 }
      );
    }

    const rawAmount = parseFiniteNumber(body.amount);
    const amount = rawAmount !== null ? roundCurrency(rawAmount) : null;
    if (amount === null || amount <= 0) {
      return NextResponse.json(
        { success: false, message: 'A valid positive amount is required' },
        { status: 400 }
      );
    }

    const bodyTerminalId = typeof body.terminalId === 'string' ? body.terminalId.trim() : '';
    const terminalId = bodyTerminalId || getDefaultMoniepointTerminalId();
    if (!terminalId) {
      return NextResponse.json(
        {
          success: false,
          code: 'MONIEPOINT_NOT_CONFIGURED',
          message: 'Moniepoint Terminal ID is required (configure it in Android Settings or MONIEPOINT_DEFAULT_TERMINAL_ID).',
        },
        { status: 400 }
      );
    }

    const rawRef = typeof body.reference === 'string' ? body.reference.trim() : '';
    const reference =
      rawRef && /^[A-Za-z0-9_-]{8,80}$/.test(rawRef)
        ? rawRef
        : `GP-MP-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;

    await dbConnect();

    const existing = await MoniepointPayment.findOne({ reference }).lean();
    if (existing) {
      return NextResponse.json({
        success: true,
        message: 'Moniepoint payment request already exists',
        data: {
          reference: existing.reference,
          terminalId: existing.terminalId,
          amount: existing.amount,
          status: existing.status,
          providerTransactionRef: existing.providerTransactionRef || '',
        },
      });
    }

    await MoniepointPayment.create({
      reference,
      terminalId,
      amount,
      currency: 'NGN',
      status: 'PENDING',
      seller: auth.user.email,
      deviceId: auth.device?.deviceId || undefined,
    });

    const pushResult = await pushPaymentToTerminal({
      terminalId,
      amount,
      reference,
    });

    if (!pushResult.ok) {
      await MoniepointPayment.updateOne(
        { reference },
        { $set: { status: 'FAILED', message: pushResult.message } }
      );
      return NextResponse.json(
        { success: false, message: pushResult.message },
        { status: 502 }
      );
    }

    if (pushResult.providerTransactionRef) {
      await MoniepointPayment.updateOne(
        { reference },
        {
          $set: {
            providerTransactionRef: pushResult.providerTransactionRef,
            message: pushResult.message,
          },
        }
      );
    }

    return NextResponse.json({
      success: true,
      message: pushResult.message,
      data: {
        reference,
        terminalId,
        amount,
        status: 'PENDING',
        providerTransactionRef: pushResult.providerTransactionRef || '',
      },
    });
  } catch (error: unknown) {
    console.error('[Moniepoint Push Error]', error);
    return NextResponse.json(
      {
        success: false,
        message: error instanceof Error ? error.message : 'Failed to push payment to Moniepoint terminal',
      },
      { status: 500 }
    );
  }
}
