'use client';

import Link from 'next/link';
import { createPortal } from 'react-dom';
import {
  Home,
  ShoppingCart,
  Package,
  Users,
  BarChart3,
  Settings,
  UserPlus,
  ChevronDown,
  Printer,
  Menu,
  X,
  LogOut,
  CreditCard,
  TrendingDown,
  Bell,
  Receipt,
  Shield,
  Server,
} from 'lucide-react';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import UpdateNavTab from '@/components/UpdateNavTab';
import { isSuperAdminRole } from '@/lib/auth/usePageGuard';

export default function Navigation() {
  const router = useRouter();
  const [role, setRole] = useState<string>('');
  const [permissions, setPermissions] = useState<Record<string, boolean>>({});
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    const syncUser = async () => {
      const userData = localStorage.getItem('user');
      if (userData) {
        try {
          const user = JSON.parse(userData) as {
            role?: string;
            permissions?: Record<string, boolean>;
          };
          if (active) {
            setRole((user.role || '').trim().toLowerCase());
            setPermissions(user.permissions || {});
          }
        } catch {
          // ignore malformed local cache
        }
      }

      try {
        const res = await fetch('/api/auth/me', {
          credentials: 'include',
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!active) return;

        if (res.status === 401) {
          localStorage.removeItem('user');
          localStorage.removeItem('userId');
          localStorage.removeItem('userEmail');
          setRole('');
          setPermissions({});
          return;
        }

        if (!res.ok) return;
        const freshUser = (await res.json()) as {
          role?: string;
          permissions?: Record<string, boolean>;
        } | null;

        if (active && freshUser && freshUser.role) {
          setRole(freshUser.role.trim().toLowerCase());
          setPermissions(freshUser.permissions || {});
          const local = localStorage.getItem('user');
          if (local) {
            try {
              const parsed = JSON.parse(local) as Record<string, unknown>;
              localStorage.setItem(
                'user',
                JSON.stringify({
                  ...parsed,
                  role: freshUser.role,
                  permissions: freshUser.permissions || {},
                })
              );
            } catch {
              // ignore storage write errors
            }
          }
        }
      } catch {
        // network error, keep cached nav state
      }
    };

    void syncUser();

    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // still clear local state even if network request fails
    } finally {
      localStorage.removeItem('user');
      localStorage.removeItem('userId');
      localStorage.removeItem('userEmail');
      router.replace('/login');
    }
  };

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [mobileMenuOpen]);

  const isAuthenticated = Boolean(role);
  const isSuperAdmin = isSuperAdminRole(role);

  // Render mobile drawer via portal outside <nav backdrop-blur-md> so fixed positioning covers the viewport
  const mobileDrawer =
    mobileMenuOpen && typeof document !== 'undefined'
      ? createPortal(
          <div className="md:hidden fixed inset-0 top-16 bg-white z-50 overflow-y-auto print:hidden">
            <div className="py-4 px-4">
              <div className="flex flex-col space-y-2">
                {isAuthenticated && (isSuperAdmin || permissions.canViewDashboard === true) && (
                  <Link
                    href="/dashboard"
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                  >
                    <Home className="h-4 w-4" />
                    <span>Dashboard</span>
                  </Link>
                )}

                {isAuthenticated && (isSuperAdmin || permissions.canSell === true) && (
                  <Link
                    href="/sell/mixed"
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                  >
                    <ShoppingCart className="h-4 w-4" />
                    <span>Sell</span>
                  </Link>
                )}

                {isAuthenticated && (isSuperAdmin || permissions.canViewSales === true) && (
                  <Link
                    href="/sales/history"
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                  >
                    <BarChart3 className="h-4 w-4" />
                    <span>Sales</span>
                  </Link>
                )}

                {isAuthenticated && (isSuperAdmin || permissions.canManageReceipts === true) && (
                  <Link
                    href="/receipt/manage"
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                  >
                    <Receipt className="h-4 w-4" />
                    <span>Receipts</span>
                  </Link>
                )}

                {(isSuperAdmin || permissions.canViewInventory) && (
                  <>
                    <Link
                      href="/stock"
                      onClick={() => setMobileMenuOpen(false)}
                      className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                    >
                      <Package className="h-4 w-4" />
                      <span>Stock (Cartons)</span>
                    </Link>

                    <Link
                      href="/products"
                      onClick={() => setMobileMenuOpen(false)}
                      className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                    >
                      <Package className="h-4 w-4" />
                      <span>Products (Kilos)</span>
                    </Link>
                  </>
                )}

                {(isSuperAdmin || permissions.canViewCustomers) && (
                  <Link
                    href="/customers"
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                  >
                    <UserPlus className="h-4 w-4" />
                    <span>Customers</span>
                  </Link>
                )}

                {(isSuperAdmin || permissions.canViewFinance) && (
                  <>
                    <Link
                      href="/credits"
                      onClick={() => setMobileMenuOpen(false)}
                      className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                    >
                      <CreditCard className="h-4 w-4" />
                      <span>Credits</span>
                    </Link>

                    <Link
                      href="/expenses"
                      onClick={() => setMobileMenuOpen(false)}
                      className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                    >
                      <TrendingDown className="h-4 w-4" />
                      <span>Expenses</span>
                    </Link>
                  </>
                )}

                {isSuperAdmin && (
                  <>
                    <Link
                      href="/users"
                      onClick={() => setMobileMenuOpen(false)}
                      className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                    >
                      <Users className="h-4 w-4" />
                      <span>Manage Users</span>
                    </Link>

                    <Link
                      href="/users/permissions"
                      onClick={() => setMobileMenuOpen(false)}
                      className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                    >
                      <Shield className="h-4 w-4" />
                      <span>Permissions</span>
                    </Link>

                    <Link
                      href="/analytics"
                      onClick={() => setMobileMenuOpen(false)}
                      className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                    >
                      <BarChart3 className="h-4 w-4" />
                      <span>Analytics</span>
                    </Link>

                    <Link
                      href="/settings/profile"
                      onClick={() => setMobileMenuOpen(false)}
                      className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                    >
                      <Settings className="h-4 w-4" />
                      <span>Profile Settings</span>
                    </Link>

                    <Link
                      href="/settings/receipt"
                      onClick={() => setMobileMenuOpen(false)}
                      className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                    >
                      <Receipt className="h-4 w-4" />
                      <span>Receipt Settings</span>
                    </Link>

                    <Link
                      href="/settings/alerts"
                      onClick={() => setMobileMenuOpen(false)}
                      className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                    >
                      <Bell className="h-4 w-4" />
                      <span>Alert Settings</span>
                    </Link>

                    <Link
                      href="/settings/servers"
                      onClick={() => setMobileMenuOpen(false)}
                      className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                    >
                      <Server className="h-4 w-4" />
                      <span>Servers &amp; Remote Link</span>
                    </Link>
                  </>
                )}

                {!isSuperAdmin && permissions.canViewAnalytics && (
                  <Link
                    href="/analytics"
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                  >
                    <BarChart3 className="h-4 w-4" />
                    <span>Analytics</span>
                  </Link>
                )}

                {!isSuperAdmin && permissions.canManageUsers === true && (
                  <Link
                    href="/users"
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                  >
                    <Users className="h-4 w-4" />
                    <span>Users</span>
                  </Link>
                )}

                {isAuthenticated && (isSuperAdmin || permissions.canManagePrinters === true) && (
                  <Link
                    href="/printers"
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                  >
                    <Printer className="h-4 w-4" />
                    <span>Printer</span>
                  </Link>
                )}

                {isAuthenticated && !isSuperAdmin && permissions.canViewSettings === true && (
                  <Link
                    href="/settings/profile"
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                  >
                    <Settings className="h-4 w-4" />
                    <span>Settings</span>
                  </Link>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    void handleLogout();
                  }}
                  className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-red-100 transition-all text-red-600 font-medium w-full text-left"
                >
                  <LogOut className="h-4 w-4" />
                  <span>Logout</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <nav className="sticky top-0 z-50 bg-white/95 backdrop-blur-md border-b border-gray-200 print:hidden">
        <div className="max-w-full mx-auto px-4">
          <div className="flex h-16 items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/logo.png"
                alt="Gpower CRM Logo"
                className="h-8 w-8 rounded-lg object-contain"
              />
              <span className="text-xl font-bold text-gray-900 tracking-tight">Gpower CRM</span>
            </div>

            {/* Desktop Navigation */}
            <div className="hidden md:flex items-center gap-1 flex-wrap">
              {isAuthenticated && (isSuperAdmin || permissions.canViewDashboard === true) && (
                <Link
                  href="/dashboard"
                  className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                >
                  <Home className="h-4 w-4" />
                  <span>Dashboard</span>
                </Link>
              )}

              {isAuthenticated && (isSuperAdmin || permissions.canSell === true) && (
                <Link
                  href="/sell/mixed"
                  className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                >
                  <ShoppingCart className="h-4 w-4" />
                  <span>Sell</span>
                </Link>
              )}

              {isAuthenticated && (isSuperAdmin || permissions.canViewSales === true) && (
                <Link
                  href="/sales/history"
                  className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                >
                  <BarChart3 className="h-4 w-4" />
                  <span>Sales</span>
                </Link>
              )}

              {isAuthenticated && (isSuperAdmin || permissions.canManageReceipts === true) && (
                <Link
                  href="/receipt/manage"
                  className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                >
                  <Receipt className="h-4 w-4" />
                  <span>Receipts</span>
                </Link>
              )}

              {isAuthenticated && (isSuperAdmin || permissions.canViewInventory) && (
                <div className="relative group">
                  <button
                    type="button"
                    className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                  >
                    <Package className="h-4 w-4" />
                    <span>Inventory</span>
                    <ChevronDown className="h-4 w-4" />
                  </button>
                  <div className="absolute left-0 top-full pt-1 w-48 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all z-50">
                    <div className="bg-white rounded-lg shadow-lg border border-gray-200">
                      <Link
                        href="/stock"
                        className="flex items-center gap-2 px-4 py-2 hover:bg-gray-50 rounded-t-lg"
                      >
                        <Package className="h-4 w-4" />
                        <span>Stock (Cartons)</span>
                      </Link>
                      <Link
                        href="/products"
                        className="flex items-center gap-2 px-4 py-2 hover:bg-gray-50 rounded-b-lg"
                      >
                        <Package className="h-4 w-4" />
                        <span>Products (Kilos)</span>
                      </Link>
                    </div>
                  </div>
                </div>
              )}

              {isAuthenticated && (isSuperAdmin || permissions.canViewCustomers) && (
                <Link
                  href="/customers"
                  className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                >
                  <UserPlus className="h-4 w-4" />
                  <span>Customers</span>
                </Link>
              )}

              {isAuthenticated && (isSuperAdmin || permissions.canViewFinance) && (
                <div className="relative group">
                  <button
                    type="button"
                    className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                  >
                    <BarChart3 className="h-4 w-4" />
                    <span>Finance</span>
                    <ChevronDown className="h-4 w-4" />
                  </button>
                  <div className="absolute left-0 top-full pt-1 w-48 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all z-50">
                    <div className="bg-white rounded-lg shadow-lg border border-gray-200">
                      <Link
                        href="/credits"
                        className="flex items-center gap-2 px-4 py-2 hover:bg-gray-50 rounded-t-lg"
                      >
                        <CreditCard className="h-4 w-4" />
                        <span>Credits</span>
                      </Link>
                      <Link
                        href="/expenses"
                        className="flex items-center gap-2 px-4 py-2 hover:bg-gray-50 rounded-b-lg"
                      >
                        <TrendingDown className="h-4 w-4" />
                        <span>Expenses</span>
                      </Link>
                    </div>
                  </div>
                </div>
              )}

              {isSuperAdmin && (
                <>
                  <div className="relative group">
                    <button
                      type="button"
                      className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                    >
                      <Users className="h-4 w-4" />
                      <span>Users</span>
                      <ChevronDown className="h-4 w-4" />
                    </button>
                    <div className="absolute left-0 top-full pt-1 w-48 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all z-50">
                      <div className="bg-white rounded-lg shadow-lg border border-gray-200">
                        <Link
                          href="/users"
                          className="flex items-center gap-2 px-4 py-2 hover:bg-gray-50 rounded-t-lg"
                        >
                          <Users className="h-4 w-4" />
                          <span>Manage Users</span>
                        </Link>
                        <Link
                          href="/users/permissions"
                          className="flex items-center gap-2 px-4 py-2 hover:bg-gray-50 rounded-b-lg"
                        >
                          <Shield className="h-4 w-4" />
                          <span>Permissions</span>
                        </Link>
                      </div>
                    </div>
                  </div>

                  <Link
                    href="/analytics"
                    className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                  >
                    <BarChart3 className="h-4 w-4" />
                    <span>Analytics</span>
                  </Link>

                  <div className="relative group">
                    <button
                      type="button"
                      className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                    >
                      <Settings className="h-4 w-4" />
                      <span>Settings</span>
                      <ChevronDown className="h-4 w-4" />
                    </button>
                    <div className="absolute left-0 top-full pt-1 w-48 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all z-50">
                      <div className="bg-white rounded-lg shadow-lg border border-gray-200">
                        <Link
                          href="/settings/profile"
                          className="flex items-center gap-2 px-4 py-2 hover:bg-gray-50 rounded-t-lg"
                        >
                          <Settings className="h-4 w-4" />
                          <span>Profile</span>
                        </Link>
                        <Link
                          href="/settings/receipt"
                          className="flex items-center gap-2 px-4 py-2 hover:bg-gray-50"
                        >
                          <Receipt className="h-4 w-4" />
                          <span>Receipt</span>
                        </Link>
                        <Link
                          href="/settings/alerts"
                          className="flex items-center gap-2 px-4 py-2 hover:bg-gray-50"
                        >
                          <Bell className="h-4 w-4" />
                          <span>Alerts</span>
                        </Link>
                        <Link
                          href="/settings/servers"
                          className="flex items-center gap-2 px-4 py-2 hover:bg-gray-50 rounded-b-lg"
                        >
                          <Server className="h-4 w-4" />
                          <span>Servers</span>
                        </Link>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {isAuthenticated && !isSuperAdmin && permissions.canViewAnalytics && (
                <Link
                  href="/analytics"
                  className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                >
                  <BarChart3 className="h-4 w-4" />
                  <span>Analytics</span>
                </Link>
              )}

              {isAuthenticated && !isSuperAdmin && permissions.canManageUsers === true && (
                <Link
                  href="/users"
                  className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                >
                  <Users className="h-4 w-4" />
                  <span>Users</span>
                </Link>
              )}

              {isAuthenticated && (isSuperAdmin || permissions.canManagePrinters === true) && (
                <Link
                  href="/printers"
                  className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                >
                  <Printer className="h-4 w-4" />
                  <span>Printer</span>
                </Link>
              )}

              {isAuthenticated && !isSuperAdmin && permissions.canViewSettings === true && (
                <Link
                  href="/settings/profile"
                  className="flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-gray-100 transition-all text-gray-700 font-medium"
                >
                  <Settings className="h-4 w-4" />
                  <span>Settings</span>
                </Link>
              )}
            </div>

            {/* Single shared right-side action controls (single UpdateNavTab avoids duplicate IPC listeners) */}
            <div className="flex items-center gap-1">
              <UpdateNavTab />
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="hidden md:flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-red-100 transition-all text-red-600 font-medium cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
                <span>Logout</span>
              </button>
              <button
                type="button"
                onClick={() => setMobileMenuOpen((prev) => !prev)}
                className="md:hidden p-2 rounded-lg hover:bg-gray-100 transition-all"
                aria-label="Toggle navigation menu"
              >
                {mobileMenuOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
              </button>
            </div>
          </div>
        </div>
      </nav>
      {mobileDrawer}
    </>
  );
}
