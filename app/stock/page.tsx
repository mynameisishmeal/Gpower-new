'use client';

import { useState, useEffect, useCallback, Suspense } from 'react';
import { Edit, Trash2, Package, Loader2, AlertTriangle, X, Search } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import Navigation from '@/components/Navigation';
import { useToast } from '@/components/Toast';
import { useConfirmModal } from '@/components/ConfirmModal';
import { usePageGuard } from '@/lib/auth/usePageGuard';

interface StockRow {
  _id: string;
  stockname: string;
  stockprice: number;
  stockquantity: number;
  stockweight: number;
}

function StockContent() {
  const { showToast, ToastContainer } = useToast();
  const { showConfirm, ConfirmModalComponent } = useConfirmModal();
  const searchParams = useSearchParams();

  const { isAuthorized, loading: authLoading, role, permissions } = usePageGuard({
    requiredPermission: 'canViewInventory',
    redirectTo: '/dashboard',
  });

  const canManage =
    role.trim().toLowerCase() === 'sadmin' || permissions?.canManageInventory === true;

  const [stocks, setStocks] = useState<StockRow[]>([]);
  const [lowThreshold, setLowThreshold] = useState(10);
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'low'>('all');
  const [searchTerm, setSearchTerm] = useState('');

  const filterParam = searchParams.get('filter');
  useEffect(() => {
    setFilter(filterParam === 'low' ? 'low' : 'all');
  }, [filterParam]);

  const fetchStocks = useCallback(async () => {
    setLoading(true);
    try {
      const [stockRes, settingsRes] = await Promise.all([
        fetch('/api/stock/list'),
        fetch('/api/settings/get').catch(() => null),
      ]);

      const data = await stockRes.json().catch(() => ({}));
      if (!stockRes.ok) {
        showToast(data.message || data.error || 'Failed to load stock', 'error');
        return;
      }
      setStocks(Array.isArray(data.stocks) ? data.stocks : []);

      if (settingsRes?.ok) {
        const sData = await settingsRes.json().catch(() => ({}));
        if (typeof sData.settings?.lowStockThreshold === 'number') {
          setLowThreshold(sData.settings.lowStockThreshold);
        }
      }
    } catch {
      showToast('Failed to load stock', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (isAuthorized) {
      void fetchStocks();
    }
  }, [isAuthorized, fetchStocks]);

  const handleDelete = (id: string, stockName: string) => {
    if (!canManage) {
      showToast('Access denied: You do not have permission to delete stock', 'error');
      return;
    }

    showConfirm(
      'Delete Stock',
      `Are you sure you want to delete "${stockName}"? This action cannot be undone.`,
      async () => {
        setDeletingId(id);
        try {
          const res = await fetch(`/api/stock/delete?id=${encodeURIComponent(id)}`, {
            method: 'DELETE',
          });
          if (res.ok) {
            showToast('Stock deleted successfully!', 'success');
            void fetchStocks();
          } else {
            const errData = await res.json().catch(() => ({}));
            showToast(errData.error || 'Failed to delete stock', 'error');
          }
        } catch {
          showToast('An error occurred', 'error');
        } finally {
          setDeletingId(null);
        }
      },
      { type: 'danger', confirmText: 'Delete', cancelText: 'Cancel' }
    );
  };

  if (authLoading || !isAuthorized) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <Loader2 className="h-10 w-10 text-blue-600 animate-spin" />
      </div>
    );
  }

  const lowStockCount = stocks.filter((s) => s.stockquantity < lowThreshold).length;

  const filteredStocks = stocks.filter((s) => {
    if (filter === 'low' && s.stockquantity >= lowThreshold) {
      return false;
    }
    if (!searchTerm.trim()) {
      return true;
    }
    const term = searchTerm.toLowerCase().trim();
    return (
      (s.stockname || '').toLowerCase().includes(term) ||
      String(s.stockprice ?? '').includes(term) ||
      String(s.stockquantity ?? '').includes(term) ||
      String(s.stockweight ?? '').includes(term)
    );
  });

  return (
    <>
      <ToastContainer />
      <ConfirmModalComponent />
      <Navigation />
      <div className="min-h-screen bg-gray-50 p-6">
        <div className="max-w-7xl mx-auto">
          <div className="bg-white rounded-xl shadow-sm border border-slate-200/80 p-6">
            <div className="flex flex-col md:flex-row md:justify-between md:items-center gap-4 mb-6">
              <div className="flex items-center gap-3">
                <Package className="h-8 w-8 text-blue-600" />
                <div>
                  <h1 className="text-3xl font-bold text-gray-900">Stock Management (Cartons)</h1>
                  <p className="text-sm text-gray-600 mt-1">Manage your carton inventory</p>
                </div>
              </div>

              {canManage && (
                <Link
                  href="/stock/add"
                  className="bg-blue-600 text-white px-6 py-3 rounded-lg font-semibold hover:bg-blue-700 shadow-sm hover:shadow flex items-center gap-2 transition-all cursor-pointer"
                >
                  <Package className="h-5 w-5" />
                  Add Stock
                </Link>
              )}
            </div>

            {lowStockCount > 0 && (
              <div className="mb-4 p-4 bg-orange-50 border border-orange-200 rounded-lg flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <AlertTriangle className="h-5 w-5 text-orange-600" />
                  <p className="text-orange-800 font-semibold">
                    {lowStockCount} item{lowStockCount !== 1 ? 's' : ''} running low (less than{' '}
                    {lowThreshold} cartons)
                  </p>
                </div>
                {filter === 'all' && (
                  <button
                    type="button"
                    onClick={() => setFilter('low')}
                    className="px-4 py-2 bg-orange-600 text-white rounded-lg hover:bg-orange-700 font-semibold text-sm cursor-pointer"
                  >
                    View Low Stock
                  </button>
                )}
              </div>
            )}

            {filter === 'low' && (
              <div className="mb-4 p-3 bg-blue-50 border border-blue-200 rounded-lg flex items-center justify-between">
                <p className="text-blue-800 font-semibold">Showing low stock items only</p>
                <button
                  type="button"
                  onClick={() => setFilter('all')}
                  className="flex items-center gap-2 px-3 py-1 bg-blue-600 text-white rounded-lg hover:bg-blue-700 font-semibold text-sm cursor-pointer"
                >
                  <X className="h-4 w-4" />
                  Show All
                </button>
              </div>
            )}

            <div className="relative mb-6">
              <Search className="absolute left-3.5 top-1/2 transform -translate-y-1/2 h-5 w-5 text-gray-400 pointer-events-none" />
              <input
                type="text"
                placeholder="Search carton stock by name, price, quantity, or weight..."
                className="w-full pl-11 pr-10 py-3 bg-white border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all text-sm shadow-sm placeholder:text-gray-400"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors p-1 rounded-full hover:bg-gray-100 cursor-pointer"
                  title="Clear search"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            {searchTerm && (
              <div className="mb-4 flex items-center justify-between text-sm text-gray-600 bg-slate-50 px-4 py-2.5 rounded-lg border border-slate-200">
                <span>
                  Found <strong>{filteredStocks.length}</strong> carton stock item
                  {filteredStocks.length !== 1 ? 's' : ''} matching &quot;
                  <strong>{searchTerm}</strong>&quot;
                  {filter === 'low' && ' (in low stock)'}
                </span>
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="text-xs text-blue-600 hover:text-blue-800 font-semibold hover:underline cursor-pointer"
                >
                  Clear search
                </button>
              </div>
            )}

            {loading ? (
              <div className="flex flex-col items-center justify-center py-12">
                <Loader2 className="h-12 w-12 text-blue-600 animate-spin mb-4" />
                <p className="text-gray-600">Loading stock...</p>
              </div>
            ) : filteredStocks.length === 0 ? (
              <div className="text-center py-12">
                <Package className="h-16 w-16 text-gray-300 mx-auto mb-4" />
                {searchTerm ? (
                  <>
                    <p className="text-gray-800 font-semibold text-lg mb-1">
                      No matching stock items
                    </p>
                    <p className="text-gray-500 text-sm mb-4">
                      No carton stock items match your search for &quot;{searchTerm}&quot;
                      {filter === 'low' && ' in low stock'}
                    </p>
                    <div className="flex justify-center gap-3">
                      <button
                        type="button"
                        onClick={() => setSearchTerm('')}
                        className="bg-blue-600 text-white px-4 py-2 rounded-lg font-semibold hover:bg-blue-700 shadow-sm transition-all text-sm inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <X className="h-4 w-4" /> Clear Search
                      </button>
                      {filter === 'low' && (
                        <button
                          type="button"
                          onClick={() => setFilter('all')}
                          className="bg-gray-100 text-gray-700 px-4 py-2 rounded-lg font-semibold hover:bg-gray-200 transition-all text-sm cursor-pointer"
                        >
                          View All Stock
                        </button>
                      )}
                    </div>
                  </>
                ) : filter === 'low' ? (
                  <>
                    <p className="text-gray-500 text-lg mb-4">No low stock items found</p>
                    <button
                      type="button"
                      onClick={() => setFilter('all')}
                      className="bg-blue-600 text-white px-6 py-3 rounded-lg font-semibold hover:bg-blue-700 shadow-sm hover:shadow inline-flex items-center gap-2 transition-all cursor-pointer"
                    >
                      View All Stock
                    </button>
                  </>
                ) : (
                  <>
                    <p className="text-gray-500 text-lg mb-4">No stock items found</p>
                    {canManage && (
                      <Link
                        href="/stock/add"
                        className="bg-blue-600 text-white px-6 py-3 rounded-lg font-semibold hover:bg-blue-700 shadow-sm hover:shadow inline-flex items-center gap-2 transition-all cursor-pointer"
                      >
                        <Package className="h-5 w-5" />
                        Add Your First Stock
                      </Link>
                    )}
                  </>
                )}
              </div>
            ) : (
              <>
                {!searchTerm && (
                  <div className="mb-4 text-sm text-gray-600">
                    Showing {filteredStocks.length} stock item
                    {filteredStocks.length !== 1 ? 's' : ''}
                    {filter === 'low' && ` (${stocks.length} total)`}
                  </div>
                )}

                <div className="overflow-x-auto">
                  <table className="w-full border-separate border-spacing-0 rounded-lg overflow-hidden">
                    <thead>
                      <tr className="bg-gray-50">
                        <th className="p-3 text-left font-semibold text-gray-700">Name</th>
                        <th className="p-3 text-left font-semibold text-gray-700">Price</th>
                        <th className="p-3 text-left font-semibold text-gray-700">
                          Quantity (Cartons)
                        </th>
                        <th className="p-3 text-left font-semibold text-gray-700">Weight (KG)</th>
                        {canManage && (
                          <th className="p-3 text-center font-semibold text-gray-700">Actions</th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredStocks.map((stock) => (
                        <tr key={stock._id} className="border-t hover:bg-gray-50/70 transition-colors">
                          <td className="p-3 font-medium text-gray-900">{stock.stockname}</td>
                          <td className="p-3 font-mono">
                            ₦{(Number(stock.stockprice) || 0).toLocaleString()}
                          </td>
                          <td className="p-3">
                            <span
                              className={`px-2 py-1 rounded-full text-xs font-semibold ${
                                stock.stockquantity < lowThreshold
                                  ? 'bg-red-100 text-red-700'
                                  : stock.stockquantity < 50
                                  ? 'bg-yellow-100 text-yellow-700'
                                  : 'bg-green-100 text-green-700'
                              }`}
                            >
                              {stock.stockquantity} cartons
                            </span>
                          </td>
                          <td className="p-3">{stock.stockweight} KG</td>
                          {canManage && (
                            <td className="p-3 text-center">
                              <div className="flex gap-3 justify-center items-center">
                                <Link
                                  href={`/stock/update?id=${encodeURIComponent(stock._id)}`}
                                  className="text-blue-600 hover:text-blue-800 font-semibold flex items-center gap-1 transition"
                                >
                                  <Edit className="h-4 w-4" />
                                  Edit
                                </Link>
                                <button
                                  type="button"
                                  onClick={() => handleDelete(stock._id, stock.stockname)}
                                  disabled={deletingId === stock._id}
                                  className="text-red-600 hover:text-red-800 font-semibold flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition"
                                >
                                  {deletingId === stock._id ? (
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                  ) : (
                                    <Trash2 className="h-4 w-4" />
                                  )}
                                  Delete
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

export default function StockPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-gray-50 p-6 flex items-center justify-center">
          <Loader2 className="h-12 w-12 text-blue-600 animate-spin" />
        </div>
      }
    >
      <StockContent />
    </Suspense>
  );
}
