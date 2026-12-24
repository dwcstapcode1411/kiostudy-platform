'use client';

import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Check,
  Copy,
  Heart,
  HeartHandshake,
  Save,
  Send,
  ShieldCheck,
  Sparkles,
  ThumbsUp,
  Trophy,
} from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import { useToast } from '@/components/ui/ToastProvider';
import RichContent from '@/components/RichContent';
import ConfirmModal from '@/components/ui/ConfirmModal';

export interface WeeklyDataPayload {
  week_start_date: string;
  range_start: string;
  range_end: string;
  stats: {
    days_written: number;
    self_started_days: number;
    helped_count: number;
    illusion_count: number;
    gaps_resolved_count: number;
  };
  calibration_series: Array<{
    entry_date: string;
    subject_name: string;
    level_before: number;
    level_after: number;
  }>;
  gaps_by_subject: Array<{
    subject: string;
    open: number;
    resolved: number;
  }>;
  mood_distribution: Record<'EXCITED' | 'CALM' | 'TIRED' | 'OVERWHELMED', number>;
  weekly_note: {
    week_start_date: string;
    proud_note: string;
    next_week_help_goal: string;
    ai_companion_note: string | null;
  };
  auto_parent_summary: string;
  latest_shared_digest: {
    id: number;
    week_start_date: string;
    summary_text: string;
    parent_name: string | null;
    parent_reaction: string | null;
    parent_encouragement: string | null;
    parent_replied_at: string | null;
    shared_at: string;
  } | null;
  linked_parents_count: number;
}

const MOOD_META: Record<
  'EXCITED' | 'CALM' | 'TIRED' | 'OVERWHELMED',
  { label: string; bar: string; bg: string }
> = {
  EXCITED: { label: 'Hào hứng', bar: 'bg-amber-400', bg: 'bg-amber-50 text-amber-800' },
  CALM: { label: 'Bình tĩnh', bar: 'bg-sky-500', bg: 'bg-sky-50 text-sky-800' },
  TIRED: { label: 'Hơi mệt', bar: 'bg-slate-400', bg: 'bg-slate-100 text-slate-700' },
  OVERWHELMED: { label: 'Quá tải', bar: 'bg-rose-400', bg: 'bg-rose-50 text-rose-800' },
};

const REACTION_LABEL: Record<string, { label: string; icon: React.ReactNode }> = {
  HEART: { label: 'Thả tim yêu thương', icon: <Heart className="h-3.5 w-3.5 fill-rose-500 text-rose-500" /> },
  PROUD: { label: 'Rất tự hào về con', icon: <Trophy className="h-3.5 w-3.5 text-amber-500" /> },
  CLAP: { label: 'Vỗ tay khen ngợi', icon: <ThumbsUp className="h-3.5 w-3.5 text-indigo-600" /> },
};

interface WeeklyTabSectionProps {
  weekly: WeeklyDataPayload | null;
  loading: boolean;
  onReload: () => Promise<void>;
}

