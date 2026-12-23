'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import Navigation from '@/components/Navigation';
import { Users, UserPlus, Edit, Trash2, User, Loader2, Lock, Search, X, KeyRound } from 'lucide-react';
import { useToast } from '@/components/Toast';
import { useConfirmModal } from '@/components/ConfirmModal';
import { isSuperAdminRole, usePageGuard } from '@/lib/auth/usePageGuard';
import {
  BulkPasswordResetModal,
  SinglePasswordResetModal,
} from '@/components/PasswordResetModals';

interface UserRow {
  _id: string;
  firstname?: string;
  lastname?: string;
  email: string;
  role: string;
  phonenumber?: string;
}

export default function UsersPage() {
  const router = useRouter();
  const {
    isAuthorized,
    loading: authLoading,
    currentUser,
    role: currentRoleRaw,
  } = usePageGuard({
    requiredPermission: 'canManageUsers',
    redirectTo: '/dashboard',
  });
  const { showToast, ToastContainer } = useToast();
  const { showConfirm, ConfirmModalComponent } = useConfirmModal();

  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [promotingId, setPromotingId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [resetTargetUser, setResetTargetUser] = useState<UserRow | null>(null);
  const [showBulkResetModal, setShowBulkResetModal] = useState(false);

  const isSuperAdmin = isSuperAdminRole(currentRoleRaw);
  const currentUserEmail = (currentUser?.email || '').trim().toLowerCase();

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/users/list?_t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || 'Failed to load users', 'error');
        return;
      }
      setUsers(Array.isArray(data.users) ? data.users : []);
    } catch {
      showToast('Failed to load users', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (!isAuthorized) return;
    void fetchUsers();
  }, [isAuthorized, fetchUsers]);

  const handleDelete = (id: string, userName: string, targetRole?: string, targetEmail?: string) => {
    if ((targetEmail || '').trim().toLowerCase() === currentUserEmail) {
      showToast('You cannot delete your own active account.', 'error');
      return;
    }

    const isTargetSuperAdmin = isSuperAdminRole(targetRole);
    if (!isSuperAdmin && isTargetSuperAdmin) {
      showToast('Access denied! Regular admins cannot delete Super Admin accounts.', 'error');
      return;
    }

    showConfirm(
      'Delete User',
      `Are you sure you want to delete ${userName}? This action cannot be undone.`,
      async () => {
        setDeletingId(id);
        try {
          const res = await fetch(`/api/users/delete?id=${encodeURIComponent(id)}`, {
            method: 'DELETE',
          });
          if (res.ok) {
            showToast('User deleted successfully!', 'success');
            void fetchUsers();
          } else {
            const data = await res.json().catch(() => ({}));
            showToast(data.error || 'Failed to delete user', 'error');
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

  const handlePromote = (user: UserRow, newRole: string) => {
    if (newRole === user.role) return;
    if ((user.email || '').trim().toLowerCase() === currentUserEmail) {
      showToast('You cannot change your own role.', 'error');
      return;
    }

    showConfirm(
      'Change User Role',
      `Change ${user.firstname || user.email}'s role from "${user.role}" to "${newRole}"?`,
      async () => {
        setPromotingId(user._id);
        try {
          const res = await fetch('/api/users/update', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: user._id, role: newRole }),
          });
          if (res.ok) {
            showToast(`User role updated to ${newRole}!`, 'success');
            void fetchUsers();
          } else {
            const data = await res.json().catch(() => ({}));
            showToast(data.error || 'Failed to update role', 'error');
          }
        } catch {
          showToast('An error occurred', 'error');
        } finally {
          setPromotingId(null);
        }
      },
      { type: 'warning', confirmText: 'Update Role', cancelText: 'Cancel' }
    );
  };

  const getRoleBadge = (role: string) => {
    const normalized = isSuperAdminRole(role) ? 'sadmin' : (role || '').trim().toLowerCase();
    const styles: Record<string, string> = {
      sadmin: 'bg-purple-100 text-purple-700',
      admin: 'bg-blue-100 text-blue-700',
      worker: 'bg-green-100 text-green-700',
    };
    return styles[normalized] || 'bg-gray-100 text-gray-700';
  };

  const filteredUsers = users.filter((user) => {
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase().trim();
    const fullName = `${user.firstname || ''} ${user.lastname || ''}`.toLowerCase();
    const email = (user.email || '').toLowerCase();
    const role = (user.role || '').toLowerCase();
    const phone = (user.phonenumber || '').toLowerCase();
    return (
      fullName.includes(term) ||
      email.includes(term) ||
      role.includes(term) ||
      phone.includes(term)
    );
  });

  if (authLoading || !isAuthorized) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-6">
        <div className="text-center text-gray-500">
          <Loader2 className="h-10 w-10 animate-spin text-blue-600 mx-auto mb-3" />
          <p>Verifying permissions...</p>
        </div>
      </div>
    );
  }

  return (
    <>
      <ToastContainer />
      <ConfirmModalComponent />
      {isSuperAdmin && resetTargetUser && (
        <SinglePasswordResetModal
          user={resetTargetUser}
          onClose={() => setResetTargetUser(null)}
          onSuccessToast={(msg) => showToast(msg, 'success')}
          onErrorToast={(msg) => showToast(msg, 'error')}
        />
      )}
      {isSuperAdmin && showBulkResetModal && (
        <BulkPasswordResetModal
          users={users}
          currentUserEmail={currentUserEmail}
          onClose={() => setShowBulkResetModal(false)}
          onSuccessToast={(msg) => showToast(msg, 'success')}
          onErrorToast={(msg) => showToast(msg, 'error')}
        />
      )}
      <Navigation />
      <div className="min-h-screen bg-gray-50 p-6 print:hidden">
        <div className="max-w-7xl mx-auto">
          <div className="bg-white rounded-xl shadow-sm border border-slate-200/80 p-6">
            <div className="flex flex-col md:flex-row md:justify-between md:items-center gap-4 mb-6">
              <div className="flex items-center gap-3">
                <Users className="h-8 w-8 text-blue-600" />
                <div>
                  <h1 className="text-3xl font-bold text-gray-900">Users</h1>
                  <p className="text-sm text-gray-600 mt-1">
                    Manage system user accounts and roles
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                {isSuperAdmin && users.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setShowBulkResetModal(true)}
                    className="bg-amber-600 text-white px-5 py-3 rounded-lg font-semibold hover:bg-amber-700 shadow-sm hover:shadow flex items-center gap-2 transition-all cursor-pointer"
                  >
                    <KeyRound className="h-5 w-5" />
                    Reset All Passwords
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => router.push('/users/create')}
                  className="bg-blue-600 text-white px-6 py-3 rounded-lg font-semibold hover:bg-blue-700 shadow-sm hover:shadow flex items-center gap-2 transition-all cursor-pointer"
                >
                  <UserPlus className="h-5 w-5" />
                  Add User
                </button>
              </div>
            </div>

            <div className="relative mb-6">
              <Search className="absolute left-3.5 top-1/2 transform -translate-y-1/2 h-5 w-5 text-gray-400 pointer-events-none" />
              <input
                type="text"
                placeholder="Search users by name, email, role, or phone..."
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
                  Found <strong>{filteredUsers.length}</strong> user
                  {filteredUsers.length !== 1 ? 's' : ''} matching &quot;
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
              <div className="text-center py-12">
                <Loader2 className="h-12 w-12 text-blue-600 animate-spin mx-auto mb-4" />
                <div className="text-gray-500">Loading users...</div>
              </div>
            ) : filteredUsers.length === 0 ? (
              <div className="text-center py-12">
                <Users className="h-16 w-16 text-gray-300 mx-auto mb-4" />
                {searchTerm ? (
                  <>
                    <p className="text-gray-800 font-semibold text-lg mb-1">No matching users</p>
                    <p className="text-gray-500 text-sm mb-4">
                      No user accounts match &quot;{searchTerm}&quot;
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
                  <p className="text-gray-500 text-lg">No users found</p>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                {!searchTerm && (
                  <div className="mb-4 text-sm text-gray-600">
                    Showing {filteredUsers.length} user{filteredUsers.length !== 1 ? 's' : ''}
                  </div>
                )}
                <table className="w-full border-separate border-spacing-0 rounded-lg overflow-hidden">
                  <thead>
                    <tr className="bg-gray-50">
                      <th className="p-3 text-left font-semibold text-gray-700">Name</th>
                      <th className="p-3 text-left font-semibold text-gray-700">Email</th>
                      <th className="p-3 text-left font-semibold text-gray-700">Password</th>
                      <th className="p-3 text-left font-semibold text-gray-700">Role</th>
                      <th className="p-3 text-left font-semibold text-gray-700">Phone</th>
                      <th className="p-3 text-center font-semibold text-gray-700">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredUsers.map((user) => {
                      const targetRole = isSuperAdminRole(user.role)
                        ? 'sadmin'
                        : (user.role || 'worker').trim().toLowerCase();
                      const isSelf = (user.email || '').trim().toLowerCase() === currentUserEmail;
                      const isProtectedFromAdmin = !isSuperAdmin && isSuperAdminRole(user.role);

                      return (
                        <tr key={user._id} className="border-t border-gray-200 hover:bg-gray-50">
                          <td className="p-3">
                            <div className="flex items-center gap-2">
                              <User className="h-5 w-5 text-gray-400" />
                              <span className="font-medium text-gray-900">
                                {user.firstname} {user.lastname}
                                {isSelf && (
                                  <span className="ml-2 text-xs text-blue-600 font-semibold">
                                    (You)
                                  </span>
                                )}
                              </span>
                            </div>
                          </td>
                          <td className="p-3 text-gray-700">{user.email}</td>
                          <td className="p-3">
                            <div className="flex items-center gap-2 flex-wrap">
                              <div className="flex items-center gap-1.5 text-gray-400 select-none">
                                <span className="font-mono text-sm">••••••••</span>
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium bg-gray-100 text-gray-500 border border-gray-200">
                                  <Lock className="h-3 w-3 text-gray-400" />
                                  Encrypted
                                </span>
                              </div>
                              {isSuperAdmin && (
                                <button
                                  type="button"
                                  onClick={() => setResetTargetUser(user)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100 transition cursor-pointer"
                                  title="Reset password and copy new temporary credentials"
                                >
                                  <KeyRound className="h-3 w-3" />
                                  Reset
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="p-3">
                            <span
                              className={`px-3 py-1 rounded-full text-xs font-semibold uppercase ${getRoleBadge(
                                user.role
                              )}`}
                            >
                              {user.role}
                            </span>
                          </td>
                          <td className="p-3 text-gray-700">{user.phonenumber}</td>
                          <td className="p-3">
                            <div className="flex items-center justify-center gap-2 flex-wrap">
                              {isSuperAdmin && !isSelf && (
                                <>
                                  <div className="flex items-center gap-2">
                                    <label className="text-xs text-gray-600 font-semibold">
                                      Role:
                                    </label>
                                    <select
                                      value={targetRole}
                                      onChange={(e) => handlePromote(user, e.target.value)}
                                      disabled={promotingId === user._id}
                                      className="text-xs px-2 py-1 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
                                    >
                                      <option value="worker">Worker</option>
                                      <option value="admin">Admin</option>
                                      <option value="sadmin">Super Admin</option>
                                    </select>
                                    {promotingId === user._id && (
                                      <Loader2 className="h-3 w-3 animate-spin text-blue-600" />
                                    )}
                                  </div>
                                  <div className="h-4 w-px bg-gray-300"></div>
                                </>
                              )}
                              {isProtectedFromAdmin ? (
                                <span className="text-xs text-gray-400 italic flex items-center gap-1 px-2 py-1">
                                  <Lock className="h-3.5 w-3.5 text-gray-400" />
                                  Protected
                                </span>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      router.push(
                                        `/users/update?id=${encodeURIComponent(user._id)}`
                                      )
                                    }
                                    className="text-blue-600 hover:text-blue-800 font-semibold flex items-center gap-1"
                                  >
                                    <Edit className="h-4 w-4" />
                                    Edit
                                  </button>
                                  {!isSelf && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleDelete(
                                          user._id,
                                          `${user.firstname || ''} ${user.lastname || ''}`.trim() ||
                                            user.email,
                                          user.role,
                                          user.email
                                        )
                                      }
                                      disabled={deletingId === user._id}
                                      className="text-red-600 hover:text-red-800 font-semibold flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
                                    >
                                      {deletingId === user._id ? (
                                        <Loader2 className="h-4 w-4 animate-spin" />
                                      ) : (
                                        <Trash2 className="h-4 w-4" />
                                      )}
                                      Delete
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
