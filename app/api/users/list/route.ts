import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import { checkAnyServerPermission, isSuperAdminRole } from '@/lib/auth/serverAuth';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: Request) {
  try {
    const auth = await checkAnyServerPermission(request, [
      'canManageUsers',
      'canViewSales',
      'canManageReceipts',
    ]);
    if (!auth.authorized || !auth.user) {
      return auth.response!;
    }

    await dbConnect();

    const canManageUsers =
      isSuperAdminRole(auth.user.role) || auth.user.permissions?.canManageUsers === true;

    if (!canManageUsers) {
      // Minimal seller list for sales/receipt filter dropdowns
      const sellers = await User.find({})
        .select('_id email firstname lastname')
        .sort({ email: 1 })
        .lean();

      return NextResponse.json(
        { users: sellers },
        {
          headers: {
            'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
          },
        }
      );
    }

    // Never expose passwords in API responses
    const users = await User.find({}).select('-password').sort({ regtime: -1 }).lean();
    const sanitizedUsers = users.map((u) => ({
      ...u,
      password: '••••••••',
      canViewPassword: false,
    }));

    return NextResponse.json(
      { users: sanitizedUsers },
      {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        },
      }
    );
  } catch {
    return NextResponse.json({ error: 'Failed to fetch users' }, { status: 500 });
  }
}
