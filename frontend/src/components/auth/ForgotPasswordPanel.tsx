'use client';

import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  RefreshCw,
} from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import { useToast } from '@/components/ui/ToastProvider';

export default function ForgotPasswordPanel({
  initialEmail = '',
  onBackToLogin,
}: {
  initialEmail?: string;
  onBackToLogin: (prefillEmail?: string) => void;
}) {
  const toast = useToast();

  const [step, setStep] = useState<1 | 2>(1);
  const [email, setEmail] = useState(initialEmail);
  const [otp, setOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [websiteHp, setWebsiteHp] = useState('');

  const [cooldown, setCooldown] = useState(0);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  async function requestResetOtp(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setErrorMsg(null);

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setErrorMsg('Vui lòng nhập địa chỉ email hợp lệ.');
      return;
    }

    setLoading(true);
    try {
      const res = await apiFetch<{ message: string; cooldown_seconds?: number }>(
        '/api/auth/forgot-password/request-otp',
        {
          method: 'POST',
          body: { email: email.trim(), website_hp: websiteHp },
          skipAuth: true,
        }
      );
      setInfoMsg(res.message);
      setCooldown(res.cooldown_seconds || 60);
      setStep(2);
      toast.success('Đã gửi yêu cầu mã khôi phục về hộp thư!');
    } catch (err) {
      if (err instanceof ApiError) {
        const retry =
          err.details && typeof err.details === 'object'
            ? Number((err.details as Record<string, unknown>).retry_after_seconds || 0)
            : 0;
        if (retry > 0) setCooldown(retry);
        setErrorMsg(err.message);
      } else {
        setErrorMsg('Không thể gửi mã khôi phục lúc này.');
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyReset(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);

    if (!/^\d{6}$/.test(otp.trim())) {
      setErrorMsg('Mã xác thực phải gồm đúng 6 chữ số.');
      return;
    }
    if (newPassword.length < 8) {
      setErrorMsg('Mật khẩu mới cần tối thiểu 8 ký tự.');
      return;
    }
    if (confirmPassword !== newPassword) {
      setErrorMsg('Mật khẩu nhập lại chưa khớp.');
      return;
    }

    setLoading(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/forgot-password/verify-reset', {
        method: 'POST',
        body: {
          email: email.trim(),
          otp: otp.trim(),
          new_password: newPassword,
        },
        skipAuth: true,
      });
      toast.success(res.message || 'Đặt lại mật khẩu thành công!');
      onBackToLogin(email.trim());
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Không thể đặt lại mật khẩu.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <button
        type="button"
        onClick={() => onBackToLogin(email.trim())}
        className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-slate-900"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> Quay lại Đăng nhập
      </button>

      {errorMsg && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
          {errorMsg}
        </div>
      )}

      {infoMsg && step === 2 && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-900">
          {infoMsg} (Kiểm tra thêm mục <strong>Thư rác/Spam</strong> nếu chưa thấy trong hộp thư đến.)
        </div>
      )}

      {step === 1 ? (
        <form onSubmit={(e) => void requestResetOtp(e)} noValidate className="space-y-4">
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
            <label className="kio-label">Email đã đăng ký tài khoản</label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nhapemail@gmail.com"
                className="kio-input min-h-[44px] pl-10"
              />
            </div>
          </div>

          <button type="submit" disabled={loading} className="kio-btn-primary min-h-[44px] w-full py-3">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
            <span>{loading ? 'Đang gửi mã...' : 'Gửi mã khôi phục về Email'}</span>
          </button>
        </form>
      ) : (
        <form onSubmit={(e) => void handleVerifyReset(e)} noValidate className="space-y-4">
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-sm font-semibold text-slate-700">Mã xác thực OTP (6 số)</label>
              <button
                type="button"
                disabled={cooldown > 0 || loading}
                onClick={() => void requestResetOtp()}
                className="inline-flex items-center gap-1 text-xs font-bold text-[#1B3142] hover:underline disabled:cursor-not-allowed disabled:text-slate-400"
              >
                <RefreshCw className="h-3 w-3" />
                {cooldown > 0 ? `Gửi lại sau ${cooldown}s` : 'Gửi lại mã'}
              </button>
            </div>
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="000000"
              className="kio-input kio-num min-h-[48px] text-center font-mono text-xl font-extrabold tracking-[0.4em]"
              required
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="kio-label">Mật khẩu mới (≥ 8 ký tự)</label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type={showNew ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Tối thiểu 8 ký tự"
                  className="kio-input min-h-[44px] pl-10 pr-11"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowNew((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                >
                  {showNew ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="kio-label">Nhập lại mật khẩu mới</label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type={showConfirm ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Nhập lại mật khẩu"
                  className="kio-input min-h-[44px] pl-10 pr-11"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                >
                  {showConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {confirmPassword.length > 0 && confirmPassword !== newPassword ? (
                <p className="kio-field-error">Mật khẩu nhập lại chưa khớp.</p>
              ) : newPassword.length >= 8 && confirmPassword === newPassword ? (
                <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Mật khẩu trùng khớp
                </p>
              ) : null}
            </div>
          </div>

          <button type="submit" disabled={loading} className="kio-btn-primary min-h-[44px] w-full py-3">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
            <span>{loading ? 'Đang cập nhật...' : 'Đặt lại mật khẩu'}</span>
          </button>
        </form>
      )}
    </div>
  );
}
