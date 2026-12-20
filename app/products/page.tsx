'use client';

import { useState, useEffect, useCallback } from 'react';
import { Edit, Trash2, Plus, Package, Loader2, Search, X, Tag, EyeOff } from 'lucide-react';
import Link from 'next/link';
import Navigation from '@/components/Navigation';
import { useToast } from '@/components/Toast';
import { useConfirmModal } from '@/components/ConfirmModal';
import { isSuperAdminRole, usePageGuard } from '@/lib/auth/usePageGuard';
import { normalizeName } from '@/lib/dateUtils';

interface ProductItem {
  _id: string;
  productname: string;
  category?: string;
  productprice: number;
  productweight: number;
}

export default function ProductsPage() {
  const { showToast, ToastContainer } = useToast();
  const { showConfirm, ConfirmModalComponent } = useConfirmModal();

  const { isAuthorized, loading: authLoading, role, permissions } = usePageGuard({
    requiredPermission: 'canViewInventory',
    redirectTo: '/dashboard',
  });

  const isSuperAdmin = isSuperAdminRole(role);
  const canManage = isSuperAdmin || permissions?.canManageInventory === true;

  const [products, setProducts] = useState<ProductItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkCategory, setBulkCategory] = useState('');
  const [savingBulkCat, setSavingBulkCat] = useState(false);

  const fetchProducts = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await fetch('/api/products/list?forInventory=1', {
          signal,
          cache: 'no-store',
        });
        const data = await res.json().catch(() => ({}));
        if (signal?.aborted) return;
        if (!res.ok) {
          showToast(data.error || 'Failed to load products', 'error');
          setProducts([]);
          return;
        }
        setProducts(Array.isArray(data.products) ? data.products : []);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        showToast('Failed to load products', 'error');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    if (!isAuthorized) return;
    const controller = new AbortController();
    void fetchProducts(controller.signal);
    return () => {
      controller.abort();
    };
  }, [isAuthorized, fetchProducts]);

  const handleDelete = (id: string, productName: string) => {
    if (!canManage) {
      showToast('Access denied: You do not have permission to delete products', 'error');
      return;
    }

    showConfirm(
      'Delete Product',
      `Are you sure you want to delete "${productName}"? This action cannot be undone.`,
      async () => {
        setDeletingId(id);
        try {
          const res = await fetch(`/api/products/delete?id=${encodeURIComponent(id)}`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
          });
          if (res.ok) {
            showToast('Product deleted successfully!', 'success');
            await fetchProducts();
          } else {
            const errData = await res.json().catch(() => ({}));
            showToast(errData.error || 'Failed to delete product', 'error');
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

  const toggleSelectProduct = (id: string) => {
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
        body: JSON.stringify({ productIds: selectedIds, category: cleanCat }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast(
          cleanCat
            ? `Assigned "${cleanCat}" to ${selectedIds.length} product(s)`
            : `Cleared category on ${selectedIds.length} product(s)`,
          'success'
        );
        setSelectedIds([]);
        setBulkCategory('');
        await fetchProducts();
      } else {
        showToast(data.message || 'Failed to update category', 'error');
      }
    } catch {
      showToast('Network error updating categories', 'error');
    } finally {
      setSavingBulkCat(false);
    }
  };

  const availableCategories = Array.from(
    new Set(products.map((p) => (p.category || '').trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));

  const filteredProducts = products.filter((product) => {
    if (categoryFilter === '__uncategorized__' && (product.category || '').trim()) {
      return false;
    }
    if (
      categoryFilter !== 'all' &&
      categoryFilter !== '__uncategorized__' &&
      (product.category || '').trim().toLowerCase() !== categoryFilter.toLowerCase()
    ) {
      return false;
    }
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase().trim();
    const nameMatch = (product.productname || '').toLowerCase().includes(term);
    const catMatch = (product.category || '').toLowerCase().includes(term);
    const priceMatch = String(product.productprice ?? '').includes(term);
    const weightMatch = String(product.productweight ?? '').includes(term);
    return nameMatch || catMatch || priceMatch || weightMatch;
  });

  if (authLoading || !isAuthorized) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <Loader2 className="h-10 w-10 text-blue-600 animate-spin" />
      </div>
    );
  }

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
                <Package className="h-8 w-8 text-green-600" />
                <div>
                  <h1 className="text-3xl font-bold text-gray-900">Products (Kilos)</h1>
                  <p className="text-sm text-gray-600 mt-1">Manage products sold by weight</p>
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
                    href="/products/create"
                    className="bg-blue-600 text-white px-6 py-3 rounded-lg font-semibold hover:bg-blue-700 shadow-sm hover:shadow flex items-center gap-2 transition-all cursor-pointer"
                  >
                    <Plus className="h-5 w-5" />
                    Create Product
                  </Link>
                )}
              </div>
            </div>

            {/* Search & Category Filter Bar */}
            <div className="flex flex-col sm:flex-row gap-3 mb-4">
              <div className="relative flex-1">
                <Search className="absolute left-3.5 top-1/2 transform -translate-y-1/2 h-5 w-5 text-gray-400 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Search products by name, category, price, or weight..."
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
                  list="bulk-product-categories"
                  value={bulkCategory}
                  onChange={(e) => setBulkCategory(e.target.value)}
                  placeholder="Category name (e.g. Turkey, Fish)..."
                  className="flex-1 min-w-[180px] px-3 py-1.5 text-xs bg-white border border-indigo-200 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <datalist id="bulk-product-categories">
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

            {/* Search feedback counter */}
            {searchTerm && (
              <div className="mb-4 flex items-center justify-between text-sm text-gray-600 bg-slate-50 px-4 py-2.5 rounded-lg border border-slate-200">
                <span>
                  Found <strong>{filteredProducts.length}</strong> product
                  {filteredProducts.length !== 1 ? 's' : ''} matching &quot;
                  <strong>{searchTerm}</strong>&quot;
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
                <p className="text-gray-600">Loading products...</p>
              </div>
            ) : filteredProducts.length === 0 ? (
              <div className="text-center py-12">
                <Package className="h-16 w-16 text-gray-300 mx-auto mb-4" />
                {searchTerm ? (
                  <>
                    <p className="text-gray-800 font-semibold text-lg mb-1">No matching products</p>
                    <p className="text-gray-500 text-sm mb-4">
                      No products match your search for &quot;{searchTerm}&quot;
                    </p>
                    <button
                      type="button"
                      onClick={() => setSearchTerm('')}
                      className="bg-blue-600 text-white px-4 py-2 rounded-lg font-semibold hover:bg-blue-700 shadow-sm transition-all text-sm inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <X className="h-4 w-4" /> Clear Search
                    </button>
                  </>
                ) : (
                  <>
                    <p className="text-gray-500 text-lg mb-4">No products found</p>
                    {canManage && (
                      <Link
                        href="/products/create"
                        className="bg-blue-600 text-white px-6 py-3 rounded-lg font-semibold hover:bg-blue-700 shadow-sm hover:shadow inline-flex items-center gap-2 transition-all cursor-pointer"
                      >
                        <Plus className="h-5 w-5" />
                        Create Your First Product
                      </Link>
                    )}
                  </>
                )}
              </div>
            ) : (
              <>
                {!searchTerm && (
                  <div className="mb-4 text-sm text-gray-600">
                    Showing {filteredProducts.length} product
                    {filteredProducts.length !== 1 ? 's' : ''}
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
                              aria-label="Select all visible products"
                              checked={
                                filteredProducts.length > 0 &&
                                filteredProducts.every((p) => selectedIds.includes(p._id))
                              }
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedIds(filteredProducts.map((p) => p._id));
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
                        <th className="p-3 text-left font-semibold text-gray-700">Price (per KG)</th>
                        <th className="p-3 text-left font-semibold text-gray-700">Weight (KG)</th>
                        {canManage && (
                          <th className="p-3 text-center font-semibold text-gray-700">Actions</th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredProducts.map((product) => (
                        <tr
                          key={product._id}
                          className="border-t hover:bg-gray-50/70 transition-colors"
                        >
                          {canManage && (
                            <td className="p-3">
                              <input
                                type="checkbox"
                                checked={selectedIds.includes(product._id)}
                                onChange={() => toggleSelectProduct(product._id)}
                                className="h-4 w-4 cursor-pointer"
                              />
                            </td>
                          )}
                          <td className="p-3 font-medium text-gray-900">{product.productname}</td>
                          <td className="p-3">
                            {product.category ? (
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                {product.category}
                              </span>
                            ) : (
                              <span className="text-xs text-gray-400">—</span>
                            )}
                          </td>
                          <td className="p-3 font-mono">
                            ₦{Number(product.productprice || 0).toLocaleString()}/kg
                          </td>
                          <td className="p-3">{product.productweight} KG</td>
                          {canManage && (
                            <td className="p-3 text-center">
                              <div className="flex gap-3 justify-center items-center">
                                <Link
                                  href={`/products/update?id=${encodeURIComponent(product._id)}`}
                                  className="text-blue-600 hover:text-blue-800 font-semibold flex items-center gap-1 transition"
                                >
                                  <Edit className="h-4 w-4" />
                                  Edit
                                </Link>
                                <button
                                  type="button"
                                  onClick={() => handleDelete(product._id, product.productname)}
                                  disabled={deletingId === product._id}
                                  className="text-red-600 hover:text-red-800 font-semibold flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition"
                                >
                                  {deletingId === product._id ? (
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
