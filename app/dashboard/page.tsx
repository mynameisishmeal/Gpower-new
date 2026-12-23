'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import Navigation from '@/components/Navigation';
import {
  PageShell,
  PageHeader,
  Card,
  CardHeader,
  CardBody,
  StatCard,
  Badge,
  LoadingScreen,
} from '@/components/ui';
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
  Banknote,
  Boxes,
  SlidersHorizontal,
  ArrowUpRight,
  BarChart3,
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
    return <LoadingScreen label="Loading dashboard..." />;
  }

  const isSuperAdmin = isSuperAdminRole(role);
  const canSell = isSuperAdmin || permissions.canSell === true;
  const canViewSales = isSuperAdmin || permissions.canViewSales === true;
  const canViewInventory = isSuperAdmin || permissions.canViewInventory === true;
  const canManageUsers = isSuperAdmin || permissions.canManageUsers === true;
  const canViewAnalytics = isSuperAdmin || permissions.canViewAnalytics === true;

  const roleBadgeLabel = isSuperAdmin ? 'Super Admin' : role === 'admin' ? 'Admin' : 'Staff';

  return (
    <>
      <Navigation />
      <PageShell>
        <PageHeader
          eyebrow="Operations Overview"
          title="Dashboard"
          subtitle={
            <div className="flex flex-wrap items-center gap-2">
              <span>
                Welcome back,{' '}
                <span className="font-semibold text-slate-800">
                  {user.firstname || user.email}
                </span>
              </span>
              <Badge tone="brand">{roleBadgeLabel}</Badge>
            </div>
          }
          actions={
            <>
              {canSell && (
                <Link href="/sell/mixed" className="gp-btn-primary">
                  <Plus className="h-4 w-4" />
                  <span>New Sale</span>
                </Link>
              )}
              {canViewAnalytics && (
                <Link href="/analytics" className="gp-btn-secondary">
                  <BarChart3 className="h-4 w-4 text-indigo-600" />
                  <span>Analytics</span>
                </Link>
              )}
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="gp-btn-secondary text-slate-600 hover:text-rose-600"
              >
                <LogOut className="h-4 w-4" />
                <span>Logout</span>
              </button>
            </>
          }
        />

        {/* Collapsible Low Stock Alerts Banner */}
        {canViewInventory && (stats.lowStockItems?.length ?? 0) > 0 && (
          <div className="mb-6 rounded-2xl border border-amber-200/90 bg-gradient-to-r from-amber-50/90 via-orange-50/70 to-rose-50/60 shadow-[var(--shadow-card)] overflow-hidden">
            <button
              type="button"
              onClick={() => setLowStockExpanded((prev) => !prev)}
              aria-expanded={lowStockExpanded}
              className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-amber-100/40 transition cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-9 w-9 rounded-xl bg-rose-100/90 text-rose-600 ring-1 ring-rose-200/80 flex items-center justify-center shrink-0">
                  <AlertTriangle className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900">Low Stock Alerts</p>
                  <p className="text-xs text-amber-900/80 truncate">
                    {stats.lowStockItems!.length} item
                    {stats.lowStockItems!.length === 1 ? '' : 's'} below{' '}
                    {stats.lowStockThreshold ?? 10} cartons threshold
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                <Badge tone="danger">{stats.lowStockItems!.length} low</Badge>
                <span className="h-7 w-7 rounded-lg bg-white/80 border border-amber-200/70 flex items-center justify-center text-amber-800">
                  {lowStockExpanded ? (
                    <ChevronUp className="h-4 w-4" />
                  ) : (
                    <ChevronDown className="h-4 w-4" />
                  )}
                </span>
              </div>
            </button>

            {lowStockExpanded && (
              <div className="bg-white border-t border-amber-200/70 px-5 py-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-72 overflow-y-auto pr-1">
                  {stats.lowStockItems!.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-50/90 border border-slate-200/80"
                    >
                      <span
                        className="text-sm font-medium text-slate-800 truncate"
                        title={item.name}
                      >
                        {item.name}
                      </span>
                      <Badge tone={item.quantity <= 0 ? 'danger' : 'warning'}>
                        {item.quantity} left
                      </Badge>
                    </div>
                  ))}
                </div>
                <div className="mt-3.5 pt-3 border-t border-slate-100 flex justify-end">
                  <Link
                    href="/stock?filter=low"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-700"
                  >
                    <span>Manage Low Stock in Inventory</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Sales Scope Bar */}
        <Card className="p-3.5 sm:px-5 mb-6 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500">
              <SlidersHorizontal className="h-3.5 w-3.5 text-indigo-500" />
              <span>Scope</span>
            </div>

            <select
              value={selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              aria-label="Filter dashboard by device"
              className="gp-input w-auto min-w-[180px] py-1.5 text-xs font-semibold text-slate-700 cursor-pointer"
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

            <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-semibold border border-slate-200/70">
              <button
                type="button"
                disabled={!deviceAccess.canViewOthers}
                onClick={() => setSellerScope('')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  deviceAccess.canViewOthers && sellerScope === ''
                    ? 'bg-white text-indigo-700 shadow-xs ring-1 ring-slate-200/70'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All sellers
              </button>
              <button
                type="button"
                onClick={() => setSellerScope('mine')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                  !deviceAccess.canViewOthers || sellerScope === 'mine'
                    ? 'bg-white text-indigo-700 shadow-xs ring-1 ring-slate-200/70'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Only my sales
              </button>
            </div>
          </div>

          {stats.scopeLabel && (
            <Badge tone="brand" dot className="self-start md:self-auto">
              Showing: {stats.scopeLabel}
            </Badge>
          )}
        </Card>

        {error && (
          <div className="mb-6 rounded-2xl bg-rose-50 border border-rose-200/90 text-rose-700 px-4 py-3 text-sm font-medium">
            {error}
          </div>
        )}

        {/* KPI Metric Cards */}
        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 mb-7">
            {[1, 2, 3, 4].map((i) => (
              <Card key={i} className="p-6 animate-pulse">
                <div className="flex items-center gap-2.5 mb-5">
                  <div className="h-9 w-9 rounded-xl bg-slate-100" />
                  <div className="h-3.5 bg-slate-200/80 rounded w-24" />
                </div>
                <div className="h-9 bg-slate-200/80 rounded-lg w-3/4 mb-5" />
                <div className="h-3 bg-slate-100 rounded w-full" />
              </Card>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 mb-7">
            <StatCard
              label="Today's Sales"
              value={`₦${(stats.todayRevenue ?? 0).toLocaleString()}`}
              icon={<Banknote className="h-4 w-4" />}
              badge={
                <Badge tone="success" dot>
                  Live
                </Badge>
              }
              footerLeft="Total revenue today"
              footerRight={
                <span className="text-indigo-600 tabular-nums">
                  {stats.transactionsToday ?? 0} orders
                </span>
              }
              tone="brand"
            />

            <StatCard
              label="Units Sold"
              value={(stats.productsSold ?? 0).toLocaleString()}
              icon={<Boxes className="h-4 w-4" />}
              footerLeft="Cartons & KG sold today"
              tone="emerald"
            />

            <StatCard
              label="Active Staff"
              value={stats.activeUsers ?? 0}
              icon={<Users className="h-4 w-4" />}
              footerLeft="Registered accounts"
              tone="violet"
            />

            <StatCard
              label="Low Stock"
              value={stats.lowStock ?? 0}
              icon={<AlertTriangle className="h-4 w-4" />}
              footerLeft={`Below ${stats.lowStockThreshold ?? 10} cartons`}
              footerRight={
                canViewInventory ? (
                  <span className="text-amber-700 inline-flex items-center gap-0.5 group-hover:translate-x-0.5 transition-transform">
                    View
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </span>
                ) : undefined
              }
              tone={(stats.lowStock ?? 0) > 0 ? 'amber' : 'slate'}
              href={canViewInventory ? '/stock?filter=low' : undefined}
            />
          </div>
        )}

        {/* Quick Actions */}
        <Card>
          <CardHeader
            title="Quick Actions"
            subtitle="Jump straight into your daily store workflows"
          />
          <CardBody>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {canSell && (
                <Link
                  href="/sell/mixed"
                  className="group relative overflow-hidden rounded-2xl p-5 bg-gradient-to-br from-blue-600 to-indigo-600 text-white shadow-[0_8px_24px_-6px_rgba(79,70,229,0.45)] hover:shadow-[0_14px_30px_-6px_rgba(79,70,229,0.55)] hover:-translate-y-0.5 transition-all"
                >
                  <div className="flex items-start justify-between mb-6">
                    <div className="h-11 w-11 rounded-xl bg-white/15 backdrop-blur-sm ring-1 ring-white/25 flex items-center justify-center">
                      <ShoppingCart className="h-5 w-5" />
                    </div>
                    <ArrowUpRight className="h-4 w-4 opacity-70 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                  </div>
                  <p className="font-bold text-base">New Sale</p>
                  <p className="text-xs text-indigo-100/90 mt-0.5">
                    Open POS checkout &amp; print receipts
                  </p>
                </Link>
              )}

              {canViewInventory && (
                <Link
                  href="/products"
                  className="group rounded-2xl p-5 bg-slate-50/70 hover:bg-white border border-slate-200/80 hover:border-indigo-200 hover:shadow-[var(--shadow-card-hover)] hover:-translate-y-0.5 transition-all"
                >
                  <div className="flex items-start justify-between mb-6">
                    <div className="h-11 w-11 rounded-xl bg-blue-50 text-blue-600 ring-1 ring-blue-100 flex items-center justify-center group-hover:bg-blue-600 group-hover:text-white transition-colors">
                      <Package className="h-5 w-5" />
                    </div>
                    <ArrowUpRight className="h-4 w-4 text-slate-400 group-hover:text-indigo-600 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                  </div>
                  <p className="font-bold text-base text-slate-900">Products</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Update pricing, weights &amp; barcodes
                  </p>
                </Link>
              )}

              {canViewSales && (
                <Link
                  href="/sales/history"
                  className="group rounded-2xl p-5 bg-slate-50/70 hover:bg-white border border-slate-200/80 hover:border-indigo-200 hover:shadow-[var(--shadow-card-hover)] hover:-translate-y-0.5 transition-all"
                >
                  <div className="flex items-start justify-between mb-6">
                    <div className="h-11 w-11 rounded-xl bg-emerald-50 text-emerald-600 ring-1 ring-emerald-100 flex items-center justify-center group-hover:bg-emerald-600 group-hover:text-white transition-colors">
                      <TrendingUp className="h-5 w-5" />
                    </div>
                    <ArrowUpRight className="h-4 w-4 text-slate-400 group-hover:text-indigo-600 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                  </div>
                  <p className="font-bold text-base text-slate-900">Sales History</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Filter orders, export CSV &amp; reprint
                  </p>
                </Link>
              )}

              {canManageUsers && (
                <Link
                  href="/users"
                  className="group rounded-2xl p-5 bg-slate-50/70 hover:bg-white border border-slate-200/80 hover:border-indigo-200 hover:shadow-[var(--shadow-card-hover)] hover:-translate-y-0.5 transition-all"
                >
                  <div className="flex items-start justify-between mb-6">
                    <div className="h-11 w-11 rounded-xl bg-violet-50 text-violet-600 ring-1 ring-violet-100 flex items-center justify-center group-hover:bg-violet-600 group-hover:text-white transition-colors">
                      <Users className="h-5 w-5" />
                    </div>
                    <ArrowUpRight className="h-4 w-4 text-slate-400 group-hover:text-indigo-600 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                  </div>
                  <p className="font-bold text-base text-slate-900">Users</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Manage staff roles &amp; permissions
                  </p>
                </Link>
              )}
            </div>
          </CardBody>
        </Card>
      </PageShell>
    </>
  );
}
