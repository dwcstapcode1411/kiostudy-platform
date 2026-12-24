'use client';

import React, { useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  Award,
  BookOpen,
  BrainCircuit,
  CheckCircle2,
  ChevronDown,
  Clock,
  Crown,
  Flame,
  GraduationCap,
  Mail,
  MoonStar,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Swords,
  Target,
  TrendingUp,
  Trophy,
  Users,
} from 'lucide-react';
import { apiFetch, ApiError, formatVnd } from '@/lib/api';
import { getRoleHomePath, useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/ToastProvider';
import ConfirmModal from '@/components/ui/ConfirmModal';
import {
  MeadowHeroBackdrop,
  SavannaBackdrop,
  WildlifeMascot,
  WoodenSignBadge,
} from '@/components/theme/WildlifeTheme';

interface BillingPlan {
  id: number;
  code: string;
  name: string;
  monthly_price: number;
  daily_ai_limit: number;
  trial_days: number;
  plan_group?: 'INDIVIDUAL' | 'COMBO' | 'ADDON' | string;
  effective_tier?: 'FREE' | 'PLUS' | 'PRO' | string;
  max_seats?: number;
  badge_text?: string | null;
  is_active: boolean;
  features_json: {
    badge?: string;
    highlights?: string[];
  } | null;
}

interface CatalogStats {
  subjects_count?: number;
  resources_count?: number;
  exams_count?: number;
  verified_mentors_count?: number;
}

const FAQ_ITEMS = [
  {
    q: 'KIOSTUDY bảo vệ thông tin cá nhân và an toàn học sinh như thế nào?',
    a: 'Mọi trao đổi giữa học sinh và Cố vấn đều diễn ra qua hệ thống nhắn tin nội bộ được bảo vệ, tự động ẩn số điện thoại, tài khoản mạng xã hội và liên kết ngoài. Ảnh bài làm tải lên chỉ dùng để phân tích ngay lập tức và không lưu trữ lâu dài.',
  },
  {
    q: 'Đội ngũ Cố vấn trên KIOSTUDY được tuyển chọn ra sao?',
    a: 'Tất cả Cố vấn hiển thị công khai đều phải vượt qua quy trình kiểm duyệt 3 bước: xác minh danh tính (CCCD/Thẻ sinh viên), kiểm tra bảng điểm hoặc giải thưởng học sinh giỏi, và được Ban chuyên môn nhà trường phê duyệt.',
  },
  {
    q: 'Chính sách học thử và ký quỹ học phí hoạt động thế nào?',
    a: 'Học sinh và Phụ huynh được đặt 01 buổi học thử trước khi quyết định đồng hành. Khi ký Hợp đồng 3 bên, học phí được bảo vệ trong tài khoản ký quỹ an toàn và chỉ giải ngân từng buổi sau khi học sinh chứng minh đã hiểu bài.',
  },
  {
    q: 'Gói Combo Kết nối tri thức 5 tài khoản chia sẻ như thế nào?',
    a: 'Sau khi đăng ký Combo Plus hoặc Combo Pro, hệ thống tự tạo một nhóm 5 suất kèm mã mời riêng. Trưởng nhóm hoặc Phụ huynh có thể thêm trực tiếp học sinh bằng email hoặc gửi mã mời để từng tài khoản nhận đầy đủ hạn mức AI và quyền lợi riêng biệt.',
  },
  {
    q: 'Trợ lý AI của KIOSTUDY có làm hộ bài tập về nhà không?',
    a: 'Không. AI của KIOSTUDY được thiết kế theo phương pháp sư phạm Socratic: phân tích 3 nhóm lỗ hổng (Khái niệm, Thao tác, Đọc hiểu) và đưa gợi ý từng bước để học sinh tự tư duy giải quyết bài toán.',
  },
];

export default function LandingPage() {
  const { user, refreshUser } = useAuth();
  const toast = useToast();
  const router = useRouter();

  const [plans, setPlans] = useState<BillingPlan[]>([]);
  const [comboPlans, setComboPlans] = useState<BillingPlan[]>([]);
  const [stats, setStats] = useState<CatalogStats>({});
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'semester'>('monthly');
  const [subscribingCode, setSubscribingCode] = useState<string | null>(null);
  const [pendingComboPlan, setPendingComboPlan] = useState<BillingPlan | null>(null);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  useEffect(() => {
    async function loadData() {
      try {
        const [plansRes, ovRes] = await Promise.all([
          apiFetch<{ plans?: BillingPlan[] }>('/api/billing/plans', { skipAuth: true }),
          apiFetch<{ stats?: CatalogStats }>('/api/catalog/overview', { skipAuth: true }).catch(
            () => ({ stats: {} })
          ),
        ]);
        if (Array.isArray(plansRes.plans)) {
          const active = plansRes.plans.filter((p) => p.is_active);
          setPlans(
            active.filter(
              (p) =>
                p.plan_group === 'INDIVIDUAL' ||
                (!p.plan_group && ['FREE', 'PLUS', 'PRO'].includes(p.code))
            )
          );
          setComboPlans(
            active.filter(
              (p) =>
                p.plan_group === 'COMBO' || ['COMBO_PLUS_5', 'COMBO_PRO_5'].includes(p.code)
            )
          );
        }
        if (ovRes?.stats) setStats(ovRes.stats);
      } catch {
        // Keep graceful fallback UI
      }
    }
    void loadData();
  }, []);

  async function handleSubscribe(planCode: string, isCombo = false) {
    if (!user) {
      router.push('/auth?tab=register');
      return;
    }
    setSubscribingCode(planCode);
    try {
      const months = billingCycle === 'semester' ? 4 : 1;
      const res = await apiFetch<{ message: string }>('/api/billing/subscribe', {
        method: 'POST',
        body: {
          plan_code: planCode,
          months,
          billing_cycle: billingCycle === 'semester' ? 'SEMESTER' : 'MONTHLY',
        },
      });
      await refreshUser();
      setPendingComboPlan(null);
      toast.success(res.message || `Đã kích hoạt gói ${planCode} thành công!`);
      if (isCombo) {
        router.push('/billing/combo');
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể kích hoạt gói lúc này.');
    } finally {
      setSubscribingCode(null);
    }
  }

  return (
    <div className="min-h-screen">
      {/* ==================== 1. HERO SECTION — SKY & MEADOW ==================== */}
      <section className="relative overflow-hidden border-b-2 border-[#7AC935]/40">
        <MeadowHeroBackdrop />

        <div className="relative mx-auto max-w-7xl px-4 pb-24 pt-12 sm:px-6 lg:pb-28 lg:pt-16">
          <div className="grid items-center gap-10 lg:grid-cols-12 lg:gap-12">
            {/* Left Copy & CTA */}
            <div className="space-y-5 lg:col-span-6">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center gap-2 rounded-full border-2 border-[#C3E6F8] bg-white/95 px-3.5 py-1.5 text-xs font-extrabold text-meadow-800 shadow-kio-sm">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-meadow-500" />
                  <span>Chuẩn chương trình GDPT 2018</span>
                </span>
                <WoodenSignBadge icon={<GraduationCap className="h-3.5 w-3.5" />}>
                  Lớp 6–12
                </WoodenSignBadge>
              </div>

              <h1 className="kio-storybook-title text-4xl font-extrabold leading-[1.1] tracking-[-0.01em] sm:text-5xl lg:text-[58px]">
                <span className="block">Học tập có khó,</span>
                <span className="block whitespace-nowrap text-[#4A931C]">có bạn đây</span>
              </h1>

              <p className="max-w-[54ch] rounded-2xl bg-white/75 px-4 py-3 text-base leading-relaxed text-slate-800 shadow-kio-sm backdrop-blur-sm sm:text-[17px]">
                Nền tảng học tập thông minh kết nối bạn học 1:1, AI chẩn đoán chính xác 3 trục lỗ
                hổng kiến thức, đấu trường Quiz 5 bậc hạng và Cố vấn kiểm duyệt 3 bước đồng hành
                cùng Phụ huynh.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  href={user ? getRoleHomePath(user.role) : '/auth?tab=register'}
                  className="kio-btn-primary px-6 py-3"
                >
                  <span>{user ? 'Vào không gian học tập' : 'Bắt đầu học miễn phí'}</span>
                  <ArrowRight className="h-4 w-4 shrink-0" />
                </Link>
                <Link
                  href={user?.role === 'PARENT' ? '/parent' : '/auth?role=PARENT'}
                  className="kio-btn-wood px-5 py-3"
                >
                  <ShieldCheck className="h-4 w-4 shrink-0 text-meadow-700" />
                  <span>Dành cho Phụ huynh</span>
                </Link>
              </div>

              {/* Trust Metrics Strip — 3 thẻ trắng bo lớn đồng đều */}
              <div className="grid max-w-xl grid-cols-3 gap-3 pt-2">
                <div className="flex h-full flex-col justify-between rounded-3xl border-2 border-[#C3E6F8] bg-white/95 p-3.5 shadow-kio-card">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-meadow-50 text-meadow-700 ring-1 ring-meadow-200">
                    <BookOpen className="h-4 w-4" />
                  </div>
                  <div className="mt-2.5">
                    <div className="kio-num text-lg font-extrabold leading-tight text-slate-900 sm:text-xl">
                      {(stats.resources_count || 18) + (stats.exams_count || 12)}+
                    </div>
                    <div className="mt-0.5 text-[11px] font-semibold leading-snug text-slate-600 sm:text-xs">
                      Học liệu &amp; Đề chuẩn
                    </div>
                  </div>
                </div>

                <div className="flex h-full flex-col justify-between rounded-3xl border-2 border-[#C3E6F8] bg-white/95 p-3.5 shadow-kio-card">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200">
                    <ShieldCheck className="h-4 w-4" />
                  </div>
                  <div className="mt-2.5">
                    <div className="kio-num text-lg font-extrabold leading-tight text-slate-900 sm:text-xl">
                      3 bước
                    </div>
                    <div className="mt-0.5 text-[11px] font-semibold leading-snug text-slate-600 sm:text-xs">
                      Kiểm duyệt Cố vấn
                    </div>
                  </div>
                </div>

                <div className="flex h-full flex-col justify-between rounded-3xl border-2 border-[#FDE09B] bg-white/95 p-3.5 shadow-kio-card">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#FFF4D6] text-[#B45309] ring-1 ring-[#FDE09B]">
                    <GraduationCap className="h-4 w-4" />
                  </div>
                  <div className="mt-2.5">
                    <div className="kio-num text-lg font-extrabold leading-tight text-slate-900 sm:text-xl">
                      Lớp 6–12
                    </div>
                    <div className="mt-0.5 text-[11px] font-semibold leading-snug text-slate-600 sm:text-xs">
                      Bám sát GDPT 2018
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Right: Storybook Interactive Preview Card (0px đè chữ) + Bạn Voi & Thỏ đồng hành */}
            <div className="lg:col-span-6">
              <div className="mx-auto max-w-lg rounded-3xl border-2 border-[#C3E6F8] bg-white p-5 shadow-kio-hover sm:p-6">
                <div className="flex items-center justify-between gap-3 border-b-2 border-[#EDF6FB] pb-4">
                  <div className="flex items-center gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#4F9A1F] to-[#3B7A14] text-white shadow-sm">
                      <BrainCircuit className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="text-sm font-extrabold text-slate-900">
                        Bản đồ 3 trục lỗ hổng AI
                      </div>
                      <div className="text-xs font-medium text-slate-500">
                        Toán 10 · Hàm số bậc hai &amp; Vectơ
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full bg-meadow-50 px-3 py-1 text-[11px] font-extrabold text-meadow-800 ring-1 ring-meadow-200">
                    Socratic AI
                  </span>
                </div>

                {/* 3-Axis Progress Bars */}
                <div className="mt-4 space-y-3">
                  {[
                    {
                      label: 'Lỗ hổng Khái niệm / Định lý',
                      pct: 45,
                      bar: 'from-[#4F9A1F] to-[#66B821]',
                      bg: 'bg-meadow-100',
                      txt: 'text-meadow-800',
                    },
                    {
                      label: 'Lỗi Thao tác / Biến đổi tính toán',
                      pct: 35,
                      bar: 'from-sky-500 to-cyan-500',
                      bg: 'bg-sky-100',
                      txt: 'text-sky-700',
                    },
                    {
                      label: 'Lỗi Đọc hiểu đề / Điều kiện biên',
                      pct: 20,
                      bar: 'from-[#F59E0B] to-[#FDB827]',
                      bg: 'bg-amber-100',
                      txt: 'text-amber-800',
                    },
                  ].map((axis) => (
                    <div key={axis.label}>
                      <div className="mb-1 flex items-center justify-between gap-2 text-xs font-semibold">
                        <span className="text-slate-700">{axis.label}</span>
                        <span className={`kio-num font-extrabold ${axis.txt}`}>{axis.pct}%</span>
                      </div>
                      <div className={`h-2.5 overflow-hidden rounded-full ${axis.bg}`}>
                        <div
                          className={`h-full rounded-full bg-gradient-to-r ${axis.bar}`}
                          style={{ width: `${axis.pct}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                {/* Bento 3 ô tách biệt sạch sẽ, không chồng đè trên mọi màn hình */}
                <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-2xl border-2 border-[#FDE09B] bg-[#FFF9EB] p-3.5">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#8A5634]">
                      <Flame className="h-4 w-4 shrink-0 text-[#F59E0B]" />
                      <span>Pomodoro &amp; Streak</span>
                    </div>
                    <div className="kio-num mt-1.5 text-lg font-extrabold text-slate-900">
                      25:00 · 12 ngày
                    </div>
                    <div className="mt-0.5 text-[11px] font-semibold text-[#8A5634]">
                      Đang học cùng 3 bạn lớp 10A5
                    </div>
                  </div>

                  <div className="rounded-2xl border-2 border-[#C9EAA9] bg-[#F4FCEE] p-3.5">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-meadow-800">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-meadow-600" />
                      <span>Kiểm tra thử</span>
                    </div>
                    <div className="kio-num mt-1.5 text-lg font-extrabold text-slate-900">
                      92 / 100 điểm
                    </div>
                    <div className="mt-0.5 text-[11px] font-semibold text-meadow-800">
                      Đã hiểu bản chất · Chống học vẹt
                    </div>
                  </div>

                  {/* Hàng Đấu trường 5 bậc hạng đặt gọn trong luồng thẻ, tách biệt rõ bằng gap-3 */}
                  <div className="flex items-center justify-between gap-3 rounded-2xl border-2 border-[#356F12] bg-gradient-to-r from-[#234A0B] via-[#356F12] to-[#3F8417] px-4 py-3 text-white sm:col-span-2">
                    <div className="flex items-center gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#FDB827]/20 text-[#FDB827] ring-1 ring-[#FDB827]/40">
                        <Trophy className="h-4 w-4" />
                      </div>
                      <div className="leading-snug">
                        <div className="text-xs font-extrabold text-white">Đấu trường 5 bậc hạng</div>
                        <div className="text-[11px] font-medium text-meadow-100">
                          Đồng → Bạc → Vàng → Bạch Kim → Kim Cương
                        </div>
                      </div>
                    </div>
                    <span className="hidden shrink-0 rounded-xl bg-[#FDB827] px-2.5 py-1 text-[11px] font-extrabold text-[#3B2408] sm:inline-flex">
                      Top 1–2–3
                    </span>
                  </div>
                </div>

                {/* Hàng bạn đồng hành Voi & Thỏ nằm gọn bên dưới, hoàn toàn không che chữ */}
                <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl border border-[#DCEBF2] bg-[#F4FBFF] px-4 py-2.5">
                  <div className="flex items-center gap-2.5">
                    <WildlifeMascot animal="elephant" size={50} />
                    <div className="text-xs leading-snug text-slate-700">
                      <div className="font-extrabold text-meadow-800">Cùng bạn học tiến bộ mỗi ngày</div>
                      <div className="text-[11px] text-slate-600">AI dẫn dắt tư duy · Không giải hộ bài tập</div>
                    </div>
                  </div>
                  <WildlifeMascot animal="bunny" size={44} className="hidden sm:block" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ==================== 2. BENTO GRID 6 GIÁ TRỊ LÕI ==================== */}
      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6">
        <div className="mx-auto max-w-2xl text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-extrabold text-indigo-700 ring-1 ring-indigo-200/70">
            <Sparkles className="h-3.5 w-3.5 text-amber-500" /> HỆ SINH THÁI HỌC TẬP TOÀN DIỆN
          </span>
          <h2 className="kio-h2 mt-3">
            Mọi công cụ học sinh lớp 6–12 cần, gọn trong một nền tảng
          </h2>
          <p className="mx-auto mt-2.5 max-w-[54ch] text-base leading-relaxed text-slate-600">
            Thiết kế khoa học giúp học sinh tự phát hiện chỗ hổng, học cùng bạn đúng mục tiêu và
            tiến bộ bền vững mỗi tuần.
          </p>
        </div>

        <div className="mt-10 grid gap-5 lg:grid-cols-12">
          {/* Card 1: AI X-Quang 3 dạng lỗi (Wide 7-col) */}
          <div className="kio-card-hover flex flex-col justify-between p-6 lg:col-span-7">
            <div>
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-[#4F9A1F] to-[#3B7A14] text-white shadow-sm">
                <BrainCircuit className="h-5 w-5" />
              </div>
              <h3 className="mt-4 text-lg font-bold text-slate-900">
                AI X-Quang 3 dạng lỗi &amp; Gợi mở Socratic
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Chụp ảnh bài làm sai hoặc dán câu hỏi — AI chỉ rõ tỷ lệ lỗ hổng Khái niệm, Thao tác
                và Đọc hiểu, tự sinh Flashcard 3D ôn tập và dẫn dắt tư duy từng bước thay vì giải hộ.
              </p>
            </div>
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
              <div className="flex flex-wrap gap-2 text-[11px] font-bold">
                <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-indigo-700">Chẩn đoán 3 trục</span>
                <span className="rounded-full bg-sky-50 px-2.5 py-1 text-sky-700">Flashcard 3D</span>
                <span className="rounded-full bg-amber-50 px-2.5 py-1 text-amber-800">Socratic nhiều lượt</span>
              </div>
              <Link href="/ai-studio" className="inline-flex items-center gap-1 text-xs font-bold text-indigo-600 hover:text-indigo-800">
                <span>Mở AI Studio</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>

          {/* Card 2: Kho đề & AI Quét đề thi (5-col) */}
          <div className="kio-card-hover flex flex-col justify-between p-6 lg:col-span-5">
            <div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-cyan-600 text-white shadow-md shadow-sky-500/25">
                <ScanLine className="h-5 w-5" />
              </div>
              <h3 className="mt-4 text-lg font-bold text-slate-900">
                Kho đề GDPT 2018 &amp; AI Quét đề thi
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Luyện thi đủ 3 dạng Trắc nghiệm, Đúng/Sai và Trả lời ngắn hiển thị chuẩn công thức
                Toán KaTeX. Tải ảnh/file đề giấy lên để AI tự bóc tách thành bộ đề luyện tập tức thì.
              </p>
            </div>
            <div className="mt-5 border-t border-slate-100 pt-4">
              <Link href="/curriculum" className="inline-flex items-center gap-1 text-xs font-bold text-sky-700 hover:text-sky-900">
                <span>Khám phá Kho đề 6–12</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>

          {/* Card 3: Đấu trường Quiz 5 bậc (4-col) */}
          <div className="kio-card-hover flex flex-col justify-between p-6 lg:col-span-4">
            <div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 to-orange-500 text-slate-950 shadow-kio-amber">
                <Swords className="h-5 w-5" />
              </div>
              <h3 className="mt-4 text-base font-bold text-slate-900">
                Đấu trường Quiz 5 bậc hạng
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Thi đấu tốc độ cùng bạn bè theo thời gian thực, giữ chuỗi Streak, leo Bục Top 1–2–3
                và thăng hạng từ Đồng lên Kim Cương.
              </p>
            </div>
            <Link href="/arena" className="mt-4 inline-flex items-center gap-1 text-xs font-bold text-amber-700 hover:text-amber-900">
              <span>Vào Đấu trường</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          {/* Card 4: Học nhóm Pomodoro 1:1 (4-col) */}
          <div className="kio-card-hover flex flex-col justify-between p-6 lg:col-span-4">
            <div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-md shadow-emerald-500/25">
                <Clock className="h-5 w-5" />
              </div>
              <h3 className="mt-4 text-base font-bold text-slate-900">
                Matching 1:1 &amp; Phòng Pomodoro
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Ghép đôi bạn học bù trừ lỗ hổng kiến thức, đồng bộ đồng hồ Pomodoro 25/5 và theo
                dõi chéo mục tiêu hoàn thành bài tập mỗi tối.
              </p>
            </div>
            <Link href="/social" className="mt-4 inline-flex items-center gap-1 text-xs font-bold text-emerald-700 hover:text-emerald-900">
              <span>Tìm bạn học ngay</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          {/* Card 5: Nhật ký trưởng thành bầu trời sao (4-col Night Sky Accent) */}
          <div className="flex flex-col justify-between rounded-3xl border-2 border-[#3E44BF] bg-gradient-to-br from-[#1b2069] via-[#2a2ea8] to-[#1e40af] p-6 text-white shadow-kio-hover transition-all duration-200 hover:-translate-y-0.5 lg:col-span-4">
            <div>
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/15 text-[#ffc93c] ring-1 ring-white/25">
                <MoonStar className="h-5 w-5" />
              </div>
              <h3 className="mt-4 text-base font-bold">Nhật ký trưởng thành bầu trời sao</h3>
              <p className="mt-2 text-sm leading-relaxed text-night-100">
                Không gian phản tư riêng tư, không chấm điểm — mỗi tối 2 phút thắp sáng 1 ngôi sao,
                gọi tên chỗ hổng và tự gửi thư tuần cho cha mẹ.
              </p>
            </div>
            <Link href="/student/journal" className="mt-4 inline-flex items-center gap-1 text-xs font-bold text-[#ffc93c] hover:text-amber-200">
              <span>Khám phá Nhật ký sao</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          {/* Card 6: Cố vấn 3 bước & Hợp đồng 3 bên (Wide 12-col Highlight) */}
          <div className="kio-card-hover grid items-center gap-6 bg-gradient-to-r from-white via-emerald-50/40 to-sky-50/50 p-6 sm:p-7 lg:col-span-12 lg:grid-cols-12">
            <div className="flex items-start gap-4 lg:col-span-8">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-600 to-teal-500 text-white shadow-md shadow-emerald-600/25">
                <Award className="h-5 w-5" />
              </div>
              <div>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                  <ShieldCheck className="h-3.5 w-3.5" /> AN TOÀN HỌC ĐƯỜNG &amp; MINH BẠCH
                </span>
                <h3 className="mt-1.5 text-lg font-bold text-slate-900">
                  Cố vấn kiểm duyệt 3 bước, Hợp đồng 3 bên &amp; Ký quỹ an toàn
                </h3>
                <p className="mt-1 text-sm leading-relaxed text-slate-600">
                  Đặt 01 buổi học thử trước khi cam kết. Học phí ký quỹ chỉ giải ngân từng buổi sau
                  khi học sinh tự chứng minh hiểu bài qua Kiểm tra thử, kèm hệ thống nhắn tin ẩn SĐT
                  bảo vệ học sinh tuyệt đối.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2.5 lg:col-span-4 lg:justify-end">
              <Link href="/mentors" className="kio-btn-primary">
                <span>Tìm Cố vấn đã xác thực</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* ==================== 3. QUY TRÌNH 3 BƯỚC KHÉP KÍN — NHỊP WARM SAVANNA ==================== */}
      <section className="border-y-2 border-[#EFE0C9] bg-gradient-to-b from-[#FDF6EC] to-[#FCEAD2]/75 py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="kio-card-savanna p-6 sm:p-10">
            <div className="mx-auto flex max-w-2xl flex-col items-center text-center">
              <WildlifeMascot animal="giraffe" size={76} />
              <WoodenSignBadge className="mt-2">HÀNH TRÌNH TIẾN BỘ RÕ RÀNG</WoodenSignBadge>
              <h2 className="kio-h2 mt-3 text-[#522F1C]">Lộ trình tiến bộ 3 bước khép kín</h2>
              <p className="mx-auto mt-2.5 max-w-[54ch] text-base leading-relaxed text-slate-700">
                Không học dàn trải — tập trung xử lý đúng lỗ hổng kiến thức và đo lường kết quả thực
                chất sau từng buổi học.
              </p>
            </div>

            <div className="mt-9 grid gap-5 md:grid-cols-3">
              {[
                {
                  step: '01',
                  title: 'Chẩn đoán 3 trục lỗi',
                  desc: 'Làm đề luyện tập hoặc chụp bài làm sai để AI xác định rõ lỗ hổng Khái niệm, Thao tác hay Đọc hiểu.',
                  icon: Target,
                  bg: 'from-[#4F9A1F] to-[#3B7A14]',
                },
                {
                  step: '02',
                  title: 'Tự học nhóm / Cố vấn 1-1',
                  desc: 'Ghép đôi bạn học cùng lớp trên phòng Pomodoro hoặc học thử 1 buổi cùng Cố vấn đã xác thực 3 bước.',
                  icon: Users,
                  bg: 'from-sky-500 to-cyan-600',
                },
                {
                  step: '03',
                  title: 'Kiểm tra thử & Báo cáo Phụ huynh',
                  desc: 'Học sinh tự giải thích lại kiến thức để xác nhận đã thực hiểu, tự động gửi báo cáo tiến bộ về Cổng Phụ huynh.',
                  icon: TrendingUp,
                  bg: 'from-[#F59E0B] to-[#D97706]',
                },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.step}
                    className="flex flex-col items-center rounded-3xl border-2 border-[#EFE0C9] bg-[#FDF9F3] p-6 text-center"
                  >
                    <WoodenSignBadge className="kio-num">Bước {item.step}</WoodenSignBadge>
                    <div
                      className={`mt-3.5 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br ${item.bg} text-white shadow-md`}
                    >
                      <Icon className="h-5 w-5" />
                    </div>
                    <h3 className="mt-4 text-base font-extrabold text-slate-900">{item.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-slate-600">{item.desc}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* ==================== 4. BẢNG GIÁ THƯƠNG MẠI & COMBO 5 TÀI KHOẢN ==================== */}
      <section id="pricing" className="border-y border-slate-200/80 bg-white/90 py-16 backdrop-blur">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-extrabold text-amber-800 ring-1 ring-amber-200">
              <Crown className="h-3.5 w-3.5 text-amber-500" /> CHI PHÍ MINH BẠCH
            </span>
            <h2 className="kio-h2 mt-3">
              Gói học linh hoạt cho cá nhân &amp; nhóm 5 học sinh
            </h2>
            <p className="mx-auto mt-2.5 max-w-[54ch] text-base leading-relaxed text-slate-600">
              Bắt đầu miễn phí và nâng cấp bất cứ khi nào cần thêm lượt AI, tủ đồ Avatar hoặc đồng
              hành 1-1 cùng Cố vấn.
            </p>

            {/* Billing Cycle Switch */}
            <div className="mt-6 inline-flex items-center gap-1 rounded-2xl bg-slate-100 p-1.5 text-xs font-extrabold ring-1 ring-slate-200/80">
              <button
                type="button"
                onClick={() => setBillingCycle('monthly')}
                className={`rounded-xl px-4 py-2 transition ${
                  billingCycle === 'monthly'
                    ? 'bg-white text-indigo-700 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Thanh toán theo tháng
              </button>
              <button
                type="button"
                onClick={() => setBillingCycle('semester')}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 transition ${
                  billingCycle === 'semester'
                    ? 'bg-gradient-to-r from-[#4F9A1F] to-[#3B7A14] text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>Theo học kỳ</span>
                <span className="rounded-full bg-[#FDB827] px-2 py-0.5 text-[10px] font-extrabold text-[#3B2408]">
                  Tiết kiệm 20%
                </span>
              </button>
            </div>
          </div>

          {/* 3 Gói Cá Nhân */}
          <div className="mt-10 grid gap-6 md:grid-cols-3">
            {plans.map((plan) => {
              const isPlus = plan.code === 'PLUS';
              const isCurrent = user?.subscription?.plan_code === plan.code;
              const basePrice = Number(plan.monthly_price || 0);
              const displayPrice =
                billingCycle === 'semester' && basePrice > 0
                  ? Math.round(basePrice * 0.8)
                  : basePrice;

              return (
                <div
                  key={plan.id}
                  className={`flex flex-col justify-between rounded-3xl border-2 p-6 transition-all duration-200 hover:-translate-y-0.5 sm:p-7 ${
                    isPlus
                      ? 'border-meadow-500 bg-gradient-to-b from-meadow-50/90 via-white to-white shadow-kio-hover ring-4 ring-meadow-400/15'
                      : 'border-[#D4EBF7] bg-white shadow-kio-card'
                  }`}
                >
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-lg font-extrabold text-slate-900">{plan.name}</h3>
                      {isPlus && (
                        <span className="rounded-full bg-[#FDB827] px-3 py-1 text-[11px] font-extrabold text-[#3B2408] shadow-sm">
                          {plan.badge_text || 'Phổ biến nhất'}
                        </span>
                      )}
                    </div>
                    <div className="mt-3 flex items-baseline gap-1.5">
                      <span className="kio-num text-3xl font-extrabold text-slate-900">
                        {formatVnd(displayPrice)}
                      </span>
                      <span className="text-xs font-semibold text-slate-500">/tháng</span>
                    </div>
                    {billingCycle === 'semester' && basePrice > 0 && (
                      <p className="kio-num mt-1 text-xs font-semibold text-emerald-700">
                        Thanh toán {formatVnd(displayPrice * 4)} / học kỳ 4 tháng
                      </p>
                    )}

                    <div className="kio-num mt-4 inline-flex items-center gap-1.5 rounded-xl bg-indigo-50 px-3 py-1.5 text-xs font-extrabold text-indigo-800 ring-1 ring-indigo-100">
                      <BrainCircuit className="h-3.5 w-3.5 text-indigo-600" />
                      <span>{plan.daily_ai_limit} lượt AI / ngày</span>
                    </div>

                    <ul className="mt-5 space-y-3">
                      {(plan.features_json?.highlights || []).slice(0, 4).map((item, idx) => (
                        <li key={idx} className="flex items-start gap-2 text-xs leading-relaxed text-slate-700">
                          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <button
                    type="button"
                    disabled={subscribingCode === plan.code || isCurrent}
                    onClick={() => void handleSubscribe(plan.code, false)}
                    className={`mt-8 w-full rounded-2xl px-4 py-3 text-xs font-extrabold transition active:scale-[0.98] ${
                      isCurrent
                        ? 'cursor-default bg-emerald-100 text-emerald-800'
                        : isPlus
                          ? 'kio-btn-primary w-full py-3'
                          : 'bg-slate-900 text-white shadow-sm hover:bg-slate-800'
                    }`}
                  >
                    {isCurrent
                      ? 'Đang sử dụng'
                      : subscribingCode === plan.code
                        ? 'Đang kích hoạt...'
                        : plan.code === 'FREE'
                          ? 'Bắt đầu miễn phí'
                          : 'Nâng cấp ngay'}
                  </button>
                </div>
              );
            })}
          </div>

          {/* 2 Gói Combo Kết nối tri thức (5 tài khoản) — Khung Kem & Xanh đồng cỏ sang trọng */}
          {comboPlans.length > 0 && (
            <div className="mt-12 overflow-hidden rounded-[28px] border-2 border-[#EFC68E] bg-gradient-to-br from-[#FDF6EC] via-white to-[#F2FAEA] p-6 shadow-kio-savanna sm:p-8">
              <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
                <div>
                  <WoodenSignBadge icon={<Users className="h-3.5 w-3.5" />}>
                    COMBO KẾT NỐI TRI THỨC · 5 TÀI KHOẢN
                  </WoodenSignBadge>
                  <h3 className="mt-2.5 text-xl font-extrabold text-[#522F1C] sm:text-2xl">
                    Dành cho Gia đình &amp; Nhóm 5 học sinh
                  </h3>
                  <p className="mt-1 text-xs text-slate-600 sm:text-sm">
                    Chia sẻ trọn bộ đặc quyền Plus hoặc Pro cho tối đa 5 học sinh, quản lý suất linh
                    hoạt qua email hoặc mã mời nhóm.
                  </p>
                </div>
                <Link href="/billing/combo" className="kio-btn-wood">
                  <span>Quản lý / Nhập mã nhóm</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>

              <div className="mt-6 grid gap-6 md:grid-cols-2">
                {comboPlans.map((cPlan) => {
                  const isProCombo =
                    cPlan.effective_tier === 'PRO' || cPlan.code === 'COMBO_PRO_5';
                  const seats = Math.max(1, Number(cPlan.max_seats || 5));
                  const basePrice = Number(cPlan.monthly_price || 0);
                  const displayPrice =
                    billingCycle === 'semester' && basePrice > 0
                      ? Math.round(basePrice * 0.8)
                      : basePrice;
                  const perStudentPrice = Math.round(displayPrice / seats);
                  const badge =
                    cPlan.badge_text ||
                    cPlan.features_json?.badge ||
                    (isProCombo ? 'Mức ưu đãi nhóm lớn' : 'Tiết kiệm so với mua lẻ');

                  return (
                    <div
                      key={cPlan.id}
                      className={`relative flex flex-col justify-between rounded-3xl border-2 p-6 shadow-kio-hover transition-all duration-200 hover:-translate-y-0.5 sm:p-7 ${
                        isProCombo
                          ? 'border-[#EFC68E] bg-gradient-to-br from-[#1C3B10] via-[#284E14] to-[#4A2E14] text-white'
                          : 'border-meadow-300 bg-white text-slate-900'
                      }`}
                    >
                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-extrabold ${
                              isProCombo
                                ? 'bg-amber-400 text-slate-950'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            <Sparkles className="h-3 w-3" /> {badge}
                          </span>
                          <span
                            className={`kio-num rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${
                              isProCombo
                                ? 'bg-white/15 text-sky-200'
                                : 'bg-indigo-100 text-indigo-800'
                            }`}
                          >
                            Tối đa {seats} học sinh
                          </span>
                        </div>

                        <h4 className="mt-3 text-xl font-extrabold">{cPlan.name}</h4>

                        <div className="mt-3 flex flex-wrap items-baseline gap-2">
                          <span className="kio-num text-3xl font-extrabold">
                            {formatVnd(displayPrice)}
                          </span>
                          <span
                            className={`text-xs font-semibold ${
                              isProCombo ? 'text-indigo-200' : 'text-slate-500'
                            }`}
                          >
                            / tháng
                          </span>
                          <span
                            className={`kio-num rounded-xl px-2.5 py-0.5 text-xs font-extrabold ${
                              isProCombo
                                ? 'bg-amber-400/20 text-amber-200'
                                : 'bg-sky-50 text-sky-800 ring-1 ring-sky-200/70'
                            }`}
                          >
                            ~{formatVnd(perStudentPrice)} / học sinh / tháng
                          </span>
                        </div>

                        {billingCycle === 'semester' && basePrice > 0 && (
                          <p
                            className={`kio-num mt-1 text-xs font-semibold ${
                              isProCombo ? 'text-emerald-300' : 'text-emerald-700'
                            }`}
                          >
                            Thanh toán {formatVnd(displayPrice * 4)} / học kỳ 4 tháng (tiết kiệm
                            20%)
                          </p>
                        )}

                        <div
                          className={`kio-num mt-4 inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-extrabold ${
                            isProCombo
                              ? 'bg-white/10 text-amber-200 ring-1 ring-white/15'
                              : 'bg-indigo-50 text-indigo-800 ring-1 ring-indigo-100'
                          }`}
                        >
                          <BrainCircuit className="h-3.5 w-3.5" />
                          <span>
                            {cPlan.daily_ai_limit} lượt AI/ngày cho từng thành viên (Bậc{' '}
                            {cPlan.effective_tier || (isProCombo ? 'PRO' : 'PLUS')})
                          </span>
                        </div>

                        <ul className="mt-5 space-y-2.5">
                          {(cPlan.features_json?.highlights || []).map((item, idx) => (
                            <li
                              key={idx}
                              className={`flex items-start gap-2 text-xs leading-relaxed ${
                                isProCombo ? 'text-indigo-100' : 'text-slate-700'
                              }`}
                            >
                              <CheckCircle2
                                className={`mt-0.5 h-4 w-4 shrink-0 ${
                                  isProCombo ? 'text-amber-400' : 'text-emerald-600'
                                }`}
                              />
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <button
                        type="button"
                        disabled={subscribingCode === cPlan.code}
                        onClick={() => {
                          if (!user) {
                            router.push('/auth?tab=register');
                            return;
                          }
                          setPendingComboPlan(cPlan);
                        }}
                        className={`mt-7 w-full py-3.5 ${
                          isProCombo ? 'kio-btn-amber' : 'kio-btn-primary'
                        }`}
                      >
                        <span>
                          {subscribingCode === cPlan.code
                            ? 'Đang kích hoạt Combo...'
                            : 'Đăng ký Combo ngay'}
                        </span>
                        <ArrowRight className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </section>

      <ConfirmModal
        open={Boolean(pendingComboPlan)}
        title={`Đăng ký ${pendingComboPlan?.name || 'Gói Combo'}?`}
        description={
          pendingComboPlan
            ? `Gói cấp quyền bậc ${pendingComboPlan.effective_tier || 'PLUS'} (${pendingComboPlan.daily_ai_limit} lượt AI/ngày/tài khoản) cho tối đa ${pendingComboPlan.max_seats || 5} học sinh. Sau khi xác nhận, bạn sẽ được chuyển ngay tới trang thiết lập 5 thành viên và lấy mã mời nhóm.`
            : ''
        }
        confirmText="Xác nhận kích hoạt Combo"
        loading={Boolean(subscribingCode)}
        onConfirm={() => {
          if (pendingComboPlan) void handleSubscribe(pendingComboPlan.code, true);
        }}
        onCancel={() => setPendingComboPlan(null)}
      />

      {/* ==================== 5. FAQ ACCORDION ==================== */}
      <section className="mx-auto max-w-4xl px-4 py-16 sm:px-6">
        <div className="text-center">
          <h2 className="kio-h2">Câu hỏi thường gặp</h2>
          <p className="mx-auto mt-2.5 max-w-[54ch] text-base leading-relaxed text-slate-600">
            Giải đáp nhanh dành cho Phụ huynh và Học sinh trước khi bắt đầu.
          </p>
        </div>

        <div className="mt-8 space-y-3">
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div
                key={idx}
                className={`overflow-hidden rounded-2xl border bg-white transition ${
                  isOpen
                    ? 'border-indigo-200 shadow-kio-card'
                    : 'border-slate-200/80 shadow-kio-sm hover:border-slate-300'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                  className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-extrabold text-slate-900"
                >
                  <span>{item.q}</span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 ${
                      isOpen ? 'rotate-180 text-indigo-600' : ''
                    }`}
                  />
                </button>
                {isOpen && (
                  <div className="animate-fade-in-up border-t border-slate-100 bg-slate-50/50 px-5 py-4 text-sm leading-relaxed text-slate-600">
                    {item.a}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* ==================== 6. SAVANNA COMMERCIAL FOOTER (CẢM HỨNG 12.JPG) ==================== */}
      <footer className="relative overflow-hidden border-t-2 border-[#EFC68E] text-slate-800">
        <SavannaBackdrop />

        <div className="relative mx-auto max-w-7xl px-4 pb-16 pt-12 sm:px-6">
          {/* Dải chào ấm áp với bạn Lạc đà & Hươu sao (hoàn toàn không che chữ) */}
          <div className="mb-10 flex flex-col items-center justify-between gap-4 rounded-3xl border-2 border-[#EFE0C9] bg-white/90 px-6 py-5 shadow-kio-savanna backdrop-blur-sm sm:flex-row">
            <div className="flex items-center gap-3.5">
              <WildlifeMascot animal="camel" size={66} />
              <div>
                <div className="font-display text-lg font-extrabold text-[#522F1C] sm:text-xl">
                  Đồng hành bền bỉ trên hành trình tri thức lớp 6–12
                </div>
                <p className="text-xs font-medium text-slate-600 sm:text-sm">
                  Tự học có bạn, kiểm chứng hiểu bài thực chất và gắn kết chặt chẽ cùng Phụ huynh.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <WildlifeMascot animal="deer" size={62} className="hidden md:block" />
              <Link href={user ? getRoleHomePath(user.role) : '/auth?tab=register'} className="kio-btn-primary shrink-0">
                <span>{user ? 'Vào học ngay' : 'Bắt đầu miễn phí'}</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>

          <div className="grid gap-10 rounded-3xl border-2 border-[#EFE0C9] bg-white/90 p-7 shadow-kio-savanna backdrop-blur-sm sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-3.5">
              <div className="flex items-center gap-2.5 text-[#522F1C]">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white p-0.5 shadow-sm ring-2 ring-[#EFC68E]">
                  <Image
                    src="/logo.png"
                    alt="KIOSTUDY Logo"
                    width={40}
                    height={40}
                    className="h-full w-full object-contain"
                  />
                </div>
                <span className="font-display text-xl font-extrabold tracking-tight text-meadow-700">
                  KIOSTUDY
                </span>
              </div>
              <p className="text-xs leading-relaxed text-slate-600">
                Nền tảng học tập thông minh kết nối bạn học, AI định hướng tư duy và đội ngũ Cố vấn
                kiểm duyệt 3 bước dành cho học sinh lớp 6–12.
              </p>
              <div className="flex items-center gap-2 text-xs font-semibold text-[#6B3E26]">
                <Mail className="h-4 w-4 text-meadow-600" />
                <span>hotro@kiostudy.vn</span>
              </div>
            </div>

            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#522F1C]">
                Sản phẩm
              </h3>
              <ul className="mt-3.5 space-y-2.5 text-xs font-medium text-slate-600">
                <li>
                  <Link href="/curriculum" className="transition hover:text-meadow-700">
                    Kho đề GDPT 2018 (6–12)
                  </Link>
                </li>
                <li>
                  <Link href="/ai-studio" className="transition hover:text-meadow-700">
                    Trợ lý AI &amp; Flashcard 3D
                  </Link>
                </li>
                <li>
                  <Link href="/arena" className="transition hover:text-meadow-700">
                    Đấu trường Public Quiz 5 bậc
                  </Link>
                </li>
                <li>
                  <Link href="/social" className="transition hover:text-meadow-700">
                    Matching 1:1 &amp; Pomodoro
                  </Link>
                </li>
                <li>
                  <Link href="/mentors" className="transition hover:text-meadow-700">
                    Cố vấn kiểm duyệt 3 bước
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#522F1C]">
                Hỗ trợ
              </h3>
              <ul className="mt-3.5 space-y-2.5 text-xs font-medium text-slate-600">
                <li>
                  <Link href="/parent" className="transition hover:text-meadow-700">
                    Cổng Phụ huynh đồng hành
                  </Link>
                </li>
                <li>
                  <Link href="/billing/combo" className="transition hover:text-meadow-700">
                    Combo Kết nối tri thức (5 HS)
                  </Link>
                </li>
                <li>
                  <Link href="/mentor-portal" className="transition hover:text-meadow-700">
                    Trở thành Cố vấn KIOSTUDY
                  </Link>
                </li>
                <li>
                  <Link href="/#pricing" className="transition hover:text-meadow-700">
                    Bảng giá &amp; Gói học
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#522F1C]">
                Pháp lý
              </h3>
              <ul className="mt-3.5 space-y-2.5 text-xs font-medium text-slate-600">
                <li>
                  <Link href="/auth" className="transition hover:text-meadow-700">
                    Điều khoản sử dụng
                  </Link>
                </li>
                <li>
                  <Link href="/auth" className="transition hover:text-meadow-700">
                    Chính sách bảo mật
                  </Link>
                </li>
                <li>
                  <Link href="/auth" className="transition hover:text-meadow-700">
                    Quy chuẩn An toàn học đường
                  </Link>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-8 flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-white/75 px-5 py-3 text-xs font-semibold text-[#6B3E26] backdrop-blur-sm">
            <span>© 2026 KIOSTUDY. Bản quyền được bảo lưu.</span>
            <span className="inline-flex items-center gap-1.5 text-meadow-800">
              <BookOpen className="h-3.5 w-3.5 text-meadow-600" />
              Học tập có khó, có bạn đây
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
