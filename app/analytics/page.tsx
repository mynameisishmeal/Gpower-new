'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import Navigation from '@/components/Navigation';
import { SearchableSelect } from '@/components/SearchableSelect';
import { usePageGuard } from '@/lib/auth/usePageGuard';
import {
  DEFAULT_STORE_TIMEZONE,
  formatDateISO,
  formatDateISOInTimeZone,
  getTodayLocalInTimeZone,
} from '@/lib/dateUtils';
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import {
  TrendingUp,
  TrendingDown,
  DollarSign,
  Package,
  AlertTriangle,
  Users,
  Calendar,
  Filter,
  RotateCcw,
  Receipt,
  Tag,
  Wallet,
  Download,
  X,
  BarChart3,
  LineChart as LineChartIcon,
  Award,
  UserCheck,
} from 'lucide-react';

type DatePreset =
  | 'today'
  | 'yesterday'
  | '7d'
  | '30d'
  | '90d'
  | 'this_month'
  | 'last_month'
  | 'this_year'
  | 'all'
  | 'custom';

type GroupByOption = 'auto' | 'day' | 'week' | 'month';
type TopMetricOption = 'revenue' | 'quantity';
type TrendMetricOption = 'sales' | 'receipts';
type TrendChartType = 'line' | 'bar';

interface TrendPoint {
  date: string;
  sales: number;
  receipts: number;
  fullDate: string;
}

interface ProductStat {
  name: string;
  value: number;
  quantity: number;
}

interface PaymentStat {
  name: string;
  value: number;
  receiptCount: number;
}

interface SaleTypeStat {
  name: string;
  value: number;
  quantity: number;
}

interface SellerStat {
  name: string;
  value: number;
  receiptCount: number;
}

interface CustomerStat {
  id: string;
  name: string;
  value: number;
  receiptCount: number;
}

interface FilterOptions {
  sellers: string[];
  products: string[];
  customers: Array<{ id: string; name: string }>;
}

interface AnalyticsStats {
  scope?: {
    label: string;
    canViewAllDevices: boolean;
    canViewOthers: boolean;
  };
  expensesAreStoreWide?: boolean;
  totalSales: number;
  todaySales: number;
  totalDiscount: number;
  receiptCount: number;
  lineItemCount: number;
  avgOrderValue: number;
  totalExpenses: number;
  expenseCount: number;
  netRevenue: number;
  previousPeriod: {
    totalSales: number;
    receiptCount: number;
    salesChangePct: number | null;
    receiptsChangePct: number | null;
  } | null;
  totalProducts: number;
  lowStock: number;
  totalCustomers: number;
  effectiveGroupBy: 'day' | 'week' | 'month';
  appliedRange: {
    preset: DatePreset;
    startDate: string | null;
    endDate: string | null;
  };
  weekSales: TrendPoint[];
  topProducts: ProductStat[];
  paymentMethods: PaymentStat[];
  salesByType: SaleTypeStat[];
  salesBySeller: SellerStat[];
  topCustomers: CustomerStat[];
  filterOptions?: FilterOptions;
}

interface AnalyticsFilters {
  preset: DatePreset;
  startDate: string;
  endDate: string;
  seller: string;
  saletype: string;
  paymentmethod: string;
  product: string;
  customerId: string;
  deviceId: string;
  sellerScope: '' | 'mine';
  groupBy: GroupByOption;
  topCount: number;
  topMetric: TopMetricOption;
}

const COLORS = ['#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899', '#14B8A6'];

const PRESET_OPTIONS: Array<{ value: DatePreset; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '7d', label: 'Last 7 Days' },
  { value: '30d', label: 'Last 30 Days' },
  { value: '90d', label: 'Last 90 Days' },
  { value: 'this_month', label: 'This Month' },
  { value: 'last_month', label: 'Last Month' },
  { value: 'this_year', label: 'This Year' },
  { value: 'all', label: 'All Time' },
  { value: 'custom', label: 'Custom' },
];

function createDefaultFilters(timeZone: string = DEFAULT_STORE_TIMEZONE): AnalyticsFilters {
  const today = getTodayLocalInTimeZone(timeZone);
  const thirtyAgo = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29);
  return {
    preset: '30d',
    startDate: formatDateISO(thirtyAgo),
    endDate: formatDateISO(today),
    seller: '',
    saletype: 'all',
    paymentmethod: '',
    product: '',
    customerId: '',
    deviceId: '',
    sellerScope: '',
    groupBy: 'auto',
    topCount: 10,
    topMetric: 'revenue',
  };
}

