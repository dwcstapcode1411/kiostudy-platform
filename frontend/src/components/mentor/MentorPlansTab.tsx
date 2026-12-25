'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Check, Crown, Loader2, Sparkles } from 'lucide-react';
import { apiFetch, ApiError, formatVnd } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/ToastProvider';

interface MentorPlanItem {
  id: number;
  code: string;
  name: string;
  monthly_price: number;
  daily_ai_limit: number;
  max_attachments_per_grade: number;
  max_file_mb: number;
  platform_fee_discount_pct: number;
  badge_text: string | null;
  features_json?: { highlights?: string[] } | null;
  is_active: boolean;
}

export default function MentorPlansTab({
  currentPlanCode,
  onPlanChanged,
}: {
  currentPlanCode: string;
  onPlanChanged: () => Promise<void> | void;
}) {
  const { refreshUser } = useAuth();
  const toast = useToast();

  const [plans, setPlans] = useState<MentorPlanItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [subscribingCode, setSubscribingCode] = useState<string | null>(null);

  const loadPlans = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ plans: MentorPlanItem[] }>('/api/billing/plans?target_role=MENTOR');
      setPlans((res.plans || []).filter((p) => p.is_active));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải danh sách gói Cố vấn.');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);

  async function handleSubscribe(code: string) {
    setSubscribingCode(code);
    try {
      const res = await apiFetch<{ message: string }>('/api/billing/subscribe', {
        method: 'POST',
        body: { plan_code: code, billing_cycle: 'MONTHLY' },
      });
      toast.success(res.message);
      await refreshUser();
      await onPlanChanged();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể nâng cấp gói Cố vấn.');
    } finally {
      setSubscribingCode(null);
    }
  }

  if (loading) {
    return (
      <div className="kio-card flex items-center justify-center gap-2 py-14 text-xs font-bold text-slate-500">
        <Loader2 className="h-5 w-5 animate-spin text-ocean-600" />
        Đang tải bảng giá gói Cố vấn...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="rounded-3xl border border-amber-200 bg-gradient-to-r from-amber-50 via-white to-ocean-50 p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-3 py-0.5 text-[11px] font-extrabold text-amber-900">
              <Crown className="h-3.5 w-3.5" /> MENTOR SAAS PLANS
            </span>
            <h3 className="mt-1.5 text-lg font-extrabold text-slate-900">
              Nâng cấp Trợ lý AI Chấm bài &amp; Ưu tiên hiển thị Cố vấn
            </h3>
            <p className="mt-0.5 text-xs text-slate-600">
              Tiết kiệm 70% thời gian chấm bài tập về nhà, nhận huy hiệu nổi bật và giảm ngay 2% phí
              nền tảng với gói Cố vấn Master.
            </p>
          </div>
          <span className="rounded-2xl bg-white px-4 py-2 text-xs font-extrabold text-ocean-900 shadow-sm ring-1 ring-ocean-200">
            Gói hiện tại: <span className="text-ocean-600">{currentPlanCode}</span>
          </span>
        </div>
      </div>

      <div className="grid gap-5 md:grid-cols-3">
        {plans.map((p) => {
          const isCurrent = p.code === currentPlanCode;
          const isMaster = p.code === 'MENTOR_MASTER';
          const isPro = p.code === 'MENTOR_PRO';
          const highlights = p.features_json?.highlights || [];

          return (
            <div
              key={p.id}
              className={`relative flex flex-col justify-between rounded-3xl border-2 bg-white p-6 shadow-sm transition ${
                isMaster
                  ? 'border-amber-400 shadow-amber-100/80'
                  : isPro
                    ? 'border-ocean-400 shadow-ocean-100/80'
                    : 'border-slate-200'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`rounded-full px-3 py-0.5 text-[11px] font-extrabold ${
                      isMaster
                        ? 'bg-amber-100 text-amber-900'
                        : isPro
                          ? 'bg-ocean-100 text-ocean-900'
                          : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {p.badge_text || p.code}
                  </span>
                  {isCurrent && (
                    <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-extrabold text-emerald-800">
                      Đang sử dụng
                    </span>
                  )}
                </div>

                <h4 className="mt-3 text-lg font-extrabold text-slate-900">{p.name}</h4>
                <div className="mt-2 flex items-baseline gap-1">
                  <span className="kio-num text-3xl font-extrabold text-slate-900">
                    {p.monthly_price === 0 ? '0đ' : formatVnd(p.monthly_price)}
                  </span>
                  <span className="text-xs font-semibold text-slate-500">/ tháng</span>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2 rounded-2xl bg-slate-50 p-3 text-center text-[11px]">
                  <div>
                    <div className="kio-num text-sm font-extrabold text-ocean-700">
                      {p.daily_ai_limit} lượt
                    </div>
                    <div className="text-slate-500">AI chấm / ngày</div>
                  </div>
                  <div>
                    <div className="kio-num text-sm font-extrabold text-amber-700">
                      {p.max_attachments_per_grade} tệp
                    </div>
                    <div className="text-slate-500">Tối đa {p.max_file_mb}MB</div>
                  </div>
                </div>

                <ul className="mt-4 space-y-2 text-xs text-slate-700">
                  {highlights.map((h, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                      <span>{h}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <button
                type="button"
                disabled={isCurrent || subscribingCode !== null}
                onClick={() => void handleSubscribe(p.code)}
                className={`mt-6 inline-flex w-full items-center justify-center gap-1.5 rounded-2xl py-3 text-xs font-extrabold transition ${
                  isCurrent
                    ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                    : isMaster
                      ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-md hover:brightness-105'
                      : 'bg-ocean-600 text-white shadow-sm hover:bg-ocean-700'
                }`}
              >
                {subscribingCode === p.code ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                {isCurrent ? 'Đang sử dụng gói này' : `Chọn gói ${p.name}`}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
