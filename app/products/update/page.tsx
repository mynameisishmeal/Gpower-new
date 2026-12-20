'use client';

import { useState, useEffect, useRef, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Save, ArrowLeft, Loader2, AlertCircle, Sparkles } from 'lucide-react';
import Link from 'next/link';
import Navigation from '@/components/Navigation';
import { useToast } from '@/components/Toast';
import { usePageGuard } from '@/lib/auth/usePageGuard';
import { normalizeName, sanitizeNameWhileTyping } from '@/lib/dateUtils';

interface ProductItem {
  _id: string;
  productname: string;
  category?: string;
  barcode?: string;
  productprice: number;
  productweight: number;
}

function UpdateProductForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const id = searchParams.get('id');
  const { showToast, ToastContainer } = useToast();
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { isAuthorized, loading: authLoading } = usePageGuard({
    requiredPermission: 'canManageInventory',
    redirectTo: '/products',
  });

  const [formData, setFormData] = useState({
    productname: '',
    category: '',
    barcode: '',
    productprice: '',
    productweight: '',
  });
  const [existingCategories, setExistingCategories] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [generatingBarcode, setGeneratingBarcode] = useState(false);
  const [fetchingProduct, setFetchingProduct] = useState(Boolean(id));
  const [loadError, setLoadError] = useState<string | null>(
    id ? null : 'No product ID was provided.'
  );

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isAuthorized) return;
    let active = true;

    const loadProduct = async () => {
      if (!id) {
        setLoadError('No product ID was provided.');
        setFetchingProduct(false);
        return;
      }

      setFetchingProduct(true);
      setLoadError(null);
      try {
        const [res, catRes] = await Promise.all([
          fetch('/api/products/list?forInventory=1'),
          fetch('/api/inventory/categories').catch(() => null),
        ]);
        const data = await res.json().catch(() => ({}));
        if (!active) return;

        if (catRes?.ok) {
          const catData = await catRes.json().catch(() => ({}));
          if (active && Array.isArray(catData.categories)) {
            setExistingCategories(catData.categories);
          }
        }

        if (!res.ok) {
          const message = data.error || 'Failed to load product data';
          setLoadError(message);
          showToast(message, 'error');
          return;
        }

        const list: ProductItem[] = Array.isArray(data.products) ? data.products : [];
        const product = list.find((p) => p._id === id);
        if (product) {
          setLoadError(null);
          setFormData({
            productname: normalizeName(String(product.productname ?? '')),
            category: normalizeName(String(product.category ?? '')),
            barcode: String(product.barcode ?? '').replace(/\s+/g, ''),
            productprice: String(product.productprice ?? ''),
            productweight: String(product.productweight ?? ''),
          });
        } else {
          setLoadError('Product not found.');
          showToast('Product not found', 'error');
        }
      } catch {
        if (active) {
          setLoadError('Failed to load product data.');
          showToast('Failed to load product data', 'error');
        }
      } finally {
        if (active) setFetchingProduct(false);
      }
    };

    void loadProduct();
    return () => {
      active = false;
    };
  }, [id, isAuthorized, showToast]);

  const handleGenerateBarcode = async () => {
    if (generatingBarcode) return;
    setGeneratingBarcode(true);
    try {
      const res = await fetch('/api/inventory/barcode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.barcode) {
        setFormData((prev) => ({ ...prev, barcode: data.barcode }));
        showToast(`Generated barcode: ${data.barcode}`, 'success');
      } else {
        showToast(data.message || 'Failed to generate barcode', 'error');
      }
    } catch {
      showToast('Network error generating barcode', 'error');
    } finally {
      setGeneratingBarcode(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthorized || !id || loadError) {
      showToast('Access denied or invalid product.', 'error');
      return;
    }

    const cleanName = normalizeName(formData.productname);
    const cleanBarcode = formData.barcode.replace(/\s+/g, '');
    if (!cleanName) {
      showToast('Product name cannot be empty or blank spaces', 'error');
      return;
    }

    setSubmitting(true);
    let redirected = false;
    try {
      const res = await fetch('/api/products/update', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id,
          ...formData,
          productname: cleanName,
          category: normalizeName(formData.category),
          barcode: cleanBarcode,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        redirected = true;
        showToast('Product updated successfully!', 'success');
        redirectTimerRef.current = setTimeout(() => {
          router.push('/products');
        }, 600);
      } else {
        showToast(data.error || 'Failed to update product', 'error');
      }
    } catch {
      showToast('Network error updating product', 'error');
    } finally {
      if (!redirected) {
        setSubmitting(false);
      }
    }
  };

  if (authLoading || !isAuthorized) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-6">
        <div className="text-center">
          <Loader2 className="h-10 w-10 text-blue-600 animate-spin mx-auto mb-3" />
          <p className="text-sm font-semibold text-gray-700">Verifying product permissions...</p>
        </div>
      </div>
    );
  }

  return (
    <>
      <ToastContainer />
      <Navigation />
      <div className="min-h-screen bg-gray-50 p-6">
        <div className="max-w-3xl mx-auto">
          <div className="bg-white rounded-xl shadow-sm border border-slate-200/80 p-8">
            <div className="flex items-center gap-4 mb-6">
              <Link
                href="/products"
                className="bg-gray-200 text-gray-700 p-2 rounded-lg hover:bg-gray-300 transition-colors"
              >
                <ArrowLeft className="h-5 w-5" />
              </Link>
              <div>
                <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">
                  Update Product (Kilos)
                </h1>
                <p className="text-xs sm:text-sm text-gray-500 mt-0.5">
                  Modify product name, price, and weight
                </p>
              </div>
            </div>

            {fetchingProduct ? (
              <div className="py-12 text-center">
                <Loader2 className="h-8 w-8 text-blue-600 animate-spin mx-auto mb-2" />
                <p className="text-sm text-gray-500">Loading product details...</p>
              </div>
            ) : loadError ? (
              <div className="py-12 text-center">
                <AlertCircle className="h-12 w-12 text-red-500 mx-auto mb-3" />
                <p className="text-gray-800 font-semibold text-lg mb-2">{loadError}</p>
                <Link
                  href="/products"
                  className="inline-flex items-center gap-2 mt-4 bg-blue-600 text-white px-5 py-2.5 rounded-lg font-semibold hover:bg-blue-700 transition"
                >
                  <ArrowLeft className="h-4 w-4" />
                  Back to Products
                </Link>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-6">
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">
                    Product Name
                  </label>
                  <input
                    type="text"
                    required
                    className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                    value={formData.productname}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        productname: sanitizeNameWhileTyping(e.target.value),
                      })
                    }
                    onBlur={() =>
                      setFormData((prev) => ({
                        ...prev,
                        productname: normalizeName(prev.productname),
                      }))
                    }
                  />
                  <p className="text-xs text-gray-500 mt-1">
                    Leading, trailing, and extra spaces are automatically blocked.
                  </p>
                </div>

                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">
                    Category (Optional — e.g. Turkey, Fish, Chicken, Drinks)
                  </label>
                  <input
                    type="text"
                    list="update-product-category-suggestions"
                    maxLength={60}
                    placeholder="Type a new category or pick an existing one"
                    className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                    value={formData.category}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        category: sanitizeNameWhileTyping(e.target.value),
                      })
                    }
                    onBlur={() =>
                      setFormData((prev) => ({
                        ...prev,
                        category: normalizeName(prev.category),
                      }))
                    }
                  />
                  <datalist id="update-product-category-suggestions">
                    {existingCategories.map((cat) => (
                      <option key={cat} value={cat} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">
                    Barcode (Optional — Scan or Generate)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Scan barcode or leave blank"
                      className="flex-1 p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none font-mono"
                      value={formData.barcode}
                      onChange={(e) =>
                        setFormData({ ...formData, barcode: e.target.value.replace(/\s+/g, '') })
                      }
                    />
                    <button
                      type="button"
                      onClick={() => void handleGenerateBarcode()}
                      disabled={generatingBarcode}
                      className="px-4 py-3 bg-indigo-600 text-white rounded-lg font-semibold hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
                    >
                      <Sparkles className="h-4 w-4" />
                      {generatingBarcode ? '...' : 'Generate'}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">
                    Price per KG (₦)
                  </label>
                  <input
                    type="number"
                    required
                    step="0.01"
                    min="0"
                    className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    value={formData.productprice}
                    onChange={(e) => setFormData({ ...formData, productprice: e.target.value })}
                  />
                </div>

                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">
                    Weight (KG)
                  </label>
                  <input
                    type="number"
                    required
                    step="any"
                    min="0"
                    className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    value={formData.productweight}
                    onChange={(e) => setFormData({ ...formData, productweight: e.target.value })}
                  />
                </div>

                <div className="flex items-center gap-3 pt-2">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex-1 bg-blue-600 text-white px-6 py-3.5 rounded-lg font-bold hover:bg-blue-700 shadow-sm hover:shadow flex items-center justify-center gap-2 transition-all disabled:opacity-50 cursor-pointer"
                  >
                    {submitting ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      <Save className="h-5 w-5" />
                    )}
                    <span>{submitting ? 'Saving Changes...' : 'Update Product'}</span>
                  </button>
                  <Link
                    href="/products"
                    className="px-5 py-3.5 border border-gray-300 rounded-lg font-semibold text-gray-700 hover:bg-gray-100 transition text-center"
                  >
                    Cancel
                  </Link>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

export default function UpdateProductPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-gray-50 p-6 flex items-center justify-center">
          <Loader2 className="h-10 w-10 text-blue-600 animate-spin" />
        </div>
      }
    >
      <UpdateProductForm />
    </Suspense>
  );
}
