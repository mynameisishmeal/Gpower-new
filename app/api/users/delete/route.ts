import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import { checkServerPermission, getRoleRank, isSuperAdminRole } from '@/lib/auth/serverAuth';

export async function DELETE(request: Request) {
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

    if (id === auth.user._id.toString()) {
      return NextResponse.json(
        { error: 'You cannot delete your own active account' },
        { status: 400 }
      );
    }

    await dbConnect();
    const targetUser = await User.findById(id).select('-password');
    if (!targetUser) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    const targetIsSuperAdmin = isSuperAdminRole(targetUser.role);
    if (targetIsSuperAdmin && !isSuperAdminRole(auth.user.role)) {
      return NextResponse.json(
        { error: 'Access denied: Regular admin cannot delete Super Admin accounts' },
        { status: 403 }
      );
    }

    if (getRoleRank(targetUser.role) > getRoleRank(auth.user.role)) {
      return NextResponse.json(
        { error: 'Access denied: You cannot delete an account with a higher role than your own' },
        { status: 403 }
      );
    }

    if (targetIsSuperAdmin) {
      const sadminCount = await User.countDocuments({
        role: { $in: ['sadmin', 'super admin', 'Super Admin'] },
      });
      if (sadminCount <= 1) {
        return NextResponse.json(
          { error: 'Cannot delete the last remaining Super Admin account' },
          { status: 400 }
        );
      }
    }

    await User.findByIdAndDelete(id);
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: 'Failed to delete user' }, { status: 500 });
  }
}
