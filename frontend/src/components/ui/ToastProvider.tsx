'use client';

import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';

export type ToastVariant = 'success' | 'error' | 'warning' | 'info';

interface ToastItem {
  id: string;
  message: string;
  variant: ToastVariant;
}

interface ToastContextValue {
  showToast: (message: string, variant?: ToastVariant) => void;
  success: (message: string) => void;
  error: (message: string) => void;
  warning: (message: string) => void;
  info: (message: string) => void;
}

const ToastContext = createContext<ToastContextValue | undefined>(undefined);

const VARIANT_STYLES: Record<
  ToastVariant,
  {
    container: string;
    icon: React.ComponentType<{ className?: string }>;
    iconWrap: string;
    accent: string;
  }
> = {
  success: {
    container: 'border-emerald-200/80 bg-white/95 shadow-kio-hover',
    icon: CheckCircle2,
    iconWrap: 'bg-emerald-100 text-emerald-700',
    accent: 'bg-emerald-500',
  },
  error: {
    container: 'border-rose-200/80 bg-white/95 shadow-kio-hover',
    icon: XCircle,
    iconWrap: 'bg-rose-100 text-rose-700',
    accent: 'bg-rose-500',
  },
  warning: {
    container: 'border-amber-200/80 bg-white/95 shadow-kio-hover',
    icon: AlertTriangle,
    iconWrap: 'bg-amber-100 text-amber-700',
    accent: 'bg-amber-500',
  },
  info: {
    container: 'border-sky-200/80 bg-white/95 shadow-kio-hover',
    icon: Info,
    iconWrap: 'bg-sky-100 text-sky-700',
    accent: 'bg-sky-500',
  },
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (message: string, variant: ToastVariant = 'info') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, message, variant }]);
      setTimeout(() => {
        dismiss(id);
      }, 4200);
    },
    [dismiss]
  );

  const value = useMemo<ToastContextValue>(
    () => ({
      showToast,
      success: (msg: string) => showToast(msg, 'success'),
      error: (msg: string) => showToast(msg, 'error'),
      warning: (msg: string) => showToast(msg, 'warning'),
      info: (msg: string) => showToast(msg, 'info'),
    }),
    [showToast]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        className="no-print pointer-events-none fixed right-3 top-20 z-[100] flex w-[calc(100%-1.5rem)] max-w-sm flex-col gap-2.5 sm:right-4"
      >
        {toasts.map((t) => {
          const style = VARIANT_STYLES[t.variant];
          const Icon = style.icon;
          return (
            <div
              key={t.id}
              className={`pointer-events-auto relative flex items-start gap-3 overflow-hidden rounded-2xl border p-3.5 backdrop-blur-xl animate-fade-in-up ${style.container}`}
            >
              <span className={`absolute inset-y-0 left-0 w-1 ${style.accent}`} />
              <div
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${style.iconWrap}`}
              >
                <Icon className="h-4 w-4" />
              </div>
              <p className="flex-1 pt-0.5 text-xs font-semibold leading-relaxed text-slate-800">
                {t.message}
              </p>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                aria-label="Đóng thông báo"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast phải được sử dụng bên trong ToastProvider');
  }
  return ctx;
}
