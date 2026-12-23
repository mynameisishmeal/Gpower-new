import crypto from 'crypto';

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

let cachedToken: CachedToken | null = null;

function getMoniepointConfig() {
  const baseUrl = (process.env.MONIEPOINT_BASE_URL || 'https://channel.moniepoint.com')
    .trim()
    .replace(/\/+$/, '');
  const clientId = (process.env.MONIEPOINT_CLIENT_ID || '').trim();
  const clientSecret = (process.env.MONIEPOINT_CLIENT_SECRET || '').trim();
  const webhookSecret = (process.env.MONIEPOINT_WEBHOOK_SECRET || clientSecret).trim();
  const defaultTerminalId = (process.env.MONIEPOINT_DEFAULT_TERMINAL_ID || '').trim();
  const authPath = (process.env.MONIEPOINT_AUTH_PATH || '/v1/auth').trim();
  const pushPath = (process.env.MONIEPOINT_PUSH_PATH || '/api/v1/push-payment/request').trim();
  const statusPath = (process.env.MONIEPOINT_STATUS_PATH || '/api/v1/push-payment/status').trim();

  return {
    baseUrl,
    clientId,
    clientSecret,
    webhookSecret,
    defaultTerminalId,
    authPath,
    pushPath,
    statusPath,
  };
}

export function isMoniepointConfigured(): boolean {
  const cfg = getMoniepointConfig();
  return Boolean(cfg.clientId && cfg.clientSecret);
}

export function getDefaultMoniepointTerminalId(): string {
  return getMoniepointConfig().defaultTerminalId;
}

export async function getMoniepointAccessToken(): Promise<string> {
  const cfg = getMoniepointConfig();
  if (!cfg.clientId || !cfg.clientSecret) {
    throw new Error('Moniepoint credentials are not configured');
  }

  if (cachedToken && Date.now() < cachedToken.expiresAtMs) {
    return cachedToken.accessToken;
  }

  const res = await fetch(`${cfg.baseUrl}${cfg.authPath}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret,
    }),
    cache: 'no-store',
  });

  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const token =
    typeof payload.accessToken === 'string'
      ? payload.accessToken
      : typeof payload.access_token === 'string'
        ? payload.access_token
        : '';

  if (!res.ok || !token) {
    const errMsg =
      typeof payload.message === 'string'
        ? payload.message
        : typeof payload.error === 'string'
          ? payload.error
          : `Moniepoint auth failed (HTTP ${res.status})`;
    throw new Error(errMsg);
  }

  const expiresInSec =
    typeof payload.expiresIn === 'number' && Number.isFinite(payload.expiresIn)
      ? payload.expiresIn
      : typeof payload.expires_in === 'number' && Number.isFinite(payload.expires_in)
        ? payload.expires_in
        : 3600;

  cachedToken = {
    accessToken: token,
    expiresAtMs: Date.now() + Math.max(60, expiresInSec - 60) * 1000,
  };

  return token;
}

export interface PushPaymentInput {
  terminalId: string;
  amount: number;
  reference: string;
}

export interface PushPaymentResponse {
  ok: boolean;
  message: string;
  providerTransactionRef?: string;
}

export async function pushPaymentToTerminal(
  input: PushPaymentInput
): Promise<PushPaymentResponse> {
  const cfg = getMoniepointConfig();
  const token = await getMoniepointAccessToken();

  const res = await fetch(`${cfg.baseUrl}${cfg.pushPath}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      terminalId: input.terminalId,
      amount: input.amount,
      currency: 'NGN',
      merchantTxRef: input.reference,
      paymentReference: input.reference,
    }),
    cache: 'no-store',
  });

  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const msg =
      typeof payload.message === 'string'
        ? payload.message
        : typeof payload.error === 'string'
          ? payload.error
          : `Moniepoint push failed (HTTP ${res.status})`;
    return { ok: false, message: msg };
  }

  const bodyData =
    payload.responseBody && typeof payload.responseBody === 'object'
      ? (payload.responseBody as Record<string, unknown>)
      : payload;

  const providerRef =
    typeof bodyData.transactionReference === 'string'
      ? bodyData.transactionReference
      : typeof bodyData.transactionId === 'string'
        ? bodyData.transactionId
        : undefined;

  return {
    ok: true,
    message:
      typeof payload.message === 'string'
        ? payload.message
        : 'Payment prompt sent to Moniepoint terminal',
    providerTransactionRef: providerRef,
  };
}

