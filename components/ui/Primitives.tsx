'use client';

import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { Loader2, X } from 'lucide-react';

function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

/* -------------------------------------------------------------------------- */
/* Page Shell & Header                                                        */
/* -------------------------------------------------------------------------- */

interface PageShellProps {
  children: React.ReactNode;
  maxWidth?: '5xl' | '6xl' | '7xl' | 'full';
  className?: string;
}

const MAX_WIDTH_MAP: Record<NonNullable<PageShellProps['maxWidth']>, string> = {
  '5xl': 'max-w-5xl',
  '6xl': 'max-w-6xl',
  '7xl': 'max-w-7xl',
  full: 'max-w-full',
};

export function PageShell({ children, maxWidth = '7xl', className }: PageShellProps) {
  return (
    <div className="gp-canvas pb-14">
      <div
        className={cx(
          MAX_WIDTH_MAP[maxWidth],
          'mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8',
          className
        )}
      >
        {children}
      </div>
    </div>
  );
}

interface PageHeaderProps {
  eyebrow?: string;
  title: string;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

export function PageHeader({ eyebrow, title, subtitle, actions, className }: PageHeaderProps) {
  return (
    <div
      className={cx(
        'flex flex-col md:flex-row md:items-end md:justify-between gap-4 mb-6 sm:mb-8',
        className
      )}
    >
      <div className="min-w-0">
        {eyebrow && (
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.12em] text-indigo-600 mb-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" />
            <span>{eyebrow}</span>
          </div>
        )}
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">{title}</h1>
        {subtitle && <div className="text-sm text-slate-500 mt-1.5">{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Cards & Stat Cards                                                         */
/* -------------------------------------------------------------------------- */

interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  interactive?: boolean;
  padded?: boolean;
}

export function Card({
  interactive = false,
  padded = false,
  className,
  children,
  ...props
}: CardProps) {
  return (
    <div
      className={cx(interactive ? 'gp-card-interactive' : 'gp-card', padded && 'p-5 sm:p-6', className)}
      {...props}
    >
      {children}
    </div>
  );
}

interface CardHeaderProps {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

export function CardHeader({ title, subtitle, icon, action, className }: CardHeaderProps) {
  return (
    <div
      className={cx(
        'px-5 sm:px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-3',
        className
      )}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        {icon && (
          <div className="h-8 w-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
            {icon}
          </div>
        )}
        <div className="min-w-0">
          <h2 className="text-base font-bold text-slate-900 truncate">{title}</h2>
          {subtitle && <p className="text-xs text-slate-500 truncate mt-0.5">{subtitle}</p>}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function CardBody({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cx('p-5 sm:p-6', className)} {...props}>
      {children}
    </div>
  );
}

type Tone = 'brand' | 'emerald' | 'amber' | 'rose' | 'violet' | 'slate';

const STAT_TONES: Record<Tone, { iconBg: string; label: string; value: string; bar: string }> = {
  brand: {
    iconBg: 'bg-indigo-50 text-indigo-600 ring-1 ring-indigo-100',
    label: 'text-slate-500',
    value: 'text-slate-900',
    bar: 'from-blue-500 to-indigo-500',
  },
  emerald: {
    iconBg: 'bg-emerald-50 text-emerald-600 ring-1 ring-emerald-100',
    label: 'text-slate-500',
    value: 'text-slate-900',
    bar: 'from-emerald-500 to-teal-500',
  },
  amber: {
    iconBg: 'bg-amber-50 text-amber-600 ring-1 ring-amber-100',
    label: 'text-slate-500',
    value: 'text-amber-700',
    bar: 'from-amber-500 to-orange-500',
  },
  rose: {
    iconBg: 'bg-rose-50 text-rose-600 ring-1 ring-rose-100',
    label: 'text-slate-500',
    value: 'text-rose-600',
    bar: 'from-rose-500 to-red-500',
  },
  violet: {
    iconBg: 'bg-violet-50 text-violet-600 ring-1 ring-violet-100',
    label: 'text-slate-500',
    value: 'text-slate-900',
    bar: 'from-violet-500 to-indigo-500',
  },
  slate: {
    iconBg: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200/80',
    label: 'text-slate-500',
    value: 'text-slate-900',
    bar: 'from-slate-400 to-slate-600',
  },
};

interface StatCardProps {
  label: string;
  value: React.ReactNode;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  footerLeft?: React.ReactNode;
  footerRight?: React.ReactNode;
  tone?: Tone;
  href?: string;
}

export function StatCard({
  label,
  value,
  icon,
  badge,
  footerLeft,
  footerRight,
  tone = 'brand',
  href,
}: StatCardProps) {
  const palette = STAT_TONES[tone];

  const inner = (
    <div
      className={cx(
        'relative overflow-hidden h-full flex flex-col justify-between p-5 sm:p-6',
        href ? 'gp-card-interactive group cursor-pointer' : 'gp-card'
      )}
    >
      <div className={`absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r ${palette.bar} opacity-85`} />

      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {icon && (
            <div
              className={cx(
                'h-9 w-9 rounded-xl flex items-center justify-center shrink-0',
                palette.iconBg
              )}
            >
              {icon}
            </div>
          )}
          <span className={cx('text-xs font-semibold uppercase tracking-wider truncate', palette.label)}>
            {label}
          </span>
        </div>
        {badge && <div className="shrink-0">{badge}</div>}
      </div>

      <div className={cx('mt-4 text-3xl sm:text-[32px] font-bold tracking-tight tabular-nums leading-none', palette.value)}>
        {value}
      </div>

      {(footerLeft || footerRight) && (
        <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
          <span className="text-slate-500 truncate">{footerLeft}</span>
          {footerRight && <span className="font-semibold shrink-0">{footerRight}</span>}
        </div>
      )}
    </div>
  );

  if (href) {
    return (
      <Link href={href} className="block h-full">
        {inner}
      </Link>
    );
  }
  return inner;
}

/* -------------------------------------------------------------------------- */
/* Buttons & Badges                                                           */
/* -------------------------------------------------------------------------- */

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
}

const BUTTON_VARIANTS: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary: 'gp-btn-primary',
  secondary: 'gp-btn-secondary',
  ghost:
    'inline-flex items-center justify-center gap-2 rounded-xl font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100/90 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed',
  danger: 'gp-btn-danger',
  success:
    'inline-flex items-center justify-center gap-2 rounded-xl font-semibold text-white bg-gradient-to-br from-emerald-500 to-emerald-600 shadow-sm hover:brightness-105 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed',
};

const BUTTON_SIZES: Record<NonNullable<ButtonProps['size']>, string> = {
  sm: 'px-3 py-1.5 text-xs',
  md: 'px-4 py-2.5 text-sm',
  lg: 'px-5 py-3 text-sm',
};

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled,
  className,
  children,
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={cx(BUTTON_VARIANTS[variant], BUTTON_SIZES[size], className)}
      {...props}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin shrink-0" />}
      {children}
    </button>
  );
}

interface BadgeProps {
  tone?: 'brand' | 'neutral' | 'success' | 'warning' | 'danger' | 'info';
  dot?: boolean;
  children: React.ReactNode;
  className?: string;
}

const BADGE_STYLES: Record<NonNullable<BadgeProps['tone']>, { pill: string; dot: string }> = {
  brand: {
    pill: 'bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-200/80',
    dot: 'bg-indigo-500',
  },
  neutral: {
    pill: 'bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200/80',
    dot: 'bg-slate-400',
  },
  success: {
    pill: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200/80',
    dot: 'bg-emerald-500',
  },
  warning: {
    pill: 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200/80',
    dot: 'bg-amber-500',
  },
  danger: {
    pill: 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200/80',
    dot: 'bg-rose-500',
  },
  info: {
    pill: 'bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-200/80',
    dot: 'bg-sky-500',
  },
};

export function Badge({ tone = 'neutral', dot = false, children, className }: BadgeProps) {
  const style = BADGE_STYLES[tone];
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold tracking-wide',
        style.pill,
        className
      )}
    >
      {dot && <span className={cx('h-1.5 w-1.5 rounded-full', style.dot)} />}
      {children}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* Table Container, Empty State, Modal, Loading Screen                        */
