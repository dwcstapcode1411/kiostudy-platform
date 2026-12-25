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
  Star,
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
  OceanSectionBackdrop,
  SavannaBackdrop,
  SavannaCommunityBackdrop,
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

interface FeaturedMentor {
  user_id: number;
  full_name: string;
  school_name: string | null;
  mentor_type: 'HSG' | 'UNIVERSITY_STUDENT' | 'TEACHER' | string;
  bio: string | null;
  subjects_json: string[] | null;
  hourly_rate: string | number;
  rating_avg: string | number;
}

const MENTOR_TYPE_VI: Record<string, string> = {
  TEACHER: 'Giáo viên',
  UNIVERSITY_STUDENT: 'Sinh viên giỏi',
  HSG: 'Học sinh giỏi / Cựu HSG',
};

const SUBJECT_TAG_VI: Record<string, string> = {
  TOAN: 'Toán học',
  VAT_LI: 'Vật lí',
  HOA_HOC: 'Hóa học',
  TIENG_ANH: 'Tiếng Anh',
  NGU_VAN: 'Ngữ văn',
  SINH_HOC: 'Sinh học',
  KHTN: 'KHTN',
};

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
  const [featuredMentors, setFeaturedMentors] = useState<FeaturedMentor[]>([]);
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'semester'>('monthly');
  const [subscribingCode, setSubscribingCode] = useState<string | null>(null);
  const [pendingComboPlan, setPendingComboPlan] = useState<BillingPlan | null>(null);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  useEffect(() => {
    async function loadData() {
      try {
        const [plansRes, ovRes, mentorsRes] = await Promise.all([
          apiFetch<{ plans?: BillingPlan[] }>('/api/billing/plans', { skipAuth: true }),
          apiFetch<{ stats?: CatalogStats }>('/api/catalog/overview', { skipAuth: true }).catch(
            () => ({ stats: {} })
          ),
          apiFetch<{ mentors?: FeaturedMentor[] }>('/api/mentors', { skipAuth: true }).catch(
            () => ({ mentors: [] })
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
        if (Array.isArray(mentorsRes?.mentors)) {
          setFeaturedMentors(mentorsRes.mentors.slice(0, 3));
        }
      } catch {
        // Keep graceful fallback UI
      }
    }
    void loadData();
  }, []);

  async function handleSubscribe(planCode: string, isCombo = false) {
    if (!user) {
      router.push('/auth?mode=register');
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

              <h1 className="kio-title-sticker text-4xl font-extrabold leading-[1.1] tracking-[-0.01em] sm:text-5xl lg:text-[58px]">
                <span className="block">Học tập có khó,</span>
                <span className="block whitespace-nowrap text-[#468216]">có bạn đây</span>
              </h1>

              <p className="max-w-[54ch] rounded-2xl bg-white/75 px-4 py-3 text-base leading-relaxed text-slate-800 shadow-kio-sm backdrop-blur-sm sm:text-[17px]">
                Nền tảng học tập thông minh kết nối bạn học 1:1, AI chẩn đoán chính xác 3 trục lỗ
                hổng kiến thức, đấu trường Quiz 5 bậc hạng và Cố vấn kiểm duyệt 3 bước đồng hành
                cùng Phụ huynh.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  href={user ? getRoleHomePath(user.role) : '/auth?mode=register'}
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
              <div className="mx-auto max-w-lg rounded-[28px] border-2 border-[#C3E6F8] bg-white p-5 shadow-kio-hover sm:p-6">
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

      {/* ==================== 2. ĐẠI DƯƠNG TRI THỨC — VÌ SAO HỌC SINH HAY HỔNG KIẾN THỨC? (3.JPG & 4.JPG) ==================== */}
      <section className="relative overflow-hidden border-b-2 border-[#BFE8F7] py-16 lg:py-20">
        <OceanSectionBackdrop />

        <div className="relative mx-auto max-w-7xl px-4 sm:px-6">
          <div className="grid items-center gap-10 lg:grid-cols-12">
            {/* Cột trái: Tiêu đề Ocean + Minh họa Cá voi xanh, Kỳ lân biển & Hải cẩu (0px đè chữ) */}
            <div className="space-y-5 lg:col-span-5">
              <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#93E2FA] bg-white/95 px-3.5 py-1 text-xs font-extrabold text-[#1B3142] shadow-kio-sm">
                <BrainCircuit className="h-3.5 w-3.5 text-[#0284C7]" /> ĐẠI DƯƠNG TRI THỨC · AI X-QUANG
              </span>
              <h2 className="kio-title-sticker-ocean text-3xl font-extrabold leading-tight sm:text-4xl">
                Vì sao học sinh hay hổng kiến thức?
              </h2>
              <p className="max-w-[46ch] rounded-2xl bg-white/80 px-4 py-3 text-sm leading-relaxed text-[#1B3142] shadow-kio-sm backdrop-blur-sm sm:text-base">
                Làm nhiều bài tập nhưng vẫn sai lặp lại vì không biết mình đang đứt gãy ở khâu nào.
                KIOSTUDY dùng AI Socratic soi rõ gốc rễ thay vì đưa đáp án chép sẵn.
              </p>

              {!user && (
                <div>
                  <Link href="/auth?mode=register" className="kio-btn-primary px-5 py-2.5 text-sm">
                    <span>Đăng ký miễn phí để trải nghiệm AI</span>
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </div>
              )}

              {/* Khu vực minh họa tách biệt hoàn toàn với chữ */}
              <div className="flex items-end justify-around rounded-[28px] border-2 border-[#BFE8F7] bg-white/75 px-4 py-4 shadow-kio-ocean backdrop-blur-sm">
                <WildlifeMascot animal="whale" size={108} />
                <WildlifeMascot animal="narwhal" size={96} />
                <WildlifeMascot animal="seal" size={72} className="hidden sm:block" />
              </div>
            </div>

            {/* Cột phải: 3 Thẻ Trắng bo lớn + 1 Thẻ Xanh Navy đậm (#1B3142) làm Contrast Anchor */}
            <div className="grid gap-4 sm:grid-cols-2 lg:col-span-7">
              <div className="kio-card-ocean flex flex-col justify-between p-6 transition-all duration-200 ease-out hover:-translate-y-0.5">
                <div>
                  <span className="inline-flex rounded-full bg-ocean-100 px-3 py-1 text-[11px] font-extrabold text-[#1B3142]">
                    Trục 01 · Nền tảng
                  </span>
                  <h3 className="mt-3 text-base font-extrabold text-[#1B3142]">
                    Hổng Khái niệm &amp; Định lý
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                    Thuộc công thức máy móc nhưng chưa hiểu bản chất và điều kiện áp dụng nên gặp
                    bài biến đổi nhẹ là khựng lại.
                  </p>
                </div>
                {user && (
                  <Link href="/ai-studio" className="mt-4 inline-flex items-center gap-1 text-xs font-extrabold text-[#0284C7] hover:text-[#1B3142]">
                    <span>Quét lỗ hổng khái niệm</span>
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                )}
              </div>

              <div className="kio-card-ocean flex flex-col justify-between p-6 transition-all duration-200 ease-out hover:-translate-y-0.5">
                <div>
                  <span className="inline-flex rounded-full bg-sky-100 px-3 py-1 text-[11px] font-extrabold text-sky-900">
                    Trục 02 · Kỹ năng
                  </span>
                  <h3 className="mt-3 text-base font-extrabold text-[#1B3142]">
                    Lỗi Thao tác &amp; Biến đổi
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                    Nhầm dấu, quên điều kiện xác định hoặc biến đổi đại số thiếu bước khiến mất điểm
                    đáng tiếc trong phòng thi.
                  </p>
                </div>
                {user && (
                  <Link href="/curriculum" className="mt-4 inline-flex items-center gap-1 text-xs font-extrabold text-[#0284C7] hover:text-[#1B3142]">
                    <span>Luyện đề GDPT 2018</span>
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                )}
              </div>

              <div className="kio-card-ocean flex flex-col justify-between p-6 transition-all duration-200 ease-out hover:-translate-y-0.5">
                <div>
                  <span className="inline-flex rounded-full bg-[#FFF4D6] px-3 py-1 text-[11px] font-extrabold text-[#8A5634]">
                    Trục 03 · Tư duy đề
                  </span>
                  <h3 className="mt-3 text-base font-extrabold text-[#1B3142]">
                    Lỗi Đọc hiểu yêu cầu bài toán
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                    Bỏ sót dữ kiện ẩn hoặc trả lời lệch trọng tâm với dạng câu hỏi Đúng/Sai và Trả
                    lời ngắn mới của kỳ thi THPT.
                  </p>
                </div>
                {user && (
                  <Link href="/ai-studio?tab=socratic" className="mt-4 inline-flex items-center gap-1 text-xs font-extrabold text-[#0284C7] hover:text-[#1B3142]">
                    <span>Thử Trợ lý Socratic</span>
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                )}
              </div>

              {/* Thẻ Contrast Anchor Nền Navy Sâu #1B3142 */}
              <div className="kio-anchor-ocean flex flex-col justify-between p-6 transition-all duration-200 ease-out hover:-translate-y-0.5">
                <div>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FF80B5]/25 px-3 py-1 text-[11px] font-extrabold text-[#FFD2E6]">
                    <Sparkles className="h-3.5 w-3.5 text-[#FF80B5]" /> GIẢI PHÁP CỐT LÕI
                  </span>
                  <h3 className="mt-3 text-lg font-extrabold text-white">
                    Chẩn đoán 3 trục lỗi &amp; Kiểm tra thử
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-[#CBEAF7]">
                    Chụp bài làm sai — AI bóc tách chính xác tỷ lệ 3 trục lỗi, sinh Flashcard 3D ôn
                    tập và xác nhận thực hiểu trước khi chuyển bài mới.
                  </p>
                </div>
                {user && (
                  <Link
                    href="/ai-studio"
                    className="mt-5 inline-flex items-center gap-1.5 text-xs font-extrabold text-[#FDB827] hover:text-amber-200"
                  >
                    <span>Mở AI Studio ngay</span>
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ==================== 3. SA MẠC ẤM ÁP — 4 MÔI TRƯỜNG HỌC TẬP KIOSTUDY (5.JPG & 6.JPG) ==================== */}
      <section
        id="tinh-nang"
        className="relative scroll-mt-16 overflow-hidden border-b-2 border-[#EFC68E] pb-24 pt-16 lg:pb-28"
      >
        <SavannaCommunityBackdrop />

        <div className="relative mx-auto max-w-7xl px-4 sm:px-6">
          <div className="mx-auto flex max-w-2xl flex-col items-center text-center">
            <WoodenSignBadge icon={<Sparkles className="h-3.5 w-3.5" />}>
              4 MÔI TRƯỜNG HỌC TẬP TOÀN DIỆN
            </WoodenSignBadge>
            <h2 className="kio-title-sticker-savanna mt-3 text-3xl font-extrabold sm:text-4xl">
              Mọi công cụ học sinh lớp 6–12 cần, gọn trong một nơi
            </h2>
            <p className="mt-2.5 max-w-[54ch] rounded-2xl bg-white/75 px-4 py-2 text-sm leading-relaxed text-[#522F1C] backdrop-blur-sm sm:text-base">
              Chuyển đổi mượt mà giữa luyện đề, hỏi AI, thi đấu cùng bạn bè và phản tư buổi tối mà
              không lo xao nhãng.
            </p>
          </div>

          {/* 4 Thẻ Trắng bo lớn kiểu 5.jpg & 6.jpg với khung minh họa aspect-[16/10] ở trên */}
          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                title: 'Kho đề 6–12 & AI Quét đề',
                desc: 'Đủ 3 dạng Trắc nghiệm, Đúng/Sai, Trả lời ngắn chuẩn LaTeX và quét ảnh đề giấy tức thì.',
                href: '/curriculum',
                cta: 'Mở Kho đề',
                animal: 'elephant' as const,
                frameBg: 'from-[#DCF7FF] to-[#EAF9E0]',
                icon: ScanLine,
                badgeCls: 'bg-white text-meadow-800',
              },
              {
                title: 'AI Studio & Flashcard 3D',
                desc: 'Phân tích 3 trục lỗ hổng kiến thức, tạo thẻ lật 3D và trò chuyện gợi mở Socratic.',
                href: '/ai-studio',
                cta: 'Vào AI Studio',
                animal: 'whale' as const,
                frameBg: 'from-[#C4F1FF] to-[#DFF7FF]',
                icon: BrainCircuit,
                badgeCls: 'bg-white text-[#1B3142]',
              },
              {
                title: 'Đấu trường 5 bậc & Pomodoro',
                desc: 'Thi Quiz tốc độ, leo Bục Top 1–2–3 từ Đồng lên Kim Cương và học nhóm 1:1 tập trung.',
                href: '/arena',
                cta: 'Vào Đấu trường',
                animal: 'tiger' as const,
                frameBg: 'from-[#FFF4D6] to-[#FCEAD2]',
                icon: Swords,
                badgeCls: 'bg-white text-[#8A5634]',
              },
              {
                title: 'Nhật ký bầu trời sao',
                desc: 'Không gian phản tư riêng tư 2 phút mỗi tối, gọi tên chỗ hổng và tự gửi thư tuần cho cha mẹ.',
                href: '/student/journal',
                cta: 'Mở Nhật ký',
                animal: 'sheep' as const,
                frameBg: 'from-[#1b2069] via-[#2a2ea8] to-[#1e40af]',
                icon: MoonStar,
                badgeCls: 'bg-white/20 text-[#FFC93C]',
              },
            ].map((env) => {
              const Icon = env.icon;
              const cardBody = (
                <div>
                  <div
                    className={`relative flex aspect-[16/10] w-full flex-col items-center justify-center overflow-hidden rounded-[20px] bg-gradient-to-br ${env.frameBg} p-3`}
                  >
                    <span className={`mb-1 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold shadow-sm ${env.badgeCls}`}>
                      <Icon className="h-3 w-3" /> KIOSTUDY
                    </span>
                    <WildlifeMascot
                      animal={env.animal}
                      size={84}
                      className="transition-transform duration-200 group-hover:scale-105"
                    />
                  </div>
                  <h3 className="mt-4 px-1 text-base font-extrabold text-[#522F1C]">
                    {env.title}
                  </h3>
                  <p className="mt-1.5 px-1 pb-1 text-xs leading-relaxed text-slate-600 sm:text-sm">
                    {env.desc}
                  </p>
                </div>
              );

              if (!user) {
                return (
                  <div
                    key={env.title}
                    className="group flex flex-col justify-between rounded-[28px] border-2 border-[#EFE0C9] bg-white p-4 shadow-kio-savanna transition-all duration-200 ease-out hover:-translate-y-1 hover:border-[#D7A262] hover:shadow-kio-hover"
                  >
                    {cardBody}
                  </div>
                );
              }

              return (
                <Link
                  key={env.title}
                  href={env.href}
                  className="group flex flex-col justify-between rounded-[28px] border-2 border-[#EFE0C9] bg-white p-4 shadow-kio-savanna transition-all duration-200 ease-out hover:-translate-y-1 hover:border-[#D7A262] hover:shadow-kio-hover"
                >
                  {cardBody}
                  <div className="mt-4 flex items-center justify-between border-t border-[#F4EAE0] px-1 pt-3 text-xs font-extrabold text-[#6B3E26] group-hover:text-meadow-700">
                    <span>{env.cta}</span>
                    <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      </section>

      {/* ==================== 4. THẢO NGUYÊN XANH — HÀNH TRÌNH BỨT PHÁ MỖI NGÀY (7.JPG & 8.JPG) ==================== */}
      <section className="relative overflow-hidden border-b-2 border-[#7AC935]/40 pb-24 pt-16 lg:pb-28">
        <MeadowHeroBackdrop compact />

        <div className="relative mx-auto max-w-7xl px-4 sm:px-6">
          <div className="grid items-center gap-10 lg:grid-cols-12">
            {/* Cột trái: Tiêu đề + Bạn Gấu trúc vẫy tay & Sư tử thân thiện */}
            <div className="space-y-4 lg:col-span-5">
              <WoodenSignBadge icon={<TrendingUp className="h-3.5 w-3.5" />}>
                LỘ TRÌNH CHỦ ĐỘNG 5 BƯỚC
              </WoodenSignBadge>
              <h2 className="kio-title-sticker text-3xl font-extrabold leading-tight sm:text-4xl">
                Hành trình bứt phá mỗi ngày
              </h2>
              <p className="max-w-[44ch] rounded-2xl bg-white/80 px-4 py-3 text-sm leading-relaxed text-slate-800 shadow-kio-sm backdrop-blur-sm sm:text-base">
                Chỉ cần duy trì 30–45 phút học tập có phương pháp mỗi tối — học sinh tự làm chủ
                kiến thức và phụ huynh thấy rõ sự tiến bộ từng tuần.
              </p>

              <div className="flex items-end justify-center gap-4 pt-2 sm:justify-start">
                <WildlifeMascot animal="lion" size={112} />
                <WildlifeMascot animal="panda" size={116} />
              </div>
            </div>

            {/* Cột phải: 5 Thẻ Pill bo tròn xếp bậc thang nhẹ xen kẽ Trắng & Xanh lá đậm (#468216) */}
            <div className="space-y-3 lg:col-span-7">
              {[
                {
                  step: '01',
                  title: 'Tự học & Làm đề chuẩn GDPT 2018',
                  desc: 'Chọn đúng khối lớp 6–12 hoặc tải ảnh đề giấy lên để AI tạo phòng luyện thi ngay.',
                  dark: false,
                  offset: 'lg:ml-0 lg:mr-10',
                  icon: BookOpen,
                },
                {
                  step: '02',
                  title: 'Hỏi AI X-Quang & Gợi mở Socratic',
                  desc: 'Phát hiện chính xác lỗi Khái niệm, Thao tác hay Đọc hiểu mà không bị ỷ lại đáp án sẵn.',
                  dark: true,
                  offset: 'lg:ml-6 lg:mr-4',
                  icon: BrainCircuit,
                },
                {
                  step: '03',
                  title: 'Ghép bạn Pomodoro 1:1 & Gỡ chỗ hổng',
                  desc: 'Ngồi học tập trung 25/5 cùng bạn bù trừ kiến thức, tick chéo mục tiêu và lật Flashcard 3D.',
                  dark: false,
                  offset: 'lg:ml-12 lg:mr-0',
                  icon: Clock,
                },
                {
                  step: '04',
                  title: 'Đấu trường 5 bậc & Đồng hành Cố vấn',
                  desc: 'Thi tốc độ thăng hạng Đồng → Kim Cương hoặc đặt 01 buổi học thử với Cố vấn 3 bước.',
                  dark: true,
                  offset: 'lg:ml-6 lg:mr-4',
                  icon: Trophy,
                },
                {
                  step: '05',
                  title: 'Kiểm tra thử, Thắp sao & Báo cáo Phụ huynh',
                  desc: 'Tự giải thích lại kiến thức để xác nhận đã thực hiểu, đồng bộ tiến độ minh bạch về Phụ huynh.',
                  dark: false,
                  offset: 'lg:ml-0 lg:mr-10',
                  icon: Target,
                },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.step}
                    className={`flex items-center gap-4 rounded-full border-2 px-5 py-3.5 transition-all duration-200 ease-out hover:-translate-y-0.5 ${item.offset} ${
                      item.dark
                        ? 'border-[#356610] bg-[#468216] text-white shadow-kio-card'
                        : 'border-[#C3E6F8] bg-white text-[#468216] shadow-kio-card'
                    }`}
                  >
                    <div
                      className={`kio-num flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-extrabold ${
                        item.dark
                          ? 'bg-[#FDB827] text-[#3B2408]'
                          : 'bg-[#EAF8DF] text-[#356F12]'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className={`text-sm font-extrabold sm:text-base ${item.dark ? 'text-white' : 'text-[#356F12]'}`}>
                        <span className="kio-num mr-1.5 opacity-80">{item.step}.</span>
                        {item.title}
                      </div>
                      <p className={`mt-0.5 text-xs leading-snug ${item.dark ? 'text-meadow-100' : 'text-slate-600'}`}>
                        {item.desc}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* ==================== 5. ĐẠI DƯƠNG — CỐ VẤN TIÊU BIỂU ĐÃ XÁC THỰC 3 BƯỚC (9.JPG "WILDLIFE HEROES") ==================== */}
      <section id="co-van" className="relative scroll-mt-16 overflow-hidden border-b-2 border-[#BFE8F7] py-16 lg:py-20">
        <OceanSectionBackdrop />

        <div className="relative mx-auto max-w-7xl px-4 sm:px-6">
          <div className="mx-auto flex max-w-3xl flex-col items-center text-center">
            <div className="flex items-center gap-3">
              <WildlifeMascot animal="whale" size={64} className="hidden sm:block" />
              <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#93E2FA] bg-white/95 px-4 py-1.5 text-xs font-extrabold text-[#1B3142] shadow-kio-sm">
                <ShieldCheck className="h-4 w-4 text-meadow-600" /> KIỂM DUYỆT 3 BƯỚC · HỢP ĐỒNG 3 BÊN
              </span>
              <WildlifeMascot animal="narwhal" size={64} className="hidden sm:block" />
            </div>
            <h2 className="kio-title-sticker-ocean mt-3 text-3xl font-extrabold sm:text-4xl">
              Cố vấn Tiêu biểu đã xác thực 3 bước
            </h2>
            <p className="mt-2.5 max-w-[56ch] rounded-2xl bg-white/80 px-4 py-2 text-sm leading-relaxed text-[#1B3142] backdrop-blur-sm sm:text-base">
              100% Cố vấn đã xác minh danh tính, chứng chỉ học lực và được Nhà trường phê duyệt.
              Đặt 01 buổi học thử và ký quỹ an toàn từng buổi.
            </p>
          </div>

          {featuredMentors.length > 0 ? (
            <div
              className={`mx-auto mt-10 grid max-w-5xl gap-6 ${
                featuredMentors.length === 1
                  ? 'max-w-sm grid-cols-1'
                  : featuredMentors.length === 2
                    ? 'max-w-3xl sm:grid-cols-2'
                    : 'md:grid-cols-3'
              }`}
            >
              {featuredMentors.map((mentor, idx) => {
                const portraitThemes = [
                  { bg: 'from-[#DFF7FF] to-[#EBF9FF]', animal: 'orca' as const },
                  { bg: 'from-[#EAF8DF] to-[#F4FCEE]', animal: 'whale' as const },
                  { bg: 'from-[#FCEAD2] to-[#FFF4D6]', animal: 'seal' as const },
                ];
                const theme = portraitThemes[idx % portraitThemes.length];
                const initials = mentor.full_name
                  .split(' ')
                  .slice(-2)
                  .map((w) => w[0])
                  .join('')
                  .toUpperCase();
                const subjList = Array.isArray(mentor.subjects_json)
                  ? mentor.subjects_json.slice(0, 3)
                  : [];

                return (
                  <div
                    key={mentor.user_id}
                    className="flex flex-col justify-between rounded-[28px] border-2 border-[#BFE8F7] bg-white p-5 shadow-kio-ocean transition-all duration-200 ease-out hover:-translate-y-1 hover:shadow-kio-hover"
                  >
                    <div>
                      {/* Khung đầu thẻ chân dung kiểu 9.jpg */}
                      <div
                        className={`flex aspect-[16/10] w-full flex-col items-center justify-center rounded-[20px] bg-gradient-to-br ${theme.bg} p-4`}
                      >
                        <div className="flex items-center gap-3">
                          <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#1B3142] font-display text-xl font-extrabold text-white shadow-md ring-4 ring-white">
                            {initials}
                          </div>
                          <WildlifeMascot animal={theme.animal} size={62} />
                        </div>
                        <span className="mt-2.5 inline-flex items-center gap-1 rounded-full bg-white px-3 py-0.5 text-[11px] font-extrabold text-meadow-800 shadow-sm ring-1 ring-meadow-200">
                          <ShieldCheck className="h-3.5 w-3.5 text-meadow-600" /> Đã xác thực 3 bước
                        </span>
                      </div>

                      <div className="mt-4 text-center">
                        <h3 className="text-lg font-extrabold text-[#1B3142]">{mentor.full_name}</h3>
                        <p className="mt-0.5 text-xs font-bold text-[#0284C7]">
                          {MENTOR_TYPE_VI[mentor.mentor_type] || mentor.mentor_type}
                          {mentor.school_name ? ` · ${mentor.school_name}` : ''}
                        </p>

                        <div className="mt-2 flex items-center justify-center gap-3 text-xs font-extrabold">
                          <span className="kio-num inline-flex items-center gap-1 text-[#B45309]">
                            <Star className="h-3.5 w-3.5 fill-[#FDB827] text-[#F59E0B]" />
                            {mentor.rating_avg}
                          </span>
                          <span className="kio-num text-meadow-800">
                            {formatVnd(mentor.hourly_rate)}/buổi
                          </span>
                        </div>

                        {subjList.length > 0 && (
                          <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                            {subjList.map((code) => (
                              <span
                                key={code}
                                className="rounded-full bg-[#EFFBFF] px-2.5 py-0.5 text-[11px] font-bold text-[#1B3142] ring-1 ring-[#BFE8F7]"
                              >
                                {SUBJECT_TAG_VI[code] || code}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    <Link href="/mentors" className="kio-btn-primary mt-5 w-full text-xs">
                      <span>Xem hồ sơ &amp; Đặt học thử</span>
                      <ArrowRight className="h-4 w-4" />
                    </Link>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="mx-auto mt-10 max-w-3xl rounded-[28px] border-2 border-[#BFE8F7] bg-white/95 p-6 text-center shadow-kio-ocean sm:p-8">
              <div className="flex flex-wrap items-center justify-center gap-4">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#1B3142] text-white">
                  <Award className="h-6 w-6 text-[#FDB827]" />
                </div>
                <div className="text-left">
                  <div className="text-base font-extrabold text-[#1B3142]">
                    Đội ngũ Giáo viên, Sinh viên giỏi &amp; Cựu HSG đã qua kiểm duyệt 3 bước
                  </div>
                  <p className="mt-0.5 text-xs text-slate-600 sm:text-sm">
                    Học thử 1 buổi trước khi ký Hợp đồng 3 bên, trò chuyện ẩn SĐT và bảo vệ học phí
                    ký quỹ minh bạch.
                  </p>
                </div>
              </div>
              <div className="mt-5">
                <Link href="/mentors" className="kio-btn-navy">
                  <span>Khám phá danh sách Cố vấn</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            </div>
          )}

          {featuredMentors.length > 0 && (
            <div className="mt-8 text-center">
              <Link href="/mentors" className="kio-btn-navy">
                <span>Xem toàn bộ đội ngũ Cố vấn đã xác thực</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          )}
        </div>
      </section>

      {/* ==================== 4. BẢNG GIÁ THƯƠNG MẠI & COMBO 5 TÀI KHOẢN ==================== */}
      <section id="bang-gia" className="scroll-mt-16 border-y border-slate-200/80 bg-white/90 py-16 backdrop-blur">
        <div id="pricing" className="mx-auto max-w-6xl scroll-mt-20 px-4 sm:px-6">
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
                <Link href={user ? '/billing/combo' : '/auth?mode=register'} className="kio-btn-wood">
                  <span>{user ? 'Quản lý / Nhập mã nhóm' : 'Đăng ký nhận mã nhóm'}</span>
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
                            router.push('/auth?mode=register');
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
      <section id="faq" className="mx-auto max-w-4xl scroll-mt-16 px-4 py-16 sm:px-6">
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
          {/* Dải chào ấm áp với bạn Rái cá, Lạc đà & Hươu sao (11.jpg & 12.jpg — hoàn toàn không che chữ) */}
          <div className="mb-10 flex flex-col items-center justify-between gap-4 rounded-[28px] border-2 border-[#EFE0C9] bg-white/95 px-6 py-5 shadow-kio-savanna backdrop-blur-sm sm:flex-row">
            <div className="flex items-center gap-3.5">
              <WildlifeMascot animal="otter" size={68} />
              <WildlifeMascot animal="camel" size={66} className="hidden sm:block" />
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
              <Link href={user ? getRoleHomePath(user.role) : '/auth?mode=register'} className="kio-btn-primary shrink-0">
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
              {user ? (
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
              ) : (
                <ul className="mt-3.5 space-y-2.5 text-xs font-medium text-slate-600">
                  <li>
                    <a href="#tinh-nang" className="transition hover:text-meadow-700">
                      4 Môi trường học tập KIOSTUDY
                    </a>
                  </li>
                  <li>
                    <Link href="/mentors" className="transition hover:text-meadow-700">
                      Cố vấn kiểm duyệt 3 bước
                    </Link>
                  </li>
                  <li>
                    <a href="#bang-gia" className="transition hover:text-meadow-700">
                      Gói học &amp; Combo 5 học sinh
                    </a>
                  </li>
                  <li>
                    <a href="#faq" className="transition hover:text-meadow-700">
                      Câu hỏi thường gặp
                    </a>
                  </li>
                </ul>
              )}
            </div>

            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#522F1C]">
                Hỗ trợ
              </h3>
              {user ? (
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
                    <a href="#bang-gia" className="transition hover:text-meadow-700">
                      Bảng giá &amp; Gói học
                    </a>
                  </li>
                </ul>
              ) : (
                <ul className="mt-3.5 space-y-2.5 text-xs font-medium text-slate-600">
                  <li>
                    <Link href="/auth?role=PARENT" className="transition hover:text-meadow-700">
                      Dành cho Phụ huynh
                    </Link>
                  </li>
                  <li>
                    <Link href="/auth?mode=register" className="transition hover:text-meadow-700">
                      Đăng ký học miễn phí
                    </Link>
                  </li>
                  <li>
                    <Link href="/auth?role=MENTOR&mode=register" className="transition hover:text-meadow-700">
                      Trở thành Cố vấn KIOSTUDY
                    </Link>
                  </li>
                  <li>
                    <a href="#co-van" className="transition hover:text-meadow-700">
                      Đội ngũ Cố vấn tiêu biểu
                    </a>
                  </li>
                </ul>
              )}
            </div>

            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#522F1C]">
                Pháp lý
              </h3>
              <ul className="mt-3.5 space-y-2.5 text-xs font-medium text-slate-600">
                <li>
                  <Link href="/terms" className="transition hover:text-meadow-700">
                    Điều khoản sử dụng
                  </Link>
                </li>
                <li>
                  <Link href="/privacy" className="transition hover:text-meadow-700">
                    Chính sách bảo mật
                  </Link>
                </li>
                <li>
                  <Link href="/privacy" className="transition hover:text-meadow-700">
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
