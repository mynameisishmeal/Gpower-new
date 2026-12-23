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
  Wallet,
  Scale,
  Boxes,
  LineChart,
} from 'lucide-react';
import { useState, useEffect } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import UpdateNavTab from '@/components/UpdateNavTab';
import StoreClock from '@/components/StoreClock';
import { isSuperAdminRole } from '@/lib/auth/usePageGuard';

interface NavUserMeta {
  email?: string;
  firstname?: string;
  lastname?: string;
  role?: string;
  permissions?: Record<string, boolean>;
}

function formatRoleLabel(role: string): string {
  if (isSuperAdminRole(role)) return 'Super Admin';
  if (role === 'admin') return 'Admin';
  if (role) return 'Staff';
  return '';
}

function getInitials(user: NavUserMeta): string {
  const first = (user.firstname || '').trim();
  const last = (user.lastname || '').trim();
  if (first && last) return `${first[0]}${last[0]}`.toUpperCase();
  if (first) return first.slice(0, 2).toUpperCase();
  if (user.email) return user.email.slice(0, 2).toUpperCase();
  return 'GP';
}

export default function Navigation() {
  const router = useRouter();
  const pathname = usePathname() || '';
  const [role, setRole] = useState<string>('');
  const [userMeta, setUserMeta] = useState<NavUserMeta>({});
  const [permissions, setPermissions] = useState<Record<string, boolean>>({});
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    const syncUser = async () => {
      const userData = localStorage.getItem('user');
      if (userData) {
        try {
          const user = JSON.parse(userData) as NavUserMeta;
          if (active) {
            setRole((user.role || '').trim().toLowerCase());
            setUserMeta(user);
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
          setUserMeta({});
          setPermissions({});
          return;
        }

        if (!res.ok) return;
        const freshUser = (await res.json()) as NavUserMeta | null;

        if (active && freshUser && freshUser.role) {
          setRole(freshUser.role.trim().toLowerCase());
          setUserMeta(freshUser);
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
                  firstname: freshUser.firstname ?? parsed.firstname,
                  lastname: freshUser.lastname ?? parsed.lastname,
                  email: freshUser.email ?? parsed.email,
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

    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleEsc);
    };
  }, [mobileMenuOpen]);

  const isAuthenticated = Boolean(role);
  const isSuperAdmin = isSuperAdminRole(role);

  const isPathActive = (href: string) =>
    pathname === href || (href !== '/' && pathname.startsWith(`${href}/`));

  const isInventoryActive = isPathActive('/stock') || isPathActive('/products') || isPathActive('/inventory');
  const isFinanceActive = isPathActive('/credits') || isPathActive('/expenses');
  const isUsersActive = isPathActive('/users');
  const isSettingsActive = isPathActive('/settings');

  const navLinkCls = (active: boolean) =>
    `inline-flex items-center gap-1.5 px-2 xl:px-2.5 py-1.5 rounded-xl text-[13px] font-medium transition-all duration-150 whitespace-nowrap ${
      active
        ? 'bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-200/80 shadow-[0_1px_2px_rgba(79,70,229,0.08)]'
        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'
    }`;

  const dropdownItemCls = (active: boolean) =>
    `flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] font-medium transition-colors ${
      active
        ? 'bg-indigo-50 text-indigo-700 font-semibold'
        : 'text-slate-700 hover:bg-slate-50 hover:text-slate-950'
    }`;

  const mobileLinkCls = (active: boolean) =>
    `flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all ${
      active
        ? 'bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-200/80 font-semibold'
        : 'text-slate-700 hover:bg-slate-100/80'
    }`;

  const homeHref =
    isSuperAdmin || permissions.canViewDashboard === true
      ? '/dashboard'
      : permissions.canSell === true
      ? '/sell/mixed'
      : '/settings/profile';

  // Render mobile drawer via portal outside <nav backdrop-blur-xl> so fixed positioning covers the viewport
  const mobileDrawer =
    mobileMenuOpen && typeof document !== 'undefined'
      ? createPortal(
          <div className="lg:hidden fixed inset-0 z-50 flex justify-end print:hidden">
            <div
              className="absolute inset-0 bg-slate-950/45 backdrop-blur-xs animate-[gp-fade-in_0.16s_ease_both]"
              onClick={() => setMobileMenuOpen(false)}
            />
            <div className="relative w-full max-w-xs bg-white h-full shadow-2xl border-l border-slate-200/80 flex flex-col animate-[gp-slide-right_0.2s_cubic-bezier(0.16,1,0.3,1)_both]">
              <div className="px-4 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white text-xs font-bold flex items-center justify-center shadow-sm shrink-0">
                    {getInitials(userMeta)}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900 truncate">
                      {userMeta.firstname || userMeta.email || 'Gpower CRM'}
                    </p>
                    {role && (
                      <p className="text-[11px] font-semibold text-indigo-600">
                        {formatRoleLabel(role)}
                      </p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Close navigation menu"
                  className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 transition cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
                <div className="space-y-1">
                  <p className="px-3 text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-1.5">
                    Operations
                  </p>
                  {isAuthenticated && (isSuperAdmin || permissions.canViewDashboard === true) && (
                    <Link
                      href="/dashboard"
                      onClick={() => setMobileMenuOpen(false)}
                      className={mobileLinkCls(isPathActive('/dashboard'))}
                    >
                      <Home className="h-4 w-4" />
                      <span>Dashboard</span>
                    </Link>
                  )}

                  {isAuthenticated && (isSuperAdmin || permissions.canSell === true) && (
                    <Link
                      href="/sell/mixed"
                      onClick={() => setMobileMenuOpen(false)}
                      className={mobileLinkCls(isPathActive('/sell/mixed'))}
                    >
                      <ShoppingCart className="h-4 w-4" />
                      <span>POS Checkout</span>
                    </Link>
                  )}

                  {isAuthenticated && (isSuperAdmin || permissions.canViewSales === true) && (
                    <Link
                      href="/sales/history"
                      onClick={() => setMobileMenuOpen(false)}
                      className={mobileLinkCls(isPathActive('/sales/history'))}
                    >
                      <BarChart3 className="h-4 w-4" />
                      <span>Sales History</span>
                    </Link>
                  )}

                  {isAuthenticated && (isSuperAdmin || permissions.canManageReceipts === true) && (
                    <Link
                      href="/receipt/manage"
                      onClick={() => setMobileMenuOpen(false)}
                      className={mobileLinkCls(isPathActive('/receipt/manage'))}
                    >
                      <Receipt className="h-4 w-4" />
                      <span>Receipts</span>
                    </Link>
                  )}

                  {isAuthenticated && (isSuperAdmin || permissions.canViewCustomers) && (
                    <Link
                      href="/customers"
                      onClick={() => setMobileMenuOpen(false)}
                      className={mobileLinkCls(isPathActive('/customers'))}
                    >
                      <UserPlus className="h-4 w-4" />
                      <span>Customers</span>
                    </Link>
                  )}
                </div>

                {isAuthenticated &&
                  (isSuperAdmin || permissions.canViewInventory || permissions.canViewFinance) && (
                    <div className="space-y-1">
                      <p className="px-3 text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-1.5">
                        Inventory &amp; Finance
                      </p>
                      {(isSuperAdmin || permissions.canViewInventory) && (
                        <>
                          <Link
                            href="/stock"
                            onClick={() => setMobileMenuOpen(false)}
                            className={mobileLinkCls(isPathActive('/stock'))}
                          >
                            <Boxes className="h-4 w-4" />
                            <span>Stock (Cartons)</span>
                          </Link>
                          <Link
                            href="/products"
                            onClick={() => setMobileMenuOpen(false)}
                            className={mobileLinkCls(isPathActive('/products'))}
                          >
                            <Scale className="h-4 w-4" />
                            <span>Products (Kilos)</span>
                          </Link>
                        </>
                      )}
                      {(isSuperAdmin || permissions.canViewFinance) && (
                        <>
                          <Link
                            href="/credits"
                            onClick={() => setMobileMenuOpen(false)}
                            className={mobileLinkCls(isPathActive('/credits'))}
                          >
                            <CreditCard className="h-4 w-4" />
                            <span>Credits</span>
                          </Link>
                          <Link
                            href="/expenses"
                            onClick={() => setMobileMenuOpen(false)}
                            className={mobileLinkCls(isPathActive('/expenses'))}
                          >
                            <TrendingDown className="h-4 w-4" />
                            <span>Expenses</span>
                          </Link>
                        </>
                      )}
                    </div>
                  )}

                {isAuthenticated && (
                  <div className="space-y-1">
                    <p className="px-3 text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-1.5">
                      Management &amp; System
                    </p>
                    {(isSuperAdmin || permissions.canViewAnalytics) && (
                      <Link
                        href="/analytics"
                        onClick={() => setMobileMenuOpen(false)}
                        className={mobileLinkCls(isPathActive('/analytics'))}
                      >
                        <LineChart className="h-4 w-4" />
                        <span>Analytics</span>
                      </Link>
                    )}

                    {(isSuperAdmin || permissions.canManageUsers === true) && (
                      <Link
                        href="/users"
                        onClick={() => setMobileMenuOpen(false)}
                        className={mobileLinkCls(pathname === '/users')}
                      >
                        <Users className="h-4 w-4" />
                        <span>Manage Users</span>
                      </Link>
                    )}

                    {isSuperAdmin && (
                      <Link
                        href="/users/permissions"
                        onClick={() => setMobileMenuOpen(false)}
                        className={mobileLinkCls(isPathActive('/users/permissions'))}
                      >
                        <Shield className="h-4 w-4" />
                        <span>Permissions</span>
                      </Link>
                    )}

                    {(isSuperAdmin || permissions.canManagePrinters === true) && (
                      <Link
                        href="/printers"
                        onClick={() => setMobileMenuOpen(false)}
                        className={mobileLinkCls(isPathActive('/printers'))}
                      >
                        <Printer className="h-4 w-4" />
                        <span>Printer</span>
                      </Link>
                    )}

                    {(isSuperAdmin || permissions.canViewSettings === true) && (
                      <Link
                        href="/settings/profile"
                        onClick={() => setMobileMenuOpen(false)}
                        className={mobileLinkCls(isPathActive('/settings/profile'))}
                      >
                        <Settings className="h-4 w-4" />
                        <span>Profile Settings</span>
                      </Link>
                    )}

                    {isSuperAdmin && (
                      <>
                        <Link
                          href="/settings/receipt"
                          onClick={() => setMobileMenuOpen(false)}
                          className={mobileLinkCls(isPathActive('/settings/receipt'))}
                        >
                          <Receipt className="h-4 w-4" />
                          <span>Receipt Settings</span>
                        </Link>
                        <Link
                          href="/settings/alerts"
                          onClick={() => setMobileMenuOpen(false)}
                          className={mobileLinkCls(isPathActive('/settings/alerts'))}
                        >
                          <Bell className="h-4 w-4" />
                          <span>Alerts &amp; Timezone</span>
                        </Link>
                        <Link
                          href="/settings/servers"
                          onClick={() => setMobileMenuOpen(false)}
                          className={mobileLinkCls(isPathActive('/settings/servers'))}
                        >
                          <Server className="h-4 w-4" />
                          <span>Servers &amp; Remote Link</span>
                        </Link>
                      </>
                    )}
                  </div>
                )}
              </div>

              <div className="p-3 border-t border-slate-100 bg-slate-50/70">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    void handleLogout();
                  }}
                  className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 font-semibold text-sm w-full transition cursor-pointer"
                >
                  <LogOut className="h-4 w-4" />
                  <span>Sign Out</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <header className="sticky top-0 z-40 px-3 sm:px-5 pt-2.5 pb-1 bg-gradient-to-b from-slate-50/95 via-slate-50/70 to-transparent print:hidden">
        <nav
          aria-label="Primary"
          className="max-w-[1440px] mx-auto rounded-2xl bg-white/85 backdrop-blur-xl border border-slate-200/80 shadow-[var(--shadow-glass)] ring-1 ring-white/70"
        >
          <div className="px-3 sm:px-4 h-14 flex items-center justify-between gap-3">
            {/* Brand */}
            <Link
              href={homeHref}
              className="flex items-center gap-2.5 shrink-0 group rounded-xl pr-1"
            >
              <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-blue-50 to-indigo-100/80 border border-indigo-200/60 p-1 flex items-center justify-center shadow-xs group-hover:scale-[1.03] transition-transform">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/logo.png"
                  alt="Gpower CRM Logo"
                  className="h-full w-full object-contain rounded-md"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[16px] font-extrabold text-slate-900 tracking-tight font-[family-name:var(--font-display)]">
                  Gpower
                </span>
                <span className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-md bg-indigo-50 text-indigo-700 text-[10px] font-bold uppercase tracking-wider ring-1 ring-inset ring-indigo-200/70">
                  CRM
                </span>
              </div>
            </Link>

            {/* Desktop Navigation */}
            <div className="hidden lg:flex items-center gap-0.5 flex-1 justify-center min-w-0">
              {isAuthenticated && (isSuperAdmin || permissions.canViewDashboard === true) && (
                <Link href="/dashboard" className={navLinkCls(isPathActive('/dashboard'))}>
                  <Home className="h-3.5 w-3.5" />
                  <span>Dashboard</span>
                </Link>
              )}

              {isAuthenticated && (isSuperAdmin || permissions.canSell === true) && (
                <Link
                  href="/sell/mixed"
                  className={
                    isPathActive('/sell/mixed')
                      ? 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[13px] font-semibold text-white bg-gradient-to-r from-blue-600 to-indigo-600 shadow-sm shadow-indigo-500/25 whitespace-nowrap'
                      : 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[13px] font-semibold text-indigo-700 bg-indigo-50/70 hover:bg-indigo-100/80 transition-all whitespace-nowrap'
                  }
                >
                  <ShoppingCart className="h-3.5 w-3.5" />
                  <span>Sell</span>
                </Link>
              )}

              {isAuthenticated && (isSuperAdmin || permissions.canViewSales === true) && (
                <Link href="/sales/history" className={navLinkCls(isPathActive('/sales/history'))}>
                  <BarChart3 className="h-3.5 w-3.5" />
                  <span>Sales</span>
                </Link>
              )}

              {isAuthenticated && (isSuperAdmin || permissions.canManageReceipts === true) && (
                <Link href="/receipt/manage" className={navLinkCls(isPathActive('/receipt/manage'))}>
                  <Receipt className="h-3.5 w-3.5" />
                  <span>Receipts</span>
                </Link>
              )}

              {isAuthenticated && (isSuperAdmin || permissions.canViewInventory) && (
                <div className="relative group">
                  <button type="button" className={`${navLinkCls(isInventoryActive)} cursor-pointer`}>
                    <Package className="h-3.5 w-3.5" />
                    <span>Inventory</span>
                    <ChevronDown className="h-3.5 w-3.5 opacity-60 transition-transform duration-150 group-hover:rotate-180" />
                  </button>
                  <div className="absolute left-0 top-full pt-2 w-52 opacity-0 invisible translate-y-1 group-hover:opacity-100 group-hover:visible group-hover:translate-y-0 transition-all duration-150 z-50">
                    <div className="bg-white/95 backdrop-blur-xl rounded-2xl shadow-[var(--shadow-dropdown)] border border-slate-200/80 p-1.5 space-y-0.5">
                      <Link href="/stock" className={dropdownItemCls(isPathActive('/stock'))}>
                        <Boxes className="h-4 w-4 text-indigo-500" />
                        <span>Stock (Cartons)</span>
                      </Link>
                      <Link href="/products" className={dropdownItemCls(isPathActive('/products'))}>
                        <Scale className="h-4 w-4 text-blue-500" />
                        <span>Products (Kilos)</span>
                      </Link>
                    </div>
                  </div>
                </div>
              )}

              {isAuthenticated && (isSuperAdmin || permissions.canViewCustomers) && (
                <Link href="/customers" className={navLinkCls(isPathActive('/customers'))}>
                  <UserPlus className="h-3.5 w-3.5" />
                  <span>Customers</span>
                </Link>
              )}

              {isAuthenticated && (isSuperAdmin || permissions.canViewFinance) && (
                <div className="relative group">
                  <button type="button" className={`${navLinkCls(isFinanceActive)} cursor-pointer`}>
                    <Wallet className="h-3.5 w-3.5" />
                    <span>Finance</span>
                    <ChevronDown className="h-3.5 w-3.5 opacity-60 transition-transform duration-150 group-hover:rotate-180" />
                  </button>
                  <div className="absolute left-0 top-full pt-2 w-48 opacity-0 invisible translate-y-1 group-hover:opacity-100 group-hover:visible group-hover:translate-y-0 transition-all duration-150 z-50">
                    <div className="bg-white/95 backdrop-blur-xl rounded-2xl shadow-[var(--shadow-dropdown)] border border-slate-200/80 p-1.5 space-y-0.5">
                      <Link href="/credits" className={dropdownItemCls(isPathActive('/credits'))}>
                        <CreditCard className="h-4 w-4 text-indigo-500" />
                        <span>Credits</span>
                      </Link>
                      <Link href="/expenses" className={dropdownItemCls(isPathActive('/expenses'))}>
                        <TrendingDown className="h-4 w-4 text-rose-500" />
                        <span>Expenses</span>
                      </Link>
                    </div>
                  </div>
                </div>
              )}

              {isSuperAdmin && (
                <>
                  <div className="relative group">
                    <button type="button" className={`${navLinkCls(isUsersActive)} cursor-pointer`}>
                      <Users className="h-3.5 w-3.5" />
                      <span>Users</span>
                      <ChevronDown className="h-3.5 w-3.5 opacity-60 transition-transform duration-150 group-hover:rotate-180" />
                    </button>
                    <div className="absolute left-0 top-full pt-2 w-52 opacity-0 invisible translate-y-1 group-hover:opacity-100 group-hover:visible group-hover:translate-y-0 transition-all duration-150 z-50">
                      <div className="bg-white/95 backdrop-blur-xl rounded-2xl shadow-[var(--shadow-dropdown)] border border-slate-200/80 p-1.5 space-y-0.5">
                        <Link href="/users" className={dropdownItemCls(pathname === '/users')}>
                          <Users className="h-4 w-4 text-indigo-500" />
                          <span>Manage Users</span>
                        </Link>
                        <Link
                          href="/users/permissions"
                          className={dropdownItemCls(isPathActive('/users/permissions'))}
                        >
                          <Shield className="h-4 w-4 text-violet-500" />
                          <span>Permissions</span>
                        </Link>
                      </div>
                    </div>
                  </div>

                  <Link href="/analytics" className={navLinkCls(isPathActive('/analytics'))}>
                    <LineChart className="h-3.5 w-3.5" />
                    <span>Analytics</span>
                  </Link>

                  <div className="relative group">
                    <button type="button" className={`${navLinkCls(isSettingsActive)} cursor-pointer`}>
                      <Settings className="h-3.5 w-3.5" />
                      <span>Settings</span>
                      <ChevronDown className="h-3.5 w-3.5 opacity-60 transition-transform duration-150 group-hover:rotate-180" />
                    </button>
                    <div className="absolute right-0 top-full pt-2 w-52 opacity-0 invisible translate-y-1 group-hover:opacity-100 group-hover:visible group-hover:translate-y-0 transition-all duration-150 z-50">
                      <div className="bg-white/95 backdrop-blur-xl rounded-2xl shadow-[var(--shadow-dropdown)] border border-slate-200/80 p-1.5 space-y-0.5">
                        <Link
                          href="/settings/profile"
                          className={dropdownItemCls(isPathActive('/settings/profile'))}
                        >
                          <Settings className="h-4 w-4 text-slate-500" />
                          <span>Profile</span>
                        </Link>
                        <Link
                          href="/settings/receipt"
                          className={dropdownItemCls(isPathActive('/settings/receipt'))}
                        >
                          <Receipt className="h-4 w-4 text-indigo-500" />
                          <span>Receipt</span>
                        </Link>
                        <Link
                          href="/settings/alerts"
                          className={dropdownItemCls(isPathActive('/settings/alerts'))}
                        >
                          <Bell className="h-4 w-4 text-amber-500" />
                          <span>Alerts &amp; Timezone</span>
                        </Link>
                        <Link
                          href="/settings/servers"
                          className={dropdownItemCls(isPathActive('/settings/servers'))}
                        >
                          <Server className="h-4 w-4 text-emerald-500" />
                          <span>Servers</span>
                        </Link>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {isAuthenticated && !isSuperAdmin && permissions.canViewAnalytics && (
                <Link href="/analytics" className={navLinkCls(isPathActive('/analytics'))}>
                  <LineChart className="h-3.5 w-3.5" />
                  <span>Analytics</span>
                </Link>
              )}

              {isAuthenticated && !isSuperAdmin && permissions.canManageUsers === true && (
                <Link href="/users" className={navLinkCls(isUsersActive)}>
                  <Users className="h-3.5 w-3.5" />
                  <span>Users</span>
                </Link>
              )}

              {isAuthenticated && (isSuperAdmin || permissions.canManagePrinters === true) && (
                <Link href="/printers" className={navLinkCls(isPathActive('/printers'))}>
                  <Printer className="h-3.5 w-3.5" />
                  <span>Printer</span>
                </Link>
              )}

              {isAuthenticated && !isSuperAdmin && permissions.canViewSettings === true && (
                <Link href="/settings/profile" className={navLinkCls(isSettingsActive)}>
                  <Settings className="h-3.5 w-3.5" />
                  <span>Settings</span>
                </Link>
              )}
            </div>

            {/* Right-side actions (single UpdateNavTab avoids duplicate IPC listeners) */}
            <div className="flex items-center gap-1.5 shrink-0">
              <StoreClock canChangeTimezone={isSuperAdmin} />
              <UpdateNavTab />

              {isAuthenticated && (
                <Link
                  href="/settings/profile"
                  title={userMeta.email || 'Profile'}
                  className="hidden xl:flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-xl bg-slate-100/80 hover:bg-slate-200/70 border border-slate-200/70 transition"
                >
                  <span className="h-6 w-6 rounded-lg bg-gradient-to-br from-blue-600 to-indigo-600 text-white text-[10px] font-bold flex items-center justify-center">
                    {getInitials(userMeta)}
                  </span>
                  <span className="text-xs font-semibold text-slate-700 max-w-[96px] truncate">
                    {userMeta.firstname || formatRoleLabel(role)}
                  </span>
                </Link>
              )}

              <button
                type="button"
                onClick={() => void handleLogout()}
                title="Sign out"
                className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[13px] font-semibold text-rose-600 hover:bg-rose-50 hover:text-rose-700 transition cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">Logout</span>
              </button>

              <button
                type="button"
                onClick={() => setMobileMenuOpen((prev) => !prev)}
                className="lg:hidden p-2 rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition cursor-pointer"
                aria-label="Toggle navigation menu"
              >
                {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
              </button>
            </div>
          </div>
        </nav>
      </header>
      {mobileDrawer}
    </>
  );
}
