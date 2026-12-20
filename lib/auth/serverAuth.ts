import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { getSession } from '@/lib/auth/session';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import { IUser } from '@/types';

export interface AuthResult {
  authorized: boolean;
  response?: NextResponse;
  user?: IUser & { _id: mongoose.Types.ObjectId | string };
  /** Device bound to the signed session (empty deviceId = legacy session not yet bound) */
  device?: { deviceId: string; deviceName: string; deviceType: string };
}

function normalizeRole(role?: string): string {
  return (role || '').trim().toLowerCase();
}

export function isSuperAdminRole(role?: string): boolean {
  const r = normalizeRole(role);
  return r === 'sadmin' || r === 'super admin';
}

/**
 * Role hierarchy strictly enforced: worker (1) < admin (2) < sadmin (3).
 */
export function getRoleRank(role?: string): number {
  const r = normalizeRole(role);
  if (r === 'sadmin' || r === 'super admin') return 3;
  if (r === 'admin') return 2;
  if (r === 'worker') return 1;
  return 0;
}

/**
 * Verifies the cryptographically signed session cookie and loads the current user from MongoDB.
 * Never trusts spoofable headers (`x-user-email`) or client-supplied body/query params.
 */
export async function requireAuth(): Promise<AuthResult> {
  try {
    const session = await getSession();
    if (!session?.userId || !mongoose.Types.ObjectId.isValid(session.userId)) {
      return {
        authorized: false,
        response: NextResponse.json(
          { success: false, error: 'Unauthorized: Please log in.' },
          { status: 401 }
        ),
      };
    }

    await dbConnect();
    const user = await User.findById(session.userId).select('-password');
    if (!user) {
      return {
        authorized: false,
        response: NextResponse.json(
          { success: false, error: 'Unauthorized: Account no longer exists.' },
          { status: 401 }
        ),
      };
    }

    return {
      authorized: true,
      user: user as AuthResult['user'],
      device: {
        deviceId: session.deviceId || '',
        deviceName: session.deviceName || '',
        deviceType: session.deviceType || '',
      },
    };
  } catch {
    return {
      authorized: false,
      response: NextResponse.json(
        { success: false, error: 'Server authorization error' },
        { status: 500 }
      ),
    };
  }
}

export async function requireSuperAdmin(): Promise<AuthResult> {
  const auth = await requireAuth();
  if (!auth.authorized || !auth.user) return auth;

  if (!isSuperAdminRole(auth.user.role)) {
    return {
      authorized: false,
      response: NextResponse.json(
        { success: false, error: 'Forbidden: Super Admin access required.' },
        { status: 403 }
      ),
    };
  }

  return auth;
}

export async function checkServerPermission(
  _req: Request,
  requiredPermission: string
): Promise<AuthResult> {
  return checkAnyServerPermission(_req, [requiredPermission]);
}

export async function checkAnyServerPermission(
  _req: Request,
  requiredPermissions: string[]
): Promise<AuthResult> {
  const auth = await requireAuth();
  if (!auth.authorized || !auth.user) return auth;

  // Super Admin bypasses granular permission checks
  if (isSuperAdminRole(auth.user.role)) {
    return auth;
  }

  const userPerms = (auth.user.permissions || {}) as Record<string, boolean | undefined>;
  const hasAny = requiredPermissions.some((perm) => userPerms[perm] === true);

  if (hasAny) {
    return auth;
  }

  return {
    authorized: false,
    response: NextResponse.json(
      {
        success: false,
        error: `Forbidden: You do not have permission (${requiredPermissions.join(' or ')}) to perform this action.`,
      },
      { status: 403 }
    ),
  };
}
