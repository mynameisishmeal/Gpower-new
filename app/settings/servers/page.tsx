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
  'local-pc': { label: 'Shop Computer (Same Wi-Fi)', badge: 'bg-blue-100 text-blue-700' },
  cloudflare: { label: 'Remote Link (Anywhere)', badge: 'bg-orange-100 text-orange-700' },
  vps: { label: 'Paid Backup Server', badge: 'bg-purple-100 text-purple-700' },
  vercel: { label: 'Free Online Backup', badge: 'bg-emerald-100 text-emerald-700' },
  custom: { label: 'Other Server', badge: 'bg-gray-100 text-gray-700' },
};

const TUNNEL_STATUS_LABELS: Record<CloudflareTunnelStatus['status'], string> = {
  connected: 'CONNECTED',
  starting: 'CONNECTING...',
  downloading: 'DOWNLOADING...',
  authenticating: 'SIGNING IN...',
  stopped: 'OFF',
  error: 'NEEDS ATTENTION',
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
        showToast('Quick Link is live and shared with your Z108 handhelds!', 'success');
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
        showToast('Signed in! Now enter your permanent web address below.', 'success');
      } else if (res.lastError) {
        showToast(res.lastError, 'error');
      } else {
        showToast('Finish approving the sign-in in your browser window.', 'warning');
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
      showToast('Enter a web address like pos.yourshop.com', 'error');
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
        showToast(`Your permanent address ${res.publicUrl} is now live!`, 'success');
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
      showToast('Paste your Cloudflare setup key first', 'error');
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
        showToast('Permanent web address is live and shared with all handhelds!', 'success');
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
    showToast('Remote link turned off', 'warning');
  };

  const handleToggleAutoStart = async (enabled: boolean) => {
    const api = window.electronAPI;
    if (!api?.setTunnelAutoStart) return;
    const res = await api.setTunnelAutoStart(enabled);
    setTunnelStatus(res);
    showToast(
      enabled
        ? 'Remote link will turn on automatically whenever Gpower Desktop opens'
        : 'Auto-start turned off',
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
    showToast('Added to list — click Save Connection List to update all handhelds', 'success');
  };

  const handleQuickAddLocalPc = (lanUrl: string) => {
    if (servers.some((s) => s.url === lanUrl)) {
      showToast('This computer is already in your connection list', 'warning');
      return;
    }
    const entry: IServerEndpoint = {
      id: `lan-${Date.now().toString(36)}`,
      name: `Shop Computer (${lanInfo?.hostname || 'Wi-Fi'})`,
      url: lanUrl,
      type: 'local-pc',
      priority: 1,
      enabled: true,
    };
    setServers((prev) => reindexPriorities([entry, ...prev]));
    showToast('Added this computer as #1 — click Save Connection List to apply', 'success');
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
        showToast('Connection list saved and synced to all handhelds!', 'success');
      } else {
        showToast(data.message || 'Failed to save connection list', 'error');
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
                POS Connection &amp; Backup Servers
              </h1>
              <p className="text-gray-600 text-sm mt-1">
                Control how your Z108 handhelds connect to this shop computer and which online
                backup to use if this computer is turned off. Changes update all handhelds
                automatically.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving || loading}
              className="flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold shadow-md transition disabled:opacity-50 cursor-pointer"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              <span>{saving ? 'Saving...' : 'Save Connection List'}</span>
            </button>
          </div>

          {/* Remote Link Card */}
          <div className="bg-white rounded-2xl shadow-lg border border-orange-200 overflow-hidden">
            <div className="bg-gradient-to-r from-orange-500 to-amber-500 px-6 py-4 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Globe className="h-6 w-6" />
                <div>
                  <h2 className="font-bold text-lg">
                    Connect Handhelds From Anywhere (Free Remote Link)
                  </h2>
                  <p className="text-xs text-orange-50">
                    Lets your Z108 reach this computer over mobile data or another Wi-Fi — $0/month
                    (powered by Cloudflare).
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
                  {TUNNEL_STATUS_LABELS[tunnelStatus.status] || tunnelStatus.status.toUpperCase()}
                </span>
              )}
            </div>

            <div className="p-6 space-y-5">
              {!isElectron ? (
                <div className="bg-orange-50 border border-orange-200 rounded-xl p-4 text-sm text-orange-900 space-y-2">
                  <p className="font-semibold">
                    Open this page inside the Gpower Desktop App on your shop computer to turn on
                    or manage your Remote Link.
                  </p>
                  {syncedCfMeta?.publicUrl ? (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span>Last saved Remote Link:</span>
                      <code className="px-2 py-1 bg-white rounded border border-orange-200 font-mono">
                        {syncedCfMeta.publicUrl}
                      </code>
                      <span className="font-bold text-orange-700">
                        ({syncedCfMeta.mode === 'named' ? 'Permanent Address' : 'Quick Link'})
                      </span>
                    </div>
                  ) : (
                    <p className="text-xs text-orange-800">
                      Once turned on in the Desktop App, your shop computer&apos;s Remote Link is
                      shared with all Z108 handhelds automatically.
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
                              ? 'Live Remote Link (Shared Automatically With Your Z108 Handhelds)'
                              : 'Last Saved Remote Link'}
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
                            Turn Off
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

                  {(tunnelStatus?.status === 'starting' ||
                    tunnelStatus?.status === 'authenticating') && (
                    <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
                        <Loader2 className="h-4 w-4 animate-spin flex-shrink-0" />
                        <span>
                          {tunnelStatus.message ||
                            (tunnelStatus.status === 'authenticating'
                              ? 'Waiting for browser sign-in approval...'
                              : 'Connecting remote link...')}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleStopTunnel()}
                        className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold flex items-center gap-1 self-start sm:self-auto cursor-pointer"
                      >
                        <Power className="h-3.5 w-3.5" />
                        Cancel / Stop
                      </button>
                    </div>
                  )}

                  {tunnelStatus?.lastError && (
                    <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-700 font-medium">
                      {tunnelStatus.lastError}
                    </div>
                  )}

                  {/* Mode Switcher: Quick Link vs Permanent Web Address */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 pb-3">
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setTunnelModeTab('quick')}
                        className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                          tunnelModeTab === 'quick'
                            ? 'bg-orange-500 text-white shadow-sm'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        1. Quick Link (Free, Instant)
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
                        2. Permanent Web Address (Your Domain)
                      </button>
                    </div>

                    <label className="flex items-center gap-2 text-xs font-semibold text-gray-700 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={Boolean(tunnelStatus?.autoStart)}
                        onChange={(e) => void handleToggleAutoStart(e.target.checked)}
                        className="h-4 w-4 rounded border-gray-300 text-orange-600 focus:ring-orange-500"
                      />
                      Turn on automatically when Desktop App opens
                    </label>
                  </div>

                  {tunnelModeTab === 'quick' ? (
                    <div className="space-y-3">
                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs text-gray-700 space-y-1.5 leading-relaxed">
                        <p>
                          <strong>Best for starting right away ($0, no account needed):</strong>{' '}
                          Creates a temporary web link straight to this computer in one click.
                        </p>
                        <p className="text-gray-600">
                          Note: The link changes whenever this computer restarts, and Gpower
                          automatically sends the new link to your Z108 handhelds behind the scenes.
                        </p>
                      </div>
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
                              ? 'Get New Quick Link'
                              : 'Start Quick Link'}
                          </span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs text-gray-700 leading-relaxed">
                        <strong>Best for daily shop use ($0/month on Cloudflare):</strong> Gives
                        this computer one permanent address like <code>pos.yourshop.com</code> that
                        never changes, even after restarts or Wi-Fi switches. Requires a free
                        Cloudflare account and a domain name you own.
                      </div>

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
                          Easy Setup: Sign in with Cloudflare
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
                          Advanced: Paste Setup Key
                        </button>
                      </div>

                      {namedMethodTab === 'oauth' ? (
                        <div className="space-y-4 bg-slate-50 rounded-xl p-4 border border-slate-200">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div>
                              <p className="text-sm font-bold text-gray-900">
                                Step 1: Sign in to Cloudflare
                              </p>
                              <p className="text-xs text-gray-600">
                                {tunnelStatus?.hasCloudflareCert
                                  ? 'You are signed in! Enter your web address below to connect it.'
                                  : 'Opens your browser so you can pick your domain name and click Approve.'}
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
                                  ? 'Switch Cloudflare Account'
                                  : 'Sign in with Cloudflare'}
                              </span>
                            </button>
                          </div>

                          <form onSubmit={handleProvisionOAuthDomain} className="space-y-3 pt-2 border-t border-slate-200">
                            <p className="text-sm font-bold text-gray-900">
                              Step 2: Choose Your Permanent Address
                            </p>
                            <div className="flex flex-col sm:flex-row gap-2">
                              <input
                                type="text"
                                required
                                value={cfHostname}
                                onChange={(e) => setCfHostname(e.target.value)}
                                placeholder="pos.yourshop.com"
                                className="flex-1 px-3.5 py-2.5 bg-white border border-gray-300 rounded-xl text-sm font-mono"
                              />
                              <button
                                type="submit"
                                disabled={isTunnelWorking || !tunnelStatus?.hasCloudflareCert}
                                className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition disabled:opacity-40 cursor-pointer"
                              >
                                Save &amp; Connect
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
                              If you already created a connection in Cloudflare pointing to{' '}
                              <code>http://localhost:{lanInfo?.port || 3000}</code>, paste your
                              web address and setup key below.
                            </p>
                            <button
                              type="button"
                              onClick={() => void window.electronAPI?.openCloudflareDashboard?.()}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-orange-300 text-orange-700 hover:bg-orange-50 text-xs font-semibold cursor-pointer"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              Open Cloudflare Dashboard
                            </button>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div>
                              <label className="block text-xs font-semibold text-gray-600 mb-1">
                                Permanent Web Address
                              </label>
                              <input
                                type="url"
                                required
                                value={cfPublicUrl}
                                onChange={(e) => setCfPublicUrl(e.target.value)}
                                placeholder="https://pos.yourshop.com"
                                className="w-full px-3.5 py-2.5 bg-white border border-gray-300 rounded-xl text-sm font-mono"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-gray-600 mb-1">
                                Cloudflare Setup Key{' '}
                                {tunnelStatus?.hasToken && (
                                  <span className="text-emerald-700">(Saved — leave blank to keep)</span>
                                )}
                              </label>
                              <input
                                type="password"
                                value={cfToken}
                                onChange={(e) => setCfToken(e.target.value)}
                                placeholder="Paste setup key here..."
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
                            <span>Save Key &amp; Connect</span>
                          </button>
                        </form>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Local Shop Wi-Fi Card */}
          {lanInfo && !lanInfo.isCloud && lanInfo.lanUrls.length > 0 && (
            <div className="bg-blue-50 border border-blue-200 rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-2 text-blue-900 font-semibold">
                <Wifi className="h-5 w-5 text-blue-600" />
                <span>This Shop Computer Is Ready on Local Wi-Fi</span>
              </div>
              <p className="text-xs text-blue-800">
                Z108 handhelds on the same shop Wi-Fi connect to this computer automatically
                (fastest speed, completely free):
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
                      + Use as #1
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Configured Connection Order List */}
          <div className="bg-white rounded-2xl shadow-lg p-6 border border-slate-200/70">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 mb-4">
              <h2 className="text-lg font-bold text-gray-900">
                Connection Order (Top to Bottom)
              </h2>
              <span className="text-xs text-gray-500">
                #1 is tried first — if it&apos;s off, your Z108 moves to the next one automatically
              </span>
            </div>

            {loading ? (
              <div className="py-10 flex justify-center">
                <Loader2 className="h-8 w-8 text-blue-600 animate-spin" />
              </div>
            ) : servers.length === 0 ? (
              <div className="py-10 text-center text-gray-500 text-sm bg-slate-50 rounded-xl border border-dashed border-slate-300">
                No connections added yet. Start a Quick Link above or add a backup server below.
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
              <h2>Add a Backup Server (Optional)</h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">
                  Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Free Online Backup"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">
                  Type
                </label>
                <select
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as IServerEndpoint['type'])}
                  className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm bg-white"
                >
                  <option value="local-pc">Shop Computer (Same Wi-Fi)</option>
                  <option value="cloudflare">Remote Link (Anywhere)</option>
                  <option value="vps">Paid Backup Server</option>
                  <option value="vercel">Free Online Backup (Vercel)</option>
                  <option value="custom">Other Server</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">
                  Web Address (URL)
                </label>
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

          {/* Simple Guide */}
          <div className="bg-slate-900 text-slate-200 rounded-2xl p-5 flex items-start gap-3 text-xs leading-relaxed">
            <ShieldCheck className="h-5 w-5 text-emerald-400 flex-shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <p className="font-semibold text-white">
                How Your Z108 Stays Connected Automatically ($0/month)
              </p>
              <p>
                <strong>#1 Shop Computer (Same Wi-Fi)</strong> — Fastest when inside the shop.{' '}
                <strong>#2 Remote Link</strong> — Reaches this computer from mobile data or another
                Wi-Fi. <strong>#3 Free Online Backup</strong> — Takes over automatically if this
                computer is turned off. <strong>#4 Offline Mode</strong> — If internet drops
                completely, sales save on the Z108 and sync once internet returns.
              </p>
              <p className="text-slate-400">
                Tip: Keep your online backup link in the list above so your Z108 can always receive
                a fresh Quick Link after this computer restarts.
              </p>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
