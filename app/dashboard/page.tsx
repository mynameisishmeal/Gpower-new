'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import Navigation from '@/components/Navigation';
import { isSuperAdminRole, usePageGuard } from '@/lib/auth/usePageGuard';
import { ShoppingCart, Package, TrendingUp, Users, AlertTriangle, Plus, LogOut } from 'lucide-react';

interface DashboardStats {
  todayRevenue: number;
  productsSold: number;
  transactionsToday?: number;
  activeUsers: number;
  lowStock: number;
  lowStockThreshold?: number;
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
  const [stats, setStats] = useState<DashboardStats>({
    todayRevenue: 0,
    productsSold: 0,
    transactionsToday: 0,
    activeUsers: 0,
    lowStock: 0,
    lowStockThreshold: 10,
  });

  useEffect(() => {
    if (!isAuthorized) return;
    let active = true;

    const fetchStats = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch('/api/dashboard/stats');
        const data = await res.json().catch(() => ({}));
        if (!active) return;

        if (!res.ok || !data.success) {
          setError(data.message || data.error || 'Failed to load dashboard metrics.');
          return;
        }
        setStats(data.data);
      } catch {
        if (active) setError('Unable to reach server to load dashboard metrics.');
      } finally {
        if (active) setLoading(false);
      }
    };

    void fetchStats();

    return () => {
      active = false;
    };
  }, [isAuthorized]);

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
  const canSell = isSuperAdmin || permissions.canSell !== false;
  const canViewSales = isSuperAdmin || permissions.canViewSales !== false;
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
