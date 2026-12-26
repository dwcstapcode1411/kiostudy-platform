'use client';

import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Maximize2,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { ProctorEventItem, ProctorMode } from '@/hooks/useExamProctor';

interface ExamProctorStartScreenProps {
  examTitle: string;
  subjectName: string;
  gradeLevel: number;
  durationMinutes: number;
  questionCount: number;
  examCategory: string;
  mode: ProctorMode;
  lockedStrict: boolean;
  lockedReason?: string | null;
  terminateOnFirstViolation: boolean;
  fullscreenSupported: boolean;
  onChangeMode: (mode: ProctorMode) => void;
  onChangeTerminateOnFirst: (val: boolean) => void;
  onStartExam: () => void;
}

export function ExamProctorStartScreen({
  examTitle,
  subjectName,
  gradeLevel,
  durationMinutes,
  questionCount,
  examCategory,
  mode,
  lockedStrict,
  lockedReason,
  terminateOnFirstViolation,
  fullscreenSupported,
  onChangeMode,
  onChangeTerminateOnFirst,
  onStartExam,
}: ExamProctorStartScreenProps) {
  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xl">
        <div className="bg-[#1B3142] px-6 py-6 text-white">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-extrabold text-amber-200">
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>PHÒNG THI GIÁM SÁT TOÀN MÀN HÌNH</span>
          </div>
          <h1 className="mt-2.5 text-xl font-extrabold sm:text-2xl">{examTitle}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs font-semibold text-sky-100">
            <span>
              {subjectName} · Lớp {gradeLevel}
            </span>
            <span>•</span>
            <span>{questionCount} câu hỏi</span>
            <span>•</span>
            <span>{durationMinutes} phút</span>
            <span>•</span>
            <span className="rounded-md bg-white/15 px-2 py-0.5 text-[11px] font-bold">
              {examCategory}
            </span>
          </div>
        </div>

        <div className="space-y-5 p-6">
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-950">
            <div className="flex items-center gap-2 font-extrabold text-amber-900">
              <ShieldAlert className="h-4 w-4 shrink-0 text-amber-700" />
              <span>Nội quy bảo vệ sự tập trung khi làm bài</span>
            </div>
            <p className="mt-1.5">
              Hệ thống sẽ chuyển sang chế độ <strong>Toàn màn hình</strong> để bảo vệ sự tập trung.
              Thoát sang tab khác hoặc rời khỏi toàn màn hình sẽ bị cảnh cáo và{' '}
              <strong>tự động kết thúc nộp bài</strong>.
            </p>
            {!fullscreenSupported && (
              <p className="mt-2 rounded-xl bg-white/80 px-3 py-2 text-[11px] font-semibold text-slate-700">
                Trình duyệt di động của bạn không hỗ trợ API Toàn màn hình gốc — KIOSTUDY sẽ tự bật
                chế độ khóa toàn khung nhìn và vẫn giám sát chặt chuyển tab / ẩn ứng dụng.
              </p>
            )}
          </div>

          <div className="space-y-2.5">
            <div className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
              Chế độ giám sát
            </div>

            {lockedStrict && lockedReason && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-bold text-indigo-900">
                🎯 {lockedReason}
              </div>
            )}

            <div className="grid gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => onChangeMode('STRICT_PROCTOR')}
                className={`rounded-2xl border-2 p-3.5 text-left transition ${
                  mode === 'STRICT_PROCTOR'
                    ? 'border-[#3B7A14] bg-emerald-50/70'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="text-xs font-extrabold text-slate-900">
                  Nghiêm ngặt (Mặc định)
                </div>
                <p className="mt-1 text-[11px] leading-snug text-slate-600">
                  Cảnh cáo khẩn cấp lần 1 (đếm ngược 8 giây). Thoát tab hoặc rời Toàn màn hình lần 2
                  sẽ tự động nộp bài ngay.
                </p>
              </button>

              <button
                type="button"
                disabled={lockedStrict}
                onClick={() => onChangeMode('PRACTICE_PROCTOR')}
                className={`rounded-2xl border-2 p-3.5 text-left transition ${
                  lockedStrict
                    ? 'cursor-not-allowed border-slate-200 bg-slate-100 opacity-60'
                    : mode === 'PRACTICE_PROCTOR'
                      ? 'border-sky-600 bg-sky-50/70'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="text-xs font-extrabold text-slate-900">
                  Luyện tập nhắc nhẹ
                </div>
                <p className="mt-1 text-[11px] leading-snug text-slate-600">
                  Ghi nhận số lần rời tab vào biên bản để bạn tự rèn kỷ luật, không tự động kết thúc
                  bài giữa chừng.
                </p>
              </button>
            </div>

            {mode === 'STRICT_PROCTOR' && (
              <label className="flex cursor-pointer select-none items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 hover:bg-slate-100">
                <div>
                  <div className="text-xs font-extrabold text-slate-900">
                    Kết thúc ngay ở lần thoát tab đầu tiên
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Chế độ tự luyện thi siêu nghiêm khắc: chỉ cần rời tab 1 lần sẽ lập tức nộp bài
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={terminateOnFirstViolation}
                  onChange={(e) => onChangeTerminateOnFirst(e.target.checked)}
                  className="h-4 w-4 shrink-0 cursor-pointer accent-rose-600"
                />
              </label>
            )}
          </div>

          <button
            type="button"
            onClick={onStartExam}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#3B7A14] px-6 py-3.5 text-sm font-extrabold text-white shadow-md transition hover:bg-emerald-800"
          >
            <Maximize2 className="h-4 w-4" />
            <span>Vào Toàn màn hình &amp; Bắt đầu làm bài</span>
          </button>
        </div>
      </div>
    </main>
  );
}

