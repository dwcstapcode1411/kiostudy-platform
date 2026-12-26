'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  BellOff,
  BookOpen,
  BrainCircuit,
  Check,
  CheckCircle2,
  Clock,
  Compass,
  Copy,
  Flame,
  MapPin,
  MoonStar,
  Palette,
  Settings,
  Sparkles,
  Swords,
  Trophy,
  Users,
} from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import { useAuth, type AvatarConfig } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/ToastProvider';
import AvatarSvg from '@/components/AvatarSvg';
import RichContent from '@/components/RichContent';
import RoleGuard from '@/components/RoleGuard';
import { PageSkeleton } from '@/components/ui/Skeleton';
import RankBadge, { type ArenaRankInfo } from '@/components/arena/RankBadge';
import PlanStatusBadge from '@/components/billing/PlanStatusBadge';
import FocusModeToggle from '@/components/FocusModeToggle';
import {
  MeadowHeroBackdrop,
  WildlifeMascot,
  WoodenSignBadge,
} from '@/components/theme/WildlifeTheme';

interface DashboardSummary {
  xp_points: number;
  streak_days: number;
  arena_points?: number;
  arena_wins?: number;
  arena_matches?: number;
  arena_rank?: ArenaRankInfo;
  journal_summary?: {
    today_written: boolean;
    open_gaps_count: number;
    total_entries: number;
  } | null;
  student_profile?: {
    grade_level: number;
    target_exam: string;
    avatar_json: AvatarConfig | null;
    arena_points?: number;
    arena_rank?: ArenaRankInfo;
    class_name?: string | null;
    school_name?: string | null;
    province_name?: string | null;
    enrollment_mode?: 'SCHOOL' | 'INDEPENDENT';
    school_verify_status?: 'UNVERIFIED' | 'PENDING' | 'VERIFIED';
    focus_mode?: boolean;
  } | null;
  subscription: {
    plan_code: string;
    plan_name: string;
    status: string;
    daily_ai_limit: number;
    trial_days_remaining: number;
    is_trial_active: boolean;
    effective_tier?: 'FREE' | 'PLUS' | 'PRO';
    source?: 'PERSONAL' | 'COMBO';
    combo_group_id?: number | null;
    combo_group_name?: string | null;
  };
  recent_diagnoses: Array<{
    id: number;
    subject_name?: string;
    summary_text: string;
    concept_gap_pct: number;
    operation_gap_pct: number;
    comprehension_gap_pct: number;
    root_cause?: string;
    created_at: string;
  }>;
  study_stats: {
    exams_completed: number;
    avg_exam_score: number;
    focused_minutes: number;
    quiz_arenas_played: number;
    active_contracts: number;
  };
}

export default function StudentDashboardPage() {
  return (
    <RoleGuard allowedRoles={['STUDENT', 'SUPER_ADMIN']}>
      <StudentDashboardContent />
    </RoleGuard>
  );
}

