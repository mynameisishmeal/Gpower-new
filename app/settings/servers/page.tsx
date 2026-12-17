'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import Navigation from '@/components/Navigation';
import { usePageGuard } from '@/lib/auth/usePageGuard';
import { useToast } from '@/components/Toast';
import { CloudflareTunnelStatus, IServerEndpoint } from '@/types';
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
  Globe,
  ExternalLink,
  Copy,
  Power,
  KeyRound,
  LogIn,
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

interface SyncedCloudflareMeta {
  enabled?: boolean;
  mode?: 'quick' | 'named';
  publicUrl?: string;
  updatedAt?: string;
}

const TYPE_LABELS: Record<IServerEndpoint['type'], { label: string; badge: string }> = {
  'local-pc': { label: 'Local Electron PC (LAN)', badge: 'bg-blue-100 text-blue-700' },
  cloudflare: { label: 'Cloudflare Tunnel (Wide-Range)', badge: 'bg-orange-100 text-orange-700' },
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
  const [syncedCfMeta, setSyncedCfMeta] = useState<SyncedCloudflareMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pingMap, setPingMap] = useState<Record<string, PingResult>>({});

  // Cloudflare Tunnel Desktop IPC state
  const [isElectron, setIsElectron] = useState(false);
  const [tunnelStatus, setTunnelStatus] = useState<CloudflareTunnelStatus | null>(null);
  const [tunnelModeTab, setTunnelModeTab] = useState<'quick' | 'named'>('quick');
  const [namedMethodTab, setNamedMethodTab] = useState<'oauth' | 'token'>('oauth');
  const [cfHostname, setCfHostname] = useState('');
  const [cfToken, setCfToken] = useState('');
  const [cfPublicUrl, setCfPublicUrl] = useState('');
  const [tunnelBusy, setTunnelBusy] = useState(false);
  const lastConnectedUrlRef = useRef('');

  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newType, setNewType] = useState<IServerEndpoint['type']>('vercel');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [settingsRes, lanRes] = await Promise.all([
        fetch('/api/settings/get', { cache: 'no-store' }),
        fetch('/api/system/lan-info', { cache: 'no-store' }),
      ]);
      const settingsData = await settingsRes.json().catch(() => ({}));
      const lanData = await lanRes.json().catch(() => ({}));

      if (settingsRes.ok && settingsData.success && settingsData.settings) {
        const list: IServerEndpoint[] = Array.isArray(settingsData.settings.serverEndpoints)
          ? [...settingsData.settings.serverEndpoints].sort((a, b) => a.priority - b.priority)
          : [];
        setServers(list);
        if (settingsData.settings.cloudflareTunnel) {
          setSyncedCfMeta(settingsData.settings.cloudflareTunnel as SyncedCloudflareMeta);
        }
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

  // Hydrate & subscribe to Electron Cloudflare Tunnel status
  useEffect(() => {
    if (!isAuthorized || typeof window === 'undefined') return;
    const api = window.electronAPI;
    if (!api?.isElectron || !api.getTunnelStatus) return;

    let active = true;
    const initTunnel = async () => {
      setIsElectron(true);
      try {
        const st = await api.getTunnelStatus!();
        if (!active || !st) return;
        setTunnelStatus(st);
        setTunnelModeTab(st.mode === 'named' ? 'named' : 'quick');
        setNamedMethodTab(st.namedAuthMethod === 'token' ? 'token' : 'oauth');
        if (st.customHostname) setCfHostname(st.customHostname);
        if (st.mode === 'named' && st.publicUrl) setCfPublicUrl(st.publicUrl);
        if (st.status === 'connected' && st.publicUrl) {
          lastConnectedUrlRef.current = st.publicUrl;
        }
      } catch {
        // ignore if desktop IPC unavailable
      }
    };
    void initTunnel();

    const unsubscribe = api.onTunnelStatus?.((next) => {
      if (!active) return;
      setTunnelStatus(next);
      if (next.status === 'connected' && next.publicUrl && next.publicUrl !== lastConnectedUrlRef.current) {
        lastConnectedUrlRef.current = next.publicUrl;
        // Refresh failover list after Electron publishes the new tunnel URL into MongoDB
        setTimeout(() => {
          void loadData();
        }, 1200);
      }
    });

    return () => {
      active = false;
      if (unsubscribe) unsubscribe();
    };
  }, [isAuthorized, loadData]);

  const reindexPriorities = (list: IServerEndpoint[]): IServerEndpoint[] =>
    list.map((srv, idx) => ({ ...srv, priority: idx + 1 }));

  const handleStartQuickTunnel = async () => {
    const api = window.electronAPI;
    if (!api?.startQuickTunnel || tunnelBusy) return;
    setTunnelBusy(true);
    try {
      const res = await api.startQuickTunnel({ autoStart: tunnelStatus?.autoStart ?? true });
      setTunnelStatus(res);
      if (res.status === 'connected') {
        showToast('Cloudflare Quick Tunnel is live & synced to MongoDB!', 'success');
        void loadData();
      } else if (res.lastError) {
        showToast(res.lastError, 'error');
      }
    } finally {
      setTunnelBusy(false);
    }
  };

  const handleSignInWithCloudflare = async () => {
    const api = window.electronAPI;
    if (!api?.signInWithCloudflare || tunnelBusy) return;
    setTunnelBusy(true);
    try {
      const res = await api.signInWithCloudflare();
      setTunnelStatus(res);
      if (res.hasCloudflareCert) {
        showToast('Signed in with Cloudflare! Now enter your custom hostname below.', 'success');
      } else if (res.lastError) {
        showToast(res.lastError, 'error');
      } else {
        showToast('Complete authorization in your browser window.', 'warning');
      }
    } finally {
      setTunnelBusy(false);
    }
  };

  const handleProvisionOAuthDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    const api = window.electronAPI;
    if (!api?.provisionCloudflareDomain || tunnelBusy) return;
    if (!cfHostname.trim()) {
      showToast('Enter a hostname like pos.yourdomain.com', 'error');
      return;
    }
    setTunnelBusy(true);
    try {
      const res = await api.provisionCloudflareDomain({
        hostname: cfHostname.trim(),
        autoStart: true,
      });
      setTunnelStatus(res);
      if (res.status === 'connected') {
        showToast(`Custom domain ${res.publicUrl} is live & synced!`, 'success');
        void loadData();
      } else if (res.lastError) {
        showToast(res.lastError, 'error');
      }
    } finally {
      setTunnelBusy(false);
    }
  };

  const handleConnectTokenTunnel = async (e: React.FormEvent) => {
    e.preventDefault();
    const api = window.electronAPI;
    if (!api?.startNamedTunnelToken || tunnelBusy) return;
    if (!cfToken.trim() && !tunnelStatus?.hasToken) {
      showToast('Paste your Cloudflare Tunnel Token from Zero Trust', 'error');
      return;
    }
    setTunnelBusy(true);
    try {
      const res = await api.startNamedTunnelToken({
        token: cfToken.trim() || undefined,
        publicUrl: cfPublicUrl.trim(),
        autoStart: true,
      });
      setTunnelStatus(res);
      if (res.status === 'connected') {
        setCfToken('');
        showToast('Named Cloudflare Tunnel connected & synced to all terminals!', 'success');
        void loadData();
      } else if (res.lastError) {
        showToast(res.lastError, 'error');
      }
    } finally {
      setTunnelBusy(false);
    }
  };

  const handleStopTunnel = async () => {
    const api = window.electronAPI;
    if (!api?.stopTunnel) return;
    const res = await api.stopTunnel();
    setTunnelStatus(res);
    showToast('Cloudflare Tunnel stopped', 'warning');
  };

  const handleToggleAutoStart = async (enabled: boolean) => {
    const api = window.electronAPI;
    if (!api?.setTunnelAutoStart) return;
    const res = await api.setTunnelAutoStart(enabled);
    setTunnelStatus(res);
    showToast(
      enabled
        ? 'Cloudflare Tunnel will auto-start whenever Gpower Desktop opens'
        : 'Tunnel auto-start disabled',
      'success'
    );
  };

  const copyToClipboard = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast('Copied URL to clipboard', 'success');
    } catch {
      showToast('Could not copy URL', 'error');
    }
  };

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

  const isTunnelConnected = tunnelStatus?.status === 'connected';
  const isTunnelWorking =
    tunnelBusy ||
    tunnelStatus?.status === 'downloading' ||
    tunnelStatus?.status === 'starting' ||
    tunnelStatus?.status === 'authenticating';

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
                Failover Server &amp; Cloudflare Tunnel
              </h1>
              <p className="text-gray-600 text-sm mt-1">
                Super Admin network control: Local PC LAN → Cloudflare Wide-Range Tunnel → Optional
                VPS → Free Vercel Fallback. Every Z108 terminal syncs this list automatically.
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

          {/* Cloudflare Tunnel Control Center (CGNAT & Cross-Network Bypass) */}
          <div className="bg-white rounded-2xl shadow-lg border border-orange-200 overflow-hidden">
            <div className="bg-gradient-to-r from-orange-500 to-amber-500 px-6 py-4 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Globe className="h-6 w-6" />
                <div>
                  <h2 className="font-bold text-lg">
                    Cloudflare Tunnel — Reach This PC From Any Network (4G / Behind CGNAT)
                  </h2>
                  <p className="text-xs text-orange-50">
                    Works even when your ISP IP changes or Z108 is on mobile data — $0/month.
                  </p>
                </div>
              </div>

              {isElectron && tunnelStatus && (
                <span
                  className={`px-3 py-1 rounded-full text-xs font-bold self-start sm:self-center ${
                    isTunnelConnected
                      ? 'bg-emerald-950/40 text-emerald-100 border border-emerald-200/40'
                      : tunnelStatus.status === 'error'
                        ? 'bg-red-950/50 text-red-100'
                        : 'bg-black/20 text-white'
                  }`}
                >
                  {tunnelStatus.status.toUpperCase()}
                </span>
              )}
            </div>

            <div className="p-6 space-y-5">
              {!isElectron ? (
                <div className="bg-orange-50 border border-orange-200 rounded-xl p-4 text-sm text-orange-900 space-y-2">
                  <p className="font-semibold">
                    Open this page inside the Gpower Desktop App on your Shop PC to start or connect
                    Cloudflare Tunnel.
                  </p>
                  {syncedCfMeta?.publicUrl ? (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span>Last synced Shop PC Tunnel:</span>
                      <code className="px-2 py-1 bg-white rounded border border-orange-200 font-mono">
                        {syncedCfMeta.publicUrl}
                      </code>
                      <span className="uppercase font-bold text-orange-700">
                        ({syncedCfMeta.mode || 'quick'})
                      </span>
                    </div>
                  ) : (
                    <p className="text-xs text-orange-800">
                      Once started on your Shop PC Desktop App, the live Cloudflare URL syncs
                      automatically into MongoDB and appears in the Failover Priority Order below.
                    </p>
                  )}
                </div>
              ) : (
                <>
                  {/* Active Public URL Banner */}
                  {tunnelStatus?.publicUrl && (
                    <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-emerald-800 flex items-center gap-1.5">
                          <CheckCircle2 className="h-4 w-4" />
                          <span>
                            {isTunnelConnected
                              ? 'Live Wide-Range Tunnel URL (Auto-Synced to All Z108 Terminals)'
                              : 'Last Configured Tunnel URL'}
                          </span>
                        </div>
                        <code className="block text-sm font-mono font-bold text-emerald-950 mt-1 break-all">
                          {tunnelStatus.publicUrl}
                        </code>
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <button
                          type="button"
                          onClick={() => void copyToClipboard(tunnelStatus.publicUrl)}
                          className="px-3 py-2 rounded-lg bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-100 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          Copy
                        </button>
                        {isTunnelConnected && (
                          <button
                            type="button"
                            onClick={() => void handleStopTunnel()}
                            className="px-3 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <Power className="h-3.5 w-3.5" />
                            Stop
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Download / Status Feedback */}
                  {tunnelStatus?.status === 'downloading' && (
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs font-semibold text-orange-700">
                        <span>{tunnelStatus.message}</span>
                        <span>{tunnelStatus.downloadPercent}%</span>
                      </div>
                      <div className="w-full h-2.5 bg-orange-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-orange-500 transition-all"
                          style={{ width: `${tunnelStatus.downloadPercent}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {tunnelStatus?.lastError && (
                    <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-700 font-medium">
                      {tunnelStatus.lastError}
                    </div>
                  )}

                  {/* Mode Switcher: Quick vs Custom Domain */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 pb-3">
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setTunnelModeTab('quick')}
                        className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                          tunnelModeTab === 'quick'
                            ? 'bg-orange-500 text-white shadow-sm'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        1. Free Quick Tunnel (No Domain — $0)
                      </button>
                      <button
                        type="button"
                        onClick={() => setTunnelModeTab('named')}
                        className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                          tunnelModeTab === 'named'
                            ? 'bg-orange-500 text-white shadow-sm'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        2. Custom Domain (Sign in with Cloudflare)
                      </button>
                    </div>

                    <label className="flex items-center gap-2 text-xs font-semibold text-gray-700 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={Boolean(tunnelStatus?.autoStart)}
                        onChange={(e) => void handleToggleAutoStart(e.target.checked)}
                        className="h-4 w-4 rounded border-gray-300 text-orange-600 focus:ring-orange-500"
                      />
                      Auto-start tunnel when Desktop App opens
                    </label>
                  </div>

                  {tunnelModeTab === 'quick' ? (
                    <div className="space-y-3">
                      <p className="text-xs text-gray-600 leading-relaxed">
                        Zero signup, zero domain required. Starts an encrypted{' '}
                        <code>https://...trycloudflare.com</code> tunnel to this PC and
                        automatically publishes the live URL to MongoDB so every Z108 terminal finds
                        this PC even on 4G/other Wi-Fi.
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void handleStartQuickTunnel()}
                          disabled={isTunnelWorking}
                          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-sm font-semibold shadow-sm transition disabled:opacity-50 cursor-pointer"
                        >
                          {isTunnelWorking ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Globe className="h-4 w-4" />
                          )}
                          <span>
                            {isTunnelConnected && tunnelStatus?.mode === 'quick'
                              ? 'Restart Quick Tunnel'
                              : 'Start Free Quick Tunnel'}
                          </span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setNamedMethodTab('oauth')}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                            namedMethodTab === 'oauth'
                              ? 'bg-slate-900 text-white'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          Sign in with Cloudflare (Browser)
                        </button>
                        <button
                          type="button"
                          onClick={() => setNamedMethodTab('token')}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                            namedMethodTab === 'token'
                              ? 'bg-slate-900 text-white'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          Use Zero Trust Tunnel Token
                        </button>
                      </div>

                      {namedMethodTab === 'oauth' ? (
                        <div className="space-y-4 bg-slate-50 rounded-xl p-4 border border-slate-200">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div>
                              <p className="text-sm font-bold text-gray-900">
                                Step 1: Authorize Your Cloudflare Domain
                              </p>
                              <p className="text-xs text-gray-600">
                                {tunnelStatus?.hasCloudflareCert
                                  ? 'Signed in with Cloudflare! You can provision or change your custom domain anytime.'
                                  : 'Opens Cloudflare in your browser so you can pick your domain and click Authorize.'}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleSignInWithCloudflare()}
                              disabled={isTunnelWorking}
                              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold shadow-sm transition disabled:opacity-50 cursor-pointer flex-shrink-0"
                            >
                              {tunnelStatus?.status === 'authenticating' ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <LogIn className="h-4 w-4" />
                              )}
                              <span>
                                {tunnelStatus?.hasCloudflareCert
                                  ? 'Re-Sign In with Cloudflare'
                                  : 'Sign in with Cloudflare'}
                              </span>
                            </button>
                          </div>

                          <form onSubmit={handleProvisionOAuthDomain} className="space-y-3 pt-2 border-t border-slate-200">
                            <p className="text-sm font-bold text-gray-900">
                              Step 2: Set Your Permanent POS Hostname
                            </p>
                            <div className="flex flex-col sm:flex-row gap-2">
                              <input
                                type="text"
                                required
                                value={cfHostname}
                                onChange={(e) => setCfHostname(e.target.value)}
                                placeholder="pos.yourdomain.com"
                                className="flex-1 px-3.5 py-2.5 bg-white border border-gray-300 rounded-xl text-sm font-mono"
                              />
                              <button
                                type="submit"
                                disabled={isTunnelWorking || !tunnelStatus?.hasCloudflareCert}
                                className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition disabled:opacity-40 cursor-pointer"
                              >
                                Create &amp; Connect Domain
                              </button>
                            </div>
                          </form>
                        </div>
                      ) : (
                        <form
                          onSubmit={handleConnectTokenTunnel}
                          className="space-y-3 bg-slate-50 rounded-xl p-4 border border-slate-200"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs text-gray-600">
                              Create a tunnel in Cloudflare Zero Trust, point a Public Hostname to{' '}
                              <code>http://localhost:{lanInfo?.port || 3000}</code>, then paste the
                              token here (encrypted locally on this PC).
                            </p>
                            <button
                              type="button"
                              onClick={() => void window.electronAPI?.openCloudflareDashboard?.()}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-orange-300 text-orange-700 hover:bg-orange-50 text-xs font-semibold cursor-pointer"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              Open Cloudflare Zero Trust
                            </button>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div>
                              <label className="block text-xs font-semibold text-gray-600 mb-1">
                                Public Domain URL
                              </label>
                              <input
                                type="url"
                                required
                                value={cfPublicUrl}
                                onChange={(e) => setCfPublicUrl(e.target.value)}
                                placeholder="https://pos.yourdomain.com"
                                className="w-full px-3.5 py-2.5 bg-white border border-gray-300 rounded-xl text-sm font-mono"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-gray-600 mb-1">
                                Cloudflare Tunnel Token{' '}
                                {tunnelStatus?.hasToken && (
                                  <span className="text-emerald-700">(Saved — leave blank to keep)</span>
                                )}
                              </label>
                              <input
                                type="password"
                                value={cfToken}
                                onChange={(e) => setCfToken(e.target.value)}
                                placeholder="eyJhIjoi..."
                                className="w-full px-3.5 py-2.5 bg-white border border-gray-300 rounded-xl text-sm font-mono"
                              />
                            </div>
                          </div>

                          <button
                            type="submit"
                            disabled={isTunnelWorking}
                            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition disabled:opacity-50 cursor-pointer"
                          >
                            <KeyRound className="h-4 w-4" />
                            <span>Save Encrypted Token &amp; Connect</span>
                          </button>
                        </form>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Local Electron PC LAN Microserver Card */}
          {lanInfo && !lanInfo.isCloud && lanInfo.lanUrls.length > 0 && (
            <div className="bg-blue-50 border border-blue-200 rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-2 text-blue-900 font-semibold">
                <Wifi className="h-5 w-5 text-blue-600" />
                <span>This PC&apos;s Local Wi-Fi Microserver Is Active (Port {lanInfo.port})</span>
              </div>
              <p className="text-xs text-blue-800">
                Z108 terminals on the same shop Wi-Fi auto-discover this PC automatically (~15ms
                latency, $0 cloud cost):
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
                #1 tried first; Z108 falls through automatically if a server is off
              </span>
            </div>

            {loading ? (
              <div className="py-10 flex justify-center">
                <Loader2 className="h-8 w-8 text-blue-600 animate-spin" />
              </div>
            ) : servers.length === 0 ? (
              <div className="py-10 text-center text-gray-500 text-sm bg-slate-50 rounded-xl border border-dashed border-slate-300">
                No failover servers configured yet. Start Cloudflare Tunnel above or add your Local
                PC, VPS, and Vercel fallback URL below.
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
              <h2>Add Backup or Cloud Fallback Server (e.g. Free Vercel or VPS)</h2>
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
                  <option value="cloudflare">Cloudflare Tunnel (Wide-Range)</option>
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
                Recommended 4-Tier Zero-Downtime Order ($0/month)
              </p>
              <p>
                <strong>#1 Local PC (LAN)</strong> (instant on shop Wi-Fi) →{' '}
                <strong>#2 Cloudflare Tunnel</strong> (reaches your PC over 4G / different networks
                behind CGNAT) → <strong>#3 Vercel Free Fallback</strong> (takes over automatically
                when the Shop PC is turned off) → <strong>#4 Z108 Offline SQLite Queue</strong>.
                Keep your Vercel URL in this list so Z108 can also discover fresh Quick Tunnel URLs
                after PC reboots!
              </p>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
