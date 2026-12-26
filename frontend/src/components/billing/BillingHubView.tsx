'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  BrainCircuit,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Crown,
  Edit3,
  HeartHandshake,
  KeyRound,
  Lock,
  LogOut,
  Receipt,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { apiFetch, ApiError, formatVnd } from '@/lib/api';
import { useAuth, type AvatarConfig } from '@/contexts/AuthContext';
import AvatarSvg from '@/components/AvatarSvg';
import { useToast } from '@/components/ui/ToastProvider';
import ConfirmModal from '@/components/ui/ConfirmModal';
import { PageSkeleton } from '@/components/ui/Skeleton';
import {
  SavannaCommunityBackdrop,
  WildlifeMascot,
  WoodenSignBadge,
} from '@/components/theme/WildlifeTheme';

interface BillingPlanItem {
  id: number;
  code: string;
  name: string;
  monthly_price: number;
  price_per_seat: number;
  semester_price: number;
  semester_price_per_seat: number;
  daily_ai_limit: number;
  trial_days: number;
  plan_group: 'INDIVIDUAL' | 'COMBO' | 'ADDON' | string;
  effective_tier: 'FREE' | 'PLUS' | 'PRO';
  max_seats: number;
  badge_text: string | null;
  features_json: { highlights?: string[] } | null;
  is_active: boolean;
}

interface ComboMember {
  student_id: number;
  full_name: string;
  email: string;
  school_name: string | null;
  grade_level: number;
  avatar_json: AvatarConfig | null;
  linked_parents_count: number;
  joined_at: string;
}

interface OwnedComboGroup {
  id: number;
  subscription_id: number;
  owner_id: number;
  group_name: string;
  invite_code: string;
  max_seats: number;
  used_seats: number;
  status: 'ACTIVE' | 'EXPIRED' | 'CANCELLED';
  expires_at: string;
  plan_code: string;
  plan_name: string;
  effective_tier: 'FREE' | 'PLUS' | 'PRO';
  daily_ai_limit: number;
  monthly_price: number;
  badge_text: string | null;
  members: ComboMember[];
}

interface JoinedComboGroup {
  id: number;
  owner_id: number;
  owner_name: string;
  owner_email: string;
  group_name: string;
  max_seats: number;
  used_seats: number;
  status: string;
  expires_at: string;
  joined_at: string;
  plan_code: string;
  plan_name: string;
  effective_tier: 'FREE' | 'PLUS' | 'PRO';
  daily_ai_limit: number;
}

interface LinkedParentItem {
  id: number;
  full_name: string;
  email: string;
  relationship: string;
}

interface LinkedStudentItem {
  id: number;
  full_name: string;
  email: string;
  grade_level: number;
  avatar_json: AvatarConfig | null;
  current_plan: {
    plan_code: string;
    plan_name: string;
    effective_tier: 'FREE' | 'PLUS' | 'PRO';
    source: 'PERSONAL' | 'COMBO';
    status: string;
    combo_group_name?: string | null;
  };
}

interface UpgradeRequestItem {
  id: number;
  student_id: number;
  student_name?: string;
  student_email?: string;
  parent_id: number;
  parent_name?: string;
  plan_code: string;
  plan_name: string;
  plan_group?: string;
  monthly_price: number;
  max_seats: number;
  billing_cycle: 'MONTHLY' | 'SEMESTER';
  note: string | null;
  status: 'PENDING' | 'APPROVED' | 'DECLINED' | 'CANCELLED';
  responded_at: string | null;
  created_at: string;
}

interface BillingOverviewResponse {
  current_plan: {
    plan_code: string;
    plan_name: string;
    status: string;
    daily_ai_limit: number;
    trial_days_remaining: number;
    is_trial_active: boolean;
    effective_tier: 'FREE' | 'PLUS' | 'PRO';
    expires_at: string | null;
    source: 'PERSONAL' | 'COMBO';
    combo_group_id: number | null;
    combo_group_name: string | null;
    used_ai_today: number;
    remaining_ai_today: number;
  };
  used_ai_today: number;
  plans: BillingPlanItem[];
  owned_groups: OwnedComboGroup[];
  joined_group: JoinedComboGroup | null;
  linked_parents: LinkedParentItem[];
  linked_students: LinkedStudentItem[];
  upgrade_requests: UpgradeRequestItem[];
}

interface BillingTransaction {
  id: number;
  tx_code: string;
  tx_type: string;
  amount: number;
  description: string;
  created_at: string;
}

type HubTab = 'individual' | 'combo' | 'history';

function tierLevel(tier: string | undefined): number {
  const t = String(tier || 'FREE').toUpperCase();
  if (t === 'PRO') return 3;
  if (t === 'PLUS') return 2;
  return 1;
}

const REQUEST_STATUS_META: Record<string, { label: string; cls: string }> = {
  PENDING: { label: 'Đang chờ Phụ huynh duyệt', cls: 'bg-amber-100 text-amber-900' },
  APPROVED: { label: 'Đã duyệt & Kích hoạt', cls: 'bg-emerald-100 text-emerald-800' },
  DECLINED: { label: 'Phụ huynh hẹn dịp sau', cls: 'bg-slate-200 text-slate-700' },
  CANCELLED: { label: 'Đã hủy', cls: 'bg-rose-100 text-rose-700' },
};

