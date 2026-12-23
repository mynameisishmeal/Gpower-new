'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import Navigation from '@/components/Navigation';
import { isSuperAdminRole, usePageGuard } from '@/lib/auth/usePageGuard';
import {
  ShoppingCart,
  Package,
  TrendingUp,
  Users,
  AlertTriangle,
  Plus,
  LogOut,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';

interface LowStockItem {
  id: string;
  name: string;
  quantity: number;
  category?: string;
}

interface DashboardStats {
  scopeLabel?: string;
  todayRevenue: number;
  productsSold: number;
  transactionsToday?: number;
  activeUsers: number;
  lowStock: number;
  lowStockThreshold?: number;
  lowStockItems?: LowStockItem[];
}

interface DeviceOption {
  deviceId: string;
  name: string;
  isCurrent: boolean;
}

export default function DashboardPage() {
  const router = useRouter();
  const {
    isAuthorized,
    loading: authLoading,
    currentUser: user,
    role,
    permissions,
  } = usePageGuard({ requiredPermission: 'canViewDashboard', redirectTo: '/login' });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deviceOptions, setDeviceOptions] = useState<DeviceOption[]>([]);
  const [deviceAccess, setDeviceAccess] = useState({
    canViewAllDevices: false,
    canViewOthers: true,
  });
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [sellerScope, setSellerScope] = useState<'' | 'mine'>('');
  const [lowStockExpanded, setLowStockExpanded] = useState(false);
  const [stats, setStats] = useState<DashboardStats>({
    scopeLabel: '',
    todayRevenue: 0,
    productsSold: 0,
    transactionsToday: 0,
    activeUsers: 0,
    lowStock: 0,
    lowStockThreshold: 10,
    lowStockItems: [],
  });

  useEffect(() => {
    if (!isAuthorized) return;
    let active = true;

    const fetchDevices = async () => {
      try {
        const res = await fetch('/api/devices/list', { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json().catch(() => ({}));
        if (!active || !Array.isArray(data.devices)) return;
        setDeviceOptions(
          data.devices.map((d: { deviceId: string; name: string; isCurrent?: boolean }) => ({
            deviceId: d.deviceId,
            name: d.name,
            isCurrent: Boolean(d.isCurrent),
          }))
        );
        setDeviceAccess({
          canViewAllDevices: Boolean(data.canViewAllDevices),
          canViewOthers: data.canViewOthers !== false,
        });
      } catch {
        // optional dropdown; stats still load for the default scope
      }
    };

    void fetchDevices();
    return () => {
      active = false;
    };
  }, [isAuthorized]);

  useEffect(() => {
    if (!isAuthorized) return;
    let active = true;
    const controller = new AbortController();

    const fetchStats = async () => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (selectedDeviceId) params.set('deviceId', selectedDeviceId);
        if (sellerScope === 'mine') params.set('scope', 'mine');
        const qs = params.toString();
        const res = await fetch(`/api/dashboard/stats${qs ? `?${qs}` : ''}`, {
          signal: controller.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (!active) return;

        if (!res.ok || !data.success) {
          setError(data.message || data.error || 'Failed to load dashboard metrics.');
          return;
        }
        setStats(data.data);
      } catch (err) {
        if (!active || (err instanceof DOMException && err.name === 'AbortError')) return;
        setError('Unable to reach server to load dashboard metrics.');
      } finally {
        if (active) setLoading(false);
      }
    };

    void fetchStats();

    return () => {
      active = false;
      controller.abort();
    };
  }, [isAuthorized, selectedDeviceId, sellerScope]);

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

  if (authLoading || !isAuthorized || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-16 w-16 border-t-2 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  const isSuperAdmin = isSuperAdminRole(role);
  const canSell = isSuperAdmin || permissions.canSell === true;
  const canViewSales = isSuperAdmin || permissions.canViewSales === true;
  const canViewInventory = isSuperAdmin || permissions.canViewInventory === true;
  const canManageUsers = isSuperAdmin || permissions.canManageUsers === true;

  return (
    <>
      <Navigation />
      <div className="min-h-screen bg-gray-50">
        <div className="bg-gradient-to-r from-blue-50 to-indigo-50 border-b border-gray-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
            <div className="flex flex-col md:flex-row md:justify-between md:items-center gap-4">
              <div>
                <p className="text-sm text-blue-600 font-semibold mb-2 uppercase tracking-wide">
                  Overview
                </p>
                <h1 className="text-3xl md:text-4xl font-bold text-gray-900 mb-2">Dashboard</h1>
                <p className="text-gray-600">
                  Welcome back, <span className="font-semibold">{user.firstname || user.email}</span>
                  <span className="ml-3 px-3 py-1 bg-blue-600 text-white text-xs rounded-full uppercase font-bold">
                    {user.role}
                  </span>
                </p>
              </div>
              <div className="flex gap-3">
                {canSell && (
                  <Link
                    href="/sell/mixed"
                    className="bg-blue-600 text-white px-4 md:px-6 py-3 rounded-lg font-semibold hover:bg-blue-700 shadow-sm hover:shadow flex items-center gap-2 text-sm md:text-base transition-all"
                  >
                    <Plus className="h-5 w-5" />
                    New Sale
                  </Link>
                )}
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="bg-white text-gray-700 px-4 md:px-6 py-3 rounded-lg font-semibold hover:bg-gray-100 border border-gray-300 shadow-sm hover:shadow flex items-center gap-2 text-sm md:text-base transition-all"
                >
                  <LogOut className="h-5 w-5" />
                  Logout
                </button>
              </div>
            </div>
          </div>
        </div>

        <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          {canViewInventory && (stats.lowStockItems?.length ?? 0) > 0 && (
            <div className="mb-6 bg-orange-50 border border-orange-200 rounded-xl shadow-sm overflow-hidden">
              <button
                type="button"
                onClick={() => setLowStockExpanded((prev) => !prev)}
                aria-expanded={lowStockExpanded}
                className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-orange-100/60 transition cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <AlertTriangle className="h-5 w-5 text-red-600 shrink-0" />
                  <div>
                    <p className="text-sm font-bold text-red-700">
                      Low Stock Alerts
                    </p>
                    <p className="text-xs text-orange-800">
                      {stats.lowStockItems!.length} item{stats.lowStockItems!.length === 1 ? '' : 's'} below{' '}
                      {stats.lowStockThreshold ?? 10} cartons
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-full bg-red-600 text-white text-xs font-bold">
                    {stats.lowStockItems!.length}
                  </span>
                  {lowStockExpanded ? (
                    <ChevronUp className="h-5 w-5 text-orange-800" />
                  ) : (
                    <ChevronDown className="h-5 w-5 text-orange-800" />
                  )}
                </div>
              </button>
              {lowStockExpanded && (
                <div className="bg-white border-t border-orange-200 px-5 py-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-72 overflow-y-auto pr-1">
                    {stats.lowStockItems!.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 border border-slate-200/80"
                      >
                        <span className="text-sm font-medium text-gray-900 truncate" title={item.name}>
                          {item.name}
                        </span>
                        <span
                          className={`text-xs font-bold whitespace-nowrap ${
                            item.quantity <= 0 ? 'text-red-600' : 'text-orange-600'
                          }`}
                        >
                          {item.quantity} left
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 pt-2.5 border-t border-slate-100 flex justify-end">
                    <Link
                      href="/stock?filter=low"
                      className="text-xs font-bold text-orange-700 hover:text-orange-900"
                    >
                      Open Low Stock in Inventory →
                    </Link>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="bg-white rounded-xl p-4 shadow-sm border border-slate-200/80 mb-6 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                Sales Scope
              </label>
              <select
                value={selectedDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
                aria-label="Filter dashboard by device"
                className="px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white font-medium text-gray-800"
              >
                <option value="">
                  {deviceAccess.canViewAllDevices ? 'All devices' : 'This device'}
                </option>
                {!deviceAccess.canViewAllDevices && deviceOptions.length > 1 && (
                  <option value="all">All my permitted devices</option>
                )}
                {deviceAccess.canViewAllDevices && (
                  <option value="current">This device only</option>
                )}
                {deviceOptions.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.name}
                    {d.isCurrent ? ' (this device)' : ''}
                  </option>
                ))}
              </select>

              <div className="inline-flex rounded-lg border border-gray-300 overflow-hidden text-xs font-semibold">
                <button
                  type="button"
                  disabled={!deviceAccess.canViewOthers}
                  onClick={() => setSellerScope('')}
                  className={`px-3 py-2 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    deviceAccess.canViewOthers && sellerScope === ''
                      ? 'bg-blue-600 text-white'
                      : 'bg-white text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  All sellers
                </button>
                <button
                  type="button"
                  onClick={() => setSellerScope('mine')}
                  className={`px-3 py-2 transition cursor-pointer border-l border-gray-300 ${
                    !deviceAccess.canViewOthers || sellerScope === 'mine'
                      ? 'bg-blue-600 text-white'
                      : 'bg-white text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  Only my sales
                </button>
              </div>
            </div>

            {stats.scopeLabel && (
              <span className="inline-flex items-center self-start md:self-auto rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 px-3 py-1 text-xs font-semibold">
                Showing: {stats.scopeLabel}
              </span>
            )}
          </div>

          {error && (
            <div className="mb-6 rounded-xl bg-red-50 border border-red-200 text-red-700 px-4 py-3 text-sm font-medium">
              {error}
            </div>
          )}

          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
              {[1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="bg-white rounded-xl p-6 shadow-sm border border-slate-200/80 animate-pulse"
                >
                  <div className="h-4 bg-gray-200 rounded w-1/2 mb-4"></div>
                  <div className="h-10 bg-gray-200 rounded w-3/4 mb-4"></div>
                  <div className="h-3 bg-gray-200 rounded w-full"></div>
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
              <div className="bg-white rounded-xl p-6 shadow-sm hover:shadow-md transition-shadow border border-slate-200/80">
                <div className="flex justify-between items-start mb-4">
                  <p className="text-sm text-blue-600 font-semibold uppercase tracking-wide">
                    Today&apos;s Sales
                  </p>
                  <span className="bg-blue-100 text-blue-700 text-xs px-3 py-1 rounded-full font-bold">
                    Live
                  </span>
                </div>
                <h2 className="text-4xl font-bold text-gray-900 mb-4">
                  ₦{(stats.todayRevenue ?? 0).toLocaleString()}
                </h2>
                <div className="flex justify-between items-center">
                  <span className="text-sm text-gray-600">Total Revenue Today</span>
                  <span className="text-blue-600 text-sm font-semibold">
                    {stats.transactionsToday ?? 0} orders
                  </span>
                </div>
              </div>

              <div className="bg-white rounded-xl p-6 shadow-sm hover:shadow-md transition-shadow border border-slate-200/80">
                <div className="flex justify-between items-start mb-4">
                  <p className="text-sm text-blue-600 font-semibold uppercase tracking-wide">
                    Units Sold Today
                  </p>
                </div>
                <h2 className="text-4xl font-bold text-gray-900 mb-4">
                  {(stats.productsSold ?? 0).toLocaleString()}
                </h2>
                <div className="flex justify-between items-center">
                  <span className="text-sm text-gray-600">Cartons &amp; KG Sold</span>
                </div>
              </div>

              <div className="bg-white rounded-xl p-6 shadow-sm hover:shadow-md transition-shadow border border-slate-200/80">
                <div className="flex justify-between items-start mb-4">
                  <p className="text-sm text-blue-600 font-semibold uppercase tracking-wide">
                    Registered Users
                  </p>
                </div>
                <h2 className="text-4xl font-bold text-gray-900 mb-4">{stats.activeUsers ?? 0}</h2>
                <div className="flex justify-between items-center">
                  <span className="text-sm text-gray-600">Staff Accounts</span>
                </div>
              </div>

              {canViewInventory ? (
                <Link
                  href="/stock?filter=low"
                  className="bg-white rounded-xl p-6 shadow-sm hover:shadow-md transition-shadow border border-slate-200/80 cursor-pointer"
                >
                  <div className="flex justify-between items-start mb-4">
                    <p className="text-sm text-orange-600 font-semibold uppercase tracking-wide">
                      Low Stock
                    </p>
                    <AlertTriangle className="h-5 w-5 text-orange-600" />
                  </div>
                  <h2 className="text-4xl font-bold text-orange-600 mb-4">{stats.lowStock ?? 0}</h2>
                  <div className="flex justify-between items-center">
                    <span className="text-sm text-gray-600">
                      Below {stats.lowStockThreshold ?? 10} cartons
                    </span>
                    <span className="text-orange-600 text-sm font-semibold">View →</span>
                  </div>
                </Link>
              ) : (
                <div className="bg-white rounded-xl p-6 shadow-sm border border-slate-200/80">
                  <div className="flex justify-between items-start mb-4">
                    <p className="text-sm text-orange-600 font-semibold uppercase tracking-wide">
                      Low Stock
                    </p>
                    <AlertTriangle className="h-5 w-5 text-orange-600" />
                  </div>
                  <h2 className="text-4xl font-bold text-orange-600 mb-4">{stats.lowStock ?? 0}</h2>
                  <div className="flex justify-between items-center">
                    <span className="text-sm text-gray-600">
                      Below {stats.lowStockThreshold ?? 10} cartons
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="bg-white rounded-xl shadow-sm border border-slate-200/80">
            <div className="border-b border-gray-200 px-6 py-4">
              <h3 className="text-xl font-bold text-gray-900">Quick Actions</h3>
            </div>
            <div className="p-6">
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                {canSell && (
                  <Link
                    href="/sell/mixed"
                    className="bg-blue-600 text-white rounded-xl p-6 md:p-8 flex flex-col items-center justify-center gap-4 hover:bg-blue-700 shadow-sm hover:shadow-md group transition-all"
                  >
                    <ShoppingCart className="h-8 md:h-10 w-8 md:w-10 group-hover:scale-110 transition-transform" />
                    <span className="font-bold text-base md:text-lg">New Sale</span>
                  </Link>
                )}

                {canViewInventory && (
                  <Link
                    href="/products"
                    className="border-2 border-blue-600 text-blue-600 rounded-xl p-6 md:p-8 flex flex-col items-center justify-center gap-4 hover:bg-blue-50 shadow-sm hover:shadow-md group transition-all"
                  >
                    <Package className="h-8 md:h-10 w-8 md:w-10 group-hover:scale-110 transition-transform" />
                    <span className="font-bold text-base md:text-lg">Products</span>
                  </Link>
                )}

                {canViewSales && (
                  <Link
                    href="/sales/history"
                    className="border-2 border-blue-600 text-blue-600 rounded-xl p-6 md:p-8 flex flex-col items-center justify-center gap-4 hover:bg-blue-50 shadow-sm hover:shadow-md group transition-all"
                  >
                    <TrendingUp className="h-8 md:h-10 w-8 md:w-10 group-hover:scale-110 transition-transform" />
                    <span className="font-bold text-base md:text-lg">Sales History</span>
                  </Link>
                )}

                {canManageUsers && (
                  <Link
                    href="/users"
                    className="border-2 border-blue-600 text-blue-600 rounded-xl p-6 md:p-8 flex flex-col items-center justify-center gap-4 hover:bg-blue-50 shadow-sm hover:shadow-md group transition-all"
                  >
                    <Users className="h-8 md:h-10 w-8 md:w-10 group-hover:scale-110 transition-transform" />
                    <span className="font-bold text-base md:text-lg">Users</span>
                  </Link>
                )}
              </div>
            </div>
          </div>
        </main>
      </div>
    </>
  );
}
