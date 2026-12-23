'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Clock, Globe, ArrowUpRight } from 'lucide-react';
import {
  DEFAULT_STORE_TIMEZONE,
  STORE_TIMEZONE_PRESETS,
  resolveTimeZone,
} from '@/lib/dateUtils';

export const STORE_TIMEZONE_EVENT = 'gpower:store-timezone-changed';
const STORAGE_KEY = 'storeTimezone';

const SHORT_TZ_LABELS: Record<string, string> = {
  'Africa/Lagos': 'WAT',
  'Africa/Accra': 'GMT',
  'Africa/Johannesburg': 'SAST',
  'Africa/Nairobi': 'EAT',
  'Asia/Dubai': 'GST',
  UTC: 'UTC',
};

export function notifyStoreTimezoneChanged(timezone: string): void {
  const safeTz = resolveTimeZone(timezone);
  try {
    localStorage.setItem(STORAGE_KEY, safeTz);
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<{ timezone: string }>(STORE_TIMEZONE_EVENT, {
        detail: { timezone: safeTz },
      })
    );
  }
}

interface ClockSnapshot {
  timeShort: string;
  timeWithSeconds: string;
  fullDate: string;
  tzBadge: string;
}

function getShortTzBadge(date: Date, timeZone: string): string {
  if (SHORT_TZ_LABELS[timeZone]) return SHORT_TZ_LABELS[timeZone];
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'short',
    }).formatToParts(date);
    const tzPart = parts.find((p) => p.type === 'timeZoneName')?.value;
    if (tzPart) return tzPart;
  } catch {
    // fallback below
  }
  return timeZone;
}

function formatClockSnapshot(date: Date, timeZone: string): ClockSnapshot {
  const safeTz = resolveTimeZone(timeZone);
  const timeShort = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTz,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date);

  const timeWithSeconds = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTz,
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(date);

  const fullDate = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTz,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);

  return {
    timeShort,
    timeWithSeconds,
    fullDate,
    tzBadge: getShortTzBadge(date, safeTz),
  };
}

export default function StoreClock({
  canChangeTimezone = false,
}: {
  canChangeTimezone?: boolean;
}) {
  const [timezone, setTimezone] = useState<string>(DEFAULT_STORE_TIMEZONE);
  const [snapshot, setSnapshot] = useState<ClockSnapshot | null>(null);
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  // Sync active store timezone from local cache + backend Settings singleton
  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    const syncTimezone = async () => {
      try {
        const cached = localStorage.getItem(STORAGE_KEY);
        if (active && cached) {
          setTimezone(resolveTimeZone(cached));
        }
      } catch {
        // ignore storage read error
      }

      try {
        const res = await fetch('/api/settings/get', {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!res.ok || !active) return;
        const data = await res.json().catch(() => ({}));
        const remoteTz = resolveTimeZone(
          typeof data?.settings?.timezone === 'string'
            ? data.settings.timezone
            : DEFAULT_STORE_TIMEZONE
        );
        if (!active) return;
        setTimezone(remoteTz);
        try {
          localStorage.setItem(STORAGE_KEY, remoteTz);
        } catch {
          // ignore storage write error
        }
      } catch {
        // keep cached or default Africa/Lagos timezone
      }
    };

    void syncTimezone();

    const handleCustomChange = (e: Event) => {
      const detail = (e as CustomEvent<{ timezone?: string }>).detail;
      if (detail?.timezone) {
        setTimezone(resolveTimeZone(detail.timezone));
      }
    };

    const handleStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && e.newValue) {
        setTimezone(resolveTimeZone(e.newValue));
      }
    };

    const handleFocus = () => {
      void syncTimezone();
    };

    window.addEventListener(STORE_TIMEZONE_EVENT, handleCustomChange);
    window.addEventListener('storage', handleStorage);
    window.addEventListener('focus', handleFocus);

    return () => {
      active = false;
      controller.abort();
      window.removeEventListener(STORE_TIMEZONE_EVENT, handleCustomChange);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('focus', handleFocus);
    };
  }, []);

  // Tick every second using RAF + interval (hydration-safe, React 19 ESLint clean)
  useEffect(() => {
    const tick = () => {
      setSnapshot(formatClockSnapshot(new Date(), timezone));
    };
    const rafId = requestAnimationFrame(tick);
    const intervalId = setInterval(tick, 1000);
    return () => {
      cancelAnimationFrame(rafId);
      clearInterval(intervalId);
    };
  }, [timezone]);

  // Close popover on outside click or Escape
  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const presetLabel =
    STORE_TIMEZONE_PRESETS.find((p) => p.id === timezone)?.label || timezone;

  return (
    <div ref={wrapperRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-label="Store clock and timezone"
        title={
          snapshot
            ? `${snapshot.fullDate} • ${snapshot.timeWithSeconds} (${timezone})`
            : `Store clock (${timezone})`
        }
        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer whitespace-nowrap ${
          open
            ? 'bg-indigo-50 text-indigo-700 border-indigo-200 shadow-xs'
            : 'bg-slate-100/80 hover:bg-slate-200/70 text-slate-700 border-slate-200/80'
        }`}
      >
        <span className="relative flex h-2 w-2 shrink-0">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60" />
          <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
        </span>
        <Clock className="h-3.5 w-3.5 text-indigo-500 hidden sm:block shrink-0" />
        <span className="font-mono tabular-nums tracking-tight">
          {snapshot ? snapshot.timeShort : '--:--'}
        </span>
        <span className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-md bg-white/90 text-[10px] font-bold text-slate-500 border border-slate-200/80">
          {snapshot ? snapshot.tzBadge : 'WAT'}
        </span>
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-2 w-68 rounded-2xl bg-white/95 backdrop-blur-xl border border-slate-200/90 shadow-[var(--shadow-dropdown)] p-4 z-50 animate-[gp-scale-in_0.15s_cubic-bezier(0.16,1,0.3,1)_both]">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-indigo-600">
              <Globe className="h-3.5 w-3.5" />
              <span>Store Clock</span>
            </span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold ring-1 ring-inset ring-emerald-200/80">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              Live
            </span>
          </div>

          <div className="rounded-xl bg-slate-50/90 border border-slate-200/70 px-3.5 py-3 text-center">
            <p className="font-mono text-2xl font-bold text-slate-900 tabular-nums tracking-tight">
              {snapshot ? snapshot.timeWithSeconds : '--:--:--'}
            </p>
            <p className="text-xs font-medium text-slate-500 mt-1">
              {snapshot ? snapshot.fullDate : 'Loading store date...'}
            </p>
          </div>

          <div className="mt-3 text-[11px] text-slate-500 leading-relaxed">
            <p className="font-semibold text-slate-700">{presetLabel}</p>
            <p className="mt-0.5">
              All sales, receipts, and daily reports use this store timezone.
            </p>
          </div>

          {canChangeTimezone && (
            <div className="mt-3 pt-2.5 border-t border-slate-100">
              <Link
                href="/settings/alerts"
                onClick={() => setOpen(false)}
                className="inline-flex items-center justify-between w-full px-3 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100/80 text-indigo-700 text-xs font-semibold transition"
              >
                <span>Change Store Timezone</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