function capitalizeLabel(label: unknown): string {
  const str = String(label || 'Unknown');
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function formatNaira(value: number): string {
  return `₦${Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

function csvCell(val: unknown): string {
  const str = String(val ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const EMPTY_STATS: AnalyticsStats = {
  totalSales: 0,
  todaySales: 0,
  totalDiscount: 0,
  receiptCount: 0,
  lineItemCount: 0,
  avgOrderValue: 0,
  totalExpenses: 0,
  expenseCount: 0,
  netRevenue: 0,
  previousPeriod: null,
  totalProducts: 0,
  lowStock: 0,
  totalCustomers: 0,
  effectiveGroupBy: 'day',
  appliedRange: { preset: '30d', startDate: null, endDate: null },
  weekSales: [],
  topProducts: [],
  paymentMethods: [],
  salesByType: [],
  salesBySeller: [],
  topCustomers: [],
};

export default function AnalyticsPage() {
  const { isAuthorized, loading: authLoading } = usePageGuard({
    requiredPermission: 'canViewAnalytics',
    redirectTo: '/dashboard',
  });

  const [filters, setFilters] = useState<AnalyticsFilters>(() => createDefaultFilters());
  const [storeTimezone, setStoreTimezone] = useState<string>(DEFAULT_STORE_TIMEZONE);
  const [customStartInput, setCustomStartInput] = useState(() => createDefaultFilters().startDate);
  const [customEndInput, setCustomEndInput] = useState(() => createDefaultFilters().endDate);
  const [topProductsInput, setTopProductsInput] = useState('10');

  const [trendChartType, setTrendChartType] = useState<TrendChartType>('line');
  const [trendMetric, setTrendMetric] = useState<TrendMetricOption>('sales');

  const [stats, setStats] = useState<AnalyticsStats>(EMPTY_STATS);
  const [filterOptions, setFilterOptions] = useState<FilterOptions>({
    sellers: [],
    products: [],
    customers: [],
  });
  const [deviceOptions, setDeviceOptions] = useState<
    Array<{ deviceId: string; name: string; isCurrent: boolean }>
  >([]);
  const [deviceAccess, setDeviceAccess] = useState({
    canViewAllDevices: false,
    canViewOthers: true,
  });
  const optionsScopeKeyRef = useRef<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
        // optional dropdown; analytics still runs with default server scope
      }
    };

    void fetchDevices();

    fetch('/api/settings/get', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json().catch(() => ({})) : null))
      .then((data) => {
        if (!active) return;
        const tz =
          typeof data?.settings?.timezone === 'string' && data.settings.timezone.trim()
            ? data.settings.timezone.trim()
            : DEFAULT_STORE_TIMEZONE;
        setStoreTimezone(tz);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [isAuthorized]);

  useEffect(() => {
    if (!isAuthorized) return;
    let active = true;
    const controller = new AbortController();

    const fetchStats = async () => {
      const scopeKey = `${filters.deviceId}|${filters.sellerScope}`;
      const needsOptions = optionsScopeKeyRef.current !== scopeKey;
      if (optionsScopeKeyRef.current !== null) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const params = new URLSearchParams();
        params.set('preset', filters.preset);
        if (filters.preset === 'custom') {
          if (filters.startDate) params.set('startDate', filters.startDate);
          if (filters.endDate) params.set('endDate', filters.endDate);
        }
        if (deviceAccess.canViewOthers && filters.sellerScope !== 'mine' && filters.seller) {
          params.set('seller', filters.seller);
        }
        if (filters.saletype && filters.saletype !== 'all') {
          params.set('saletype', filters.saletype);
        }
        if (filters.paymentmethod) params.set('paymentmethod', filters.paymentmethod);
        if (filters.product) params.set('product', filters.product);
        if (filters.customerId) params.set('customerId', filters.customerId);
        if (filters.deviceId) params.set('deviceId', filters.deviceId);
        if (!deviceAccess.canViewOthers || filters.sellerScope === 'mine') {
          params.set('scope', 'mine');
        }
        params.set('groupBy', filters.groupBy);
        params.set('top', String(filters.topCount));
        params.set('topMetric', filters.topMetric);
        if (needsOptions) params.set('includeOptions', '1');

        const res = await fetch(`/api/analytics/summary?${params.toString()}`, {
          signal: controller.signal,
        });
        const json = await res.json().catch(() => ({}));
        if (!active) return;

        if (!res.ok || !json.success) {
          setError(json.message || json.error || 'Failed to load analytics data.');
          return;
        }

        const data = json.data as AnalyticsStats;
        setStats(data);
        if (data.filterOptions) {
          setFilterOptions(data.filterOptions);
          optionsScopeKeyRef.current = scopeKey;
        }
        if (data.appliedRange?.startDate) {
          setCustomStartInput(data.appliedRange.startDate);
        }
        if (data.appliedRange?.endDate) {
          setCustomEndInput(data.appliedRange.endDate);
        }
      } catch (err) {
        if (!active || (err instanceof DOMException && err.name === 'AbortError')) return;
        setError('Unable to reach server to load analytics.');
      } finally {
        if (active) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    };

    void fetchStats();

    return () => {
      active = false;
      controller.abort();
    };
  }, [isAuthorized, filters, deviceAccess.canViewOthers]);

  const handlePresetClick = (preset: DatePreset) => {
    if (preset === 'custom') {
      const todayIso = formatDateISOInTimeZone(new Date(), storeTimezone);
      const start = customStartInput || todayIso;
      const end = customEndInput || todayIso;
      setFilters((prev) => ({
        ...prev,
        preset: 'custom',
        startDate: start <= end ? start : end,
        endDate: start <= end ? end : start,
      }));
      return;
    }
    setFilters((prev) => ({ ...prev, preset }));
  };

  const applyCustomDateRange = () => {
    if (!customStartInput && !customEndInput) return;
    const start = customStartInput || customEndInput;
    const end = customEndInput || customStartInput;
    if (start > end) {
      setError('Start date cannot be after end date.');
      return;
    }
    setError(null);
    setFilters((prev) => ({
      ...prev,
      preset: 'custom',
      startDate: start,
      endDate: end,
    }));
  };

  const applyTopProducts = () => {
    const parsed = parseInt(topProductsInput, 10);
    const clamped = Number.isFinite(parsed) ? Math.min(50, Math.max(1, parsed)) : 10;
    setTopProductsInput(String(clamped));
    setFilters((prev) => ({ ...prev, topCount: clamped }));
  };

  const resetAllFilters = () => {
    const defaults = createDefaultFilters();
    setFilters(defaults);
    setCustomStartInput(defaults.startDate);
    setCustomEndInput(defaults.endDate);
    setTopProductsInput(String(defaults.topCount));
    setError(null);
  };

  const sellerSelectOptions = useMemo(
    () => [
      { value: '', label: 'All Sellers' },
      ...filterOptions.sellers.map((s) => ({ value: s, label: s })),
    ],
    [filterOptions.sellers]
  );

  const productSelectOptions = useMemo(
    () => [
      { value: '', label: 'All Products' },
      ...filterOptions.products.map((p) => ({ value: p, label: p })),
    ],
    [filterOptions.products]
  );

  const customerSelectOptions = useMemo(
    () => [
      { value: '', label: 'All Customers' },
      ...filterOptions.customers.map((c) => ({ value: c.id, label: c.name })),
    ],
    [filterOptions.customers]
  );

  const selectedCustomerName = useMemo(() => {
    if (!filters.customerId) return '';
    return filterOptions.customers.find((c) => c.id === filters.customerId)?.name || 'Selected Customer';
  }, [filters.customerId, filterOptions.customers]);

  const activeFilterChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; onClear: () => void }> = [];
    if (filters.deviceId) {
      const devLabel =
        filters.deviceId === 'all'
          ? 'All permitted devices'
          : filters.deviceId === 'current'
          ? 'This device'
          : deviceOptions.find((d) => d.deviceId === filters.deviceId)?.name || filters.deviceId;
      chips.push({
        key: 'deviceId',
        label: `Device: ${devLabel}`,
        onClear: () => setFilters((prev) => ({ ...prev, deviceId: '' })),
      });
    }
    if (filters.sellerScope === 'mine') {
      chips.push({
        key: 'sellerScope',
        label: 'Scope: Only my sales',
        onClear: () => setFilters((prev) => ({ ...prev, sellerScope: '' })),
      });
    }
    if (filters.seller) {
      chips.push({
        key: 'seller',
        label: `Seller: ${filters.seller}`,
        onClear: () => setFilters((prev) => ({ ...prev, seller: '' })),
      });
    }
    if (filters.saletype !== 'all') {
      chips.push({
        key: 'saletype',
        label: `Type: ${filters.saletype}`,
        onClear: () => setFilters((prev) => ({ ...prev, saletype: 'all' })),
      });
    }
    if (filters.paymentmethod) {
      chips.push({
        key: 'paymentmethod',
        label: `Payment: ${capitalizeLabel(filters.paymentmethod)}`,
        onClear: () => setFilters((prev) => ({ ...prev, paymentmethod: '' })),
      });
    }
    if (filters.product) {
      chips.push({
        key: 'product',
        label: `Product: ${filters.product}`,
        onClear: () => setFilters((prev) => ({ ...prev, product: '' })),
      });
    }
    if (filters.customerId) {
      chips.push({
        key: 'customerId',
        label: `Customer: ${selectedCustomerName}`,
        onClear: () => setFilters((prev) => ({ ...prev, customerId: '' })),
      });
    }
    if (filters.groupBy !== 'auto') {
      chips.push({
        key: 'groupBy',
        label: `Grouped: ${capitalizeLabel(filters.groupBy)}`,
        onClear: () => setFilters((prev) => ({ ...prev, groupBy: 'auto' })),
      });
    }
    return chips;
  }, [filters, selectedCustomerName, deviceOptions]);

  const sellerFilterLocked = !deviceAccess.canViewOthers || filters.sellerScope === 'mine';

  const hasDimensionFilters = Boolean(
    stats.expensesAreStoreWide ||
      filters.seller ||
      filters.saletype !== 'all' ||
      filters.product ||
      filters.customerId ||
      filters.deviceId ||
      filters.sellerScope === 'mine' ||
      filters.paymentmethod === 'credit' ||
      !deviceAccess.canViewAllDevices
  );

  const presetLabel = useMemo(() => {
    if (filters.preset === 'custom' && stats.appliedRange.startDate && stats.appliedRange.endDate) {
      return stats.appliedRange.startDate === stats.appliedRange.endDate
        ? stats.appliedRange.startDate
        : `${stats.appliedRange.startDate} to ${stats.appliedRange.endDate}`;
    }
    return PRESET_OPTIONS.find((p) => p.value === filters.preset)?.label || 'Selected Period';
  }, [filters.preset, stats.appliedRange]);

  const handleExportCsv = () => {
    const lines: string[] = [];
    lines.push(['Gpower Analytics Export', presetLabel].map(csvCell).join(','));
    lines.push('');
    lines.push('Summary KPI,Value');
    lines.push(['Period Revenue (NGN)', stats.totalSales].map(csvCell).join(','));
    lines.push(['Receipts', stats.receiptCount].map(csvCell).join(','));
    lines.push(['Average Order Value (NGN)', stats.avgOrderValue].map(csvCell).join(','));
    lines.push(['Discounts Given (NGN)', stats.totalDiscount].map(csvCell).join(','));
    lines.push(['Period Expenses (NGN)', stats.totalExpenses].map(csvCell).join(','));
    lines.push(['Net Flow (NGN)', stats.netRevenue].map(csvCell).join(','));
    lines.push('');
    lines.push('Sales Trend Period,Sales (NGN),Receipts');
    for (const pt of stats.weekSales) {
      lines.push([pt.fullDate, pt.sales, pt.receipts].map(csvCell).join(','));
    }
    lines.push('');
    lines.push('Top Products,Revenue (NGN),Quantity Sold');
    for (const prod of stats.topProducts) {
      lines.push([prod.name, prod.value, prod.quantity].map(csvCell).join(','));
    }
    lines.push('');
    lines.push('Seller,Revenue (NGN),Receipts');
    for (const sel of stats.salesBySeller) {
      lines.push([sel.name, sel.value, sel.receiptCount].map(csvCell).join(','));
    }

    const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `gpower-analytics-${formatDateISOInTimeZone(new Date(), storeTimezone)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  if (authLoading || !isAuthorized) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-600" />
      </div>
    );
  }

  const totalPaymentVolume = stats.paymentMethods.reduce((acc, item) => acc + item.value, 0);
  const totalSaleTypeVolume = stats.salesByType.reduce((acc, item) => acc + item.value, 0);
  const totalSellerVolume = stats.salesBySeller.reduce((acc, item) => acc + item.value, 0);

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-50">
      <Navigation />
      <div className="container mx-auto px-4 py-8">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6">
          <div>
            <h1 className="text-4xl font-bold bg-gradient-to-r from-blue-600 to-indigo-600 bg-clip-text text-transparent mb-2">
              Analytics Dashboard
            </h1>
            <p className="text-gray-600">
              Flexible business insights — analyzing{' '}
              <span className="font-semibold text-gray-800">{presetLabel}</span>
              {refreshing && (
                <span className="ml-2 inline-flex items-center text-xs text-blue-600 font-medium">
                  Updating...
                </span>
              )}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={resetAllFilters}
              className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white border border-gray-300 text-gray-700 hover:bg-gray-50 text-sm font-semibold shadow-sm transition cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" />
              Reset
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={loading}
              className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold shadow-sm transition disabled:opacity-50 cursor-pointer"
            >
              <Download className="h-4 w-4" />
              Export CSV
            </button>
          </div>
        </div>

        {/* Flexible Filter Control Panel */}
        <div className="bg-white rounded-2xl shadow-lg p-5 mb-6 border border-slate-200/70 space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2 text-gray-800 font-semibold">
              <Filter className="h-5 w-5 text-blue-600" />
              <span>Analysis Filters</span>
            </div>
            <div className="text-xs text-gray-500">
              All KPIs and charts below update automatically with your filters
            </div>
          </div>

          {/* Date Preset Pills */}
          <div className="flex flex-wrap gap-2">
            {PRESET_OPTIONS.map((opt) => {
              const active = filters.preset === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handlePresetClick(opt.value)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
                    active
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Device & Seller Scope Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Device</label>
              <select
                value={filters.deviceId}
                onChange={(e) => setFilters((prev) => ({ ...prev, deviceId: e.target.value }))}
                className="w-full px-3 py-2.5 border border-gray-300 rounded-lg text-sm bg-white"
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
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Whose sales</label>
              <select
                value={deviceAccess.canViewOthers ? filters.sellerScope : 'mine'}
                disabled={!deviceAccess.canViewOthers}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    sellerScope: e.target.value === 'mine' ? 'mine' : '',
                  }))
                }
                className="w-full px-3 py-2.5 border border-gray-300 rounded-lg text-sm bg-white"
              >
                <option value="">All sellers on selected device(s)</option>
                <option value="mine">Only my sales</option>
              </select>
            </div>
            <div className="flex items-end">
              {stats.scope?.label && (
                <span className="inline-flex items-center rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 px-3 py-1.5 text-xs font-semibold">
                  Showing: {stats.scope.label}
                </span>
              )}
            </div>
          </div>

          {/* Custom Date Range + Granularity Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">From Date</label>
              <input
                type="date"
                value={customStartInput}
                onChange={(e) => setCustomStartInput(e.target.value)}
                className="w-full px-3 py-2.5 border border-gray-300 rounded-lg text-sm bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">To Date</label>
              <input
                type="date"
                value={customEndInput}
                onChange={(e) => setCustomEndInput(e.target.value)}
                className="w-full px-3 py-2.5 border border-gray-300 rounded-lg text-sm bg-white"
              />
            </div>

            <div className="flex items-end">
              <button
                type="button"
                onClick={applyCustomDateRange}
                className="w-full px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition shadow-sm cursor-pointer"
              >
                Apply Custom Range
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">
                Trend Grouping
              </label>
              <select
                value={filters.groupBy}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    groupBy: e.target.value as GroupByOption,
                  }))
                }
                className="w-full px-3 py-2.5 border border-gray-300 rounded-lg text-sm bg-white"
              >
                <option value="auto">Auto ({capitalizeLabel(stats.effectiveGroupBy)})</option>
                <option value="day">Daily</option>
                <option value="week">Weekly</option>
                <option value="month">Monthly</option>
              </select>
            </div>
          </div>

          {/* Dimension Filters */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-2 border-t border-gray-100">
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Seller</label>
              <div className="[&>div]:mb-0">
                <SearchableSelect
                  options={sellerSelectOptions}
                  value={sellerFilterLocked ? '' : filters.seller}
                  disabled={sellerFilterLocked}
                  onChange={(value) => setFilters((prev) => ({ ...prev, seller: value }))}
                  placeholder={sellerFilterLocked ? 'Locked to my sales' : 'All Sellers'}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Product</label>
              <div className="[&>div]:mb-0">
                <SearchableSelect
                  options={productSelectOptions}
                  value={filters.product}
                  onChange={(value) => setFilters((prev) => ({ ...prev, product: value }))}
                  placeholder="All Products"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Customer</label>
              <div className="[&>div]:mb-0">
                <SearchableSelect
                  options={customerSelectOptions}
                  value={filters.customerId}
                  onChange={(value) => setFilters((prev) => ({ ...prev, customerId: value }))}
                  placeholder="All Customers"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Sale Type</label>
              <select
                value={filters.saletype}
                onChange={(e) => setFilters((prev) => ({ ...prev, saletype: e.target.value }))}
                className="w-full px-3.5 py-3 border border-gray-300 rounded-lg text-sm bg-white"
              >
                <option value="all">All Types</option>
                <option value="Cartons">Cartons</option>
                <option value="Kilos">Kilos</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">
                Payment Method
              </label>
              <select
                value={filters.paymentmethod}
                onChange={(e) =>
                  setFilters((prev) => ({ ...prev, paymentmethod: e.target.value }))
                }
                className="w-full px-3.5 py-3 border border-gray-300 rounded-lg text-sm bg-white"
              >
                <option value="">All Methods</option>
                <option value="cash">Cash</option>
                <option value="transfer">Transfer</option>
                <option value="card">Card</option>
                <option value="credit">Credit</option>
              </select>
            </div>
          </div>

          {/* Active Filter Chips */}
          {activeFilterChips.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-gray-100">
              <span className="text-xs font-semibold text-gray-500">Active:</span>
              {activeFilterChips.map((chip) => (
                <span
                  key={chip.key}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-blue-50 text-blue-700 border border-blue-200"
                >
                  {chip.label}
                  <button
                    type="button"
                    onClick={chip.onClear}
                    className="hover:text-blue-900 cursor-pointer"
                    aria-label={`Remove ${chip.label}`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {error && (
          <div className="mb-6 rounded-xl bg-red-50 border border-red-200 text-red-700 px-4 py-3 text-sm font-medium">
            {error}
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center h-64">
            <div className="animate-spin rounded-full h-16 w-16 border-t-2 border-b-2 border-blue-600" />
          </div>
        ) : (
          <div className={refreshing ? 'opacity-60 transition-opacity' : ''}>
            {/* Primary Period KPI Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 mb-6">
              <div className="bg-white rounded-2xl shadow-lg p-5 border-l-4 border-blue-600">
                <div className="flex items-center justify-between mb-2">
                  <DollarSign className="h-7 w-7 text-blue-600" />
                  {stats.previousPeriod && stats.previousPeriod.salesChangePct !== null && (
                    <span
                      className={`inline-flex items-center gap-0.5 text-xs font-bold px-2 py-0.5 rounded-full ${
                        stats.previousPeriod.salesChangePct >= 0
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-red-100 text-red-700'
                      }`}
                    >
                      {stats.previousPeriod.salesChangePct >= 0 ? (
                        <TrendingUp className="h-3.5 w-3.5" />
                      ) : (
                        <TrendingDown className="h-3.5 w-3.5" />
                      )}
                      {stats.previousPeriod.salesChangePct >= 0 ? '+' : ''}
                      {stats.previousPeriod.salesChangePct}%
                    </span>
                  )}
                </div>
                <h3 className="text-xs text-gray-500 font-semibold uppercase tracking-wide mb-1">
                  Filtered Revenue
                </h3>
                <p className="text-2xl font-bold text-gray-900">{formatNaira(stats.totalSales)}</p>
                <p className="text-xs text-gray-500 mt-1">{presetLabel}</p>
              </div>

              <div className="bg-white rounded-2xl shadow-lg p-5 border-l-4 border-indigo-600">
                <div className="flex items-center justify-between mb-2">
                  <Receipt className="h-7 w-7 text-indigo-600" />
                  {stats.previousPeriod && stats.previousPeriod.receiptsChangePct !== null && (
                    <span
                      className={`inline-flex items-center gap-0.5 text-xs font-bold px-2 py-0.5 rounded-full ${
                        stats.previousPeriod.receiptsChangePct >= 0
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-red-100 text-red-700'
                      }`}
                    >
                      {stats.previousPeriod.receiptsChangePct >= 0 ? '+' : ''}
                      {stats.previousPeriod.receiptsChangePct}%
                    </span>
                  )}
                </div>
                <h3 className="text-xs text-gray-500 font-semibold uppercase tracking-wide mb-1">
                  Receipts &amp; Avg Order
                </h3>
                <p className="text-2xl font-bold text-gray-900">
                  {stats.receiptCount.toLocaleString()}
                </p>
                <p className="text-xs text-gray-500 mt-1">
                  Avg Order: <span className="font-semibold text-gray-700">{formatNaira(stats.avgOrderValue)}</span>
                </p>
              </div>

              <div className="bg-white rounded-2xl shadow-lg p-5 border-l-4 border-amber-500">
                <div className="flex items-center justify-between mb-2">
                  <Tag className="h-7 w-7 text-amber-600" />
                </div>
                <h3 className="text-xs text-gray-500 font-semibold uppercase tracking-wide mb-1">
                  Discounts Given
                </h3>
                <p className="text-2xl font-bold text-gray-900">
                  {formatNaira(stats.totalDiscount)}
                </p>
                <p className="text-xs text-gray-500 mt-1">
                  {stats.lineItemCount.toLocaleString()} line items
                </p>
              </div>

              <div className="bg-white rounded-2xl shadow-lg p-5 border-l-4 border-rose-500">
                <div className="flex items-center justify-between mb-2">
                  <Wallet className="h-7 w-7 text-rose-600" />
                </div>
                <h3 className="text-xs text-gray-500 font-semibold uppercase tracking-wide mb-1">
                  Period Expenses
                </h3>
                <p className="text-2xl font-bold text-gray-900">
                  {formatNaira(stats.totalExpenses)}
                </p>
                <p className="text-xs text-gray-500 mt-1">
                  Net:{' '}
                  <span
                    className={`font-semibold ${
                      stats.netRevenue >= 0 ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    {formatNaira(stats.netRevenue)}
                  </span>
                  {hasDimensionFilters ? ' (all-store exp.)' : ''}
                </p>
              </div>

              <div className="bg-white rounded-2xl shadow-lg p-5 border-l-4 border-emerald-600">
                <div className="flex items-center justify-between mb-2">
                  <Calendar className="h-7 w-7 text-emerald-600" />
                </div>
                <h3 className="text-xs text-gray-500 font-semibold uppercase tracking-wide mb-1">
                  Today&apos;s Sales
                </h3>
                <p className="text-2xl font-bold text-gray-900">{formatNaira(stats.todaySales)}</p>
                <p className="text-xs text-gray-500 mt-1">
                  {stats.scope?.label || 'Selected scope'} · live total
                </p>
              </div>
            </div>

            {/* Compact Inventory & Store Health Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
              <div className="bg-white rounded-xl shadow px-5 py-3.5 flex items-center justify-between border border-slate-200/70">
                <div className="flex items-center gap-3">
                  <Package className="h-6 w-6 text-yellow-600" />
                  <span className="text-sm font-semibold text-gray-600">Total Products</span>
                </div>
                <span className="text-xl font-bold text-gray-900">{stats.totalProducts}</span>
              </div>

              <div className="bg-white rounded-xl shadow px-5 py-3.5 flex items-center justify-between border border-slate-200/70">
                <div className="flex items-center gap-3">
                  <AlertTriangle className="h-6 w-6 text-red-600" />
                  <span className="text-sm font-semibold text-gray-600">Low Stock Items</span>
                </div>
                <span className="text-xl font-bold text-red-600">{stats.lowStock}</span>
              </div>

              <div className="bg-white rounded-xl shadow px-5 py-3.5 flex items-center justify-between border border-slate-200/70">
                <div className="flex items-center gap-3">
                  <Users className="h-6 w-6 text-purple-600" />
                  <span className="text-sm font-semibold text-gray-600">Total Customers</span>
                </div>
                <span className="text-xl font-bold text-gray-900">{stats.totalCustomers}</span>
              </div>
            </div>

            {/* Row 1 Charts: Sales Trend & Top Products */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
              {/* Sales Trend */}
              <div className="bg-white rounded-2xl shadow-lg p-6">
                <div className="flex flex-wrap justify-between items-center gap-3 mb-4">
                  <div>
                    <h2 className="text-xl font-bold text-gray-900">Sales Trend</h2>
                    <p className="text-xs text-gray-500">
                      Grouped by {stats.effectiveGroupBy} ({stats.weekSales.length} point
                      {stats.weekSales.length === 1 ? '' : 's'})
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-semibold">
                      <button
                        type="button"
                        onClick={() => setTrendMetric('sales')}
                        className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                          trendMetric === 'sales'
                            ? 'bg-white text-blue-600 shadow-sm'
                            : 'text-gray-600'
                        }`}
                      >
                        Revenue
                      </button>
                      <button
                        type="button"
                        onClick={() => setTrendMetric('receipts')}
                        className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                          trendMetric === 'receipts'
                            ? 'bg-white text-blue-600 shadow-sm'
                            : 'text-gray-600'
                        }`}
                      >
                        Receipts
                      </button>
                    </div>

                    <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
                      <button
                        type="button"
                        onClick={() => setTrendChartType('line')}
                        className={`p-1.5 rounded-md transition cursor-pointer ${
                          trendChartType === 'line'
                            ? 'bg-white text-blue-600 shadow-sm'
                            : 'text-gray-500'
                        }`}
                        title="Line chart"
                      >
                        <LineChartIcon className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setTrendChartType('bar')}
                        className={`p-1.5 rounded-md transition cursor-pointer ${
                          trendChartType === 'bar'
                            ? 'bg-white text-blue-600 shadow-sm'
                            : 'text-gray-500'
                        }`}
                        title="Bar chart"
                      >
                        <BarChart3 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>

                {stats.weekSales.length === 0 ? (
                  <div className="h-[340px] flex items-center justify-center text-gray-400 text-sm">
                    No sales data found for the selected filters.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height={340}>
                    {trendChartType === 'line' ? (
                      <LineChart data={stats.weekSales}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                        <XAxis
                          dataKey="date"
                          stroke="#6B7280"
                          style={{ fontSize: '10px' }}
                          angle={-40}
                          textAnchor="end"
                          height={75}
                          interval={
                            stats.weekSales.length > 20
                              ? Math.floor(stats.weekSales.length / 10)
                              : 0
                          }
                        />
                        <YAxis stroke="#6B7280" style={{ fontSize: '12px' }} />
                        <Tooltip
                          formatter={(value) =>
                            trendMetric === 'sales'
                              ? [formatNaira(Number(value ?? 0)), 'Revenue']
                              : [Number(value ?? 0).toLocaleString(), 'Receipts']
                          }
                          labelFormatter={(label) => {
                            const item = stats.weekSales.find((s) => s.date === label);
                            return item?.fullDate || String(label ?? '');
                          }}
                          contentStyle={{
                            backgroundColor: '#1F2937',
                            border: 'none',
                            borderRadius: '8px',
                            color: '#fff',
                          }}
                        />
                        <Legend wrapperStyle={{ paddingTop: '12px' }} />
                        <Line
                          type="monotone"
                          dataKey={trendMetric}
                          stroke={trendMetric === 'sales' ? '#3B82F6' : '#8B5CF6'}
                          strokeWidth={3}
                          name={trendMetric === 'sales' ? 'Revenue (₦)' : 'Receipts'}
                          dot={{ fill: trendMetric === 'sales' ? '#3B82F6' : '#8B5CF6', r: 3.5 }}
                          activeDot={{ r: 6 }}
                        />
                      </LineChart>
                    ) : (
                      <BarChart data={stats.weekSales}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                        <XAxis
                          dataKey="date"
                          stroke="#6B7280"
                          style={{ fontSize: '10px' }}
                          angle={-40}
                          textAnchor="end"
                          height={75}
                          interval={
                            stats.weekSales.length > 20
                              ? Math.floor(stats.weekSales.length / 10)
                              : 0
                          }
                        />
                        <YAxis stroke="#6B7280" style={{ fontSize: '12px' }} />
                        <Tooltip
                          formatter={(value) =>
                            trendMetric === 'sales'
                              ? [formatNaira(Number(value ?? 0)), 'Revenue']
                              : [Number(value ?? 0).toLocaleString(), 'Receipts']
                          }
                          labelFormatter={(label) => {
                            const item = stats.weekSales.find((s) => s.date === label);
                            return item?.fullDate || String(label ?? '');
                          }}
                          contentStyle={{
                            backgroundColor: '#1F2937',
                            border: 'none',
                            borderRadius: '8px',
                            color: '#fff',
                          }}
                        />
                        <Legend wrapperStyle={{ paddingTop: '12px' }} />
                        <Bar
                          dataKey={trendMetric}
                          fill={trendMetric === 'sales' ? '#3B82F6' : '#8B5CF6'}
                          name={trendMetric === 'sales' ? 'Revenue (₦)' : 'Receipts'}
                          radius={[6, 6, 0, 0]}
                        />
                      </BarChart>
                    )}
                  </ResponsiveContainer>
                )}
              </div>

              {/* Top Products */}
              <div className="bg-white rounded-2xl shadow-lg p-6">
                <div className="flex flex-wrap justify-between items-center gap-3 mb-4">
                  <h2 className="text-xl font-bold text-gray-900">
                    Top Products by {filters.topMetric === 'revenue' ? 'Revenue' : 'Quantity'}
                  </h2>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-semibold">
                      <button
                        type="button"
                        onClick={() =>
                          setFilters((prev) => ({ ...prev, topMetric: 'revenue' }))
                        }
                        className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                          filters.topMetric === 'revenue'
                            ? 'bg-white text-emerald-600 shadow-sm'
                            : 'text-gray-600'
                        }`}
                      >
                        Revenue
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setFilters((prev) => ({ ...prev, topMetric: 'quantity' }))
                        }
                        className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                          filters.topMetric === 'quantity'
                            ? 'bg-white text-emerald-600 shadow-sm'
                            : 'text-gray-600'
                        }`}
                      >
                        Qty Sold
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <label className="text-xs text-gray-600 font-medium">Top</label>
                      <input
                        type="number"
                        value={topProductsInput}
                        onChange={(e) => setTopProductsInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') applyTopProducts();
                        }}
                        className="w-14 px-2 py-1.5 border border-gray-300 rounded-lg text-xs font-semibold text-center"
                        min="1"
                        max="50"
                      />
                      <button
                        type="button"
                        onClick={applyTopProducts}
                        className="px-2.5 py-1.5 bg-blue-600 text-white rounded-lg text-xs font-semibold hover:bg-blue-700 cursor-pointer"
                      >
                        Go
                      </button>
                    </div>
                  </div>
                </div>

                {stats.topProducts.length === 0 ? (
                  <div className="h-[340px] flex items-center justify-center text-gray-400 text-sm">
                    No product sales match the current filters.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height={340}>
                    <BarChart
                      data={stats.topProducts}
                      margin={{ top: 15, right: 20, left: 15, bottom: 80 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                      <XAxis
                        dataKey="name"
                        angle={-40}
                        textAnchor="end"
                        height={110}
                        interval={0}
                        stroke="#6B7280"
                        style={{ fontSize: filters.topCount > 10 ? '9px' : '11px' }}
                      />
                      <YAxis stroke="#6B7280" style={{ fontSize: '12px' }} />
                      <Tooltip
                        formatter={(value, _name, item) => {
                          const payload = item?.payload as ProductStat | undefined;
                          if (filters.topMetric === 'quantity') {
                            return [
                              `${Number(value ?? 0).toLocaleString()} units (${formatNaira(
                                payload?.value || 0
                              )})`,
                              'Quantity',
                            ];
                          }
                          return [
                            `${formatNaira(Number(value ?? 0))} (${(
                              payload?.quantity || 0
                            ).toLocaleString()} units)`,
                            'Revenue',
                          ];
                        }}
                        contentStyle={{
                          backgroundColor: '#1F2937',
                          border: 'none',
                          borderRadius: '8px',
                          color: '#fff',
                        }}
                      />
                      <Bar
                        dataKey={filters.topMetric === 'quantity' ? 'quantity' : 'value'}
                        fill={filters.topMetric === 'quantity' ? '#F59E0B' : '#10B981'}
                        name={filters.topMetric === 'quantity' ? 'Quantity Sold' : 'Revenue'}
                        radius={[8, 8, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            {/* Row 2 Charts: Payment Methods & Sales by Type */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
              <div className="bg-white rounded-2xl shadow-lg p-6">
                <h2 className="text-xl font-bold text-gray-900 mb-4">
                  Payment Methods Distribution
                </h2>
                {stats.paymentMethods.length === 0 ? (
                  <div className="h-[300px] flex items-center justify-center text-gray-400 text-sm">
                    No payment data for the selected filters.
                  </div>
                ) : (
                  <>
                    <ResponsiveContainer width="100%" height={270}>
                      <PieChart>
                        <Pie
                          data={stats.paymentMethods}
                          cx="50%"
                          cy="50%"
                          innerRadius={55}
                          outerRadius={95}
                          paddingAngle={2}
                          dataKey="value"
                        >
                          {stats.paymentMethods.map((_, index) => (
                            <Cell key={`pm-cell-${index}`} fill={COLORS[index % COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(value) => formatNaira(Number(value ?? 0))}
                          contentStyle={{
                            backgroundColor: '#1F2937',
                            border: 'none',
                            borderRadius: '8px',
                            color: '#fff',
                          }}
                        />
                        <Legend
                          verticalAlign="bottom"
                          height={32}
                          formatter={(value) => capitalizeLabel(value)}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="mt-3 divide-y divide-gray-100 border-t border-gray-100">
                      {stats.paymentMethods.map((pm, idx) => {
                        const pct =
                          totalPaymentVolume > 0
                            ? ((pm.value / totalPaymentVolume) * 100).toFixed(1)
                            : '0.0';
                        return (
                          <div
                            key={pm.name}
                            className="py-2 flex items-center justify-between text-sm"
                          >
                            <div className="flex items-center gap-2">
                              <span
                                className="w-2.5 h-2.5 rounded-full"
                                style={{ backgroundColor: COLORS[idx % COLORS.length] }}
                              />
                              <span className="font-medium text-gray-800">
                                {capitalizeLabel(pm.name)}
                              </span>
                              <span className="text-xs text-gray-400">
                                ({pm.receiptCount} receipts)
                              </span>
                            </div>
                            <div className="text-right">
                              <span className="font-semibold text-gray-900">
                                {formatNaira(pm.value)}
                              </span>
                              <span className="ml-2 text-xs text-gray-500">{pct}%</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>

              <div className="bg-white rounded-2xl shadow-lg p-6">
                <h2 className="text-xl font-bold text-gray-900 mb-4">
                  Sales by Type Distribution
                </h2>
                {stats.salesByType.length === 0 ? (
                  <div className="h-[300px] flex items-center justify-center text-gray-400 text-sm">
                    No sale type data for the selected filters.
                  </div>
                ) : (
                  <>
                    <ResponsiveContainer width="100%" height={270}>
                      <PieChart>
                        <Pie
                          data={stats.salesByType}
                          cx="50%"
                          cy="50%"
                          innerRadius={55}
                          outerRadius={95}
                          paddingAngle={2}
                          dataKey="value"
                        >
                          {stats.salesByType.map((_, index) => (
                            <Cell key={`type-cell-${index}`} fill={COLORS[index % COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(value) => formatNaira(Number(value ?? 0))}
                          contentStyle={{
                            backgroundColor: '#1F2937',
                            border: 'none',
                            borderRadius: '8px',
                            color: '#fff',
                          }}
                        />
                        <Legend
                          verticalAlign="bottom"
                          height={32}
                          formatter={(value) => capitalizeLabel(value)}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="mt-3 divide-y divide-gray-100 border-t border-gray-100">
                      {stats.salesByType.map((st, idx) => {
                        const pct =
                          totalSaleTypeVolume > 0
                            ? ((st.value / totalSaleTypeVolume) * 100).toFixed(1)
                            : '0.0';
                        return (
                          <div
                            key={st.name}
                            className="py-2 flex items-center justify-between text-sm"
                          >
                            <div className="flex items-center gap-2">
                              <span
                                className="w-2.5 h-2.5 rounded-full"
                                style={{ backgroundColor: COLORS[idx % COLORS.length] }}
                              />
                              <span className="font-medium text-gray-800">
                                {capitalizeLabel(st.name)}
                              </span>
                              <span className="text-xs text-gray-400">
                                ({st.quantity.toLocaleString()} units)
                              </span>
                            </div>
                            <div className="text-right">
                              <span className="font-semibold text-gray-900">
                                {formatNaira(st.value)}
                              </span>
                              <span className="ml-2 text-xs text-gray-500">{pct}%</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Row 3 Insights: Seller Performance & Top Customers */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Seller Performance */}
              <div className="bg-white rounded-2xl shadow-lg p-6">
                <div className="flex items-center gap-2 mb-4">
                  <UserCheck className="h-5 w-5 text-blue-600" />
                  <h2 className="text-xl font-bold text-gray-900">Seller Performance</h2>
                </div>
                {stats.salesBySeller.length === 0 ? (
                  <div className="py-12 text-center text-gray-400 text-sm">
                    No seller activity matches the selected filters.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {stats.salesBySeller.map((s, idx) => {
                      const pct =
                        totalSellerVolume > 0 ? (s.value / totalSellerVolume) * 100 : 0;
                      return (
                        <div key={s.name} className="space-y-1">
                          <div className="flex items-center justify-between text-sm">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="w-5 text-xs font-bold text-gray-400">
                                #{idx + 1}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setFilters((prev) => ({
                                    ...prev,
                                    seller: prev.seller === s.name ? '' : s.name,
                                  }))
                                }
                                className="font-medium text-gray-800 hover:text-blue-600 truncate cursor-pointer"
                                title="Click to filter by this seller"
                              >
                                {s.name}
                              </button>
                            </div>
                            <div className="flex items-center gap-3 flex-shrink-0">
                              <span className="text-xs text-gray-500">
                                {s.receiptCount} receipt{s.receiptCount === 1 ? '' : 's'}
                              </span>
                              <span className="font-semibold text-gray-900">
                                {formatNaira(s.value)}
                              </span>
                            </div>
                          </div>
                          <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                            <div
                              className="h-2 rounded-full bg-blue-600 transition-all"
                              style={{ width: `${Math.min(100, pct)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Top Customers */}
              <div className="bg-white rounded-2xl shadow-lg p-6">
                <div className="flex items-center gap-2 mb-4">
                  <Award className="h-5 w-5 text-purple-600" />
                  <h2 className="text-xl font-bold text-gray-900">Top Customers</h2>
                </div>
                {stats.topCustomers.length === 0 ? (
                  <div className="py-12 text-center text-gray-400 text-sm">
                    No named customer purchases match the selected filters.
                  </div>
                ) : (
                  <div className="divide-y divide-gray-100">
                    {stats.topCustomers.map((c, idx) => (
                      <div
                        key={`${c.id || c.name}-${idx}`}
                        className="py-3 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="w-6 h-6 rounded-full bg-purple-100 text-purple-700 text-xs font-bold flex items-center justify-center flex-shrink-0">
                            {idx + 1}
                          </span>
                          <div className="min-w-0">
                            {c.id ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setFilters((prev) => ({
                                    ...prev,
                                    customerId: prev.customerId === c.id ? '' : c.id,
                                  }))
                                }
                                className="font-semibold text-sm text-gray-900 hover:text-purple-600 truncate block cursor-pointer"
                                title="Click to filter by this customer"
                              >
                                {c.name}
                              </button>
                            ) : (
                              <span className="font-semibold text-sm text-gray-900 truncate block">
                                {c.name}
                              </span>
                            )}
                            <span className="text-xs text-gray-500">
                              {c.receiptCount} receipt{c.receiptCount === 1 ? '' : 's'}
                            </span>
                          </div>
                        </div>
                        <span className="font-bold text-sm text-gray-900 flex-shrink-0">
                          {formatNaira(c.value)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
