'use client';

import { useEffect, useRef, useState, useCallback, useMemo, useSyncExternalStore } from 'react';
import { CheckCircle2, XCircle, AlertTriangle, X } from 'lucide-react';

type ToastType = 'success' | 'error' | 'warning';

interface ToastItem {
  id: number;
  message: string;
  type: ToastType;
}

interface ToastProps {
  message: string;
  type: ToastType;
  onClose: () => void;
}

const TOAST_STYLES: Record<
  ToastType,
  { iconBg: string; iconColor: string; bar: string; border: string }
> = {
  success: {
    iconBg: 'bg-emerald-50 ring-1 ring-emerald-200/80',
    iconColor: 'text-emerald-600',
    bar: 'bg-emerald-500',
    border: 'border-emerald-200/70',
  },
  error: {
    iconBg: 'bg-rose-50 ring-1 ring-rose-200/80',
    iconColor: 'text-rose-600',
    bar: 'bg-rose-500',
    border: 'border-rose-200/70',
  },
  warning: {
    iconBg: 'bg-amber-50 ring-1 ring-amber-200/80',
    iconColor: 'text-amber-600',
    bar: 'bg-amber-500',
    border: 'border-amber-200/70',
  },
};

export function Toast({ message, type, onClose }: ToastProps) {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const timer = setTimeout(() => {
      onCloseRef.current();
    }, 3200);
    return () => clearTimeout(timer);
  }, []);

  const style = TOAST_STYLES[type];
  const icons = {
    success: <CheckCircle2 className={`h-4 w-4 ${style.iconColor}`} />,
    error: <XCircle className={`h-4 w-4 ${style.iconColor}`} />,
    warning: <AlertTriangle className={`h-4 w-4 ${style.iconColor}`} />,
  };

  return (
    <div
      role="status"
      className={`relative overflow-hidden bg-white/95 backdrop-blur-xl text-slate-800 px-4 py-3.5 rounded-2xl border ${style.border} shadow-[var(--shadow-dropdown)] flex items-center gap-3 min-w-[300px] max-w-md animate-[gp-slide-right_0.22s_cubic-bezier(0.16,1,0.3,1)_both]`}
    >
      <div className={`h-8 w-8 rounded-xl flex items-center justify-center shrink-0 ${style.iconBg}`}>
        {icons[type]}
      </div>
      <span className="flex-1 text-sm font-medium text-slate-800 leading-snug">{message}</span>
      <button
        type="button"
        onClick={onClose}
        aria-label="Dismiss notification"
        className="text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg p-1 transition cursor-pointer shrink-0"
      >
        <X className="h-4 w-4" />
      </button>
      <div
        className={`absolute bottom-0 left-0 right-0 h-[2.5px] origin-left ${style.bar} opacity-75 animate-[gp-toast-progress_3.2s_linear_forwards]`}
      />
    </div>
  );
}

interface ToastStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => ToastItem[];
  add: (message: string, type: ToastType) => void;
  remove: (id: number) => void;
}

function createToastStore(): ToastStore {
  let items: ToastItem[] = [];
  let nextId = 1;
  const listeners = new Set<() => void>();

  const emit = () => {
    listeners.forEach((l) => l());
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot() {
      return items;
    },
    add(message, type) {
      const id = nextId++;
      items = [...items, { id, message, type }];
      emit();
    },
    remove(id) {
      const next = items.filter((t) => t.id !== id);
      if (next.length !== items.length) {
        items = next;
        emit();
      }
    },
  };
}

export function useToast() {
  const [store] = useState<ToastStore>(() => createToastStore());

  const showToast = useCallback(
    (message: string, type: ToastType = 'success') => {
      store.add(message, type);
    },
    [store]
  );

  const ToastContainer = useMemo(() => {
    return function BoundToastContainer() {
      const toasts = useSyncExternalStore(
        store.subscribe,
        store.getSnapshot,
        store.getSnapshot
      );

      if (toasts.length === 0) return null;

      return (
        <div className="fixed top-20 right-4 z-[9999] flex flex-col gap-2.5 print:hidden">
          {toasts.map((toast) => (
            <Toast
              key={toast.id}
              message={toast.message}
              type={toast.type}
              onClose={() => store.remove(toast.id)}
            />
          ))}
        </div>
      );
    };
  }, [store]);

  return { showToast, ToastContainer };
}
