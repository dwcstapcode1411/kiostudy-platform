'use client';

import React, { Suspense, useState } from 'react';
import Image from 'next/image';
import { useRouter, useSearchParams } from 'next/navigation';
import { Eye, EyeOff, LogIn, Sparkles, UserPlus } from 'lucide-react';
import { ApiError } from '@/lib/api';
import { getRoleHomePath, useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/ToastProvider';

function AuthFormContent() {
  const { login, register } = useAuth();
  const toast = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const initialTab = searchParams.get('tab') === 'register' ? 'register' : 'login';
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

  const redirectParam = searchParams.get('redirect');
  const safeRedirect =
    redirectParam && redirectParam.startsWith('/') && !redirectParam.startsWith('//')
      ? redirectParam
      : null;

  async function handleLoginSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFieldError(null);

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setFieldError('Vui lòng nhập địa chỉ email hợp lệ.');
      return;
    }
    if (password.length < 6) {
      setFieldError('Mật khẩu cần tối thiểu 6 ký tự.');
      return;
    }

    setLoading(true);
    try {
      const loggedUser = await login(email.trim(), password);
      toast.success(`Chào mừng ${loggedUser.full_name} trở lại!`);
      router.push(safeRedirect || getRoleHomePath(loggedUser.role));
    } catch (err) {
      setFieldError(err instanceof ApiError ? err.message : 'Email hoặc mật khẩu không chính xác.');
    } finally {
      setLoading(false);
    }
  }

  async function handleRegisterSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFieldError(null);

    if (fullName.trim().length < 2) {
      setFieldError('Vui lòng nhập họ và tên đầy đủ.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(regEmail.trim())) {
      setFieldError('Địa chỉ email không đúng định dạng.');
      return;
    }
    if (regPassword.length < 6) {
      setFieldError('Mật khẩu cần tối thiểu 6 ký tự.');
      return;
    }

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
      router.push(getRoleHomePath(created.role));
    } catch (err) {
      setFieldError(err instanceof ApiError ? err.message : 'Không thể tạo tài khoản lúc này.');
    } finally {
      setLoading(false);
    }
  }

  function handleForgotPassword() {
    toast.info('Vui lòng gửi email từ địa chỉ đã đăng ký tới hotro@kiostudy.vn để được cấp lại mật khẩu.');
  }

  return (
    <main className="mx-auto flex min-h-[calc(100vh-65px)] max-w-5xl items-center justify-center px-4 py-10 sm:px-6">
      <div className="grid w-full overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xl lg:grid-cols-12">
        {/* Left Banner — Nền sao pastel đồng bộ logo KIOSTUDY */}
        <div className="bg-kio-sparkles flex flex-col justify-between border-b border-sky-200/80 p-8 text-slate-900 lg:col-span-5 lg:border-b-0 lg:border-r">
          <div className="space-y-4">
            <div className="inline-flex h-20 w-20 items-center justify-center overflow-hidden rounded-2xl bg-white p-1 shadow-md ring-2 ring-white/90">
              <Image
                src="/logo.png"
                alt="KIOSTUDY Logo"
                width={80}
                height={80}
                className="h-full w-full object-cover"
              />
            </div>
            <h1 className="text-2xl font-extrabold leading-tight text-slate-900">
              Học tập có khó, có bạn đây!
            </h1>
            <p className="text-sm leading-relaxed text-slate-700">
              Không gian học tập kết nối Học sinh, Phụ huynh và Cố vấn dành riêng cho chương trình
              GDPT 2018 lớp 6–12.
            </p>
          </div>

          <div className="mt-8 rounded-2xl border border-sky-200/80 bg-white/85 p-4 text-xs text-slate-700 shadow-sm backdrop-blur-sm">
            <div className="flex items-center gap-1.5 font-extrabold text-indigo-700">
              <Sparkles className="h-4 w-4 text-amber-500" />
              <span>Tặng 14 ngày trải nghiệm mở rộng</span>
            </div>
            <p className="mt-1">
              Mở khóa ngay AI Chẩn đoán lỗ hổng, Flashcard 3D, Học nhóm Pomodoro và Kho đề luyện
              thi chuẩn.
            </p>
          </div>
        </div>

        {/* Right Form */}
        <div className="p-6 sm:p-8 lg:col-span-7">
          <div className="mb-6 flex items-center justify-between gap-3">
            <h2 className="text-xl font-extrabold text-slate-900">
              {tab === 'login' ? 'Đăng nhập tài khoản' : 'Tạo tài khoản mới'}
            </h2>
            <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-bold">
              <button
                type="button"
                onClick={() => {
                  setTab('login');
                  setFieldError(null);
                }}
                className={`rounded-lg px-3 py-1.5 transition ${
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
                }}
                className={`rounded-lg px-3 py-1.5 transition ${
                  tab === 'register' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600'
                }`}
              >
                Đăng ký
              </button>
            </div>
          </div>

          {fieldError && (
            <div className="mb-4 rounded-xl bg-rose-50 px-4 py-3 text-xs font-bold text-rose-700 ring-1 ring-rose-200">
              {fieldError}
            </div>
          )}

          {tab === 'login' ? (
            <form onSubmit={(e) => void handleLoginSubmit(e)} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-bold text-slate-700">Email</label>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                  placeholder="nhapemail@domain.com"
                />
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-700">Mật khẩu</label>
                  <button
                    type="button"
                    onClick={handleForgotPassword}
                    className="text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                  >
                    Quên mật khẩu?
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Nhập mật khẩu của bạn"
                    className="w-full rounded-xl border border-slate-300 py-2.5 pl-3.5 pr-10 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-extrabold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60"
              >
                <LogIn className="h-4 w-4" />
                <span>{loading ? 'Đang đăng nhập...' : 'Đăng nhập'}</span>
              </button>
            </form>
          ) : (
            <form onSubmit={(e) => void handleRegisterSubmit(e)} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-bold text-slate-700">Họ và tên</label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Nguyễn Minh Anh"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700">Vai trò</label>
                  <select
                    value={regRole}
                    onChange={(e) =>
                      setRegRole(e.target.value as 'STUDENT' | 'PARENT' | 'MENTOR')
                    }
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-semibold focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="STUDENT">Học sinh</option>
                    <option value="PARENT">Phụ huynh</option>
                    <option value="MENTOR">Cố vấn học tập</option>
                  </select>
                </div>

                {regRole === 'STUDENT' && (
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-slate-700">
                      Khối lớp
                    </label>
                    <select
                      value={regGrade}
                      onChange={(e) => setRegGrade(Number(e.target.value))}
                      className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-semibold focus:border-indigo-500 focus:outline-none"
                    >
                      {[6, 7, 8, 9, 10, 11, 12].map((g) => (
                        <option key={g} value={g}>
                          Lớp {g}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-bold text-slate-700">Email</label>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  placeholder="nhapemail@domain.com"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-bold text-slate-700">
                  Mật khẩu (tối thiểu 6 ký tự)
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    placeholder="Tạo mật khẩu an toàn"
                    className="w-full rounded-xl border border-slate-300 py-2.5 pl-3.5 pr-10 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-extrabold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60"
              >
                <UserPlus className="h-4 w-4" />
                <span>{loading ? 'Đang tạo tài khoản...' : 'Đăng ký miễn phí'}</span>
              </button>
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
        <main className="mx-auto max-w-5xl px-4 py-16 text-center text-sm text-slate-500">
          Đang tải...
        </main>
      }
    >
      <AuthFormContent />
    </Suspense>
  );
}