export default function BillingHubView({ defaultTab }: { defaultTab?: HubTab }) {
  const { user, avatarItems, refreshUser } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<BillingOverviewResponse | null>(null);
  const [transactions, setTransactions] = useState<BillingTransaction[]>([]);
  const [activeTab, setActiveTab] = useState<HubTab>(defaultTab || 'individual');
  const [billingCycle, setBillingCycle] = useState<'MONTHLY' | 'SEMESTER'>('MONTHLY');
  const [selectedChildId, setSelectedChildId] = useState<number | null>(null);

  // Combo management interactive states
  const [emailInputs, setEmailInputs] = useState<Record<number, string>>({});
  const [addingGroupId, setAddingGroupId] = useState<number | null>(null);
  const [copiedCodeGroupId, setCopiedCodeGroupId] = useState<number | null>(null);
  const [editingNameGroupId, setEditingNameGroupId] = useState<number | null>(null);
  const [groupNameDraft, setGroupNameDraft] = useState('');
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [joining, setJoining] = useState(false);

  // Parent approval request note modal
  const [requestTargetPlan, setRequestTargetPlan] = useState<BillingPlanItem | null>(null);
  const [requestNote, setRequestNote] = useState('');
  const [sendingRequest, setSendingRequest] = useState(false);
  const [respondingReqId, setRespondingReqId] = useState<number | null>(null);

  // Confirm modal
  const [confirmModal, setConfirmModal] = useState<{
    open: boolean;
    title: string;
    description: string;
    confirmText: string;
    variant: 'primary' | 'danger';
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Mentor vào /billing -> tự chuyển mượt sang bảng giá Mentor SaaS
  useEffect(() => {
    if (user?.role === 'MENTOR') {
      router.replace('/mentor-portal?tab=plans');
    }
  }, [user?.role, router]);

  const loadAll = useCallback(async () => {
    if (!user || user.role === 'MENTOR') return;
    try {
      const [ovRes, txRes] = await Promise.all([
        apiFetch<BillingOverviewResponse>('/api/billing/overview'),
        apiFetch<{ transactions: BillingTransaction[] }>('/api/billing/my-transactions'),
      ]);
      setOverview(ovRes);
      setTransactions(
        (txRes.transactions || []).filter((t) => t.tx_type === 'SUBSCRIPTION')
      );

      if (ovRes.linked_students?.length > 0 && !selectedChildId) {
        setSelectedChildId(ovRes.linked_students[0].id);
      }

      const urlTab = searchParams?.get('tab');
      if (urlTab === 'individual' || urlTab === 'combo' || urlTab === 'history') {
        setActiveTab(urlTab);
      } else if (!defaultTab) {
        const hasCombo =
          ovRes.current_plan.source === 'COMBO' ||
          (ovRes.owned_groups || []).some(
            (g) => g.status === 'ACTIVE' && new Date(g.expires_at).getTime() > Date.now()
          );
        setActiveTab(hasCombo || user.role === 'PARENT' ? 'combo' : 'individual');
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải Trung tâm Gói cước.');
    } finally {
      setLoading(false);
    }
  }, [user, defaultTab, searchParams, selectedChildId, toast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  function getPlanDisplayPrice(plan: BillingPlanItem) {
    if (plan.monthly_price <= 0) {
      return { total: 0, perMonth: 0, perSeatMonth: 0 };
    }
    if (billingCycle === 'SEMESTER') {
      const total = plan.semester_price || Math.round(plan.monthly_price * 4 * 0.8);
      const perMonth = Math.round(total / 4);
      const perSeatMonth =
        plan.semester_price_per_seat ||
        Math.round(perMonth / Math.max(1, plan.max_seats));
      return { total, perMonth, perSeatMonth };
    }
    return {
      total: plan.monthly_price,
      perMonth: plan.monthly_price,
      perSeatMonth: plan.price_per_seat || Math.round(plan.monthly_price / Math.max(1, plan.max_seats)),
    };
  }

  function requestSubscribePlan(plan: BillingPlanItem) {
    const p = getPlanDisplayPrice(plan);
    const isParentBuyingForChild =
      user?.role === 'PARENT' &&
      plan.plan_group === 'INDIVIDUAL' &&
      selectedChildId !== null;
    const childObj = overview?.linked_students.find((s) => s.id === selectedChildId);

    setConfirmModal({
      open: true,
      title: `Kích hoạt ${plan.name}?`,
      description: `${
        billingCycle === 'SEMESTER'
          ? `Thanh toán theo Học kỳ (tiết kiệm 20%): ${formatVnd(p.total)} / học kỳ`
          : `Thanh toán theo tháng: ${formatVnd(p.total)} / tháng`
      }${isParentBuyingForChild && childObj ? ` cho tài khoản em ${childObj.full_name}` : ''}. Quyền lợi sẽ được kích hoạt ngay lập tức.`,
      confirmText: 'Xác nhận kích hoạt',
      variant: 'primary',
      onConfirm: async () => {
        const res = await apiFetch<{ message: string }>('/api/billing/subscribe', {
          method: 'POST',
          body: {
            plan_code: plan.code,
            billing_cycle: billingCycle,
            ...(isParentBuyingForChild ? { target_student_id: selectedChildId } : {}),
          },
        });
        toast.success(res.message);
        await Promise.all([loadAll(), refreshUser()]);
      },
    });
  }

  async function handleSubmitParentRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!requestTargetPlan) return;
    setSendingRequest(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/billing/upgrade-requests', {
        method: 'POST',
        body: {
          plan_code: requestTargetPlan.code,
          billing_cycle: billingCycle,
          note: requestNote.trim() || undefined,
        },
      });
      toast.success(res.message);
      setRequestTargetPlan(null);
      setRequestNote('');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể gửi đề xuất tới Phụ huynh.');
    } finally {
      setSendingRequest(false);
    }
  }

  async function handleRespondUpgradeRequest(reqId: number, action: 'APPROVE' | 'DECLINE') {
    setRespondingReqId(reqId);
    try {
      const res = await apiFetch<{ message: string }>(
        `/api/billing/upgrade-requests/${reqId}/respond`,
        {
          method: 'PATCH',
          body: { action },
        }
      );
      toast.success(res.message);
      await Promise.all([loadAll(), refreshUser()]);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể xử lý đề xuất nâng cấp.');
    } finally {
      setRespondingReqId(null);
    }
  }

  async function handleCopyInviteCode(group: OwnedComboGroup) {
    try {
      await navigator.clipboard.writeText(group.invite_code);
      setCopiedCodeGroupId(group.id);
      toast.success(`Đã sao chép mã mời ${group.invite_code}!`);
      setTimeout(() => setCopiedCodeGroupId(null), 2000);
    } catch {
      toast.error('Không thể sao chép tự động.');
    }
  }

  async function handleAddMember(e: React.FormEvent, groupId: number) {
    e.preventDefault();
    const email = (emailInputs[groupId] || '').trim();
    if (!email) return;
    setAddingGroupId(groupId);
    try {
      const res = await apiFetch<{ message: string }>(`/api/billing/combo/${groupId}/members`, {
        method: 'POST',
        body: { email },
      });
      setEmailInputs((prev) => ({ ...prev, [groupId]: '' }));
      toast.success(res.message);
      await Promise.all([loadAll(), refreshUser()]);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể thêm thành viên.');
    } finally {
      setAddingGroupId(null);
    }
  }

  async function handleJoinByCode(e: React.FormEvent) {
    e.preventDefault();
    if (!joinCodeInput.trim()) return;
    setJoining(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/billing/combo/join', {
        method: 'POST',
        body: { invite_code: joinCodeInput.trim().toUpperCase() },
      });
      setJoinCodeInput('');
      toast.success(res.message);
      await Promise.all([loadAll(), refreshUser()]);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tham gia nhóm Combo.');
    } finally {
      setJoining(false);
    }
  }

  async function handleSaveGroupName(groupId: number) {
    if (!groupNameDraft.trim()) return;
    try {
      await apiFetch(`/api/billing/combo/${groupId}`, {
        method: 'PATCH',
        body: { group_name: groupNameDraft.trim() },
      });
      setEditingNameGroupId(null);
      toast.success('Đã đổi tên nhóm Combo!');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể đổi tên nhóm.');
    }
  }

  function requestRegenerateCode(group: OwnedComboGroup) {
    setConfirmModal({
      open: true,
      title: 'Tạo mã mời nhóm mới?',
      description: `Mã cũ "${group.invite_code}" sẽ hết hiệu lực ngay lập tức. Các thành viên đã tham gia vẫn giữ nguyên quyền lợi.`,
      confirmText: 'Tạo mã mới',
      variant: 'primary',
      onConfirm: async () => {
        const res = await apiFetch<{ invite_code: string }>(`/api/billing/combo/${group.id}`, {
          method: 'PATCH',
          body: { regenerate_invite_code: true },
        });
        toast.success(`Đã tạo mã mời mới: ${res.invite_code}`);
        await loadAll();
      },
    });
  }

  function requestRemoveMember(group: OwnedComboGroup, member: ComboMember) {
    setConfirmModal({
      open: true,
      title: `Gỡ ${member.full_name} khỏi nhóm?`,
      description: `Suất thành viên của ${member.email} sẽ được giải phóng ngay để cấp cho học sinh khác.`,
      confirmText: 'Gỡ khỏi nhóm',
      variant: 'danger',
      onConfirm: async () => {
        const res = await apiFetch<{ message: string }>(
          `/api/billing/combo/${group.id}/members/${member.student_id}`,
          { method: 'DELETE' }
        );
        toast.success(res.message);
        await Promise.all([loadAll(), refreshUser()]);
      },
    });
  }

  function requestLeaveJoinedGroup(group: JoinedComboGroup) {
    if (!user) return;
    setConfirmModal({
      open: true,
      title: `Rời khỏi nhóm "${group.group_name}"?`,
      description: 'Sau khi rời nhóm, tài khoản của bạn sẽ trở về gói cá nhân hiện có.',
      confirmText: 'Rời nhóm',
      variant: 'danger',
      onConfirm: async () => {
        const res = await apiFetch<{ message: string }>(
          `/api/billing/combo/${group.id}/members/${user.id}`,
          { method: 'DELETE' }
        );
        toast.success(res.message);
        await Promise.all([loadAll(), refreshUser()]);
      },
    });
  }

  async function runConfirmed() {
    if (!confirmModal) return;
    setConfirmBusy(true);
    try {
      await confirmModal.onConfirm();
      setConfirmModal(null);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Thao tác chưa thể hoàn tất.');
    } finally {
      setConfirmBusy(false);
    }
  }

  if (loading || !overview) return <PageSkeleton />;

  const cur = overview.current_plan;
  const aiLimit = Math.max(1, cur.daily_ai_limit || 5);
  const aiUsed = overview.used_ai_today || 0;
  const aiPct = Math.min(100, Math.round((aiUsed / aiLimit) * 100));

  const individualPlans = overview.plans.filter(
    (p) =>
      p.plan_group === 'INDIVIDUAL' ||
      (user?.role === 'PARENT' && p.plan_group === 'ADDON')
  );
  const comboPlans = overview.plans.filter(
    (p) => p.plan_group === 'COMBO' || p.max_seats > 1
  );
  const activeOwnedGroups = (overview.owned_groups || []).filter(
    (g) => g.status === 'ACTIVE' && new Date(g.expires_at).getTime() > Date.now()
  );
  const hasOwnedProCombo = activeOwnedGroups.some((g) => g.effective_tier === 'PRO');

  // Xác định gói đang so sánh cho thẻ Cá nhân (của chính học sinh, hoặc của con đang chọn nếu là Phụ huynh)
  const selectedChild =
    user?.role === 'PARENT'
      ? overview.linked_students.find((s) => s.id === selectedChildId) || null
      : null;
  const targetEffPlan = selectedChild ? selectedChild.current_plan : cur;
  const targetHasPaidOrCombo =
    (targetEffPlan.status === 'ACTIVE' && targetEffPlan.plan_code !== 'FREE') ||
    targetEffPlan.source === 'COMBO';
  const targetTierNum = targetHasPaidOrCombo ? tierLevel(targetEffPlan.effective_tier) : 1;

  const canAskParent = user?.role === 'STUDENT' && (overview.linked_parents || []).length > 0;
  const pendingRequestsCount = (overview.upgrade_requests || []).filter(
    (r) => r.status === 'PENDING'
  ).length;

  return (
    <main className="mx-auto max-w-6xl space-y-7 px-4 py-7 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href={user?.role === 'PARENT' ? '/parent' : '/student'}
          className="inline-flex items-center gap-1.5 text-xs font-bold text-sky-700 hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Quay lại không gian của bạn
        </Link>

        {/* Nút gạt Theo tháng / Theo học kỳ (tiết kiệm 20%) */}
        <div className="inline-flex items-center gap-1 rounded-2xl border border-slate-200 bg-white p-1 shadow-sm">
          <button
            type="button"
            onClick={() => setBillingCycle('MONTHLY')}
            className={`rounded-xl px-3.5 py-1.5 text-xs font-extrabold transition ${
              billingCycle === 'MONTHLY'
                ? 'bg-[#1B3142] text-white shadow-sm'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            Theo tháng
          </button>
          <button
            type="button"
            onClick={() => setBillingCycle('SEMESTER')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-extrabold transition ${
              billingCycle === 'SEMESTER'
                ? 'bg-[#3B7A14] text-white shadow-sm'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <span>Theo học kỳ</span>
            <span
              className={`rounded-full px-1.5 py-0.5 text-[10px] font-black ${
                billingCycle === 'SEMESTER'
                  ? 'bg-amber-300 text-slate-950'
                  : 'bg-emerald-100 text-emerald-800'
              }`}
            >
              -20%
            </span>
          </button>
        </div>
      </div>

      {/* BANNER TRẠNG THÁI GÓI HIỆN TẠI */}
      <section className="relative overflow-hidden rounded-[28px] border-2 border-[#EFC68E] p-6 pb-14 text-slate-900 shadow-kio-savanna sm:p-8 sm:pb-16">
        <SavannaCommunityBackdrop />
        <div className="relative grid gap-6 lg:grid-cols-12 lg:items-center">
          <div className="flex items-start gap-4 lg:col-span-7">
            <WildlifeMascot animal="camel" size={78} className="hidden shrink-0 sm:block" />
            <div className="min-w-0 space-y-2">
              <WoodenSignBadge icon={<Crown className="h-3.5 w-3.5" />}>
                TRUNG TÂM GÓI CƯỚC &amp; COMBO KIOSTUDY
              </WoodenSignBadge>
              <h1 className="kio-title-sticker-savanna text-2xl font-extrabold tracking-tight sm:text-3xl">
                {cur.plan_name}
              </h1>
              <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold">
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-3 py-1 ${
                    cur.source === 'COMBO'
                      ? 'bg-[#3B7A14] text-white'
                      : 'bg-[#1B3142] text-white'
                  }`}
                >
                  {cur.source === 'COMBO'
                    ? `Nguồn: Combo 5 tài khoản (${cur.combo_group_name || 'Nhóm 5 HS'})`
                    : 'Nguồn: Gói cá nhân'}
                </span>
                {cur.expires_at && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-white/90 px-3 py-1 text-slate-800 ring-1 ring-amber-200">
                    <Clock className="h-3.5 w-3.5 text-amber-700" />
                    Hạn: {new Date(cur.expires_at).toLocaleDateString('vi-VN')}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Thanh tiến độ hạn mức AI hôm nay */}
          <div className="rounded-2xl border border-amber-200 bg-white/95 p-4 shadow-sm backdrop-blur lg:col-span-5">
            <div className="flex items-center justify-between text-xs font-extrabold text-slate-800">
              <span className="inline-flex items-center gap-1.5">
                <BrainCircuit className="h-4 w-4 text-indigo-600" />
                Hạn mức AI hôm nay
              </span>
              <span className="font-mono text-indigo-700">
                {aiUsed} / {aiLimit} lượt
              </span>
            </div>
            <div className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                className={`h-full rounded-full transition-all ${
                  aiPct >= 90 ? 'bg-rose-500' : 'bg-gradient-to-r from-indigo-600 to-sky-500'
                }`}
                style={{ width: `${aiPct}%` }}
              />
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[11px] font-semibold text-slate-600">
              <span>Còn lại {cur.remaining_ai_today} lượt hôm nay</span>
              <span>Bao gồm AI Studio &amp; Quét đề</span>
            </div>
          </div>
        </div>
      </section>

      {/* THANH CHUYỂN 3 TAB THỐNG NHẤT */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm">
        {[
          { id: 'individual' as HubTab, label: 'Gói Cá nhân', icon: Crown },
          { id: 'combo' as HubTab, label: 'Combo Nhóm 5 Tài khoản', icon: Users },
          {
            id: 'history' as HubTab,
            label:
              pendingRequestsCount > 0
                ? `Quyền lợi & Lịch sử (${pendingRequestsCount} đề xuất)`
                : 'Quyền lợi & Lịch sử',
            icon: Receipt,
          },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-extrabold transition sm:text-sm ${
                active
                  ? 'bg-[#1B3142] text-white shadow-sm'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* ==================================================================== */}
      {/* TAB 1: GÓI CÁ NHÂN                                                   */}
      {/* ==================================================================== */}
      {activeTab === 'individual' && (
        <section className="space-y-5">
          {user?.role === 'PARENT' && overview.linked_students.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-200 bg-sky-50 px-5 py-3.5">
              <div>
                <div className="text-xs font-extrabold text-sky-950">
                  Chọn tài khoản con nhận gói cá nhân
                </div>
                <div className="text-[11px] font-medium text-sky-800">
                  Khi kích hoạt gói Plus/Pro, quyền lợi sẽ được bật ngay cho tài khoản con đã chọn.
                </div>
              </div>
              <select
                value={selectedChildId || ''}
                onChange={(e) => setSelectedChildId(Number(e.target.value))}
                className="rounded-xl border border-sky-300 bg-white px-3.5 py-2 text-xs font-extrabold text-slate-900"
              >
                {overview.linked_students.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.full_name} (Lớp {c.grade_level} · Hiện tại: {c.current_plan.effective_tier})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid gap-5 md:grid-cols-3">
            {individualPlans.map((plan) => {
              const p = getPlanDisplayPrice(plan);
              const isPro = plan.effective_tier === 'PRO';
              const isPlus = plan.effective_tier === 'PLUS';
              const isFree = plan.code === 'FREE';
              const isAddon = plan.plan_group === 'ADDON';
              const reqTierNum = tierLevel(plan.effective_tier);

              const isCurrentPlan =
                !isAddon &&
                ((isFree && !targetHasPaidOrCombo) ||
                  (targetHasPaidOrCombo && targetEffPlan.effective_tier === plan.effective_tier));

              const lockedDuplicate =
                !isAddon && !isFree && targetHasPaidOrCombo && targetTierNum === reqTierNum;
              const lockedDowngrade =
                !isAddon && !isFree && targetHasPaidOrCombo && targetTierNum > reqTierNum;

              let lockedLabel: string | null = null;
              if (lockedDowngrade) {
                lockedLabel = 'Đã có gói cao hơn';
              } else if (lockedDuplicate) {
                lockedLabel =
                  targetEffPlan.source === 'COMBO'
                    ? 'Đang dùng qua Combo nhóm'
                    : 'Đang sử dụng gói này';
              } else if (isFree && targetHasPaidOrCombo) {
                lockedLabel = 'Đã có gói cao hơn';
              }

              return (
                <div
                  key={plan.id}
                  className={`flex flex-col justify-between rounded-3xl border-2 p-6 shadow-sm transition ${
                    isPro
                      ? 'border-amber-300 bg-gradient-to-br from-[#1B3142] via-slate-900 to-[#1E3A5F] text-white'
                      : isPlus
                        ? 'border-indigo-400 bg-white text-slate-900 shadow-md'
                        : 'border-slate-200 bg-white text-slate-900'
                  }`}
                >
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={`rounded-full px-3 py-0.5 text-[11px] font-extrabold ${
                          isPro
                            ? 'bg-amber-400 text-slate-950'
                            : isPlus
                              ? 'bg-indigo-100 text-indigo-900'
                              : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {plan.badge_text ||
                          (isPro
                            ? 'Toàn diện 1-1'
                            : isPlus
                              ? 'Phổ biến nhất'
                              : isAddon
                                ? 'Gói Phụ huynh'
                                : 'Khởi đầu')}
                      </span>
                      {isCurrentPlan && (
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-black ${
                            isPro
                              ? 'bg-emerald-400 text-slate-950'
                              : 'bg-emerald-100 text-emerald-900'
                          }`}
                        >
                          Gói hiện tại của bạn
                        </span>
                      )}
                    </div>

                    <h3 className="mt-3 text-xl font-extrabold">{plan.name}</h3>
                    <div className="mt-2 flex items-baseline gap-1.5">
                      <span className="text-3xl font-black">
                        {p.total === 0 ? '0đ' : formatVnd(p.perMonth)}
                      </span>
                      <span className="text-xs opacity-75">/ tháng</span>
                    </div>
                    {billingCycle === 'SEMESTER' && p.total > 0 && (
                      <div
                        className={`mt-1 text-[11px] font-bold ${
                          isPro ? 'text-amber-300' : 'text-emerald-700'
                        }`}
                      >
                        Thanh toán {formatVnd(p.total)} / học kỳ (tiết kiệm 20%)
                      </div>
                    )}

                    <div
                      className={`mt-3 inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-extrabold ${
                        isPro
                          ? 'bg-white/10 text-amber-200'
                          : 'bg-indigo-50 text-indigo-800'
                      }`}
                    >
                      <BrainCircuit className="h-3.5 w-3.5" />
                      <span>{plan.daily_ai_limit} lượt AI / ngày</span>
                    </div>

                    <ul className="mt-4 space-y-2">
                      {(plan.features_json?.highlights || []).map((line, i) => (
                        <li
                          key={i}
                          className={`flex items-start gap-2 text-xs ${
                            isPro ? 'text-slate-100' : 'text-slate-700'
                          }`}
                        >
                          <CheckCircle2
                            className={`mt-0.5 h-4 w-4 shrink-0 ${
                              isPro ? 'text-amber-400' : 'text-emerald-600'
                            }`}
                          />
                          <span>{line}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="mt-6 space-y-2">
                    {lockedLabel ? (
                      <button
                        type="button"
                        disabled
                        className={`flex w-full cursor-not-allowed items-center justify-center gap-1.5 rounded-2xl px-4 py-3 text-xs font-extrabold ${
                          isPro
                            ? 'bg-white/15 text-slate-200'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        <Lock className="h-3.5 w-3.5" />
                        <span>{lockedLabel}</span>
                      </button>
                    ) : isFree ? (
                      <div className="rounded-2xl bg-slate-100 px-4 py-3 text-center text-xs font-extrabold text-slate-700">
                        Đang sử dụng gói Miễn phí
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => requestSubscribePlan(plan)}
                          className={`w-full rounded-2xl px-4 py-3 text-xs font-extrabold shadow-sm transition ${
                            isPro
                              ? 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                              : 'bg-indigo-600 text-white hover:bg-indigo-700'
                          }`}
                        >
                          Nâng cấp ngay
                        </button>
                        {canAskParent && !isAddon && (
                          <button
                            type="button"
                            onClick={() => {
                              setRequestTargetPlan(plan);
                              setRequestNote('');
                            }}
                            className={`flex w-full items-center justify-center gap-1.5 rounded-2xl border px-4 py-2 text-xs font-extrabold transition ${
                              isPro
                                ? 'border-white/25 bg-white/10 text-white hover:bg-white/20'
                                : 'border-amber-300 bg-amber-50 text-amber-950 hover:bg-amber-100'
                            }`}
                          >
                            <HeartHandshake className="h-3.5 w-3.5" />
                            <span>Gửi đề xuất cho Phụ huynh</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* ==================================================================== */}
      {/* TAB 2: COMBO NHÓM 5 TÀI KHOẢN                                        */}
      {/* ==================================================================== */}
      {activeTab === 'combo' && (
        <div className="space-y-6">
          {/* Thẻ mua 2 gói Combo Kết nối tri thức */}
          {comboPlans.length > 0 && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-extrabold text-slate-900">
                  Gói Combo Kết nối tri thức (5 tài khoản học sinh)
                </h2>
                <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-extrabold text-emerald-900">
                  Chia sẻ linh hoạt gia đình hoặc nhóm bạn thân
                </span>
              </div>

              <div className="grid gap-6 md:grid-cols-2">
                {comboPlans.map((plan) => {
                  const p = getPlanDisplayPrice(plan);
                  const isPro = plan.effective_tier === 'PRO';
                  const seats = Math.max(1, plan.max_seats || 5);
                  const blockedDowngrade = !isPro && hasOwnedProCombo;

                  return (
                    <div
                      key={plan.id}
                      className={`flex flex-col justify-between rounded-3xl border-2 p-6 shadow-sm ${
                        isPro
                          ? 'border-amber-300 bg-gradient-to-br from-[#1C3B10] via-[#284E14] to-[#4A2E14] text-white'
                          : 'border-emerald-300 bg-white text-slate-900'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-3 py-0.5 text-[11px] font-extrabold ${
                              isPro
                                ? 'bg-amber-400 text-slate-950'
                                : 'bg-emerald-100 text-emerald-900'
                            }`}
                          >
                            <Sparkles className="h-3 w-3" /> {plan.badge_text || 'Ưu đãi nhóm 5 HS'}
                          </span>
                          <span className="text-xs font-bold opacity-85">
                            Tối đa {seats} học sinh
                          </span>
                        </div>

                        <h3 className="mt-3 text-xl font-extrabold">{plan.name}</h3>
                        <div className="mt-2 flex flex-wrap items-baseline gap-2">
                          <span className="text-3xl font-black">{formatVnd(p.perMonth)}</span>
                          <span className="text-xs opacity-75">/ tháng</span>
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-xs font-extrabold ${
                              isPro
                                ? 'bg-white/15 text-amber-300'
                                : 'bg-sky-100 text-sky-900'
                            }`}
                          >
                            ~{formatVnd(p.perSeatMonth)} / học sinh / tháng
                          </span>
                        </div>
                        {billingCycle === 'SEMESTER' && (
                          <div
                            className={`mt-1 text-[11px] font-bold ${
                              isPro ? 'text-amber-300' : 'text-emerald-700'
                            }`}
                          >
                            Trọn gói Học kỳ: {formatVnd(p.total)} (tiết kiệm 20%)
                          </div>
                        )}

                        <div
                          className={`mt-3 inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-extrabold ${
                            isPro
                              ? 'bg-white/10 text-amber-200'
                              : 'bg-indigo-50 text-indigo-800'
                          }`}
                        >
                          <BrainCircuit className="h-3.5 w-3.5" />
                          <span>{plan.daily_ai_limit} lượt AI/ngày cho từng học sinh</span>
                        </div>

                        <ul className="mt-4 space-y-2">
                          {(plan.features_json?.highlights || []).map((line, i) => (
                            <li
                              key={i}
                              className={`flex items-start gap-2 text-xs ${
                                isPro ? 'text-amber-50' : 'text-slate-700'
                              }`}
                            >
                              <CheckCircle2
                                className={`mt-0.5 h-4 w-4 shrink-0 ${
                                  isPro ? 'text-amber-400' : 'text-emerald-600'
                                }`}
                              />
                              <span>{line}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <div className="mt-6 space-y-2">
                        {blockedDowngrade ? (
                          <button
                            type="button"
                            disabled
                            className="flex w-full cursor-not-allowed items-center justify-center gap-1.5 rounded-2xl bg-slate-100 px-4 py-3 text-xs font-extrabold text-slate-500"
                          >
                            <Lock className="h-3.5 w-3.5" /> Đang sở hữu Combo Pro cao hơn
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => requestSubscribePlan(plan)}
                              className={`w-full rounded-2xl px-4 py-3 text-xs font-extrabold shadow-sm transition ${
                                isPro
                                  ? 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                                  : 'bg-[#3B7A14] text-white hover:bg-emerald-800'
                              }`}
                            >
                              Đăng ký Combo ngay
                            </button>
                            {canAskParent && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRequestTargetPlan(plan);
                                  setRequestNote('');
                                }}
                                className={`flex w-full items-center justify-center gap-1.5 rounded-2xl border px-4 py-2 text-xs font-extrabold transition ${
                                  isPro
                                    ? 'border-white/25 bg-white/10 text-white hover:bg-white/20'
                                    : 'border-amber-300 bg-amber-50 text-amber-950 hover:bg-amber-100'
                                }`}
                              >
                                <HeartHandshake className="h-3.5 w-3.5" />
                                <span>Nhờ Phụ huynh mua Combo này</span>
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Tham gia nhóm bằng mã mời (Học sinh) */}
          {user?.role === 'STUDENT' && (
            <section className="rounded-3xl border border-sky-200 bg-white p-6 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
                    <KeyRound className="h-5 w-5 text-sky-600" />
                    Tham gia nhóm Combo bằng mã mời
                  </h2>
                  <p className="mt-1 text-xs text-slate-600">
                    Nhập mã mời từ bố mẹ hoặc trưởng nhóm (VD:{' '}
                    <span className="font-mono font-bold text-indigo-700">KIO-5P-XXXX</span>) để
                    nhận quyền Plus/Pro ngay tức thì.
                  </p>
                </div>

                <form onSubmit={(e) => void handleJoinByCode(e)} className="flex w-full gap-2 sm:w-auto">
                  <input
                    type="text"
                    required
                    value={joinCodeInput}
                    onChange={(e) => setJoinCodeInput(e.target.value)}
                    placeholder="KIO-5P-XXXX"
                    className="flex-1 rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm font-bold uppercase text-slate-900 sm:w-48"
                  />
                  <button
                    type="submit"
                    disabled={joining}
                    className="shrink-0 rounded-xl bg-[#1B3142] px-4 py-2 text-xs font-extrabold text-white hover:bg-slate-800 disabled:opacity-60"
                  >
                    {joining ? 'Đang tham gia...' : 'Kích hoạt ngay'}
                  </button>
                </form>
              </div>
            </section>
          )}

          {/* Nhóm đang thừa hưởng quyền */}
          {overview.joined_group &&
            !activeOwnedGroups.some((g) => g.id === overview.joined_group?.id) && (
              <section className="rounded-3xl border border-emerald-200 bg-emerald-50/70 p-6 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-3 py-0.5 text-[11px] font-extrabold text-white">
                      <CheckCircle2 className="h-3.5 w-3.5" /> ĐANG THỪA HƯỞNG QUYỀN{' '}
                      {overview.joined_group.effective_tier} TỪ COMBO
                    </span>
                    <h2 className="text-lg font-extrabold text-slate-900">
                      {overview.joined_group.group_name} ({overview.joined_group.plan_name})
                    </h2>
                    <p className="text-xs text-slate-600">
                      Chủ nhóm: <strong>{overview.joined_group.owner_name}</strong> ·{' '}
                      <strong>{overview.joined_group.daily_ai_limit} lượt AI/ngày</strong> · Hạn đến{' '}
                      {new Date(overview.joined_group.expires_at).toLocaleDateString('vi-VN')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => requestLeaveJoinedGroup(overview.joined_group!)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-4 py-2 text-xs font-extrabold text-rose-700 hover:bg-rose-50"
                  >
                    <LogOut className="h-3.5 w-3.5" /> Rời nhóm
                  </button>
                </div>
              </section>
            )}

          {/* Quản lý lưới 5 suất cho các nhóm đang sở hữu */}
          {activeOwnedGroups.map((group) => {
            const isPro = group.effective_tier === 'PRO';
            const seatPct = Math.min(
              100,
              Math.round((group.used_seats / Math.max(1, group.max_seats)) * 100)
            );
            const isFull = group.used_seats >= group.max_seats;
            const emptySlotsCount = Math.max(0, group.max_seats - group.members.length);

            return (
              <section
                key={group.id}
                className="space-y-6 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-7"
              >
                <div className="grid gap-5 lg:grid-cols-12">
                  <div className="space-y-2 lg:col-span-7">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-3 py-0.5 text-[11px] font-extrabold ${
                          isPro ? 'bg-amber-100 text-amber-900' : 'bg-indigo-100 text-indigo-800'
                        }`}
                      >
                        <Crown className="h-3.5 w-3.5" /> {group.plan_name}
                      </span>
                      <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-800">
                        Đang hoạt động · Hạn {new Date(group.expires_at).toLocaleDateString('vi-VN')}
                      </span>
                    </div>

                    {editingNameGroupId === group.id ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={groupNameDraft}
                          onChange={(e) => setGroupNameDraft(e.target.value)}
                          className="rounded-xl border border-indigo-300 px-3 py-1.5 text-sm font-bold text-slate-900"
                        />
                        <button
                          type="button"
                          onClick={() => void handleSaveGroupName(group.id)}
                          className="rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-extrabold text-white"
                        >
                          Lưu tên
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingNameGroupId(null)}
                          className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600"
                        >
                          Hủy
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <h3 className="text-xl font-extrabold text-slate-900">{group.group_name}</h3>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingNameGroupId(group.id);
                            setGroupNameDraft(group.group_name);
                          }}
                          className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-indigo-600"
                          title="Đổi tên nhóm"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                      </div>
                    )}

                    <div className="max-w-md pt-1">
                      <div className="mb-1 flex justify-between text-xs font-extrabold">
                        <span className="text-slate-700">
                          Suất đã cấp: {group.used_seats} / {group.max_seats} học sinh
                        </span>
                        <span className="text-indigo-700">{group.daily_ai_limit} AI/ngày/HS</span>
                      </div>
                      <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-indigo-600 to-sky-500 transition-all"
                          style={{ width: `${seatPct}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Mã mời nhóm */}
                  <div className="flex flex-col justify-between rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4 lg:col-span-5">
                    <div className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-800">
                      Mã mời nhóm (Gửi bạn học tự tham gia)
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="font-mono text-2xl font-extrabold tracking-widest text-indigo-950">
                        {group.invite_code}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleCopyInviteCode(group)}
                          className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-extrabold text-white hover:bg-indigo-700"
                        >
                          {copiedCodeGroupId === group.id ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          <span>{copiedCodeGroupId === group.id ? 'Đã chép' : 'Sao chép'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => requestRegenerateCode(group)}
                          className="rounded-xl border border-indigo-200 bg-white p-2 text-indigo-700 hover:bg-indigo-100"
                          title="Đổi mã mời mới"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Lưới 5 suất */}
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {group.members.map((m, idx) => (
                    <div
                      key={m.student_id}
                      className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50/70 p-4"
                    >
                      <div className="flex items-start gap-3">
                        <AvatarSvg avatarJson={m.avatar_json} items={avatarItems} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-extrabold text-indigo-800">
                              Suất #{idx + 1}
                            </span>
                            <span className="text-[11px] font-bold text-slate-500">
                              Lớp {m.grade_level}
                            </span>
                          </div>
                          <div className="mt-1 truncate text-sm font-extrabold text-slate-900">
                            {m.full_name}
                          </div>
                          <div className="truncate text-xs text-slate-500">{m.email}</div>
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-2.5">
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                          <ShieldCheck className="h-3.5 w-3.5" />
                          {isPro ? 'Quyền Pro + Báo cáo PH' : 'Đặc quyền Plus đang bật'}
                        </span>
                        <button
                          type="button"
                          onClick={() => requestRemoveMember(group, m)}
                          className="inline-flex items-center gap-1 rounded-lg bg-rose-50 px-2 py-1 text-[11px] font-extrabold text-rose-700 hover:bg-rose-100"
                        >
                          <Trash2 className="h-3 w-3" /> Gỡ
                        </button>
                      </div>
                    </div>
                  ))}

                  {Array.from({ length: emptySlotsCount }).map((_, idx) => (
                    <div
                      key={`empty-${group.id}-${idx}`}
                      className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/40 p-5 text-center"
                    >
                      <Users className="h-6 w-6 text-slate-300" />
                      <div className="mt-1.5 text-xs font-extrabold text-slate-500">
                        Suất #{group.members.length + idx + 1} còn trống
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400">
                        Thêm bằng email hoặc gửi mã {group.invite_code}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Form thêm học sinh bằng email */}
                <form
                  onSubmit={(e) => void handleAddMember(e, group.id)}
                  className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-4"
                >
                  <div className="flex min-w-[240px] flex-1 items-center gap-2">
                    <UserPlus className="h-4 w-4 shrink-0 text-indigo-600" />
                    <input
                      type="email"
                      required
                      disabled={isFull}
                      value={emailInputs[group.id] || ''}
                      onChange={(e) =>
                        setEmailInputs((prev) => ({ ...prev, [group.id]: e.target.value }))
                      }
                      placeholder={
                        isFull
                          ? `Đã dùng đủ ${group.max_seats}/${group.max_seats} suất`
                          : 'Nhập email tài khoản Học sinh muốn cấp suất...'
                      }
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={isFull || addingGroupId === group.id}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-extrabold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    <UserPlus className="h-4 w-4" />
                    <span>
                      {addingGroupId === group.id ? 'Đang thêm...' : 'Thêm học sinh'}
                    </span>
                  </button>
                </form>
              </section>
            );
          })}
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 3: QUYỀN LỢI, ĐỀ XUẤT PHỤ HUYNH & LỊCH SỬ GIAO DỊCH              */}
      {/* ==================================================================== */}
      {activeTab === 'history' && (
        <div className="space-y-6">
          {/* Đặc quyền hiện đang mở khóa */}
          <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
              <ShieldCheck className="h-5 w-5 text-emerald-600" />
              Đặc quyền đang mở khóa trên tài khoản của bạn
            </h2>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[
                { label: `Hạn mức AI: ${cur.daily_ai_limit} lượt / ngày`, active: true },
                {
                  label: 'Kho bài giảng & Đề thi Plus/Pro GDPT 2018',
                  active: cur.effective_tier === 'PLUS' || cur.effective_tier === 'PRO',
                },
                {
                  label: 'Tủ đồ Avatar Gen Z vật phẩm Plus',
                  active: cur.effective_tier === 'PLUS' || cur.effective_tier === 'PRO',
                },
                {
                  label: 'AI Quét đề Ảnh / PDF / Word (tới 12 trang)',
                  active: true,
                },
                {
                  label: 'Báo cáo tiến bộ chuyên sâu cho Phụ huynh',
                  active: cur.effective_tier === 'PRO',
                },
                {
                  label: 'Ưu tiên ghép Cố vấn 1-1 & lộ trình cá nhân hóa',
                  active: cur.effective_tier === 'PRO',
                },
              ].map((item) => (
                <div
                  key={item.label}
                  className={`flex items-center gap-2.5 rounded-2xl border px-4 py-3 text-xs font-bold ${
                    item.active
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                      : 'border-slate-200 bg-slate-50 text-slate-500'
                  }`}
                >
                  {item.active ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                  ) : (
                    <Lock className="h-4 w-4 shrink-0 text-slate-400" />
                  )}
                  <span>{item.label}</span>
                </div>
              ))}
            </div>
          </section>

          {/* Đề xuất nâng cấp đã gửi / chờ Phụ huynh duyệt */}
          <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
              <HeartHandshake className="h-5 w-5 text-amber-600" />
              {user?.role === 'PARENT'
                ? 'Đề xuất nâng cấp gói từ con'
                : 'Đề xuất nâng cấp đã gửi Phụ huynh'}
            </h2>

            {(overview.upgrade_requests || []).length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">
                Chưa có đề xuất nâng cấp nào.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {overview.upgrade_requests.map((r) => {
                  const st = REQUEST_STATUS_META[r.status] || {
                    label: r.status,
                    cls: 'bg-slate-100 text-slate-700',
                  };
                  return (
                    <div
                      key={r.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-extrabold text-slate-900">
                            {r.plan_name}
                          </span>
                          <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${st.cls}`}>
                            {st.label}
                          </span>
                          <span className="text-xs font-bold text-indigo-700">
                            {formatVnd(r.monthly_price)}/tháng ·{' '}
                            {r.billing_cycle === 'SEMESTER' ? 'Học kỳ (-20%)' : 'Hàng tháng'}
                          </span>
                        </div>
                        <div className="text-xs text-slate-600">
                          {user?.role === 'PARENT'
                            ? `Con: ${r.student_name}`
                            : `Gửi tới: ${r.parent_name}`}{' '}
                          · {new Date(r.created_at).toLocaleString('vi-VN')}
                        </div>
                        {r.note && (
                          <div className="text-xs italic text-slate-700">&ldquo;{r.note}&rdquo;</div>
                        )}
                      </div>

                      {user?.role === 'PARENT' && r.status === 'PENDING' && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={respondingReqId === r.id}
                            onClick={() => void handleRespondUpgradeRequest(r.id, 'APPROVE')}
                            className="inline-flex items-center gap-1 rounded-xl bg-[#3B7A14] px-3.5 py-2 text-xs font-extrabold text-white hover:bg-emerald-800 disabled:opacity-60"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>Duyệt &amp; Kích hoạt ngay</span>
                          </button>
                          <button
                            type="button"
                            disabled={respondingReqId === r.id}
                            onClick={() => void handleRespondUpgradeRequest(r.id, 'DECLINE')}
                            className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-extrabold text-slate-700 hover:bg-slate-100"
                          >
                            <XCircle className="h-3.5 w-3.5" /> Để sau
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Lịch sử giao dịch gói cước */}
          <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
              <CreditCard className="h-5 w-5 text-indigo-600" />
              Lịch sử giao dịch gói cước ({transactions.length})
            </h2>
            {transactions.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">Chưa có giao dịch đăng ký gói nào.</p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3">Mã biên lai</th>
                      <th className="py-2 pr-3">Nội dung</th>
                      <th className="py-2 pr-3 text-right">Số tiền</th>
                      <th className="py-2 text-right">Thời gian</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {transactions.map((tx) => (
                      <tr key={tx.id}>
                        <td className="py-2.5 pr-3 font-mono font-bold text-slate-800">
                          {tx.tx_code}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-700">{tx.description}</td>
                        <td className="py-2.5 pr-3 text-right font-extrabold text-emerald-700">
                          {formatVnd(tx.amount)}
                        </td>
                        <td className="py-2.5 text-right text-slate-500">
                          {new Date(tx.created_at).toLocaleString('vi-VN')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Modal Gửi đề xuất cho Phụ huynh */}
      {requestTargetPlan && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleSubmitParentRequest(e)}
            className="w-full max-w-md space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl"
          >
            <div>
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-extrabold text-amber-900">
                <HeartHandshake className="h-3 w-3" /> NHỜ PHỤ HUYNH DUYỆT 1 CHẠM
              </span>
              <h3 className="mt-2 text-lg font-extrabold text-slate-900">
                Gửi đề xuất {requestTargetPlan.name}
              </h3>
              <p className="mt-1 text-xs text-slate-600">
                Đề xuất sẽ được gửi thẳng tới{' '}
                <strong>{overview.linked_parents[0]?.full_name}</strong> kèm thông báo thời gian
                thực để Phụ huynh xem quyền lợi và duyệt ngay.
              </p>
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">
                Lời nhắn ngắn gửi bố mẹ (tùy chọn)
              </label>
              <textarea
                rows={3}
                maxLength={300}
                value={requestNote}
                onChange={(e) => setRequestNote(e.target.value)}
                placeholder="VD: Bố mẹ duyệt giúp con gói Plus để con quét đề và ôn thi giữa kỳ ạ!"
                className="w-full rounded-xl border border-slate-300 p-3 text-xs text-slate-900"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRequestTargetPlan(null)}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-extrabold text-slate-700"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={sendingRequest}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#3B7A14] px-4 py-2 text-xs font-extrabold text-white hover:bg-emerald-800 disabled:opacity-60"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{sendingRequest ? 'Đang gửi...' : 'Gửi đề xuất ngay'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmModal
        open={Boolean(confirmModal?.open)}
        title={confirmModal?.title || ''}
        description={confirmModal?.description || ''}
        confirmText={confirmModal?.confirmText || 'Xác nhận'}
        variant={confirmModal?.variant || 'primary'}
        loading={confirmBusy}
        onConfirm={() => void runConfirmed()}
        onCancel={() => setConfirmModal(null)}
      />
    </main>
  );
}
