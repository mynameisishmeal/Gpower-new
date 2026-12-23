import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import MoniepointPayment from '@/models/MoniepointPayment';
import { checkServerPermission } from '@/lib/auth/serverAuth';
import { fetchMoniepointPaymentStatus, isMoniepointConfigured } from '@/lib/moniepoint';

export async function GET(request: NextRequest) {
  try {
    const auth = await checkServerPermission(request, 'canSell');
    if (!auth.authorized || !auth.user) {
      return auth.response!;
    }

    const reference = (request.nextUrl.searchParams.get('reference') || '').trim();
    if (!reference) {
      return NextResponse.json(
        { success: false, message: 'reference query parameter is required' },
        { status: 400 }
      );
    }

    await dbConnect();
    let payment = await MoniepointPayment.findOne({ reference }).lean();
    if (!payment) {
      return NextResponse.json(
        { success: false, message: 'Payment reference not found' },
        { status: 404 }
      );
    }

    // If still pending, optionally query Moniepoint status API as fallback in case webhook hasn't arrived
    if (payment.status === 'PENDING' && isMoniepointConfigured()) {
      const live = await fetchMoniepointPaymentStatus(reference).catch(() => null);
      if (live && live.status !== 'PENDING') {
        const updated = await MoniepointPayment.findOneAndUpdate(
          { reference, status: 'PENDING' },
          {
            $set: {
              status: live.status,
              ...(live.message ? { message: live.message } : {}),
              ...(live.providerTransactionRef
                ? { providerTransactionRef: live.providerTransactionRef }
                : {}),
              ...(live.maskedPan ? { maskedPan: live.maskedPan } : {}),
              ...(live.cardType ? { cardType: live.cardType } : {}),
            },
          },
          { new: true }
        ).lean();
        if (updated) {
          payment = updated;
        }
      }
    }

    return NextResponse.json({
      success: true,
      data: {
        reference: payment.reference,
        terminalId: payment.terminalId,
        amount: payment.amount,
        status: payment.status,
        message: payment.message || '',
        maskedPan: payment.maskedPan || '',
        cardType: payment.cardType || '',
        providerTransactionRef: payment.providerTransactionRef || '',
      },
    });
  } catch (error: unknown) {
    console.error('[Moniepoint Status Error]', error);
    return NextResponse.json(
      { success: false, message: 'Failed to check Moniepoint payment status' },
      { status: 500 }
    );
  }
}
