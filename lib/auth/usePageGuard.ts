'use client';

import { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { bindDeviceIfNeeded } from '@/lib/deviceClient';
import { ICatalogRestrictions } from '@/types';

interface PageGuardOptions {
  requiredRole?: 'sadmin' | 'admin' | 'worker';
  requiredPermission?: string;
  requiredAnyPermission?: string[];
  redirectTo?: string;
}

interface GuardUser {
  id?: string;
  _id?: string;
  email?: string;
  role?: string;
  firstname?: string;
  lastname?: string;
  permissions?: Record<string, boolean>;
  device?: { deviceId?: string; deviceName?: string; deviceType?: string };
  effectiveCatalogRestrictions?: ICatalogRestrictions;
}

const ROLE_LEVEL: Record<string, number> = {
  worker: 1,
  admin: 2,
  sadmin: 3,
  'super admin': 3,
};

export function isSuperAdminRole(role?: string): boolean {
  const normalized = (role || '').trim().toLowerCase();
  return normalized === 'sadmin' || normalized === 'super admin';
}

export function getDefaultLandingRoute(user?: GuardUser | null): string {
  if (!user) return '/login';
  if (isSuperAdminRole(user.role)) return '/dashboard';
  const perms = user.permissions || {};
  if (perms.canViewDashboard === true) return '/dashboard';
  if (perms.canSell === true) return '/sell/mixed';
  if (perms.canViewSales === true) return '/sales/history';
  if (perms.canViewInventory === true) return '/stock';
  if (perms.canViewCustomers === true) return '/customers';
  if (perms.canViewFinance === true) return '/credits';
  if (perms.canViewAnalytics === true) return '/analytics';
  if (perms.canManageReceipts === true) return '/receipt/manage';
  if (perms.canManagePrinters === true) return '/printers';
  return '/settings/profile';
}

function clearClientAuth() {
  try {
    localStorage.removeItem('user');
    localStorage.removeItem('userId');
    localStorage.removeItem('userEmail');
  } catch {
    // ignore storage errors
  }
}

export function usePageGuard(options: PageGuardOptions = {}) {
  const router = useRouter();
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [loading, setLoading] = useState(true);
  const [currentUser, setCurrentUser] = useState<GuardUser | null>(null);
  const [role, setRole] = useState<string>('');
  const [permissions, setPermissions] = useState<Record<string, boolean>>({});

  const requiredAnyKey = options.requiredAnyPermission?.join(',') || '';

  const evaluatePermission = useCallback(
    (userData: GuardUser | null): boolean => {
      if (!userData) return false;

      const userRole = (userData.role || '').trim().toLowerCase();
      const userLevel = ROLE_LEVEL[userRole] || 0;

      // Super Admin bypasses all checks
      if (userLevel >= ROLE_LEVEL.sadmin) {
        return true;
      }

      // Role hierarchy check (worker < admin < sadmin)
      if (options.requiredRole) {
        const requiredLevel = ROLE_LEVEL[options.requiredRole] || 0;
        if (userLevel < requiredLevel) {
          return false;
        }
      }

      // Granular single permission check
      if (options.requiredPermission) {
        const perms = userData.permissions || {};
        if (perms[options.requiredPermission] !== true) {
          return false;
        }
      }

      // Granular any-of permission check
      if (requiredAnyKey) {
        const anyList = requiredAnyKey.split(',').filter(Boolean);
        const perms = userData.permissions || {};
        if (anyList.length > 0 && !anyList.some((p) => perms[p] === true)) {
          return false;
        }
      }

      return true;
    },
    [options.requiredRole, options.requiredPermission, requiredAnyKey]
  );

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    const init = async () => {
      // Never authorize optimistically from localStorage; always verify session with server first.
      // Retry transient 5xx / cold-start network errors (never 401/403) so Vercel cold starts
      // don't unexpectedly kick signed-in users back to /login.
      const maxAttempts = 3;
      let res: Response | null = null;

      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          res = await fetch('/api/auth/me', {
            credentials: 'include',
            cache: 'no-store',
            signal: controller.signal,
          });
          if (!active) return;

          if (res.status === 401 || res.status === 403 || res.ok) {
            break;
          }

          // Transient 5xx (e.g. serverless cold start / DB reconnect) — back off and retry
          if (res.status >= 500 && attempt < maxAttempts - 1) {
            await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
            if (!active) return;
            continue;
          }
          break;
        } catch (err) {
          if (!active || (err instanceof DOMException && err.name === 'AbortError')) return;
          if (attempt < maxAttempts - 1) {
            await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
            if (!active) return;
            continue;
          }
          setCurrentUser(null);
          setRole('');
          setPermissions({});
          setIsAuthorized(false);
          setLoading(false);
          router.replace('/login');
          return;
        }
      }

      if (!active || !res) return;

      try {
        if (res.status === 401 || res.status === 403 || !res.ok) {
          if (res.status === 401 || res.status === 403) {
            clearClientAuth();
          }
          setCurrentUser(null);
          setRole('');
          setPermissions({});
          setIsAuthorized(false);
          setLoading(false);
          router.replace('/login');
          return;
        }

        const freshUser = (await res.json().catch(() => null)) as GuardUser | null;
        if (!active) return;

        if (!freshUser || (!freshUser._id && !freshUser.id && !freshUser.email)) {
          clearClientAuth();
          setCurrentUser(null);
          setRole('');
          setPermissions({});
          setIsAuthorized(false);
          setLoading(false);
          router.replace('/login');
          return;
        }

        // Re-bind legacy sessions to this device BEFORE marking authorized so initial scoped
        // API calls immediately see the bound device cookie (3s timeout keeps offline non-fatal).
        const boundDevice = await bindDeviceIfNeeded(freshUser.device?.deviceId);
        if (!active) return;

        const updated: GuardUser = {
          id: freshUser.id || freshUser._id,
          _id: freshUser._id,
          email: freshUser.email,
          firstname: freshUser.firstname,
          lastname: freshUser.lastname,
          role: freshUser.role,
          permissions: freshUser.permissions || {},
          device: boundDevice || freshUser.device,
        };

        try {
          localStorage.setItem('user', JSON.stringify(updated));
          if (updated.email) localStorage.setItem('userEmail', updated.email);
          if (updated.id) localStorage.setItem('userId', String(updated.id));
        } catch {
          // ignore storage quota errors so valid sessions still work
        }

        setCurrentUser(updated);
        setRole(updated.role || '');
        setPermissions(updated.permissions || {});

        const freshAllowed = evaluatePermission(updated);
        setIsAuthorized(freshAllowed);
        setLoading(false);

        if (!freshAllowed) {
          const fallback =
            options.redirectTo && options.redirectTo !== '/login'
              ? options.redirectTo === '/dashboard' &&
                !isSuperAdminRole(updated.role) &&
                updated.permissions?.canViewDashboard !== true
                ? getDefaultLandingRoute(updated)
                : options.redirectTo
              : getDefaultLandingRoute(updated);
          router.replace(fallback);
        }
      } catch (err) {
        if (!active || (err instanceof DOMException && err.name === 'AbortError')) return;
        setCurrentUser(null);
        setRole('');
        setPermissions({});
        setIsAuthorized(false);
        setLoading(false);
        router.replace('/login');
      }
    };

    void init();

    return () => {
      active = false;
      controller.abort();
    };
  }, [router, evaluatePermission, options.redirectTo]);

  const canManage =
    isSuperAdminRole(role) ||
    (options.requiredPermission ? permissions[options.requiredPermission] === true : false);

  return { isAuthorized, loading, currentUser, role, permissions, canManage };
}
