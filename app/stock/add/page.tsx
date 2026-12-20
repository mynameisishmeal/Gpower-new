'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, ArrowLeft, Loader2, Sparkles } from 'lucide-react';
import Link from 'next/link';
import Navigation from '@/components/Navigation';
import { useToast } from '@/components/Toast';
import { usePageGuard } from '@/lib/auth/usePageGuard';
import { normalizeName, sanitizeNameWhileTyping } from '@/lib/dateUtils';

export default function AddStockPage() {
  const router = useRouter();
  const { showToast, ToastContainer } = useToast();
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
    };
  }, []);

  const { isAuthorized, loading: authLoading } = usePageGuard({
    requiredPermission: 'canManageInventory',
    redirectTo: '/stock',
  });

  const [formData, setFormData] = useState({
    stockname: '',
    category: '',
    barcode: '',
    stockprice: '',
    stockquantity: '',
    stockweight: '',
  });
  const [existingCategories, setExistingCategories] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [generatingBarcode, setGeneratingBarcode] = useState(false);

  useEffect(() => {
    if (!isAuthorized) return;
    let active = true;
    const loadCategories = async () => {
      try {
        const res = await fetch('/api/inventory/categories');
        const data = await res.json().catch(() => ({}));
        if (active && res.ok && Array.isArray(data.categories)) {
          setExistingCategories(data.categories);
        }
      } catch {
        // non-fatal
      }
    };
    void loadCategories();
    return () => {
      active = false;
    };
  }, [isAuthorized]);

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
    if (!isAuthorized || submitting) return;

    const cleanName = normalizeName(formData.stockname);
    const cleanBarcode = formData.barcode.replace(/\s+/g, '');
    if (!cleanName) {
      showToast('Stock name is required and cannot be blank spaces', 'error');
      return;
    }

    setSubmitting(true);
    let succeeded = false;
    try {
      const res = await fetch('/api/stock/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...formData,
          stockname: cleanName,
          category: normalizeName(formData.category),
          barcode: cleanBarcode,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        succeeded = true;
        showToast('Stock added successfully!', 'success');
        redirectTimerRef.current = setTimeout(() => {
          router.push('/stock');
        }, 600);
      } else {
        showToast(data.error || 'Failed to add stock', 'error');
      }
    } catch {
      showToast('Network error creating stock', 'error');
    } finally {
      if (!succeeded) {
        setSubmitting(false);
      }
    }
  };

  if (authLoading || !isAuthorized) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-6">
        <div className="text-center">
          <Loader2 className="h-10 w-10 text-blue-600 animate-spin mx-auto mb-3" />
          <p className="text-sm font-semibold text-gray-700">
            Verifying stock management permissions...
          </p>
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
                href="/stock"
                className="bg-gray-200 text-gray-700 p-2 rounded-lg hover:bg-gray-300 transition-colors"
              >
                <ArrowLeft className="h-5 w-5" />
              </Link>
              <div>
                <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">
                  Add New Stock (Cartons)
                </h1>
                <p className="text-xs sm:text-sm text-gray-500 mt-0.5">
                  Register new carton inventory into system
                </p>
              </div>
            </div>

            <form onSubmit={handleSubmit} className="space-y-6">
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">Stock Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Titus Sardine"
                  className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                  value={formData.stockname}
                  onChange={(e) =>
                    setFormData({ ...formData, stockname: sanitizeNameWhileTyping(e.target.value) })
                  }
                  onBlur={() =>
                    setFormData((prev) => ({ ...prev, stockname: normalizeName(prev.stockname) }))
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
                  list="stock-category-suggestions"
                  maxLength={60}
                  placeholder="Type a new category or pick an existing one"
                  className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                  value={formData.category}
                  onChange={(e) =>
                    setFormData({ ...formData, category: sanitizeNameWhileTyping(e.target.value) })
                  }
                  onBlur={() =>
                    setFormData((prev) => ({ ...prev, category: normalizeName(prev.category) }))
                  }
                />
                <datalist id="stock-category-suggestions">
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
                  Price per Carton (₦)
                </label>
                <input
                  type="number"
                  required
                  step="0.01"
                  min="0"
                  placeholder="0.00"
                  className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  value={formData.stockprice}
                  onChange={(e) => setFormData({ ...formData, stockprice: e.target.value })}
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">
                  Quantity (Cartons)
                </label>
                <input
                  type="number"
                  required
                  step="any"
                  min="0"
                  placeholder="0"
                  className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  value={formData.stockquantity}
                  onChange={(e) => setFormData({ ...formData, stockquantity: e.target.value })}
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">
                  Weight per Carton (KG)
                </label>
                <input
                  type="number"
                  required
                  step="any"
                  min="0"
                  placeholder="e.g. 20"
                  className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  value={formData.stockweight}
                  onChange={(e) => setFormData({ ...formData, stockweight: e.target.value })}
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
                    <Plus className="h-5 w-5" />
                  )}
                  <span>{submitting ? 'Adding Stock...' : 'Save Stock'}</span>
                </button>
                <Link
                  href="/stock"
                  className="px-5 py-3.5 border border-gray-300 rounded-lg font-semibold text-gray-700 hover:bg-gray-100 transition text-center"
                >
                  Cancel
                </Link>
              </div>
            </form>
          </div>
        </div>
      </div>
    </>
  );
}
