'use client';

import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  Database,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  X,
  ChevronUp,
  ChevronDown,
} from 'lucide-react';

interface DbStatus {
  success: boolean;
  connected: boolean;
  host?: string;
  database?: string;
  userCount?: number;
  collectionsCount?: number;
  latencyMs?: number;
  error?: string;
}

export default function DbStatusIndicator() {
  const [status, setStatus] = useState<DbStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [lastChecked, setLastChecked] = useState<string>('');
  // Only auto-expand once per outage transition so dismissing stays dismissed
  const hasAutoExpandedRef = useRef(false);
  const lastCheckAtRef = useRef(0);

  const checkConnection = useCallback(async () => {
    lastCheckAtRef.current = Date.now();
    setLoading(true);
    try {
      const res = await fetch('/api/health/db', { cache: 'no-store' });
      const text = await res.text();
      let data: DbStatus;
      try {
        data = JSON.parse(text) as DbStatus;
      } catch {
        data = {
          success: false,
          connected: false,
          error: `Server responded with HTTP ${res.status}`,
        };
      }

      setStatus(data);
      setLastChecked(new Date().toLocaleTimeString());

      if (data.connected) {
        hasAutoExpandedRef.current = false;
      } else if (!hasAutoExpandedRef.current) {
        hasAutoExpandedRef.current = true;
        setExpanded(true);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to communicate with server';
      setStatus({
        success: false,
        connected: false,
        error: message,
      });
      setLastChecked(new Date().toLocaleTimeString());
      if (!hasAutoExpandedRef.current) {
        hasAutoExpandedRef.current = true;
        setExpanded(true);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const POLL_INTERVAL_MS = 60_000;
    const RESUME_COOLDOWN_MS = 15_000;

    const initTimer = setTimeout(() => {
      if (!document.hidden) {
        void checkConnection();
      }
    }, 0);

    const interval = setInterval(() => {
      if (!document.hidden) {
        void checkConnection();
      }
    }, POLL_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (!document.hidden && Date.now() - lastCheckAtRef.current >= RESUME_COOLDOWN_MS) {
        void checkConnection();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      clearTimeout(initTimer);
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [checkConnection]);

  if (!status && loading) {
    return (
      <div className="fixed bottom-4 left-4 z-40 flex items-center gap-2 bg-white/90 text-slate-700 backdrop-blur-xl px-3 py-1.5 rounded-full text-xs font-medium shadow-[var(--shadow-glass)] border border-slate-200/80 print:hidden">
        <RefreshCw className="h-3.5 w-3.5 animate-spin text-indigo-500" />
        <span>Checking Database...</span>
      </div>
    );
  }

  const isConnected = status?.connected === true;

  return (
    <div className="fixed bottom-4 left-4 z-40 font-sans print:hidden">
      {expanded && (
        <div className="mb-2.5 w-80 bg-white/95 backdrop-blur-xl text-slate-800 rounded-2xl shadow-[var(--shadow-dropdown)] border border-slate-200/90 overflow-hidden animate-[gp-slide-up_0.18s_cubic-bezier(0.16,1,0.3,1)_both]">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between bg-gradient-to-r from-slate-50/90 to-indigo-50/40">
            <div className="flex items-center gap-2">
              <div
                className={`h-7 w-7 rounded-lg flex items-center justify-center ${
                  isConnected ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'
                }`}
              >
                <Database className="h-4 w-4" />
              </div>
              <span className="font-bold text-sm text-slate-900">Database Status</span>
            </div>
            <button
              type="button"
              onClick={() => setExpanded(false)}
              aria-label="Close database diagnostics"
              className="text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors p-1 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="p-4 space-y-2.5 text-xs">
            <div className="flex justify-between items-center py-1 border-b border-slate-100">
              <span className="text-slate-500">Connection</span>
              <span
                className={`font-semibold flex items-center gap-1 ${
                  isConnected ? 'text-emerald-600' : 'text-rose-600'
                }`}
              >
                {isConnected ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5" />
                )}
                {isConnected ? 'Connected' : 'Disconnected'}
              </span>
            </div>

            {isConnected ? (
              <>
                <div className="flex justify-between items-center py-1 border-b border-slate-100">
                  <span className="text-slate-500">Latency</span>
                  <span className="text-emerald-600 font-mono font-semibold tabular-nums">
                    {status?.latencyMs || 0} ms
                  </span>
                </div>
                {status?.database && (
                  <div className="flex justify-between items-center py-1 border-b border-slate-100">
                    <span className="text-slate-500">Database</span>
                    <span className="font-mono text-slate-800 font-medium">{status.database}</span>
                  </div>
                )}
                {typeof status?.userCount === 'number' && (
                  <div className="flex justify-between items-center py-1 border-b border-slate-100">
                    <span className="text-slate-500">Users</span>
                    <span className="text-slate-800 font-mono tabular-nums">{status.userCount}</span>
                  </div>
                )}
                {typeof status?.collectionsCount === 'number' && (
                  <div className="flex justify-between items-center py-1 border-b border-slate-100">
                    <span className="text-slate-500">Collections</span>
                    <span className="text-slate-800 font-mono tabular-nums">
                      {status.collectionsCount}
                    </span>
                  </div>
                )}
              </>
            ) : (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200/80 text-rose-800 text-[11px] leading-relaxed break-words">
                <p className="font-bold text-rose-700 mb-1">Connection Error</p>
                {status?.error || 'Unable to connect to MongoDB'}
              </div>
            )}

            <div className="flex justify-between items-center text-[11px] text-slate-400 pt-1">
              <span>Checked {lastChecked || 'just now'}</span>
              <button
                type="button"
                onClick={() => void checkConnection()}
                disabled={loading}
                className="flex items-center gap-1 text-indigo-600 hover:text-indigo-700 font-semibold cursor-pointer transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
                <span>Re-test</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold shadow-[var(--shadow-glass)] backdrop-blur-xl border transition-all cursor-pointer ${
          isConnected
            ? 'bg-white/90 text-slate-700 border-slate-200/90 hover:bg-white hover:border-slate-300'
            : 'bg-rose-600 text-white border-rose-500 hover:bg-rose-700 animate-pulse'
        }`}
      >
        <span
          className={`h-2 w-2 rounded-full ${
            isConnected ? 'bg-emerald-500' : 'bg-white'
          }`}
        />
        <Database className={`h-3.5 w-3.5 ${isConnected ? 'text-slate-500' : 'text-white'}`} />
        <span className="tabular-nums">
          {isConnected ? `DB Live · ${status?.latencyMs || 0}ms` : 'Database Error'}
        </span>
        {expanded ? (
          <ChevronDown className="h-3 w-3 opacity-60" />
        ) : (
          <ChevronUp className="h-3 w-3 opacity-60" />
        )}
      </button>
    </div>
  );
}
