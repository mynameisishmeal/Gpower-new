'use client';

import { AlertTriangle, Info, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { useEffect, useState, useCallback, useMemo, useSyncExternalStore } from 'react';

interface ConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  type?: 'danger' | 'warning' | 'info';
}

export function ConfirmModal({
  isOpen,
  onClose,
  onConfirm,
  title,
  message,
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  type = 'danger',
}: ConfirmModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleEsc);
    };
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const colors = {
    danger: {
      bg: 'bg-rose-50 ring-1 ring-rose-200/80',
      button:
        'bg-gradient-to-br from-rose-600 to-red-600 hover:brightness-105 text-white shadow-sm shadow-rose-500/25',
      icon: 'text-rose-600',
    },
    warning: {
      bg: 'bg-amber-50 ring-1 ring-amber-200/80',
      button:
        'bg-gradient-to-br from-amber-500 to-orange-500 hover:brightness-105 text-white shadow-sm shadow-amber-500/25',
      icon: 'text-amber-600',
    },
    info: {
      bg: 'bg-indigo-50 ring-1 ring-indigo-200/80',
      button:
        'bg-gradient-to-br from-blue-600 to-indigo-600 hover:brightness-105 text-white shadow-sm shadow-indigo-500/25',
      icon: 'text-indigo-600',
    },
  };

  const colorScheme = colors[type];

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 print:hidden">
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm animate-[gp-fade-in_0.16s_ease_both]"
        onClick={onClose}
      />

      <div
        role="dialog"
        aria-modal="true"
        className="relative bg-white rounded-2xl border border-slate-200/80 shadow-[var(--shadow-modal)] max-w-md w-full overflow-hidden animate-[gp-scale-in_0.18s_cubic-bezier(0.16,1,0.3,1)_both]"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close confirmation dialog"
          className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="p-6">
          <div
            className={`${colorScheme.bg} w-11 h-11 rounded-2xl flex items-center justify-center mb-4`}
          >
            {type === 'info' ? (
              <Info className={`h-5 w-5 ${colorScheme.icon}`} />
            ) : (
              <AlertTriangle className={`h-5 w-5 ${colorScheme.icon}`} />
            )}
          </div>

          <h3 className="text-lg font-bold text-slate-900 mb-1.5 pr-6">{title}</h3>
          <p className="text-sm text-slate-600 leading-relaxed">{message}</p>
        </div>

        <div className="px-6 py-4 bg-slate-50/80 border-t border-slate-100 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 bg-white text-slate-700 border border-slate-200 rounded-xl text-sm font-semibold hover:bg-slate-50 hover:border-slate-300 transition cursor-pointer"
          >
            {cancelText}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`px-4 py-2.5 ${colorScheme.button} rounded-xl text-sm font-semibold transition cursor-pointer`}
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

type ConfirmOptions = Partial<
  Omit<ConfirmModalProps, 'isOpen' | 'onClose' | 'onConfirm' | 'title' | 'message'>
>;

interface ConfirmState {
  isOpen: boolean;
  config: Omit<ConfirmModalProps, 'isOpen' | 'onClose' | 'onConfirm'>;
  onConfirm: (() => void) | null;
}

interface ConfirmStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => ConfirmState;
  open: (title: string, message: string, onConfirm: () => void, options?: ConfirmOptions) => void;
  confirm: () => void;
  close: () => void;
}

function createConfirmStore(): ConfirmStore {
  let state: ConfirmState = {
    isOpen: false,
    config: { title: '', message: '' },
    onConfirm: null,
  };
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
      return state;
    },
    open(title, message, onConfirm, options) {
      state = {
        isOpen: true,
        config: { title, message, ...options },
        onConfirm,
      };
      emit();
    },
    confirm() {
      const cb = state.onConfirm;
      state = { ...state, isOpen: false, onConfirm: null };
      emit();
      if (cb) cb();
    },
    close() {
      if (!state.isOpen) return;
      state = { ...state, isOpen: false, onConfirm: null };
      emit();
    },
  };
}

export function useConfirmModal() {
  const [store] = useState<ConfirmStore>(() => createConfirmStore());

  const showConfirm = useCallback(
    (title: string, message: string, onConfirm: () => void, options?: ConfirmOptions) => {
      store.open(title, message, onConfirm, options);
    },
    [store]
  );

  const ConfirmModalComponent = useMemo(() => {
    return function BoundConfirmModal() {
      const state = useSyncExternalStore(
        store.subscribe,
        store.getSnapshot,
        store.getSnapshot
      );

      return (
        <ConfirmModal
          isOpen={state.isOpen}
          onClose={store.close}
          onConfirm={store.confirm}
          {...state.config}
        />
      );
    };
  }, [store]);

  return { showConfirm, ConfirmModalComponent };
}
