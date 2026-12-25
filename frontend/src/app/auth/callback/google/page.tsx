'use client';

import React, { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  CheckCircle2,
  GraduationCap,
  Loader2,
  Sparkles,
  User,
  Users,
} from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import { getRoleHomePath, useAuth, type AuthUser } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/ToastProvider';

interface OnboardingProfile {
  email: string;
  full_name: string;
  avatar_url: string | null;
}

function GoogleCallbackContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { setAuthSession } = useAuth();
  const toast = useToast();

  const calledRef = useRef(false);

  const [status, setStatus] = useState<'loading' | 'onboarding' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [onboardingToken, setOnboardingToken] = useState<string>('');
  const [googleProfile, setGoogleProfile] = useState<OnboardingProfile | null>(null);
  const [redirectTarget, setRedirectTarget] = useState<string | null>(null);

  const [fullName, setFullName] = useState<string>('');
  const [role, setRole] = useState<'STUDENT' | 'PARENT' | 'MENTOR'>('STUDENT');
  const [gradeLevel, setGradeLevel] = useState<number>(10);
  const [submitting, setSubmitting] = useState<boolean>(false);

  useEffect(() => {
    if (calledRef.current) return;
    calledRef.current = true;

    const oauthError = searchParams.get('error');
    if (oauthError) {
      setStatus('error');
      setErrorMsg(
        oauthError === 'access_denied'
          ? 'Bạn đã hủy đăng nhập bằng Google. Bạn có thể thử lại hoặc đăng nhập bằng Email bất kỳ lúc nào.'
          : 'Không thể xác thực tài khoản Google. Vui lòng thử lại.'
      );
      return;
    }

    const code = searchParams.get('code');
    const state = searchParams.get('state');
    if (!code || !state) {
      setStatus('error');
      setErrorMsg('Thiếu mã xác thực từ Google. Vui lòng quay lại trang Đăng nhập và thử lại.');
      return;
    }

    async function exchangeCode() {
      try {
        const res = await apiFetch<{
          status: 'LOGGED_IN' | 'NEEDS_ONBOARDING';
          token?: string;
          user?: AuthUser;
          onboarding_token?: string;
          profile?: OnboardingProfile;
          redirect?: string | null;
        }>('/api/auth/google/callback', {
          method: 'POST',
          skipAuth: true,
          body: { code, state },
        });

        if (res.status === 'LOGGED_IN' && res.token && res.user) {
          setAuthSession(res.token, res.user);
          toast.success(`Chào mừng ${res.user.full_name} đến với KIOSTUDY!`);
          const dest =
            res.redirect && res.redirect.startsWith('/') && !res.redirect.startsWith('//')
              ? res.redirect
              : getRoleHomePath(res.user.role);
          router.replace(dest);
          return;
        }

        if (res.status === 'NEEDS_ONBOARDING' && res.onboarding_token && res.profile) {
          setOnboardingToken(res.onboarding_token);
          setGoogleProfile(res.profile);
          setFullName(res.profile.full_name || '');
          setRedirectTarget(res.redirect || null);
          setStatus('onboarding');
          return;
        }

        throw new Error('Phản hồi xác thực Google không hợp lệ.');
      } catch (err) {
        setStatus('error');
        setErrorMsg(
          err instanceof ApiError
            ? err.message
            : 'Phiên đăng nhập Google đã hết hạn hoặc không hợp lệ. Vui lòng thử lại.'
        );
      }
    }

    void exchangeCode();
  }, [searchParams, router, setAuthSession, toast]);

  async function handleCompleteOnboarding(e: React.FormEvent) {
    e.preventDefault();
    if (fullName.trim().length < 2) {
      toast.error('Vui lòng nhập họ và tên đầy đủ (tối thiểu 2 ký tự).');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser; message: string }>(
        '/api/auth/google/complete-onboarding',
        {
          method: 'POST',
          skipAuth: true,
          body: {
            onboarding_token: onboardingToken,
            full_name: fullName.trim(),
            role,
            grade_level: role === 'STUDENT' ? gradeLevel : undefined,
          },
        }
      );

      setAuthSession(res.token, res.user);
      toast.success(res.message || 'Hoàn tất hồ sơ KIOSTUDY thành công!');
      const dest =
        redirectTarget && redirectTarget.startsWith('/') && !redirectTarget.startsWith('//')
          ? redirectTarget
          : getRoleHomePath(res.user.role);
      router.replace(dest);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể hoàn tất hồ sơ lúc này.');
    } finally {
      setSubmitting(false);
    }
  }

  if (status === 'loading') {
    return (
      <main className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center px-4 text-center">
        <div className="kio-card w-full space-y-4 p-8">
          <Loader2 className="mx-auto h-10 w-10 animate-spin text-[#3B7A14]" />
          <h1 className="text-lg font-extrabold text-slate-900">
            Đang xác thực tài khoản Google...
          </h1>
          <p className="text-xs text-slate-500">
            Vui lòng chờ trong giây lát, hệ thống đang đồng bộ hồ sơ KIOSTUDY an toàn cho bạn.
          </p>
        </div>
      </main>
    );
  }

  if (status === 'error') {
    return (
      <main className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center px-4 text-center">
        <div className="kio-card w-full space-y-4 p-8">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-100 text-rose-600">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <h1 className="text-lg font-extrabold text-slate-900">Không thể đăng nhập bằng Google</h1>
          <p className="text-xs leading-relaxed text-slate-600">{errorMsg}</p>
          <Link
            href="/auth"
            className="kio-btn-primary inline-flex min-h-[44px] w-full items-center justify-center gap-2 py-2.5 text-sm"
          >
            <ArrowLeft className="h-4 w-4" /> Quay lại trang Đăng nhập
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-[75vh] max-w-lg items-center justify-center px-4 py-10">
      <form
        onSubmit={(e) => void handleCompleteOnboarding(e)}
        className="kio-card w-full space-y-5 p-6 sm:p-8"
      >
        <div className="text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-extrabold text-emerald-800">
            <Sparkles className="h-3.5 w-3.5" /> Hoàn tất hồ sơ KIOSTUDY (10 giây)
          </span>
          <h1 className="mt-2.5 text-xl font-extrabold text-slate-900 sm:text-2xl">
            Chào mừng bạn mới!
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Chọn vai trò của bạn để KIOSTUDY mở đúng không gian học tập phù hợp nhất.
          </p>
        </div>

        {/* Google Verified Account Pill */}
        {googleProfile && (
          <div className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3.5">
            {googleProfile.avatar_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={googleProfile.avatar_url}
                alt={googleProfile.full_name}
                className="h-11 w-11 rounded-full border-2 border-white object-cover shadow-sm"
              />
            ) : (
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#1B3142] font-bold text-white">
                {googleProfile.full_name.slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-emerald-900">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                <span>Email Google đã xác thực</span>
              </div>
              <div className="truncate text-xs font-semibold text-slate-700">
                {googleProfile.email}
              </div>
            </div>
          </div>
        )}

        <div>
          <label className="kio-label">Họ và tên hiển thị</label>
          <div className="relative">
            <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              required
              minLength={2}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Nguyễn Minh Anh"
              className="kio-input min-h-[44px] pl-10"
            />
          </div>
        </div>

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
              const active = role === r.code;
              return (
                <button
                  key={r.code}
                  type="button"
                  onClick={() => setRole(r.code)}
                  className={`flex min-h-[60px] flex-col items-center justify-center gap-1 rounded-xl border p-2.5 text-xs font-bold transition ${
                    active
                      ? 'border-[#3B7A14] bg-meadow-50 text-meadow-900 ring-2 ring-[#3B7A14]/20'
                      : 'border-slate-200 bg-slate-50/70 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <Icon className={`h-4 w-4 ${active ? 'text-[#3B7A14]' : 'text-slate-400'}`} />
                  <span>{r.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {role === 'STUDENT' && (
          <div>
            <label className="kio-label">Khối lớp của bạn (6–12)</label>
            <div className="grid grid-cols-7 gap-1.5">
              {[6, 7, 8, 9, 10, 11, 12].map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGradeLevel(g)}
                  className={`kio-num min-h-[40px] rounded-xl border py-1.5 text-xs font-extrabold transition ${
                    gradeLevel === g
                      ? 'border-[#3B7A14] bg-[#3B7A14] text-white shadow-sm'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="kio-btn-primary min-h-[44px] w-full py-3 text-sm"
        >
          {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          <span>{submitting ? 'Đang khởi tạo hồ sơ...' : 'Bắt đầu học ngay'}</span>
        </button>
      </form>
    </main>
  );
}

export default function GoogleCallbackPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-md px-4 py-16 text-center text-sm text-slate-500">
          Đang xử lý đăng nhập Google...
        </div>
      }
    >
      <GoogleCallbackContent />
    </Suspense>
  );
}
