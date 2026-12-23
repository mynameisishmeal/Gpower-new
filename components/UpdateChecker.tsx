'use client';

import React, { useEffect, useState } from 'react';
import {
  Download,
  RefreshCw,
  CheckCircle2,
  X,
  Clock,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { UpdateStatusEvent } from '@/types';

const DEFAULT_GRACE_SECONDS = 300; // 5 minutes

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function UpdateChecker() {
  const [isElectron, setIsElectron] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateStatusEvent | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const [restarting, setRestarting] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.electronAPI?.isElectron) return;

    const api = window.electronAPI;
    let active = true;
    const rafId = requestAnimationFrame(() => setIsElectron(true));

    const applyUpdateEvent = (data: UpdateStatusEvent | null) => {
      if (!active || !data) return;
      setUpdateInfo(data);
      if (data.status === 'available' || data.status === 'downloaded' || data.status === 'installing') {
        setDismissed(false);
      }
      if (data.status === 'downloaded' || data.status === 'installing') {
        setMinimized(false);
      }
      if (data.status === 'downloaded' && typeof data.forceInstallAt === 'number') {
        const secs = Math.max(0, Math.ceil((data.forceInstallAt - Date.now()) / 1000));
        setRemainingSeconds(secs);
      } else if (data.status !== 'downloaded') {
        setRemainingSeconds(null);
      }
    };

    if (typeof api.getUpdateStatus === 'function') {
      api
        .getUpdateStatus()
        .then((initialStatus) => applyUpdateEvent(initialStatus))
        .catch(() => {
          // ignore initial status fetch error
        });
    }

    const cleanup = api.onUpdateStatus((data: UpdateStatusEvent) => {
      applyUpdateEvent(data);
    });

    return () => {
      active = false;
      cancelAnimationFrame(rafId);
      if (typeof cleanup === 'function') cleanup();
    };
  }, []);

  const forceInstallAt = updateInfo?.forceInstallAt;
  const isDownloaded = updateInfo?.status === 'downloaded';

  useEffect(() => {
    if (!isDownloaded || typeof forceInstallAt !== 'number') return;

    const tick = () => {
      const secs = Math.max(0, Math.ceil((forceInstallAt - Date.now()) / 1000));
      setRemainingSeconds(secs);
      // Automatically expand the banner in the final 60 seconds so the user cannot miss it
      if (secs <= 60) {
        setMinimized(false);
      }
    };

    const rafId = requestAnimationFrame(tick);
    const intervalId = setInterval(tick, 1000);

    return () => {
      cancelAnimationFrame(rafId);
      clearInterval(intervalId);
    };
  }, [isDownloaded, forceInstallAt]);

  if (!isElectron || !updateInfo) {
    return null;
  }

  if (
    updateInfo.status === 'not-available' ||
    updateInfo.status === 'checking' ||
    updateInfo.status === 'error'
  ) {
    return null;
  }

  const isInstalling = updateInfo.status === 'installing';
  const isMandatoryDownloaded = isDownloaded && (updateInfo.forceUpdate ?? true);

  if (dismissed && !isMandatoryDownloaded && !isInstalling) {
    return null;
  }

  const handleInstall = () => {
    if (restarting) return;
    setRestarting(true);
    void window.electronAPI?.installUpdate();
  };

  if (isInstalling) {
    return (
      <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4 print:hidden">
        <div className="max-w-md w-full bg-slate-900 border border-slate-700 text-white rounded-2xl shadow-2xl p-6 text-center space-y-4">
          <div className="mx-auto w-14 h-14 rounded-full bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center">
            <RefreshCw className="w-7 h-7 text-emerald-400 animate-spin" />
          </div>
          <div>
            <h3 className="text-lg font-bold text-white">Installing Mandatory Update</h3>
            <p className="text-sm text-slate-300 mt-1">
              {updateInfo.version
                ? `Closing app to install Gpower CRM v${updateInfo.version} in the background...`
                : 'Closing app to install the update in the background...'}
            </p>
          </div>
          <div className="rounded-xl bg-slate-800/80 border border-slate-700/80 px-3.5 py-2.5 text-xs text-slate-300 leading-relaxed">
            An on-screen <span className="font-semibold text-emerald-400">Gpower CRM - Updating</span>{' '}
            progress window is tracking installation live (usually 1–5 minutes). Please wait — Gpower CRM
            will reopen automatically when ready.
          </div>
        </div>
      </div>
    );
  }

  const totalGraceSeconds =
    typeof updateInfo.gracePeriodMs === 'number' && updateInfo.gracePeriodMs > 0
      ? Math.round(updateInfo.gracePeriodMs / 1000)
      : DEFAULT_GRACE_SECONDS;
  const displaySeconds = remainingSeconds ?? totalGraceSeconds;
  const isUrgent = isMandatoryDownloaded && displaySeconds <= 60;
  const remainingPct = Math.max(
    0,
    Math.min(100, (displaySeconds / Math.max(1, totalGraceSeconds)) * 100)
  );

  // Compact persistent corner pill when minimized during mandatory grace window
  if (isMandatoryDownloaded && minimized && !isUrgent) {
    return (
      <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2 bg-slate-900/95 backdrop-blur-md text-white px-3.5 py-2.5 rounded-full shadow-2xl border border-amber-500/60 print:hidden">
        <Clock className="w-4 h-4 text-amber-400 animate-pulse flex-shrink-0" />
        <span className="text-xs font-semibold">
          Auto-update in{' '}
          <span className="font-mono text-amber-300">{formatCountdown(displaySeconds)}</span>
        </span>
        <button
          type="button"
          onClick={handleInstall}
          disabled={restarting}
          className="text-[11px] px-2.5 py-1 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white font-semibold transition disabled:opacity-50 cursor-pointer"
        >
          Update Now
        </button>
        <button
          type="button"
          onClick={() => setMinimized(false)}
          className="text-slate-400 hover:text-white p-1 rounded-full hover:bg-slate-800 transition cursor-pointer"
          aria-label="Expand update notice"
          title="Expand"
        >
          <ChevronUp className="w-4 h-4" />
        </button>
      </div>
    );
  }

  return (
    <div
      className={`fixed bottom-5 right-5 z-50 max-w-sm w-full bg-slate-900/95 backdrop-blur-xl text-white p-4 rounded-2xl shadow-2xl border animate-[gp-slide-up_0.22s_cubic-bezier(0.16,1,0.3,1)_both] print:hidden ${
        isUrgent
          ? 'border-red-500 ring-2 ring-red-500/40'
          : isMandatoryDownloaded
          ? 'border-amber-500/70'
          : 'border-slate-700/60'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          {updateInfo.status === 'downloading' && (
            <RefreshCw className="w-5 h-5 text-blue-400 animate-spin flex-shrink-0" />
          )}
          {isMandatoryDownloaded &&
            (isUrgent ? (
              <AlertTriangle className="w-5 h-5 text-red-400 animate-pulse flex-shrink-0" />
            ) : (
              <CheckCircle2 className="w-5 h-5 text-emerald-400 flex-shrink-0" />
            ))}
          {updateInfo.status === 'available' && (
            <Download className="w-5 h-5 text-indigo-400 flex-shrink-0" />
          )}

          <div>
            <h4 className="text-sm font-semibold text-slate-100">
              {isUrgent
                ? 'Restarting Very Soon!'
                : isMandatoryDownloaded
                ? `Mandatory Update v${updateInfo.version || ''} Ready`
                : 'Mandatory Software Update'}
            </h4>
            <p className="text-xs text-slate-300 mt-0.5">
              {isMandatoryDownloaded
                ? 'Please round up your current task. An on-screen progress window will track the background install until Gpower CRM reopens.'
                : updateInfo.message || `Version ${updateInfo.version || ''}`}
            </p>
          </div>
        </div>

        {isMandatoryDownloaded ? (
          !isUrgent && (
            <button
              type="button"
              onClick={() => setMinimized(true)}
              className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition cursor-pointer"
              aria-label="Minimize update countdown"
              title="Minimize"
            >
              <ChevronDown className="w-4 h-4" />
            </button>
          )
        ) : (
          <button
            type="button"
            onClick={() => setDismissed(true)}
            className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition cursor-pointer"
            aria-label="Dismiss"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {updateInfo.status === 'downloading' && typeof updateInfo.percent === 'number' && (
        <div className="mt-3">
          <div className="w-full bg-slate-800 rounded-full h-1.5 overflow-hidden">
            <div
              className="bg-blue-500 h-1.5 rounded-full transition-all duration-300 ease-out"
              style={{ width: `${updateInfo.percent}%` }}
            />
          </div>
          <div className="flex justify-between text-[11px] text-slate-400 mt-1">
            <span>Downloading update...</span>
            <span>{updateInfo.percent}%</span>
          </div>
        </div>
      )}

      {isMandatoryDownloaded && (
        <div className="mt-3 space-y-2.5">
          <div
            className={`rounded-lg px-3 py-2 flex items-center justify-between border ${
              isUrgent
                ? 'bg-red-500/15 border-red-500/40 text-red-200'
                : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
            }`}
          >
            <span className="text-xs font-medium flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              Auto-restarting in
            </span>
            <span className="font-mono text-base font-bold tracking-wider">
              {formatCountdown(displaySeconds)}
            </span>
          </div>

          <div className="w-full bg-slate-800 rounded-full h-1.5 overflow-hidden">
            <div
              className={`h-1.5 rounded-full transition-all duration-1000 ease-linear ${
                isUrgent ? 'bg-red-500' : 'bg-amber-400'
              }`}
              style={{ width: `${remainingPct}%` }}
            />
          </div>

          <div className="pt-1 flex justify-end">
            <button
              type="button"
              onClick={handleInstall}
              disabled={restarting}
              className="w-full text-xs px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold shadow transition flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${restarting ? 'animate-spin' : ''}`} />
              {restarting ? 'Restarting & Installing...' : 'Restart & Apply Now'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
