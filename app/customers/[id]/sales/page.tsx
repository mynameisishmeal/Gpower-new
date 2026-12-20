'use client';

import { useState, useEffect } from 'react';
import { useParams } from 'next/navigation';
import Navigation from '@/components/Navigation';
import { usePageGuard } from '@/lib/auth/usePageGuard';
import { ArrowLeft, Calendar, Loader2, Receipt, User } from 'lucide-react';
import Link from 'next/link';

interface CustomerInfo {
  _id: string;
  name: string;
  email?: string;
  phone?: string;
  totalPurchases?: number;
  lastPurchaseDate?: string;
}

interface CustomerSaleRow {
  _id?: string;
  sale_no?: number;
  sharedid?: string;
  productname: string;
  productprice: string | number;
  productquantity: string | number;
  producttotal: string | number;
  paymentmethod?: string;
  saletype?: string;
  seller?: string;
  deviceName?: string;
  saledate: string;
}

export default function CustomerSalesPage() {
  const { isAuthorized, loading: authLoading } = usePageGuard({
    requiredPermission: 'canViewCustomers',
    redirectTo: '/dashboard',
  });
  const params = useParams();
  const customerId = String(params.id || '');

  const [customer, setCustomer] = useState<CustomerInfo | null>(null);
  const [sales, setSales] = useState<CustomerSaleRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalAmount, setTotalAmount] = useState(0);
  const [scopeLabel, setScopeLabel] = useState('');
  const [deviceOptions, setDeviceOptions] = useState<
    Array<{ deviceId: string; name: string; isCurrent: boolean }>
  >([]);
  const [deviceAccess, setDeviceAccess] = useState({
    canViewAllDevices: false,
    canViewOthers: true,
  });
  const [draftFilters, setDraftFilters] = useState({
    date: '',
    saletype: 'all',
    paymentmethod: '',
    deviceId: '',
    sellerScope: '',
  });
  const [appliedFilters, setAppliedFilters] = useState({
    date: '',
    saletype: 'all',
    paymentmethod: '',
    deviceId: '',
    sellerScope: '',
  });

  useEffect(() => {
    if (!isAuthorized) return;
    let active = true;
    const loadDevices = async () => {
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
        // optional dropdown
      }
    };
    void loadDevices();
    return () => {
      active = false;
    };
  }, [isAuthorized]);

  useEffect(() => {
    if (!isAuthorized || !customerId) return;
    let active = true;

    const fetchCustomer = async () => {
      try {
        const res = await fetch(`/api/customers/get?id=${encodeURIComponent(customerId)}`);
        const data = await res.json().catch(() => ({}));
        if (active && res.ok && data.customer) {
          setCustomer(data.customer);
        }
      } catch {
        // non-fatal
      }
    };

    void fetchCustomer();
    return () => {
      active = false;
    };
  }, [customerId, isAuthorized]);

  useEffect(() => {
    if (!isAuthorized || !customerId) return;
    let active = true;
    const controller = new AbortController();

    const fetchSales = async () => {
      setLoading(true);
      setError(null);
      try {
        const qp = new URLSearchParams();
        qp.append('customerId', customerId);
        if (customer?.name) qp.append('customerName', customer.name);
        qp.append('page', String(page));
        qp.append('limit', '200');
        if (appliedFilters.date) qp.append('date', appliedFilters.date);
        if (appliedFilters.saletype && appliedFilters.saletype !== 'all') {
          qp.append('saletype', appliedFilters.saletype);
        }
        if (appliedFilters.paymentmethod) {
          qp.append('paymentmethod', appliedFilters.paymentmethod);
        }
        if (appliedFilters.deviceId) qp.append('deviceId', appliedFilters.deviceId);
        if (appliedFilters.sellerScope === 'mine') qp.append('scope', 'mine');

        const res = await fetch(`/api/sales/list?${qp.toString()}`, {
          signal: controller.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (!active) return;

        if (!res.ok) {
          setError(data.error || 'Failed to load customer sales');
          return;
        }

        setSales(Array.isArray(data.sales) ? data.sales : []);
        setScopeLabel(typeof data.scope?.label === 'string' ? data.scope.label : '');
        setTotalPages(Math.max(1, Number(data.pagination?.totalPages) || 1));
        setTotalAmount(Number(data.pagination?.totalAmount) || 0);
      } catch (err) {
        if (!active || (err instanceof DOMException && err.name === 'AbortError')) return;
        setError('Unable to reach server');
      } finally {
        if (active) setLoading(false);
      }
    };

    void fetchSales();
    return () => {
      active = false;
      controller.abort();
    };
  }, [customerId, customer?.name, page, appliedFilters, isAuthorized]);

  if (authLoading || !isAuthorized) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <Loader2 className="h-10 w-10 text-blue-600 animate-spin" />
      </div>
    );
  }

  const distinctTransactions = new Set(sales.map((s) => s.sharedid || String(s.sale_no || s._id))).size;

  const paymentTotals: Record<string, number> = {};
  sales.forEach((sale) => {
    const method = sale.paymentmethod || 'unknown';
    paymentTotals[method] = (paymentTotals[method] || 0) + (parseFloat(String(sale.producttotal)) || 0);
  });

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-50">
      <Navigation />
      <div className="container mx-auto px-4 py-8">
        <div className="mb-6">
          <Link
            href="/customers"
            className="inline-flex items-center gap-2 text-blue-600 hover:text-blue-800 font-semibold mb-4"
          >
            <ArrowLeft className="h-5 w-5" />
            Back to Customers
          </Link>

          {customer && (
            <div className="bg-white rounded-2xl shadow-lg p-6 mb-6">
              <div className="flex items-center gap-4 mb-4">
                <div className="bg-blue-100 p-3 rounded-full">
                  <User className="h-8 w-8 text-blue-600" />
                </div>
                <div>
                  <h1 className="text-3xl font-bold text-gray-900">{customer.name}</h1>
                  <p className="text-gray-600">
                    {customer.email || customer.phone || 'No contact info'}
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="bg-green-50 rounded-lg p-4">
                  <p className="text-sm text-green-600 font-semibold mb-1">Lifetime Purchases</p>
                  <p className="text-2xl font-bold text-green-700">
                    ₦{(Number(customer.totalPurchases) || 0).toLocaleString()}
                  </p>
                </div>
                <div className="bg-blue-50 rounded-lg p-4">
                  <p className="text-sm text-blue-600 font-semibold mb-1">
                    Transactions (Current View)
                  </p>
                  <p className="text-2xl font-bold text-blue-700">{distinctTransactions}</p>
                </div>
                <div className="bg-purple-50 rounded-lg p-4">
                  <p className="text-sm text-purple-600 font-semibold mb-1">Last Purchase</p>
                  <p className="text-lg font-bold text-purple-700">
                    {customer.lastPurchaseDate
                      ? new Date(customer.lastPurchaseDate).toLocaleDateString()
                      : 'Never'}
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="bg-white rounded-2xl shadow-lg p-6 mb-6">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <h2 className="text-xl font-semibold text-gray-800">Filters</h2>
            {scopeLabel && (
              <span className="inline-flex items-center rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 px-3 py-1 text-xs font-semibold">
                Showing: {scopeLabel}
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Device</label>
              <select
                className="w-full px-4 py-3 border border-gray-300 rounded-lg bg-white"
                value={draftFilters.deviceId}
                onChange={(e) => {
                  const val = e.target.value;
                  setDraftFilters((prev) => ({ ...prev, deviceId: val }));
                  setAppliedFilters((prev) => ({ ...prev, deviceId: val }));
                  setPage(1);
                }}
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
              <label className="block text-sm font-semibold text-gray-700 mb-2">Whose sales</label>
              <select
                className="w-full px-4 py-3 border border-gray-300 rounded-lg bg-white disabled:bg-gray-100"
                value={deviceAccess.canViewOthers ? draftFilters.sellerScope : 'mine'}
                disabled={!deviceAccess.canViewOthers}
                onChange={(e) => {
                  const val = e.target.value;
                  setDraftFilters((prev) => ({ ...prev, sellerScope: val }));
                  setAppliedFilters((prev) => ({ ...prev, sellerScope: val }));
                  setPage(1);
                }}
              >
                <option value="">All sellers on selected device(s)</option>
                <option value="mine">Only my sales</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Date</label>
              <div className="relative">
                <input
                  type="date"
                  className="w-full px-4 py-3 border border-gray-300 rounded-lg"
                  value={draftFilters.date}
                  onChange={(e) => setDraftFilters((prev) => ({ ...prev, date: e.target.value }))}
                />
                <Calendar className="absolute right-3 top-3 h-5 w-5 text-gray-400 pointer-events-none" />
              </div>
            </div>

            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Sale Type</label>
              <select
                className="w-full px-4 py-3 border border-gray-300 rounded-lg"
                value={draftFilters.saletype}
                onChange={(e) =>
                  setDraftFilters((prev) => ({ ...prev, saletype: e.target.value }))
                }
              >
                <option value="all">All</option>
                <option value="Cartons">Cartons</option>
                <option value="Kilos">Kilos</option>
              </select>
            </div>

            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">
                Payment Method
              </label>
              <select
                className="w-full px-4 py-3 border border-gray-300 rounded-lg"
                value={draftFilters.paymentmethod}
                onChange={(e) =>
                  setDraftFilters((prev) => ({ ...prev, paymentmethod: e.target.value }))
                }
              >
                <option value="">All</option>
                <option value="cash">Cash</option>
                <option value="transfer">Transfer</option>
                <option value="card">Card</option>
                <option value="credit">Credit</option>
              </select>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setPage(1);
              setAppliedFilters({ ...draftFilters });
            }}
            className="bg-blue-600 text-white px-6 py-3 rounded-lg hover:bg-blue-700 transition-all font-semibold"
          >
            Apply Filters
          </button>
        </div>

        {error && (
          <div className="mb-6 rounded-xl bg-red-50 border border-red-200 text-red-700 px-4 py-3 text-sm font-medium">
            {error}
          </div>
        )}

        {loading ? (
          <div className="bg-white rounded-2xl shadow-lg p-12 flex flex-col items-center justify-center">
            <Loader2 className="h-12 w-12 text-blue-600 animate-spin mb-4" />
            <p className="text-gray-600 text-lg">Loading sales data...</p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
              <div className="bg-white rounded-2xl shadow-lg p-6">
                <div className="flex justify-between items-center">
                  <span className="text-lg font-semibold text-gray-800">Matching Total:</span>
                  <span className="text-2xl font-bold text-blue-600">
                    ₦{totalAmount.toLocaleString()}
                  </span>
                </div>
              </div>
              {Object.entries(paymentTotals).map(([method, total]) => (
                <div key={method} className="bg-white rounded-2xl shadow-lg p-6">
                  <div className="text-sm text-gray-600 capitalize mb-1">{method} (Page)</div>
                  <div className="text-xl font-bold text-green-600">
                    ₦{total.toLocaleString()}
                  </div>
                </div>
              ))}
            </div>

            <div className="bg-white rounded-2xl shadow-lg overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="bg-gradient-to-r from-blue-600 to-indigo-600 text-white">
                    <tr>
                      <th className="px-4 py-4 text-left text-sm font-semibold">Sale #</th>
                      <th className="px-4 py-4 text-left text-sm font-semibold">Product</th>
                      <th className="px-4 py-4 text-left text-sm font-semibold">Price</th>
                      <th className="px-4 py-4 text-left text-sm font-semibold">Quantity</th>
                      <th className="px-4 py-4 text-left text-sm font-semibold">Total</th>
                      <th className="px-4 py-4 text-left text-sm font-semibold">Payment</th>
                      <th className="px-4 py-4 text-left text-sm font-semibold">Type</th>
                      <th className="px-4 py-4 text-left text-sm font-semibold">Seller</th>
                      <th className="px-4 py-4 text-left text-sm font-semibold">Device</th>
                      <th className="px-4 py-4 text-left text-sm font-semibold">Date</th>
                      <th className="px-4 py-4 text-left text-sm font-semibold">Receipt</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sales.length === 0 ? (
                      <tr>
                        <td colSpan={11} className="px-4 py-8 text-center text-gray-500">
                          No sales found for this customer
                        </td>
                      </tr>
                    ) : (
                      sales.map((sale, i) => (
                        <tr
                          key={sale._id || `${sale.sale_no}-${i}`}
                          className="border-b hover:bg-gray-50 transition-colors"
                        >
                          <td className="px-4 py-3">{sale.sale_no}</td>
                          <td className="px-4 py-3 font-medium">{sale.productname}</td>
                          <td className="px-4 py-3">
                            ₦{(parseFloat(String(sale.productprice)) || 0).toLocaleString()}
                          </td>
                          <td className="px-4 py-3">{sale.productquantity}</td>
                          <td className="px-4 py-3 font-semibold">
                            ₦{(parseFloat(String(sale.producttotal)) || 0).toLocaleString()}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`px-2 py-1 rounded-full text-xs capitalize ${
                                sale.paymentmethod === 'credit'
                                  ? 'bg-orange-100 text-orange-700'
                                  : 'bg-green-100 text-green-700'
                              }`}
                            >
                              {sale.paymentmethod}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`px-2 py-1 rounded-full text-xs ${
                                sale.saletype === 'Cartons'
                                  ? 'bg-blue-100 text-blue-700'
                                  : 'bg-purple-100 text-purple-700'
                              }`}
                            >
                              {sale.saletype}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-sm text-gray-600">{sale.seller || '—'}</td>
                          <td className="px-4 py-3 text-xs text-gray-600">
                            {sale.deviceName || '—'}
                          </td>
                          <td className="px-4 py-3 text-sm">{sale.saledate}</td>
                          <td className="px-4 py-3">
                            {sale.sharedid ? (
                              <Link
                                href={`/receipt?id=${encodeURIComponent(sale.sharedid)}`}
                                className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-800 text-xs font-semibold"
                              >
                                <Receipt className="h-3.5 w-3.5" />
                                View
                              </Link>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {totalPages > 1 && (
                <div className="border-t px-4 py-4 bg-gray-50 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={page <= 1}
                    className="px-4 py-2 border rounded-lg bg-white disabled:opacity-50"
                  >
                    Previous
                  </button>
                  <span className="text-sm text-gray-600">
                    Page {page} of {totalPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    disabled={page >= totalPages}
                    className="px-4 py-2 border rounded-lg bg-white disabled:opacity-50"
                  >
                    Next
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
