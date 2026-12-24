'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  BrainCircuit,
  Check,
  CheckCircle2,
  Copy,
  Crown,
  Edit3,
  KeyRound,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { apiFetch, ApiError, formatVnd } from '@/lib/api';
import { useAuth, type AvatarConfig } from '@/contexts/AuthContext';
import RoleGuard from '@/components/RoleGuard';
import AvatarSvg from '@/components/AvatarSvg';
import { useToast } from '@/components/ui/ToastProvider';
import ConfirmModal from '@/components/ui/ConfirmModal';
import { PageSkeleton } from '@/components/ui/Skeleton';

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

interface ComboPlanCatalogItem {
  id: number;
  code: string;
  name: string;
  monthly_price: number;
  daily_ai_limit: number;
  plan_group: string;
  effective_tier: 'FREE' | 'PLUS' | 'PRO';
  max_seats: number;
  badge_text: string | null;
  is_active: boolean;
  features_json: { highlights?: string[] } | null;
}

export default function ComboManagementPage() {
  return (
    <RoleGuard allowedRoles={['STUDENT', 'PARENT', 'SUPER_ADMIN']}>
      <ComboManagementContent />
    </RoleGuard>
  );
}

function ComboManagementContent() {
  const { user, avatarItems, refreshUser } = useAuth();
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [ownedGroups, setOwnedGroups] = useState<OwnedComboGroup[]>([]);
  const [joinedGroup, setJoinedGroup] = useState<JoinedComboGroup | null>(null);
  const [comboPlans, setComboPlans] = useState<ComboPlanCatalogItem[]>([]);

  // Per-group interactive state
  const [emailInputs, setEmailInputs] = useState<Record<number, string>>({});
  const [addingGroupId, setAddingGroupId] = useState<number | null>(null);
  const [copiedCodeGroupId, setCopiedCodeGroupId] = useState<number | null>(null);
  const [editingNameGroupId, setEditingNameGroupId] = useState<number | null>(null);
  const [groupNameDraft, setGroupNameDraft] = useState('');

  // Join by invite code
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [joining, setJoining] = useState(false);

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

  const loadAll = useCallback(async () => {
    try {
      const [mineRes, plansRes] = await Promise.all([
        apiFetch<{ owned_groups: OwnedComboGroup[]; joined_group: JoinedComboGroup | null }>(
          '/api/billing/combo/mine'
        ),
        apiFetch<{ plans: ComboPlanCatalogItem[] }>('/api/billing/plans', { skipAuth: true }),
      ]);
      setOwnedGroups(mineRes.owned_groups || []);
      setJoinedGroup(mineRes.joined_group || null);
      setComboPlans(
        (plansRes.plans || []).filter(
          (p) => p.is_active && (p.plan_group === 'COMBO' || Number(p.max_seats) > 1)
        )
      );
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải thông tin gói Combo.');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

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
      description: `Mã cũ "${group.invite_code}" sẽ bị vô hiệu hóa ngay lập tức. Các thành viên đã tham gia vẫn giữ nguyên quyền lợi.`,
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
      description: `Suất thành viên của ${member.email} sẽ được giải phóng ngay để bạn có thể cấp cho học sinh khác.`,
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
      description: `Sau khi rời nhóm, tài khoản của bạn sẽ trở về gói cá nhân hiện có.`,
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

  function requestSubscribeCombo(plan: ComboPlanCatalogItem) {
    setConfirmModal({
      open: true,
      title: `Kích hoạt ${plan.name}?`,
      description: `Giá ${formatVnd(plan.monthly_price)}/tháng · Cấp quyền bậc ${plan.effective_tier} (${plan.daily_ai_limit} lượt AI/ngày/tài khoản) cho tối đa ${plan.max_seats} học sinh.`,
      confirmText: 'Đăng ký Combo ngay',
      variant: 'primary',
      onConfirm: async () => {
        const res = await apiFetch<{ message: string }>('/api/billing/subscribe', {
          method: 'POST',
          body: { plan_code: plan.code, months: 1, billing_cycle: 'MONTHLY' },
        });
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

  if (loading) return <PageSkeleton />;

  const activeOwnedGroups = ownedGroups.filter(
    (g) => g.status === 'ACTIVE' && new Date(g.expires_at).getTime() > Date.now()
  );

  return (
    <main className="mx-auto max-w-6xl space-y-8 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href={user?.role === 'PARENT' ? '/parent' : '/student'}
          className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-800"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Quay lại không gian của bạn
        </Link>
      </div>

      {/* Hero Banner */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#312E81] via-[#4F46E5] to-[#0284C7] p-6 text-white shadow-kio-hover sm:p-8">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-16 -top-16 h-60 w-60 rounded-full bg-amber-300/20 blur-3xl"
        />
        <div className="relative">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-extrabold ring-1 ring-white/20 backdrop-blur">
            <Users className="h-3.5 w-3.5 text-amber-300" /> COMBO KẾT NỐI TRI THỨC · 5 TÀI KHOẢN
          </span>
          <h1 className="mt-2 text-2xl font-extrabold tracking-tight sm:text-3xl">
            Quản lý Nhóm Combo &amp; Suất Học sinh
          </h1>
          <p className="mt-1 max-w-2xl text-xs text-indigo-100/95 sm:text-sm">
            Chia sẻ quyền lợi Plus/Pro cho tối đa 5 học sinh trong cùng gia đình hoặc nhóm bạn thân.
            Mọi quyền lợi AI, kho đề, tủ đồ Avatar và báo cáo Phụ huynh được kích hoạt tức thì cho
            từng thành viên.
          </p>
        </div>
      </section>

      {/* 1. NHÓM COMBO ĐANG THAM GIA (NẾU LÀ THÀNH VIÊN) */}
      {joinedGroup && !activeOwnedGroups.some((g) => g.id === joinedGroup.id) && (
        <section className="rounded-3xl border border-emerald-200 bg-emerald-50/70 p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-3 py-0.5 text-[11px] font-extrabold text-white">
                <CheckCircle2 className="h-3.5 w-3.5" /> ĐANG THỪA HƯỞNG QUYỀN {joinedGroup.effective_tier} TỪ COMBO
              </span>
              <h2 className="text-lg font-extrabold text-slate-900">
                {joinedGroup.group_name} ({joinedGroup.plan_name})
              </h2>
              <p className="text-xs text-slate-600">
                Chủ nhóm: <strong>{joinedGroup.owner_name}</strong> ·{' '}
                <strong>{joinedGroup.daily_ai_limit} lượt AI/ngày</strong> · Hiệu lực đến{' '}
                {new Date(joinedGroup.expires_at).toLocaleDateString('vi-VN')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => requestLeaveJoinedGroup(joinedGroup)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-4 py-2 text-xs font-extrabold text-rose-700 hover:bg-rose-50"
            >
              <LogOut className="h-3.5 w-3.5" /> Rời nhóm
            </button>
          </div>
        </section>
      )}

      {/* 2. CÁC NHÓM COMBO NGƯỜI DÙNG ĐANG LÀM CHỦ */}
      {activeOwnedGroups.map((group) => {
        const isPro = group.effective_tier === 'PRO';
        const seatPct = Math.min(100, Math.round((group.used_seats / Math.max(1, group.max_seats)) * 100));
        const isFull = group.used_seats >= group.max_seats;
        const emptySlotsCount = Math.max(0, group.max_seats - group.members.length);

        return (
          <section
            key={group.id}
            className="space-y-6 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-7"
          >
            {/* Group Header + Invite Code */}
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
                      className="rounded-xl border border-indigo-300 px-3 py-1.5 text-sm font-bold"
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
                    <h2 className="text-xl font-extrabold text-slate-900">{group.group_name}</h2>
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
                      Suất đang kích hoạt: {group.used_seats} / {group.max_seats} tài khoản học sinh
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

              {/* Invite Code Box */}
              <div className="flex flex-col justify-between rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4 lg:col-span-5">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-700">
                  Mã mời nhóm (Gửi cho học sinh tự tham gia)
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

            {/* Lưới 5 suất thành viên trực quan */}
            <div>
              <h3 className="mb-3 text-sm font-extrabold text-slate-900">
                Danh sách {group.max_seats} suất thành viên
              </h3>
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
                      {isPro ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-extrabold text-emerald-800">
                          <ShieldCheck className="h-3 w-3" />
                          Báo cáo chuyên sâu cho PH: Đã bật
                          {m.linked_parents_count > 0 ? ` (${m.linked_parents_count} PH)` : ''}
                        </span>
                      ) : (
                        <span className="text-[11px] font-semibold text-indigo-700">
                          {m.linked_parents_count > 0
                            ? `Đã liên kết ${m.linked_parents_count} Phụ huynh`
                            : 'Đặc quyền Plus đang bật'}
                        </span>
                      )}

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
            </div>

            {/* Form thêm học sinh bằng Email */}
            <form
              onSubmit={(e) => void handleAddMember(e, group.id)}
              className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-4"
            >
              <div className="flex flex-1 items-center gap-2 min-w-[240px]">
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
                      ? `Đã dùng đủ ${group.max_seats}/${group.max_seats} suất — gỡ bớt để thêm mới`
                      : 'Nhập email tài khoản Học sinh muốn cấp suất (VD: banhoc@kiostudy.vn)...'
                  }
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold focus:border-indigo-500 focus:outline-none disabled:bg-slate-100"
                />
              </div>
              <button
                type="submit"
                disabled={isFull || addingGroupId === group.id}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2 text-xs font-extrabold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                <UserPlus className="h-3.5 w-3.5" />
                <span>
                  {addingGroupId === group.id ? 'Đang thêm...' : 'Thêm học sinh vào nhóm'}
                </span>
              </button>
            </form>
          </section>
        );
      })}

      {/* 3. KHUNG THAM GIA NHÓM BẰNG MÃ MỜI (DÀNH CHO HỌC SINH) */}
      {user?.role === 'STUDENT' && (
        <section className="rounded-3xl border border-sky-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
                <KeyRound className="h-5 w-5 text-sky-600" />
                Tham gia nhóm Combo bằng mã mời
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                Nếu bố mẹ hoặc trưởng nhóm đã mua Combo 5 tài khoản, hãy nhập mã mời (VD:{' '}
                <span className="font-mono font-bold text-indigo-700">KIO-5P-XXXX</span>) để nhận
                quyền Plus/Pro ngay lập tức.
              </p>
            </div>

            <form onSubmit={(e) => void handleJoinByCode(e)} className="flex w-full gap-2 sm:w-auto">
              <input
                type="text"
                required
                value={joinCodeInput}
                onChange={(e) => setJoinCodeInput(e.target.value)}
                placeholder="KIO-5P-XXXX"
                className="flex-1 rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-xs font-extrabold uppercase sm:w-48"
              />
              <button
                type="submit"
                disabled={joining}
                className="rounded-xl bg-sky-600 px-5 py-2 text-xs font-extrabold text-white hover:bg-sky-700 disabled:opacity-60"
              >
                {joining ? 'Đang tham gia...' : 'Kích hoạt ngay'}
              </button>
            </form>
          </div>
        </section>
      )}

      {/* 4. THẺ ĐĂNG KÝ 2 GÓI COMBO (HIỆN KHI CHƯA SỞ HỮU HOẶC MUỐN MUA THÊM) */}
      {comboPlans.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-lg font-extrabold text-slate-900">
            {activeOwnedGroups.length > 0
              ? 'Mở rộng thêm gói Combo Kết nối tri thức'
              : 'Chọn gói Combo Kết nối tri thức cho 5 học sinh'}
          </h2>

          <div className="grid gap-6 md:grid-cols-2">
            {comboPlans.map((plan) => {
              const isPro = plan.effective_tier === 'PRO';
              const seats = Math.max(1, Number(plan.max_seats || 5));
              return (
                <div
                  key={plan.id}
                  className={`flex flex-col justify-between rounded-3xl border p-6 shadow-sm ${
                    isPro
                      ? 'border-amber-400 bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white'
                      : 'border-indigo-200 bg-white text-slate-900'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-3 py-0.5 text-[11px] font-extrabold ${
                          isPro ? 'bg-amber-400 text-slate-950' : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        <Sparkles className="h-3 w-3" /> {plan.badge_text || 'Ưu đãi nhóm 5 HS'}
                      </span>
                      <span className="text-xs font-bold opacity-80">Tối đa {seats} tài khoản</span>
                    </div>

                    <h3 className="mt-3 text-xl font-extrabold">{plan.name}</h3>
                    <div className="mt-2 flex items-baseline gap-2">
                      <span className="text-3xl font-extrabold">{formatVnd(plan.monthly_price)}</span>
                      <span className="text-xs opacity-75">/ tháng</span>
                      <span className="text-xs font-bold opacity-90">
                        (~{formatVnd(Math.round(plan.monthly_price / seats))}/HS)
                      </span>
                    </div>

                    <div
                      className={`mt-3 inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-extrabold ${
                        isPro ? 'bg-white/10 text-amber-200' : 'bg-indigo-50 text-indigo-800'
                      }`}
                    >
                      <BrainCircuit className="h-3.5 w-3.5" />
                      <span>{plan.daily_ai_limit} lượt AI/ngày cho mỗi thành viên</span>
                    </div>

                    <ul className="mt-4 space-y-2">
                      {(plan.features_json?.highlights || []).map((line, i) => (
                        <li
                          key={i}
                          className={`flex items-start gap-2 text-xs ${
                            isPro ? 'text-indigo-100' : 'text-slate-700'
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

                  <button
                    type="button"
                    onClick={() => requestSubscribeCombo(plan)}
                    className={`mt-6 w-full rounded-2xl px-4 py-3 text-xs font-extrabold transition ${
                      isPro
                        ? 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                        : 'bg-indigo-600 text-white hover:bg-indigo-700'
                    }`}
                  >
                    Đăng ký {plan.name} ngay
                  </button>
                </div>
              );
            })}
          </div>
        </section>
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
