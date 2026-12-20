import { cookies, headers } from 'next/headers';
import { SignJWT, jwtVerify } from 'jose';
import crypto from 'crypto';

export interface SessionData {
  userId: string;
  email: string;
  role: string;
  firstname?: string;
  lastname?: string;
  permissions?: Record<string, boolean>;
  deviceId?: string;
  deviceName?: string;
  deviceType?: string;
}

const SESSION_COOKIE_NAME = 'session';
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 days

declare global {
  var __gpowerEphemeralSessionSecret: Uint8Array | undefined;
}

function getSessionSecret(): Uint8Array {
  const rawConfigured = [process.env.SESSION_SECRET, process.env.NEXTAUTH_SECRET].find(
    (s): s is string => typeof s === 'string' && s.trim().length > 0
  );
  if (rawConfigured) {
    const trimmed = rawConfigured.trim();
    // Preserve exact byte encoding for >=16-char secrets so existing valid sessions stay valid
    if (trimmed.length >= 16) {
      return new TextEncoder().encode(trimmed);
    }
    // Stretch shorter configured secrets deterministically across all serverless instances
    return new Uint8Array(
      crypto.createHash('sha256').update(`gpower-session-key-v1:${trimmed}`).digest()
    );
  }

  // On serverless platforms (e.g. Vercel), different API routes run in separate instances.
  // Derive a deterministic 256-bit key from MONGODB_URI so all instances share the exact same
  // signing secret even if SESSION_SECRET / NEXTAUTH_SECRET was not explicitly configured.
  const mongoUri = typeof process.env.MONGODB_URI === 'string' ? process.env.MONGODB_URI.trim() : '';
  if (mongoUri.length > 0) {
    return new Uint8Array(
      crypto.createHash('sha256').update(`gpower-session-fallback-v1:${mongoUri}`).digest()
    );
  }

  if (!global.__gpowerEphemeralSessionSecret) {
    console.warn(
      '[Auth] SESSION_SECRET / NEXTAUTH_SECRET / MONGODB_URI not configured. ' +
        'Using an ephemeral per-process secret; sessions will reset on restart.'
    );
    global.__gpowerEphemeralSessionSecret = new Uint8Array(crypto.randomBytes(32));
  }
  return global.__gpowerEphemeralSessionSecret;
}

export function shouldUseSecureCookie(request?: Request): boolean {
  if (process.env.COOKIE_SECURE === 'true') return true;
  if (process.env.COOKIE_SECURE === 'false') return false;

  if (request) {
    const forwardedProto = request.headers.get('x-forwarded-proto');
    if (forwardedProto) {
      return forwardedProto.split(',')[0].trim().toLowerCase() === 'https';
    }
    try {
      const url = new URL(request.url);
      if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
        return false;
      }
      return url.protocol === 'https:';
    } catch {
      return false;
    }
  }

  return false;
}

export async function createSession(data: SessionData): Promise<string> {
  const secret = getSessionSecret();
  return new SignJWT({
    userId: data.userId,
    email: data.email,
    role: data.role,
    firstname: data.firstname,
    lastname: data.lastname,
    ...(data.deviceId
      ? { deviceId: data.deviceId, deviceName: data.deviceName, deviceType: data.deviceType }
      : {}),
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_MAX_AGE_SECONDS}s`)
    .sign(secret);
}

export async function verifySession(token: string): Promise<SessionData | null> {
  if (!token || typeof token !== 'string') return null;

  try {
    const secret = getSessionSecret();
    const { payload } = await jwtVerify(token, secret, {
      algorithms: ['HS256'],
    });

    if (
      typeof payload.userId !== 'string' ||
      !payload.userId ||
      typeof payload.email !== 'string' ||
      !payload.email ||
      typeof payload.role !== 'string' ||
      !payload.role
    ) {
      return null;
    }

    return {
      userId: payload.userId,
      email: payload.email,
      role: payload.role,
      firstname: typeof payload.firstname === 'string' ? payload.firstname : undefined,
      lastname: typeof payload.lastname === 'string' ? payload.lastname : undefined,
      deviceId: typeof payload.deviceId === 'string' ? payload.deviceId : undefined,
      deviceName: typeof payload.deviceName === 'string' ? payload.deviceName : undefined,
      deviceType: typeof payload.deviceType === 'string' ? payload.deviceType : undefined,
    };
  } catch {
    return null;
  }
}

export async function getSession(): Promise<SessionData | null> {
  // 1. Check Authorization: Bearer <token> header first (for native Android / mobile POS clients)
  try {
    const hdrs = await headers();
    const authHeader = hdrs.get('authorization');
    if (authHeader && /^Bearer\s+/i.test(authHeader)) {
      const bearerToken = authHeader.replace(/^Bearer\s+/i, '').trim();
      if (bearerToken) {
        return verifySession(bearerToken);
      }
    }
  } catch {
    // Fall through to cookie check if headers() is unavailable
  }

  // 2. Fall back to HttpOnly session cookie (for Web & Electron desktop clients)
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;

  if (!token) return null;

  return verifySession(token);
}

export function getSessionCookieOptions(request?: Request) {
  return {
    httpOnly: true,
    secure: shouldUseSecureCookie(request),
    sameSite: 'lax' as const,
    maxAge: SESSION_MAX_AGE_SECONDS,
    path: '/',
  };
}

export async function setSessionCookie(token: string, request?: Request) {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, token, getSessionCookieOptions(request));
}

export async function clearSession(request?: Request) {
  const cookieStore = await cookies();
  const secure = shouldUseSecureCookie(request);
  cookieStore.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    maxAge: 0,
    path: '/',
  });
  // Also clear legacy userId cookie if present
  cookieStore.set('userId', '', {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    maxAge: 0,
    path: '/',
  });
}