/* -------------------------------------------------------------------------- */

export function TableContainer({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return <div className={cx('gp-table-wrap', className)}>{children}</div>;
}

interface EmptyStateProps {
  icon: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}

export function EmptyState({ icon, title, description, action }: EmptyStateProps) {
  return (
    <div className="py-12 px-6 text-center flex flex-col items-center justify-center">
      <div className="h-12 w-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mb-3.5 ring-1 ring-slate-200/80">
        {icon}
      </div>
      <h3 className="text-base font-semibold text-slate-900">{title}</h3>
      {description && <p className="text-sm text-slate-500 mt-1 max-w-sm">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl';
  footer?: React.ReactNode;
  children: React.ReactNode;
}

const MODAL_WIDTHS: Record<NonNullable<ModalProps['maxWidth']>, string> = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-2xl',
};

export function Modal({
  isOpen,
  onClose,
  title,
  subtitle,
  icon,
  maxWidth = 'md',
  footer,
  children,
}: ModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKey);
    };
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-[9998] flex items-center justify-center p-4 print:hidden">
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm animate-[gp-fade-in_0.16s_ease_both]"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        className={cx(
          'relative w-full bg-white rounded-2xl border border-slate-200/80 shadow-[var(--shadow-modal)] overflow-hidden animate-[gp-scale-in_0.18s_cubic-bezier(0.16,1,0.3,1)_both]',
          MODAL_WIDTHS[maxWidth]
        )}
      >
        <div className="px-6 py-4 border-b border-slate-100 bg-gradient-to-r from-slate-50/90 to-indigo-50/40 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {icon && (
              <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-sm shrink-0">
                {icon}
              </div>
            )}
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 truncate">{title}</h3>
              {subtitle && <p className="text-xs text-slate-500 truncate mt-0.5">{subtitle}</p>}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-6 max-h-[75vh] overflow-y-auto">{children}</div>

        {footer && (
          <div className="px-6 py-3.5 bg-slate-50/80 border-t border-slate-100 flex items-center justify-end gap-2.5">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

export function LoadingScreen({ label = 'Loading...' }: { label?: string }) {
  return (
    <div className="min-h-screen gp-canvas flex flex-col items-center justify-center gap-3">
      <div className="h-11 w-11 rounded-2xl bg-white shadow-md border border-slate-200/80 flex items-center justify-center">
        <Loader2 className="h-5 w-5 text-indigo-600 animate-spin" />
      </div>
      <p className="text-xs font-semibold text-slate-500 tracking-wide">{label}</p>
    </div>
  );
}
