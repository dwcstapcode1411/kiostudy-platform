'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Award,
  CheckCircle2,
  FileSignature,
  ShieldCheck,
  Sparkles,
  Upload,
  Wallet,
} from 'lucide-react';
import { apiFetch, ApiError, formatVnd } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import RichContent from '@/components/RichContent';
import RoleGuard from '@/components/RoleGuard';
import PlanStatusBadge from '@/components/billing/PlanStatusBadge';
import { PageSkeleton } from '@/components/ui/Skeleton';
import EmptyState from '@/components/ui/EmptyState';
import {
  SavannaBackdrop,
  WildlifeMascot,
  WoodenSignBadge,
} from '@/components/theme/WildlifeTheme';
import MentorInboxTab from '@/components/mentor/MentorInboxTab';
import MentorAiCopilotTab, {
  type PreselectedAttachmentContext,
} from '@/components/mentor/MentorAiCopilotTab';
import MentorPlansTab from '@/components/mentor/MentorPlansTab';

interface MentorProfileMe {
  user_id: number;
  full_name: string;
  mentor_type: string;
  bio: string | null;
  hourly_rate: string | number;
  verification_step: number;
  verification_status: string;
  id_card_doc_ref: string | null;
  credential_doc_ref: string | null;
  rating_avg: string | number;
  wallet_balance: string | number;
  bonus_points: number;
  active_mentor_plan_code?: string;
}

interface MentorSession {
  id: number;
  contract_id: number | null;
  contract_code: string | null;
  session_type: string;
  student_name: string;
  student_school: string | null;
  scheduled_at: string;
  focus_gap_note: string | null;
  status: string;
  ai_mastery_score: number | null;
  mentor_approved: boolean;
  concept_gap_pct: number | null;
  operation_gap_pct: number | null;
  comprehension_gap_pct: number | null;
}

export default function MentorPortalPage() {
  return (
    <RoleGuard allowedRoles={['MENTOR', 'SUPER_ADMIN']}>
      <MentorPortalContent />
    </RoleGuard>
  );
}

