'use client';

import { useState, useEffect } from 'react';
import Navigation from '@/components/Navigation';
import { notifyStoreTimezoneChanged } from '@/components/StoreClock';
import { useToast } from '@/components/Toast';
import { usePageGuard } from '@/lib/auth/usePageGuard';
import {
  DEFAULT_STORE_TIMEZONE,
  STORE_TIMEZONE_PRESETS,
  formatDateDMYInTimeZone,
  formatTime12h,
} from '@/lib/dateUtils';
import { Save, Bell, Clock, Loader2 } from 'lucide-react';

export default function AlertsSettingsPage() {
  const { showToast, ToastContainer } = useToast();
  const { isAuthorized, loading: authLoading } = usePageGuard({
    requiredRole: 'sadmin',
    redirectTo: '/dashboard',
  });

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [storeClockPreview, setStoreClockPreview] = useState('');
  const [settings, setSettings] = useState({
    timezone: DEFAULT_STORE_TIMEZONE,
    lowStockThreshold: 10,
    inventoryAlertsEnabled: false,
    saleAlertsEnabled: false,
    alertEmail: '',
    alertTelegram: '',
  });

  useEffect(() => {
    if (!isAuthorized) return;

    let active = true;
    const loadSettings = async () => {
      try {
        const res = await fetch('/api/settings/get');
        const data = await res.json().catch(() => ({}));
        if (!active) return;

        if (!res.ok || !data.success) {
          showToast(data.error || data.message || 'Failed to load alert settings', 'error');
          return;
        }

        if (data.settings) {
          setSettings({
            timezone:
              typeof data.settings.timezone === 'string' && data.settings.timezone.trim()
                ? data.settings.timezone.trim()
                : DEFAULT_STORE_TIMEZONE,
            lowStockThreshold: Number(data.settings.lowStockThreshold) || 10,
            inventoryAlertsEnabled: Boolean(data.settings.inventoryAlertsEnabled),
            saleAlertsEnabled: Boolean(data.settings.saleAlertsEnabled),
            alertEmail: data.settings.alertEmail || '',
            alertTelegram: data.settings.alertTelegram || '',
          });
        }
      } catch {
        if (active) showToast('Network error loading alert settings', 'error');
      } finally {
        if (active) setLoading(false);
      }
    };

    void loadSettings();
    return () => {
      active = false;
    };
  }, [isAuthorized, showToast]);

  useEffect(() => {
    const refreshClock = () => {
      const now = new Date();
      setStoreClockPreview(
        `${formatDateDMYInTimeZone(now, settings.timezone)} • ${formatTime12h(now, settings.timezone)}`
      );
    };
    const rafId = requestAnimationFrame(refreshClock);
    const intervalId = setInterval(refreshClock, 30000);
    return () => {
      cancelAnimationFrame(rafId);
      clearInterval(intervalId);
    };
  }, [settings.timezone]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!Number.isFinite(settings.lowStockThreshold) || settings.lowStockThreshold < 1) {
      showToast('Low stock threshold must be at least 1', 'error');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/settings/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        notifyStoreTimezoneChanged(settings.timezone);
        showToast('Alert settings saved successfully!', 'success');
      } else {
        showToast(data.error || data.message || 'Failed to save settings', 'error');
      }
    } catch {
      showToast('Network error saving settings', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (authLoading || !isAuthorized || loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <Loader2 className="h-12 w-12 text-blue-600 animate-spin" />
      </div>
    );
  }

  return (
    <>
      <ToastContainer />
      <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-50">
        <Navigation />
        <div className="container mx-auto px-4 py-8">
          <h1 className="text-4xl font-bold bg-gradient-to-r from-blue-600 to-indigo-600 bg-clip-text text-transparent mb-8">
            Alert Settings
          </h1>

          <form onSubmit={handleSave} className="bg-white rounded-2xl shadow-lg p-6 max-w-2xl">
            <div className="mb-6 p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed">
              <strong>Note:</strong> Your <strong>Store Timezone</strong> and{' '}
              <strong>Low Stock Threshold</strong> apply immediately across Web, Desktop, and Z108
              handhelds so every device records sales under the exact same business date and time.
            </div>
            <div className="mb-6">
              <label
                htmlFor="store-timezone-select"
                className="flex items-center gap-2 text-sm font-semibold text-gray-700 mb-2"
              >
                <Clock className="h-4 w-4 text-blue-600" />
                Store Timezone
              </label>
              <select
                id="store-timezone-select"
                value={settings.timezone}
                onChange={(e) => setSettings({ ...settings, timezone: e.target.value })}
                className="w-full px-4 py-3 border border-gray-300 rounded-lg bg-white text-gray-900"
              >
                {STORE_TIMEZONE_PRESETS.map((tz) => (
                  <option key={tz.id} value={tz.id}>
                    {tz.label}
                  </option>
                ))}
                {!STORE_TIMEZONE_PRESETS.some((tz) => tz.id === settings.timezone) && (
                  <option value={settings.timezone}>{settings.timezone}</option>
                )}
              </select>
              <p className="text-xs text-blue-700 font-medium mt-1.5">
                Current store clock: {storeClockPreview || '…'} ({settings.timezone})
              </p>
            </div>
            <div className="mb-6">
              <label className="block text-sm font-semibold text-gray-700 mb-2">
                Low Stock Threshold
              </label>
              <input
                type="number"
                required
                min="1"
                step="1"
                value={settings.lowStockThreshold}
                onChange={(e) =>
                  setSettings({ ...settings, lowStockThreshold: Number(e.target.value) })
                }
                className="w-full px-4 py-3 border border-gray-300 rounded-lg"
              />
              <p className="text-xs text-gray-500 mt-1">
                Alert when stock quantity falls below this number
              </p>
            </div>

            <div className="mb-6 p-4 bg-blue-50 rounded-lg border border-blue-200">
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <Bell className="h-5 w-5 text-blue-600" />
                  <span className="font-semibold text-gray-900">Inventory Alerts</span>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.inventoryAlertsEnabled}
                    onChange={(e) =>
                      setSettings({ ...settings, inventoryAlertsEnabled: e.target.checked })
                    }
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-blue-300 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-600"></div>
                </label>
              </div>
              <p className="text-sm text-gray-600">
                Get notified when products are running low on stock
              </p>
            </div>

            <div className="mb-6 p-4 bg-green-50 rounded-lg border border-green-200">
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <Bell className="h-5 w-5 text-green-600" />
                  <span className="font-semibold text-gray-900">Sale Alerts</span>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.saleAlertsEnabled}
                    onChange={(e) =>
                      setSettings({ ...settings, saleAlertsEnabled: e.target.checked })
                    }
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-green-300 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-green-600"></div>
                </label>
              </div>
              <p className="text-sm text-gray-600">Get notified for every sale transaction</p>
            </div>

            <div className="mb-6">
              <label className="block text-sm font-semibold text-gray-700 mb-2">Alert Email</label>
              <input
                type="email"
                value={settings.alertEmail}
                onChange={(e) => setSettings({ ...settings, alertEmail: e.target.value })}
                className="w-full px-4 py-3 border border-gray-300 rounded-lg"
                placeholder="your-email@example.com"
              />
              <p className="text-xs text-gray-500 mt-1">Email address to receive alert summaries</p>
            </div>

            <div className="mb-6">
              <label className="block text-sm font-semibold text-gray-700 mb-2">
                Telegram Chat ID (Optional)
              </label>
              <input
                type="text"
                value={settings.alertTelegram}
                onChange={(e) => setSettings({ ...settings, alertTelegram: e.target.value })}
                className="w-full px-4 py-3 border border-gray-300 rounded-lg"
                placeholder="123456789"
              />
              <p className="text-xs text-gray-500 mt-1">
                Telegram chat ID for instant notifications
              </p>
            </div>

            <button
              type="submit"
              disabled={saving}
              className="w-full flex items-center justify-center gap-2 bg-blue-600 text-white px-6 py-3 rounded-lg hover:bg-blue-700 transition-all font-semibold disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {saving ? <Loader2 className="h-5 w-5 animate-spin" /> : <Save className="h-5 w-5" />}
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </form>
        </div>
      </div>
    </>
  );
}
