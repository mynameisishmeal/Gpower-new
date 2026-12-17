export type Role = 'sadmin' | 'admin' | 'worker';

export const PERMISSIONS: Record<Role, string[]> = {
  sadmin: ['*'],
  admin: [
    'sales:read',
    'sales:create',
    'sales:delete',
    'stock:read',
    'stock:create',
    'stock:update',
    'stock:delete',
    'products:read',
    'products:create',
    'products:update',
    'products:delete',
    'customers:read',
    'customers:create',
    'users:read',
    'analytics:read',
    'settings:read',
    'settings:update',
  ],
  worker: [
    'sales:read',
    'sales:create',
    'stock:read',
    'products:read',
    'customers:read',
  ],
};

export function hasPermission(role: string, permission: string): boolean {
  const normalized = (role || '').trim().toLowerCase();
  const mappedRole: Role | null =
    normalized === 'sadmin' || normalized === 'super admin'
      ? 'sadmin'
      : normalized === 'admin'
      ? 'admin'
      : normalized === 'worker'
      ? 'worker'
      : null;

  if (!mappedRole) return false;

  const rolePermissions = PERMISSIONS[mappedRole];
  if (!rolePermissions) return false;

  if (rolePermissions.includes('*')) {
    return true;
  }

  return rolePermissions.includes(permission);
}

const ROUTE_PERMISSIONS: Array<[string, string]> = [
  ['/users/permissions', 'users:manage'],
  ['/users/signup', 'users:create'],
  ['/users/create', 'users:create'],
  ['/users/update', 'users:create'],
  ['/users', 'users:read'],
  ['/stock/add', 'stock:create'],
  ['/stock/update', 'stock:update'],
  ['/stock', 'stock:read'],
  ['/products/create', 'products:create'],
  ['/products/update', 'products:update'],
  ['/products', 'products:read'],
  ['/sell', 'sales:create'],
  ['/sales', 'sales:read'],
  ['/receipt/manage', 'sales:delete'],
  ['/receipt', 'sales:read'],
  ['/customers/create', 'customers:create'],
  ['/customers/update', 'customers:create'],
  ['/customers', 'customers:read'],
  ['/analytics', 'analytics:read'],
  ['/settings/alerts', 'settings:update'],
  ['/settings/receipt', 'settings:update'],
  ['/settings', 'settings:read'],
];

export function canAccessRoute(role: string, route: string): boolean {
  const normalizedPath = (route || '').split('?')[0].split('#')[0].replace(/\/+$/, '') || '/';

  if (normalizedPath === '/' || normalizedPath === '/login' || normalizedPath === '/dashboard') {
    return true;
  }

  for (const [prefix, requiredPermission] of ROUTE_PERMISSIONS) {
    if (normalizedPath === prefix || normalizedPath.startsWith(`${prefix}/`)) {
      return hasPermission(role, requiredPermission);
    }
  }

  // Fail closed for unrecognized protected routes
  return false;
}
