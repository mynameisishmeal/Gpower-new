'use client';

import { useState, useEffect, useCallback, Suspense } from 'react';
import { Edit, Trash2, Package, Loader2, AlertTriangle, X, Search, Tag, EyeOff } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import Navigation from '@/components/Navigation';
import { useToast } from '@/components/Toast';
import { useConfirmModal } from '@/components/ConfirmModal';
import { isSuperAdminRole, usePageGuard } from '@/lib/auth/usePageGuard';
import { normalizeName } from '@/lib/dateUtils';

interface StockRow {
  _id: string;
  stockname: string;
  category?: string;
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

  const isSuperAdmin = isSuperAdminRole(role);
  const canManage = isSuperAdmin || permissions?.canManageInventory === true;

  const [stocks, setStocks] = useState<StockRow[]>([]);
  const [lowThreshold, setLowThreshold] = useState(10);
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const filterParam = searchParams.get('filter');
  const [filter, setFilter] = useState<'all' | 'low'>(filterParam === 'low' ? 'low' : 'all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkCategory, setBulkCategory] = useState('');
  const [savingBulkCat, setSavingBulkCat] = useState(false);

  const fetchStocks = useCallback(async () => {
    setLoading(true);
    try {
      const [stockRes, settingsRes] = await Promise.all([
        fetch('/api/stock/list?forInventory=1', { cache: 'no-store' }),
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

  const toggleSelectStock = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleBulkAssignCategory = async (categoryValue: string) => {
    if (!canManage || selectedIds.length === 0 || savingBulkCat) return;
    setSavingBulkCat(true);
    try {
      const cleanCat = normalizeName(categoryValue);
      const res = await fetch('/api/inventory/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stockIds: selectedIds, category: cleanCat }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast(
          cleanCat
            ? `Assigned "${cleanCat}" to ${selectedIds.length} stock item(s)`
            : `Cleared category on ${selectedIds.length} stock item(s)`,
          'success'
        );
        setSelectedIds([]);
        setBulkCategory('');
        void fetchStocks();
      } else {
        showToast(data.message || 'Failed to update category', 'error');
      }
    } catch {
      showToast('Network error updating categories', 'error');
    } finally {
      setSavingBulkCat(false);
    }
  };

  if (authLoading || !isAuthorized) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <Loader2 className="h-10 w-10 text-blue-600 animate-spin" />
      </div>
    );
  }

  const lowStockCount = stocks.filter((s) => s.stockquantity < lowThreshold).length;
  const availableCategories = Array.from(
    new Set(stocks.map((s) => (s.category || '').trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));

  const filteredStocks = stocks.filter((s) => {
    if (filter === 'low' && s.stockquantity >= lowThreshold) {
      return false;
    }
    if (categoryFilter === '__uncategorized__' && (s.category || '').trim()) {
      return false;
    }
    if (
      categoryFilter !== 'all' &&
      categoryFilter !== '__uncategorized__' &&
      (s.category || '').trim().toLowerCase() !== categoryFilter.toLowerCase()
    ) {
      return false;
    }
    if (!searchTerm.trim()) {
      return true;
    }
    const term = searchTerm.toLowerCase().trim();
    return (
      (s.stockname || '').toLowerCase().includes(term) ||
      (s.category || '').toLowerCase().includes(term) ||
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

              <div className="flex flex-wrap items-center gap-2">
                {isSuperAdmin && (
                  <Link
                    href="/users/permissions"
                    className="bg-rose-50 text-rose-700 border border-rose-200 px-4 py-3 rounded-lg font-semibold hover:bg-rose-100 flex items-center gap-2 transition-all text-sm"
                  >
                    <EyeOff className="h-4 w-4" />
                    Hide Per User / Device
                  </Link>
                )}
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

            <div className="flex flex-col sm:flex-row gap-3 mb-4">
              <div className="relative flex-1">
                <Search className="absolute left-3.5 top-1/2 transform -translate-y-1/2 h-5 w-5 text-gray-400 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Search carton stock by name, category, price, quantity, or weight..."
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
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="sm:w-56 px-3.5 py-3 bg-white border border-gray-300 rounded-xl text-sm font-medium text-gray-700 focus:ring-2 focus:ring-blue-500 outline-none"
              >
                <option value="all">All Categories</option>
                <option value="__uncategorized__">Uncategorized</option>
                {availableCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            {canManage && selectedIds.length > 0 && (
              <div className="mb-4 p-3 bg-indigo-50 border border-indigo-200 rounded-xl flex flex-wrap items-center gap-2">
                <Tag className="h-4 w-4 text-indigo-600" />
                <span className="text-xs font-bold text-indigo-900">
                  {selectedIds.length} selected
                </span>
                <input
                  type="text"
                  list="bulk-stock-categories"
                  value={bulkCategory}
                  onChange={(e) => setBulkCategory(e.target.value)}
                  placeholder="Category name (e.g. Turkey, Fish)..."
                  className="flex-1 min-w-[180px] px-3 py-1.5 text-xs bg-white border border-indigo-200 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <datalist id="bulk-stock-categories">
                  {availableCategories.map((cat) => (
                    <option key={cat} value={cat} />
                  ))}
                </datalist>
                <button
                  type="button"
                  disabled={savingBulkCat || !bulkCategory.trim()}
                  onClick={() => void handleBulkAssignCategory(bulkCategory)}
                  className="px-3 py-1.5 bg-indigo-600 text-white rounded-lg text-xs font-bold hover:bg-indigo-700 disabled:opacity-40 cursor-pointer"
                >
                  {savingBulkCat ? 'Saving...' : 'Assign Category'}
                </button>
                <button
                  type="button"
                  disabled={savingBulkCat}
                  onClick={() => void handleBulkAssignCategory('')}
                  className="px-3 py-1.5 bg-white text-gray-700 border border-gray-300 rounded-lg text-xs font-semibold hover:bg-gray-100 disabled:opacity-40 cursor-pointer"
                >
                  Clear Category
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="text-xs text-gray-500 hover:text-gray-800 px-2 py-1 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}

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
                        {canManage && (
                          <th className="p-3 w-10">
                            <input
                              type="checkbox"
                              aria-label="Select all visible stock"
                              checked={
                                filteredStocks.length > 0 &&
                                filteredStocks.every((s) => selectedIds.includes(s._id))
                              }
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedIds(filteredStocks.map((s) => s._id));
                                } else {
                                  setSelectedIds([]);
                                }
                              }}
                              className="h-4 w-4 cursor-pointer"
                            />
                          </th>
                        )}
                        <th className="p-3 text-left font-semibold text-gray-700">Name</th>
                        <th className="p-3 text-left font-semibold text-gray-700">Category</th>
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
                          {canManage && (
                            <td className="p-3">
                              <input
                                type="checkbox"
                                checked={selectedIds.includes(stock._id)}
                                onChange={() => toggleSelectStock(stock._id)}
                                className="h-4 w-4 cursor-pointer"
                              />
                            </td>
                          )}
                          <td className="p-3 font-medium text-gray-900">{stock.stockname}</td>
                          <td className="p-3">
                            {stock.category ? (
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                {stock.category}
                              </span>
                            ) : (
                              <span className="text-xs text-gray-400">—</span>
                            )}
                          </td>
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
