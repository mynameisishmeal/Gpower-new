'use client';

import { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';

interface PageGuardOptions {
  requiredRole?: 'sadmin' | 'admin' | 'worker';
  requiredPermission?: string;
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
}

const ROLE_LEVEL: Record<string, number> = {
  worker: 1,
  admin: 2,
  sadmin: 3,
  'super admin': 3,
};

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

      // Granular permission check
      if (options.requiredPermission) {
        const perms = userData.permissions || {};
        if (perms[options.requiredPermission] !== true) {
          return false;
        }
      }

      return true;
    },
    [options.requiredRole, options.requiredPermission]
  );

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    const init = async () => {
      let localUser: GuardUser | null = null;
      const rawUser = localStorage.getItem('user');

      if (rawUser) {
        try {
          localUser = JSON.parse(rawUser) as GuardUser;
        } catch {
          clearClientAuth();
        }
      }

      if (localUser && active) {
        setCurrentUser(localUser);
        setRole(localUser.role || '');
        setPermissions(localUser.permissions || {});

        if (evaluatePermission(localUser)) {
          setIsAuthorized(true);
          setLoading(false);
        }
      }

      // Always verify session & latest permissions with the server
      try {
        const res = await fetch('/api/auth/me', { signal: controller.signal });
        if (!active) return;

        if (res.status === 401 || res.status === 403) {
          clearClientAuth();
          setCurrentUser(null);
          setRole('');
          setPermissions({});
          setIsAuthorized(false);
          setLoading(false);
          router.replace('/login');
          return;
        }

        if (!res.ok) {
          if (!localUser) {
            setIsAuthorized(false);
            setLoading(false);
            router.replace('/login');
          }
          return;
        }

        const freshUser = (await res.json()) as GuardUser | null;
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

        const updated: GuardUser = {
          ...(localUser || {}),
          ...freshUser,
          id: freshUser.id || freshUser._id || localUser?.id,
          role: freshUser.role,
          permissions: freshUser.permissions || {},
        };

        localStorage.setItem('user', JSON.stringify(updated));
        if (updated.email) localStorage.setItem('userEmail', updated.email);
        if (updated.id) localStorage.setItem('userId', String(updated.id));

        setCurrentUser(updated);
        setRole(updated.role || '');
        setPermissions(updated.permissions || {});

        const freshAllowed = evaluatePermission(updated);
        setIsAuthorized(freshAllowed);
        setLoading(false);

        if (!freshAllowed) {
          router.replace(options.redirectTo || '/dashboard');
        }
      } catch (err) {
        if (!active || (err instanceof DOMException && err.name === 'AbortError')) return;
        // Network error: fall back to cached authorization if available
        if (!localUser || !evaluatePermission(localUser)) {
          setIsAuthorized(false);
          setLoading(false);
          router.replace(localUser ? options.redirectTo || '/dashboard' : '/login');
        }
      }
    };

    void init();

    return () => {
      active = false;
      controller.abort();
    };
  }, [router, evaluatePermission, options.redirectTo]);

  const normalizedRole = role.trim().toLowerCase();
  const canManage =
    normalizedRole === 'sadmin' ||
    normalizedRole === 'super admin' ||
    (options.requiredPermission ? permissions[options.requiredPermission] === true : false);

  return { isAuthorized, loading, currentUser, role, permissions, canManage };
}
