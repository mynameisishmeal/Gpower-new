'use client';

import { useState, useEffect } from 'react';
import Navigation from '@/components/Navigation';
import { usePageGuard } from '@/lib/auth/usePageGuard';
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
import { TrendingUp, DollarSign, Package, AlertTriangle, Users, Calendar } from 'lucide-react';

interface TrendPoint {
  date: string;
  sales: number;
  fullDate: string;
}

interface NamedValue {
  name: string;
  value: number;
}

interface AnalyticsStats {
  totalSales: number;
  todaySales: number;
  totalProducts: number;
  lowStock: number;
  totalCustomers: number;
  weekSales: TrendPoint[];
  topProducts: NamedValue[];
  paymentMethods: NamedValue[];
  salesByType: NamedValue[];
}

const COLORS = ['#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6'];

function capitalizeLabel(label: unknown): string {
  const str = String(label || 'Unknown');
  return str.charAt(0).toUpperCase() + str.slice(1);
}

export default function AnalyticsPage() {
  const { isAuthorized, loading: authLoading } = usePageGuard({
    requiredPermission: 'canViewAnalytics',
    redirectTo: '/dashboard',
  });

  const [stats, setStats] = useState<AnalyticsStats>({
    totalSales: 0,
    todaySales: 0,
    totalProducts: 0,
    lowStock: 0,
    totalCustomers: 0,
    weekSales: [],
    topProducts: [],
    paymentMethods: [],
    salesByType: [],
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [salesDays, setSalesDays] = useState(7);
  const [topProductsCount, setTopProductsCount] = useState(5);
  const [salesDaysInput, setSalesDaysInput] = useState('7');
  const [topProductsInput, setTopProductsInput] = useState('5');

  useEffect(() => {
    if (!isAuthorized) return;
    let active = true;
    const controller = new AbortController();

    const fetchStats = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/analytics/summary?days=${salesDays}&top=${topProductsCount}`,
          { signal: controller.signal }
        );
        const json = await res.json().catch(() => ({}));
        if (!active) return;

        if (!res.ok || !json.success) {
          setError(json.message || json.error || 'Failed to load analytics data.');
          return;
        }
        setStats(json.data);
      } catch (err) {
        if (!active || (err instanceof DOMException && err.name === 'AbortError')) return;
        setError('Unable to reach server to load analytics.');
      } finally {
        if (active) setLoading(false);
      }
    };

    void fetchStats();

    return () => {
      active = false;
      controller.abort();
    };
  }, [isAuthorized, salesDays, topProductsCount]);

  const applySalesDays = () => {
    const parsed = parseInt(salesDaysInput, 10);
    const clamped = Number.isFinite(parsed) ? Math.min(365, Math.max(1, parsed)) : 7;
    setSalesDaysInput(String(clamped));
    setSalesDays(clamped);
  };

  const applyTopProducts = () => {
    const parsed = parseInt(topProductsInput, 10);
    const clamped = Number.isFinite(parsed) ? Math.min(50, Math.max(1, parsed)) : 5;
    setTopProductsInput(String(clamped));
    setTopProductsCount(clamped);
  };

  if (authLoading || !isAuthorized) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-600" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-50">
      <Navigation />
      <div className="container mx-auto px-4 py-8">
        <div className="mb-8">
          <h1 className="text-4xl font-bold bg-gradient-to-r from-blue-600 to-indigo-600 bg-clip-text text-transparent mb-2">
            Analytics Dashboard
          </h1>
          <p className="text-gray-600">Comprehensive business insights and performance metrics</p>
        </div>

        {error && (
          <div className="mb-6 rounded-xl bg-red-50 border border-red-200 text-red-700 px-4 py-3 text-sm font-medium">
            {error}
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center h-64">
            <div className="animate-spin rounded-full h-16 w-16 border-t-2 border-b-2 border-blue-600"></div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-6 mb-8">
              <div className="bg-white rounded-2xl shadow-lg p-6 border-l-4 border-blue-600">
                <div className="flex items-center justify-between mb-2">
                  <DollarSign className="h-8 w-8 text-blue-600" />
                  <TrendingUp className="h-5 w-5 text-green-500" />
                </div>
                <h3 className="text-sm text-gray-600 font-semibold mb-1">Total Sales</h3>
                <p className="text-2xl font-bold text-gray-900">
                  ₦{(stats.totalSales ?? 0).toLocaleString()}
                </p>
              </div>

              <div className="bg-white rounded-2xl shadow-lg p-6 border-l-4 border-green-600">
                <div className="flex items-center justify-between mb-2">
                  <Calendar className="h-8 w-8 text-green-600" />
                </div>
                <h3 className="text-sm text-gray-600 font-semibold mb-1">Today&apos;s Sales</h3>
                <p className="text-2xl font-bold text-gray-900">
                  ₦{(stats.todaySales ?? 0).toLocaleString()}
                </p>
              </div>

              <div className="bg-white rounded-2xl shadow-lg p-6 border-l-4 border-yellow-600">
                <div className="flex items-center justify-between mb-2">
                  <Package className="h-8 w-8 text-yellow-600" />
                </div>
                <h3 className="text-sm text-gray-600 font-semibold mb-1">Total Products</h3>
                <p className="text-2xl font-bold text-gray-900">{stats.totalProducts ?? 0}</p>
              </div>

              <div className="bg-white rounded-2xl shadow-lg p-6 border-l-4 border-red-600">
                <div className="flex items-center justify-between mb-2">
                  <AlertTriangle className="h-8 w-8 text-red-600" />
                </div>
                <h3 className="text-sm text-gray-600 font-semibold mb-1">Low Stock Items</h3>
                <p className="text-2xl font-bold text-gray-900">{stats.lowStock ?? 0}</p>
              </div>

              <div className="bg-white rounded-2xl shadow-lg p-6 border-l-4 border-purple-600">
                <div className="flex items-center justify-between mb-2">
                  <Users className="h-8 w-8 text-purple-600" />
                </div>
                <h3 className="text-sm text-gray-600 font-semibold mb-1">Total Customers</h3>
                <p className="text-2xl font-bold text-gray-900">{stats.totalCustomers ?? 0}</p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
              <div className="bg-white rounded-2xl shadow-lg p-6">
                <div className="flex justify-between items-center mb-4">
                  <h2 className="text-xl font-bold text-gray-900">Sales Trend</h2>
                  <div className="flex items-center gap-2">
                    <label className="text-sm text-gray-600">Last</label>
                    <input
                      type="number"
                      value={salesDaysInput}
                      onChange={(e) => setSalesDaysInput(e.target.value)}
                      className="w-16 px-2 py-2 border border-gray-300 rounded-lg text-sm font-semibold text-center"
                      min="1"
                      max="365"
                    />
                    <label className="text-sm text-gray-600">Days</label>
                    <button
                      type="button"
                      onClick={applySalesDays}
                      className="px-3 py-2 bg-blue-600 text-white rounded-lg text-sm font-semibold hover:bg-blue-700"
                    >
                      View
                    </button>
                  </div>
                </div>
                <ResponsiveContainer width="100%" height={350}>
                  <LineChart data={stats.weekSales}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                    <XAxis
                      dataKey="date"
                      stroke="#6B7280"
                      style={{ fontSize: '10px' }}
                      angle={-45}
                      textAnchor="end"
                      height={80}
                      interval={salesDays > 30 ? Math.floor(salesDays / 10) : 0}
                    />
                    <YAxis stroke="#6B7280" style={{ fontSize: '12px' }} />
                    <Tooltip
                      formatter={(value) => [`₦${Number(value ?? 0).toLocaleString()}`, 'Sales']}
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
                    <Legend wrapperStyle={{ paddingTop: '20px' }} />
                    <Line
                      type="monotone"
                      dataKey="sales"
                      stroke="#3B82F6"
                      strokeWidth={3}
                      name="Daily Sales"
                      dot={{ fill: '#3B82F6', r: 4 }}
                      activeDot={{ r: 6 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>

              <div className="bg-white rounded-2xl shadow-lg p-6">
                <div className="flex justify-between items-center mb-4">
                  <h2 className="text-xl font-bold text-gray-900">Top Products by Revenue</h2>
                  <div className="flex items-center gap-2">
                    <label className="text-sm text-gray-600">Top</label>
                    <input
                      type="number"
                      value={topProductsInput}
                      onChange={(e) => setTopProductsInput(e.target.value)}
                      className="w-16 px-2 py-2 border border-gray-300 rounded-lg text-sm font-semibold text-center"
                      min="1"
                      max="50"
                    />
                    <button
                      type="button"
                      onClick={applyTopProducts}
                      className="px-3 py-2 bg-blue-600 text-white rounded-lg text-sm font-semibold hover:bg-blue-700"
                    >
                      View
                    </button>
                  </div>
                </div>
                <ResponsiveContainer width="100%" height={350}>
                  <BarChart
                    data={stats.topProducts}
                    margin={{ top: 20, right: 30, left: 20, bottom: 80 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                    <XAxis
                      dataKey="name"
                      angle={-45}
                      textAnchor="end"
                      height={120}
                      interval={0}
                      stroke="#6B7280"
                      style={{ fontSize: topProductsCount > 10 ? '9px' : '11px' }}
                    />
                    <YAxis stroke="#6B7280" style={{ fontSize: '12px' }} />
                    <Tooltip
                      formatter={(value) => [`₦${Number(value ?? 0).toLocaleString()}`, 'Revenue']}
                      contentStyle={{
                        backgroundColor: '#1F2937',
                        border: 'none',
                        borderRadius: '8px',
                        color: '#fff',
                      }}
                    />
                    <Bar dataKey="value" fill="#10B981" name="Revenue" radius={[8, 8, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white rounded-2xl shadow-lg p-6">
                <h2 className="text-xl font-bold text-gray-900 mb-4">
                  Payment Methods Distribution
                </h2>
                <ResponsiveContainer width="100%" height={350}>
                  <PieChart>
                    <Pie
                      data={stats.paymentMethods}
                      cx="50%"
                      cy="50%"
                      labelLine={true}
                      label={(entry) =>
                        `${capitalizeLabel(entry.name)}: ₦${Number(entry.value ?? 0).toLocaleString()}`
                      }
                      outerRadius={100}
                      fill="#8884d8"
                      dataKey="value"
                    >
                      {stats.paymentMethods.map((_, index) => (
                        <Cell key={`pm-cell-${index}`} fill={COLORS[index % COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(value) => `₦${Number(value ?? 0).toLocaleString()}`}
                      contentStyle={{
                        backgroundColor: '#1F2937',
                        border: 'none',
                        borderRadius: '8px',
                        color: '#fff',
                      }}
                    />
                    <Legend
                      verticalAlign="bottom"
                      height={36}
                      formatter={(value) => capitalizeLabel(value)}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>

              <div className="bg-white rounded-2xl shadow-lg p-6">
                <h2 className="text-xl font-bold text-gray-900 mb-4">
                  Sales by Type Distribution
                </h2>
                <ResponsiveContainer width="100%" height={350}>
                  <PieChart>
                    <Pie
                      data={stats.salesByType}
                      cx="50%"
                      cy="50%"
                      labelLine={true}
                      label={(entry) =>
                        `${capitalizeLabel(entry.name)}: ₦${Number(entry.value ?? 0).toLocaleString()}`
                      }
                      outerRadius={100}
                      fill="#8884d8"
                      dataKey="value"
                    >
                      {stats.salesByType.map((_, index) => (
                        <Cell key={`type-cell-${index}`} fill={COLORS[index % COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(value) => `₦${Number(value ?? 0).toLocaleString()}`}
                      contentStyle={{
                        backgroundColor: '#1F2937',
                        border: 'none',
                        borderRadius: '8px',
                        color: '#fff',
                      }}
                    />
                    <Legend
                      verticalAlign="bottom"
                      height={36}
                      formatter={(value) => capitalizeLabel(value)}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
