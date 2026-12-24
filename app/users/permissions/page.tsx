'use client';

import { useState, useEffect, useCallback } from 'react';
import Navigation from '@/components/Navigation';
import { useToast } from '@/components/Toast';
import { isSuperAdminRole, usePageGuard } from '@/lib/auth/usePageGuard';
import {
  CatalogVisibilityPicker,
  countRestrictionRules,
  type VisibilityCatalogItem,
} from '@/components/CatalogVisibilityPicker';
import { ICatalogRestrictions } from '@/types';
import {
  Shield,
  Save,
  Search,
  ShoppingCart,
  Package,
  Users,
  CreditCard,
  BarChart3,
  Printer,
  CheckCircle2,
  XCircle,
  Sparkles,
  Lock,
  UserCheck,
  Loader2,
  Smartphone,
  EyeOff,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';

interface UserPermissions {
  canViewDashboard?: boolean;
  canSell?: boolean;
  canViewSales?: boolean;
  canReprint?: boolean;
  canManageReceipts?: boolean;
  canViewInventory?: boolean;
  canManageInventory?: boolean;
  canViewCustomers?: boolean;
  canManageCustomers?: boolean;
  canViewFinance?: boolean;
  canManageFinance?: boolean;
  canViewAnalytics?: boolean;
  canManageUsers?: boolean;
  canManagePrinters?: boolean;
  canViewSettings?: boolean;
  canViewAllDevices?: boolean;
  canViewOthersSales?: boolean;
}

interface ManagedUser {
  _id: string;
  firstname?: string;
  lastname?: string;
  email?: string;
  role: string;
  permissions?: UserPermissions;
  allowedDeviceIds?: string[];
  catalogRestrictions?: ICatalogRestrictions;
}

interface DeviceRow {
  deviceId: string;
  name: string;
  type: string;
  lastSeenAt?: string;
  lastSellerEmail?: string;
  catalogRestrictions?: ICatalogRestrictions;
}

const EMPTY_RESTRICTIONS: Required<ICatalogRestrictions> = {
  hiddenSaleTypes: [],
  hiddenCategories: [],
  hiddenStockIds: [],
  hiddenProductIds: [],
};

function normalizeRestrictions(r?: ICatalogRestrictions | null): Required<ICatalogRestrictions> {
  return {
    hiddenSaleTypes: Array.isArray(r?.hiddenSaleTypes) ? [...r.hiddenSaleTypes] : [],
    hiddenCategories: Array.isArray(r?.hiddenCategories) ? [...r.hiddenCategories] : [],
    hiddenStockIds: Array.isArray(r?.hiddenStockIds) ? [...r.hiddenStockIds] : [],
    hiddenProductIds: Array.isArray(r?.hiddenProductIds) ? [...r.hiddenProductIds] : [],
  };
}

const DEFAULT_PERMISSIONS: UserPermissions = {
  canViewDashboard: true,
  canSell: true,
  canViewSales: true,
  canReprint: false,
  canManageReceipts: false,
  canViewInventory: false,
  canManageInventory: false,
  canViewCustomers: false,
  canManageCustomers: false,
  canViewFinance: false,
  canManageFinance: false,
  canViewAnalytics: false,
  canManageUsers: false,
  canManagePrinters: true,
  canViewSettings: true,
  canViewAllDevices: false,
  canViewOthersSales: false,
};

export default function PermissionsPage() {
  const { isAuthorized, loading: authLoading } = usePageGuard({
    requiredRole: 'sadmin',
    redirectTo: '/dashboard',
  });
  const { showToast, ToastContainer } = useToast();

  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [selectedUser, setSelectedUser] = useState<ManagedUser | null>(null);
  const [permissions, setPermissions] = useState<UserPermissions>(DEFAULT_PERMISSIONS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [allowedDeviceIds, setAllowedDeviceIds] = useState<string[]>([]);
  const [userRestrictions, setUserRestrictions] = useState<Required<ICatalogRestrictions>>(EMPTY_RESTRICTIONS);
  const [catalogItems, setCatalogItems] = useState<VisibilityCatalogItem[]>([]);
  const [catalogCategories, setCatalogCategories] = useState<string[]>([]);
  const [deviceNameDrafts, setDeviceNameDrafts] = useState<Record<string, string>>({});
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [expandedDeviceId, setExpandedDeviceId] = useState<string | null>(null);
  const [deviceRestrictionsDrafts, setDeviceRestrictionsDrafts] = useState<
    Record<string, Required<ICatalogRestrictions>>
  >({});
  const [savingDeviceVisId, setSavingDeviceVisId] = useState<string | null>(null);

  const handleUserSelect = useCallback((user: ManagedUser) => {
    setSelectedUser(user);
    setAllowedDeviceIds(Array.isArray(user.allowedDeviceIds) ? user.allowedDeviceIds : []);
    setUserRestrictions(normalizeRestrictions(user.catalogRestrictions));
    setDeviceNameDrafts({});
    setPermissions({
      ...DEFAULT_PERMISSIONS,
      ...(user.permissions || {}),
    });
  }, []);

  useEffect(() => {
    if (!isAuthorized) return;
    let active = true;

    const fetchUsers = async () => {
      setLoading(true);
      try {
        const res = await fetch('/api/users/list', { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!active) return;

        if (!res.ok) {
          showToast(data.error || 'Failed to load user list', 'error');
          return;
        }

        const managedUsers: ManagedUser[] = Array.isArray(data.users)
          ? data.users.filter((u: ManagedUser) => !isSuperAdminRole(u.role))
          : [];
        setUsers(managedUsers);
        if (managedUsers.length > 0) {
          handleUserSelect(managedUsers[0]);
        }
      } catch {
        if (active) showToast('Failed to load user list', 'error');
      } finally {
        if (active) setLoading(false);
      }
    };

    void fetchUsers();
    return () => {
      active = false;
    };
  }, [isAuthorized, handleUserSelect, showToast]);

  useEffect(() => {
    if (!isAuthorized) return;
    let active = true;
    const loadDevicesAndCatalog = async () => {
      try {
        const [devRes, stockRes, prodRes] = await Promise.all([
          fetch('/api/devices/list', { cache: 'no-store' }),
          fetch('/api/stock/list?forInventory=1', { cache: 'no-store' }),
          fetch('/api/products/list?forInventory=1', { cache: 'no-store' }),
        ]);
        const [devData, stockData, prodData] = await Promise.all([
          devRes.json().catch(() => ({})),
          stockRes.json().catch(() => ({})),
          prodRes.json().catch(() => ({})),
        ]);
        if (!active) return;
        if (devRes.ok && Array.isArray(devData.devices)) {
          setDevices(devData.devices as DeviceRow[]);
        }
        const items: VisibilityCatalogItem[] = [];
        const catMap = new Map<string, string>();
        if (stockRes.ok && Array.isArray(stockData.stocks)) {
          for (const s of stockData.stocks as Array<{
            _id: string;
            stockname?: string;
            category?: string;
          }>) {
            const cat = typeof s.category === 'string' ? s.category.trim() : '';
            if (cat && !catMap.has(cat.toLowerCase())) catMap.set(cat.toLowerCase(), cat);
            items.push({
              id: String(s._id),
              name: String(s.stockname || ''),
              saleType: 'Cartons',
              category: cat,
            });
          }
        }
        if (prodRes.ok && Array.isArray(prodData.products)) {
          for (const p of prodData.products as Array<{
            _id: string;
            productname?: string;
            category?: string;
          }>) {
            const cat = typeof p.category === 'string' ? p.category.trim() : '';
            if (cat && !catMap.has(cat.toLowerCase())) catMap.set(cat.toLowerCase(), cat);
            items.push({
              id: String(p._id),
              name: String(p.productname || ''),
              saleType: 'Kilos',
              category: cat,
            });
          }
        }
        items.sort((a, b) => a.name.localeCompare(b.name));
        setCatalogItems(items);
        setCatalogCategories(Array.from(catMap.values()).sort((a, b) => a.localeCompare(b)));
      } catch {
        // non-fatal
      }
    };
    void loadDevicesAndCatalog();
    return () => {
      active = false;
    };
  }, [isAuthorized]);

  const toggleDeviceVisibilityPanel = (device: DeviceRow) => {
    if (expandedDeviceId === device.deviceId) {
      setExpandedDeviceId(null);
      return;
    }
    setDeviceRestrictionsDrafts((prev) => ({
      ...prev,
      [device.deviceId]: prev[device.deviceId] ?? normalizeRestrictions(device.catalogRestrictions),
    }));
    setExpandedDeviceId(device.deviceId);
  };

  const saveDeviceVisibility = async (device: DeviceRow) => {
    if (savingDeviceVisId === device.deviceId) return;
    const draft =
      deviceRestrictionsDrafts[device.deviceId] ?? normalizeRestrictions(device.catalogRestrictions);
    setSavingDeviceVisId(device.deviceId);
    try {
      const res = await fetch('/api/devices/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: device.deviceId,
          catalogRestrictions: draft,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        const saved = normalizeRestrictions(data.device?.catalogRestrictions ?? draft);
        setDevices((prev) =>
          prev.map((d) =>
            d.deviceId === device.deviceId ? { ...d, catalogRestrictions: saved } : d
          )
        );
        setDeviceRestrictionsDrafts((prev) => ({ ...prev, [device.deviceId]: saved }));
        showToast(`Catalog visibility updated for ${device.name}!`, 'success');
      } else {
        showToast(data.message || 'Failed to update device catalog visibility', 'error');
      }
    } catch {
      showToast('Network error saving device visibility', 'error');
    } finally {
      setSavingDeviceVisId(null);
    }
  };

  const toggleDeviceAccess = (deviceId: string) => {
    setAllowedDeviceIds((prev) =>
      prev.includes(deviceId) ? prev.filter((id) => id !== deviceId) : [...prev, deviceId]
    );
  };

  const renameDevice = async (deviceId: string) => {
    const name = (deviceNameDrafts[deviceId] || '').trim();
    if (!name || renamingId === deviceId) return;
    setRenamingId(deviceId);
    try {
      const res = await fetch('/api/devices/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId, name }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        const savedName = data.device?.name || name;
        setDevices((prev) =>
          prev.map((d) => (d.deviceId === deviceId ? { ...d, name: savedName } : d))
        );
        setDeviceNameDrafts((prev) => {
          const next = { ...prev };
          delete next[deviceId];
          return next;
        });
        showToast('Device renamed', 'success');
      } else {
        showToast(data.message || 'Failed to rename device', 'error');
      }
    } catch {
      showToast('Network error renaming device', 'error');
    } finally {
      setRenamingId(null);
    }
  };

  const togglePermission = (key: keyof UserPermissions) => {
    setPermissions((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const applyPreset = (presetType: 'cashier' | 'manager' | 'all' | 'none') => {
    if (presetType === 'cashier') {
      setPermissions({
        ...DEFAULT_PERMISSIONS,
      });
      showToast('Applied Cashier Preset', 'success');
    } else if (presetType === 'manager') {
      setPermissions({
        canViewDashboard: true,
        canSell: true,
        canViewSales: true,
        canReprint: false,
        canManageReceipts: true,
        canViewInventory: true,
        canManageInventory: true,
        canViewCustomers: true,
        canManageCustomers: true,
        canViewFinance: true,
        canManageFinance: true,
        canViewAnalytics: true,
        canManageUsers: false,
        canManagePrinters: true,
        canViewSettings: true,
        canViewAllDevices: false,
        canViewOthersSales: true,
      });
      showToast('Applied Store Manager Preset', 'success');
    } else if (presetType === 'all') {
      setPermissions({
        canViewDashboard: true,
        canSell: true,
        canViewSales: true,
        canReprint: true,
        canManageReceipts: true,
        canViewInventory: true,
        canManageInventory: true,
        canViewCustomers: true,
        canManageCustomers: true,
        canViewFinance: true,
        canManageFinance: true,
        canViewAnalytics: true,
        canManageUsers: true,
        canManagePrinters: true,
        canViewSettings: true,
        canViewAllDevices: true,
        canViewOthersSales: true,
      });
      showToast('Granted Access to All Pages', 'success');
    } else {
      setAllowedDeviceIds([]);
      setPermissions({
        canViewDashboard: false,
        canSell: false,
        canViewSales: false,
        canReprint: false,
        canManageReceipts: false,
        canViewInventory: false,
        canManageInventory: false,
        canViewCustomers: false,
        canManageCustomers: false,
        canViewFinance: false,
        canManageFinance: false,
        canViewAnalytics: false,
        canManageUsers: false,
        canManagePrinters: false,
        canViewSettings: false,
        canViewAllDevices: false,
        canViewOthersSales: false,
      });
      showToast('Revoked Access to All Pages', 'warning');
    }
  };

  const handleSave = async () => {
    if (!selectedUser || saving) return;

    const targetId = selectedUser._id;
    const targetName = selectedUser.firstname || selectedUser.email || 'user';
    const snapshotPermissions = { ...permissions };
    const snapshotDeviceIds = [...allowedDeviceIds];
    const snapshotRestrictions = normalizeRestrictions(userRestrictions);

    setSaving(true);
    try {
      const res = await fetch('/api/users/permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: targetId,
          permissions: snapshotPermissions,
          allowedDeviceIds: snapshotDeviceIds,
          catalogRestrictions: snapshotRestrictions,
        }),
      });

      const data = await res.json().catch(() => ({}));

      if (res.ok && data.success) {
        showToast(`Permissions & visibility updated for ${targetName}!`, 'success');
        setUsers((prev) =>
          prev.map((u) =>
            u._id === targetId
              ? {
                  ...u,
                  permissions: snapshotPermissions,
                  allowedDeviceIds: snapshotDeviceIds,
                  catalogRestrictions: snapshotRestrictions,
                }
              : u
          )
        );
        // Only update selectedUser if the admin hasn't switched to another user mid-save
        setSelectedUser((prev) =>
          prev && prev._id === targetId
            ? {
                ...prev,
                permissions: snapshotPermissions,
                allowedDeviceIds: snapshotDeviceIds,
                catalogRestrictions: snapshotRestrictions,
              }
            : prev
        );
      } else {
        showToast(data.message || data.error || 'Failed to update permissions', 'error');
      }
    } catch {
      showToast('An error occurred while saving permissions', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (authLoading || !isAuthorized) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-center text-gray-500">
          <Loader2 className="h-10 w-10 animate-spin text-blue-600 mx-auto mb-3" />
          <p>Verifying Super Admin permissions...</p>
        </div>
      </div>
    );
  }

  const filteredUsers = users.filter((u) => {
    const fullName = `${u.firstname || ''} ${u.lastname || ''}`.toLowerCase();
    const email = (u.email || '').toLowerCase();
    const query = searchQuery.toLowerCase();
    return fullName.includes(query) || email.includes(query);
  });

  return (
    <>
      <ToastContainer />
      <Navigation />
      <div className="min-h-screen bg-slate-50/60 p-4 sm:p-6 lg:p-8">
        <div className="max-w-7xl mx-auto space-y-6">
          <div className="bg-white rounded-2xl shadow-sm border border-slate-200/80 p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center text-white shadow-md shadow-blue-500/20">
                <Shield className="w-6 h-6" />
              </div>
              <div>
                <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
                  Page &amp; Feature Permissions
                  <span className="text-xs px-2.5 py-0.5 rounded-full font-medium bg-red-100 text-red-700 border border-red-200">
                    Super Admin Only
                  </span>
                </h1>
                <p className="text-sm text-slate-500 mt-0.5">
                  Select any user (Admin or Worker) to configure which pages and actions they can
                  access.
                </p>
              </div>
            </div>

            {selectedUser && (
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={saving}
                className="inline-flex items-center justify-center gap-2 px-6 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl font-medium shadow-sm transition active:scale-[0.98]"
              >
                <Save className="w-4 h-4" />
                {saving ? 'Saving Changes...' : 'Save Permissions'}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-4 bg-white rounded-2xl shadow-sm border border-slate-200/80 p-5 flex flex-col h-[750px]">
              <div className="mb-4">
                <h2 className="text-base font-semibold text-slate-900 mb-2">Select User</h2>
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search by name or email..."
                    className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>
              </div>

              {loading ? (
                <div className="flex-1 flex items-center justify-center text-slate-400 text-sm">
                  Loading users...
                </div>
              ) : filteredUsers.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-slate-400 text-sm">
                  <UserCheck className="w-10 h-10 mb-2 stroke-1 text-slate-300" />
                  No users found
                </div>
              ) : (
                <div className="flex-1 overflow-y-auto space-y-2 pr-1">
                  {filteredUsers.map((u) => {
                    const isSelected = selectedUser?._id === u._id;
                    const name = u.firstname
                      ? `${u.firstname} ${u.lastname || ''}`.trim()
                      : (u.email || 'Unknown').split('@')[0];
                    return (
                      <button
                        key={u._id}
                        type="button"
                        onClick={() => handleUserSelect(u)}
                        className={`w-full text-left p-3.5 rounded-xl border transition-all flex items-center justify-between ${
                          isSelected
                            ? 'bg-blue-50/70 border-blue-300 shadow-sm'
                            : 'bg-white border-slate-100 hover:border-slate-300 hover:bg-slate-50/50'
                        }`}
                      >
                        <div className="min-w-0 pr-2">
                          <p className="text-sm font-semibold text-slate-900 truncate">{name}</p>
                          <p className="text-xs text-slate-500 truncate">{u.email || '—'}</p>
                        </div>
                        <span
                          className={`text-[11px] font-semibold uppercase px-2.5 py-0.5 rounded-full flex-shrink-0 ${
                            u.role === 'admin'
                              ? 'bg-purple-100 text-purple-700'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {u.role}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="lg:col-span-8 bg-white rounded-2xl shadow-sm border border-slate-200/80 p-6 flex flex-col h-[750px] overflow-hidden">
              {!selectedUser ? (
                <div className="flex-1 flex flex-col items-center justify-center text-slate-400">
                  <Lock className="w-12 h-12 mb-3 stroke-1 text-slate-300" />
                  <p className="text-base font-medium">Select a user to configure page access</p>
                </div>
              ) : (
                <>
                  <div className="pb-4 mb-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 flex-shrink-0">
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="text-lg font-bold text-slate-900">
                          {selectedUser.firstname
                            ? `${selectedUser.firstname} ${selectedUser.lastname || ''}`.trim()
                            : selectedUser.email}
                        </h2>
                        <span
                          className={`text-xs font-semibold uppercase px-2 py-0.5 rounded-full ${
                            selectedUser.role === 'admin'
                              ? 'bg-purple-100 text-purple-700'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {selectedUser.role}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500">{selectedUser.email}</p>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-medium text-slate-400 mr-1 flex items-center gap-1">
                        <Sparkles className="w-3.5 h-3.5 text-amber-500" /> Presets:
                      </span>
                      <button
                        type="button"
                        onClick={() => applyPreset('cashier')}
                        className="text-xs px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition"
                      >
                        Cashier
                      </button>
                      <button
                        type="button"
                        onClick={() => applyPreset('manager')}
                        className="text-xs px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition"
                      >
                        Store Manager
                      </button>
                      <button
                        type="button"
                        onClick={() => applyPreset('all')}
                        className="text-xs px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg transition"
                      >
                        Grant All
                      </button>
                      <button
                        type="button"
                        onClick={() => applyPreset('none')}
                        className="text-xs px-2.5 py-1 bg-red-50 hover:bg-red-100 text-red-700 rounded-lg transition"
                      >
                        Revoke All
                      </button>
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto space-y-5 pr-2">
                    <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/20 p-4">
                      <div className="flex items-center gap-2 mb-3">
                        <ShoppingCart className="w-4 h-4 text-emerald-600" />
                        <h3 className="text-sm font-bold text-slate-900">
                          Point of Sale &amp; Checkout
                        </h3>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <ToggleItem
                          title="Sell / Mixed Terminal (/sell/mixed)"
                          desc="Cashier checkout for cartons and kilos"
                          checked={permissions.canSell !== false}
                          onChange={() => togglePermission('canSell')}
                        />
                        <ToggleItem
                          title="Store Dashboard (/dashboard)"
                          desc="View store metrics, low stock, and daily stats"
                          checked={permissions.canViewDashboard !== false}
                          onChange={() => togglePermission('canViewDashboard')}
                        />
                        <ToggleItem
                          title="Sales History (/sales/history, /soldby)"
                          desc="Search past sales and cashier performance"
                          checked={permissions.canViewSales !== false}
                          onChange={() => togglePermission('canViewSales')}
                        />
                        <ToggleItem
                          title="Reprint Receipts"
                          desc="Allow reprinting completed receipts (hidden by default)"
                          checked={!!permissions.canReprint}
                          onChange={() => togglePermission('canReprint')}
                        />
                        <ToggleItem
                          title="Receipt Management (/receipt/manage)"
                          desc="Filter and delete receipt records"
                          checked={!!permissions.canManageReceipts}
                          onChange={() => togglePermission('canManageReceipts')}
                        />
                      </div>
                    </div>

                    <div className="rounded-xl border border-blue-200/80 bg-blue-50/20 p-4">
                      <div className="flex items-center gap-2 mb-3">
                        <Package className="w-4 h-4 text-blue-600" />
                        <h3 className="text-sm font-bold text-slate-900">Inventory Management</h3>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <ToggleItem
                          title="View Inventory (/stock, /products)"
                          desc="Browse stock cartons and kilo products"
                          checked={!!permissions.canViewInventory}
                          onChange={() => togglePermission('canViewInventory')}
                        />
                        <ToggleItem
                          title="Manage Inventory (/stock/add, /products/create)"
                          desc="Add, modify, and delete stock & pricing"
                          checked={!!permissions.canManageInventory}
                          onChange={() => togglePermission('canManageInventory')}
                        />
                      </div>
                    </div>

                    <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/20 p-4">
                      <div className="flex items-center gap-2 mb-3">
                        <Users className="w-4 h-4 text-indigo-600" />
                        <h3 className="text-sm font-bold text-slate-900">Customer Management</h3>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <ToggleItem
                          title="View Customers (/customers)"
                          desc="View customer list and purchase ledgers"
                          checked={!!permissions.canViewCustomers}
                          onChange={() => togglePermission('canViewCustomers')}
                        />
                        <ToggleItem
                          title="Manage Customers (/customers/create)"
                          desc="Register and edit customer records"
                          checked={!!permissions.canManageCustomers}
                          onChange={() => togglePermission('canManageCustomers')}
                        />
                      </div>
                    </div>

                    <div className="rounded-xl border border-amber-200/80 bg-amber-50/20 p-4">
                      <div className="flex items-center gap-2 mb-3">
                        <CreditCard className="w-4 h-4 text-amber-600" />
                        <h3 className="text-sm font-bold text-slate-900">
                          Finance &amp; Accounting
                        </h3>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <ToggleItem
                          title="View Finance (/credits, /expenses)"
                          desc="View customer debts and operational expenses"
                          checked={!!permissions.canViewFinance}
                          onChange={() => togglePermission('canViewFinance')}
                        />
                        <ToggleItem
                          title="Manage Finance (Payments & Entries)"
                          desc="Record debt repayments & add new expenses"
                          checked={!!permissions.canManageFinance}
                          onChange={() => togglePermission('canManageFinance')}
                        />
                      </div>
                    </div>

                    <div className="rounded-xl border border-purple-200/80 bg-purple-50/20 p-4">
                      <div className="flex items-center gap-2 mb-3">
                        <BarChart3 className="w-4 h-4 text-purple-600" />
                        <h3 className="text-sm font-bold text-slate-900">
                          Analytics &amp; Reports
                        </h3>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <ToggleItem
                          title="Business Analytics (/analytics)"
                          desc="View revenue charts, trend graphs, and bestsellers"
                          checked={!!permissions.canViewAnalytics}
                          onChange={() => togglePermission('canViewAnalytics')}
                        />
                      </div>
                    </div>

                    <div className="rounded-xl border border-cyan-200/80 bg-cyan-50/20 p-4">
                      <div className="flex items-center gap-2 mb-1">
                        <Smartphone className="w-4 h-4 text-cyan-600" />
                        <h3 className="text-sm font-bold text-slate-900">
                          Device &amp; Sales Visibility
                        </h3>
                      </div>
                      <p className="text-[11px] text-slate-500 mb-3">
                        Every sale is tagged with its seller and the device it was made on. By default a
                        user only sees sales made on their own device. Super Admins always see everything.
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
                        <ToggleItem
                          title="See sales from ALL devices"
                          desc="Bird's-eye view across every desktop, web, and Android device"
                          checked={!!permissions.canViewAllDevices}
                          onChange={() => togglePermission('canViewAllDevices')}
                        />
                        <ToggleItem
                          title="See other sellers' sales"
                          desc="Off by default for workers — only sees sales they made themselves"
                          checked={permissions.canViewOthersSales === true}
                          onChange={() => togglePermission('canViewOthersSales')}
                        />
                      </div>

                      {!permissions.canViewAllDevices && (
                        <div>
                          <p className="text-xs font-semibold text-slate-700 mb-2">
                            Extra devices this user may view (besides their own)
                          </p>
                          {devices.length === 0 ? (
                            <p className="text-xs text-slate-400">
                              No devices registered yet. Devices appear here after someone signs in on them.
                            </p>
                          ) : (
                            <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                              {devices.map((d) => {
                                const checked = allowedDeviceIds.includes(d.deviceId);
                                return (
                                  <label
                                    key={d.deviceId}
                                    className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-lg px-3 py-2 cursor-pointer hover:bg-slate-50"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() => toggleDeviceAccess(d.deviceId)}
                                      className="h-4 w-4 cursor-pointer"
                                    />
                                    <div className="min-w-0 flex-1">
                                      <p className="text-xs font-semibold text-slate-900 truncate">
                                        {d.name}{' '}
                                        <span className="text-[10px] font-medium text-slate-400 uppercase">
                                          {d.type}
                                        </span>
                                      </p>
                                      <p className="text-[10px] text-slate-500 truncate">
                                        Last seller: {d.lastSellerEmail || '—'}
                                      </p>
                                    </div>
                                  </label>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="rounded-xl border border-rose-200/80 bg-rose-50/20 p-4">
                      <CatalogVisibilityPicker
                        value={userRestrictions}
                        onChange={setUserRestrictions}
                        items={catalogItems}
                        categories={catalogCategories}
                        targetLabel={selectedUser.firstname || selectedUser.email || 'this user'}
                      />
                    </div>

                    <div className="rounded-xl border border-rose-200/80 bg-rose-50/20 p-4">
                      <div className="flex items-center gap-2 mb-3">
                        <Shield className="w-4 h-4 text-rose-600" />
                        <h3 className="text-sm font-bold text-slate-900">
                          Staff &amp; User Management
                        </h3>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <ToggleItem
                          title="Manage Users (/users, /users/create)"
                          desc="View staff list and create or edit users"
                          checked={!!permissions.canManageUsers}
                          onChange={() => togglePermission('canManageUsers')}
                        />
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50/40 p-4">
                      <div className="flex items-center gap-2 mb-3">
                        <Printer className="w-4 h-4 text-slate-600" />
                        <h3 className="text-sm font-bold text-slate-900">
                          Hardware &amp; Preferences
                        </h3>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <ToggleItem
                          title="Printers Configuration (/printers)"
                          desc="Configure wired and Bluetooth receipt printers"
                          checked={permissions.canManagePrinters !== false}
                          onChange={() => togglePermission('canManagePrinters')}
                        />
                        <ToggleItem
                          title="Personal Profile (/settings/profile)"
                          desc="View and update personal profile details"
                          checked={permissions.canViewSettings !== false}
                          onChange={() => togglePermission('canViewSettings')}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="pt-4 mt-2 border-t border-slate-200 flex justify-end">
                    <button
                      type="button"
                      onClick={() => void handleSave()}
                      disabled={saving}
                      className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl font-medium shadow-sm transition active:scale-[0.98] flex items-center gap-2"
                    >
                      <Save className="w-4 h-4" />
                      {saving ? 'Saving Changes...' : 'Save Permissions'}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
          {/* Always-visible Registered Devices panel (works even with no non-sadmin users or when canViewAllDevices is ON) */}
          <div className="bg-white rounded-2xl shadow-sm border border-slate-200/80 p-6">
            <div className="flex items-center gap-2 mb-1">
              <Smartphone className="w-5 h-5 text-cyan-600" />
              <h2 className="text-base font-bold text-slate-900">
                Registered POS Devices &amp; Terminals ({devices.length})
              </h2>
            </div>
            <p className="text-xs text-slate-500 mb-4">
              Give each desktop PC, browser, or Z108 handheld a friendly name (e.g. &ldquo;Counter 1&rdquo;, &ldquo;Main POS&rdquo;) so sales history and receipts stay easy to read.
            </p>
            {devices.length === 0 ? (
              <p className="text-xs text-slate-400">
                No devices registered yet. Devices appear here automatically after someone signs in.
              </p>
            ) : (
              <div className="space-y-3">
                {devices.map((d) => {
                  const draft = deviceNameDrafts[d.deviceId] ?? '';
                  const isRenaming = renamingId === d.deviceId;
                  const isExpanded = expandedDeviceId === d.deviceId;
                  const activeRules = countRestrictionRules(d.catalogRestrictions);
                  const draftVis =
                    deviceRestrictionsDrafts[d.deviceId] ??
                    normalizeRestrictions(d.catalogRestrictions);
                  const isSavingVis = savingDeviceVisId === d.deviceId;

                  return (
                    <div
                      key={d.deviceId}
                      className="bg-slate-50/70 border border-slate-200 rounded-xl p-3.5 space-y-3"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="text-sm font-semibold text-slate-900 truncate">
                              {d.name}
                            </p>
                            <span className="text-[10px] font-semibold text-slate-500 uppercase bg-white border border-slate-200 px-1.5 py-0.5 rounded">
                              {d.type}
                            </span>
                            {activeRules > 0 && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-rose-700 bg-rose-100 px-2 py-0.5 rounded-full">
                                <EyeOff className="w-3 h-3" />
                                {activeRules} hidden
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500 truncate">
                            Last seller: {d.lastSellerEmail || '—'} · ID: {d.deviceId.slice(-8)}
                          </p>
                        </div>
                        <input
                          type="text"
                          value={draft}
                          maxLength={60}
                          placeholder="New name…"
                          onChange={(e) =>
                            setDeviceNameDrafts((prev) => ({
                              ...prev,
                              [d.deviceId]: e.target.value,
                            }))
                          }
                          className="w-36 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                        />
                        <button
                          type="button"
                          onClick={() => void renameDevice(d.deviceId)}
                          disabled={isRenaming || !draft.trim()}
                          className="text-xs px-3 py-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40 font-semibold cursor-pointer"
                        >
                          {isRenaming ? 'Saving…' : 'Rename'}
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleDeviceVisibilityPanel(d)}
                          className={`text-xs px-3 py-1.5 rounded-lg font-semibold border transition flex items-center gap-1.5 cursor-pointer ${
                            isExpanded
                              ? 'bg-rose-600 text-white border-rose-700'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          <EyeOff className="w-3.5 h-3.5" />
                          <span>Hide Items</span>
                          {isExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>

                      {isExpanded && (
                        <div className="pt-3 border-t border-slate-200 space-y-3">
                          <CatalogVisibilityPicker
                            value={draftVis}
                            onChange={(next) =>
                              setDeviceRestrictionsDrafts((prev) => ({
                                ...prev,
                                [d.deviceId]: next,
                              }))
                            }
                            items={catalogItems}
                            categories={catalogCategories}
                            targetLabel={d.name}
                            compact={true}
                          />
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() => void saveDeviceVisibility(d)}
                              disabled={isSavingVis}
                              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                            >
                              <Save className="w-3.5 h-3.5" />
                              {isSavingVis ? 'Saving Device Rules…' : `Save Hidden Rules for ${d.name}`}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

function ToggleItem({
  title,
  desc,
  checked,
  onChange,
}: {
  title: string;
  desc: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onChange}
      className={`text-left p-3 rounded-xl border transition-all cursor-pointer select-none flex items-start justify-between gap-3 ${
        checked
          ? 'bg-white border-slate-300 shadow-sm'
          : 'bg-white/50 border-slate-200 opacity-60 hover:opacity-100'
      }`}
    >
      <div className="min-w-0 pr-1">
        <p className="text-xs font-bold text-slate-900">{title}</p>
        <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-1">{desc}</p>
      </div>

      <div className="mt-0.5 flex-shrink-0">
        {checked ? (
          <CheckCircle2 className="w-5 h-5 text-emerald-600 fill-emerald-100" />
        ) : (
          <XCircle className="w-5 h-5 text-slate-300" />
        )}
      </div>
    </button>
  );
}
