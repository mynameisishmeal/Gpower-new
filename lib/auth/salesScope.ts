import { NextResponse } from 'next/server';
import { isSuperAdminRole, type AuthResult } from '@/lib/auth/serverAuth';
import { escapeRegex } from '@/lib/dateUtils';

export interface SalesScopeParams {
  /** 'all' | 'current' | '<deviceId>' | '' (default depends on permissions) */
  deviceParam?: string | null;
  /** 'mine' limits results to the signed-in user's own sales */
  scopeParam?: string | null;
  /** Set false on destructive bulk deletes so legacy untagged sales are never caught by a device filter */
  includeLegacy?: boolean;
}

export function buildCaseInsensitiveExactRegex(value: string): RegExp {
  return new RegExp(`^${escapeRegex(value.trim())}$`, 'i');
}

export interface SalesScope {
  clauses: Record<string, unknown>[];
  currentDeviceId: string;
  canViewAllDevices: boolean;
  canViewOthers: boolean;
  isSuperAdmin: boolean;
  /** null means unrestricted (all devices) */
  allowedDeviceIds: string[] | null;
  label: string;
}

/**
 * Derives which sales the signed-in user may see. Identity and device come from the signed session —
 * never from client-supplied seller/email parameters (AGENTS.md §2).
 *
 *  - Super Admin: everything; may filter to any device/seller.
 *  - Others: their own device by default, plus any devices the Super Admin assigned
 *    (`allowedDeviceIds`) or every device when `canViewAllDevices` is granted.
 *  - `canViewOthersSales === false` restricts to the user's own sales within permitted devices.
 *  - Legacy sales (recorded before devices existed) are visible to their own seller, or to anyone who
 *    can view all devices.
 */
export function resolveSalesScope(
  auth: AuthResult,
  params: SalesScopeParams = {}
): { scope?: SalesScope; error?: NextResponse } {
  const user = auth.user;
  if (!user) {
    return {
      error: NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 }),
    };
  }

  const isSuperAdmin = isSuperAdminRole(user.role);
  const perms = (user.permissions || {}) as Record<string, boolean | undefined>;
  const email = (user.email || '').trim().toLowerCase();
  const currentDeviceId = auth.device?.deviceId || '';

  const canViewAllDevices = isSuperAdmin || perms.canViewAllDevices === true;
  const canViewOthers = isSuperAdmin || perms.canViewOthersSales !== false;
  const extraDevices = Array.isArray(user.allowedDeviceIds) ? user.allowedDeviceIds : [];

  const allowedDeviceIds = canViewAllDevices
    ? null
    : Array.from(new Set([currentDeviceId, ...extraDevices].filter(Boolean)));

  const requested = (params.deviceParam || '').trim();
  let selectedDevices: string[] | null; // null = every device
  let label: string;

  if (requested === 'all' || (!requested && canViewAllDevices)) {
    selectedDevices = allowedDeviceIds; // null for all-access users, assigned list otherwise
    label = canViewAllDevices ? 'All devices' : 'All my permitted devices';
  } else if (!requested || requested === 'current') {
    selectedDevices = currentDeviceId ? [currentDeviceId] : [];
    label = 'This device';
  } else {
    if (allowedDeviceIds !== null && !allowedDeviceIds.includes(requested)) {
      return {
        error: NextResponse.json(
          { success: false, error: 'Forbidden: You are not allowed to view that device.' },
          { status: 403 }
        ),
      };
    }
    selectedDevices = [requested];
    label = 'Selected device';
  }

  const clauses: Record<string, unknown>[] = [];
  const sellerMatcher = buildCaseInsensitiveExactRegex(email);

  // Only include legacy untagged (pre-device) rows when viewing "all", when the session has no
  // bound device yet, or when a single-device worker has no device switcher — never when filtering
  // explicitly to a single device or when caller disables legacy matching.
  const allowLegacyFallback =
    params.includeLegacy !== false &&
    (requested === 'all' || !currentDeviceId);

  if (selectedDevices !== null) {
    const orParts: Record<string, unknown>[] = [];
    if (selectedDevices.length > 0) {
      orParts.push({ deviceId: { $in: selectedDevices } });
    }
    if (allowLegacyFallback) {
      // Legacy rows: tagged with no device — only their own seller may see them
      orParts.push({ deviceId: { $in: [null, ''] }, seller: sellerMatcher });
    }
    if (orParts.length === 1) {
      clauses.push(orParts[0]);
    } else if (orParts.length > 1) {
      clauses.push({ $or: orParts });
    } else {
      // No permitted device and legacy disabled -> match nothing
      clauses.push({ _id: null });
    }
  }

  const wantsMineOnly = params.scopeParam === 'mine';
  if (!canViewOthers || wantsMineOnly) {
    clauses.push({ seller: sellerMatcher });
    if (!canViewOthers) label += ' (own sales only)';
    else label += ' (my sales)';
  }

  return {
    scope: {
      clauses,
      currentDeviceId,
      canViewAllDevices,
      canViewOthers,
      isSuperAdmin,
      allowedDeviceIds,
      label,
    },
  };
}

/** Combines any existing Mongo filter with the permission scope using `$and` (safe with `$or` searches). */
export function applyScope(
  query: Record<string, unknown>,
  scope: SalesScope
): Record<string, unknown> {
  if (scope.clauses.length === 0) return query;
  const hasQuery = Object.keys(query).length > 0;
  return { $and: hasQuery ? [query, ...scope.clauses] : [...scope.clauses] };
}
