'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUpCircle,
  Download,
  RefreshCw,
  CheckCircle2,
  X,
  AlertCircle,
  Sparkles,
  Clock,
} from 'lucide-react';
import { UpdateStatusEvent } from '@/types';

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function UpdateNavTab() {
  const [isElectron, setIsElectron] = useState(false);
  const [currentVersion, setCurrentVersion] = useState<string>('');
  const [updateInfo, setUpdateInfo] = useState<UpdateStatusEvent | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [checkingManual, setCheckingManual] = useState(false);
  const [manualMessage, setManualMessage] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);
  const [lastCheckedTime, setLastCheckedTime] = useState<string | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const manualTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.electronAPI?.isElectron) return;

    const api = window.electronAPI;
    let active = true;
    const rafId = requestAnimationFrame(() => setIsElectron(true));

    api
      .getVersion()
      .then((v: string) => {
        if (active) setCurrentVersion(v);
      })
      .catch(() => {
        // ignore version lookup error
      });

    const handleStatus = (data: UpdateStatusEvent | null) => {
      if (!active || !data) return;
      setUpdateInfo(data);
      setLastCheckedTime(new Date().toLocaleTimeString());
      if (data.status === 'downloaded' && typeof data.forceInstallAt === 'number') {
        setRemainingSeconds(Math.max(0, Math.ceil((data.forceInstallAt - Date.now()) / 1000)));
      } else if (data.status !== 'downloaded') {
        setRemainingSeconds(null);
      }
      if (data.status === 'not-available') {
        setIsError(false);
        setManualMessage('You are running the latest version.');
      } else if (data.status === 'error') {
        setIsError(true);
        setManualMessage(data.message || 'Unable to reach update server.');
      } else {
        setIsError(false);
      }
    };

    if (typeof api.getUpdateStatus === 'function') {
      api
        .getUpdateStatus()
        .then((initialStatus) => handleStatus(initialStatus))
        .catch(() => {
          // ignore initial status fetch error
        });
    }

    const cleanup = api.onUpdateStatus((data: UpdateStatusEvent) => {
      handleStatus(data);
    });

    return () => {
      active = false;
      cancelAnimationFrame(rafId);
      if (manualTimerRef.current) {
        clearTimeout(manualTimerRef.current);
        manualTimerRef.current = null;
      }
      if (typeof cleanup === 'function') cleanup();
    };
  }, []);

  const navForceInstallAt = updateInfo?.forceInstallAt;
  const navIsDownloaded = updateInfo?.status === 'downloaded';

  useEffect(() => {
    if (!navIsDownloaded || typeof navForceInstallAt !== 'number') return;

    const tick = () => {
      setRemainingSeconds(Math.max(0, Math.ceil((navForceInstallAt - Date.now()) / 1000)));
    };

    const rafId = requestAnimationFrame(tick);
    const intervalId = setInterval(tick, 1000);

    return () => {
      cancelAnimationFrame(rafId);
      clearInterval(intervalId);
    };
  }, [navIsDownloaded, navForceInstallAt]);

  if (!isElectron) {
    return null;
  }

  const handleManualCheck = async () => {
    if (!window.electronAPI) return;
    setCheckingManual(true);
    setManualMessage(null);
    setIsError(false);
    try {
      const res = await window.electronAPI.checkForUpdates();
      setLastCheckedTime(new Date().toLocaleTimeString());
      if (!res?.success && res?.error) {
        if (
          res.error.includes('406') ||
          res.error.includes('No published versions') ||
          res.error.includes('Cannot parse releases feed')
        ) {
          setIsError(false);
          setManualMessage('No new releases published on GitHub yet. You are up to date.');
        } else {
          setIsError(true);
          setManualMessage(res.error);
        }
      } else if (res?.success && res.downloaded && res.version) {
        setIsError(false);
        setManualMessage(`v${res.version} is already the latest release and ready to install.`);
      } else if (res?.success && !res.updateAvailable) {
        setIsError(false);
        setManualMessage('You are running the latest version.');
      }
    } catch (err: unknown) {
      setIsError(true);
      setManualMessage(err instanceof Error ? err.message : 'Failed to check for updates.');
    } finally {
      if (manualTimerRef.current) clearTimeout(manualTimerRef.current);
      manualTimerRef.current = setTimeout(() => {
        setCheckingManual(false);
        manualTimerRef.current = null;
      }, 1000);
    }
  };

  const handleInstallNow = () => {
    window.electronAPI?.installUpdate();
  };

  const isDownloaded = updateInfo?.status === 'downloaded' || updateInfo?.status === 'installing';
  const isAvailable = updateInfo?.status === 'available' || updateInfo?.status === 'downloading';
  const showErrorState = isError || updateInfo?.status === 'error';

  const modalContent =
    modalOpen && typeof document !== 'undefined'
      ? createPortal(
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-slate-950/50 backdrop-blur-sm animate-[gp-fade-in_0.16s_ease_both] print:hidden">
            <div className="bg-white rounded-2xl shadow-[var(--shadow-modal)] max-w-md w-full border border-slate-200/80 overflow-hidden font-sans animate-[gp-scale-in_0.18s_cubic-bezier(0.16,1,0.3,1)_both]">
              <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between bg-gradient-to-r from-slate-50/90 to-indigo-50/40">
                <div className="flex items-center gap-2.5">
                  <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-sm">
                    <ArrowUpCircle className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="font-bold text-slate-900 text-base">Software Updates</h3>
                    <p className="text-xs text-slate-500">Gpower CRM Desktop</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                <div className="flex items-center justify-between p-3.5 bg-gray-50 rounded-xl border border-gray-200/80">
                  <div>
                    <div className="text-xs font-medium text-gray-500">Current Installed Version</div>
                    <div className="text-base font-bold text-gray-900 font-mono mt-0.5">
                      v{currentVersion || '0.1.0'}
                    </div>
                  </div>
                  <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-indigo-100 text-indigo-700">
                    Desktop Edition
                  </span>
                </div>

                {isDownloaded ? (
                  <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-950 space-y-3 shadow-sm">
                    <div className="flex items-center gap-2.5 text-emerald-800">
                      <CheckCircle2 className="h-5 w-5 text-emerald-600 flex-shrink-0" />
                      <div>
                        <h4 className="font-semibold text-sm">Mandatory Update Ready!</h4>
                        <p className="text-xs text-emerald-700 mt-0.5">
                          Version {updateInfo?.version || 'new update'} is ready. An on-screen progress
                          window will track background installation until the app reopens.
                        </p>
                      </div>
                    </div>

                    {typeof remainingSeconds === 'number' && (
                      <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-amber-100/80 border border-amber-300 text-amber-900">
                        <span className="text-xs font-medium flex items-center gap-1.5">
                          <Clock className="h-3.5 w-3.5" />
                          Auto-restarting in
                        </span>
                        <span className="font-mono text-sm font-bold">
                          {formatCountdown(remainingSeconds)}
                        </span>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={handleInstallNow}
                      className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] text-white font-semibold text-sm shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <RefreshCw className="h-4 w-4" />
                      <span>Restart &amp; Apply Now</span>
                    </button>
                  </div>
                ) : isAvailable ? (
                  <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 space-y-3">
                    <div className="flex items-center gap-2.5 text-amber-800">
                      <Download className="h-5 w-5 text-amber-600 flex-shrink-0 animate-bounce" />
                      <div>
                        <h4 className="font-semibold text-sm">New Update Detected</h4>
                        <p className="text-xs text-amber-700 mt-0.5">
                          {updateInfo?.version ? `Version ${updateInfo.version}` : 'Latest release'} is
                          downloading automatically in the background.
                        </p>
                      </div>
                    </div>

                    {typeof updateInfo?.percent === 'number' && (
                      <div className="space-y-1.5">
                        <div className="w-full bg-amber-200/80 rounded-full h-2 overflow-hidden">
                          <div
                            className="bg-amber-600 h-2 rounded-full transition-all duration-300"
                            style={{ width: `${updateInfo.percent}%` }}
                          />
                        </div>
                        <div className="flex justify-between text-[11px] font-medium text-amber-800">
                          <span>Downloading update...</span>
                          <span>{updateInfo.percent}%</span>
                        </div>
                      </div>
                    )}
                  </div>
                ) : showErrorState ? (
                  <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-900 space-y-2">
                    <div className="flex items-center gap-2 text-red-700">
                      <AlertCircle className="h-4 w-4 text-red-600 flex-shrink-0" />
                      <span className="text-xs font-semibold">
                        {manualMessage || 'Unable to check for updates.'}
                      </span>
                    </div>
                    {lastCheckedTime && (
                      <div className="text-[11px] text-red-600/80">
                        Last checked: {lastCheckedTime}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-slate-800 space-y-2">
                    <div className="flex items-center gap-2 text-slate-700">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 flex-shrink-0" />
                      <span className="text-xs font-semibold">
                        {manualMessage || 'Your system is checking for remote updates automatically.'}
                      </span>
                    </div>
                    {lastCheckedTime && (
                      <div className="text-[11px] text-gray-500">
                        Last checked: {lastCheckedTime}
                      </div>
                    )}
                  </div>
                )}

                <div className="pt-2 flex items-center justify-between gap-3 border-t border-gray-100">
                  <button
                    type="button"
                    onClick={() => void handleManualCheck()}
                    disabled={
                      checkingManual ||
                      updateInfo?.status === 'installing' ||
                      updateInfo?.status === 'downloading'
                    }
                    className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-gray-100 hover:bg-gray-200 text-gray-700 transition disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${checkingManual ? 'animate-spin' : ''}`} />
                    <span>{checkingManual ? 'Checking GitHub...' : 'Check for Updates'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="px-4 py-2 rounded-xl text-xs font-semibold text-gray-500 hover:bg-gray-100 transition cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <button
        type="button"
        onClick={() => setModalOpen(true)}
        className={`relative flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl font-semibold text-[13px] transition-all cursor-pointer ${
          isDownloaded
            ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 ring-1 ring-inset ring-emerald-200/80 shadow-xs'
            : isAvailable
            ? 'bg-amber-50 text-amber-700 hover:bg-amber-100 ring-1 ring-inset ring-amber-200/80'
            : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'
        }`}
        title="Check for updates"
      >
        {isDownloaded ? (
          <CheckCircle2 className="h-4 w-4 text-emerald-600 animate-bounce" />
        ) : isAvailable ? (
          <ArrowUpCircle className="h-4 w-4 text-amber-600 animate-pulse" />
        ) : (
          <Sparkles className="h-4 w-4 text-indigo-600" />
        )}

        <span className="hidden xl:inline">Updates</span>

        {isDownloaded && (
          <span className="ml-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-600 text-white shadow animate-pulse font-mono">
            <span className="h-1.5 w-1.5 rounded-full bg-white"></span>
            {typeof remainingSeconds === 'number' ? formatCountdown(remainingSeconds) : 'Restart'}
          </span>
        )}

        {isAvailable && !isDownloaded && (
          <span className="ml-1 inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500 text-white shadow">
            {updateInfo?.status === 'downloading' && typeof updateInfo?.percent === 'number'
              ? `${updateInfo.percent}%`
              : 'New'}
          </span>
        )}
      </button>

      {modalContent}
    </>
  );
}
