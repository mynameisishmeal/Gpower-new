'use client';

import { useEffect, useRef, useState, useCallback, useMemo, useSyncExternalStore } from 'react';
import { CheckCircle, XCircle, AlertCircle, X } from 'lucide-react';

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

export function Toast({ message, type, onClose }: ToastProps) {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const timer = setTimeout(() => {
      onCloseRef.current();
    }, 3000);
    return () => clearTimeout(timer);
  }, []);

  const icons = {
    success: <CheckCircle className="h-5 w-5" />,
    error: <XCircle className="h-5 w-5" />,
    warning: <AlertCircle className="h-5 w-5" />,
  };

  const colors = {
    success: 'bg-green-500',
    error: 'bg-red-500',
    warning: 'bg-yellow-500',
  };

  return (
    <div
      className={`${colors[type]} text-white px-6 py-4 rounded-lg shadow-lg flex items-center gap-3 min-w-[300px] animate-in fade-in slide-in-from-right duration-300`}
    >
      {icons[type]}
      <span className="flex-1 font-medium">{message}</span>
      <button type="button" onClick={onClose} className="hover:bg-white/20 rounded p-1">
        <X className="h-4 w-4" />
      </button>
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
        <div className="fixed top-4 right-4 z-[9999] flex flex-col gap-2 print:hidden">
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
