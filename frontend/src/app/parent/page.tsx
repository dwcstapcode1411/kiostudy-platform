'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Award,
  CheckCircle2,
  Clock,
  CreditCard,
  FileSignature,
  Heart,
  Link2,
  MailOpen,
  Printer,
  Receipt,
  Send,
  ShieldCheck,
  Sparkles,
  ThumbsUp,
  TrendingUp,
  Trophy,
} from 'lucide-react';
import { apiFetch, ApiError, formatVnd } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import RichContent from '@/components/RichContent';
import RoleGuard from '@/components/RoleGuard';
import PlanStatusBadge from '@/components/billing/PlanStatusBadge';
import { PageSkeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/ToastProvider';
import ConfirmModal from '@/components/ui/ConfirmModal';
import EmptyState from '@/components/ui/EmptyState';
import {
  SavannaBackdrop,
  WildlifeMascot,
  WoodenSignBadge,
} from '@/components/theme/WildlifeTheme';

interface ChildReportBundle {
  student: {
    student_id: number;
    full_name: string;
    email: string;
    school_name: string | null;
    grade_level: number;
    xp_points: number;
    streak_days: number;
    invite_code: string;
  };
  subscription: {
    plan_code: string;
    plan_name: string;
    effective_tier?: string;
    status: string;
    source?: 'PERSONAL' | 'COMBO';
    combo_group_name?: string | null;
  } | null;
  advanced_reports_unlocked?: boolean;
  advanced_reports_source?: string | null;
  completed_sessions_count: number;
  reports: Array<{
    id: number;
    period_label: string;
    study_minutes: number;
    avg_concept_gap: number;
    avg_operation_gap: number;
    avg_comprehension_gap: number;
    reverse_proof_avg: number;
    summary_note: string | null;
    created_at: string;
  }>;
  diagnoses: Array<{
    id: number;
    subject_name: string | null;
    summary_text: string;
    concept_gap_pct: number;
    operation_gap_pct: number;
    comprehension_gap_pct: number;
  }>;
  reverse_proofs: Array<{
    id: number;
    session_id: number;
    ai_mastery_score: number;
    mentor_approved: boolean;
    mentor_name: string;
    explanation_text: string;
  }>;
  contracts: Array<{
    id: number;
    contract_code: string;
    mentor_name: string;
    subject_name: string | null;
    session_count: number;
    price_per_session: string | number;
    platform_fee_pct: string | number;
    escrow_balance: string | number;
    status: string;
    parent_signed_at: string | null;
    student_signed_at: string | null;
    mentor_signed_at: string | null;
  }>;
}

interface BillingTx {
  id: number;
  tx_code: string;
  related_contract_id: number | null;
  contract_code: string | null;
  tx_type: string;
  amount: number;
  description: string;
  created_at: string;
}

interface JournalParentDigest {
  id: number;
  student_id: number;
  student_name: string;
  week_start_date: string;
  summary_text: string;
  stats: {
    days_written?: number;
    self_started_days?: number;
    helped_count?: number;
    gaps_resolved_count?: number;
  } | null;
  parent_reaction: string | null;
  parent_encouragement: string | null;
  parent_replied_at: string | null;
  shared_at: string;
}

interface ParentUpgradeRequest {
  id: number;
  student_id: number;
  student_name: string;
  plan_code: string;
  plan_name: string;
  monthly_price: number;
  max_seats: number;
  billing_cycle: 'MONTHLY' | 'SEMESTER';
  note: string | null;
  status: 'PENDING' | 'APPROVED' | 'DECLINED' | 'CANCELLED';
  created_at: string;
}

const TX_TYPE_LABEL: Record<string, { label: string; cls: string }> = {
  SUBSCRIPTION: { label: 'Gói dịch vụ', cls: 'bg-indigo-100 text-indigo-800' },
  ESCROW_DEPOSIT: { label: 'Ký quỹ Hợp đồng', cls: 'bg-emerald-100 text-emerald-800' },
  PLATFORM_FEE: { label: 'Phí nền tảng', cls: 'bg-slate-100 text-slate-700' },
  REFUND: { label: 'Hoàn quỹ', cls: 'bg-amber-100 text-amber-800' },
};

const CONTRACT_STATUS_VI: Record<string, string> = {
  DRAFT: 'Bản nháp',
  PENDING_SIGN: 'Chờ ký 3 bên',
  ESCROW_PAID: 'Đã ký quỹ',
  IN_PROGRESS: 'Đang học',
  COMPLETED: 'Hoàn tất',
  DISPUTED: 'Đang đối soát',
  CANCELLED: 'Đã hủy',
};

export default function ParentPortalPage() {
  return (
    <RoleGuard allowedRoles={['PARENT', 'SUPER_ADMIN']}>
      <ParentPortalContent />
    </RoleGuard>
  );
}

function ParentPortalContent() {
  const { user } = useAuth();
  const toast = useToast();
  const [children, setChildren] = useState<ChildReportBundle[]>([]);
  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState<'reports' | 'contracts' | 'receipts'>('reports');
  const [loading, setLoading] = useState(true);

  const [transactions, setTransactions] = useState<BillingTx[]>([]);
  const [txSummary, setTxSummary] = useState({ total_count: 0, total_subscription: 0, total_escrow: 0 });
  const [upgradeRequests, setUpgradeRequests] = useState<ParentUpgradeRequest[]>([]);
  const [respondingReqId, setRespondingReqId] = useState<number | null>(null);
  const [digests, setDigests] = useState<JournalParentDigest[]>([]);
  const [replyDrafts, setReplyDrafts] = useState<Record<number, string>>({});
  const [replyReactions, setReplyReactions] = useState<Record<number, 'HEART' | 'PROUD' | 'CLAP'>>({});
  const [sendingReplyId, setSendingReplyId] = useState<number | null>(null);

  const [inviteCode, setInviteCode] = useState('');
  const [linking, setLinking] = useState(false);

  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    description: string;
    confirmText: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const loadData = useCallback(async () => {
    if (!user) return;
    try {
      const [repRes, txRes, digestRes, billingOv] = await Promise.all([
        apiFetch<{ children: ChildReportBundle[] }>('/api/parent/reports'),
        apiFetch<{
          transactions: BillingTx[];
          summary: { total_count: number; total_subscription: number; total_escrow: number };
        }>('/api/billing/my-transactions'),
        user.role === 'PARENT'
          ? apiFetch<{ digests: JournalParentDigest[] }>('/api/journal/parent/digests').catch(() => ({
              digests: [] as JournalParentDigest[],
            }))
          : Promise.resolve({ digests: [] as JournalParentDigest[] }),
        apiFetch<{ upgrade_requests?: ParentUpgradeRequest[] }>('/api/billing/overview').catch(
          () => ({ upgrade_requests: [] as ParentUpgradeRequest[] })
        ),
      ]);
      const list = repRes.children || [];
      setChildren(list);
      setTransactions(txRes.transactions || []);
      setDigests(digestRes.digests || []);
      setUpgradeRequests(billingOv.upgrade_requests || []);
      if (txRes.summary) setTxSummary(txRes.summary);
      if (list.length > 0 && !selectedStudentId) {
        setSelectedStudentId(list[0].student.student_id);
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải dữ liệu Cổng Phụ huynh.');
    } finally {
      setLoading(false);
    }
  }, [user, selectedStudentId, toast]);

  async function handleRespondUpgradeRequest(reqId: number, action: 'APPROVE' | 'DECLINE') {
    setRespondingReqId(reqId);
    try {
      const res = await apiFetch<{ message: string }>(
        `/api/billing/upgrade-requests/${reqId}/respond`,
        { method: 'PATCH', body: { action } }
      );
      toast.success(res.message);
      await loadData();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể xử lý đề xuất nâng cấp.');
    } finally {
      setRespondingReqId(null);
    }
  }

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleLinkChild(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteCode.trim()) return;
    setLinking(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/users/parent/link', {
        method: 'POST',
        body: { invite_code: inviteCode.trim().toUpperCase(), relationship: 'Phụ huynh' },
      });
      setInviteCode('');
      toast.success(res.message);
      await loadData();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể liên kết tài khoản con.');
    } finally {
      setLinking(false);
    }
  }

  function requestParentSign(contractId: number, contractCode: string) {
    setConfirmState({
      open: true,
      title: `Ký xác nhận Hợp đồng ${contractCode}`,
      description:
        'Bằng việc xác nhận, Phụ huynh đồng ý các điều khoản học tập, cơ chế bảo vệ ký quỹ Escrow và nghiệm thu Bằng chứng ngược của KIOSTUDY.',
      confirmText: 'Ký điện tử ngay',
      onConfirm: async () => {
        const res = await apiFetch<{ message: string }>(`/api/contracts/${contractId}/sign`, {
          method: 'PATCH',
          body: { party: 'PARENT' },
        });
        toast.success(res.message);
        await loadData();
      },
    });
  }

  function requestPayEscrow(contractId: number, contractCode: string, totalAmount: number) {
    setConfirmState({
      open: true,
      title: `Nạp ký quỹ Hợp đồng ${contractCode}`,
      description: `Hệ thống sẽ ghi nhận khoản ký quỹ ${formatVnd(totalAmount)} cho chặng học. Học phí mỗi buổi chỉ giải ngân cho Cố vấn khi con đạt Bằng chứng ngược ≥ 70%.`,
      confirmText: 'Xác nhận nạp ký quỹ',
      onConfirm: async () => {
        const res = await apiFetch<{ message: string }>(`/api/contracts/${contractId}/pay-escrow`, {
          method: 'POST',
        });
        toast.success(res.message);
        await loadData();
      },
    });
  }

  function requestUpgradePlan(planCode: 'PLUS' | 'PRO' | 'PARENT_REPORT_ADDON', planLabel: string, price: string) {
    setConfirmState({
      open: true,
      title: `Kích hoạt ${planLabel}`,
      description: `Xác nhận đăng ký ${planLabel} (${price}). Biên lai điện tử sẽ được lưu tự động trong mục Thanh toán & Biên lai.`,
      confirmText: 'Kích hoạt ngay',
      onConfirm: async () => {
        const res = await apiFetch<{ message: string }>('/api/billing/subscribe', {
          method: 'POST',
          body: { plan_code: planCode, months: 1 },
        });
        toast.success(res.message);
        await loadData();
      },
    });
  }

  async function handleReplyDigest(digest: JournalParentDigest) {
    setSendingReplyId(digest.id);
    try {
      const reaction = replyReactions[digest.id] || (digest.parent_reaction as 'HEART' | 'PROUD' | 'CLAP') || 'HEART';
      const encouragement = (replyDrafts[digest.id] ?? digest.parent_encouragement ?? '').trim();
      const res = await apiFetch<{ message: string }>(`/api/journal/parent/digests/${digest.id}/reply`, {
        method: 'PATCH',
        body: {
          parent_reaction: reaction,
          parent_encouragement: encouragement || null,
        },
      });
      toast.success(res.message);
      await loadData();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể gửi lời động viên lúc này.');
    } finally {
      setSendingReplyId(null);
    }
  }

  async function runConfirmedAction() {
    if (!confirmState) return;
    setConfirmBusy(true);
    try {
      await confirmState.onConfirm();
      setConfirmState(null);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Thao tác không thành công.');
    } finally {
      setConfirmBusy(false);
    }
  }

  if (loading) {
    return <PageSkeleton />;
  }

  const activeChild =
    children.find((c) => c.student.student_id === selectedStudentId) || children[0] || null;
  const latestReport = activeChild?.reports?.[0] || null;
  const totalMinutes = activeChild
    ? activeChild.reports.reduce((acc, r) => acc + Number(r.study_minutes || 0), 0)
    : 0;
  const avgReverseProof = latestReport
    ? latestReport.reverse_proof_avg
    : activeChild?.reverse_proofs?.length
      ? Math.round(
          activeChild.reverse_proofs.reduce((a, b) => a + b.ai_mastery_score, 0) /
            activeChild.reverse_proofs.length
        )
      : 0;

  // Chuẩn bị dữ liệu biểu đồ xu hướng (cũ -> mới)
  const trendReports = activeChild ? [...activeChild.reports].reverse() : [];
  const maxMinutes = Math.max(60, ...trendReports.map((r) => Number(r.study_minutes || 0)));

  return (
    <main className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6">
      {/* Header + Link Child — Nhánh Warm Savanna ấm áp, minh bạch */}
      <section className="no-print relative grid gap-6 overflow-hidden rounded-3xl border-2 border-[#EFC68E] p-6 pb-12 text-slate-900 shadow-kio-savanna sm:p-8 sm:pb-14 lg:grid-cols-12">
        <SavannaBackdrop compact />
        <div className="relative lg:col-span-7">
          <div className="flex items-start gap-4">
            <WildlifeMascot animal="deer" size={76} className="hidden sm:block" />
            <div>
              <WoodenSignBadge icon={<ShieldCheck className="h-3.5 w-3.5" />}>
                CỔNG PHỤ HUYNH ĐỒNG HÀNH
              </WoodenSignBadge>
              <h1 className="font-display mt-2 text-2xl font-extrabold text-[#522F1C] sm:text-3xl">
                Xin chào {user?.full_name}
              </h1>
              <p className="mt-1 text-xs font-medium text-slate-700 sm:text-sm">
                Theo dõi chuyên cần, xu hướng giảm lỗ hổng 3 trục kiến thức, điểm Bằng chứng ngược và
                quản lý hợp đồng – biên lai điện tử minh bạch.
              </p>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            {children.map((c) => (
              <button
                key={c.student.student_id}
                type="button"
                onClick={() => setSelectedStudentId(c.student.student_id)}
                className={`rounded-2xl px-3.5 py-2 text-xs font-extrabold transition ${
                  activeChild?.student.student_id === c.student.student_id
                    ? 'bg-gradient-to-b from-[#4F9A1F] to-[#3F8417] text-white shadow-sm'
                    : 'border-2 border-[#EFE0C9] bg-white/95 text-[#522F1C] hover:bg-[#FDF6EC]'
                }`}
              >
                {c.student.full_name} (Lớp {c.student.grade_level})
              </button>
            ))}
            <Link href="/billing?tab=combo" className="kio-btn-wood py-2 text-xs">
              <Sparkles className="h-3.5 w-3.5 text-[#D97706]" />
              <span>Trung tâm Gói cước &amp; Combo 5 HS</span>
            </Link>
            <PlanStatusBadge size="sm" />
          </div>
          {activeChild && (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
              {activeChild.advanced_reports_unlocked ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-meadow-100 px-3 py-1 font-extrabold text-meadow-900 ring-1 ring-meadow-300">
                  <CheckCircle2 className="h-3.5 w-3.5 text-meadow-700" />
                  Báo cáo chuyên sâu: {activeChild.advanced_reports_source || 'Đã mở khóa'}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1 font-bold text-[#6B3E26] ring-1 ring-[#EFC68E]">
                  Báo cáo cơ bản · Nâng cấp Pro hoặc Combo Pro để mở khóa báo cáo chuyên sâu cho từng con
                </span>
              )}
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => void handleLinkChild(e)}
          className="relative rounded-3xl border-2 border-[#EFE0C9] bg-white/95 p-4 shadow-kio-savanna lg:col-span-5"
        >
          <label className="mb-1.5 flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#6B3E26]">
            <Link2 className="h-4 w-4 text-meadow-700" /> Liên kết thêm tài khoản con
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value)}
              placeholder="Nhập mã mời từ trang Học sinh..."
              className="kio-input flex-1 font-mono font-bold uppercase"
            />
            <button
              type="submit"
              disabled={linking || !inviteCode.trim()}
              className="kio-btn-amber shrink-0 px-4 text-xs"
            >
              {linking ? 'Đang nối...' : 'Liên kết'}
            </button>
          </div>
        </form>
      </section>

      {/* Banner Đề xuất nâng cấp gói từ con (1-tap Approve / Decline) */}
      {upgradeRequests.some((r) => r.status === 'PENDING') && (
        <section className="no-print space-y-3 rounded-3xl border-2 border-amber-300 bg-gradient-to-r from-[#FFFBEB] via-[#FEF3C7]/70 to-white p-5 shadow-kio-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-500 text-white shadow-sm">
                <Sparkles className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-sm font-extrabold text-amber-950 sm:text-base">
                  Đề xuất nâng cấp gói học tập từ con (
                  {upgradeRequests.filter((r) => r.status === 'PENDING').length})
                </h2>
                <p className="text-xs font-medium text-amber-900/80">
                  Duyệt 1 chạm để kích hoạt gói ngay lập tức và lưu biên lai điện tử cho con.
                </p>
              </div>
            </div>
            <Link
              href="/billing?tab=combo"
              className="text-xs font-extrabold text-indigo-700 underline hover:text-indigo-900"
            >
              Xem toàn bộ bảng giá &amp; Combo →
            </Link>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {upgradeRequests
              .filter((r) => r.status === 'PENDING')
              .map((req) => {
                const cycleMonths = req.billing_cycle === 'SEMESTER' ? 5 : 1;
                const estimatedTotal =
                  req.billing_cycle === 'SEMESTER'
                    ? Math.round(req.monthly_price * 5 * 0.85)
                    : req.monthly_price;
                return (
                  <div
                    key={req.id}
                    className="flex flex-col justify-between gap-3 rounded-2xl border border-amber-200 bg-white p-4 shadow-sm"
                  >
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-extrabold text-slate-900">
                          {req.student_name}
                        </span>
                        <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-[11px] font-extrabold text-indigo-800">
                          {req.plan_name} · {cycleMonths === 5 ? 'Học kỳ (5 tháng)' : '1 tháng'}
                        </span>
                      </div>
                      <p className="mt-1 text-xs font-bold text-slate-700">
                        Chi phí dự kiến:{' '}
                        <span className="text-emerald-700">{formatVnd(estimatedTotal)}</span>
                        {req.max_seats > 1 ? ` (${req.max_seats} tài khoản học sinh)` : ''}
                      </p>
                      {req.note && (
                        <p className="mt-1.5 rounded-xl bg-slate-50 px-3 py-2 text-xs italic text-slate-600">
                          “{req.note}”
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={respondingReqId === req.id}
                        onClick={() => void handleRespondUpgradeRequest(req.id, 'APPROVE')}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-extrabold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-60"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>
                          {respondingReqId === req.id ? 'Đang xử lý...' : 'Duyệt & Kích hoạt ngay'}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={respondingReqId === req.id}
                        onClick={() => void handleRespondUpgradeRequest(req.id, 'DECLINE')}
                        className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
                      >
                        Để sau
                      </button>
                    </div>
                  </div>
                );
              })}
          </div>
        </section>
      )}

      {/* Tabs + Print Button */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('reports')}
            className={`rounded-2xl px-5 py-2.5 text-xs font-extrabold transition ${
              activeTab === 'reports'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'
            }`}
          >
            1. Báo cáo Tiến bộ Định kỳ
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('contracts')}
            className={`rounded-2xl px-5 py-2.5 text-xs font-extrabold transition ${
              activeTab === 'contracts'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'
            }`}
          >
            2. Hợp đồng 3 bên &amp; Gói cước
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('receipts')}
            className={`inline-flex items-center gap-1.5 rounded-2xl px-5 py-2.5 text-xs font-extrabold transition ${
              activeTab === 'receipts'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'
            }`}
          >
            <Receipt className="h-3.5 w-3.5" /> 3. Thanh toán &amp; Biên lai ({transactions.length})
          </button>
        </div>

        {activeChild && activeTab === 'reports' && (
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs font-extrabold text-indigo-700 transition hover:bg-indigo-100"
          >
            <Printer className="h-4 w-4" /> In / Lưu PDF Báo cáo học tập
          </button>
        )}
      </div>

      {/* Print-only Formal Report Header */}
      {activeChild && activeTab === 'reports' && (
        <div className="hidden border-b-2 border-slate-900 pb-4 print:block">
          <div className="flex items-start justify-between">
            <div>
              <div className="text-lg font-extrabold tracking-tight text-slate-900">
                KIOSTUDY — BÁO CÁO TIẾN BỘ HỌC TẬP ĐỊNH KỲ
              </div>
              <p className="mt-1 text-xs text-slate-600">
                Học sinh: <strong>{activeChild.student.full_name}</strong> · Lớp{' '}
                {activeChild.student.grade_level} · {activeChild.student.school_name || 'Chương trình GDPT 2018'}
              </p>
              <p className="text-xs text-slate-600">
                Phụ huynh theo dõi: <strong>{user?.full_name}</strong>
              </p>
            </div>
            <div className="text-right text-xs text-slate-500">
              Ngày xuất báo cáo: {new Date().toLocaleDateString('vi-VN')}
            </div>
          </div>
        </div>
      )}

      {/* TAB 1: REPORTS & CHARTS */}
      {activeChild && activeTab === 'reports' && (
        <div className="space-y-6">
          {/* 4 KPI Cards */}
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center gap-2 text-xs font-bold text-indigo-600">
                <Clock className="h-4 w-4" /> Thời lượng tự học Pomodoro
              </div>
              <div className="mt-2 text-3xl font-extrabold text-slate-900">{totalMinutes} phút</div>
              <p className="mt-1 text-xs text-slate-500">
                Chuỗi chuyên cần: {activeChild.student.streak_days} ngày liên tiếp
              </p>
            </div>

            <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center gap-2 text-xs font-bold text-emerald-600">
                <CheckCircle2 className="h-4 w-4" /> Điểm Bằng chứng ngược TB
              </div>
              <div className="mt-2 text-3xl font-extrabold text-emerald-700">{avgReverseProof}/100</div>
              <p className="mt-1 text-xs text-slate-500">Chuẩn nghiệm thu thực hiểu ≥ 70%</p>
            </div>

            <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center gap-2 text-xs font-bold text-sky-600">
                <Award className="h-4 w-4" /> Buổi Cố vấn đã hoàn tất
              </div>
              <div className="mt-2 text-3xl font-extrabold text-slate-900">
                {activeChild.completed_sessions_count} buổi
              </div>
              <p className="mt-1 text-xs text-slate-500">Đều đã nghiệm thu Bằng chứng ngược</p>
            </div>

            <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-600">
                <Sparkles className="h-4 w-4" /> Gói dịch vụ hiện tại
              </div>
              <div className="mt-2 text-lg font-extrabold text-slate-900">
                {activeChild.subscription?.plan_name || 'Gói Miễn Phí'}
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Điểm tích lũy: {activeChild.student.xp_points} XP
              </p>
            </div>
          </section>

          {/* Visual Progress Trend Charts (3-Axis Gap Trend + Study Minutes) */}
          <section className="grid gap-6 lg:grid-cols-12">
            <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
                  <TrendingUp className="h-5 w-5 text-indigo-600" />
                  Xu hướng 3 trục lỗ hổng &amp; Phút tự học qua các kỳ
                </h2>
                <div className="flex flex-wrap gap-3 text-[11px] font-bold">
                  <span className="flex items-center gap-1 text-indigo-700">
                    <span className="h-2.5 w-2.5 rounded-sm bg-indigo-600" /> Khái niệm
                  </span>
                  <span className="flex items-center gap-1 text-sky-700">
                    <span className="h-2.5 w-2.5 rounded-sm bg-sky-500" /> Thao tác
                  </span>
                  <span className="flex items-center gap-1 text-amber-700">
                    <span className="h-2.5 w-2.5 rounded-sm bg-amber-500" /> Đọc hiểu
                  </span>
                </div>
              </div>

              {trendReports.length > 0 ? (
                <div className="space-y-5 pt-2">
                  {/* Grouped Bar Chart for 3 Axes */}
                  <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-3">
                    {trendReports.map((rep) => (
                      <div
                        key={rep.id}
                        className="flex flex-col justify-between rounded-2xl border border-slate-100 bg-slate-50 p-4"
                      >
                        <div className="mb-3 flex items-end justify-center gap-3 h-28 pt-2">
                          {[
                            { val: rep.avg_concept_gap, cls: 'bg-indigo-600', label: 'KN' },
                            { val: rep.avg_operation_gap, cls: 'bg-sky-500', label: 'TT' },
                            { val: rep.avg_comprehension_gap, cls: 'bg-amber-500', label: 'ĐH' },
                          ].map((b) => (
                            <div key={b.label} className="flex flex-col items-center gap-1">
                              <span className="text-[10px] font-extrabold text-slate-600">{b.val}%</span>
                              <div className="flex h-20 w-7 items-end rounded-t-lg bg-slate-200/60 overflow-hidden">
                                <div
                                  className={`w-full rounded-t-lg transition-all ${b.cls}`}
                                  style={{ height: `${Math.max(8, b.val)}%` }}
                                />
                              </div>
                              <span className="text-[10px] font-bold text-slate-500">{b.label}</span>
                            </div>
                          ))}
                        </div>
                        <div className="border-t border-slate-200 pt-2 text-center">
                          <div className="truncate text-xs font-extrabold text-slate-800">
                            {rep.period_label}
                          </div>
                          <div className="mt-1 flex items-center justify-center gap-2 text-[11px] text-slate-500">
                            <span>{rep.study_minutes} phút</span>
                            <span>·</span>
                            <span className="font-bold text-emerald-700">
                              BCN {rep.reverse_proof_avg}%
                            </span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Study Minutes Horizontal Bar Trend */}
                  <div className="space-y-2 border-t border-slate-100 pt-4">
                    <div className="text-xs font-extrabold text-slate-700">
                      Thời lượng tập trung Pomodoro theo từng kỳ báo cáo
                    </div>
                    {trendReports.map((rep) => (
                      <div key={`min-${rep.id}`} className="flex items-center gap-3 text-xs">
                        <span className="w-32 shrink-0 truncate font-bold text-slate-600">
                          {rep.period_label}
                        </span>
                        <div className="h-3 flex-1 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-indigo-600 to-sky-500"
                            style={{
                              width: `${Math.max(6, Math.round((Number(rep.study_minutes) / maxMinutes) * 100))}%`,
                            }}
                          />
                        </div>
                        <span className="w-16 shrink-0 text-right font-extrabold text-slate-800">
                          {rep.study_minutes} phút
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500">Chưa có dữ liệu báo cáo định kỳ.</p>
              )}
            </div>

            {/* Latest 3-Axis Breakdown + Periodic Reports */}
            <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-5">
              <h2 className="text-base font-extrabold text-slate-900">
                Nhận xét định kỳ từ Cố vấn ({activeChild.reports.length})
              </h2>
              {latestReport && (
                <div className="space-y-2.5 rounded-2xl border border-indigo-100 bg-indigo-50/50 p-4">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-700">
                    Kỳ gần nhất: {latestReport.period_label}
                  </div>
                  {[
                    { label: 'Lỗ hổng Khái niệm / Định lý', pct: latestReport.avg_concept_gap, bar: 'bg-indigo-600', bg: 'bg-indigo-100' },
                    { label: 'Lỗi Thao tác / Biến đổi', pct: latestReport.avg_operation_gap, bar: 'bg-sky-500', bg: 'bg-sky-100' },
                    { label: 'Lỗi Đọc hiểu đề / Điều kiện', pct: latestReport.avg_comprehension_gap, bar: 'bg-amber-500', bg: 'bg-amber-100' },
                  ].map((axis) => (
                    <div key={axis.label}>
                      <div className="mb-1 flex justify-between text-xs font-extrabold">
                        <span className="text-slate-700">{axis.label}</span>
                        <span>{axis.pct}%</span>
                      </div>
                      <div className={`h-2.5 overflow-hidden rounded-full ${axis.bg}`}>
                        <div className={`h-full rounded-full ${axis.bar}`} style={{ width: `${axis.pct}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-3">
                {activeChild.reports.map((rep) => (
                  <div key={rep.id} className="rounded-2xl border border-slate-100 bg-slate-50 p-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-extrabold text-indigo-700">{rep.period_label}</span>
                      <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 font-extrabold text-emerald-800">
                        Bằng chứng ngược: {rep.reverse_proof_avg}/100 · {rep.study_minutes} phút
                      </span>
                    </div>
                    {rep.summary_note && (
                      <div className="mt-2 leading-relaxed text-slate-700">
                        <RichContent content={rep.summary_note} />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* THƯ TUẦN TỪ NHẬT KÝ TRƯỞNG THÀNH CỦA CON */}
          <section className="rounded-3xl border border-amber-200/80 bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-[11px] font-extrabold text-amber-900">
                  <MailOpen className="h-3.5 w-3.5 text-amber-700" /> THƯ TUẦN TỪ NHẬT KÝ CỦA CON
                </span>
                <h2 className="mt-2 text-lg font-extrabold text-slate-900">
                  Bản tóm tắt con chủ động chia sẻ
                </h2>
              </div>
              <span className="text-xs font-semibold text-slate-500">
                Tôn trọng quyền riêng tư · Con chọn thời điểm chia sẻ
              </span>
            </div>

            {(() => {
              const childDigests = digests.filter(
                (d) => d.student_id === activeChild.student.student_id
              );
              if (childDigests.length === 0) {
                return (
                  <div className="mt-4 rounded-2xl border border-dashed border-amber-200 bg-amber-50/40 p-6 text-center text-xs leading-relaxed text-slate-600">
                    Nhật ký là không gian riêng của con — khi nào con chủ động chia sẻ bản tóm tắt
                    tuần, nội dung sẽ hiện tại đây.
                  </div>
                );
              }
              return (
                <div className="mt-4 space-y-4">
                  {childDigests.map((dig) => {
                    const selectedReaction =
                      replyReactions[dig.id] ||
                      (dig.parent_reaction as 'HEART' | 'PROUD' | 'CLAP' | null) ||
                      'HEART';
                    const draftText =
                      replyDrafts[dig.id] !== undefined
                        ? replyDrafts[dig.id]
                        : dig.parent_encouragement || '';

                    return (
                      <div
                        key={dig.id}
                        className="rounded-3xl border-2 border-[#EFC68E] bg-gradient-to-b from-[#FDF9F3] to-[#FDF6EC] p-5 shadow-kio-savanna"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-extrabold text-indigo-800">
                            Tuần bắt đầu {dig.week_start_date.split('-').reverse().join('/')}
                          </span>
                          <span className="text-slate-500">
                            Con chia sẻ lúc {new Date(dig.shared_at).toLocaleString('vi-VN')}
                          </span>
                        </div>

                        {dig.stats && (
                          <div className="mt-2.5 flex flex-wrap gap-2 text-[11px] font-bold">
                            <span className="rounded-full bg-white px-2.5 py-1 text-indigo-700 ring-1 ring-indigo-100">
                              {dig.stats.days_written ?? 0} tối tự ghi
                            </span>
                            <span className="rounded-full bg-white px-2.5 py-1 text-emerald-700 ring-1 ring-emerald-100">
                              {dig.stats.self_started_days ?? 0} tối tự giác ngồi học
                            </span>
                            <span className="rounded-full bg-white px-2.5 py-1 text-sky-700 ring-1 ring-sky-100">
                              {dig.stats.helped_count ?? 0} lần giúp bạn
                            </span>
                            <span className="rounded-full bg-white px-2.5 py-1 text-amber-800 ring-1 ring-amber-100">
                              {dig.stats.gaps_resolved_count ?? 0} chỗ hổng đã gỡ
                            </span>
                          </div>
                        )}

                        <div className="mt-3 whitespace-pre-line rounded-2xl bg-white p-4 text-sm leading-relaxed text-slate-800 ring-1 ring-amber-100">
                          {dig.summary_text}
                        </div>

                        {/* Phản hồi & Động viên con */}
                        {user?.role === 'PARENT' && (
                          <div className="mt-4 space-y-3 border-t border-amber-200/70 pt-3">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-extrabold text-slate-700">
                                Thả cảm xúc cho con:
                              </span>
                              {(
                                [
                                  { code: 'HEART', label: 'Yêu thích', icon: Heart },
                                  { code: 'PROUD', label: 'Tự hào', icon: Trophy },
                                  { code: 'CLAP', label: 'Vỗ tay', icon: ThumbsUp },
                                ] as const
                              ).map((r) => {
                                const Icon = r.icon;
                                const active = selectedReaction === r.code;
                                return (
                                  <button
                                    key={r.code}
                                    type="button"
                                    onClick={() =>
                                      setReplyReactions((prev) => ({ ...prev, [dig.id]: r.code }))
                                    }
                                    className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-extrabold transition ${
                                      active
                                        ? 'bg-indigo-600 text-white shadow-sm'
                                        : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
                                    }`}
                                  >
                                    <Icon className="h-3.5 w-3.5" />
                                    <span>{r.label}</span>
                                  </button>
                                );
                              })}
                            </div>

                            <div className="flex flex-wrap gap-2">
                              <input
                                type="text"
                                value={draftText}
                                onChange={(e) =>
                                  setReplyDrafts((prev) => ({ ...prev, [dig.id]: e.target.value }))
                                }
                                placeholder="Viết 1 lời động viên ấm áp gửi lại cho con..."
                                className="flex-1 rounded-xl border border-amber-200 bg-white px-3.5 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                              />
                              <button
                                type="button"
                                disabled={sendingReplyId === dig.id}
                                onClick={() => void handleReplyDigest(dig)}
                                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-indigo-700 disabled:opacity-60"
                              >
                                <Send className="h-3.5 w-3.5" />
                                <span>
                                  {sendingReplyId === dig.id
                                    ? 'Đang gửi...'
                                    : dig.parent_replied_at
                                      ? 'Cập nhật lời động viên'
                                      : 'Gửi động viên cho con'}
                                </span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </section>
        </div>
      )}

      {/* TAB 2: CONTRACTS & PLANS */}
      {activeChild && activeTab === 'contracts' && (
        <div className="grid gap-8 lg:grid-cols-12">
          <section className="space-y-4 lg:col-span-7">
            <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900">
              <FileSignature className="h-5 w-5 text-indigo-600" />
              Hợp đồng 3 bên của em {activeChild.student.full_name}
            </h2>

            {activeChild.contracts.length === 0 ? (
              <EmptyState
                icon={FileSignature}
                title="Chưa có Hợp đồng 3 bên nào"
                description="Sau khi con hoàn tất buổi học thử với Cố vấn, bạn có thể khởi tạo Hợp đồng 3 bên ngay tại trang Hợp đồng."
                actionLabel="Xem danh sách Cố vấn"
                actionHref="/mentors"
              />
            ) : (
              activeChild.contracts.map((c) => {
                const signedCount = [c.parent_signed_at, c.student_signed_at, c.mentor_signed_at].filter(Boolean).length;
                const totalContractVal = Number(c.session_count) * Number(c.price_per_session);
                return (
                  <div key={c.id} className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="rounded-lg bg-indigo-100 px-2.5 py-0.5 font-mono text-xs font-extrabold text-indigo-800">
                        {c.contract_code}
                      </span>
                      <span className="rounded-full bg-emerald-100 px-3 py-0.5 text-[11px] font-extrabold text-emerald-800">
                        {CONTRACT_STATUS_VI[c.status] || c.status} · Chữ ký {signedCount}/3
                      </span>
                    </div>

                    <p className="text-xs text-slate-700">
                      Cố vấn: <strong>{c.mentor_name}</strong> · {c.session_count} buổi ×{' '}
                      {formatVnd(c.price_per_session)} · Số dư ký quỹ:{' '}
                      <strong className="text-emerald-700">{formatVnd(c.escrow_balance)}</strong> (Phí
                      dịch vụ {Number(c.platform_fee_pct)}%)
                    </p>

                    <div className="flex flex-wrap gap-2 pt-1">
                      {!c.parent_signed_at && (
                        <button
                          type="button"
                          onClick={() => requestParentSign(c.id, c.contract_code)}
                          className="rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-indigo-700"
                        >
                          Ký xác nhận Phụ huynh
                        </button>
                      )}
                      {signedCount === 3 && c.status === 'PENDING_SIGN' && (
                        <button
                          type="button"
                          onClick={() => requestPayEscrow(c.id, c.contract_code, totalContractVal)}
                          className="rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-emerald-700"
                        >
                          Thanh toán ký quỹ ({formatVnd(totalContractVal)})
                        </button>
                      )}
                      <Link
                        href={`/contracts/${c.id}`}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-extrabold text-slate-700 hover:bg-slate-100"
                      >
                        <Printer className="h-3.5 w-3.5" /> Chi tiết &amp; In PDF
                      </Link>
                    </div>
                  </div>
                );
              })
            )}
          </section>

          <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-5">
            <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
              <CreditCard className="h-5 w-5 text-amber-500" />
              Nâng cấp nhanh Gói dịch vụ
            </h2>

            {[
              { code: 'PLUS' as const, title: 'Gói KIOSTUDY Plus', price: '99.000đ/tháng', desc: '30 lượt AI/ngày + mở khóa đề nâng cao' },
              { code: 'PRO' as const, title: 'Gói KIOSTUDY Pro (Đồng hành)', price: '399.000đ/tháng', desc: 'AI không giới hạn + 1 buổi học thử Cố vấn' },
              { code: 'PARENT_REPORT_ADDON' as const, title: 'Gói Báo cáo Phụ huynh Chuyên sâu', price: '49.000đ/tháng', desc: 'Báo cáo tuần 3 trục lỗi & cảnh báo sớm' },
            ].map((p) => (
              <div
                key={p.code}
                className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4"
              >
                <div>
                  <div className="text-sm font-extrabold text-slate-900">{p.title}</div>
                  <div className="text-xs font-bold text-indigo-700">{p.price}</div>
                  <div className="text-[11px] text-slate-500">{p.desc}</div>
                </div>
                <button
                  type="button"
                  onClick={() => requestUpgradePlan(p.code, p.title, p.price)}
                  className="shrink-0 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-indigo-700"
                >
                  Kích hoạt
                </button>
              </div>
            ))}
          </section>
        </div>
      )}

      {/* TAB 3: TRANSACTIONS & ELECTRONIC RECEIPTS */}
      {activeTab === 'receipts' && (
        <section className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="text-xs font-bold text-emerald-600">Tổng đã nạp ký quỹ Hợp đồng</div>
              <div className="mt-1 text-2xl font-extrabold text-slate-900">
                {formatVnd(txSummary.total_escrow)}
              </div>
            </div>
            <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="text-xs font-bold text-indigo-600">Tổng thanh toán gói dịch vụ</div>
              <div className="mt-1 text-2xl font-extrabold text-slate-900">
                {formatVnd(txSummary.total_subscription)}
              </div>
            </div>
            <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="text-xs font-bold text-slate-500">Tổng số biên lai điện tử</div>
              <div className="mt-1 text-2xl font-extrabold text-slate-900">
                {txSummary.total_count} giao dịch
              </div>
            </div>
          </div>

          <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
              <h2 className="text-base font-extrabold text-slate-900">
                Lịch sử Thanh toán &amp; Biên lai điện tử
              </h2>
              <button
                type="button"
                onClick={() => window.print()}
                className="no-print inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-extrabold text-slate-700 hover:bg-slate-100"
              >
                <Printer className="h-3.5 w-3.5" /> In bảng kê
              </button>
            </div>

            {transactions.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                Chưa có giao dịch thanh toán hoặc ký quỹ nào được ghi nhận.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="px-5 py-3">Mã biên lai</th>
                      <th className="px-5 py-3">Loại giao dịch</th>
                      <th className="px-5 py-3">Nội dung</th>
                      <th className="px-5 py-3">Hợp đồng</th>
                      <th className="px-5 py-3 text-right">Số tiền</th>
                      <th className="px-5 py-3 text-right">Thời gian</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {transactions.map((tx) => {
                      const badge = TX_TYPE_LABEL[tx.tx_type] || {
                        label: tx.tx_type,
                        cls: 'bg-slate-100 text-slate-700',
                      };
                      return (
                        <tr key={tx.id} className="hover:bg-slate-50/70">
                          <td className="px-5 py-3.5 font-mono font-extrabold text-slate-800">
                            {tx.tx_code}
                          </td>
                          <td className="px-5 py-3.5">
                            <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${badge.cls}`}>
                              {badge.label}
                            </span>
                          </td>
                          <td className="px-5 py-3.5 text-slate-700">{tx.description}</td>
                          <td className="px-5 py-3.5">
                            {tx.contract_code && tx.related_contract_id ? (
                              <Link
                                href={`/contracts/${tx.related_contract_id}`}
                                className="font-mono font-bold text-indigo-600 hover:underline"
                              >
                                {tx.contract_code}
                              </Link>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-5 py-3.5 text-right font-extrabold text-slate-900">
                            {formatVnd(tx.amount)}
                          </td>
                          <td className="px-5 py-3.5 text-right text-slate-500">
                            {new Date(tx.created_at).toLocaleString('vi-VN')}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      <ConfirmModal
        open={Boolean(confirmState?.open)}
        title={confirmState?.title || ''}
        description={confirmState?.description || ''}
        confirmText={confirmState?.confirmText || 'Xác nhận'}
        loading={confirmBusy}
        onConfirm={() => void runConfirmedAction()}
        onCancel={() => setConfirmState(null)}
      />
    </main>
  );
}
