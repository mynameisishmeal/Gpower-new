import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import { requireSuperAdmin } from '@/lib/auth/serverAuth';
import { hashPassword } from '@/lib/auth/password';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

interface ResetItemInput {
  userId: string;
  newPassword: string;
}

const MAX_BULK_RESETS = 200;

/**
 * Super Admin ONLY: resets one or many users' passwords and stores only bcrypt hashes.
 * Never returns any password field in the API response (AGENTS.md §2).
 */
export async function POST(request: Request) {
  try {
    const auth = await requireSuperAdmin();
    if (!auth.authorized || !auth.user) {
      return auth.response!;
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || !Array.isArray(body.items)) {
      return NextResponse.json(
        { success: false, error: 'Provide an items array of { userId, newPassword }' },
        { status: 400 }
      );
    }

    if (body.items.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Select at least one user to reset' },
        { status: 400 }
      );
    }

    if (body.items.length > MAX_BULK_RESETS) {
      return NextResponse.json(
        { success: false, error: `Maximum ${MAX_BULK_RESETS} password resets per request` },
        { status: 400 }
      );
    }

    const deduped = new Map<string, ResetItemInput>();
    for (const raw of body.items as unknown[]) {
      if (!raw || typeof raw !== 'object') {
        return NextResponse.json(
          { success: false, error: 'Invalid reset entry' },
          { status: 400 }
        );
      }
      const entry = raw as Record<string, unknown>;
      const userId = typeof entry.userId === 'string' ? entry.userId.trim() : '';
      const newPassword = typeof entry.newPassword === 'string' ? entry.newPassword : '';

      if (!mongoose.Types.ObjectId.isValid(userId)) {
        return NextResponse.json(
          { success: false, error: 'Every entry must contain a valid userId' },
          { status: 400 }
        );
      }
      // Preserve exact password characters (no .trim()), matching login and user update routes
      if (
        newPassword.length < 6 ||
        newPassword.trim().length === 0 ||
        newPassword === '••••••••'
      ) {
        return NextResponse.json(
          {
            success: false,
            error: 'Every new password must be at least 6 non-space characters',
          },
          { status: 400 }
        );
      }

      deduped.set(userId, { userId, newPassword });
    }

    const items = Array.from(deduped.values());
    const selfId = String(auth.user._id);
    if (items.length > 1 && items.some((it) => it.userId === selfId)) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Your own active Super Admin account cannot be included in a bulk reset. Reset it individually if needed.',
        },
        { status: 400 }
      );
    }

    await dbConnect();
    const objectIds = items.map((it) => new mongoose.Types.ObjectId(it.userId));
    const existingUsers = await User.find({ _id: { $in: objectIds } })
      .select('_id')
      .lean();
    const existingSet = new Set(existingUsers.map((u) => String(u._id)));

    const updatedUserIds: string[] = [];
    const missingUserIds: string[] = [];

    for (const item of items) {
      if (!existingSet.has(item.userId)) {
        missingUserIds.push(item.userId);
        continue;
      }
      const hashed = await hashPassword(item.newPassword);
      await User.updateOne(
        { _id: new mongoose.Types.ObjectId(item.userId) },
        { $set: { password: hashed } },
        { runValidators: true }
      );
      updatedUserIds.push(item.userId);
    }

    if (updatedUserIds.length === 0) {
      return NextResponse.json(
        { success: false, error: 'No matching users found to update' },
        { status: 404 }
      );
    }

    return NextResponse.json(
      {
        success: true,
        updatedCount: updatedUserIds.length,
        updatedUserIds,
        missingUserIds,
      },
      {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        },
      }
    );
  } catch (error) {
    console.error('[Reset Passwords] Error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to reset user passwords' },
      { status: 500 }
    );
  }
}
