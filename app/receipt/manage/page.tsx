'use client';

import { useState, useCallback, useEffect } from 'react';
import Link from 'next/link';
import Navigation from '@/components/Navigation';
import { Trash2, Receipt } from 'lucide-react';
import { usePageGuard } from '@/lib/auth/usePageGuard';
import { useToast } from '@/components/Toast';
import { useConfirmModal } from '@/components/ConfirmModal';

interface ReceiptRow {
  _id?: string;
  sharedid: string;
  sale_no: string | number;
  productname: string;
  productprice: string | number;
  productquantity: string | number;
  producttotal: string | number;
  saletype: string;
  paymentmethod: string;
  seller: string;
  deviceName?: string;
  datentime: string;
}

export default function ReceiptManagePage() {
  const { isAuthorized, loading: authLoading } = usePageGuard({
    requiredPermission: 'canManageReceipts',
    redirectTo: '/dashboard',
  });
  const { showToast, ToastContainer } = useToast();
  const { showConfirm, ConfirmModalComponent } = useConfirmModal();

  const [receipts, setReceipts] = useState<ReceiptRow[]>([]);
  const [scopeLabel, setScopeLabel] = useState('');
  const [loading, setLoading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deviceOptions, setDeviceOptions] = useState<
    Array<{ deviceId: string; name: string; isCurrent: boolean }>
  >([]);
  const [deviceAccess, setDeviceAccess] = useState({
    canViewAllDevices: false,
    canViewOthers: true,
  });
  const [filters, setFilters] = useState({
    date: '',
    seller: '',
    saletype: '',
    paymentmethod: '',
    deviceId: '',
    sellerScope: '',
  });
  const [appliedFilters, setAppliedFilters] = useState({
    date: '',
    seller: '',
    saletype: '',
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

  const fetchReceipts = useCallback(
    async (targetFilters = filters) => {
      setLoading(true);
      try {
        const snapshot = { ...targetFilters };
        setAppliedFilters(snapshot);
        const params = new URLSearchParams();
        if (snapshot.date) params.append('date', snapshot.date);
        if (deviceAccess.canViewOthers && snapshot.sellerScope !== 'mine' && snapshot.seller.trim()) {
          params.append('seller', snapshot.seller.trim());
        }
        if (snapshot.saletype) params.append('saletype', snapshot.saletype);
        if (snapshot.paymentmethod) params.append('paymentmethod', snapshot.paymentmethod);
        if (snapshot.deviceId) params.append('deviceId', snapshot.deviceId);
        if (!deviceAccess.canViewOthers || snapshot.sellerScope === 'mine') {
          params.append('scope', 'mine');
        }

        const res = await fetch(`/api/receipt/filter?${params.toString()}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.success === false) {
          showToast(data.message || data.error || 'Failed to load receipts', 'error');
          return;
        }

        setReceipts(Array.isArray(data.sales) ? data.sales : []);
        setScopeLabel(typeof data.scope?.label === 'string' ? data.scope.label : '');
      } catch {
        showToast('Failed to fetch receipts', 'error');
      } finally {
        setLoading(false);
      }
    },
    [filters, deviceAccess.canViewOthers, showToast]
  );

  const deleteBySharedId = (sharedid: string) => {
    const scopeSnapshot = { ...appliedFilters };
    showConfirm(
      'Delete Entire Receipt',
      `Delete ALL items under Receipt ID "${sharedid}"? Stock and customer totals will be reversed.`,
      async () => {
        setDeleting(true);
        try {
          const params = new URLSearchParams({ sharedid });
          if (scopeSnapshot.deviceId) params.set('deviceId', scopeSnapshot.deviceId);
          if (!deviceAccess.canViewOthers || scopeSnapshot.sellerScope === 'mine') {
            params.set('scope', 'mine');
          }
          const res = await fetch(`/api/receipt/filter?${params.toString()}`, { method: 'DELETE' });
          const data = await res.json().catch(() => ({}));
          if (res.ok && data.success) {
            showToast(data.message || 'Receipt deleted', 'success');
            await fetchReceipts(scopeSnapshot);
          } else {
            showToast(data.message || data.error || 'Failed to delete receipt', 'error');
          }
        } catch {
          showToast('Error deleting receipt', 'error');
        } finally {
          setDeleting(false);
        }
      },
      { confirmText: 'Delete Receipt', type: 'danger' }
    );
  };

  const deleteByDate = () => {
    if (!appliedFilters.date) {
      showToast('Select a date and click Search first before deleting by date', 'warning');
      return;
    }

    const scopeSnapshot = { ...appliedFilters };
    showConfirm(
      'Delete All Receipts for Date',
      `Delete ALL sales/receipts for ${scopeSnapshot.date} in "${scopeLabel || 'current scope'}"? Stock and customer totals will be reversed.`,
      async () => {
        setDeleting(true);
        try {
          const params = new URLSearchParams({ date: scopeSnapshot.date });
          if (scopeSnapshot.deviceId) params.set('deviceId', scopeSnapshot.deviceId);
          if (!deviceAccess.canViewOthers || scopeSnapshot.sellerScope === 'mine') {
            params.set('scope', 'mine');
          }
          const res = await fetch(`/api/receipt/filter?${params.toString()}`, { method: 'DELETE' });
          const data = await res.json().catch(() => ({}));
          if (res.ok && data.success) {
            showToast(data.message || 'Receipts deleted', 'success');
            await fetchReceipts(scopeSnapshot);
          } else {
            showToast(data.message || data.error || 'No receipts deleted', 'error');
          }
        } catch {
          showToast('Error deleting receipts by date', 'error');
        } finally {
          setDeleting(false);
        }
      },
      { confirmText: 'Delete All', type: 'danger' }
    );
  };

  if (authLoading || !isAuthorized) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-600" />
      </div>
    );
  }

  const total = receipts.reduce(
    (sum, r) => sum + (parseFloat(String(r.producttotal)) || 0),
    0
  );

  return (
    <>
      <ToastContainer />
      <ConfirmModalComponent />
      <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-50">
        <Navigation />
        <div className="container mx-auto px-4 py-8">
          <div className="mb-8">
            <h1 className="text-4xl font-bold bg-gradient-to-r from-blue-600 to-indigo-600 bg-clip-text text-transparent">
              Receipt Management
            </h1>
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
              <select
                value={filters.deviceId}
                onChange={(e) => setFilters({ ...filters, deviceId: e.target.value })}
                className="px-4 py-3 border border-gray-300 rounded-lg bg-white"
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
              <select
                value={deviceAccess.canViewOthers ? filters.sellerScope : 'mine'}
                disabled={!deviceAccess.canViewOthers}
                onChange={(e) => setFilters({ ...filters, sellerScope: e.target.value })}
                className="px-4 py-3 border border-gray-300 rounded-lg bg-white"
              >
                <option value="">All sellers on selected device(s)</option>
                <option value="mine">Only my sales</option>
              </select>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-4">
              <input
                type="date"
                value={filters.date}
                onChange={(e) => setFilters({ ...filters, date: e.target.value })}
                className="px-4 py-3 border border-gray-300 rounded-lg"
              />
              <input
                type="text"
                placeholder={
                  !deviceAccess.canViewOthers || filters.sellerScope === 'mine'
                    ? 'Locked to your own sales'
                    : 'Seller'
                }
                disabled={!deviceAccess.canViewOthers || filters.sellerScope === 'mine'}
                value={
                  !deviceAccess.canViewOthers || filters.sellerScope === 'mine'
                    ? ''
                    : filters.seller
                }
                onChange={(e) => setFilters({ ...filters, seller: e.target.value })}
                className="px-4 py-3 border border-gray-300 rounded-lg disabled:bg-gray-100 disabled:cursor-not-allowed"
              />
              <select
                value={filters.saletype}
                onChange={(e) => setFilters({ ...filters, saletype: e.target.value })}
                className="px-4 py-3 border border-gray-300 rounded-lg"
              >
                <option value="">All Sale Types</option>
                <option value="Kilos">Kilos</option>
                <option value="Cartons">Cartons</option>
              </select>
              <select
                value={filters.paymentmethod}
                onChange={(e) => setFilters({ ...filters, paymentmethod: e.target.value })}
                className="px-4 py-3 border border-gray-300 rounded-lg"
              >
                <option value="">All Payment Methods</option>
                <option value="cash">Cash</option>
                <option value="transfer">Transfer</option>
                <option value="card">Card</option>
                <option value="credit">Credit</option>
              </select>
            </div>
            <div className="flex gap-4">
              <button
                type="button"
                onClick={() => void fetchReceipts()}
                disabled={loading}
                className="px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-all disabled:opacity-50"
              >
                {loading ? 'Searching...' : 'Search'}
              </button>
              <button
                type="button"
                onClick={deleteByDate}
                disabled={deleting}
                className="px-6 py-3 bg-red-600 text-white rounded-lg hover:bg-red-700 transition-all disabled:opacity-50"
              >
                Delete by Date
              </button>
            </div>
          </div>

          <div className="bg-white rounded-2xl shadow-lg p-6">
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-xl font-semibold text-gray-800">
                Results ({receipts.length})
              </h2>
              <div className="text-2xl font-bold text-blue-600">
                Total: ₦{total.toLocaleString()}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-4 py-3 text-left text-sm font-semibold text-gray-700">Receipt ID</th>
                    <th className="px-4 py-3 text-left text-sm font-semibold text-gray-700">Sale No</th>
                    <th className="px-4 py-3 text-left text-sm font-semibold text-gray-700">Product</th>
                    <th className="px-4 py-3 text-left text-sm font-semibold text-gray-700">Price</th>
                    <th className="px-4 py-3 text-left text-sm font-semibold text-gray-700">Qty</th>
                    <th className="px-4 py-3 text-left text-sm font-semibold text-gray-700">Total</th>
                    <th className="px-4 py-3 text-left text-sm font-semibold text-gray-700">Type</th>
                    <th className="px-4 py-3 text-left text-sm font-semibold text-gray-700">Payment</th>
                    <th className="px-4 py-3 text-left text-sm font-semibold text-gray-700">Seller</th>
                    <th className="px-4 py-3 text-left text-sm font-semibold text-gray-700">Device</th>
                    <th className="px-4 py-3 text-left text-sm font-semibold text-gray-700">Date</th>
                    <th className="px-4 py-3 text-left text-sm font-semibold text-gray-700">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {receipts.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="px-4 py-8 text-center text-gray-500">
                        {loading ? 'Loading receipts...' : 'No receipts found. Click Search to load records.'}
                      </td>
                    </tr>
                  ) : (
                    receipts.map((r, idx) => (
                      <tr key={r._id || `${r.sharedid}-${idx}`} className="border-b hover:bg-gray-50">
                        <td className="px-4 py-3 font-mono text-xs">{r.sharedid}</td>
                        <td className="px-4 py-3">{r.sale_no}</td>
                        <td className="px-4 py-3">{r.productname}</td>
                        <td className="px-4 py-3">
                          ₦{(parseFloat(String(r.productprice)) || 0).toLocaleString()}
                        </td>
                        <td className="px-4 py-3">{r.productquantity}</td>
                        <td className="px-4 py-3">
                          ₦{(parseFloat(String(r.producttotal)) || 0).toLocaleString()}
                        </td>
                        <td className="px-4 py-3">{r.saletype}</td>
                        <td className="px-4 py-3 capitalize">{r.paymentmethod}</td>
                        <td className="px-4 py-3">{r.seller}</td>
                        <td className="px-4 py-3 text-xs text-gray-600">{r.deviceName || '—'}</td>
                        <td className="px-4 py-3">{r.datentime}</td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            {r.sharedid && (
                              <Link
                                href={`/receipt?id=${encodeURIComponent(r.sharedid)}`}
                                title="View receipt"
                                className="text-blue-600 hover:text-blue-800"
                              >
                                <Receipt size={18} />
                              </Link>
                            )}
                            <button
                              type="button"
                              onClick={() => deleteBySharedId(r.sharedid)}
                              disabled={deleting}
                              title="Delete entire receipt"
                              className="text-red-500 hover:text-red-700 disabled:opacity-50"
                            >
                              <Trash2 size={18} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
