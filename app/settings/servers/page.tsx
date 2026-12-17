'use client';

import { useState, useEffect, useCallback } from 'react';
import Navigation from '@/components/Navigation';
import { usePageGuard } from '@/lib/auth/usePageGuard';
import { useToast } from '@/components/Toast';
import { IServerEndpoint } from '@/types';
import {
  Server,
  Plus,
  Trash2,
  Save,
  Wifi,
  Cloud,
  Laptop,
  CheckCircle2,
  XCircle,
  ArrowUp,
  ArrowDown,
  RefreshCw,
  Loader2,
  ShieldCheck,
} from 'lucide-react';

interface LanInfo {
  isCloud: boolean;
  hostname: string;
  port: number;
  lanUrls: string[];
}

interface PingResult {
  checking: boolean;
  reachable?: boolean;
  latencyMs?: number;
  error?: string;
}

const TYPE_LABELS: Record<IServerEndpoint['type'], { label: string; badge: string }> = {
  'local-pc': { label: 'Local Electron PC (LAN)', badge: 'bg-blue-100 text-blue-700' },
  vps: { label: 'Paid Cloud Server (VPS)', badge: 'bg-purple-100 text-purple-700' },
  vercel: { label: 'Vercel Free Fallback', badge: 'bg-emerald-100 text-emerald-700' },
  custom: { label: 'Custom Server', badge: 'bg-gray-100 text-gray-700' },
};