function StudentDashboardContent() {
  const {
    user,
    loading: authLoading,
    avatarItems,
    updateFocusMode,
    silencedNotifCount,
    resetSilencedNotifCount,
  } = useAuth();
  const toast = useToast();
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [togglingFocus, setTogglingFocus] = useState(false);
  const [focusNowMs, setFocusNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      setLoading(false);
      return;
    }

    async function loadSummary() {
      try {
        const data = await apiFetch<DashboardSummary>('/api/users/dashboard-summary');
        setSummary(data);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Không thể tải dữ liệu bảng điều khiển.');
      } finally {
        setLoading(false);
      }
    }
    void loadSummary();
  }, [user, authLoading]);

  const activeFocusUntil =
    user?.focus_mode_until ?? user?.student_profile?.focus_mode_until ?? null;
  const activeFocusFlag = Boolean(
    user?.focus_mode ?? user?.student_profile?.focus_mode ?? summary?.student_profile?.focus_mode
  );

  useEffect(() => {
    if (!activeFocusFlag || !activeFocusUntil) return;
    const t = setInterval(() => setFocusNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [activeFocusFlag, activeFocusUntil]);

  async function handleCopyInvite() {
    if (!user?.invite_code) return;
    try {
      await navigator.clipboard.writeText(user.invite_code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignore
    }
  }

  if (authLoading || loading) {
    return <PageSkeleton />;
  }

  if (!user) {
    return (
      <main className="mx-auto max-w-xl px-4 py-16 text-center">
        <div className="rounded-3xl border border-slate-200 bg-white p-8 shadow-sm">
          <h1 className="text-xl font-extrabold text-slate-900">
            Đăng nhập để xem Dashboard Học sinh
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Theo dõi XP, chuỗi Streak, chẩn đoán 3 dạng lỗi AI và tùy biến Avatar Gen Z của riêng
            bạn.
          </p>
          <Link
            href="/auth"
            className="mt-5 inline-flex items-center gap-2 rounded-2xl bg-indigo-600 px-6 py-3 text-sm font-extrabold text-white hover:bg-indigo-700"
          >
            <span>Đi tới trang Đăng nhập</span>
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </main>
    );
  }

  const latestDiag = summary?.recent_diagnoses?.[0] || null;
  const sub = summary?.subscription;

  const isFocusMode = activeFocusFlag;
  const focusUntilIso = activeFocusUntil;

  const focusCountdownLabel = (() => {
    if (!isFocusMode || !focusUntilIso) return null;
    const msLeft = new Date(focusUntilIso).getTime() - focusNowMs;
    if (msLeft <= 0) return null;
    const totalSec = Math.ceil(msLeft / 1000);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  })();

  const enrollmentMode =
    summary?.student_profile?.enrollment_mode || user.enrollment_mode || 'INDEPENDENT';
  const verifyStatus =
    summary?.student_profile?.school_verify_status || user.school_verify_status || 'UNVERIFIED';
  const displaySchoolName = summary?.student_profile?.school_name || user.school_name;
  const displayClassName = summary?.student_profile?.class_name || user.class_name;
  const displayProvinceName =
    summary?.student_profile?.province_name || user.province_name || 'Thành phố của bạn';

  async function handleQuickDisableFocusMode() {
    setTogglingFocus(true);
    try {
      await updateFocusMode(false, null);
      setSummary((prev) =>
        prev
          ? {
              ...prev,
              student_profile: prev.student_profile
                ? { ...prev.student_profile, focus_mode: false }
                : prev.student_profile,
            }
          : prev
      );
      if (silencedNotifCount > 0) {
        toast.info(
          `Đã tắt Chế độ Tập trung · Có ${silencedNotifCount} thông báo xã hội đã được gom trong hộp thư.`
        );
        resetSilencedNotifCount();
      } else {
        toast.success('Đã tắt Chế độ Tập trung.');
      }
    } catch {
      toast.error('Không thể cập nhật chế độ tập trung.');
    } finally {
      setTogglingFocus(false);
    }
  }

  const greetingByHour = (() => {
    const h = new Date().getHours();
    if (h < 12) return 'Chào buổi sáng';
    if (h < 18) return 'Chào buổi chiều';
    return 'Chào buổi tối';
  })();

  return (
    <main className="mx-auto max-w-7xl space-y-7 px-4 py-7 sm:px-6 sm:py-8">
      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-bold text-rose-700">
          {error}
        </div>
      )}

      {isFocusMode && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-emerald-200 bg-[#1B3142] px-5 py-3.5 text-xs font-semibold text-white shadow-md">
          <span className="inline-flex items-center gap-2.5">
            <BellOff className="h-4 w-4 shrink-0 text-emerald-300" />
            <span>
              <strong>
                🎯 Đang bật Chế độ Tập trung
                {focusCountdownLabel ? ` (còn ${focusCountdownLabel})` : ''}
              </strong>{' '}
              — Thông báo xã hội đã được tạm im lặng, các khối bảng xếp hạng đã ẩn gọn và phòng thi
              mặc định bật Giám sát Toàn màn hình.
            </span>
          </span>
          <button
            type="button"
            disabled={togglingFocus}
            onClick={() => void handleQuickDisableFocusMode()}
            className="rounded-xl bg-white px-3.5 py-1.5 text-xs font-extrabold text-[#1B3142] shadow-sm hover:bg-emerald-50 disabled:opacity-60"
          >
            {togglingFocus ? 'Đang tắt...' : 'Tắt chế độ tập trung'}
          </button>
        </div>
      )}

      {/* Top Profile Banner — Đồng cỏ bầu trời xanh tươi */}
      <section className="grid gap-6 lg:grid-cols-12">
        <div className="relative flex flex-col justify-between overflow-hidden rounded-3xl border-2 border-[#C3E6F8] p-6 pb-12 text-slate-900 shadow-kio-card sm:p-8 sm:pb-14 lg:col-span-8">
          <MeadowHeroBackdrop compact />

          <div className="relative flex flex-wrap items-center gap-5">
            <div className="relative">
              <div className="rounded-full bg-white p-1 shadow-md ring-4 ring-white">
                <AvatarSvg
                  avatarJson={summary?.student_profile?.avatar_json || user.student_profile?.avatar_json}
                  items={avatarItems}
                  size="lg"
                />
              </div>
              <Link
                href="/student/avatar"
                className="absolute -bottom-1 -right-1 flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-b from-[#FDC447] to-[#F5A90B] text-[#3B2408] shadow-md ring-2 ring-white transition hover:scale-105"
                title="Tùy biến Avatar Gen Z"
              >
                <Palette className="h-4 w-4" />
              </Link>
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <WoodenSignBadge>
                  Khối lớp {summary?.student_profile?.grade_level || user.student_profile?.grade_level || 10}
                </WoodenSignBadge>
                <PlanStatusBadge size="sm" />
                <FocusModeToggle compact />
                {!isFocusMode && (summary?.arena_rank || user.student_profile?.arena_rank) && (
                  <Link href="/arena?tab=leaderboard" title="Xem Bảng xếp hạng Đấu trường">
                    <RankBadge
                      tierCode={(summary?.arena_rank || user.student_profile?.arena_rank)!.tier.code}
                      size="sm"
                    />
                  </Link>
                )}
                {sub && (
                  <span className="rounded-full bg-white/90 px-3 py-1 text-xs font-extrabold text-meadow-800 shadow-sm ring-1 ring-meadow-200">
                    {sub.source === 'COMBO'
                      ? `${sub.effective_tier || 'PLUS'} (Combo nhóm)`
                      : sub.plan_name}
                    {sub.is_trial_active && sub.trial_days_remaining > 0
                      ? ` · Còn ${sub.trial_days_remaining} ngày thử`
                      : ''}
                  </span>
                )}
              </div>

              <h1 className="font-display mt-2.5 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
                {greetingByHour}, {user.full_name}!
              </h1>
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-700">
                {enrollmentMode === 'SCHOOL' && verifyStatus === 'VERIFIED' ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100/90 px-2.5 py-0.5 font-extrabold text-emerald-800 ring-1 ring-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                    {displaySchoolName}
                    {displayClassName ? ` • Lớp ${displayClassName}` : ''}
                  </span>
                ) : enrollmentMode === 'SCHOOL' ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100/90 px-2.5 py-0.5 font-extrabold text-amber-800 ring-1 ring-amber-300">
                    <Clock className="h-3.5 w-3.5 text-amber-600" />
                    {displaySchoolName || 'Trường học'} (Chờ trường duyệt)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-sky-100/90 px-2.5 py-0.5 font-extrabold text-sky-900 ring-1 ring-sky-300">
                    <MapPin className="h-3.5 w-3.5 text-sky-600" />
                    Học sinh tự do • {displayProvinceName}
                  </span>
                )}
                <Link
                  href="/student/settings"
                  className="inline-flex items-center gap-1 rounded-full bg-white/90 px-2.5 py-0.5 text-[11px] font-extrabold text-slate-700 shadow-sm ring-1 ring-slate-200 hover:bg-white hover:text-meadow-800"
                >
                  <Settings className="h-3 w-3" /> Cài đặt Trường &amp; Riêng tư
                </Link>
              </div>
            </div>

            <WildlifeMascot animal="elephant" size={82} className="hidden xl:block" />
          </div>

          {/* 4 Crisp White Glass Gamification Counters */}
          <div className="relative mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-2xl border-2 border-[#FDE09B] bg-white/95 p-3.5 shadow-kio-sm">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#8A5634]">
                <Flame className="h-4 w-4 text-[#F59E0B]" /> Streak
              </div>
              <div className="kio-num mt-1 text-2xl font-extrabold text-slate-900">
                {summary?.streak_days ?? 0} ngày
              </div>
            </div>
            <div className="rounded-2xl border-2 border-[#C9EAA9] bg-white/95 p-3.5 shadow-kio-sm">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-meadow-800">
                <Trophy className="h-4 w-4 text-meadow-600" /> Điểm XP
              </div>
              <div className="kio-num mt-1 text-2xl font-extrabold text-slate-900">
                {(summary?.xp_points ?? 0).toLocaleString('vi-VN')}
              </div>
            </div>
            <div className="rounded-2xl border-2 border-[#FDE09B] bg-white/95 p-3.5 shadow-kio-sm">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#B45309]">
                <Swords className="h-4 w-4 text-[#D97706]" /> Đấu trường
              </div>
              <div className="kio-num mt-1 text-2xl font-extrabold text-slate-900">
                {(summary?.arena_points ?? user.student_profile?.arena_points ?? 0).toLocaleString('vi-VN')}
              </div>
            </div>
            <div className="rounded-2xl border-2 border-[#C3E6F8] bg-white/95 p-3.5 shadow-kio-sm">
              <div className="text-[11px] font-bold text-sky-700">Phút tập trung</div>
              <div className="kio-num mt-1 text-2xl font-extrabold text-slate-900">
                {summary?.study_stats.focused_minutes ?? 0}p
              </div>
            </div>
          </div>
        </div>

        {/* Right Side: Parent Invite Code + Combo & Avatar Quick Cards */}
        <div className="kio-card flex flex-col justify-between gap-4 p-6 lg:col-span-4">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-700">
              <Sparkles className="h-3.5 w-3.5" /> LIÊN KẾT PHỤ HUYNH
            </span>
            <h2 className="mt-2 text-base font-extrabold text-slate-900">
              Mã mời Phụ huynh đồng hành
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              Gửi mã này cho bố/mẹ để liên kết xem báo cáo chuyên cần, 3 trục lỗi AI và ký Hợp đồng
              3 bên.
            </p>

            <div className="mt-4 flex items-center justify-between rounded-2xl border border-indigo-200 bg-indigo-50/70 px-4 py-3">
              <span className="font-mono text-lg font-extrabold tracking-widest text-indigo-900">
                {user.invite_code || 'Đang cập nhật'}
              </span>
              <button
                type="button"
                onClick={() => void handleCopyInvite()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-indigo-700"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copied ? 'Đã chép' : 'Sao chép'}</span>
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <Link
              href="/student/settings"
              className="flex items-center justify-between rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-extrabold text-emerald-900 transition hover:bg-emerald-100"
            >
              <span className="flex items-center gap-2">
                <Settings className="h-4 w-4 text-emerald-700" />
                Hồ sơ, Trường học &amp; Quyền riêng tư
              </span>
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/billing/combo"
              className="flex items-center justify-between rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs font-extrabold text-indigo-900 transition hover:bg-indigo-100"
            >
              <span className="flex items-center gap-2">
                <Users className="h-4 w-4 text-indigo-600" />
                Quản lý / Tham gia Combo 5 người
              </span>
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/student/avatar"
              className="flex items-center justify-between rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-extrabold text-amber-900 transition hover:bg-amber-100"
            >
              <span className="flex items-center gap-2">
                <Palette className="h-4 w-4 text-amber-600" />
                Mở tủ đồ Avatar Gen Z (12 món)
              </span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* Thẻ nổi bật: Nhật ký trưởng thành (giữ bầu trời sao đêm #2a2ea8) */}
      <section className="rounded-3xl border-2 border-[#3E44BF] bg-gradient-to-r from-[#1b2069] via-[#2a2ea8] to-[#1e40af] p-5 text-white shadow-md sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/15 text-[#ffc93c] ring-1 ring-white/25">
              <MoonStar className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-extrabold sm:text-lg">Nhật ký trưởng thành</h2>
                {summary?.journal_summary?.today_written ? (
                  <span className="rounded-full bg-emerald-400/25 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-200">
                    Tối nay đã thắp sao
                  </span>
                ) : (
                  <span className="rounded-full bg-amber-400/25 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-200">
                    Tối nay chưa thắp sao (+15 XP)
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-night-100">
                Không gian riêng tư, không chấm điểm ·{' '}
                <strong>{summary?.journal_summary?.total_entries ?? 0}</strong> ngôi sao đã thắp
                {(summary?.journal_summary?.open_gaps_count ?? 0) > 0 && (
                  <>
                    {' '}
                    ·{' '}
                    <strong className="text-[#ffc93c]">
                      {summary?.journal_summary?.open_gaps_count} chỗ hổng đang chờ gỡ
                    </strong>
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(summary?.journal_summary?.open_gaps_count ?? 0) > 0 && (
              <Link
                href="/student/journal?tab=gaps"
                className="inline-flex items-center gap-1.5 rounded-2xl bg-white/15 px-4 py-2.5 text-xs font-extrabold text-white ring-1 ring-white/25 transition hover:bg-white/25"
              >
                Gỡ chỗ hổng
              </Link>
            )}
            <Link
              href="/student/journal"
              className="inline-flex items-center gap-1.5 rounded-2xl bg-[#ffc93c] px-5 py-2.5 text-xs font-extrabold text-slate-950 shadow-sm transition hover:bg-amber-300"
            >
              <span>Viết 2 phút tối nay</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* 4 Lối tắt nhanh — Phong cách thẻ ngang có ô icon vuông bên trái kiểu 10.jpg, cực dễ bấm trên iPhone */}
      <section className="grid gap-3.5 sm:grid-cols-2">
        <Link
          href="/curriculum"
          className="kio-card-hover group flex items-center gap-4 p-4"
        >
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#4F9A1F] to-[#468216] text-white shadow-sm">
            <BookOpen className="h-6 w-6" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-extrabold text-slate-900 group-hover:text-meadow-700">
              Kho đề GDPT 2018 (6–12)
            </h3>
            <p className="mt-0.5 text-xs leading-snug text-slate-600">
              Bài giảng chuẩn LaTeX &amp; đề luyện thi đủ 3 dạng câu hỏi.
            </p>
          </div>
          <ArrowRight className="h-4 w-4 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-meadow-700" />
        </Link>

        <Link
          href="/ai-studio"
          className="kio-card-hover group flex items-center gap-4 p-4"
        >
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#1B3142] to-[#0284C7] text-white shadow-sm">
            <BrainCircuit className="h-6 w-6" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-extrabold text-slate-900 group-hover:text-[#0284C7]">
              AI Studio Chẩn đoán 3 lỗi
            </h3>
            <p className="mt-0.5 text-xs leading-snug text-slate-600">
              X-Quang bài làm, Flashcard 3D &amp; gợi mở tư duy Socratic.
            </p>
          </div>
          <ArrowRight className="h-4 w-4 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-[#0284C7]" />
        </Link>

        <Link
          href="/social"
          className="kio-card-hover group flex items-center gap-4 p-4"
        >
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-sm">
            <Users className="h-6 w-6" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-extrabold text-slate-900 group-hover:text-emerald-700">
              Học nhóm Pomodoro &amp; 1:1
            </h3>
            <p className="mt-0.5 text-xs leading-snug text-slate-600">
              Ghép đôi bạn học cùng lớp &amp; đồng hồ tập trung 25/5.
            </p>
          </div>
          <ArrowRight className="h-4 w-4 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-emerald-700" />
        </Link>

        {isFocusMode ? (
          <Link
            href="/student/journal"
            className="kio-card-hover group flex items-center gap-4 p-4"
          >
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#2a2ea8] to-[#1e40af] text-[#ffc93c] shadow-sm">
              <MoonStar className="h-6 w-6" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-extrabold text-slate-900 group-hover:text-indigo-700">
                Nhật ký trưởng thành
              </h3>
              <p className="mt-0.5 text-xs leading-snug text-slate-600">
                Không gian tĩnh lặng ghi lại điều vừa hiểu và gỡ chỗ hổng kiến thức.
              </p>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-indigo-700" />
          </Link>
        ) : (
          <Link
            href="/arena?tab=leaderboard"
            className="kio-card-hover group flex items-center gap-4 p-4"
          >
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#FDB827] to-[#F59E0B] text-[#3B2408] shadow-sm">
              <Swords className="h-6 w-6" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-extrabold text-slate-900 group-hover:text-[#B45309]">
                  Đấu trường &amp; Bảng xếp hạng
                </h3>
                {(summary?.arena_rank || user.student_profile?.arena_rank) && (
                  <RankBadge
                    tierCode={(summary?.arena_rank || user.student_profile?.arena_rank)!.tier.code}
                    size="sm"
                  />
                )}
              </div>
              <p className="kio-num mt-0.5 text-xs leading-snug text-slate-600">
                {(summary?.arena_points ?? user.student_profile?.arena_points ?? 0).toLocaleString('vi-VN')} điểm Đấu trường · Thi tốc độ leo Top 3.
              </p>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-[#B45309]" />
          </Link>
        )}
        {!isFocusMode && (
          <Link
            href="/community"
            className="kio-card-hover group flex items-center gap-4 p-4 sm:col-span-2"
          >
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-600 to-sky-600 text-white shadow-sm">
              <Compass className="h-6 w-6" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-extrabold text-slate-900 group-hover:text-indigo-700">
                Cộng đồng Học thuật · Bạn cùng trường &amp; Gương mặt Tiêu biểu Thành phố
              </h3>
              <p className="mt-0.5 text-xs leading-snug text-slate-600">
                Kết nối bạn cùng trường, khám phá học sinh tiêu biểu Thành phố, gửi lời cổ vũ 1 chạm
                và xem Bảng xếp hạng Liên trường.
              </p>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-indigo-700" />
          </Link>
        )}
      </section>
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-[28px] border-2 border-[#D4EBF7] bg-white px-5 py-3.5 shadow-kio-sm">
        <div className="flex items-center gap-3">
          <WildlifeMascot animal="otter" size={56} />
          <div>
            <div className="text-xs font-extrabold text-meadow-800 sm:text-sm">
              {(summary?.streak_days ?? 0) > 0
                ? `Tuyệt lắm! Bạn đang giữ chuỗi ${summary?.streak_days} ngày học liên tiếp.`
                : 'Bắt đầu chỉ với 1 phiên Pomodoro 25 phút hoặc 1 đề ngắn hôm nay nhé!'}
            </div>
            <p className="text-[11px] text-slate-500">
              Hoàn thành bài tập, lật Flashcard hoặc viết 2 phút Nhật ký để cộng thêm XP mở khóa Avatar.
            </p>
          </div>
        </div>
        <WildlifeMascot animal="bunny" size={48} className="hidden sm:block" />
      </section>

      {/* Biểu đồ 3 trục đứt gãy nhận thức gần nhất */}
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">
              Bản đồ 3 trục đứt gãy nhận thức gần nhất
            </h2>
            <p className="text-xs text-slate-500">
              Phân tích tự động bởi AI KIOSTUDY để xác định chính xác lỗ hổng cần vá.
            </p>
          </div>
          <Link
            href="/ai-studio?tab=diagnose"
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-indigo-700"
          >
            <BrainCircuit className="h-4 w-4" />
            <span>Chẩn đoán bài mới</span>
          </Link>
        </div>

        {latestDiag ? (
          <div className="mt-6 grid gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-7">
              <div>
                <div className="mb-1.5 flex justify-between text-xs font-bold">
                  <span className="text-indigo-700">1. Lỗ hổng Khái niệm / Định lý</span>
                  <span className="text-indigo-900">{latestDiag.concept_gap_pct}%</span>
                </div>
                <div className="h-3.5 w-full overflow-hidden rounded-full bg-indigo-100">
                  <div
                    className="h-full rounded-full bg-indigo-600 transition-all"
                    style={{ width: `${latestDiag.concept_gap_pct}%` }}
                  />
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex justify-between text-xs font-bold">
                  <span className="text-sky-700">2. Lỗi Thao tác / Biến đổi tính toán</span>
                  <span className="text-sky-900">{latestDiag.operation_gap_pct}%</span>
                </div>
                <div className="h-3.5 w-full overflow-hidden rounded-full bg-sky-100">
                  <div
                    className="h-full rounded-full bg-sky-500 transition-all"
                    style={{ width: `${latestDiag.operation_gap_pct}%` }}
                  />
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex justify-between text-xs font-bold">
                  <span className="text-amber-700">3. Lỗi Đọc hiểu đề / Bỏ sót điều kiện</span>
                  <span className="text-amber-900">{latestDiag.comprehension_gap_pct}%</span>
                </div>
                <div className="h-3.5 w-full overflow-hidden rounded-full bg-amber-100">
                  <div
                    className="h-full rounded-full bg-amber-500 transition-all"
                    style={{ width: `${latestDiag.comprehension_gap_pct}%` }}
                  />
                </div>
              </div>
            </div>

            <div className="space-y-2.5 rounded-2xl border border-slate-100 bg-slate-50 p-4 lg:col-span-5">
              <div className="text-xs font-extrabold uppercase tracking-wider text-indigo-600">
                {latestDiag.subject_name || 'Chẩn đoán AI gần nhất'}
              </div>
              <RichContent
                content={latestDiag.summary_text}
                className="text-sm font-semibold text-slate-800"
              />
              {latestDiag.root_cause && (
                <div className="text-xs leading-relaxed text-slate-600">
                  <strong className="text-slate-800">Nguyên nhân gốc: </strong>
                  <RichContent content={latestDiag.root_cause} inline />
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="mt-6 rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-sm text-slate-500">
            Chưa có bản chẩn đoán AI nào. Hãy làm 1 đề thi hoặc gửi bài làm sang AI Studio!
          </div>
        )}
      </section>
    </main>
  );
}
