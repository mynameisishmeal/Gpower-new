'use client';

import { useState, useEffect, useCallback } from 'react';
import Navigation from '@/components/Navigation';
import { useToast } from '@/components/Toast';
import { isSuperAdminRole, usePageGuard } from '@/lib/auth/usePageGuard';
import { DEFAULT_STORE_TIMEZONE, formatDateISOInTimeZone } from '@/lib/dateUtils';
import { Plus, Trash2, TrendingDown, Loader2 } from 'lucide-react';
import { useConfirmModal } from '@/components/ConfirmModal';

interface ExpenseRecord {
  _id: string;
  description: string;
  amount: number;
  category: string;
  paymentMethod: string;
  expenseDate: string;
  addedBy: string;
}

function getTodayIsoDate(timeZone: string = DEFAULT_STORE_TIMEZONE): string {
  return formatDateISOInTimeZone(new Date(), timeZone);
}

export default function ExpensesPage() {
  const {
    isAuthorized,
    loading: authLoading,
    role,
    permissions,
    currentUser,
  } = usePageGuard({
    requiredPermission: 'canViewFinance',
    redirectTo: '/dashboard',
  });
  const { showToast, ToastContainer } = useToast();
  const { showConfirm, ConfirmModalComponent } = useConfirmModal();

  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [formData, setFormData] = useState({
    description: '',
    amount: '',
    category: 'utilities',
    customCategory: '',
    expenseDate: getTodayIsoDate(),
    paymentMethod: 'cash',
    notes: '',
  });

  const canManageFinance = isSuperAdminRole(role) || permissions.canManageFinance === true;

  const fetchExpenses = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/expenses/list');
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        showToast(data.message || data.error || 'Failed to load expenses', 'error');
        return;
      }
      setExpenses(Array.isArray(data.expenses) ? data.expenses : []);
    } catch {
      showToast('Failed to load expenses', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (!isAuthorized) return;
    void fetchExpenses();

    let active = true;
    const defaultToday = getTodayIsoDate(DEFAULT_STORE_TIMEZONE);
    fetch('/api/settings/get', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json().catch(() => ({})) : null))
      .then((data) => {
        if (!active) return;
        const tz =
          typeof data?.settings?.timezone === 'string' && data.settings.timezone.trim()
            ? data.settings.timezone.trim()
            : DEFAULT_STORE_TIMEZONE;
        const tzToday = getTodayIsoDate(tz);
        if (tzToday !== defaultToday) {
          setFormData((prev) =>
            prev.expenseDate === defaultToday ? { ...prev, expenseDate: tzToday } : prev
          );
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [isAuthorized, fetchExpenses]);

  const handleSubmit = async () => {
    if (submitting) return;

    const description = formData.description.trim();
    const numAmount = Number(formData.amount);

    if (!description) {
      showToast('Please enter a description', 'error');
      return;
    }

    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      showToast('Amount must be greater than 0', 'error');
      return;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(formData.expenseDate)) {
      showToast('Please select a valid expense date', 'error');
      return;
    }

    const finalCategory =
      formData.category === 'custom' ? formData.customCategory.trim() : formData.category;

    if (!finalCategory) {
      showToast('Please enter a custom category', 'error');
      return;
    }

    const [year, month, day] = formData.expenseDate.split('-');
    const expenseDate = `${parseInt(day, 10)}-${parseInt(month, 10)}-${year}`;

    setSubmitting(true);
    try {
      const res = await fetch('/api/expenses/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description,
          amount: Math.round((numAmount + Number.EPSILON) * 100) / 100,
          category: finalCategory,
          expenseDate,
          paymentMethod: formData.paymentMethod,
          notes: formData.notes.trim(),
          addedBy: currentUser?.email || 'Unknown',
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast('Expense added successfully!', 'success');
        setShowModal(false);
        setFormData({
          description: '',
          amount: '',
          category: 'utilities',
          customCategory: '',
          expenseDate: formData.expenseDate,
          paymentMethod: 'cash',
          notes: '',
        });
        void fetchExpenses();
      } else {
        showToast(data.message || data.error || 'Failed to add expense', 'error');
      }
    } catch {
      showToast('Network error while saving expense', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = (id: string, description: string) => {
    showConfirm(
      'Delete Expense',
      `Are you sure you want to delete "${description}"?`,
      async () => {
        setDeletingId(id);
        try {
          const res = await fetch(`/api/expenses/delete?id=${encodeURIComponent(id)}`, {
            method: 'DELETE',
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok && data.success) {
            showToast('Expense deleted successfully!', 'success');
            void fetchExpenses();
          } else {
            showToast(data.message || data.error || 'Failed to delete expense', 'error');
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
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-600" />
      </div>
    );
  }

  const totalExpenses = expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

  return (
    <>
      <ToastContainer />
      <ConfirmModalComponent />
      <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-50">
        <Navigation />
        <div className="container mx-auto px-4 py-8">
          <div className="flex justify-between items-center mb-8">
            <h1 className="text-4xl font-bold bg-gradient-to-r from-blue-600 to-indigo-600 bg-clip-text text-transparent">
              Expense Tracking
            </h1>
            {canManageFinance && (
              <button
                type="button"
                onClick={() => setShowModal(true)}
                className="flex items-center gap-2 bg-blue-600 text-white px-6 py-3 rounded-lg hover:bg-blue-700 font-semibold"
              >
                <Plus className="h-5 w-5" />
                Add Expense
              </button>
            )}
          </div>

          <div className="bg-white rounded-2xl shadow-lg p-6 mb-6 border-l-4 border-red-600">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <TrendingDown className="h-8 w-8 text-red-600" />
                <div>
                  <h3 className="text-sm text-gray-600 font-semibold">Total Expenses</h3>
                  <p className="text-3xl font-bold text-red-600">
                    ₦{totalExpenses.toLocaleString()}
                  </p>
                </div>
              </div>
              <div className="text-right">
                <p className="text-sm text-gray-600">Total Records</p>
                <p className="text-2xl font-bold text-gray-900">{expenses.length}</p>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-2xl shadow-lg overflow-hidden">
            {loading ? (
              <div className="flex items-center justify-center py-12">
                <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-600"></div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="bg-gradient-to-r from-blue-600 to-indigo-600 text-white">
                    <tr>
                      <th className="px-4 py-4 text-left text-sm font-semibold">Description</th>
                      <th className="px-4 py-4 text-left text-sm font-semibold">Amount</th>
                      <th className="px-4 py-4 text-left text-sm font-semibold">Category</th>
                      <th className="px-4 py-4 text-left text-sm font-semibold">Payment</th>
                      <th className="px-4 py-4 text-left text-sm font-semibold">Date</th>
                      <th className="px-4 py-4 text-left text-sm font-semibold">Added By</th>
                      <th className="px-4 py-4 text-left text-sm font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {expenses.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-gray-500">
                          No expenses found
                        </td>
                      </tr>
                    ) : (
                      expenses.map((expense) => (
                        <tr key={expense._id} className="border-b hover:bg-gray-50">
                          <td className="px-4 py-3 font-medium">{expense.description}</td>
                          <td className="px-4 py-3 text-red-600 font-semibold">
                            ₦{(Number(expense.amount) || 0).toLocaleString()}
                          </td>
                          <td className="px-4 py-3">
                            <span className="px-2 py-1 bg-blue-100 text-blue-700 rounded-full text-xs capitalize">
                              {expense.category}
                            </span>
                          </td>
                          <td className="px-4 py-3 capitalize">{expense.paymentMethod}</td>
                          <td className="px-4 py-3 text-sm">{expense.expenseDate}</td>
                          <td className="px-4 py-3 text-sm">{expense.addedBy}</td>
                          <td className="px-4 py-3">
                            {canManageFinance && (
                              <button
                                type="button"
                                onClick={() => handleDelete(expense._id, expense.description)}
                                disabled={deletingId === expense._id}
                                className="text-red-600 hover:text-red-800 disabled:opacity-50"
                              >
                                {deletingId === expense._id ? (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                ) : (
                                  <Trash2 className="h-4 w-4" />
                                )}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>

      {showModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-2xl p-6 max-w-lg w-full mx-4 max-h-[90vh] overflow-y-auto">
            <h2 className="text-2xl font-bold mb-4">Add Expense</h2>

            <div className="mb-4">
              <label className="block text-sm font-semibold text-gray-700 mb-2">
                Description *
              </label>
              <input
                type="text"
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                className="w-full px-4 py-3 border border-gray-300 rounded-lg"
                placeholder="e.g., Electricity bill"
              />
            </div>

            <div className="mb-4">
              <label className="block text-sm font-semibold text-gray-700 mb-2">Amount *</label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={formData.amount}
                onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
                className="w-full px-4 py-3 border border-gray-300 rounded-lg"
                placeholder="Enter amount"
              />
            </div>

            <div className="mb-4">
              <label className="block text-sm font-semibold text-gray-700 mb-2">Category *</label>
              <select
                value={formData.category}
                onChange={(e) =>
                  setFormData({ ...formData, category: e.target.value, customCategory: '' })
                }
                className="w-full px-4 py-3 border border-gray-300 rounded-lg"
              >
                <option value="utilities">Utilities</option>
                <option value="rent">Rent</option>
                <option value="salaries">Salaries</option>
                <option value="supplies">Supplies</option>
                <option value="maintenance">Maintenance</option>
                <option value="transport">Transport</option>
                <option value="marketing">Marketing</option>
                <option value="insurance">Insurance</option>
                <option value="taxes">Taxes</option>
                <option value="custom">Custom (Enter your own)</option>
                <option value="other">Other</option>
              </select>
            </div>

            {formData.category === 'custom' && (
              <div className="mb-4">
                <label className="block text-sm font-semibold text-gray-700 mb-2">
                  Custom Category *
                </label>
                <input
                  type="text"
                  value={formData.customCategory}
                  onChange={(e) => setFormData({ ...formData, customCategory: e.target.value })}
                  className="w-full px-4 py-3 border border-gray-300 rounded-lg"
                  placeholder="e.g., Office Equipment, Training, Legal Fees"
                />
              </div>
            )}

            <div className="mb-4">
              <label className="block text-sm font-semibold text-gray-700 mb-2">Date *</label>
              <input
                type="date"
                required
                value={formData.expenseDate}
                onChange={(e) => setFormData({ ...formData, expenseDate: e.target.value })}
                className="w-full px-4 py-3 border border-gray-300 rounded-lg"
              />
            </div>

            <div className="mb-4">
              <label className="block text-sm font-semibold text-gray-700 mb-2">
                Payment Method
              </label>
              <select
                value={formData.paymentMethod}
                onChange={(e) => setFormData({ ...formData, paymentMethod: e.target.value })}
                className="w-full px-4 py-3 border border-gray-300 rounded-lg"
              >
                <option value="cash">Cash</option>
                <option value="transfer">Transfer</option>
                <option value="card">Card</option>
              </select>
            </div>

            <div className="mb-4">
              <label className="block text-sm font-semibold text-gray-700 mb-2">
                Notes (Optional)
              </label>
              <textarea
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                className="w-full px-4 py-3 border border-gray-300 rounded-lg"
                rows={3}
                placeholder="Additional notes"
              />
            </div>

            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                disabled={submitting}
                className="flex-1 px-4 py-3 bg-gray-200 rounded-lg hover:bg-gray-300 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleSubmit()}
                disabled={submitting}
                className="flex-1 px-4 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-5 w-5 animate-spin" />
                    Saving...
                  </>
                ) : (
                  'Add Expense'
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
