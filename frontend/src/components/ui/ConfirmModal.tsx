'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, ShieldCheck, X } from 'lucide-react';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmText?: string;
  cancelText?: string;
  variant?: 'primary' | 'danger';
  loading?: boolean;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  reasonRequired?: boolean;
  onConfirm: (reason?: string) => void;
  onCancel: () => void;
}

export default function ConfirmModal({
  open,
  title,
  description,
  confirmText = 'Xác nhận',
  cancelText = 'Hủy bỏ',
  variant = 'primary',
  loading = false,
  reasonLabel,
  reasonPlaceholder = 'Nhập ghi chú hoặc lý do...',
  reasonRequired = false,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (!open) setReason('');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !loading) onCancel();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, loading, onCancel]);

  if (!open) return null;

  const confirmDisabled =
    loading || (Boolean(reasonLabel && reasonRequired) && reason.trim().length < 3);

  return (
    <div
      className="no-print fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md animate-fade-in-up rounded-3xl border border-white/70 bg-white/95 p-6 shadow-2xl ring-1 ring-slate-200/80 backdrop-blur-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl shadow-sm ring-1 ring-inset ${
                variant === 'danger'
                  ? 'bg-gradient-to-br from-rose-50 to-rose-100 text-rose-600 ring-rose-200'
                  : 'bg-gradient-to-br from-indigo-50 to-sky-100 text-indigo-600 ring-indigo-200'
              }`}
            >
              {variant === 'danger' ? (
                <AlertTriangle className="h-5 w-5" />
              ) : (
                <ShieldCheck className="h-5 w-5" />
              )}
            </div>
            <h3 className="text-base font-extrabold leading-snug text-slate-900">{title}</h3>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            className="rounded-xl p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            aria-label="Đóng"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-3.5 text-sm leading-relaxed text-slate-600">{description}</p>

        {reasonLabel && (
          <div className="mt-4">
            <label className="mb-1.5 block text-xs font-bold text-slate-700">
              {reasonLabel} {reasonRequired && <span className="text-rose-500">*</span>}
            </label>
            <textarea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={reasonPlaceholder}
              className="kio-input text-sm"
            />
          </div>
        )}

        <div className="mt-6 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            className="kio-btn-secondary py-2"
          >
            {cancelText}
          </button>
          <button
            type="button"
            disabled={confirmDisabled}
            onClick={() => onConfirm(reason.trim() || undefined)}
            className={`inline-flex items-center justify-center rounded-2xl px-5 py-2 text-xs font-extrabold text-white ring-1 ring-inset ring-white/20 transition active:scale-[0.98] disabled:opacity-55 ${
              variant === 'danger'
                ? 'bg-gradient-to-r from-rose-600 to-rose-500 shadow-lg shadow-rose-600/25 hover:brightness-105'
                : 'bg-gradient-to-r from-[#4338CA] via-[#4F46E5] to-[#6366F1] shadow-kio-indigo hover:brightness-105'
            }`}
          >
            {loading ? 'Đang xử lý...' : confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}
