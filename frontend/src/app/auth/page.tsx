'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  Award,
  BrainCircuit,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  GraduationCap,
  KeyRound,
  Loader2,
  Lock,
  LogIn,
  Mail,
  MapPin,
  PlusCircle,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trophy,
  User,
  UserPlus,
  Users,
} from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import { getRoleHomePath, useAuth, type AuthUser, type RoleCode } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/ToastProvider';
import { MeadowHeroBackdrop, WildlifeMascot } from '@/components/theme/WildlifeTheme';
import GoogleSignInButton from '@/components/auth/GoogleSignInButton';
import ForgotPasswordPanel from '@/components/auth/ForgotPasswordPanel';

interface ProvinceOption {
  id: number;
  code: string;
  name: string;
}

interface DistrictOption {
  id: number;
  province_id: number;
  name: string;
}

interface SchoolOption {
  id: number;
  province_id: number;
  district_id: number | null;
  district_name: string | null;
  school_level: string;
  name: string;
}

function canRoleAccessPath(role: RoleCode, path: string): boolean {
  const cleanPath = path.split('?')[0].split('#')[0];
  if (cleanPath.startsWith('/admin')) return role === 'SUPER_ADMIN';
  if (cleanPath.startsWith('/school')) return role === 'SCHOOL_ADMIN' || role === 'SUPER_ADMIN';
  if (cleanPath.startsWith('/parent')) return role === 'PARENT' || role === 'SUPER_ADMIN';
  if (cleanPath.startsWith('/mentor-portal')) return role === 'MENTOR' || role === 'SUPER_ADMIN';
  if (cleanPath.startsWith('/student')) return role === 'STUDENT' || role === 'SUPER_ADMIN';
  if (cleanPath.startsWith('/community')) {
    return role === 'STUDENT' || role === 'SCHOOL_ADMIN' || role === 'SUPER_ADMIN';
  }
  if (cleanPath.startsWith('/billing/combo')) {
    return role === 'STUDENT' || role === 'PARENT' || role === 'SUPER_ADMIN';
  }
  return true;
}

