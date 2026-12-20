'use client';

import { useState, useEffect, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Navigation from '@/components/Navigation';
import { usePageGuard } from '@/lib/auth/usePageGuard';

interface SaleRow {
  _id?: string;
  sale_no?: number;
  productname: string;
  productquantity: string | number;
  producttotal: string | number;
  deviceName?: string;
  saledate: string;
}

function SoldByContent() {
  const { isAuthorized, loading: authLoading } = usePageGuard({
    requiredPermission: 'canViewSales',
    redirectTo: '/dashboard',
  });
  const searchParams = useSearchParams();
  const sellerParam = searchParams.get('seller')?.trim() || '';
  const [sales, setSales] = useState<SaleRow[]>([]);
  const [totalAmount, setTotalAmount] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  const [scopeLabel, setScopeLabel] = useState('');
  const [deviceOptions, setDeviceOptions] = useState<
    Array<{ deviceId: string; name: string; isCurrent: boolean }>
  >([]);
  const [canViewAllDevices, setCanViewAllDevices] = useState(false);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  // Key pagination by seller+device so changing filters automatically resets to page 1 without setState-in-effect
  const scopeKey = `${sellerParam}|${selectedDeviceId}`;
  const [pageState, setPageState] = useState<{ key: string; page: number }>({
    key: scopeKey,
    page: 1,
  });
  const page = pageState.key === scopeKey ? pageState.page : 1;
  const setPage = (updater: (prev: number) => number) => {
    setPageState((prev) => {
      const base = prev.key === scopeKey ? prev.page : 1;
      return { key: scopeKey, page: updater(base) };
    });
  };
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
        setCanViewAllDevices(Boolean(data.canViewAllDevices));
      } catch {
        // optional device picker
      }
    };
    void loadDevices();
    return () => {
      active = false;
    };
  }, [isAuthorized]);

  useEffect(() => {
    if (!isAuthorized) return;
    const controller = new AbortController();
    let active = true;

    const load = async () => {
      setError(null);

      if (!sellerParam) {
        setSales([]);
        setTotalAmount(0);
        setTotalCount(0);
        setTotalPages(1);
        setLoading(false);
        return;
      }

      setLoading(true);
      try {
        const params = new URLSearchParams({
          seller: sellerParam,
          page: String(page),
          limit: '100',
        });
        if (selectedDeviceId) params.set('deviceId', selectedDeviceId);
        const res = await fetch(`/api/sales/list?${params.toString()}`, {
          signal: controller.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (!active) return;

        if (!res.ok) {
          setError(data.error || 'Failed to load seller sales');
          return;
        }

        setSales(Array.isArray(data.sales) ? data.sales : []);
        setScopeLabel(typeof data.scope?.label === 'string' ? data.scope.label : '');
        setTotalAmount(Number(data.pagination?.totalAmount) || 0);
        setTotalCount(Number(data.pagination?.total) || 0);
        setTotalPages(Number(data.pagination?.totalPages) || 1);
      } catch (err) {
        if (!active || (err instanceof DOMException && err.name === 'AbortError')) return;
        setError('Unable to reach server');
      } finally {
        if (active) setLoading(false);
      }
    };

    void load();

    return () => {
      active = false;
      controller.abort();
    };
  }, [sellerParam, selectedDeviceId, page, isAuthorized]);

  if (authLoading || !isAuthorized) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-600" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <Navigation />
      <div className="max-w-6xl mx-auto p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h1 className="text-2xl font-bold mb-1">
              {sellerParam ? `Sales by ${sellerParam}` : 'Seller Sales Report'}
            </h1>
            <p className="text-sm text-gray-600">
              {totalCount.toLocaleString()} total record(s)
              {scopeLabel ? ` · ${scopeLabel}` : ''}
            </p>
          </div>
          <select
            value={selectedDeviceId}
            onChange={(e) => setSelectedDeviceId(e.target.value)}
            aria-label="Filter seller sales by device"
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white"
          >
            <option value="">{canViewAllDevices ? 'All devices' : 'This device'}</option>
            {!canViewAllDevices && deviceOptions.length > 1 && (
              <option value="all">All my permitted devices</option>
            )}
            {canViewAllDevices && <option value="current">This device only</option>}
            {deviceOptions.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.name}
                {d.isCurrent ? ' (this device)' : ''}
              </option>
            ))}
          </select>
        </div>

        {error && (
          <div className="mb-4 rounded-lg bg-red-50 border border-red-200 text-red-700 px-4 py-3 text-sm">
            {error}
          </div>
        )}

        {!sellerParam ? (
          <div className="bg-white rounded-xl border p-8 text-center text-gray-500">
            No seller parameter provided. Pass <code>?seller=email@example.com</code>.
          </div>
        ) : loading ? (
          <div className="p-8 text-center text-gray-500">Loading sales...</div>
        ) : (
          <>
            <div className="overflow-x-auto bg-white rounded-xl shadow border">
              <table className="w-full">
                <thead>
                  <tr className="bg-gray-100 text-left">
                    <th className="p-3">Sale #</th>
                    <th className="p-3">Product</th>
                    <th className="p-3">Quantity</th>
                    <th className="p-3">Total</th>
                    <th className="p-3">Device</th>
                    <th className="p-3">Date</th>
                  </tr>
                </thead>
                <tbody>
                  {sales.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-gray-500">
                        No sales recorded for {sellerParam}.
                      </td>
                    </tr>
                  ) : (
                    sales.map((sale, i) => (
                      <tr key={sale._id || `${sale.sale_no}-${i}`} className="border-t">
                        <td className="p-3">{sale.sale_no}</td>
                        <td className="p-3">{sale.productname}</td>
                        <td className="p-3">{sale.productquantity}</td>
                        <td className="p-3">
                          ₦{(parseFloat(String(sale.producttotal)) || 0).toFixed(2)}
                        </td>
                        <td className="p-3 text-xs text-gray-600">{sale.deviceName || '—'}</td>
                        <td className="p-3">{sale.saledate}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="mt-4 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page <= 1}
                  className="px-4 py-2 rounded border bg-white disabled:opacity-50"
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
                  className="px-4 py-2 rounded border bg-white disabled:opacity-50"
                >
                  Next
                </button>
              </div>
            )}

            <div className="mt-6 text-xl font-bold">
              Total (All Matching Sales): ₦{totalAmount.toFixed(2)}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default function SoldByPage() {
  return (
    <Suspense fallback={<div className="p-6">Loading...</div>}>
      <SoldByContent />
    </Suspense>
  );
}
