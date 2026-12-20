import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import { ApiResponse } from '@/types';
import { createSession, getSessionCookieOptions } from '@/lib/auth/session';
import { hashPassword, verifyPassword } from '@/lib/auth/password';
import { escapeRegex } from '@/lib/dateUtils';
import { registerDevice, sanitizeDeviceInput } from '@/lib/device';
import {
  getDeviceCatalogRestrictions,
  sanitizeCatalogRestrictions,
} from '@/lib/catalogVisibility';

export async function POST(request: NextRequest) {
  try {
    await dbConnect();

    const body = await request.json().catch(() => null);
    const rawEmail = body?.email;
    const password = body?.password;

    if (typeof rawEmail !== 'string' || typeof password !== 'string') {
      return NextResponse.json<ApiResponse>(
        { success: false, message: 'Email and password must be valid strings' },
        { status: 400 }
      );
    }

    const email = rawEmail.trim().toLowerCase();
    if (!email || !password) {
      return NextResponse.json<ApiResponse>(
        { success: false, message: 'Email and password are required' },
        { status: 400 }
      );
    }

    const user = await User.findOne({
      email: { $regex: new RegExp(`^${escapeRegex(email)}$`, 'i') },
    }).select('+password');

    if (!user || !user.password) {
      return NextResponse.json<ApiResponse>(
        { success: false, message: 'Invalid email or password' },
        { status: 401 }
      );
    }

    const { valid, needsRehash } = await verifyPassword(password, user.password);
    if (!valid) {
      return NextResponse.json<ApiResponse>(
        { success: false, message: 'Invalid email or password' },
        { status: 401 }
      );
    }

    // Transparently upgrade legacy plaintext passwords to bcrypt and normalize mixed-case emails on login
    if (needsRehash) {
      try {
        const hashed = await hashPassword(password);
        await User.updateOne({ _id: user._id }, { $set: { password: hashed, email } });
      } catch (rehashErr) {
        console.warn('[Auth API] Password migration failed:', rehashErr);
      }
    } else if (user.email !== email) {
      try {
        await User.updateOne({ _id: user._id }, { $set: { email } });
      } catch {
        // best-effort email normalization
      }
    }

    // Bind this login to a registered device so every sale is tagged by seller + device
    const deviceInput = sanitizeDeviceInput(body?.device);
    const boundDevice = deviceInput
      ? await registerDevice(deviceInput, email).catch(() => null)
      : null;

    const token = await createSession({
      userId: user._id.toString(),
      email,
      role: user.role,
      firstname: user.firstname,
      lastname: user.lastname,
      permissions: user.permissions as Record<string, boolean> | undefined,
      ...(boundDevice ? boundDevice : {}),
    });

    const includeToken = body?.includeToken === true;
    const userIdStr = user._id.toString();
    const deviceCatalogRestrictions = boundDevice
      ? await getDeviceCatalogRestrictions(boundDevice.deviceId).catch(() =>
          sanitizeCatalogRestrictions(null)
        )
      : sanitizeCatalogRestrictions(null);
    const response = NextResponse.json<ApiResponse>({
      success: true,
      message: 'Login successful',
      data: {
        id: userIdStr,
        _id: userIdStr,
        email,
        role: user.role,
        firstname: user.firstname,
        lastname: user.lastname,
        phonenumber: user.phonenumber || '',
        permissions: user.permissions,
        allowedDeviceIds: user.allowedDeviceIds || [],
        catalogRestrictions: sanitizeCatalogRestrictions(user.catalogRestrictions),
        device: boundDevice,
        deviceCatalogRestrictions,
        ...(includeToken ? { token } : {}),
      },
    });

    response.cookies.set('session', token, getSessionCookieOptions(request));
    // Clear any legacy raw userId cookie
    response.cookies.set('userId', '', { httpOnly: true, sameSite: 'lax', maxAge: 0, path: '/' });

    return response;
  } catch (error: unknown) {
    console.error('Login error:', error);
    return NextResponse.json<ApiResponse>(
      { success: false, message: 'Internal server error' },
      { status: 500 }
    );
  }
}