export default function ServerSettingsPage() {
  const { isAuthorized, loading: authLoading } = usePageGuard({
    requiredRole: 'sadmin',
    redirectTo: '/dashboard',
  });
  const { showToast, ToastContainer } = useToast();

  const [servers, setServers] = useState<IServerEndpoint[]>([]);
  const [lanInfo, setLanInfo] = useState<LanInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pingMap, setPingMap] = useState<Record<string, PingResult>>({});

  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newType, setNewType] = useState<IServerEndpoint['type']>('vercel');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [settingsRes, lanRes] = await Promise.all([
        fetch('/api/settings/get'),
        fetch('/api/system/lan-info'),
      ]);
      const settingsData = await settingsRes.json().catch(() => ({}));
      const lanData = await lanRes.json().catch(() => ({}));

      if (settingsRes.ok && settingsData.success && settingsData.settings) {
        const list: IServerEndpoint[] = Array.isArray(settingsData.settings.serverEndpoints)
          ? [...settingsData.settings.serverEndpoints].sort((a, b) => a.priority - b.priority)
          : [];
        setServers(list);
      }

      if (lanRes.ok && lanData.success) {
        setLanInfo({
          isCloud: Boolean(lanData.isCloud),
          hostname: lanData.hostname || 'Local PC',
          port: Number(lanData.port) || 3000,
          lanUrls: Array.isArray(lanData.lanUrls) ? lanData.lanUrls : [],
        });
      }
    } catch {
      showToast('Failed to load server configuration', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (!isAuthorized) return;
    void loadData();
  }, [isAuthorized, loadData]);

  const reindexPriorities = (list: IServerEndpoint[]): IServerEndpoint[] =>
    list.map((srv, idx) => ({ ...srv, priority: idx + 1 }));

  const handleAddServer = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = newName.trim();
    const trimmedUrl = newUrl.trim().replace(/\/+$/, '');
    if (!trimmedName || !trimmedUrl) {
      showToast('Server name and URL are required', 'error');
      return;
    }
    try {
      const parsed = new URL(trimmedUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        showToast('URL must start with http:// or https://', 'error');
        return;
      }
    } catch {
      showToast('Enter a valid URL (e.g. http://192.168.18.5:3000 or https://gpower.vercel.app)', 'error');
      return;
    }

    const entry: IServerEndpoint = {
      id: `srv-${Date.now().toString(36)}`,
      name: trimmedName,
      url: trimmedUrl,
      type: newType,
      priority: servers.length + 1,
      enabled: true,
    };

    setServers((prev) => reindexPriorities([...prev, entry]));
    setNewName('');
    setNewUrl('');
    showToast('Server added — click Save Failover List to sync to all devices', 'success');
  };

  const handleQuickAddLocalPc = (lanUrl: string) => {
    if (servers.some((s) => s.url === lanUrl)) {
      showToast('This PC URL is already in your server list', 'warning');
      return;
    }
    const entry: IServerEndpoint = {
      id: `lan-${Date.now().toString(36)}`,
      name: `Shop PC (${lanInfo?.hostname || 'LAN'})`,
      url: lanUrl,
      type: 'local-pc',
      priority: 1,
      enabled: true,
    };
    setServers((prev) => reindexPriorities([entry, ...prev]));
    showToast('Added this PC as Priority 1 — click Save Failover List to sync', 'success');
  };

  const moveServer = (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= servers.length) return;
    const copy = [...servers];
    const [moved] = copy.splice(index, 1);
    copy.splice(targetIdx, 0, moved);
    setServers(reindexPriorities(copy));
  };

  const toggleEnabled = (id: string) => {
    setServers((prev) => prev.map((s) => (s.id === id ? { ...s, enabled: !s.enabled } : s)));
  };

  const removeServer = (id: string) => {
    setServers((prev) => reindexPriorities(prev.filter((s) => s.id !== id)));
  };

  const testServer = async (srv: IServerEndpoint) => {
    setPingMap((prev) => ({ ...prev, [srv.id]: { checking: true } }));
    try {
      const res = await fetch('/api/system/lan-info', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: srv.url }),
      });
      const data = await res.json().catch(() => ({}));
      setPingMap((prev) => ({
        ...prev,
        [srv.id]: {
          checking: false,
          reachable: Boolean(data.reachable),
          latencyMs: typeof data.latencyMs === 'number' ? data.latencyMs : undefined,
          error: data.error,
        },
      }));
    } catch {
      setPingMap((prev) => ({
        ...prev,
        [srv.id]: { checking: false, reachable: false, error: 'Network error testing server' },
      }));
    }
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const payload = reindexPriorities(servers);
      const res = await fetch('/api/settings/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serverEndpoints: payload }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setServers(payload);
        showToast('Failover server list saved & synced to MongoDB!', 'success');
      } else {
        showToast(data.message || 'Failed to save server list', 'error');
      }
    } catch {
      showToast('Network error saving server list', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (authLoading || !isAuthorized) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <Loader2 className="h-10 w-10 text-blue-600 animate-spin" />
      </div>
    );
  }

  return (
    <>
      <ToastContainer />
      <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-50">
        <Navigation />
        <div className="container mx-auto px-4 py-8 max-w-5xl space-y-6">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h1 className="text-3xl font-bold bg-gradient-to-r from-blue-600 to-indigo-600 bg-clip-text text-transparent flex items-center gap-3">
                <Server className="h-8 w-8 text-blue-600" />
                Failover Server Registry
              </h1>
              <p className="text-gray-600 text-sm mt-1">
                Configure your multi-tier backend servers (Local Electron PC → Paid VPS → Free
                Vercel). All Z108 &amp; mobile terminals automatically sync this priority order.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving || loading}
              className="flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold shadow-md transition disabled:opacity-50 cursor-pointer"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              <span>{saving ? 'Saving...' : 'Save Failover List'}</span>
            </button>
          </div>

          {/* Local Electron PC LAN Microserver Card */}
          {lanInfo && !lanInfo.isCloud && lanInfo.lanUrls.length > 0 && (
            <div className="bg-blue-50 border border-blue-200 rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-2 text-blue-900 font-semibold">
                <Wifi className="h-5 w-5 text-blue-600" />
                <span>This PC&apos;s LAN Microserver Is Active (Port {lanInfo.port})</span>
              </div>
              <p className="text-xs text-blue-800">
                Any Z108 Smart POS on the same shop Wi-Fi can connect directly to this PC at ~15ms
                latency with $0 cloud cost while this app is running:
              </p>
              <div className="flex flex-wrap gap-2">
                {lanInfo.lanUrls.map((url) => (
                  <div
                    key={url}
                    className="flex items-center gap-2 bg-white px-3 py-2 rounded-xl border border-blue-200 shadow-sm"
                  >
                    <Laptop className="h-4 w-4 text-blue-600" />
                    <code className="text-sm font-mono font-semibold text-gray-900">{url}</code>
                    <button
                      type="button"
                      onClick={() => handleQuickAddLocalPc(url)}
                      className="text-xs px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
                    >
                      + Add as Priority 1
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Configured Failover Priority List */}
          <div className="bg-white rounded-2xl shadow-lg p-6 border border-slate-200/70">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-bold text-gray-900">Active Failover Priority Order</h2>
              <span className="text-xs text-gray-500">
                #1 is tried first; clients fall through automatically if unreachable
              </span>
            </div>

            {loading ? (
              <div className="py-10 flex justify-center">
                <Loader2 className="h-8 w-8 text-blue-600 animate-spin" />
              </div>
            ) : servers.length === 0 ? (
              <div className="py-10 text-center text-gray-500 text-sm bg-slate-50 rounded-xl border border-dashed border-slate-300">
                No failover servers configured yet. Add your Local PC LAN URL, optional VPS, and
                Vercel fallback URL below.
              </div>
            ) : (
              <div className="space-y-3">
                {servers.map((srv, idx) => {
                  const typeMeta = TYPE_LABELS[srv.type] || TYPE_LABELS.custom;
                  const ping = pingMap[srv.id];
                  return (
                    <div
                      key={srv.id}
                      className={`p-4 rounded-xl border transition flex flex-col md:flex-row md:items-center justify-between gap-4 ${
                        srv.enabled
                          ? 'bg-white border-gray-200'
                          : 'bg-gray-50 border-gray-200 opacity-65'
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-8 h-8 rounded-full bg-blue-600 text-white font-bold text-sm flex items-center justify-center flex-shrink-0">
                          {idx + 1}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-gray-900">{srv.name}</span>
                            <span
                              className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${typeMeta.badge}`}
                            >
                              {typeMeta.label}
                            </span>
                            {!srv.enabled && (
                              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-red-100 text-red-700">
                                Disabled
                              </span>
                            )}
                          </div>
                          <div className="text-xs font-mono text-gray-600 mt-1 break-all">
                            {srv.url}
                          </div>

                          {ping && !ping.checking && (
                            <div className="mt-1.5 flex items-center gap-1.5 text-xs font-medium">
                              {ping.reachable ? (
                                <span className="text-emerald-700 flex items-center gap-1">
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  Online ({ping.latencyMs ?? '?'} ms)
                                </span>
                              ) : (
                                <span className="text-red-600 flex items-center gap-1">
                                  <XCircle className="h-3.5 w-3.5" />
                                  Unreachable: {ping.error || 'No response'}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
                        <button
                          type="button"
                          onClick={() => void testServer(srv)}
                          disabled={ping?.checking}
                          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center gap-1 cursor-pointer"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${ping?.checking ? 'animate-spin' : ''}`}
                          />
                          Test
                        </button>

                        <button
                          type="button"
                          onClick={() => toggleEnabled(srv.id)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                            srv.enabled
                              ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                              : 'bg-gray-200 text-gray-700 hover:bg-gray-300'
                          }`}
                        >
                          {srv.enabled ? 'Enabled' : 'Disabled'}
                        </button>

                        <button
                          type="button"
                          onClick={() => moveServer(idx, -1)}
                          disabled={idx === 0}
                          className="p-1.5 rounded-lg border border-gray-300 hover:bg-gray-100 disabled:opacity-30 cursor-pointer"
                          title="Move higher priority"
                        >
                          <ArrowUp className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveServer(idx, 1)}
                          disabled={idx === servers.length - 1}
                          className="p-1.5 rounded-lg border border-gray-300 hover:bg-gray-100 disabled:opacity-30 cursor-pointer"
                          title="Move lower priority"
                        >
                          <ArrowDown className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeServer(srv.id)}
                          className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 cursor-pointer"
                          title="Remove server"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Add New Server Form */}
          <form
            onSubmit={handleAddServer}
            className="bg-white rounded-2xl shadow-lg p-6 border border-slate-200/70 space-y-4"
          >
            <div className="flex items-center gap-2 font-bold text-gray-900">
              <Cloud className="h-5 w-5 text-indigo-600" />
              <h2>Add Backup or Cloud Server</h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">
                  Server Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Vercel Free Fallback"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">
                  Server Type
                </label>
                <select
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as IServerEndpoint['type'])}
                  className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm bg-white"
                >
                  <option value="local-pc">Local Electron PC (LAN)</option>
                  <option value="vps">Paid Cloud Server (VPS / Railway)</option>
                  <option value="vercel">Vercel Free Fallback</option>
                  <option value="custom">Custom Server</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Base URL</label>
                <input
                  type="url"
                  required
                  placeholder="https://gpower-crm.vercel.app"
                  value={newUrl}
                  onChange={(e) => setNewUrl(e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm font-mono"
                />
              </div>
            </div>

            <button
              type="submit"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Add to List
            </button>
          </form>

          {/* Sync Note */}
          <div className="bg-slate-900 text-slate-200 rounded-2xl p-5 flex items-start gap-3 text-xs leading-relaxed">
            <ShieldCheck className="h-5 w-5 text-emerald-400 flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-white mb-1">
                How Zero-Downtime Sync Works Across Servers
              </p>
              <p>
                Ensure every server in this list points to the same MongoDB Atlas database and uses
                the same <code className="text-emerald-300">NEXTAUTH_SECRET</code>. Because sales
                carry a unique <code className="text-emerald-300">clientRequestId</code>,
                automatic failover between your Shop PC, Paid Cloud Server, and Vercel never creates
                duplicate sales or drops sessions.
              </p>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
