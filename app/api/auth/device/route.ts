import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/serverAuth';
import { createSession, getSessionCookieOptions } from '@/lib/auth/session';
import dbConnect from '@/lib/mongodb';
import { registerDevice, sanitizeDeviceInput } from '@/lib/device';

export const dynamic = 'force-dynamic';

/**
 * Binds the current signed session to a device (used for sessions created before devices existed,
 * or when a client's stored device id changes). Re-issues the signed session cookie.
 */
export async function POST(request: NextRequest) {
  const auth = await requireAuth();
  if (!auth.authorized || !auth.user) {
    return auth.response!;
  }

  const body = await request.json().catch(() => null);
  const input = sanitizeDeviceInput(body);
  if (!input) {
    return NextResponse.json(
      { success: false, message: 'A valid deviceId is required' },
      { status: 400 }
    );
  }

  await dbConnect();
  const device = await registerDevice(input, auth.user.email);

  const token = await createSession({
    userId: String(auth.user._id),
    email: auth.user.email,
    role: auth.user.role,
    firstname: auth.user.firstname,
    lastname: auth.user.lastname,
    ...device,
  });

  const response = NextResponse.json({
    success: true,
    device,
    ...(body?.includeToken === true ? { token } : {}),
  });
  response.cookies.set('session', token, getSessionCookieOptions(request));
  return response;
}
