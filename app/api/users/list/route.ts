import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import Sales from '@/models/Sales';
import { checkAnyServerPermission, isSuperAdminRole } from '@/lib/auth/serverAuth';
import { resolveSalesScope } from '@/lib/auth/salesScope';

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
      // Minimal seller list strictly scoped to what this caller is allowed to see
      const { searchParams } = new URL(request.url);
      const { scope, error: scopeError } = resolveSalesScope(auth, {
        deviceParam: searchParams.get('deviceId') || 'all',
        scopeParam: searchParams.get('scope'),
      });
      if (scopeError || !scope) {
        return scopeError!;
      }

      const selfEmail = (auth.user.email || '').trim().toLowerCase();
      let sellers: Array<{ _id: unknown; email: string; firstname?: string; lastname?: string }>;

      if (!scope.canViewOthers) {
        sellers = [
          {
            _id: auth.user._id,
            email: selfEmail,
            firstname: auth.user.firstname,
            lastname: auth.user.lastname,
          },
        ];
      } else if (scope.canViewAllDevices) {
        sellers = await User.find({})
          .select('_id email firstname lastname')
          .sort({ email: 1 })
          .lean();
      } else {
        const scopeMatch: Record<string, unknown> =
          scope.clauses.length > 0 ? { $and: scope.clauses } : {};
        const distinctSellers = (await Sales.distinct('seller', scopeMatch))
          .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
          .map((s) => s.trim().toLowerCase());
        const allowedEmails = Array.from(new Set([selfEmail, ...distinctSellers]));
        const matchedUsers = await User.find({ email: { $in: allowedEmails } })
          .select('_id email firstname lastname')
          .sort({ email: 1 })
          .lean();
        const seen = new Set(matchedUsers.map((u) => String(u.email || '').toLowerCase()));
        sellers = [
          ...matchedUsers,
          ...allowedEmails
            .filter((e) => !seen.has(e))
            .map((e) => ({ _id: e, email: e, firstname: '', lastname: '' })),
        ];
      }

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
