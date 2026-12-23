'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Printer,
  RefreshCw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import { isSuperAdminRole } from '@/lib/auth/usePageGuard';

export interface ResettableUserRow {
  _id: string;
  firstname?: string;
  lastname?: string;
  email: string;
  role: string;
}

interface ResetResultEntry {
  userId: string;
  name: string;
  email: string;
  role: string;
  newPassword: string;
}

// Excludes visually confusing characters (0/O, 1/l/I) so staff can read & type passwords reliably
const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

export function generateReadablePassword(): string {
  const bytes = new Uint8Array(9);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const chars = Array.from(bytes, (b) => PASSWORD_ALPHABET[b % PASSWORD_ALPHABET.length]);
  return `${chars.slice(0, 3).join('')}-${chars.slice(3, 6).join('')}-${chars.slice(6, 9).join('')}`;
}

function displayUserName(u: ResettableUserRow): string {
  const full = `${u.firstname || ''} ${u.lastname || ''}`.trim();
  return full || u.email;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to textarea fallback
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

interface SinglePasswordResetModalProps {
  user: ResettableUserRow;
  onClose: () => void;
  onSuccessToast: (msg: string) => void;
  onErrorToast: (msg: string) => void;
}

export function SinglePasswordResetModal({
  user,
  onClose,
  onSuccessToast,
  onErrorToast,
}: SinglePasswordResetModalProps) {
  const [newPassword, setNewPassword] = useState(() => generateReadablePassword());
  const [showPassword, setShowPassword] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [completedPassword, setCompletedPassword] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const userName = displayUserName(user);

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyText(text);
    if (ok) {
      setCopiedKey(key);
      onSuccessToast('Copied to clipboard');
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(
        () => setCopiedKey((prev) => (prev === key ? null : prev)),
        2000
      );
    } else {
      onErrorToast('Could not copy to clipboard');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 6 || !newPassword.trim()) {
      onErrorToast('Password must be at least 6 non-space characters');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/users/reset-passwords', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [{ userId: user._id, newPassword }],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onErrorToast(data.error || 'Failed to reset password');
        return;
      }
      setCompletedPassword(newPassword);
      onSuccessToast(`Password reset for ${userName}`);
    } catch {
      onErrorToast('Network error while resetting password');
    } finally {
      setSubmitting(false);
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 print:hidden">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 bg-slate-50">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-lg bg-amber-100 text-amber-700">
              <KeyRound className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">Reset User Password</h2>
              <p className="text-xs text-slate-500 truncate">{user.email}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {completedPassword ? (
          <div className="p-5 space-y-4">
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-emerald-800 font-bold text-sm">
                <Check className="h-4 w-4" />
                <span>Password Updated Successfully</span>
              </div>
              <div className="text-xs text-slate-700 space-y-1">
                <p>
                  <span className="font-semibold text-slate-500">User:</span> {userName}
                </p>
                <p>
                  <span className="font-semibold text-slate-500">Email:</span> {user.email}
                </p>
              </div>
              <div className="bg-white border border-emerald-200 rounded-lg px-3 py-2.5 flex items-center justify-between gap-2">
                <span className="font-mono font-bold text-base text-slate-900 select-all">
                  {completedPassword}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy('pw', completedPassword)}
                  className="px-2.5 py-1 rounded-md bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 flex items-center gap-1 cursor-pointer"
                >
                  {copiedKey === 'pw' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedKey === 'pw' ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>

            <div className="flex items-start gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
              <ShieldAlert className="h-4 w-4 flex-shrink-0 mt-0.5 text-amber-600" />
              <p>
                Copy or share this password now. Only the encrypted bcrypt hash is stored in the database, so this password will not be visible again after closing.
              </p>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() =>
                  handleCopy(
                    'creds',
                    `Gpower Login — ${userName}\nEmail: ${user.email}\nNew Password: ${completedPassword}`
                  )
                }
                className="flex-1 px-4 py-2.5 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 font-semibold text-sm hover:bg-blue-100 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {copiedKey === 'creds' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                Copy Full Login
              </button>
              <button
                type="button"
                onClick={onClose}
                className="flex-1 px-4 py-2.5 rounded-lg bg-slate-900 text-white font-semibold text-sm hover:bg-slate-800 cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            <div className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900 truncate">{userName}</p>
                <p className="text-xs text-slate-500 truncate">{user.email}</p>
              </div>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase bg-blue-100 text-blue-700">
                {user.role}
              </span>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-700">New Password *</label>
                <button
                  type="button"
                  onClick={() => {
                    setNewPassword(generateReadablePassword());
                    setShowPassword(true);
                  }}
                  className="text-xs font-semibold text-blue-600 hover:text-blue-800 flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Generate Random
                </button>
              </div>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Enter new password (min 6 chars)"
                  required
                  minLength={6}
                  className="w-full pl-3.5 pr-20 py-2.5 border border-slate-300 rounded-lg font-mono text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                />
                <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleCopy('draft', newPassword)}
                    disabled={!newPassword}
                    title="Copy password"
                    className="p-1.5 text-slate-500 hover:text-slate-700 rounded hover:bg-slate-100 cursor-pointer disabled:opacity-40"
                  >
                    {copiedKey === 'draft' ? (
                      <Check className="h-4 w-4 text-emerald-600" />
                    ) : (
                      <Copy className="h-4 w-4" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    title={showPassword ? 'Hide password' : 'Show password'}
                    className="p-1.5 text-slate-500 hover:text-slate-700 rounded hover:bg-slate-100 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                Existing passwords are one-way encrypted with bcrypt. Setting a new password replaces it immediately across Web, Desktop, and Android POS.
              </p>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                className="flex-1 px-4 py-2.5 rounded-lg border border-slate-300 text-slate-700 font-semibold text-sm hover:bg-slate-50 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || newPassword.length < 6 || !newPassword.trim()}
                className="flex-1 px-4 py-2.5 rounded-lg bg-amber-600 text-white font-semibold text-sm hover:bg-amber-700 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Resetting...
                  </>
                ) : (
                  'Reset Password'
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body
  );
}

interface BulkPasswordResetModalProps {
  users: ResettableUserRow[];
  currentUserEmail: string;
  onClose: () => void;
  onSuccessToast: (msg: string) => void;
  onErrorToast: (msg: string) => void;
}

export function BulkPasswordResetModal({
  users,
  currentUserEmail,
  onClose,
  onSuccessToast,
  onErrorToast,
}: BulkPasswordResetModalProps) {
  const cleanSelfEmail = currentUserEmail.trim().toLowerCase();

  const eligibleUsers = useMemo(
    () => users.filter((u) => (u.email || '').trim().toLowerCase() !== cleanSelfEmail),
    [users, cleanSelfEmail]
  );

  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    eligibleUsers.filter((u) => !isSuperAdminRole(u.role)).map((u) => u._id)
  );
  const [search, setSearch] = useState('');
  const [mode, setMode] = useState<'unique' | 'shared'>('unique');
  const [sharedPassword, setSharedPassword] = useState(() => generateReadablePassword());
  const [showSharedPassword, setShowSharedPassword] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [results, setResults] = useState<ResetResultEntry[] | null>(null);
  const [generatedAtLabel, setGeneratedAtLabel] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const filteredEligible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return eligibleUsers;
    return eligibleUsers.filter((u) => {
      const name = displayUserName(u).toLowerCase();
      return (
        name.includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.role || '').toLowerCase().includes(q)
      );
    });
  }, [eligibleUsers, search]);

  const toggleUser = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const selectNonSuperAdmins = () => {
    setSelectedIds(eligibleUsers.filter((u) => !isSuperAdminRole(u.role)).map((u) => u._id));
  };

  const selectWorkersOnly = () => {
    setSelectedIds(
      eligibleUsers
        .filter((u) => !isSuperAdminRole(u.role) && (u.role || 'worker').trim().toLowerCase() === 'worker')
        .map((u) => u._id)
    );
  };

  const selectAllOther = () => {
    setSelectedIds(eligibleUsers.map((u) => u._id));
  };

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyText(text);
    if (ok) {
      setCopiedId(key);
      onSuccessToast('Copied to clipboard');
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(
        () => setCopiedId((prev) => (prev === key ? null : prev)),
        2000
      );
    } else {
      onErrorToast('Could not copy to clipboard');
    }
  };

  const handleRunBulkReset = async () => {
    const targets = eligibleUsers.filter((u) => selectedSet.has(u._id));
    if (targets.length === 0) {
      onErrorToast('Select at least one user');
      return;
    }

    if (mode === 'shared' && (sharedPassword.length < 6 || !sharedPassword.trim())) {
      onErrorToast('Temporary password must be at least 6 non-space characters');
      return;
    }

    const planned: ResetResultEntry[] = targets.map((u) => ({
      userId: u._id,
      name: displayUserName(u),
      email: u.email,
      role: u.role,
      newPassword: mode === 'unique' ? generateReadablePassword() : sharedPassword,
    }));

    setSubmitting(true);
    try {
      const res = await fetch('/api/users/reset-passwords', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: planned.map((p) => ({ userId: p.userId, newPassword: p.newPassword })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onErrorToast(data.error || 'Bulk password reset failed');
        return;
      }

      const updatedSet = new Set<string>(
        Array.isArray(data.updatedUserIds) ? data.updatedUserIds.map(String) : []
      );
      const updatedRows =
        updatedSet.size > 0 ? planned.filter((p) => updatedSet.has(p.userId)) : planned;
      setGeneratedAtLabel(new Date().toLocaleString());
      setResults(updatedRows);
      onSuccessToast(
        `Reset passwords for ${updatedRows.length} user${updatedRows.length !== 1 ? 's' : ''}!`
      );
    } catch {
      onErrorToast('Network error during bulk password reset');
    } finally {
      setSubmitting(false);
    }
  };

  if (typeof document === 'undefined') return null;

  const allCredentialsText = results
    ? results
        .map(
          (r) =>
            `${r.name} (${r.role.toUpperCase()})\nEmail: ${r.email}\nNew Password: ${r.newPassword}`
        )
        .join('\n\n')
    : '';

  return createPortal(
    <>
      {/* Printable one-time credentials sheet (only shown during window.print()) */}
      {results && (
        <div className="hidden print:block p-6 bg-white text-black">
          <h1 className="text-xl font-bold mb-1">Gpower CRM — Password Reset Credentials</h1>
          <p className="text-xs text-gray-600 mb-4">
            Generated {generatedAtLabel} • Keep confidential
          </p>
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b-2 border-black text-left">
                <th className="py-2 pr-3">Name</th>
                <th className="py-2 pr-3">Email</th>
                <th className="py-2 pr-3">Role</th>
                <th className="py-2">New Password</th>
              </tr>
            </thead>
            <tbody>
              {results.map((r) => (
                <tr key={r.userId} className="border-b border-gray-300">
                  <td className="py-2 pr-3 font-semibold">{r.name}</td>
                  <td className="py-2 pr-3">{r.email}</td>
                  <td className="py-2 pr-3 uppercase text-xs">{r.role}</td>
                  <td className="py-2 font-mono font-bold">{r.newPassword}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Interactive Modal */}
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 print:hidden">
        <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 bg-slate-50">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-lg bg-rose-100 text-rose-700">
                <KeyRound className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {results ? 'Password Reset Credentials (One-Time View)' : 'Reset All Users’ Passwords'}
                </h2>
                <p className="text-xs text-slate-500">
                  {results
                    ? `${results.length} account${results.length !== 1 ? 's' : ''} updated with bcrypt hashes`
                    : 'Super Admin bulk reset — new passwords are shown once right after resetting'}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {results ? (
            <>
              <div className="p-5 overflow-y-auto space-y-4 flex-1">
                <div className="flex items-start gap-2 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-3">
                  <ShieldAlert className="h-4 w-4 flex-shrink-0 mt-0.5 text-amber-600" />
                  <p>
                    <strong>Save or share these passwords now.</strong> Only encrypted bcrypt hashes were saved to MongoDB — closing this window permanently clears these passwords from screen.
                  </p>
                </div>

                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 text-xs text-slate-600 uppercase">
                      <tr>
                        <th className="px-3 py-2.5 text-left">User</th>
                        <th className="px-3 py-2.5 text-left">Role</th>
                        <th className="px-3 py-2.5 text-left">New Password</th>
                        <th className="px-3 py-2.5 text-right">Copy</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {results.map((r) => (
                        <tr key={r.userId} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2.5">
                            <p className="font-semibold text-slate-900 text-xs">{r.name}</p>
                            <p className="text-[11px] text-slate-500">{r.email}</p>
                          </td>
                          <td className="px-3 py-2.5">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-slate-100 text-slate-700">
                              {r.role}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 font-mono font-bold text-slate-900 select-all">
                            {r.newPassword}
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                handleCopy(
                                  r.userId,
                                  `${r.name}\nEmail: ${r.email}\nNew Password: ${r.newPassword}`
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-blue-50 text-blue-700 hover:bg-blue-100 cursor-pointer"
                            >
                              {copiedId === r.userId ? (
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                              {copiedId === r.userId ? 'Copied' : 'Copy'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopy('all', allCredentialsText)}
                    className="px-3.5 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedId === 'all' ? (
                      <Check className="h-4 w-4" />
                    ) : (
                      <Copy className="h-4 w-4" />
                    )}
                    {copiedId === 'all' ? 'Copied All!' : 'Copy All Credentials'}
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-100 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Printer className="h-4 w-4" />
                    Print Sheet
                  </button>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer"
                >
                  Done &amp; Clear
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="p-5 overflow-y-auto space-y-4 flex-1">
                {/* Password Strategy */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2.5">
                  <p className="text-xs font-bold text-slate-800">Password Mode</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label
                      className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition ${
                        mode === 'unique'
                          ? 'bg-blue-50 border-blue-300 text-blue-950'
                          : 'bg-white border-slate-200 text-slate-700'
                      }`}
                    >
                      <input
                        type="radio"
                        name="bulkPasswordMode"
                        value="unique"
                        checked={mode === 'unique'}
                        onChange={() => setMode('unique')}
                        className="mt-0.5 accent-blue-600 cursor-pointer"
                      />
                      <div>
                        <p className="text-xs font-bold">Unique Password Per User</p>
                        <p className="text-[11px] text-slate-500">
                          Auto-generates a distinct readable password for each staff member
                        </p>
                      </div>
                    </label>
                    <label
                      className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition ${
                        mode === 'shared'
                          ? 'bg-blue-50 border-blue-300 text-blue-950'
                          : 'bg-white border-slate-200 text-slate-700'
                      }`}
                    >
                      <input
                        type="radio"
                        name="bulkPasswordMode"
                        value="shared"
                        checked={mode === 'shared'}
                        onChange={() => setMode('shared')}
                        className="mt-0.5 accent-blue-600 cursor-pointer"
                      />
                      <div>
                        <p className="text-xs font-bold">One Temporary Password</p>
                        <p className="text-[11px] text-slate-500">
                          Assign the same temporary password to every selected account
                        </p>
                      </div>
                    </label>
                  </div>

                  {mode === 'shared' && (
                    <div className="pt-1 space-y-1">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-semibold text-slate-700">
                          Shared Temporary Password *
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setSharedPassword(generateReadablePassword());
                            setShowSharedPassword(true);
                          }}
                          className="text-xs font-semibold text-blue-600 hover:text-blue-800 flex items-center gap-1 cursor-pointer"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Generate
                        </button>
                      </div>
                      <div className="relative">
                        <input
                          type={showSharedPassword ? 'text' : 'password'}
                          value={sharedPassword}
                          onChange={(e) => setSharedPassword(e.target.value)}
                          placeholder="Enter temporary password (min 6 chars)"
                          className="w-full pl-3 pr-10 py-2 bg-white border border-slate-300 rounded-lg font-mono text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowSharedPassword((p) => !p)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-700 cursor-pointer"
                        >
                          {showSharedPassword ? (
                            <EyeOff className="h-4 w-4" />
                          ) : (
                            <Eye className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* User Selection */}
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-800">
                      Select Accounts ({selectedIds.length} / {eligibleUsers.length})
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={selectNonSuperAdmins}
                        className="px-2 py-1 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 cursor-pointer"
                      >
                        All Staff (Non-Super Admin)
                      </button>
                      <button
                        type="button"
                        onClick={selectWorkersOnly}
                        className="px-2 py-1 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 cursor-pointer"
                      >
                        Workers Only
                      </button>
                      <button
                        type="button"
                        onClick={selectAllOther}
                        className="px-2 py-1 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 cursor-pointer"
                      >
                        All Other Users
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedIds([])}
                        className="px-2 py-1 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-500 hover:bg-slate-200 cursor-pointer"
                      >
                        None
                      </button>
                    </div>
                  </div>

                  <div className="relative">
                    <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Filter users by name, email, or role..."
                      className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:ring-2 focus:ring-blue-500 outline-none"
                    />
                  </div>

                  <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-56 overflow-y-auto">
                    {filteredEligible.length === 0 ? (
                      <p className="text-xs text-slate-400 text-center py-6">
                        No other user accounts match your filter.
                      </p>
                    ) : (
                      filteredEligible.map((u) => {
                        const checked = selectedSet.has(u._id);
                        return (
                          <label
                            key={u._id}
                            className={`flex items-center gap-3 px-3 py-2 cursor-pointer transition ${
                              checked ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleUser(u._id)}
                              className="h-4 w-4 accent-blue-600 cursor-pointer"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold text-slate-900 truncate">
                                {displayUserName(u)}
                              </p>
                              <p className="text-[11px] text-slate-500 truncate">{u.email}</p>
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                isSuperAdminRole(u.role)
                                  ? 'bg-purple-100 text-purple-700'
                                  : u.role === 'admin'
                                  ? 'bg-blue-100 text-blue-700'
                                  : 'bg-emerald-100 text-emerald-700'
                              }`}
                            >
                              {u.role}
                            </span>
                          </label>
                        );
                      })
                    )}
                  </div>

                  <p className="text-[11px] text-slate-500">
                    Your own active Super Admin account is excluded from bulk reset to prevent accidental lockout. You can still reset it individually.
                  </p>
                </div>
              </div>

              <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={onClose}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-100 cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={
                    submitting ||
                    selectedIds.length === 0 ||
                    (mode === 'shared' && (sharedPassword.length < 6 || !sharedPassword.trim()))
                  }
                  onClick={() => void handleRunBulkReset()}
                  className="px-4 py-2 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Resetting {selectedIds.length}...
                    </>
                  ) : (
                    <>
                      <KeyRound className="h-4 w-4" />
                      Reset {selectedIds.length} Password{selectedIds.length !== 1 ? 's' : ''}
                    </>
                  )}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </>,
    document.body
  );
}