function AuthFormContent() {
  const { login, setAuthSession, refreshUser } = useAuth();
  const toast = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const initialTab =
    searchParams.get('tab') === 'register' || searchParams.get('mode') === 'register'
      ? 'register'
      : 'login';
  const initialRole =
    searchParams.get('role') === 'PARENT'
      ? 'PARENT'
      : searchParams.get('role') === 'MENTOR'
        ? 'MENTOR'
        : 'STUDENT';

  const [tab, setTab] = useState<'login' | 'register' | 'forgot'>(initialTab);
  const [showPassword, setShowPassword] = useState(false);
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [showRegConfirmPassword, setShowRegConfirmPassword] = useState(false);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [fullName, setFullName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');
  const [regRole, setRegRole] = useState<'STUDENT' | 'PARENT' | 'MENTOR'>(initialRole);
  const [regGrade, setRegGrade] = useState(10);
  const [websiteHp, setWebsiteHp] = useState('');

  // Bước 2 đăng ký: Xác thực OTP 6 số gửi qua Email
  const [regStep, setRegStep] = useState<1 | 2>(1);
  const [regOtp, setRegOtp] = useState('');
  const [otpCooldown, setOtpCooldown] = useState(0);

  useEffect(() => {
    if (otpCooldown <= 0) return;
    const t = setTimeout(() => setOtpCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [otpCooldown]);

  // Đăng ký 2 nhánh cho Học sinh: Kết nối Trường & Lớp vs Học tự do theo Thành phố
  const [enrollmentMode, setEnrollmentMode] = useState<'SCHOOL' | 'INDEPENDENT'>('SCHOOL');
  const [schoolInputMethod, setSchoolInputMethod] = useState<'CODE' | 'SELECT' | 'PROPOSE'>('SELECT');
  const [provinces, setProvinces] = useState<ProvinceOption[]>([]);
  const [districts, setDistricts] = useState<DistrictOption[]>([]);
  const [schools, setSchools] = useState<SchoolOption[]>([]);
  const [regProvinceId, setRegProvinceId] = useState<string>('');
  const [regDistrictId, setRegDistrictId] = useState<string>('');
  const [regSchoolLevel, setRegSchoolLevel] = useState<'ALL' | 'THCS' | 'THPT'>('ALL');
  const [regSchoolId, setRegSchoolId] = useState<string>('');
  const [regJoinCode, setRegJoinCode] = useState<string>('');
  const [regClassName, setRegClassName] = useState<string>('');
  const [proposeSchoolName, setProposeSchoolName] = useState<string>('');

  useEffect(() => {
    async function loadProvinces() {
      try {
        const res = await apiFetch<{ provinces: ProvinceOption[] }>('/api/locations/provinces', {
          skipAuth: true,
        });
        const list = res.provinces || [];
        setProvinces(list);
        if (list.length > 0 && !regProvinceId) {
          setRegProvinceId(String(list[0].id));
        }
      } catch {
        // ignore
      }
    }
    void loadProvinces();
  }, [regProvinceId]);

  useEffect(() => {
    if (!regProvinceId || regRole !== 'STUDENT' || enrollmentMode !== 'SCHOOL') return;
    async function loadDistrictsAndSchools() {
      try {
        const qs = new URLSearchParams({ province_id: regProvinceId });
        if (regDistrictId) qs.set('district_id', regDistrictId);
        if (regSchoolLevel !== 'ALL') qs.set('level', regSchoolLevel);

        const [dRes, sRes] = await Promise.all([
          apiFetch<{ districts: DistrictOption[] }>(
            `/api/locations/districts?province_id=${regProvinceId}`,
            { skipAuth: true }
          ),
          apiFetch<{ schools: SchoolOption[] }>(`/api/locations/schools?${qs.toString()}`, {
            skipAuth: true,
          }),
        ]);
        setDistricts(dRes.districts || []);
        setSchools(sRes.schools || []);
      } catch {
        // ignore
      }
    }
    void loadDistrictsAndSchools();
  }, [regProvinceId, regDistrictId, regSchoolLevel, regRole, enrollmentMode]);

  const [loading, setLoading] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [inputErrors, setInputErrors] = useState<Record<string, string>>({});

  const redirectParam = searchParams.get('redirect');
  const safeRedirect =
    redirectParam &&
    redirectParam.startsWith('/') &&
    !redirectParam.startsWith('//') &&
    !redirectParam.startsWith('/auth')
      ? redirectParam
      : null;

  function resolvePostAuthDestination(role: RoleCode): string {
    if (safeRedirect && canRoleAccessPath(role, safeRedirect)) {
      return safeRedirect;
    }
    return getRoleHomePath(role);
  }

  async function handleLoginSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFieldError(null);
    const errs: Record<string, string> = {};

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      errs.loginEmail = 'Vui lòng nhập địa chỉ email hợp lệ.';
    }
    if (password.length < 6) {
      errs.loginPassword = 'Mật khẩu cần tối thiểu 6 ký tự.';
    }
    if (Object.keys(errs).length > 0) {
      setInputErrors(errs);
      return;
    }
    setInputErrors({});

    setLoading(true);
    try {
      const loggedUser = await login(email.trim(), password);
      toast.success(`Chào mừng ${loggedUser.full_name} trở lại!`);
      router.push(resolvePostAuthDestination(loggedUser.role));
    } catch (err) {
      setFieldError(err instanceof ApiError ? err.message : 'Email hoặc mật khẩu không chính xác.');
    } finally {
      setLoading(false);
    }
  }

  async function handleRequestRegisterOtp(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setFieldError(null);
    const errs: Record<string, string> = {};

    if (fullName.trim().length < 2) {
      errs.fullName = 'Vui lòng nhập họ và tên đầy đủ (tối thiểu 2 ký tự).';
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(regEmail.trim())) {
      errs.regEmail = 'Địa chỉ email không đúng định dạng.';
    }
    if (regPassword.length < 8) {
      errs.regPassword = 'Mật khẩu cần tối thiểu 8 ký tự.';
    }
    if (!regConfirmPassword) {
      errs.regConfirmPassword = 'Vui lòng nhập lại mật khẩu để xác nhận.';
    } else if (regConfirmPassword !== regPassword) {
      errs.regConfirmPassword = 'Mật khẩu nhập lại chưa khớp.';
    }
    if (regRole === 'STUDENT') {
      const usingJoinCode =
        enrollmentMode === 'SCHOOL' &&
        schoolInputMethod === 'CODE' &&
        regJoinCode.trim().length > 0;
      if (!usingJoinCode && !regProvinceId) {
        errs.regProvince = 'Vui lòng chọn Tỉnh/Thành phố.';
      }
      if (enrollmentMode === 'SCHOOL') {
        if (schoolInputMethod === 'CODE' && !regJoinCode.trim()) {
          errs.regSchool = 'Vui lòng nhập Mã mời Trường (VD: PHC-DD-2026).';
        } else if (schoolInputMethod === 'SELECT' && !regSchoolId) {
          errs.regSchool = 'Vui lòng chọn Trường học hoặc chuyển sang Học tự do.';
        } else if (schoolInputMethod === 'PROPOSE' && proposeSchoolName.trim().length < 4) {
          errs.regSchool = 'Vui lòng nhập tên trường muốn đề xuất (tối thiểu 4 ký tự).';
        }
      }
    }
    if (Object.keys(errs).length > 0) {
      setInputErrors(errs);
      return;
    }
    setInputErrors({});

    setLoading(true);
    try {
      const isProposingNewSchool =
        regRole === 'STUDENT' &&
        enrollmentMode === 'SCHOOL' &&
        schoolInputMethod === 'PROPOSE';

      const res = await apiFetch<{ message: string; cooldown_seconds?: number }>(
        '/api/auth/register/request-otp',
        {
          method: 'POST',
          skipAuth: true,
          body: {
            full_name: fullName.trim(),
            email: regEmail.trim(),
            password: regPassword,
            role: regRole,
            grade_level: regRole === 'STUDENT' ? regGrade : undefined,
            enrollment_mode:
              regRole === 'STUDENT'
                ? isProposingNewSchool
                  ? 'INDEPENDENT'
                  : enrollmentMode
                : undefined,
            province_id: regRole === 'STUDENT' && regProvinceId ? Number(regProvinceId) : undefined,
            district_id:
              regRole === 'STUDENT' && enrollmentMode === 'SCHOOL' && regDistrictId
                ? Number(regDistrictId)
                : undefined,
            school_id:
              regRole === 'STUDENT' &&
              enrollmentMode === 'SCHOOL' &&
              schoolInputMethod === 'SELECT' &&
              regSchoolId
                ? Number(regSchoolId)
                : undefined,
            school_join_code:
              regRole === 'STUDENT' &&
              enrollmentMode === 'SCHOOL' &&
              schoolInputMethod === 'CODE' &&
              regJoinCode.trim()
                ? regJoinCode.trim().toUpperCase()
                : undefined,
            class_name:
              regRole === 'STUDENT' && enrollmentMode === 'SCHOOL' && regClassName.trim()
                ? regClassName.trim()
                : undefined,
            website_hp: websiteHp,
          },
        }
      );

      setRegStep(2);
      setOtpCooldown(res.cooldown_seconds || 60);
      toast.success(res.message || 'Đã gửi mã xác thực 6 số về email của bạn!');
    } catch (err) {
      if (err instanceof ApiError) {
        const retry =
          err.details && typeof err.details === 'object'
            ? Number((err.details as Record<string, unknown>).retry_after_seconds || 0)
            : 0;
        if (retry > 0) setOtpCooldown(retry);
        setFieldError(err.message);
      } else {
        setFieldError('Không thể gửi mã xác thực lúc này.');
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyRegisterOtp(e: React.FormEvent) {
    e.preventDefault();
    setFieldError(null);
    if (!/^\d{6}$/.test(regOtp.trim())) {
      setFieldError('Vui lòng nhập đủ 6 chữ số mã xác thực OTP.');
      return;
    }

    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser; message: string }>(
        '/api/auth/register/verify-otp',
        {
          method: 'POST',
          skipAuth: true,
          body: {
            email: regEmail.trim(),
            otp: regOtp.trim(),
          },
        }
      );

      setAuthSession(res.token, res.user);

      const isProposingNewSchool =
        regRole === 'STUDENT' &&
        enrollmentMode === 'SCHOOL' &&
        schoolInputMethod === 'PROPOSE';

      if (isProposingNewSchool && regProvinceId && proposeSchoolName.trim().length >= 4) {
        try {
          const propRes = await apiFetch<{ school: { id: number } }>(
            '/api/locations/schools/propose',
            {
              method: 'POST',
              token: res.token,
              body: {
                province_id: Number(regProvinceId),
                district_id: regDistrictId ? Number(regDistrictId) : null,
                school_level: regGrade <= 9 ? 'THCS' : 'THPT',
                name: proposeSchoolName.trim(),
              },
            }
          );
          await apiFetch('/api/users/profile-settings', {
            method: 'PUT',
            token: res.token,
            body: {
              enrollment_mode: 'SCHOOL',
              province_id: Number(regProvinceId),
              district_id: regDistrictId ? Number(regDistrictId) : null,
              school_id: propRes.school.id,
              class_name: regClassName.trim() || null,
            },
          });
          await refreshUser();
        } catch {
          // ignore non-critical school proposal fallback
        }
      }

      toast.success(res.message || 'Đăng ký tài khoản KIOSTUDY thành công!');
      router.push(resolvePostAuthDestination(res.user.role));
    } catch (err) {
      setFieldError(err instanceof ApiError ? err.message : 'Mã OTP không hợp lệ hoặc đã hết hạn.');
    } finally {
      setLoading(false);
    }
  }

  function handleForgotPassword() {
    setFieldError(null);
    setInputErrors({});
    setTab('forgot');
  }

  return (
    <main className="mx-auto flex min-h-[calc(100vh-4.5rem)] max-w-5xl items-center justify-center px-4 py-8 sm:px-6 lg:py-12">
      <div className="grid w-full overflow-hidden rounded-[32px] border-2 border-[#C3E6F8] bg-white shadow-kio-hover lg:grid-cols-12">
        {/* Left Split Panel — Khung cảnh đồng cỏ trời xanh với bạn Voi & Hươu cao cổ, giữ nguyên logo KIOSTUDY */}
        <div className="relative flex flex-col justify-between overflow-hidden p-7 pb-14 text-slate-900 sm:p-9 sm:pb-16 lg:col-span-5">
          <MeadowHeroBackdrop compact />

          <div className="relative space-y-5">
            <div className="inline-flex h-20 w-20 items-center justify-center rounded-2xl bg-white p-1.5 shadow-md ring-2 ring-[#C3E6F8]">
              <Image
                src="/logo.png"
                alt="KIOSTUDY Logo"
                width={68}
                height={68}
                className="h-full w-full object-contain"
                priority
              />
            </div>

            <div>
              <h1 className="kio-storybook-title text-2xl font-extrabold leading-tight sm:text-3xl">
                Học tập có khó, có bạn đây!
              </h1>
              <p className="mt-2 rounded-2xl bg-white/80 px-3.5 py-2 text-xs leading-relaxed text-slate-700 backdrop-blur-sm sm:text-sm">
                Không gian học tập hiện đại kết nối Học sinh, Phụ huynh và Cố vấn theo chương trình
                GDPT 2018 lớp 6–12.
              </p>
            </div>
          </div>

          {/* 3 Highlight Cards nền trắng bo lớn đọc siêu sắc nét */}
          <div className="relative mt-6 space-y-2.5">
            {[
              {
                icon: BrainCircuit,
                title: 'AI Chẩn đoán 3 trục lỗi',
                desc: 'Chỉ rõ Khái niệm, Thao tác & Đọc hiểu — không làm hộ bài tập',
                color: 'bg-meadow-50 text-meadow-700',
              },
              {
                icon: Trophy,
                title: 'Đấu trường 5 bậc hạng',
                desc: 'Thi tốc độ, thăng hạng Đồng → Kim Cương & mở khóa Avatar Gen Z',
                color: 'bg-[#FFF4D6] text-[#B45309]',
              },
              {
                icon: ShieldCheck,
                title: 'An toàn học đường tuyệt đối',
                desc: 'Cố vấn kiểm duyệt 3 bước, chat ẩn SĐT & báo cáo minh bạch cho PH',
                color: 'bg-emerald-50 text-emerald-700',
              },
            ].map((feat) => {
              const Icon = feat.icon;
              return (
                <div
                  key={feat.title}
                  className="flex items-start gap-3 rounded-2xl border-2 border-[#D4EBF7] bg-white/95 p-3 shadow-kio-sm"
                >
                  <div className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${feat.color}`}>
                    <Icon className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-xs font-extrabold text-slate-900">{feat.title}</div>
                    <div className="text-[11px] leading-snug text-slate-600">{feat.desc}</div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Bạn Voi & Hươu cao cổ đón chào ngay phía trên dải cỏ, 0px đè chữ */}
          <div className="relative mt-6 flex items-end justify-between px-2">
            <WildlifeMascot animal="elephant" size={76} />
            <WildlifeMascot animal="giraffe" size={78} flip />
          </div>
        </div>

        {/* Right Form Panel */}
        <div className="flex flex-col justify-center p-6 sm:p-9 lg:col-span-7">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-extrabold text-slate-900 sm:text-2xl">
                {tab === 'login'
                  ? 'Chào mừng trở lại'
                  : tab === 'forgot'
                    ? 'Khôi phục mật khẩu'
                    : regStep === 2
                      ? 'Xác thực Email bằng OTP'
                      : 'Tạo tài khoản mới'}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {tab === 'login'
                  ? 'Đăng nhập để tiếp tục chuỗi học tập của bạn'
                  : tab === 'forgot'
                    ? 'Nhận mã xác thực 6 số qua email để đặt lại mật khẩu an toàn'
                    : regStep === 2
                      ? 'Nhập mã 6 số vừa gửi về hộp thư để hoàn tất đăng ký'
                      : 'Tặng 14 ngày trải nghiệm mở rộng ngay khi đăng ký'}
              </p>
            </div>

            {tab !== 'forgot' && (
              <div className="inline-flex rounded-2xl bg-slate-100 p-1 text-xs font-extrabold ring-1 ring-slate-200/70">
                <button
                  type="button"
                  onClick={() => {
                    setTab('login');
                    setRegStep(1);
                    setRegOtp('');
                    setRegConfirmPassword('');
                    setShowRegPassword(false);
                    setShowRegConfirmPassword(false);
                    setFieldError(null);
                    setInputErrors({});
                  }}
                  className={`rounded-xl px-3.5 py-1.5 transition ${
                    tab === 'login' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Đăng nhập
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab('register');
                    setRegStep(1);
                    setFieldError(null);
                    setInputErrors({});
                  }}
                  className={`rounded-xl px-3.5 py-1.5 transition ${
                    tab === 'register' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Đăng ký
                </button>
              </div>
            )}
          </div>

          {fieldError && tab !== 'forgot' && (
            <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
              {fieldError}
            </div>
          )}

          {/* Nút Tiếp tục với Google đặt nổi bật ở cả Đăng nhập & Đăng ký Bước 1 */}
          {(tab === 'login' || (tab === 'register' && regStep === 1)) && (
            <div className="mb-5 space-y-4">
              <GoogleSignInButton redirectPath={safeRedirect} />
              <div className="relative flex items-center justify-center">
                <div className="h-px w-full bg-slate-200" />
                <span className="shrink-0 bg-white px-3 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  hoặc tiếp tục bằng Email
                </span>
                <div className="h-px w-full bg-slate-200" />
              </div>
            </div>
          )}

          {tab === 'forgot' ? (
            <ForgotPasswordPanel
              initialEmail={email}
              onBackToLogin={(prefill) => {
                if (prefill) setEmail(prefill);
                setTab('login');
                setFieldError(null);
              }}
            />
          ) : tab === 'login' ? (
            <form onSubmit={(e) => void handleLoginSubmit(e)} noValidate className="space-y-4">
              <div>
                <label className="kio-label">Email</label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (inputErrors.loginEmail) setInputErrors((p) => ({ ...p, loginEmail: '' }));
                    }}
                    className={`kio-input pl-10 ${inputErrors.loginEmail ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/15' : ''}`}
                    placeholder="nhapemail@domain.com"
                  />
                </div>
                {inputErrors.loginEmail && (
                  <p className="kio-field-error">{inputErrors.loginEmail}</p>
                )}
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-sm font-semibold text-slate-700">Mật khẩu</label>
                  <button
                    type="button"
                    onClick={handleForgotPassword}
                    className="text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                  >
                    Quên mật khẩu?
                  </button>
                </div>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (inputErrors.loginPassword) setInputErrors((p) => ({ ...p, loginPassword: '' }));
                    }}
                    placeholder="Nhập mật khẩu của bạn"
                    className={`kio-input min-h-[44px] pl-10 pr-10 ${inputErrors.loginPassword ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/15' : ''}`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                    aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {inputErrors.loginPassword && (
                  <p className="kio-field-error">{inputErrors.loginPassword}</p>
                )}
              </div>

              <button
                type="submit"
                disabled={loading}
                className="kio-btn-primary w-full py-3"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />}
                <span>{loading ? 'Đang đăng nhập...' : 'Đăng nhập'}</span>
              </button>
            </form>
          ) : regStep === 2 ? (
            <form onSubmit={(e) => void handleVerifyRegisterOtp(e)} noValidate className="space-y-4">
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/80 p-4 text-xs leading-relaxed text-emerald-950">
                <div className="flex items-center gap-2 font-extrabold text-emerald-900">
                  <Mail className="h-4 w-4 text-emerald-700" />
                  <span>Mã xác thực 6 số đã được gửi tới {regEmail.trim()}</span>
                </div>
                <p className="mt-1 text-emerald-800">
                  Mã có hiệu lực trong <strong>10 phút</strong>. Vui lòng kiểm tra cả mục{' '}
                  <strong>Thư rác / Spam</strong> nếu chưa thấy trong Hộp thư đến.
                </p>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-sm font-semibold text-slate-700">Nhập mã OTP 6 chữ số</label>
                  <button
                    type="button"
                    disabled={otpCooldown > 0 || loading}
                    onClick={() => void handleRequestRegisterOtp()}
                    className="inline-flex items-center gap-1 text-xs font-bold text-[#1B3142] hover:underline disabled:cursor-not-allowed disabled:text-slate-400"
                  >
                    <RefreshCw className="h-3 w-3" />
                    {otpCooldown > 0 ? `Gửi lại sau ${otpCooldown}s` : 'Gửi lại mã'}
                  </button>
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={regOtp}
                  onChange={(e) => setRegOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="kio-input kio-num min-h-[52px] text-center font-mono text-2xl font-extrabold tracking-[0.4em]"
                  required
                />
              </div>

              <button
                type="submit"
                disabled={loading || regOtp.length !== 6}
                className="kio-btn-primary min-h-[44px] w-full py-3"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                <span>{loading ? 'Đang xác thực...' : 'Xác nhận & Tạo tài khoản'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setRegStep(1);
                  setRegOtp('');
                  setFieldError(null);
                }}
                className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Sửa thông tin / Đổi địa chỉ email</span>
              </button>
            </form>
          ) : (
            <form onSubmit={(e) => void handleRequestRegisterOtp(e)} noValidate className="space-y-4">
              {/* Honeypot ẩn chống bot */}
              <input
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={websiteHp}
                onChange={(e) => setWebsiteHp(e.target.value)}
                className="hidden"
                aria-hidden="true"
              />
              <div>
                <label className="kio-label">Họ và tên</label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      if (inputErrors.fullName) setInputErrors((p) => ({ ...p, fullName: '' }));
                    }}
                    placeholder="Nguyễn Minh Anh"
                    className={`kio-input pl-10 ${inputErrors.fullName ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/15' : ''}`}
                  />
                </div>
                {inputErrors.fullName && <p className="kio-field-error">{inputErrors.fullName}</p>}
              </div>

              {/* Visual Role Cards */}
              <div>
                <label className="kio-label">Bạn tham gia với vai trò</label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { code: 'STUDENT', label: 'Học sinh', icon: GraduationCap },
                      { code: 'PARENT', label: 'Phụ huynh', icon: Users },
                      { code: 'MENTOR', label: 'Cố vấn', icon: Award },
                    ] as const
                  ).map((r) => {
                    const Icon = r.icon;
                    const active = regRole === r.code;
                    return (
                      <button
                        key={r.code}
                        type="button"
                        onClick={() => setRegRole(r.code)}
                        className={`flex min-h-[56px] flex-col items-center justify-center gap-1 rounded-xl border p-2.5 text-xs font-bold transition ${
                          active
                            ? 'border-indigo-500 bg-indigo-50 text-indigo-800 ring-2 ring-indigo-500/15'
                            : 'border-slate-200 bg-slate-50/70 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        <Icon className={`h-4 w-4 ${active ? 'text-indigo-600' : 'text-slate-400'}`} />
                        <span>{r.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {regRole === 'STUDENT' && (
                <div className="space-y-3.5 rounded-2xl border border-slate-200/90 bg-slate-50/60 p-3.5">
                  <div>
                    <label className="kio-label">Tỉnh / Thành phố *</label>
                    <select
                      value={regProvinceId}
                      onChange={(e) => {
                        setRegProvinceId(e.target.value);
                        setRegDistrictId('');
                        setRegSchoolId('');
                        if (inputErrors.regProvince) {
                          setInputErrors((p) => ({ ...p, regProvince: '' }));
                        }
                      }}
                      className="kio-input text-xs font-semibold"
                    >
                      <option value="">-- Chọn Tỉnh / Thành phố --</option>
                      {provinces.map((p) => (
                        <option key={p.id} value={String(p.id)}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    {inputErrors.regProvince && (
                      <p className="kio-field-error">{inputErrors.regProvince}</p>
                    )}
                  </div>

                  <div>
                    <label className="kio-label">Khối lớp (6–12) *</label>
                    <div className="grid grid-cols-7 gap-1.5">
                      {[6, 7, 8, 9, 10, 11, 12].map((g) => (
                        <button
                          key={g}
                          type="button"
                          onClick={() => setRegGrade(g)}
                          className={`kio-num min-h-[38px] rounded-xl border py-1.5 text-xs font-bold transition ${
                            regGrade === g
                              ? 'border-indigo-600 bg-indigo-600 text-white shadow-sm'
                              : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300'
                          }`}
                        >
                          {g}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* 2 Thẻ chọn chế độ: Kết nối Trường & Lớp vs Học tự do */}
                  <div>
                    <label className="kio-label">Chế độ tham gia học tập</label>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => setEnrollmentMode('SCHOOL')}
                        className={`flex flex-col items-start rounded-xl border-2 p-2.5 text-left transition ${
                          enrollmentMode === 'SCHOOL'
                            ? 'border-meadow-600 bg-meadow-50/90 text-slate-900'
                            : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 text-xs font-extrabold text-meadow-800">
                          <Building2 className="h-3.5 w-3.5" /> Kết nối Trường &amp; Lớp
                        </span>
                        <span className="mt-0.5 text-[11px] leading-snug text-slate-600">
                          Nhận huy hiệu trường, xem bạn cùng trường &amp; BXH trường
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setEnrollmentMode('INDEPENDENT');
                          setInputErrors((p) => ({ ...p, regSchool: '' }));
                        }}
                        className={`flex flex-col items-start rounded-xl border-2 p-2.5 text-left transition ${
                          enrollmentMode === 'INDEPENDENT'
                            ? 'border-sky-600 bg-sky-50/90 text-slate-900'
                            : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 text-xs font-extrabold text-sky-800">
                          <MapPin className="h-3.5 w-3.5" /> Học tự do (Chỉ chọn Thành phố)
                        </span>
                        <span className="mt-0.5 text-[11px] leading-snug text-slate-600">
                          Đăng ký nhanh, không cần khai trường lớp, riêng tư mặc định
                        </span>
                      </button>
                    </div>
                  </div>

                  {enrollmentMode === 'SCHOOL' && (
                    <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-extrabold">
                        <button
                          type="button"
                          onClick={() => setSchoolInputMethod('SELECT')}
                          className={`rounded-lg px-2.5 py-1 transition ${
                            schoolInputMethod === 'SELECT'
                              ? 'bg-indigo-600 text-white'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          Chọn từ danh sách trường
                        </button>
                        <button
                          type="button"
                          onClick={() => setSchoolInputMethod('CODE')}
                          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 transition ${
                            schoolInputMethod === 'CODE'
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          <KeyRound className="h-3 w-3" /> Nhập Mã mời Trường
                        </button>
                      </div>

                      {schoolInputMethod === 'CODE' ? (
                        <div className="grid gap-2 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-[11px] font-bold text-slate-700">
                              Mã mời Trường *
                            </label>
                            <input
                              type="text"
                              value={regJoinCode}
                              onChange={(e) => setRegJoinCode(e.target.value.toUpperCase())}
                              placeholder="VD: PHC-DD-2026"
                              className="kio-input font-mono text-xs font-extrabold uppercase"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] font-bold text-slate-700">
                              Tên lớp (VD: 10A5)
                            </label>
                            <input
                              type="text"
                              value={regClassName}
                              onChange={(e) => setRegClassName(e.target.value)}
                              placeholder="VD: 10A5"
                              className="kio-input text-xs font-semibold"
                            />
                          </div>
                        </div>
                      ) : schoolInputMethod === 'SELECT' ? (
                        <div className="space-y-2">
                          <div className="grid grid-cols-2 gap-2">
                            <select
                              value={regDistrictId}
                              onChange={(e) => {
                                setRegDistrictId(e.target.value);
                                setRegSchoolId('');
                              }}
                              className="kio-input text-xs font-semibold"
                            >
                              <option value="">Tất cả Quận/Huyện</option>
                              {districts.map((d) => (
                                <option key={d.id} value={String(d.id)}>
                                  {d.name}
                                </option>
                              ))}
                            </select>
                            <select
                              value={regSchoolLevel}
                              onChange={(e) => {
                                setRegSchoolLevel(e.target.value as 'ALL' | 'THCS' | 'THPT');
                                setRegSchoolId('');
                              }}
                              className="kio-input text-xs font-semibold"
                            >
                              <option value="ALL">Mọi cấp học</option>
                              <option value="THCS">THCS (6–9)</option>
                              <option value="THPT">THPT (10–12)</option>
                            </select>
                          </div>

                          <div className="grid gap-2 sm:grid-cols-3">
                            <select
                              value={regSchoolId}
                              onChange={(e) => setRegSchoolId(e.target.value)}
                              className="kio-input text-xs font-semibold sm:col-span-2"
                            >
                              <option value="">-- Chọn Trường học --</option>
                              {schools.map((s) => (
                                <option key={s.id} value={String(s.id)}>
                                  {s.name}
                                  {s.district_name ? ` (${s.district_name})` : ''}
                                </option>
                              ))}
                            </select>
                            <input
                              type="text"
                              value={regClassName}
                              onChange={(e) => setRegClassName(e.target.value)}
                              placeholder="Lớp (VD: 10A5)"
                              className="kio-input text-xs font-semibold"
                            />
                          </div>

                          <button
                            type="button"
                            onClick={() => setSchoolInputMethod('PROPOSE')}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:underline"
                          >
                            <PlusCircle className="h-3 w-3" /> Không thấy trường của bạn? Đề xuất thêm trường
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-extrabold text-indigo-700">
                              Đề xuất thêm trường mới vào danh mục
                            </span>
                            <button
                              type="button"
                              onClick={() => setSchoolInputMethod('SELECT')}
                              className="text-[11px] font-bold text-slate-500 hover:underline"
                            >
                              Quay lại chọn danh sách
                            </button>
                          </div>
                          <div className="grid gap-2 sm:grid-cols-3">
                            <input
                              type="text"
                              value={proposeSchoolName}
                              onChange={(e) => setProposeSchoolName(e.target.value)}
                              placeholder="Nhập tên trường (VD: THPT Yên Hòa)"
                              className="kio-input text-xs font-semibold sm:col-span-2"
                            />
                            <input
                              type="text"
                              value={regClassName}
                              onChange={(e) => setRegClassName(e.target.value)}
                              placeholder="Lớp (VD: 10A2)"
                              className="kio-input text-xs font-semibold"
                            />
                          </div>
                        </div>
                      )}

                      {inputErrors.regSchool && (
                        <p className="kio-field-error">{inputErrors.regSchool}</p>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="kio-label">Email</label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={regEmail}
                    onChange={(e) => {
                      setRegEmail(e.target.value);
                      if (inputErrors.regEmail) setInputErrors((p) => ({ ...p, regEmail: '' }));
                    }}
                    placeholder="nhapemail@domain.com"
                    className={`kio-input pl-10 ${inputErrors.regEmail ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/15' : ''}`}
                  />
                </div>
                {inputErrors.regEmail && <p className="kio-field-error">{inputErrors.regEmail}</p>}
              </div>

              <div className="grid gap-3.5 sm:grid-cols-2">
                <div>
                  <label className="kio-label">Mật khẩu (tối thiểu 8 ký tự)</label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type={showRegPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={regPassword}
                      onChange={(e) => {
                        setRegPassword(e.target.value);
                        if (inputErrors.regPassword) setInputErrors((p) => ({ ...p, regPassword: '' }));
                        if (inputErrors.regConfirmPassword) {
                          setInputErrors((p) => ({ ...p, regConfirmPassword: '' }));
                        }
                      }}
                      placeholder="Tối thiểu 8 ký tự"
                      className={`kio-input min-h-[44px] pl-10 pr-11 ${
                        inputErrors.regPassword || (regPassword.length > 0 && regPassword.length < 8)
                          ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/15'
                          : ''
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowRegPassword((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                      aria-label={showRegPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    >
                      {showRegPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  {(inputErrors.regPassword || (regPassword.length > 0 && regPassword.length < 8)) && (
                    <p className="kio-field-error">
                      {inputErrors.regPassword || 'Mật khẩu cần tối thiểu 8 ký tự.'}
                    </p>
                  )}
                </div>

                <div>
                  <label className="kio-label">Nhập lại mật khẩu</label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type={showRegConfirmPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={regConfirmPassword}
                      onChange={(e) => {
                        setRegConfirmPassword(e.target.value);
                        if (inputErrors.regConfirmPassword) {
                          setInputErrors((p) => ({ ...p, regConfirmPassword: '' }));
                        }
                      }}
                      placeholder="Nhập lại mật khẩu"
                      className={`kio-input min-h-[44px] pl-10 pr-11 ${
                        inputErrors.regConfirmPassword ||
                        (regConfirmPassword.length > 0 && regConfirmPassword !== regPassword)
                          ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/15'
                          : regPassword.length >= 8 &&
                              regConfirmPassword.length > 0 &&
                              regConfirmPassword === regPassword
                            ? 'border-emerald-400 focus:border-emerald-500 focus:ring-emerald-500/15'
                            : ''
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowRegConfirmPassword((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                      aria-label={showRegConfirmPassword ? 'Ẩn mật khẩu xác nhận' : 'Hiện mật khẩu xác nhận'}
                    >
                      {showRegConfirmPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                  {inputErrors.regConfirmPassword ||
                  (regConfirmPassword.length > 0 && regConfirmPassword !== regPassword) ? (
                    <p className="kio-field-error">
                      {inputErrors.regConfirmPassword || 'Mật khẩu nhập lại chưa khớp.'}
                    </p>
                  ) : regPassword.length >= 8 &&
                    regConfirmPassword.length > 0 &&
                    regConfirmPassword === regPassword ? (
                    <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span>Mật khẩu trùng khớp</span>
                    </p>
                  ) : null}
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="kio-btn-primary min-h-[44px] w-full py-3"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
                <span>{loading ? 'Đang gửi mã xác thực...' : 'Gửi mã xác thực về Email'}</span>
              </button>

              <p className="flex items-center justify-center gap-1.5 text-center text-[11px] font-semibold text-slate-500">
                <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                <span>Xác thực email 10 giây — bắt đầu miễn phí, không yêu cầu thẻ thanh toán</span>
              </p>
            </form>
          )}

          {/* Liên kết Chính sách bảo mật & Điều khoản sử dụng */}
          <div className="mt-6 border-t border-slate-100 pt-4 text-center text-[11px] text-slate-500">
            Khi tiếp tục, bạn đồng ý với{' '}
            <Link href="/terms" className="font-bold text-[#1B3142] hover:underline">
              Điều khoản sử dụng
            </Link>{' '}
            và{' '}
            <Link href="/privacy" className="font-bold text-[#1B3142] hover:underline">
              Chính sách bảo mật
            </Link>{' '}
            của KIOSTUDY.
          </div>
        </div>
      </div>
    </main>
  );
}

export default function AuthPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-md px-4 py-16 text-center text-sm text-slate-500">
          Đang tải trang đăng nhập...
        </div>
      }
    >
      <AuthFormContent />
    </Suspense>
  );
}
