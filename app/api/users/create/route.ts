import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import { checkServerPermission, getRoleRank, isSuperAdminRole } from '@/lib/auth/serverAuth';
import { hashPassword } from '@/lib/auth/password';
import { escapeRegex } from '@/lib/dateUtils';

const ALLOWED_ROLES = new Set(['worker', 'admin', 'sadmin']);

export async function POST(request: Request) {
  try {
    const auth = await checkServerPermission(request, 'canManageUsers');
    if (!auth.authorized || !auth.user) {
      return auth.response!;
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const role = typeof body.role === 'string' ? body.role.trim().toLowerCase() : 'worker';

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: 'A valid email address is required' }, { status: 400 });
    }

    if (!password || password.length < 4) {
      return NextResponse.json({ error: 'Password must be at least 4 characters' }, { status: 400 });
    }

    if (!ALLOWED_ROLES.has(role)) {
      return NextResponse.json({ error: 'Invalid role' }, { status: 400 });
    }

    // Enforce role hierarchy (worker < admin < sadmin)
    if (role === 'sadmin' && !isSuperAdminRole(auth.user.role)) {
      return NextResponse.json(
        { error: 'Access denied: Only Super Admin can create Super Admin accounts' },
        { status: 403 }
      );
    }
    if (getRoleRank(role) > getRoleRank(auth.user.role)) {
      return NextResponse.json(
        { error: 'Access denied: You cannot create a user with a higher role than your own' },
        { status: 403 }
      );
    }

    await dbConnect();

    const existing = await User.findOne({
      email: { $regex: new RegExp(`^${escapeRegex(email)}$`, 'i') },
    }).lean();
    if (existing) {
      return NextResponse.json(
        { error: 'A user with this email already exists' },
        { status: 409 }
      );
    }

    const hashedPassword = await hashPassword(password);

    const userData: Record<string, unknown> = {
      email,
      password: hashedPassword,
      role,
      permissions: {
        canViewOthersSales: role === 'admin' || role === 'sadmin',
      },
    };

    const stringFields = [
      'firstname',
      'lastname',
      'phonenumber',
      'city',
      'gender',
      'country',
      'countrycode',
    ] as const;
    for (const field of stringFields) {
      if (typeof body[field] === 'string') {
        userData[field] = body[field].trim();
      }
    }

    const numberFields = ['birthday', 'birthmonth', 'birthyear'] as const;
    for (const field of numberFields) {
      if (body[field] !== undefined && body[field] !== null && body[field] !== '') {
        const parsed = Number(body[field]);
        if (Number.isInteger(parsed)) {
          userData[field] = parsed;
        }
      }
    }

    const created = await User.create(userData);
    const sanitized = await User.findById(created._id).select('-password').lean();

    return NextResponse.json({ success: true, user: sanitized }, { status: 201 });
  } catch (error: unknown) {
    const errObj = error as { code?: number };
    if (errObj?.code === 11000) {
      return NextResponse.json(
        { error: 'A user with this email already exists' },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: 'Failed to create user' }, { status: 500 });
  }
}