function MentorPortalContent() {
  const { user, loading: authLoading } = useAuth();
  const [profile, setProfile] = useState<MentorProfileMe | null>(null);
  const [sessions, setSessions] = useState<MentorSession[]>([]);
  const [loading, setLoading] = useState(true);

  const [stepNum, setStepNum] = useState<1 | 2>(1);
  const [docRef, setDocRef] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [activeTab, setActiveTab] = useState<'overview' | 'inbox' | 'ai-grading' | 'plans'>('overview');
  const [preselectedAttachment, setPreselectedAttachment] =
    useState<PreselectedAttachmentContext | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const tab = sp.get('tab');
    if (tab === 'inbox' || tab === 'ai-grading' || tab === 'plans') {
      setActiveTab(tab);
    }
    const attId = Number(sp.get('attachmentId') || 0);
    const cId = Number(sp.get('contractId') || 0);
    const sId = Number(sp.get('studentId') || 0);
    const chKey = sp.get('channelKey') || '';
    if (attId > 0 && cId > 0 && sId > 0 && chKey) {
      setPreselectedAttachment({
        attachmentId: attId,
        contractId: cId,
        studentId: sId,
        channelKey: chKey,
      });
      setActiveTab('ai-grading');
    }
  }, []);

  const loadPortal = useCallback(async () => {
    if (!user) return;
    try {
      const [pRes, sRes] = await Promise.all([
        apiFetch<{ profile: MentorProfileMe | null }>('/api/mentors/me'),
        apiFetch<{ sessions: MentorSession[] }>('/api/contracts/sessions'),
      ]);
      setProfile(pRes.profile);
      setSessions(sRes.sessions || []);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!authLoading) {
      if (user && (user.role === 'MENTOR' || user.role === 'SUPER_ADMIN')) {
        void loadPortal();
      } else {
        setLoading(false);
      }
    }
  }, [user, authLoading, loadPortal]);

  async function handleVerifyStep(e: React.FormEvent) {
    e.preventDefault();
    if (!docRef.trim()) return;
    setSubmitting(true);
    setNotice(null);
    try {
      const res = await apiFetch<{ message: string }>('/api/mentors/verify-step', {
        method: 'POST',
        body: { step: stepNum, doc_ref: docRef.trim() },
      });
      setDocRef('');
      setNotice({ type: 'ok', text: res.message });
      await loadPortal();
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Không thể nộp hồ sơ xác thực.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmSession(sessionId: number) {
    setNotice(null);
    try {
      const res = await apiFetch<{ message: string }>(`/api/contracts/sessions/${sessionId}/mentor-confirm`, {
        method: 'PATCH',
        body: { mentor_feedback: 'Đã xác nhận nghiệm thu buổi học từ Cổng Cố vấn.' },
      });
      setNotice({ type: 'ok', text: res.message });
      await loadPortal();
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Không thể xác nhận nghiệm thu.',
      });
    }
  }

  if (authLoading || loading) {
    return <PageSkeleton />;
  }

  if (!user || (user.role !== 'MENTOR' && user.role !== 'SUPER_ADMIN')) {
    return (
      <main className="mx-auto max-w-xl px-4 py-16">
        <EmptyState
          icon={Award}
          title="Khu vực dành cho Cố vấn học tập"
          description="Vui lòng đăng nhập bằng tài khoản Cố vấn để quản lý hồ sơ xác thực 3 bước, lịch dạy kèm và ví thù lao."
          actionLabel="Đăng nhập Cố vấn"
          actionHref="/auth"
        />
      </main>
    );
  }

  const step = profile?.verification_step ?? 0;

  return (
    <main className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6">
      {/* Header + Wallet — Nhánh Warm Savanna */}
      <section className="grid gap-6 lg:grid-cols-12">
        <div className="relative overflow-hidden rounded-3xl border-2 border-[#EFC68E] p-6 pb-12 text-slate-900 shadow-kio-savanna sm:p-8 sm:pb-14 lg:col-span-8">
          <SavannaBackdrop compact />
          <div className="relative flex items-start justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <WoodenSignBadge icon={<ShieldCheck className="h-3.5 w-3.5" />}>
                  CỔNG CỐ VẤN KIOSTUDY
                </WoodenSignBadge>
                <PlanStatusBadge size="sm" />
              </div>
              <h1 className="font-display mt-2 text-2xl font-extrabold text-[#522F1C] sm:text-3xl">
                Xin chào Cố vấn {user.full_name}
              </h1>
              <p className="mt-1 text-xs font-semibold text-slate-700 sm:text-sm">
                Trạng thái hồ sơ:{' '}
                <strong className="text-meadow-800">
                  {profile?.verification_status || 'VERIFIED_ACTIVE'}
                </strong>{' '}
                (Bước {step}/3)
              </p>
            </div>
            <WildlifeMascot animal="deer" size={72} className="hidden sm:block" />
          </div>

          {/* 3-Step Verification Progress */}
          <div className="relative mt-6 grid grid-cols-3 gap-3">
            {[
              { num: 1, title: 'Bước 1: CCCD / Thẻ SV' },
              { num: 2, title: 'Bước 2: Chứng chỉ / HSG' },
              { num: 3, title: 'Bước 3: Trường duyệt' },
            ].map((s) => (
              <div
                key={s.num}
                className={`rounded-2xl border-2 p-3 text-xs font-bold ${
                  step >= s.num
                    ? 'border-meadow-300 bg-white/95 text-meadow-900 shadow-kio-sm'
                    : 'border-[#EFE0C9] bg-white/75 text-slate-500'
                }`}
              >
                <div className="flex items-center gap-1">
                  <CheckCircle2
                    className={`h-4 w-4 shrink-0 ${step >= s.num ? 'text-meadow-600' : 'text-slate-300'}`}
                  />
                  <span>{s.title}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Wallet + Bonus Points */}
        <div className="flex flex-col justify-between rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-extrabold uppercase text-slate-500">
                <Wallet className="h-4 w-4 text-emerald-600" /> Ví thù lao Cố vấn
              </span>
              <span className="text-xs font-bold text-amber-600">
                {profile?.rating_avg || '5.00'} ★
              </span>
            </div>
            <div className="text-3xl font-extrabold text-emerald-700">
              {formatVnd(profile?.wallet_balance || 0)}
            </div>

            <div className="rounded-2xl bg-amber-50 p-3.5 text-xs ring-1 ring-amber-200">
              <div className="flex items-center gap-1.5 font-extrabold text-amber-900">
                <Sparkles className="h-4 w-4 text-amber-500" /> Quỹ thưởng tiến bộ (Bonus Points)
              </div>
              <div className="mt-1 text-xl font-extrabold text-amber-800">
                {profile?.bonus_points || 0} điểm thưởng
              </div>
              <p className="mt-0.5 text-[11px] text-amber-700">
                Cộng +20 điểm mỗi buổi học sinh đạt Bằng chứng ngược ≥ 80%.
              </p>
            </div>
          </div>

          <Link
            href="/contracts"
            className="mt-4 flex items-center justify-center gap-2 rounded-2xl bg-indigo-50 px-4 py-2.5 text-xs font-extrabold text-indigo-700 hover:bg-indigo-100"
          >
            <FileSignature className="h-4 w-4" /> Xem tất cả Hợp đồng 3 bên
          </Link>
        </div>
      </section>

      {notice && (
        <div
          className={`rounded-2xl px-4 py-3 text-sm font-bold ${
            notice.type === 'ok'
              ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200'
              : 'bg-rose-50 text-rose-700 ring-1 ring-rose-200'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Thanh chuyển tab Cổng Cố vấn */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#EFE0C9] bg-white p-1.5 shadow-sm">
        {[
          { id: 'overview', label: 'Tổng quan & Lịch dạy' },
          { id: 'inbox', label: 'Hộp thư Bài tập' },
          { id: 'ai-grading', label: 'AI Chấm bài (Copilot)' },
          { id: 'plans', label: `Gói Cố vấn (${profile?.active_mentor_plan_code || 'MENTOR_FREE'})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id as typeof activeTab)}
            className={`rounded-xl px-4 py-2 text-xs font-extrabold transition sm:text-sm ${
              activeTab === t.id
                ? 'bg-[#1B3142] text-white shadow-sm'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {activeTab === 'inbox' && (
        <MentorInboxTab
          onSelectForAiGrade={(payload) => {
            setPreselectedAttachment(payload);
            setActiveTab('ai-grading');
          }}
        />
      )}

      {activeTab === 'ai-grading' && (
        <MentorAiCopilotTab
          preselected={preselectedAttachment}
          onClearPreselected={() => setPreselectedAttachment(null)}
          onOpenPlansTab={() => setActiveTab('plans')}
        />
      )}

      {activeTab === 'plans' && (
        <MentorPlansTab
          currentPlanCode={profile?.active_mentor_plan_code || 'MENTOR_FREE'}
          onPlanChanged={loadPortal}
        />
      )}

      {activeTab === 'overview' && (
      <div className="grid gap-8 lg:grid-cols-12">
        {/* Submit Verification Step Form */}
        <form
          onSubmit={(e) => void handleVerifyStep(e)}
          className="h-fit space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-4"
        >
          <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
            <Upload className="h-4 w-4 text-indigo-600" />
            Nộp / Cập nhật hồ sơ xác thực
          </h2>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-slate-700">Chọn bước nộp</label>
            <select
              value={stepNum}
              onChange={(e) => setStepNum(Number(e.target.value) as 1 | 2)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold"
            >
              <option value={1}>Bước 1 – Thẻ HSG / Sinh viên / CCCD</option>
              <option value={2}>Bước 2 – Chứng chỉ / Bảng điểm học lực</option>
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-slate-700">
              Mã tệp / Đường dẫn minh chứng
            </label>
            <input
              type="text"
              required
              value={docRef}
              onChange={(e) => setDocRef(e.target.value)}
              placeholder="VD: the_sinh_vien_hust_2026.pdf"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-2xl bg-indigo-600 px-4 py-2.5 text-xs font-extrabold text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {submitting ? 'Đang gửi duyệt...' : `Gửi minh chứng Bước ${stepNum}`}
          </button>
        </form>

        {/* Active Sessions with 3-axis AI gaps */}
        <section className="space-y-4 lg:col-span-8">
          <h2 className="text-lg font-extrabold text-slate-900">
            Buổi học thử &amp; Hợp đồng đang phụ trách ({sessions.length})
          </h2>

          <div className="space-y-3">
            {sessions.map((s) => (
              <div
                key={s.id}
                className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="rounded-lg bg-indigo-50 px-2.5 py-0.5 text-xs font-extrabold text-indigo-700">
                      {s.session_type} #{s.id} {s.contract_code ? `· ${s.contract_code}` : ''}
                    </span>
                    <h3 className="mt-1 text-sm font-extrabold text-slate-900">
                      Học sinh: {s.student_name}{' '}
                      <span className="font-medium text-slate-500">({s.student_school})</span>
                    </h3>
                  </div>
                  <span className="rounded-full bg-slate-100 px-3 py-1 text-[11px] font-extrabold text-slate-700">
                    {s.status}
                  </span>
                </div>

                {s.focus_gap_note && (
                  <div className="text-xs text-slate-600">
                    <RichContent content={s.focus_gap_note} />
                  </div>
                )}

                {/* 3-axis AI Gaps of Student */}
                {s.concept_gap_pct !== null && (
                  <div className="grid grid-cols-3 gap-2 rounded-2xl bg-slate-50 p-3 text-center text-[11px] font-bold">
                    <div className="text-indigo-700">Khái niệm: {s.concept_gap_pct}%</div>
                    <div className="text-sky-700">Thao tác: {s.operation_gap_pct}%</div>
                    <div className="text-amber-700">Đọc hiểu: {s.comprehension_gap_pct}%</div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                  <span className="text-xs font-bold text-slate-600">
                    Bằng chứng ngược:{' '}
                    {s.ai_mastery_score !== null ? `${s.ai_mastery_score}/100` : 'Chưa nộp'}
                  </span>

                  <div className="flex gap-2">
                    {s.contract_id && (
                      <Link
                        href={`/contracts/${s.contract_id}`}
                        className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                      >
                        Mở hợp đồng
                      </Link>
                    )}

                    {s.status !== 'VERIFIED_DONE' && (s.ai_mastery_score ?? 0) >= 70 && (
                      <button
                        type="button"
                        onClick={() => void handleConfirmSession(s.id)}
                        className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-extrabold text-white hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Nghiệm thu &amp; Giải ngân
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
      )}
    </main>
  );
}
