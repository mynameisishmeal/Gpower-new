import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import { checkServerPermission, getRoleRank } from '@/lib/auth/serverAuth';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: Request) {
  try {
    const auth = await checkServerPermission(request, 'canManageUsers');
    if (!auth.authorized || !auth.user) {
      return auth.response!;
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Valid user ID is required' }, { status: 400 });
    }

    await dbConnect();
    const targetUser = await User.findById(id).select('-password').lean();
    if (!targetUser) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    if (getRoleRank(targetUser.role) > getRoleRank(auth.user.role)) {
      return NextResponse.json(
        { error: 'Access denied: You cannot view an account with a higher role than your own' },
        { status: 403 }
      );
    }

    return NextResponse.json({
      user: targetUser,
      canSeePassword: false,
    });
  } catch {
    return NextResponse.json({ error: 'Failed to fetch user' }, { status: 500 });
  }
}
