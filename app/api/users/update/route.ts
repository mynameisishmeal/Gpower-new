import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import { checkServerPermission, getRoleRank, isSuperAdminRole } from '@/lib/auth/serverAuth';
import { hashPassword } from '@/lib/auth/password';
import { escapeRegex } from '@/lib/dateUtils';

const ALLOWED_ROLES = new Set(['worker', 'admin', 'sadmin']);

export async function PUT(request: Request) {
  try {
    const auth = await checkServerPermission(request, 'canManageUsers');
    if (!auth.authorized || !auth.user) {
      return auth.response!;
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const id = typeof body.id === 'string' ? body.id : '';
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Valid user ID is required' }, { status: 400 });
    }

    await dbConnect();
    const targetUser = await User.findById(id).select('-password');
    if (!targetUser) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    const requesterIsSuperAdmin = isSuperAdminRole(auth.user.role);
    const targetIsSuperAdmin = isSuperAdminRole(targetUser.role);
    const actorRank = getRoleRank(auth.user.role);
    const targetRank = getRoleRank(targetUser.role);

    if (targetIsSuperAdmin && !requesterIsSuperAdmin) {
      return NextResponse.json(
        { error: 'Access denied: Regular admin cannot modify Super Admin accounts' },
        { status: 403 }
      );
    }

    if (targetRank > actorRank) {
      return NextResponse.json(
        { error: 'Access denied: You cannot modify an account with a higher role than your own' },
        { status: 403 }
      );
    }

    const updates: Record<string, unknown> = {};

    if (typeof body.email === 'string') {
      const normalizedEmail = body.email.trim().toLowerCase();
      if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
        return NextResponse.json({ error: 'Invalid email address' }, { status: 400 });
      }
      const duplicate = await User.findOne({
        _id: { $ne: targetUser._id },
        email: { $regex: new RegExp(`^${escapeRegex(normalizedEmail)}$`, 'i') },
      }).lean();
      if (duplicate) {
        return NextResponse.json({ error: 'Email is already in use' }, { status: 409 });
      }
      updates.email = normalizedEmail;
    }

    if (typeof body.role === 'string') {
      const nextRole = body.role.trim().toLowerCase();
      if (!ALLOWED_ROLES.has(nextRole)) {
        return NextResponse.json({ error: 'Invalid role' }, { status: 400 });
      }
      if (nextRole === 'sadmin' && !requesterIsSuperAdmin) {
        return NextResponse.json(
          { error: 'Access denied: Only Super Admin can assign Super Admin role' },
          { status: 403 }
        );
      }
      if (getRoleRank(nextRole) > actorRank) {
        return NextResponse.json(
          { error: 'Access denied: You cannot assign a role higher than your own' },
          { status: 403 }
        );
      }
      const isSelf = targetUser._id.toString() === auth.user._id.toString();
      const currentNormalizedRole = targetIsSuperAdmin
        ? 'sadmin'
        : (targetUser.role || 'worker').trim().toLowerCase();
      if (isSelf && nextRole !== currentNormalizedRole) {
        return NextResponse.json(
          { error: 'You cannot change your own role' },
          { status: 400 }
        );
      }
      // Prevent demoting the last Super Admin (including legacy 'super admin' / mixed-case records)
      if (targetIsSuperAdmin && nextRole !== 'sadmin') {
        const sadminCount = await User.countDocuments({
          role: { $regex: /^\s*(sadmin|super\s+admin)\s*$/i },
        });
        if (sadminCount <= 1) {
          return NextResponse.json(
            { error: 'Cannot demote the last remaining Super Admin account' },
            { status: 400 }
          );
        }
      }
      updates.role = nextRole;
    }

    // Update password only when a non-empty, non-masked password string is provided
    // Preserve exact characters (no .trim()) to match users/create and auth/login
    if (typeof body.password === 'string' && body.password.length > 0 && body.password !== '••••••••') {
      if (body.password.length < 4) {
        return NextResponse.json(
          { error: 'Password must be at least 4 characters' },
          { status: 400 }
        );
      }
      updates.password = await hashPassword(body.password);
    }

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
        updates[field] = body[field].trim();
      }
    }

    const numberFields = ['birthday', 'birthmonth', 'birthyear'] as const;
    for (const field of numberFields) {
      if (body[field] !== undefined && body[field] !== null && body[field] !== '') {
        const parsed = Number(body[field]);
        if (Number.isInteger(parsed)) {
          updates[field] = parsed;
        }
      }
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ success: true });
    }

    await User.findByIdAndUpdate(id, { $set: updates }, { runValidators: true });
    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    const errObj = error as { code?: number };
    if (errObj?.code === 11000) {
      return NextResponse.json({ error: 'Email is already in use' }, { status: 409 });
    }
    return NextResponse.json({ error: 'Failed to update user' }, { status: 500 });
  }
}
