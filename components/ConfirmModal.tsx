'use client';

import { AlertTriangle, X } from 'lucide-react';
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
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const colors = {
    danger: {
      bg: 'bg-red-100',
      text: 'text-red-600',
      button: 'bg-red-600 hover:bg-red-700',
      icon: 'text-red-600',
    },
    warning: {
      bg: 'bg-yellow-100',
      text: 'text-yellow-600',
      button: 'bg-yellow-600 hover:bg-yellow-700',
      icon: 'text-yellow-600',
    },
    info: {
      bg: 'bg-blue-100',
      text: 'text-blue-600',
      button: 'bg-blue-600 hover:bg-blue-700',
      icon: 'text-blue-600',
    },
  };

  const colorScheme = colors[type];

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 print:hidden">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />

      <div className="relative bg-white rounded-2xl shadow-2xl max-w-md w-full animate-in fade-in zoom-in-95 duration-200">
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 text-gray-400 hover:text-gray-600 transition-colors"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="p-6">
          <div className={`${colorScheme.bg} w-12 h-12 rounded-full flex items-center justify-center mb-4`}>
            <AlertTriangle className={`h-6 w-6 ${colorScheme.icon}`} />
          </div>

          <h3 className="text-xl font-bold text-gray-900 mb-2">{title}</h3>
          <p className="text-gray-600 mb-6">{message}</p>

          <div className="flex gap-3">
            <button
              type="button"
              onClick={onConfirm}
              className={`flex-1 px-4 py-3 ${colorScheme.button} text-white rounded-lg font-semibold transition-all`}
            >
              {confirmText}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex-1 px-4 py-3 bg-gray-200 text-gray-700 rounded-lg font-semibold hover:bg-gray-300 transition-all"
            >
              {cancelText}
            </button>
          </div>
        </div>
      </div>
    </div>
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
