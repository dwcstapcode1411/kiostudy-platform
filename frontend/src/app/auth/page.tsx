'use client';

import React, { Suspense, useState } from 'react';
import Image from 'next/image';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Award,
  BrainCircuit,
  Eye,
  EyeOff,
  GraduationCap,
  Loader2,
  Lock,
  LogIn,
  Mail,
  ShieldCheck,
  Sparkles,
  Trophy,
  User,
  UserPlus,
  Users,
} from 'lucide-react';
import { ApiError } from '@/lib/api';
import { getRoleHomePath, useAuth, type RoleCode } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/ToastProvider';
import { MeadowHeroBackdrop, WildlifeMascot } from '@/components/theme/WildlifeTheme';

function canRoleAccessPath(role: RoleCode, path: string): boolean {
  const cleanPath = path.split('?')[0].split('#')[0];
  if (cleanPath.startsWith('/admin')) return role === 'SUPER_ADMIN';
  if (cleanPath.startsWith('/school')) return role === 'SCHOOL_ADMIN' || role === 'SUPER_ADMIN';
  if (cleanPath.startsWith('/parent')) return role === 'PARENT' || role === 'SUPER_ADMIN';
  if (cleanPath.startsWith('/mentor-portal')) return role === 'MENTOR' || role === 'SUPER_ADMIN';
  if (cleanPath.startsWith('/student')) return role === 'STUDENT' || role === 'SUPER_ADMIN';
  if (cleanPath.startsWith('/billing/combo')) {
    return role === 'STUDENT' || role === 'PARENT' || role === 'SUPER_ADMIN';
  }
  return true;
}

function AuthFormContent() {
  const { login, register } = useAuth();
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

  const [tab, setTab] = useState<'login' | 'register'>(initialTab);
  const [showPassword, setShowPassword] = useState(false);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [fullName, setFullName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regRole, setRegRole] = useState<'STUDENT' | 'PARENT' | 'MENTOR'>(initialRole);
  const [regGrade, setRegGrade] = useState(10);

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

  async function handleRegisterSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFieldError(null);
    const errs: Record<string, string> = {};

    if (fullName.trim().length < 2) {
      errs.fullName = 'Vui lòng nhập họ và tên đầy đủ (tối thiểu 2 ký tự).';
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(regEmail.trim())) {
      errs.regEmail = 'Địa chỉ email không đúng định dạng.';
    }
    if (regPassword.length < 6) {
      errs.regPassword = 'Mật khẩu cần tối thiểu 6 ký tự.';
    }
    if (Object.keys(errs).length > 0) {
      setInputErrors(errs);
      return;
    }
    setInputErrors({});

    setLoading(true);
    try {
      const created = await register({
        full_name: fullName.trim(),
        email: regEmail.trim(),
        password: regPassword,
        role_code: regRole,
        grade_level: regRole === 'STUDENT' ? regGrade : undefined,
      });
      toast.success('Đăng ký tài khoản KIOSTUDY thành công!');
      router.push(resolvePostAuthDestination(created.role));
    } catch (err) {
      setFieldError(err instanceof ApiError ? err.message : 'Không thể tạo tài khoản lúc này.');
    } finally {
      setLoading(false);
    }
  }

  function handleForgotPassword() {
    toast.info(
      'Vui lòng gửi email từ địa chỉ đã đăng ký tới hotro@kiostudy.vn để được cấp lại mật khẩu.'
    );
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
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-extrabold text-slate-900 sm:text-2xl">
                {tab === 'login' ? 'Chào mừng trở lại' : 'Tạo tài khoản mới'}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {tab === 'login'
                  ? 'Đăng nhập để tiếp tục chuỗi học tập của bạn'
                  : 'Tặng 14 ngày trải nghiệm mở rộng ngay khi đăng ký'}
              </p>
            </div>

            <div className="inline-flex rounded-2xl bg-slate-100 p-1 text-xs font-extrabold ring-1 ring-slate-200/70">
              <button
                type="button"
                onClick={() => {
                  setTab('login');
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
          </div>

          {fieldError && (
            <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
              {fieldError}
            </div>
          )}

          {tab === 'login' ? (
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
                    className={`kio-input pl-10 pr-10 ${inputErrors.loginPassword ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/15' : ''}`}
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
          ) : (
            <form onSubmit={(e) => void handleRegisterSubmit(e)} noValidate className="space-y-4">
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
                <div>
                  <label className="kio-label">Khối lớp</label>
                  <div className="grid grid-cols-7 gap-1.5">
                    {[6, 7, 8, 9, 10, 11, 12].map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setRegGrade(g)}
                        className={`kio-num min-h-[40px] rounded-xl border py-2 text-xs font-bold transition ${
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

              <div>
                <label className="kio-label">Mật khẩu (tối thiểu 6 ký tự)</label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={regPassword}
                    onChange={(e) => {
                      setRegPassword(e.target.value);
                      if (inputErrors.regPassword) setInputErrors((p) => ({ ...p, regPassword: '' }));
                    }}
                    placeholder="Nhập mật khẩu bảo mật"
                    className={`kio-input pl-10 pr-10 ${inputErrors.regPassword ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/15' : ''}`}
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
                {inputErrors.regPassword && (
                  <p className="kio-field-error">{inputErrors.regPassword}</p>
                )}
              </div>

              <button
                type="submit"
                disabled={loading}
                className="kio-btn-primary w-full py-3"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
                <span>{loading ? 'Đang khởi tạo...' : 'Đăng ký miễn phí ngay'}</span>
              </button>

              <p className="flex items-center justify-center gap-1.5 text-center text-[11px] font-semibold text-slate-500">
                <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                <span>Bắt đầu ngay hoàn toàn miễn phí — không yêu cầu thẻ thanh toán</span>
              </p>
            </form>
          )}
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
