'use client';

import React, { useEffect, useRef, useState } from 'react';
import { BellOff, Check, Clock, Loader2, Target, X } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/ToastProvider';
import { ApiError } from '@/lib/api';

interface FocusModeToggleProps {
  compact?: boolean;
  className?: string;
}

function formatCountdownMs(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function FocusModeToggle({ compact = false, className = '' }: FocusModeToggleProps) {
  const { user, updateFocusMode, silencedNotifCount, resetSilencedNotifCount } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const focusActive = Boolean(user?.focus_mode || user?.student_profile?.focus_mode);
  const focusUntil = user?.focus_mode_until || user?.student_profile?.focus_mode_until || null;

  useEffect(() => {
    if (!focusActive || !focusUntil) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [focusActive, focusUntil]);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  if (!user || user.role !== 'STUDENT') return null;

  const remainingMs = focusActive && focusUntil ? new Date(focusUntil).getTime() - nowMs : 0;
  const countdownText = focusActive && focusUntil && remainingMs > 0 ? formatCountdownMs(remainingMs) : null;

  async function applyMode(enabled: boolean, durationMinutes: number | null) {
    setBusy(true);
    try {
      const res = await updateFocusMode(enabled, durationMinutes);
      setOpen(false);
      if (!enabled && silencedNotifCount > 0) {
        toast.info(
          `Đã tắt Chế độ Tập trung · Có ${silencedNotifCount} thông báo xã hội đã được gom trong hộp thư để bạn xem lại.`
        );
        resetSilencedNotifCount();
      } else {
        toast.success(res.message);
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể cập nhật Chế độ Tập trung.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div ref={wrapRef} className={`relative inline-block ${className}`}>
      <button
        type="button"
        disabled={busy}
        onClick={() => setOpen((v) => !v)}
        title={
          focusActive
            ? 'Đang bật Chế độ Tập trung — Bấm để điều chỉnh hoặc tắt'
            : 'Bật Chế độ Tập trung (tạm im lặng thông báo xã hội & khóa giám sát phòng thi)'
        }
        className={`inline-flex items-center gap-1.5 rounded-full font-extrabold transition ${
          compact ? 'px-2.5 py-1.5 text-[11px]' : 'px-3.5 py-2 text-xs'
        } ${
          focusActive
            ? 'bg-[#1B3142] text-white shadow-sm ring-2 ring-emerald-300 hover:bg-slate-800'
            : 'border border-slate-200 bg-white text-slate-700 shadow-sm hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800'
        }`}
      >
        {busy ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : focusActive ? (
          <BellOff className="h-3.5 w-3.5 text-emerald-300" />
        ) : (
          <Target className="h-3.5 w-3.5 text-emerald-600" />
        )}
        <span>
          {focusActive
            ? countdownText
              ? `Tập trung · ${countdownText}`
              : 'Đang tập trung'
            : compact
              ? 'Tập trung'
              : 'Chế độ Tập trung'}
        </span>
      </button>

      {open && (
        <div className="animate-fade-in-up absolute right-0 z-50 mt-2 w-64 overflow-hidden rounded-2xl border border-slate-200 bg-white p-2 shadow-2xl">
          <div className="flex items-center justify-between border-b border-slate-100 px-2.5 py-2">
            <span className="text-xs font-extrabold text-slate-900">🎯 Chế độ Tập trung</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label="Đóng"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <p className="px-2.5 py-2 text-[11px] leading-snug text-slate-500">
            Tạm im lặng popup Kudos/mời chơi Quiz, làm tĩnh Dashboard và tự bật Giám sát Toàn màn
            hình khi mở đề luyện.
          </p>

          <div className="space-y-1">
            {[
              { label: 'Bật 25 phút (1 phiên Pomodoro)', duration: 25, enabled: true },
              { label: 'Bật 50 phút (Học chuyên sâu)', duration: 50, enabled: true },
              { label: 'Bật không giới hạn thời gian', duration: null, enabled: true },
            ].map((opt) => (
              <button
                key={opt.label}
                type="button"
                disabled={busy}
                onClick={() => void applyMode(true, opt.duration)}
                className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-bold text-slate-800 transition hover:bg-emerald-50 hover:text-emerald-900"
              >
                <span className="inline-flex items-center gap-2">
                  <Clock className="h-3.5 w-3.5 text-emerald-600" />
                  {opt.label}
                </span>
              </button>
            ))}

            {focusActive && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void applyMode(false, null)}
                className="mt-1 flex w-full items-center justify-between rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-left text-xs font-extrabold text-rose-700 transition hover:bg-rose-100"
              >
                <span>Tắt Chế độ Tập trung</span>
                <Check className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