export interface MoniepointStatusLookup {
  status: 'PENDING' | 'SUCCESS' | 'FAILED' | 'CANCELLED';
  message?: string;
  providerTransactionRef?: string;
  maskedPan?: string;
  cardType?: string;
}

export function normalizeMoniepointStatus(
  rawStatus: unknown
): 'PENDING' | 'SUCCESS' | 'FAILED' | 'CANCELLED' {
  const s = typeof rawStatus === 'string' ? rawStatus.trim().toUpperCase() : '';
  if (s === 'SUCCESS' || s === 'SUCCESSFUL' || s === 'PAID' || s === 'APPROVED' || s === 'COMPLETED') {
    return 'SUCCESS';
  }
  if (s === 'CANCELLED' || s === 'CANCELED' || s === 'EXPIRED') {
    return 'CANCELLED';
  }
  if (s === 'FAILED' || s === 'DECLINED' || s === 'ERROR') {
    return 'FAILED';
  }
  return 'PENDING';
}

export async function fetchMoniepointPaymentStatus(
  reference: string
): Promise<MoniepointStatusLookup | null> {
  const cfg = getMoniepointConfig();
  if (!cfg.clientId || !cfg.clientSecret) return null;

  const token = await getMoniepointAccessToken();
  const res = await fetch(
    `${cfg.baseUrl}${cfg.statusPath}/${encodeURIComponent(reference)}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      cache: 'no-store',
    }
  );

  if (!res.ok) return null;

  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const data =
    payload.responseBody && typeof payload.responseBody === 'object'
      ? (payload.responseBody as Record<string, unknown>)
      : payload.eventData && typeof payload.eventData === 'object'
        ? (payload.eventData as Record<string, unknown>)
        : payload;

  const cardDetails =
    data.cardDetails && typeof data.cardDetails === 'object'
      ? (data.cardDetails as Record<string, unknown>)
      : null;

  return {
    status: normalizeMoniepointStatus(data.paymentStatus ?? data.status),
    message: typeof data.message === 'string' ? data.message : undefined,
    providerTransactionRef:
      typeof data.transactionReference === 'string'
        ? data.transactionReference
        : typeof data.transactionId === 'string'
          ? data.transactionId
          : undefined,
    maskedPan:
      typeof data.maskedPan === 'string'
        ? data.maskedPan
        : typeof cardDetails?.last4Digits === 'string'
          ? `****${cardDetails.last4Digits}`
          : undefined,
    cardType:
      typeof cardDetails?.cardType === 'string'
        ? cardDetails.cardType
        : typeof data.cardType === 'string'
          ? data.cardType
          : undefined,
  };
}

export function verifyMoniepointWebhookSignature(
  rawBody: string,
  signatureHeader: string | null
): boolean {
  const { webhookSecret } = getMoniepointConfig();
  if (!webhookSecret) return false;
  if (!signatureHeader || !signatureHeader.trim()) return false;

  const computed = crypto
    .createHmac('sha512', webhookSecret)
    .update(rawBody, 'utf8')
    .digest('hex');

  const sigBuf = Buffer.from(signatureHeader.trim().toLowerCase(), 'utf8');
  const expectedBuf = Buffer.from(computed.toLowerCase(), 'utf8');
  if (sigBuf.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(sigBuf, expectedBuf);
}
