'use client';

import React, { useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  Award,
  BrainCircuit,
  CheckCircle2,
  ChevronDown,
  Clock,
  Flame,
  Mail,
  ShieldCheck,
  Sparkles,
  Swords,
  Trophy,
  Users,
} from 'lucide-react';
import { apiFetch, ApiError, formatVnd } from '@/lib/api';
import { getRoleHomePath, useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/ToastProvider';
import ConfirmModal from '@/components/ui/ConfirmModal';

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
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'semester'>('monthly');
  const [subscribingCode, setSubscribingCode] = useState<string | null>(null);
  const [pendingComboPlan, setPendingComboPlan] = useState<BillingPlan | null>(null);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  useEffect(() => {
    async function loadPlans() {
      try {
        const res = await apiFetch<{ plans?: BillingPlan[] }>('/api/billing/plans', {
          skipAuth: true,
        });
        if (Array.isArray(res.plans)) {
          const active = res.plans.filter((p) => p.is_active);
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
                p.plan_group === 'COMBO' ||
                ['COMBO_PLUS_5', 'COMBO_PRO_5'].includes(p.code)
            )
          );
        }
      } catch {
        // Keep clean fallback UI if API temporarily unreachable
      }
    }
    void loadPlans();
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
    <div className="min-h-screen bg-[#ECF8FF]">
      {/* Hero Section — Nền sao pastel đồng bộ logo chú voi KIOSTUDY */}
      <section className="bg-kio-sparkles relative overflow-hidden border-b border-sky-200/80 text-slate-900">
        <div className="relative mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:py-24">
          <div className="grid items-center gap-12 lg:grid-cols-12">
            <div className="space-y-6 lg:col-span-7">
              <div className="inline-flex items-center gap-2 rounded-full border border-sky-200 bg-white/85 px-3.5 py-1.5 text-xs font-bold text-indigo-700 shadow-sm backdrop-blur-sm">
                <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                <span>Nền tảng học tập thông minh chuẩn GDPT 2018 · Lớp 6–12</span>
              </div>

              <h1 className="text-4xl font-extrabold leading-tight tracking-tight text-slate-900 sm:text-5xl lg:text-6xl">
                Học tập có khó,{' '}
                <span className="bg-gradient-to-r from-indigo-600 to-sky-600 bg-clip-text text-transparent">
                  có bạn đây
                </span>
              </h1>

              <p className="max-w-xl text-base leading-relaxed text-slate-700 sm:text-lg">
                Kết nối bạn học cùng mục tiêu, chẩn đoán chính xác lỗ hổng kiến thức bằng AI và
                đồng hành cùng đội ngũ Cố vấn đã kiểm duyệt 3 bước.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <Link
                  href={user ? getRoleHomePath(user.role) : '/auth?tab=register'}
                  className="inline-flex items-center gap-2 rounded-2xl bg-indigo-600 px-6 py-3.5 text-sm font-extrabold text-white shadow-lg shadow-indigo-500/25 transition hover:bg-indigo-700"
                >
                  <span>{user ? 'Vào không gian học tập' : 'Bắt đầu học miễn phí'}</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  href={user?.role === 'PARENT' ? '/parent' : '/auth?role=PARENT'}
                  className="inline-flex items-center gap-2 rounded-2xl border border-sky-200 bg-white/90 px-6 py-3.5 text-sm font-bold text-slate-800 shadow-sm backdrop-blur transition hover:bg-white"
                >
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  <span>Dành cho Phụ huynh</span>
                </Link>
              </div>
            </div>

            {/* Study Workspace Preview Card */}
            <div className="lg:col-span-5">
              <div className="rounded-3xl border border-sky-200/80 bg-white/90 p-6 shadow-xl shadow-sky-900/5 backdrop-blur-md">
                <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-400 text-slate-950">
                      <Clock className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="text-xs font-extrabold text-slate-900">Phòng Pomodoro Toán 10</div>
                      <div className="text-[11px] text-slate-500">Đang tập trung · 25:00</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-extrabold text-amber-800">
                      <Flame className="h-3.5 w-3.5 text-amber-600" /> 7 ngày
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2.5 py-1 text-[11px] font-extrabold text-indigo-800">
                      <Trophy className="h-3.5 w-3.5 text-indigo-600" /> 1.250 XP
                    </span>
                  </div>
                </div>

                <div className="mt-4 space-y-3">
                  <div className="text-xs font-bold text-slate-700">
                    Bản đồ chẩn đoán 3 trục kiến thức
                  </div>
                  {[
                    { label: 'Khái niệm & Định lý', pct: 45, color: 'bg-indigo-600' },
                    { label: 'Thao tác biến đổi', pct: 35, color: 'bg-sky-500' },
                    { label: 'Đọc hiểu đề bài', pct: 20, color: 'bg-amber-500' },
                  ].map((b) => (
                    <div key={b.label}>
                      <div className="mb-1 flex justify-between text-[11px] font-semibold text-slate-600">
                        <span>{b.label}</span>
                        <span className="font-extrabold text-slate-900">{b.pct}%</span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                        <div className={`h-full rounded-full ${b.color}`} style={{ width: `${b.pct}%` }} />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="mt-5 flex items-center justify-between rounded-2xl bg-emerald-50 px-4 py-3 text-xs ring-1 ring-emerald-200/80">
                  <span className="font-semibold text-emerald-900">Điểm Kiểm tra thử</span>
                  <span className="rounded-full bg-emerald-500 px-2.5 py-0.5 font-extrabold text-white">
                    88 / 100 · Đạt chuẩn
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 4 Core Features */}
      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6">
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
            Mọi công cụ để học sinh tự tin bứt phá
          </h2>
          <p className="mt-2 text-sm text-slate-600 sm:text-base">
            Học chủ động cùng bạn bè, sửa đúng chỗ sai và luôn có Phụ huynh, Cố vấn đồng hành.
          </p>
        </div>

        <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              icon: Users,
              color: 'bg-indigo-100 text-indigo-600',
              title: 'Bạn học 1:1 & Pomodoro',
              desc: 'Ghép đôi bạn học cùng khối lớp bù trừ điểm mạnh, giữ nhịp tập trung 25/5 và theo dõi mục tiêu chéo.',
            },
            {
              icon: BrainCircuit,
              color: 'bg-sky-100 text-sky-600',
              title: 'AI Chẩn đoán & Flashcard',
              desc: 'Chỉ rõ lỗi Khái niệm – Thao tác – Đọc hiểu, tự tạo thẻ ôn tập 3D và gợi mở tư duy từng bước.',
            },
            {
              icon: Swords,
              color: 'bg-amber-100 text-amber-600',
              title: 'Đấu trường Quiz tốc độ',
              desc: 'Ôn luyện đề lớp 6–12 qua các trận thi đấu thời gian thực, tích điểm XP và mở khóa Avatar cá tính.',
            },
            {
              icon: Award,
              color: 'bg-emerald-100 text-emerald-600',
              title: 'Cố vấn kiểm duyệt 3 bước',
              desc: 'Học thử 1 buổi, ký Hợp đồng 3 bên minh bạch và báo cáo tiến độ định kỳ trực tiếp tới Phụ huynh.',
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm transition hover:-translate-y-1 hover:shadow-md"
              >
                <div className={`flex h-12 w-12 items-center justify-center rounded-2xl ${item.color}`}>
                  <Icon className="h-6 w-6" />
                </div>
                <h3 className="mt-4 text-base font-extrabold text-slate-900">{item.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">{item.desc}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Freemium Pricing with Monthly / Semester (-20%) Toggle */}
      <section id="pricing" className="border-y border-slate-200 bg-white py-16">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
              Gói học linh hoạt cho mọi mục tiêu
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              Bắt đầu hoàn toàn miễn phí và nâng cấp bất cứ khi nào cần thêm lượt AI hoặc đồng hành
              cùng Cố vấn.
            </p>

            {/* Billing Cycle Switch */}
            <div className="mt-6 inline-flex items-center gap-1 rounded-2xl bg-slate-100 p-1.5 text-xs font-extrabold">
              <button
                type="button"
                onClick={() => setBillingCycle('monthly')}
                className={`rounded-xl px-4 py-2 transition ${
                  billingCycle === 'monthly'
                    ? 'bg-white text-indigo-700 shadow-sm'
                    : 'text-slate-600'
                }`}
              >
                Thanh toán theo tháng
              </button>
              <button
                type="button"
                onClick={() => setBillingCycle('semester')}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 transition ${
                  billingCycle === 'semester'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-600'
                }`}
              >
                <span>Theo học kỳ</span>
                <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-extrabold text-slate-950">
                  Tiết kiệm 20%
                </span>
              </button>
            </div>
          </div>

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
                  className={`relative flex flex-col justify-between rounded-3xl border p-7 transition ${
                    isPlus
                      ? 'border-indigo-600 bg-indigo-50/40 shadow-xl ring-2 ring-indigo-600/20'
                      : 'border-slate-200 bg-white shadow-sm'
                  }`}
                >
                  {isPlus && (
                    <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-indigo-600 px-3.5 py-1 text-[11px] font-extrabold text-white shadow-sm">
                      Phổ biến nhất
                    </span>
                  )}

                  <div>
                    <h3 className="text-lg font-extrabold text-slate-900">{plan.name}</h3>
                    <div className="mt-3 flex items-baseline gap-1.5">
                      <span className="text-3xl font-extrabold text-slate-900">
                        {formatVnd(displayPrice)}
                      </span>
                      <span className="text-xs font-semibold text-slate-500">/tháng</span>
                    </div>
                    {billingCycle === 'semester' && basePrice > 0 && (
                      <p className="mt-1 text-xs font-semibold text-emerald-700">
                        Thanh toán {formatVnd(displayPrice * 4)} / học kỳ 4 tháng
                      </p>
                    )}

                    <div className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-indigo-100/80 px-3 py-1.5 text-xs font-extrabold text-indigo-800">
                      <BrainCircuit className="h-3.5 w-3.5 text-indigo-600" />
                      <span>{plan.daily_ai_limit} lượt AI / ngày</span>
                    </div>

                    <ul className="mt-5 space-y-3">
                      {(plan.features_json?.highlights || []).slice(0, 4).map((item, idx) => (
                        <li key={idx} className="flex items-start gap-2 text-xs text-slate-700">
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
                      className={`mt-8 w-full rounded-2xl px-4 py-3 text-xs font-extrabold transition ${
                        isCurrent
                          ? 'cursor-default bg-emerald-100 text-emerald-800'
                          : isPlus
                            ? 'bg-indigo-600 text-white shadow-md hover:bg-indigo-700'
                            : 'bg-slate-900 text-white hover:bg-slate-800'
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

            {/* Khu vực nổi bật: Combo Kết nối tri thức (Dành cho Gia đình & Nhóm 5 học sinh) */}
            {comboPlans.length > 0 && (
              <div className="mt-14 rounded-3xl border border-indigo-200/80 bg-gradient-to-br from-indigo-50/90 via-sky-50/70 to-amber-50/60 p-6 shadow-sm sm:p-8">
                <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
                  <div>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-600 px-3 py-1 text-[11px] font-extrabold text-white">
                      <Users className="h-3.5 w-3.5" /> COMBO KẾT NỐI TRI THỨC · 5 TÀI KHOẢN
                    </span>
                    <h3 className="mt-2 text-xl font-extrabold text-slate-900 sm:text-2xl">
                      Dành cho Gia đình &amp; Nhóm 5 học sinh
                    </h3>
                    <p className="mt-1 text-xs text-slate-600 sm:text-sm">
                      Chia sẻ trọn bộ đặc quyền Plus hoặc Pro cho tối đa 5 học sinh, quản lý suất
                      linh hoạt qua email hoặc mã mời nhóm.
                    </p>
                  </div>
                  <Link
                    href="/billing/combo"
                    className="inline-flex items-center gap-1.5 rounded-2xl border border-indigo-200 bg-white px-4 py-2 text-xs font-extrabold text-indigo-700 shadow-sm hover:bg-indigo-50"
                  >
                    <span>Quản lý / Nhập mã nhóm</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>

                <div className="mt-6 grid gap-6 md:grid-cols-2">
                  {comboPlans.map((cPlan) => {
                    const isProCombo = cPlan.effective_tier === 'PRO' || cPlan.code === 'COMBO_PRO_5';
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
                        className={`relative flex flex-col justify-between rounded-3xl border p-6 shadow-md transition hover:-translate-y-0.5 sm:p-7 ${
                          isProCombo
                            ? 'border-amber-400 bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white'
                            : 'border-indigo-300 bg-white text-slate-900'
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
                              className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${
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
                            <span className="text-3xl font-extrabold">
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
                              className={`rounded-xl px-2.5 py-0.5 text-xs font-extrabold ${
                                isProCombo
                                  ? 'bg-amber-400/20 text-amber-200'
                                  : 'bg-sky-50 text-sky-800'
                              }`}
                            >
                              ~{formatVnd(perStudentPrice)} / học sinh / tháng
                            </span>
                          </div>

                          {billingCycle === 'semester' && basePrice > 0 && (
                            <p
                              className={`mt-1 text-xs font-semibold ${
                                isProCombo ? 'text-emerald-300' : 'text-emerald-700'
                              }`}
                            >
                              Thanh toán {formatVnd(displayPrice * 4)} / học kỳ 4 tháng (tiết kiệm
                              20%)
                            </p>
                          )}

                          <div
                            className={`mt-4 inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-extrabold ${
                              isProCombo
                                ? 'bg-white/10 text-amber-200 ring-1 ring-white/15'
                                : 'bg-indigo-50 text-indigo-800'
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
                          className={`mt-7 inline-flex w-full items-center justify-center gap-2 rounded-2xl px-5 py-3.5 text-xs font-extrabold shadow-md transition ${
                            isProCombo
                              ? 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                              : 'bg-indigo-600 text-white hover:bg-indigo-700'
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

      {/* FAQ Accordion */}
      <section className="mx-auto max-w-4xl px-4 py-16 sm:px-6">
        <div className="text-center">
          <h2 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
            Câu hỏi thường gặp
          </h2>
          <p className="mt-2 text-sm text-slate-600">
            Giải đáp nhanh dành cho Phụ huynh và Học sinh trước khi bắt đầu.
          </p>
        </div>

        <div className="mt-8 space-y-3">
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div
                key={idx}
                className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
              >
                <button
                  type="button"
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                  className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-extrabold text-slate-900"
                >
                  <span>{item.q}</span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${
                      isOpen ? 'rotate-180 text-indigo-600' : ''
                    }`}
                  />
                </button>
                {isOpen && (
                  <div className="border-t border-slate-100 px-5 py-4 text-sm leading-relaxed text-slate-600">
                    {item.a}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Commercial Footer */}
      <footer className="border-t border-slate-200 bg-slate-900 py-14 text-slate-300">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-3">
              <div className="flex items-center gap-2.5 text-white">
                <Image
                  src="/logo.png"
                  alt="KIOSTUDY Logo"
                  width={36}
                  height={36}
                  className="h-9 w-9 rounded-xl bg-white p-0.5 object-contain shadow-sm ring-1 ring-white/20"
                />
                <span className="text-lg font-extrabold">KIOSTUDY</span>
              </div>
              <p className="text-xs leading-relaxed text-slate-400">
                Nền tảng học tập thông minh kết nối bạn học, AI định hướng tư duy và đội ngũ Cố vấn
                kiểm duyệt 3 bước dành cho học sinh lớp 6–12.
              </p>
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <Mail className="h-4 w-4 text-indigo-400" />
                <span>hotro@kiostudy.vn</span>
              </div>
            </div>

            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                Sản phẩm
              </h3>
              <ul className="mt-3 space-y-2 text-xs text-slate-400">
                <li>
                  <Link href="/curriculum" className="hover:text-white">
                    Kho đề GDPT 2018 (6–12)
                  </Link>
                </li>
                <li>
                  <Link href="/ai-studio" className="hover:text-white">
                    Trợ lý AI &amp; Flashcard 3D
                  </Link>
                </li>
                <li>
                  <Link href="/social" className="hover:text-white">
                    Matching 1:1 &amp; Pomodoro
                  </Link>
                </li>
                <li>
                  <Link href="/mentors" className="hover:text-white">
                    Cố vấn kiểm duyệt 3 bước
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">Hỗ trợ</h3>
              <ul className="mt-3 space-y-2 text-xs text-slate-400">
                <li>
                  <Link href="/parent" className="hover:text-white">
                    Cổng Phụ huynh đồng hành
                  </Link>
                </li>
                <li>
                  <Link href="/mentor-portal" className="hover:text-white">
                    Trở thành Cố vấn KIOSTUDY
                  </Link>
                </li>
                <li>
                  <Link href="/#pricing" className="hover:text-white">
                    Bảng giá &amp; Gói học
                  </Link>
                </li>
                <li>
                  <a href="mailto:hotro@kiostudy.vn" className="hover:text-white">
                    Trung tâm trợ giúp
                  </a>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">Pháp lý</h3>
              <ul className="mt-3 space-y-2 text-xs text-slate-400">
                <li>
                  <Link href="/auth" className="hover:text-white">
                    Điều khoản sử dụng
                  </Link>
                </li>
                <li>
                  <Link href="/auth" className="hover:text-white">
                    Chính sách bảo mật
                  </Link>
                </li>
                <li>
                  <Link href="/mentors" className="hover:text-white">
                    Quy tắc An toàn học đường
                  </Link>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-10 border-t border-slate-800 pt-6 text-center text-xs text-slate-500">
            © 2026 KIOSTUDY. Bảo lưu mọi quyền.
          </div>
        </div>
      </footer>
    </div>
  );
}
