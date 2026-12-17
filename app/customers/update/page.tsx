'use client';

import { useState, useEffect, useRef, Suspense } from 'react';
import Navigation from '@/components/Navigation';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { useToast } from '@/components/Toast';
import { usePageGuard } from '@/lib/auth/usePageGuard';
import { normalizeName, sanitizeNameWhileTyping } from '@/lib/dateUtils';

function UpdateCustomerForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const customerId = searchParams.get('id');
  const { isAuthorized, loading: authLoading } = usePageGuard({
    requiredPermission: 'canManageCustomers',
    redirectTo: '/customers',
  });
  const { showToast, ToastContainer } = useToast();
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
    };
  }, []);

  const [fetching, setFetching] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    phone: '',
    address: '',
  });

  useEffect(() => {
    if (!isAuthorized) return;
    let active = true;

    const fetchCustomer = async () => {
      if (!customerId) {
        setNotFound(true);
        setFetching(false);
        return;
      }

      setFetching(true);
      setNotFound(false);
      try {
        const res = await fetch(`/api/customers/get?id=${encodeURIComponent(customerId)}`);
        const data = await res.json().catch(() => ({}));
        if (!active) return;

        if (!res.ok || !data.customer) {
          setNotFound(true);
          showToast(data.error || 'Customer not found', 'error');
          return;
        }

        setFormData({
          name: normalizeName(data.customer.name || ''),
          email: (data.customer.email || '').trim(),
          phone: (data.customer.phone || '').trim(),
          address: (data.customer.address || '').trim(),
        });
      } catch {
        if (active) {
          setNotFound(true);
          showToast('Failed to load customer details', 'error');
        }
      } finally {
        if (active) setFetching(false);
      }
    };

    void fetchCustomer();
    return () => {
      active = false;
    };
  }, [customerId, isAuthorized, showToast]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerId || submitting) return;

    const cleanName = normalizeName(formData.name);
    if (!cleanName) {
      showToast('Customer name cannot be blank spaces', 'error');
      return;
    }

    setSubmitting(true);
    let succeeded = false;
    try {
      const res = await fetch('/api/customers/update', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: customerId,
          ...formData,
          name: cleanName,
          email: formData.email.trim(),
          phone: formData.phone.trim(),
          address: formData.address.trim(),
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        succeeded = true;
        showToast('Customer updated successfully!', 'success');
        redirectTimerRef.current = setTimeout(() => router.push('/customers'), 600);
      } else {
        showToast(data.error || 'Failed to update customer', 'error');
      }
    } catch {
      showToast('Network error while updating customer', 'error');
    } finally {
      if (!succeeded) {
        setSubmitting(false);
      }
    }
  };

  if (authLoading || !isAuthorized) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <Loader2 className="h-10 w-10 text-blue-600 animate-spin" />
      </div>
    );
  }

  return (
    <>
      <ToastContainer />
      <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-50">
        <Navigation />
        <div className="container mx-auto px-4 py-8">
          <div className="max-w-2xl mx-auto bg-white rounded-2xl shadow-lg p-8">
            <h1 className="text-3xl font-bold text-gray-800 mb-6">Update Customer</h1>

            {fetching ? (
              <div className="py-12 text-center">
                <Loader2 className="h-10 w-10 text-blue-600 animate-spin mx-auto mb-3" />
                <p className="text-gray-500">Loading customer...</p>
              </div>
            ) : notFound ? (
              <div className="py-10 text-center space-y-4">
                <p className="text-red-600 font-semibold">Customer not found or invalid ID.</p>
                <button
                  type="button"
                  onClick={() => router.push('/customers')}
                  className="px-5 py-2.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                >
                  Back to Customers
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-6">
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">
                    Customer Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={formData.name}
                    onChange={(e) =>
                      setFormData({ ...formData, name: sanitizeNameWhileTyping(e.target.value) })
                    }
                    onBlur={() =>
                      setFormData((prev) => ({ ...prev, name: normalizeName(prev.name) }))
                    }
                    className="w-full px-4 py-3 border border-gray-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">Email</label>
                  <input
                    type="email"
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    className="w-full px-4 py-3 border border-gray-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">Phone</label>
                  <input
                    type="text"
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    className="w-full px-4 py-3 border border-gray-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">Address</label>
                  <textarea
                    value={formData.address}
                    onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                    className="w-full px-4 py-3 border border-gray-300 rounded-lg"
                    rows={3}
                  />
                </div>

                <div className="flex gap-4">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex-1 px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    {submitting && <Loader2 className="h-5 w-5 animate-spin" />}
                    {submitting ? 'Updating...' : 'Update Customer'}
                  </button>
                  <button
                    type="button"
                    onClick={() => router.push('/customers')}
                    disabled={submitting}
                    className="flex-1 px-6 py-3 bg-gray-300 text-gray-700 rounded-lg hover:bg-gray-400 transition-all disabled:opacity-50"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

export default function UpdateCustomerPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-50 flex items-center justify-center">
          Loading...
        </div>
      }
    >
      <UpdateCustomerForm />
    </Suspense>
  );
}