interface ExamProctorWarningOverlayProps {
  open: boolean;
  violationCount: number;
  maxViolations: number;
  message: string;
  countdownSec: number;
  onReturnFullscreen: () => void;
}

export function ExamProctorWarningOverlay({
  open,
  violationCount,
  maxViolations,
  message,
  countdownSec,
  onReturnFullscreen,
}: ExamProctorWarningOverlayProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center bg-rose-950/90 p-4 backdrop-blur-md"
      role="alertdialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md rounded-3xl border-2 border-amber-400 bg-white p-6 text-center shadow-2xl">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-100 text-rose-600">
          <AlertTriangle className="h-8 w-8" />
        </div>
        <h2 className="mt-3 text-lg font-extrabold text-rose-700">
          ⚠️ CẢNH CÁO (Lần {violationCount}/{maxViolations})
        </h2>
        <p className="mt-2 text-xs font-bold text-slate-700">{message}</p>
        <p className="mt-2 text-xs leading-relaxed text-slate-600">
          Nếu tiếp tục thoát sang tab khác hoặc không quay lại Toàn màn hình, bài thi sẽ{' '}
          <strong className="text-rose-700">TỰ ĐỘNG KẾT THÚC VÀ NỘP NGAY</strong>.
        </p>

        <div className="mt-4 inline-flex items-center gap-2 rounded-2xl bg-amber-100 px-4 py-2 text-sm font-black text-amber-950">
          <Clock className="h-4 w-4 text-amber-700" />
          <span>Tự động nộp bài sau: {countdownSec} giây</span>
        </div>

        <button
          type="button"
          onClick={onReturnFullscreen}
          className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-[#1B3142] px-5 py-3 text-sm font-extrabold text-white shadow-md hover:bg-slate-800"
        >
          <Maximize2 className="h-4 w-4" />
          <span>Quay lại Toàn màn hình ngay</span>
        </button>
      </div>
    </div>
  );
}

interface ExamProctorReportCardProps {
  proctorMode: string;
  warningsCount: number;
  tabSwitchCount: number;
  fullscreenExitCount: number;
  autoSubmittedByProctor: boolean;
  terminatedReason?: string | null;
  events?: ProctorEventItem[];
}

