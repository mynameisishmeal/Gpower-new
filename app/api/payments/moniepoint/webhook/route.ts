import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import MoniepointPayment from '@/models/MoniepointPayment';
import {
  normalizeMoniepointStatus,
  verifyMoniepointWebhookSignature,
} from '@/lib/moniepoint';

export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();
    const signature = request.headers.get('monnify-signature');

    // Verify HMAC-SHA512 signature when webhook/client secret is configured
    if (!verifyMoniepointWebhookSignature(rawBody, signature)) {
      return NextResponse.json(
        { success: false, message: 'Invalid or missing webhook signature' },
        { status: 401 }
      );
    }

    const payload = JSON.parse(rawBody) as Record<string, unknown>;
    const eventData =
      payload.eventData && typeof payload.eventData === 'object'
        ? (payload.eventData as Record<string, unknown>)
        : payload;

    const reference =
      typeof eventData.paymentReference === 'string'
        ? eventData.paymentReference.trim()
        : typeof eventData.merchantTxRef === 'string'
          ? eventData.merchantTxRef.trim()
          : typeof eventData.reference === 'string'
            ? eventData.reference.trim()
            : '';

    if (!reference) {
      return NextResponse.json({ received: true, ignored: 'missing_reference' });
    }

    const status = normalizeMoniepointStatus(
      eventData.paymentStatus ?? eventData.status ?? payload.eventType
    );

    const cardDetails =
      eventData.cardDetails && typeof eventData.cardDetails === 'object'
        ? (eventData.cardDetails as Record<string, unknown>)
        : null;

    const providerTransactionRef =
      typeof eventData.transactionReference === 'string'
        ? eventData.transactionReference.trim()
        : typeof eventData.transactionId === 'string'
          ? eventData.transactionId.trim()
          : undefined;

    const maskedPan =
      typeof eventData.maskedPan === 'string'
        ? eventData.maskedPan.trim()
        : typeof cardDetails?.last4Digits === 'string'
          ? `****${cardDetails.last4Digits}`
          : undefined;

    const cardType =
      typeof cardDetails?.cardType === 'string'
        ? cardDetails.cardType.trim()
        : typeof eventData.cardType === 'string'
          ? eventData.cardType.trim()
          : undefined;

    const message =
      typeof eventData.message === 'string'
        ? eventData.message.trim()
        : typeof eventData.paymentDescription === 'string'
          ? eventData.paymentDescription.trim()
          : undefined;

    await dbConnect();

    await MoniepointPayment.findOneAndUpdate(
      { reference },
      {
        $set: {
          status,
          ...(providerTransactionRef ? { providerTransactionRef } : {}),
          ...(maskedPan ? { maskedPan } : {}),
          ...(cardType ? { cardType } : {}),
          ...(message ? { message } : {}),
          rawWebhook: payload,
        },
      }
    );

    return NextResponse.json({ received: true });
  } catch (error: unknown) {
    console.error('[Moniepoint Webhook Error]', error);
    return NextResponse.json(
      { success: false, message: 'Invalid webhook payload' },
      { status: 400 }
    );
  }
}