export default function WeeklyTabSection({ weekly, loading, onReload }: WeeklyTabSectionProps) {
  const toast = useToast();

  const [proudNote, setProudNote] = useState('');
  const [nextGoal, setNextGoal] = useState('');
  const [savingWeekly, setSavingWeekly] = useState(false);

  const [aiNote, setAiNote] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  const [parentSummary, setParentSummary] = useState('');
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [confirmShareOpen, setConfirmShareOpen] = useState(false);
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    if (!weekly) return;
    setProudNote(weekly.weekly_note.proud_note || '');
    setNextGoal(weekly.weekly_note.next_week_help_goal || '');
    setAiNote(weekly.weekly_note.ai_companion_note || null);
    setParentSummary(weekly.auto_parent_summary || '');
  }, [weekly]);

  async function handleSaveWeekly(e: React.FormEvent) {
    e.preventDefault();
    if (!weekly) return;
    setSavingWeekly(true);
    try {
      await apiFetch('/api/journal/weekly', {
        method: 'PUT',
        body: {
          week_start_date: weekly.week_start_date,
          proud_note: proudNote,
          next_week_help_goal: nextGoal,
        },
      });
      toast.success('Đã lưu ghi chú nhìn lại tuần này!');
      await onReload();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể lưu ghi chú tuần.');
    } finally {
      setSavingWeekly(false);
    }
  }

  async function handleAskAiCompanion() {
    if (!weekly) return;
    setAiLoading(true);
    try {
      const res = await apiFetch<{ ai_companion_note: string }>('/api/journal/weekly/ai-reflection', {
        method: 'POST',
        body: { week_start_date: weekly.week_start_date },
      });
      setAiNote(res.ai_companion_note);
      toast.success('AI Bạn đồng hành đã gửi lời nhắn ấm áp cho tuần này!');
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể gọi AI Bạn đồng hành lúc này.');
    } finally {
      setAiLoading(false);
    }
  }

  async function handleCopySummary() {
    if (!parentSummary.trim()) return;
    try {
      await navigator.clipboard.writeText(parentSummary.trim());
      setCopiedSummary(true);
      toast.success('Đã sao chép bản tóm tắt tuần để gửi cho cha mẹ!');
      setTimeout(() => setCopiedSummary(false), 2000);
    } catch {
      toast.error('Trình duyệt không hỗ trợ sao chép tự động.');
    }
  }

  async function handleConfirmShareParent() {
    if (!weekly || !parentSummary.trim()) return;
    setSharing(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/journal/weekly/share-parent', {
        method: 'POST',
        body: {
          week_start_date: weekly.week_start_date,
          summary_text: parentSummary.trim(),
        },
      });
      toast.success(res.message);
      setConfirmShareOpen(false);
      await onReload();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể gửi sang Cổng Phụ huynh.');
    } finally {
      setSharing(false);
    }
  }

  if (loading || !weekly) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-2xl bg-slate-100" />
          ))}
        </div>
        <div className="h-64 animate-pulse rounded-3xl bg-slate-100" />
      </div>
    );
  }

  const totalMoodEntries = Object.values(weekly.mood_distribution).reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-6">
      {/* 1. 4 thẻ KPI 7 ngày qua */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-3xl border border-indigo-100 bg-white p-5 shadow-sm">
          <div className="text-xs font-bold text-slate-500">Tối đã ghi (7 ngày)</div>
          <div className="mt-1.5 text-3xl font-extrabold text-[#2a2ea8]">
            {weekly.stats.days_written}
            <span className="text-sm font-bold text-slate-400">/7</span>
          </div>
          <div className="mt-1 text-[11px] font-semibold text-slate-500">
            {weekly.range_start.split('-').reverse().join('/')} –{' '}
            {weekly.range_end.split('-').reverse().join('/')}
          </div>
        </div>

        <div className="rounded-3xl border border-emerald-100 bg-white p-5 shadow-sm">
          <div className="text-xs font-bold text-slate-500">Tự ngồi vào học</div>
          <div className="mt-1.5 text-3xl font-extrabold text-emerald-600">
            {weekly.stats.self_started_days}
          </div>
          <div className="mt-1 text-[11px] font-semibold text-slate-500">
            tối không cần ai nhắc
          </div>
        </div>

        <div className="rounded-3xl border border-sky-100 bg-white p-5 shadow-sm">
          <div className="text-xs font-bold text-slate-500">Lần giúp bạn</div>
          <div className="mt-1.5 text-3xl font-extrabold text-sky-600">
            {weekly.stats.helped_count}
          </div>
          <div className="mt-1 text-[11px] font-semibold text-slate-500">
            trao giá trị &amp; giảng lại bài
          </div>
        </div>

        <div className="rounded-3xl border border-amber-100 bg-white p-5 shadow-sm">
          <div className="text-xs font-bold text-slate-500">Tưởng hiểu mà còn hổng</div>
          <div className="mt-1.5 text-3xl font-extrabold text-amber-600">
            {weekly.stats.illusion_count}
          </div>
          <div className="mt-1 text-[11px] font-semibold text-slate-500">
            biết sớm để gỡ sớm ({weekly.stats.gaps_resolved_count} đã gỡ)
          </div>
        </div>
      </section>

      {/* 2. Khối Biểu đồ trực quan */}
      <section className="grid gap-6 lg:grid-cols-12">
        {/* Biểu đồ Tự đoán vs Hiểu thật */}
        <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
                <BarChart3 className="h-4 w-4 text-indigo-600" />
                So sánh Tự đoán trước khi giảng vs Hiểu thật sau khi giảng
              </h3>
              <p className="text-xs text-slate-500">
                Thang 1–5 phần · Nếu cột sau thấp hơn cột trước, giảng lại đã giúp bạn phát hiện ảo
                tưởng năng lực!
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] font-bold">
              <span className="inline-flex items-center gap-1 text-indigo-700">
                <span className="h-2.5 w-2.5 rounded-sm bg-indigo-500" /> Tự đoán
              </span>
              <span className="inline-flex items-center gap-1 text-amber-700">
                <span className="h-2.5 w-2.5 rounded-sm bg-amber-400" /> Hiểu thật
              </span>
            </div>
          </div>

          {weekly.calibration_series.length > 0 ? (
            <div className="mt-5 grid grid-cols-5 items-end gap-2.5 sm:grid-cols-7">
              {weekly.calibration_series.map((pt) => {
                const hBefore = Math.max(12, Math.round((pt.level_before / 5) * 100));
                const hAfter = Math.max(12, Math.round((pt.level_after / 5) * 100));
                const isGapFound = pt.level_after < pt.level_before;
                return (
                  <div key={pt.entry_date} className="flex flex-col items-center">
                    <div className="flex h-32 w-full items-end justify-center gap-1.5 rounded-2xl bg-slate-50 px-1.5 pb-2 pt-3">
                      <div className="flex h-full flex-col items-center justify-end">
                        <span className="mb-0.5 text-[10px] font-extrabold text-indigo-700">
                          {pt.level_before}
                        </span>
                        <div
                          className="w-3.5 rounded-t-md bg-indigo-500 transition-all sm:w-4"
                          style={{ height: `${hBefore}%` }}
                        />
                      </div>
                      <div className="flex h-full flex-col items-center justify-end">
                        <span
                          className={`mb-0.5 text-[10px] font-extrabold ${
                            isGapFound ? 'text-rose-600' : 'text-amber-700'
                          }`}
                        >
                          {pt.level_after}
                        </span>
                        <div
                          className={`w-3.5 rounded-t-md transition-all sm:w-4 ${
                            isGapFound ? 'bg-rose-400' : 'bg-amber-400'
                          }`}
                          style={{ height: `${hAfter}%` }}
                        />
                      </div>
                    </div>
                    <div className="mt-1.5 text-[10px] font-extrabold text-slate-700">
                      {pt.entry_date.slice(8, 10)}/{pt.entry_date.slice(5, 7)}
                    </div>
                    <div className="line-clamp-1 max-w-full text-[9px] font-semibold text-slate-400">
                      {pt.subject_name}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="mt-5 rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-500">
              Hãy chấm mức độ hiểu (1–5) ở tab <strong>Tối nay</strong> để biểu đồ so sánh hiển thị
              ngay tại đây.
            </div>
          )}
        </div>

        {/* Phân bố lỗ hổng theo môn & Cảm xúc */}
        <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-5">
          <div>
            <h3 className="text-sm font-extrabold text-slate-900">Lỗ hổng theo môn (7 ngày)</h3>
            {weekly.gaps_by_subject.length > 0 ? (
              <div className="mt-3 space-y-2.5">
                {weekly.gaps_by_subject.map((g) => {
                  const total = g.open + g.resolved;
                  const resolvedPct = total > 0 ? Math.round((g.resolved / total) * 100) : 0;
                  return (
                    <div key={g.subject} className="space-y-1">
                      <div className="flex justify-between text-xs font-bold">
                        <span className="text-slate-800">{g.subject}</span>
                        <span className="text-slate-500">
                          {g.resolved} đã gỡ · {g.open} đang mở
                        </span>
                      </div>
                      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-amber-100">
                        <div
                          className="h-full bg-emerald-500"
                          style={{ width: `${resolvedPct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="mt-2 text-xs text-slate-500">
                Tuần này chưa ghi nhận lỗ hổng nào. Khi giảng bài thấy chỗ nào khựng lại, cứ ghi vào
                nhé!
              </p>
            )}
          </div>

          <div className="border-t border-slate-100 pt-4">
            <h3 className="text-sm font-extrabold text-slate-900">Nhịp cảm xúc tuần này</h3>
            <div className="mt-3 space-y-2">
              {(Object.keys(MOOD_META) as Array<keyof typeof MOOD_META>).map((mKey) => {
                const count = weekly.mood_distribution[mKey] || 0;
                const pct = totalMoodEntries > 0 ? Math.round((count / totalMoodEntries) * 100) : 0;
                return (
                  <div key={mKey} className="flex items-center gap-2 text-xs">
                    <span className="w-20 shrink-0 font-bold text-slate-700">
                      {MOOD_META[mKey].label}
                    </span>
                    <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={`h-full rounded-full ${MOOD_META[mKey].bar}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="w-8 text-right font-extrabold text-slate-600">{count}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* 3. Hai ô phản tư cuối tuần + AI Bạn đồng hành */}
      <section className="grid gap-6 lg:grid-cols-12">
        <form
          onSubmit={(e) => void handleSaveWeekly(e)}
          className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-6"
        >
          <h3 className="text-base font-extrabold text-slate-900">
            Lắng lại 2 phút cuối tuần
          </h3>

          <div>
            <label className="mb-1.5 block text-xs font-extrabold text-slate-700">
              Điều mình tự hào nhất tuần này
            </label>
            <textarea
              rows={3}
              value={proudNote}
              onChange={(e) => setProudNote(e.target.value)}
              placeholder="VD: Tự ngồi vào bàn học 5 tối liên tiếp và tự gỡ xong lỗi ngoặc tròn/ngoặc vuông ở Toán..."
              className="w-full rounded-2xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-extrabold text-slate-700">
              Tuần sau mình muốn giúp bạn nào, điều gì?
            </label>
            <textarea
              rows={3}
              value={nextGoal}
              onChange={(e) => setNextGoal(e.target.value)}
              placeholder="VD: Ôn cùng bạn Bông phần tổng hợp lực Vật lí 10 trước tiết kiểm tra 15 phút..."
              className="w-full rounded-2xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={savingWeekly}
            className="inline-flex items-center gap-2 rounded-2xl bg-[#2a2ea8] px-5 py-2.5 text-xs font-extrabold text-white shadow-sm transition hover:bg-indigo-800 disabled:opacity-60"
          >
            <Save className="h-4 w-4" />
            <span>{savingWeekly ? 'Đang lưu...' : 'Lưu tuần này'}</span>
          </button>
        </form>

        {/* AI Bạn đồng hành */}
        <div className="flex flex-col justify-between rounded-3xl border border-indigo-200/80 bg-gradient-to-br from-indigo-50/90 via-white to-sky-50/80 p-6 shadow-sm lg:col-span-6">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-100 px-3 py-1 text-[11px] font-extrabold text-indigo-800">
                <Sparkles className="h-3.5 w-3.5 text-indigo-600" /> AI BẠN ĐỒNG HÀNH (TÙY CHỌN)
              </span>
              <button
                type="button"
                disabled={aiLoading}
                onClick={() => void handleAskAiCompanion()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-extrabold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>
                  {aiLoading
                    ? 'Đang đọc tuần của bạn...'
                    : aiNote
                      ? 'Đọc lại tuần này'
                      : 'AI Bạn đồng hành đọc lại tuần này'}
                </span>
              </button>
            </div>

            <p className="mt-2 text-xs text-slate-600">
              Chỉ chạy khi bạn bấm nút. Lời nhắn tập trung khích lệ sự tự lập và gợi mở 1 bước nhỏ
              cho tuần tới — <strong>tuyệt đối không chấm điểm, không chê bai</strong>.
            </p>

            {aiNote ? (
              <div className="mt-4 rounded-2xl border border-indigo-100 bg-white/95 p-4 text-sm leading-relaxed text-slate-800 shadow-inner">
                <RichContent content={aiNote} />
              </div>
            ) : (
              <div className="mt-4 rounded-2xl border border-dashed border-indigo-200 bg-white/60 p-6 text-center text-xs text-slate-500">
                Bấm nút ở góc trên khi bạn muốn nghe một góc nhìn nhẹ nhàng từ người bạn đồng hành
                AI về 7 ngày học vừa qua.
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 4. Bản tóm tắt riêng tư cho cha mẹ */}
      <section className="rounded-3xl border border-emerald-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-[11px] font-extrabold text-emerald-800">
              <ShieldCheck className="h-3.5 w-3.5" /> QUYỀN RIÊNG TƯ DO BẠN QUYẾT ĐỊNH
            </span>
            <h3 className="mt-2 text-lg font-extrabold text-slate-900">
              Bản tóm tắt tuần cho cha mẹ
            </h3>
            <p className="mt-1 text-xs text-slate-600">
              <strong>Chỉ gửi khi bạn muốn.</strong> Bản tóm tắt tự động loại bỏ hoàn toàn câu{' '}
              <em>“vì sao?”</em>, biệt danh bạn học và niềm vui riêng tư. Bạn có thể chỉnh sửa lại
              trước khi bấm gửi.
            </p>
          </div>
        </div>

        <textarea
          rows={6}
          value={parentSummary}
          onChange={(e) => setParentSummary(e.target.value)}
          className="mt-4 w-full rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm leading-relaxed text-slate-800 focus:border-emerald-500 focus:bg-white focus:outline-none"
        />

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs font-semibold text-slate-500">
            {weekly.linked_parents_count > 0
              ? `Đang liên kết với ${weekly.linked_parents_count} tài khoản Phụ huynh.`
              : 'Chưa liên kết tài khoản Phụ huynh — bạn vẫn có thể sao chép để gửi trực tiếp.'}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void handleCopySummary()}
              className="inline-flex items-center gap-1.5 rounded-2xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-extrabold text-slate-700 hover:bg-slate-50"
            >
              {copiedSummary ? (
                <Check className="h-4 w-4 text-emerald-600" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
              <span>{copiedSummary ? 'Đã sao chép' : 'Sao chép để gửi'}</span>
            </button>

            <button
              type="button"
              onClick={() => setConfirmShareOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-2xl bg-emerald-600 px-5 py-2.5 text-xs font-extrabold text-white shadow-sm transition hover:bg-emerald-700"
            >
              <Send className="h-4 w-4" />
              <span>Gửi trực tiếp sang Cổng Phụ huynh</span>
            </button>
          </div>
        </div>

        {/* Hiển thị lời nhắn động viên từ Cha mẹ nếu đã gửi và cha mẹ đã phản hồi */}
        {weekly.latest_shared_digest && (
          <div className="mt-5 rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-extrabold text-amber-900">
                <HeartHandshake className="h-4 w-4 text-amber-600" />
                Bạn đã chia sẻ thư tuần này lúc{' '}
                {new Date(weekly.latest_shared_digest.shared_at).toLocaleString('vi-VN')}
              </span>
              {weekly.latest_shared_digest.parent_reaction &&
                REACTION_LABEL[weekly.latest_shared_digest.parent_reaction] && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-[11px] font-extrabold text-slate-800 shadow-sm ring-1 ring-amber-200">
                    {REACTION_LABEL[weekly.latest_shared_digest.parent_reaction].icon}
                    <span>{REACTION_LABEL[weekly.latest_shared_digest.parent_reaction].label}</span>
                  </span>
                )}
            </div>

            {weekly.latest_shared_digest.parent_encouragement ? (
              <div className="mt-3 rounded-xl bg-white p-3.5 text-sm text-slate-800 shadow-sm ring-1 ring-amber-200/70">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-amber-700">
                  Lời động viên từ {weekly.latest_shared_digest.parent_name || 'Phụ huynh'}:
                </div>
                <p className="mt-1 font-medium leading-relaxed">
                  “{weekly.latest_shared_digest.parent_encouragement}”
                </p>
              </div>
            ) : (
              <p className="mt-2 text-xs text-amber-800/80">
                Bố/mẹ đã nhận được thông báo. Khi bố/mẹ thả cảm xúc hoặc gửi lời động viên lại, lời
                nhắn sẽ hiện ngay tại đây!
              </p>
            )}
          </div>
        )}
      </section>

      <ConfirmModal
        open={confirmShareOpen}
        title="Gửi bản tóm tắt tuần sang Cổng Phụ huynh?"
        description="Phụ huynh chỉ thấy đúng đoạn tóm tắt bạn vừa kiểm tra ở trên (không bao giờ thấy các trang nhật ký gốc, câu 'vì sao?' hay biệt danh bạn học)."
        confirmText="Gửi thư tuần"
        loading={sharing}
        onConfirm={() => void handleConfirmShareParent()}
        onCancel={() => setConfirmShareOpen(false)}
      />
    </div>
  );
}