export function ExamProctorReportCard({
  proctorMode,
  warningsCount,
  tabSwitchCount,
  fullscreenExitCount,
  autoSubmittedByProctor,
  terminatedReason,
  events = [],
}: ExamProctorReportCardProps) {
  const isClean = !autoSubmittedByProctor && tabSwitchCount === 0 && fullscreenExitCount === 0;

  return (
    <section
      className={`rounded-3xl border-2 p-5 shadow-sm ${
        isClean
          ? 'border-emerald-200 bg-emerald-50/70'
          : autoSubmittedByProctor
            ? 'border-rose-300 bg-rose-50/80'
            : 'border-amber-200 bg-amber-50/80'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {isClean ? (
            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
          ) : (
            <ShieldAlert
              className={`h-5 w-5 ${autoSubmittedByProctor ? 'text-rose-600' : 'text-amber-600'}`}
            />
          )}
          <h2 className="text-sm font-extrabold text-slate-900">Biên bản Giám sát bài làm</h2>
        </div>
        <span
          className={`rounded-full px-3 py-1 text-[11px] font-extrabold ${
            isClean
              ? 'bg-emerald-600 text-white'
              : autoSubmittedByProctor
                ? 'bg-rose-600 text-white'
                : 'bg-amber-600 text-white'
          }`}
        >
          {isClean
            ? 'Tập trung hoàn hảo · 0 vi phạm'
            : autoSubmittedByProctor
              ? 'Kết thúc tự động do thoát màn hình giám sát'
              : `Có ${warningsCount} lần cảnh cáo giám sát`}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2.5 text-center">
        <div className="rounded-2xl bg-white/90 px-3 py-2.5">
          <div className="text-[11px] font-semibold text-slate-500">Chế độ</div>
          <div className="mt-0.5 text-xs font-extrabold text-slate-900">
            {proctorMode === 'STRICT_PROCTOR'
              ? 'Toàn màn hình'
              : proctorMode === 'PRACTICE_PROCTOR'
                ? 'Luyện tập'
                : 'Tiêu chuẩn'}
          </div>
        </div>
        <div className="rounded-2xl bg-white/90 px-3 py-2.5">
          <div className="text-[11px] font-semibold text-slate-500">Rời tab / cửa sổ</div>
          <div
            className={`mt-0.5 text-sm font-black ${
              tabSwitchCount > 0 ? 'text-rose-600' : 'text-emerald-700'
            }`}
          >
            {tabSwitchCount} lần
          </div>
        </div>
        <div className="rounded-2xl bg-white/90 px-3 py-2.5">
          <div className="text-[11px] font-semibold text-slate-500">Thoát toàn màn hình</div>
          <div
            className={`mt-0.5 text-sm font-black ${
              fullscreenExitCount > 0 ? 'text-rose-600' : 'text-emerald-700'
            }`}
          >
            {fullscreenExitCount} lần
          </div>
        </div>
      </div>

      {terminatedReason && (
        <div className="mt-3 rounded-xl border border-rose-200 bg-white px-3.5 py-2 text-xs font-bold text-rose-700">
          Lý do kết thúc tự động: {terminatedReason}
        </div>
      )}

      {events.length > 0 && (
        <div className="mt-3 space-y-1.5 rounded-2xl bg-white/90 p-3">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
            Nhật ký sự kiện giám sát ({events.length})
          </div>
          {events.slice(0, 8).map((ev, idx) => (
            <div
              key={`${ev.timestamp}-${idx}`}
              className="flex items-center justify-between gap-2 border-b border-slate-100 pb-1 text-[11px] last:border-b-0 last:pb-0"
            >
              <span className="font-semibold text-slate-700">{ev.detail || ev.type}</span>
              <span className="shrink-0 font-mono text-[10px] text-slate-500">
                {new Date(ev.timestamp).toLocaleTimeString('vi-VN')}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
