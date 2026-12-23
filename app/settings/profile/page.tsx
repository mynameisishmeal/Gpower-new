'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Navigation from '@/components/Navigation';
import { useToast } from '@/components/Toast';
import { isSuperAdminRole, usePageGuard } from '@/lib/auth/usePageGuard';
import { BluetoothPrinter } from '@/lib/bluetooth';
import { formatReceiptWithSettings, ReceiptSettings } from '@/lib/receiptFormatter';
import {
  DEFAULT_STORE_TIMEZONE,
  formatDateDMYInTimeZone,
  formatTime12h,
} from '@/lib/dateUtils';
import { Printer, Loader2, Save, Laptop, LogOut } from 'lucide-react';

interface UserProfile {
  _id?: string;
  id?: string;
  firstname?: string;
  lastname?: string;
  email?: string;
  role?: string;
  phonenumber?: string;
  device?: {
    deviceId?: string;
    deviceName?: string;
    deviceType?: string;
  };
}

interface DetectedPrinter {
  name: string;
  isDefault: boolean;
}

type PrinterMode = 'wireless' | 'wired' | 'test';

export default function SettingsProfilePage() {
  const router = useRouter();
  const { showToast, ToastContainer } = useToast();
  // Always accessible to any signed-in user so users with all permissions revoked never get stuck
  // in an infinite redirect loop and can always view their identity or log out.
  const { isAuthorized, loading: authLoading, role, permissions } = usePageGuard({});

  const isSuperAdmin = isSuperAdminRole(role);
  const canManagePrinterSection =
    isSuperAdmin || permissions.canManagePrinters === true || permissions.canViewSettings === true;

  const [user, setUser] = useState<UserProfile | null>(null);
  const [deviceNameDraft, setDeviceNameDraft] = useState('');
  const [renamingDevice, setRenamingDevice] = useState(false);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [savingConfig, setSavingConfig] = useState(false);
  const [testing, setTesting] = useState(false);
  const [detectedPrinters, setDetectedPrinters] = useState<DetectedPrinter[]>([]);
  const [detectingPrinters, setDetectingPrinters] = useState(false);
  const [wiredPrinterName, setWiredPrinterName] = useState('');
  const [printerConfig, setPrinterConfig] = useState<{
    serviceUUID: string;
    characteristicUUID: string;
    printerType: PrinterMode;
  }>({
    serviceUUID: '',
    characteristicUUID: '',
    printerType: 'wireless',
  });

  useEffect(() => {
    if (!isAuthorized) return;

    let active = true;
    const loadProfileAndConfig = async () => {
      try {
        const res = await fetch('/api/auth/me');
        const data = await res.json().catch(() => null);
        if (!active) return;

        if (res.ok && data) {
          const profile = data as UserProfile;
          setUser(profile);
          setDeviceNameDraft(profile.device?.deviceName || '');
        } else {
          showToast('Failed to load profile details', 'error');
        }

        let serviceUUID = localStorage.getItem('serviceUUID') || '';
        let characteristicUUID = localStorage.getItem('characteristicUUID') || '';
        const rawMode = localStorage.getItem('printerType');
        let printerType: PrinterMode =
          rawMode === 'wired' || rawMode === 'test' || rawMode === 'wireless'
            ? rawMode
            : 'wireless';
        let savedPrinterName = localStorage.getItem('wiredPrinterName') || '';

        // Hydrate from user's own MongoDB printer record if localStorage has no printer config yet
        if (!serviceUUID && !characteristicUUID && !savedPrinterName && !rawMode) {
          try {
            const pRes = await fetch('/api/printers/list');
            const pData = await pRes.json().catch(() => ({}));
            if (active && pRes.ok && Array.isArray(pData.printers)) {
              const owned = pData.printers.find((p: { isOwned?: boolean }) => p.isOwned);
              if (owned) {
                serviceUUID = owned.serviceUUID || '';
                characteristicUUID = owned.characteristicUUID || '';
                savedPrinterName = owned.printerName || '';
                printerType = owned.printerType === 'wired' ? 'wired' : 'wireless';
                localStorage.setItem('serviceUUID', serviceUUID);
                localStorage.setItem('characteristicUUID', characteristicUUID);
                localStorage.setItem('wiredPrinterName', savedPrinterName);
                localStorage.setItem('printerType', printerType);
              }
            }
          } catch {
            // non-fatal hydration failure
          }
        }

        setWiredPrinterName(savedPrinterName);
        setPrinterConfig({ serviceUUID, characteristicUUID, printerType });
      } catch {
        if (active) showToast('Network error loading profile', 'error');
      } finally {
        if (active) setLoadingProfile(false);
      }
    };

    void loadProfileAndConfig();
    return () => {
      active = false;
    };
  }, [isAuthorized, showToast]);

  const savePrinterConfig = async () => {
    setSavingConfig(true);
    try {
      const trimmedService = printerConfig.serviceUUID.trim();
      const trimmedChar = printerConfig.characteristicUUID.trim();
      const trimmedPrinterName = wiredPrinterName.trim();

      localStorage.setItem('serviceUUID', trimmedService);
      localStorage.setItem('characteristicUUID', trimmedChar);
      localStorage.setItem('printerType', printerConfig.printerType);
      localStorage.setItem('wiredPrinterName', trimmedPrinterName);

      // Do not overwrite saved MongoDB printerType when toggling local Test Mode
      if (printerConfig.printerType === 'test') {
        showToast('Test Mode enabled locally (shared DB printer record left unchanged).', 'success');
        return;
      }

      // Persist to MongoDB so other staff can clone this printer on /printers
      const res = await fetch('/api/printers/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceUUID: trimmedService,
          characteristicUUID: trimmedChar,
          printerName: trimmedPrinterName,
          printerType: printerConfig.printerType === 'wired' ? 'wired' : 'bluetooth',
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast('Printer configuration saved and synced!', 'success');
      } else {
        showToast('Saved locally, but failed to sync to database', 'warning');
      }
    } catch {
      showToast('Saved locally, but network error syncing to database', 'warning');
    } finally {
      setSavingConfig(false);
    }
  };

  const detectPrinters = async () => {
    setDetectingPrinters(true);
    try {
      const res = await fetch('/api/printers/detect');
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        const list: DetectedPrinter[] = Array.isArray(data.printers) ? data.printers : [];
        setDetectedPrinters(list);
        const defaultPrinter = list.find((p) => p.isDefault);
        if (defaultPrinter) {
          setWiredPrinterName(defaultPrinter.name);
          localStorage.setItem('wiredPrinterName', defaultPrinter.name);
          showToast(`Default printer detected: ${defaultPrinter.name}`, 'success');
        } else if (list.length === 0) {
          showToast('No Windows printers detected on this device', 'warning');
        } else {
          showToast(`Found ${list.length} printer(s). Click one to select it.`, 'success');
        }
      } else {
        showToast(data.error || 'Failed to detect printers', 'error');
      }
    } catch {
      showToast('Failed to detect printers', 'error');
    } finally {
      setDetectingPrinters(false);
    }
  };

  const buildTestReceipt = async (): Promise<{ text: string; settings: ReceiptSettings }> => {
    let storeName = 'GPOWER FROZEN FOODS';
    let storeAddress = '';
    let paperWidth = 58;
    let storeTimezone = DEFAULT_STORE_TIMEZONE;
    let receiptSettings: ReceiptSettings = {};

    try {
      const res = await fetch('/api/settings/get');
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.settings) {
        storeName = data.settings.storeName || storeName;
        storeAddress = data.settings.storeAddress || '';
        paperWidth = data.settings.paperWidth === 80 ? 80 : 58;
        if (typeof data.settings.timezone === 'string' && data.settings.timezone.trim()) {
          storeTimezone = data.settings.timezone.trim();
        }
        receiptSettings = {
          storeNameSize: data.settings.storeNameSize,
          addressSize: data.settings.addressSize,
          itemsSize: data.settings.itemsSize,
          priceSize: data.settings.priceSize,
          totalSize: data.settings.totalSize,
          footerSize: data.settings.footerSize,
          autoCut: data.settings.autoCut,
        };
      }
    } catch {
      // Use defaults if settings could not be fetched
    }

    const eq = '='.repeat(paperWidth === 80 ? 48 : 32);
    const dash = '-'.repeat(paperWidth === 80 ? 48 : 32);
    const now = new Date();
    const lines = [
      eq,
      storeName,
      ...(storeAddress ? storeAddress.split(/\r?\n/) : []),
      eq,
      `Date: ${formatDateDMYInTimeZone(now, storeTimezone)}`,
      `Time: ${formatTime12h(now, storeTimezone)}`,
      `Seller: ${user?.email || 'Staff'}`,
      `Customer: Printer Test`,
      eq,
      'ITEMS:',
      dash,
      'Test Receipt Line',
      '  1 x N1,000',
      '  Total: N1,000',
      dash,
      'Subtotal: N1,000',
      'TOTAL: N1,000',
      eq,
      'PAYMENT:',
      'CASH: N1,000',
      eq,
      'Printer test successful!',
      eq,
    ];

    return { text: lines.join('\n'), settings: receiptSettings };
  };

  const testPrint = async () => {
    setTesting(true);
    try {
      const { text, settings } = await buildTestReceipt();

      if (printerConfig.printerType === 'test') {
        await new Promise((resolve) => setTimeout(resolve, 600));
        showToast(
          'Test Mode: Print simulated locally (no sale or stock records were modified).',
          'success'
        );
        return;
      }

      if (printerConfig.printerType === 'wired') {
        if (!wiredPrinterName.trim()) {
          showToast('Please enter or detect a Windows printer name first.', 'error');
          return;
        }
        const res = await fetch('/api/print/wired', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text,
            printerName: wiredPrinterName.trim(),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.printed) {
          showToast('Test receipt sent to wired printer!', 'success');
        } else if (res.ok && data.webSerial) {
          showToast('Wired Windows printing is unavailable on this OS (Web Serial required).', 'warning');
        } else {
          showToast(data.error || 'Wired test print failed', 'error');
        }
        return;
      }

      // Wireless Bluetooth print
      const bt = new BluetoothPrinter(
        printerConfig.serviceUUID.trim() || undefined,
        printerConfig.characteristicUUID.trim() || undefined
      );

      let connected = bt.isConnected();
      if (!connected) {
        connected = await bt.tryRestoreConnection();
      }
      if (!connected) {
        connected = await bt.connect();
      }
      if (!connected) {
        showToast('Could not connect to Bluetooth printer. Check UUIDs and power.', 'error');
        return;
      }

      const formatted = formatReceiptWithSettings(text, settings);
      const sent = await bt.sendData(formatted);
      if (sent) {
        showToast('Test receipt sent to Bluetooth printer!', 'success');
      } else {
        showToast('Failed to transmit test receipt over Bluetooth', 'error');
      }
    } catch {
      showToast('Unexpected error during test print', 'error');
    } finally {
      setTesting(false);
    }
  };

  const handleRenameThisDevice = async () => {
    const deviceId = user?.device?.deviceId;
    const cleanName = deviceNameDraft.trim().replace(/\s+/g, ' ');
    if (!deviceId || !cleanName || renamingDevice) return;
    setRenamingDevice(true);
    try {
      const res = await fetch('/api/devices/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId, name: cleanName }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        const nextName = data.device?.name || cleanName;
        setUser((prev) =>
          prev
            ? {
                ...prev,
                device: { ...(prev.device || {}), deviceId, deviceName: nextName },
              }
            : prev
        );
        setDeviceNameDraft(nextName);
        try {
          localStorage.setItem('gpowerDeviceName', nextName);
        } catch {
          // ignore storage errors
        }
        showToast(`Terminal renamed to "${nextName}"`, 'success');
      } else {
        showToast(data.message || data.error || 'Failed to rename device', 'error');
      }
    } catch {
      showToast('Network error renaming device', 'error');
    } finally {
      setRenamingDevice(false);
    }
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // still clear local state even if network request fails
    } finally {
      try {
        localStorage.removeItem('user');
        localStorage.removeItem('userId');
        localStorage.removeItem('userEmail');
      } catch {
        // ignore
      }
      router.replace('/login');
    }
  };

  if (authLoading || !isAuthorized || loadingProfile) {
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
          <div className="max-w-4xl mx-auto">
            <div className="flex flex-wrap items-center justify-between gap-4 mb-8">
              <h1 className="text-4xl font-bold text-gray-800">Account Settings</h1>
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-white text-gray-700 border border-gray-300 rounded-lg hover:bg-gray-100 font-semibold shadow-sm transition cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
                Logout
              </button>
            </div>

            <div className="bg-white rounded-2xl shadow-lg p-8 mb-6">
              <h2 className="text-2xl font-semibold text-gray-800 mb-6">Profile Details</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">Account ID</label>
                  <input
                    type="text"
                    value={user?._id || user?.id || ''}
                    disabled
                    className="w-full px-4 py-3 border border-gray-300 rounded-lg bg-gray-100"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">First Name</label>
                  <input
                    type="text"
                    value={user?.firstname || ''}
                    disabled
                    className="w-full px-4 py-3 border border-gray-300 rounded-lg bg-gray-100"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">Last Name</label>
                  <input
                    type="text"
                    value={user?.lastname || ''}
                    disabled
                    className="w-full px-4 py-3 border border-gray-300 rounded-lg bg-gray-100"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">Email</label>
                  <input
                    type="text"
                    value={user?.email || ''}
                    disabled
                    className="w-full px-4 py-3 border border-gray-300 rounded-lg bg-gray-100"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">Role</label>
                  <input
                    type="text"
                    value={(user?.role || '').toUpperCase()}
                    disabled
                    className="w-full px-4 py-3 border border-gray-300 rounded-lg bg-gray-100"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">Phone</label>
                  <input
                    type="text"
                    value={user?.phonenumber || ''}
                    disabled
                    className="w-full px-4 py-3 border border-gray-300 rounded-lg bg-gray-100"
                  />
                </div>
              </div>
            </div>

            {user?.device?.deviceId && (
              <div className="bg-white rounded-2xl shadow-lg p-8 mb-6">
                <div className="flex items-center gap-3 mb-4">
                  <Laptop className="h-7 w-7 text-indigo-600" />
                  <div>
                    <h2 className="text-2xl font-semibold text-gray-800">This Device / Terminal</h2>
                    <p className="text-xs text-gray-500">
                      Every sale made from this screen is tagged with this terminal identity.
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                    <p className="text-xs font-semibold text-gray-500 uppercase">Terminal Name</p>
                    <p className="font-bold text-gray-900 mt-1">
                      {user.device.deviceName || 'Unnamed Terminal'}
                    </p>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                    <p className="text-xs font-semibold text-gray-500 uppercase">Type</p>
                    <p className="font-bold text-gray-900 uppercase mt-1">
                      {user.device.deviceType || 'web'}
                    </p>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                    <p className="text-xs font-semibold text-gray-500 uppercase">Device ID</p>
                    <p className="font-mono text-xs text-gray-700 mt-1 break-all">
                      {user.device.deviceId}
                    </p>
                  </div>
                </div>
                {isSuperAdmin && (
                  <div className="mt-4 pt-4 border-t border-gray-200 flex flex-col sm:flex-row gap-3">
                    <input
                      type="text"
                      value={deviceNameDraft}
                      onChange={(e) => setDeviceNameDraft(e.target.value)}
                      placeholder="Friendly terminal name (e.g. Counter 1 PC)"
                      maxLength={60}
                      className="flex-1 px-4 py-2.5 border border-gray-300 rounded-lg text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => void handleRenameThisDevice()}
                      disabled={
                        renamingDevice ||
                        !deviceNameDraft.trim() ||
                        deviceNameDraft.trim() === (user.device.deviceName || '')
                      }
                      className="px-5 py-2.5 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 font-semibold text-sm disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {renamingDevice ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Save className="h-4 w-4" />
                      )}
                      {renamingDevice ? 'Renaming...' : 'Rename Terminal'}
                    </button>
                  </div>
                )}
              </div>
            )}

            {canManagePrinterSection ? (
            <div className="bg-white rounded-2xl shadow-lg p-8">
              <div className="flex items-center gap-3 mb-6">
                <Printer className="h-8 w-8 text-blue-600" />
                <h2 className="text-2xl font-semibold text-gray-800">Printer Configuration</h2>
              </div>

              <div className="space-y-6">
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-3">
                    Printer Mode
                  </label>
                  <div className="space-y-3">
                    <label
                      className="flex items-start gap-3 p-3 border-2 rounded-lg cursor-pointer hover:bg-gray-50 transition-colors"
                      style={{
                        borderColor:
                          printerConfig.printerType === 'wireless' ? '#2563eb' : '#e5e7eb',
                      }}
                    >
                      <input
                        type="radio"
                        name="printerType"
                        value="wireless"
                        checked={printerConfig.printerType === 'wireless'}
                        onChange={(e) =>
                          setPrinterConfig({
                            ...printerConfig,
                            printerType: e.target.value as PrinterMode,
                          })
                        }
                        className="mt-1 w-5 h-5 text-blue-600"
                      />
                      <div>
                        <div className="font-semibold text-gray-800">Wireless (Bluetooth)</div>
                        <div className="text-xs text-gray-600">
                          Connect to Bluetooth thermal printer
                        </div>
                      </div>
                    </label>
                    <label
                      className="flex items-start gap-3 p-3 border-2 rounded-lg cursor-pointer hover:bg-gray-50 transition-colors"
                      style={{
                        borderColor:
                          printerConfig.printerType === 'wired' ? '#2563eb' : '#e5e7eb',
                      }}
                    >
                      <input
                        type="radio"
                        name="printerType"
                        value="wired"
                        checked={printerConfig.printerType === 'wired'}
                        onChange={(e) =>
                          setPrinterConfig({
                            ...printerConfig,
                            printerType: e.target.value as PrinterMode,
                          })
                        }
                        className="mt-1 w-5 h-5 text-blue-600"
                      />
                      <div className="flex-1">
                        <div className="font-semibold text-gray-800">
                          Wired: {wiredPrinterName || 'Not configured'}
                        </div>
                        <div className="text-xs text-gray-600">USB thermal printer</div>
                      </div>
                    </label>
                    <label
                      className="flex items-start gap-3 p-3 border-2 rounded-lg cursor-pointer hover:bg-yellow-50 transition-colors"
                      style={{
                        borderColor:
                          printerConfig.printerType === 'test' ? '#eab308' : '#e5e7eb',
                      }}
                    >
                      <input
                        type="radio"
                        name="printerType"
                        value="test"
                        checked={printerConfig.printerType === 'test'}
                        onChange={(e) =>
                          setPrinterConfig({
                            ...printerConfig,
                            printerType: e.target.value as PrinterMode,
                          })
                        }
                        className="mt-1 w-5 h-5 text-yellow-600"
                      />
                      <div>
                        <div className="font-semibold text-gray-800">Test Mode</div>
                        <div className="text-xs text-gray-600">
                          Simulate printing without connecting to physical hardware
                        </div>
                      </div>
                    </label>
                  </div>
                </div>

                {printerConfig.printerType === 'wireless' && (
                  <>
                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-2">
                        Service UUID
                      </label>
                      <input
                        type="text"
                        value={printerConfig.serviceUUID}
                        onChange={(e) =>
                          setPrinterConfig({ ...printerConfig, serviceUUID: e.target.value })
                        }
                        placeholder="e.g., 000018f0-0000-1000-8000-00805f9b34fb"
                        className="w-full px-4 py-3 border border-gray-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-2">
                        Characteristic UUID
                      </label>
                      <input
                        type="text"
                        value={printerConfig.characteristicUUID}
                        onChange={(e) =>
                          setPrinterConfig({
                            ...printerConfig,
                            characteristicUUID: e.target.value,
                          })
                        }
                        placeholder="e.g., 00002af1-0000-1000-8000-00805f9b34fb"
                        className="w-full px-4 py-3 border border-gray-300 rounded-lg"
                      />
                    </div>
                  </>
                )}

                {printerConfig.printerType === 'wired' && (
                  <>
                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-2">
                        Wired Printer Name
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={wiredPrinterName}
                          onChange={(e) => {
                            setWiredPrinterName(e.target.value);
                            localStorage.setItem('wiredPrinterName', e.target.value);
                          }}
                          placeholder="Click Detect or enter exact Windows printer name"
                          className="flex-1 px-4 py-3 border border-gray-300 rounded-lg"
                        />
                        <button
                          type="button"
                          onClick={() => void detectPrinters()}
                          disabled={detectingPrinters}
                          className="px-4 py-3 bg-gray-600 text-white rounded-lg hover:bg-gray-700 transition-all font-semibold disabled:opacity-50 flex items-center gap-2 cursor-pointer"
                        >
                          <Printer className="h-5 w-5" />
                          {detectingPrinters ? 'Detecting...' : 'Detect'}
                        </button>
                      </div>
                      {detectedPrinters.length > 0 && (
                        <div className="mt-3 p-3 bg-gray-50 rounded-lg border border-gray-200">
                          <p className="text-sm font-semibold text-gray-700 mb-2">
                            Detected Printers:
                          </p>
                          <div className="space-y-1">
                            {detectedPrinters.map((printer) => (
                              <button
                                key={printer.name}
                                type="button"
                                onClick={() => {
                                  setWiredPrinterName(printer.name);
                                  localStorage.setItem('wiredPrinterName', printer.name);
                                  showToast(`Selected: ${printer.name}`, 'success');
                                }}
                                className="block w-full text-left text-sm p-2 hover:bg-blue-50 rounded transition-colors cursor-pointer"
                              >
                                {printer.name}{' '}
                                {printer.isDefault && (
                                  <span className="text-green-600 font-semibold">(Default)</span>
                                )}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                    <div className="p-4 bg-blue-50 border border-blue-200 rounded-lg">
                      <p className="text-sm text-blue-900">
                        <strong>Wired Mode:</strong> Sends formatted receipt text directly to your
                        selected Windows USB/wired printer.
                      </p>
                    </div>
                  </>
                )}

                {printerConfig.printerType === 'test' && (
                  <div className="p-4 bg-yellow-50 border border-yellow-200 rounded-lg">
                    <p className="text-sm text-yellow-900">
                      <strong>Test Mode:</strong> Prints are simulated locally without connecting to
                      physical printer hardware or altering sales/stock records.
                    </p>
                  </div>
                )}

                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => void savePrinterConfig()}
                    disabled={savingConfig}
                    className="flex-1 px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-all font-semibold disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {savingConfig ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      <Save className="h-5 w-5" />
                    )}
                    {savingConfig ? 'Saving...' : 'Save Configuration'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void testPrint()}
                    disabled={testing}
                    className="flex-1 px-6 py-3 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-all font-semibold disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {testing ? (
                      <>
                        <Loader2 className="h-5 w-5 animate-spin" />
                        Testing...
                      </>
                    ) : (
                      <>
                        <Printer className="h-5 w-5" />
                        Test Print
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
            ) : (
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 text-sm text-amber-900">
                Your account currently has restricted permissions. Contact a Super Admin if you need
                access to POS, inventory, or printer settings.
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
