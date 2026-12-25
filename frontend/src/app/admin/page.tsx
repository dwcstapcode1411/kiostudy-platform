'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Award,
  BellRing,
  BookOpen,
  BrainCircuit,
  Building2,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Database,
  Download,
  Lock,
  Palette,
  PlusCircle,
  Search,
  Shield,
  Sliders,
  Sparkles,
  Unlock,
  Users,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import { apiFetch, ApiError, formatVnd } from '@/lib/api';
import { useAuth, type RoleCode } from '@/contexts/AuthContext';
import RoleGuard from '@/components/RoleGuard';
import AdminPlansTab from '@/components/admin/AdminPlansTab';
import AdminCurriculumTab from '@/components/admin/AdminCurriculumTab';
import AdminAvatarTab from '@/components/admin/AdminAvatarTab';
import AdminContractsMentorsTab from '@/components/admin/AdminContractsMentorsTab';
import AdminNotificationsTab from '@/components/admin/AdminNotificationsTab';
import AdminSchoolsTab from '@/components/admin/AdminSchoolsTab';
import { PageSkeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/ToastProvider';
import ConfirmModal from '@/components/ui/ConfirmModal';

interface AdminOverview {
  users_by_role: Array<{ role_code: string; role_name: string; total: number }>;
  metrics: {
    total_users: number;
    verified_mentors: number;
    pending_mentors: number;
    active_contracts: number;
    total_escrow_balance: string | number;
    total_platform_fee_revenue: string | number;
    total_subscription_revenue: string | number;
    total_mentor_bonus_points: string | number;
    total_ai_diagnoses: number;
    blocked_pii_messages: number;
  };
}

interface AdminUserRow {
  id: number;
  full_name: string;
  email: string;
  school_name: string | null;
  is_active: boolean;
  role_code: RoleCode;
  role_name: string;
  xp_points: number | null;
  streak_days: number | null;
  arena_points: number | null;
  arena_tier: { code: string; name: string } | null;
  current_plan_code: string | null;
  wallet_balance: number | null;
  hourly_rate: number | null;
  bonus_points: number | null;
}

interface AdminTxRow {
  id: number;
  tx_code: string;
  user_name: string;
  user_email: string;
  contract_code: string | null;
  tx_type: string;
  amount: number;
  description: string;
  created_at: string;
}

interface FeatureFlagRow {
  flag_key: string;
  is_enabled: boolean;
  description: string | null;
}

interface AuditLogRow {
  id: number;
  actor_name: string | null;
  actor_email: string | null;
  action: string;
  target_table: string;
  target_id: string;
  created_at: string;
}

type AdminTabKey =
  | 'overview'
  | 'plans'
  | 'curriculum'
  | 'avatar'
  | 'users'
  | 'schools'
  | 'contracts'
  | 'notifications'
  | 'system';

const ROLE_LABELS: Record<RoleCode, string> = {
  STUDENT: 'Học sinh',
  PARENT: 'Phụ huynh',
  MENTOR: 'Cố vấn',
  SCHOOL_ADMIN: 'Nhà trường',
  SUPER_ADMIN: 'Quản trị hệ thống',
};

const FLAG_META: Record<string, { title: string; impact: string }> = {
  growth_journal_enabled: {
    title: 'Nhật ký trưởng thành riêng tư cho học sinh',
    impact: 'Bật không gian Nhật ký bầu trời sao tháng, theo dõi chỗ hổng và thư tuần gửi Phụ huynh.',
  },
  enable_ai_diagnosis: {
    title: 'Trợ lý AI Chẩn đoán 3 trục kiến thức',
    impact: 'Bật/tắt chức năng phân tích bài làm sai và sinh lộ trình ôn tập bằng AI trên toàn hệ thống.',
  },
  enable_public_quiz: {
    title: 'Đấu trường Public Quiz thời gian thực',
    impact: 'Cho phép học sinh và nhà trường mở phòng thi đấu câu hỏi trực tiếp có bảng xếp hạng.',
  },
  enable_mentor_3party_contract: {
    title: 'Hệ sinh thái Cố vấn & Hợp đồng 3 bên',
    impact: 'Kích hoạt đặt buổi học thử, ký Hợp đồng 3 bên (PH – HS – Cố vấn) và bảo vệ ký quỹ Escrow.',
  },
  enable_masked_phone_proxy: {
    title: 'Bộ lọc ẩn số điện thoại & liên kết ngoài',
    impact: 'Tự động ẩn SĐT, tài khoản mạng xã hội và đường dẫn ngoài trong khung chat để bảo vệ học sinh.',
  },
  enable_b2b_class_plan: {
    title: 'Gói Lớp học / Nhà trường (B2B)',
    impact: 'Mở tính năng đăng ký và quản lý gói tài khoản tập trung theo quy mô lớp học hoặc trường học.',
  },
  enable_micro_session_30m: {
    title: 'Buổi học ngắn 30 phút (Micro-session)',
    impact: 'Cho phép học sinh đặt lịch buổi cố vấn ngắn 30 phút để tháo gỡ nhanh 1 chuyên đề khó.',
  },
  enable_reverse_proof_grading: {
    title: 'Nghiệm thu Bằng chứng ngược tự động',
    impact: 'Yêu cầu học sinh tự giải thích lại kiến thức đạt ≥ 70% trước khi giải ngân học phí buổi học.',
  },
};

const USERS_PAGE_SIZE = 8;
const AUDIT_PAGE_SIZE = 10;

export default function AdminPortalPage() {
  return (
    <RoleGuard allowedRoles={['SUPER_ADMIN']}>
      <AdminPortalContent />
    </RoleGuard>
  );
}

function AdminPortalContent() {
  const { user } = useAuth();
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<AdminTabKey>('overview');
  const [loading, setLoading] = useState(true);

  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [transactions, setTransactions] = useState<AdminTxRow[]>([]);
  const [txFilter, setTxFilter] = useState('ALL');

  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState<'ALL' | RoleCode>('ALL');
  const [userPage, setUserPage] = useState(1);

  const [flags, setFlags] = useState<FeatureFlagRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditTableFilter, setAuditTableFilter] = useState('ALL');
  const [auditPage, setAuditPage] = useState(1);

  // Create user form
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<RoleCode>('STUDENT');
  const [exporting, setExporting] = useState(false);

  // Asset adjustment modal
  const [adjustUser, setAdjustUser] = useState<AdminUserRow | null>(null);
  const [adjXp, setAdjXp] = useState('');
  const [adjStreak, setAdjStreak] = useState('');
  const [adjArenaPoints, setAdjArenaPoints] = useState('');
  const [adjPlan, setAdjPlan] = useState('');
  const [adjPlanDays, setAdjPlanDays] = useState(30);
  const [adjWallet, setAdjWallet] = useState('');
  const [adjRate, setAdjRate] = useState('');
  const [adjPassword, setAdjPassword] = useState('');
  const [savingAdj, setSavingAdj] = useState(false);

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
    if (!user) return;
    try {
      const [ov, us, fl, al, tx] = await Promise.all([
        apiFetch<AdminOverview>('/api/admin/overview'),
        apiFetch<{ users: AdminUserRow[] }>('/api/admin/users'),
        apiFetch<{ feature_flags: FeatureFlagRow[] }>('/api/admin/feature-flags'),
        apiFetch<{ audit_logs: AuditLogRow[] }>('/api/admin/audit-logs?limit=150'),
        apiFetch<{ transactions: AdminTxRow[] }>('/api/admin/transactions?limit=100'),
      ]);
      setOverview(ov);
      setUsers(us.users || []);
      setFlags(fl.feature_flags || []);
      setAuditLogs(al.audit_logs || []);
      setTransactions(tx.transactions || []);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải bảng quản trị hệ thống.');
    } finally {
      setLoading(false);
    }
  }, [user, toast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  function openAdjustModal(u: AdminUserRow) {
    setAdjustUser(u);
    setAdjXp(u.xp_points !== null ? String(u.xp_points) : '');
    setAdjStreak(u.streak_days !== null ? String(u.streak_days) : '');
    setAdjArenaPoints(u.arena_points !== null ? String(u.arena_points) : '');
    setAdjPlan('');
    setAdjPlanDays(30);
    setAdjWallet(u.wallet_balance !== null ? String(u.wallet_balance) : '');
    setAdjRate(u.hourly_rate !== null ? String(u.hourly_rate) : '');
    setAdjPassword('');
  }

  async function handleSaveAdjustAssets(e: React.FormEvent) {
    e.preventDefault();
    if (!adjustUser) return;
    setSavingAdj(true);
    try {
      const body: Record<string, unknown> = {};
      if (adjXp.trim() !== '') body.xp_points = Number(adjXp);
      if (adjStreak.trim() !== '') body.streak_days = Number(adjStreak);
      if (adjArenaPoints.trim() !== '') body.arena_points = Number(adjArenaPoints);
      if (adjPlan) {
        body.plan_code = adjPlan;
        body.plan_duration_days = adjPlanDays;
      }
      if (adjWallet.trim() !== '' && adjustUser.role_code === 'MENTOR') {
        body.wallet_balance = Number(adjWallet);
      }
      if (adjRate.trim() !== '' && adjustUser.role_code === 'MENTOR') {
        body.hourly_rate = Number(adjRate);
      }
      if (adjPassword.trim().length >= 6) {
        body.new_password = adjPassword.trim();
      }

      const res = await apiFetch<{ message: string }>(
        `/api/admin/users/${adjustUser.id}/adjust-assets`,
        { method: 'PATCH', body }
      );
      toast.success(res.message);
      setAdjustUser(null);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể điều chỉnh tài sản.');
    } finally {
      setSavingAdj(false);
    }
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch<{ message: string }>('/api/admin/users', {
        method: 'POST',
        body: {
          full_name: newName.trim(),
          email: newEmail.trim(),
          password: newPassword,
          role_code: newRole,
          school_name: 'THPT Phan Huy Chú – Đống Đa',
        },
      });
      setNewName('');
      setNewEmail('');
      setNewPassword('');
      toast.success(res.message);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tạo tài khoản.');
    }
  }

  function requestRoleChange(target: AdminUserRow, nextRole: RoleCode) {
    if (nextRole === target.role_code) return;
    setConfirmModal({
      open: true,
      title: `Đổi vai trò tài khoản ${target.full_name}`,
      description: `Chuyển quyền của ${target.email} từ "${ROLE_LABELS[target.role_code]}" sang "${ROLE_LABELS[nextRole]}"?`,
      confirmText: 'Xác nhận đổi vai trò',
      variant: 'primary',
      onConfirm: async () => {
        const res = await apiFetch<{ message: string }>(`/api/admin/users/${target.id}`, {
          method: 'PUT',
          body: { role_code: nextRole },
        });
        toast.success(res.message);
        await loadAll();
      },
    });
  }

  function requestToggleActive(target: AdminUserRow) {
    const willLock = target.is_active;
    setConfirmModal({
      open: true,
      title: willLock ? `Khóa tài khoản ${target.full_name}` : `Mở khóa tài khoản ${target.full_name}`,
      description: willLock
        ? `Tài khoản ${target.email} sẽ không thể đăng nhập cho đến khi được mở khóa lại.`
        : `Khôi phục quyền đăng nhập cho tài khoản ${target.email}.`,
      confirmText: willLock ? 'Khóa tài khoản' : 'Mở khóa ngay',
      variant: willLock ? 'danger' : 'primary',
      onConfirm: async () => {
        const res = await apiFetch<{ message: string }>(`/api/admin/users/${target.id}`, {
          method: 'PUT',
          body: { is_active: !target.is_active },
        });
        toast.success(res.message);
        await loadAll();
      },
    });
  }

  function requestToggleFlag(flagKey: string, nextVal: boolean, description?: string) {
    const meta = FLAG_META[flagKey];
    setConfirmModal({
      open: true,
      title: `${nextVal ? 'Bật' : 'Tắt'} tính năng: ${meta?.title || flagKey}`,
      description: `${meta?.impact || description || 'Thay đổi cấu hình vận hành hệ thống.'} Thao tác này lưu trong Nhật ký Kiểm toán.`,
      confirmText: nextVal ? 'Bật tính năng' : 'Tắt tính năng',
      variant: nextVal ? 'primary' : 'danger',
      onConfirm: async () => {
        const res = await apiFetch<{ message: string }>(
          `/api/admin/feature-flags/${encodeURIComponent(flagKey)}`,
          {
            method: 'PUT',
            body: { is_enabled: nextVal, description: description || meta?.impact },
          }
        );
        toast.success(res.message);
        await loadAll();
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
      toast.error(err instanceof ApiError ? err.message : 'Thao tác không thành công.');
    } finally {
      setConfirmBusy(false);
    }
  }

  async function handleExportBackup() {
    setExporting(true);
    try {
      const backup = await apiFetch<Record<string, unknown>>('/api/admin/backup');
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `kiostudy-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('Đã tải xuống bản sao lưu dữ liệu hệ thống!');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể xuất sao lưu dữ liệu.');
    } finally {
      setExporting(false);
    }
  }

  if (loading) {
    return <PageSkeleton />;
  }

  const m = overview?.metrics;

  const filteredTx = transactions.filter((t) => txFilter === 'ALL' || t.tx_type === txFilter);

  const filteredUsers = users.filter((u) => {
    const rMatch = userRoleFilter === 'ALL' || u.role_code === userRoleFilter;
    const q = userSearch.trim().toLowerCase();
    const tMatch =
      !q ||
      u.full_name.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      (u.school_name || '').toLowerCase().includes(q);
    return rMatch && tMatch;
  });
  const totalUserPages = Math.max(1, Math.ceil(filteredUsers.length / USERS_PAGE_SIZE));
  const pagedUsers = filteredUsers.slice((userPage - 1) * USERS_PAGE_SIZE, userPage * USERS_PAGE_SIZE);

  const auditTables = Array.from(new Set(auditLogs.map((l) => l.target_table))).sort();
  const filteredAudits = auditLogs.filter((log) => {
    const tblMatch = auditTableFilter === 'ALL' || log.target_table === auditTableFilter;
    const q = auditSearch.trim().toLowerCase();
    const tMatch =
      !q ||
      log.action.toLowerCase().includes(q) ||
      log.target_table.toLowerCase().includes(q) ||
      String(log.target_id).toLowerCase().includes(q) ||
      (log.actor_name || '').toLowerCase().includes(q);
    return tblMatch && tMatch;
  });
  const totalAuditPages = Math.max(1, Math.ceil(filteredAudits.length / AUDIT_PAGE_SIZE));
  const pagedAudits = filteredAudits.slice((auditPage - 1) * AUDIT_PAGE_SIZE, auditPage * AUDIT_PAGE_SIZE);

  const TABS: Array<{ key: AdminTabKey; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { key: 'overview', label: '1. Tổng quan & Tài chính', icon: Activity },
    { key: 'plans', label: '2. Gói cước & Bảng giá', icon: CreditCard },
    { key: 'curriculum', label: '3. Kho Đề thi & Học liệu', icon: BookOpen },
    { key: 'avatar', label: '4. Cửa hàng Avatar & XP', icon: Palette },
    { key: 'users', label: '5. Người dùng & Tài sản', icon: Users },
    { key: 'schools', label: '6. Trường học & Khu vực', icon: Building2 },
    { key: 'contracts', label: '7. Hợp đồng & Cố vấn', icon: Award },
    { key: 'notifications', label: '8. Thông báo hệ thống', icon: BellRing },
    { key: 'system', label: '9. Cấu hình & Audit Logs', icon: Sliders },
  ];

  return (
    <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
      {/* Header — Nhánh Quản trị Clean Sage & Wood trang trọng */}
      <section className="relative overflow-hidden rounded-3xl border-2 border-[#356F12] bg-gradient-to-br from-[#1B3A10] via-[#264D15] to-[#4D2E15] p-6 text-white shadow-kio-hover sm:p-8">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full bg-[#FDB827]/15 blur-3xl"
        />
        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-extrabold text-amber-300 ring-1 ring-white/20 backdrop-blur">
              <Shield className="h-3.5 w-3.5" /> SUPER ADMIN · TOÀN QUYỀN HỆ THỐNG
            </span>
            <h1 className="mt-2 text-2xl font-extrabold tracking-tight sm:text-3xl">
              Trung tâm Điều hành KIOSTUDY
            </h1>
          </div>

          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExportBackup()}
            className="kio-btn-amber"
          >
            <Download className="h-4 w-4" />
            <span>{exporting ? 'Đang tạo bản sao lưu...' : 'Sao lưu Toàn bộ CSDL (JSON)'}</span>
          </button>
        </div>

        {/* 6 Color-Coded KPI Cards */}
        {m && (
          <div className="kio-num relative mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <div className="rounded-2xl border border-white/15 bg-white/10 p-3.5 backdrop-blur-md">
              <div className="flex items-center gap-1 text-[11px] font-bold text-indigo-200">
                <Users className="h-3.5 w-3.5" /> Tổng người dùng
              </div>
              <div className="mt-1 text-2xl font-extrabold">{m.total_users}</div>
            </div>
            <div className="rounded-2xl border border-white/15 bg-white/10 p-3.5 backdrop-blur-md">
              <div className="flex items-center gap-1 text-[11px] font-bold text-sky-200">
                <CreditCard className="h-3.5 w-3.5" /> Doanh thu Gói
              </div>
              <div className="mt-1 text-xl font-extrabold">{formatVnd(m.total_subscription_revenue)}</div>
            </div>
            <div className="rounded-2xl border border-white/15 bg-white/10 p-3.5 backdrop-blur-md">
              <div className="flex items-center gap-1 text-[11px] font-bold text-emerald-200">
                <Wallet className="h-3.5 w-3.5" /> Tổng quỹ Escrow
              </div>
              <div className="mt-1 text-xl font-extrabold">{formatVnd(m.total_escrow_balance)}</div>
            </div>
            <div className="rounded-2xl border border-white/15 bg-white/10 p-3.5 backdrop-blur-md">
              <div className="flex items-center gap-1 text-[11px] font-bold text-amber-200">
                <Activity className="h-3.5 w-3.5" /> Phí nền tảng
              </div>
              <div className="mt-1 text-xl font-extrabold">{formatVnd(m.total_platform_fee_revenue)}</div>
            </div>
            <div className="rounded-2xl border border-white/15 bg-white/10 p-3.5 backdrop-blur-md">
              <div className="flex items-center gap-1 text-[11px] font-bold text-amber-300">
                <Sparkles className="h-3.5 w-3.5" /> Quỹ thưởng Cố vấn
              </div>
              <div className="mt-1 text-2xl font-extrabold">{Number(m.total_mentor_bonus_points || 0)} đ</div>
            </div>
            <div className="rounded-2xl border border-white/15 bg-white/10 p-3.5 backdrop-blur-md">
              <div className="flex items-center gap-1 text-[11px] font-bold text-sky-300">
                <BrainCircuit className="h-3.5 w-3.5" /> Lượt AI Chẩn đoán
              </div>
              <div className="mt-1 text-2xl font-extrabold">{m.total_ai_diagnoses}</div>
            </div>
          </div>
        )}
      </section>

      {/* Mobile Horizontal Pill Bar (< lg) */}
      <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1 lg:hidden">
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setActiveTab(t.key)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-2xl px-4 py-2.5 text-xs font-extrabold transition ${
                activeTab === t.key
                  ? 'bg-gradient-to-b from-[#4F9A1F] to-[#3F8417] text-white shadow-sm'
                  : 'border border-[#EFE0C9] bg-white text-slate-700 hover:bg-[#FDF6EC]'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Desktop Split Workspace (Sidebar Left + Content Right) */}
      <div className="grid gap-6 lg:grid-cols-12">
        <aside className="hidden lg:col-span-3 lg:block">
          <nav className="kio-card sticky top-20 space-y-1 p-3" aria-label="Danh mục quản trị">
            <div className="px-3 pb-2 pt-1 text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
              Phân hệ điều hành
            </div>
            {TABS.map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setActiveTab(t.key)}
                  className={`flex w-full items-center gap-2.5 rounded-2xl px-3.5 py-2.5 text-left text-xs font-extrabold transition ${
                    active
                      ? 'bg-gradient-to-b from-[#4F9A1F] to-[#3F8417] text-white shadow-sm'
                      : 'text-slate-700 hover:bg-[#FDF6EC] hover:text-[#522F1C]'
                  }`}
                >
                  <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-amber-300' : 'text-slate-400'}`} />
                  <span className="truncate">{t.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        <div className="min-w-0 space-y-6 lg:col-span-9">

      {/* TAB 1: OVERVIEW & TRANSACTIONS */}
      {activeTab === 'overview' && (
        <section className="kio-card space-y-4 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-extrabold text-slate-900">
              Giao dịch &amp; Doanh thu gần nhất ({filteredTx.length})
            </h2>
            <select
              value={txFilter}
              onChange={(e) => setTxFilter(e.target.value)}
              className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700"
            >
              <option value="ALL">Tất cả loại giao dịch</option>
              <option value="SUBSCRIPTION">Đăng ký gói cước</option>
              <option value="ESCROW_DEPOSIT">Nạp ký quỹ Escrow</option>
              <option value="PLATFORM_FEE">Phí nền tảng</option>
              <option value="MENTOR_PAYOUT">Giải ngân Cố vấn</option>
              <option value="REFUND">Hoàn quỹ</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">Mã giao dịch</th>
                  <th className="py-2 pr-3">Người dùng</th>
                  <th className="py-2 pr-3">Loại</th>
                  <th className="py-2 pr-3">Mô tả</th>
                  <th className="py-2 pr-3 text-right">Số tiền</th>
                  <th className="py-2 text-right">Thời gian</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTx.map((tx) => (
                  <tr key={tx.id}>
                    <td className="py-2.5 pr-3 font-mono font-bold text-slate-800">{tx.tx_code}</td>
                    <td className="py-2.5 pr-3">
                      <div className="font-bold text-slate-900">{tx.user_name}</div>
                      <div className="text-[11px] text-slate-500">{tx.user_email}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-[10px] font-extrabold text-indigo-800">
                        {tx.tx_type}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-slate-600">{tx.description}</td>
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
        </section>
      )}

      {/* TAB 2: PLANS */}
      {activeTab === 'plans' && <AdminPlansTab />}

      {/* TAB 3: CURRICULUM */}
      {activeTab === 'curriculum' && <AdminCurriculumTab />}

      {/* TAB 4: AVATAR STORE */}
      {activeTab === 'avatar' && <AdminAvatarTab />}

      {/* TAB 5: USERS & ASSETS */}
      {activeTab === 'users' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-8">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-extrabold text-slate-900">
                Danh sách Tài khoản &amp; Tài sản ({filteredUsers.length})
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={userSearch}
                    onChange={(e) => {
                      setUserSearch(e.target.value);
                      setUserPage(1);
                    }}
                    placeholder="Tìm họ tên, email..."
                    className="rounded-xl border border-slate-200 py-1.5 pl-8 pr-3 text-xs"
                  />
                </div>
                <select
                  value={userRoleFilter}
                  onChange={(e) => {
                    setUserRoleFilter(e.target.value as 'ALL' | RoleCode);
                    setUserPage(1);
                  }}
                  className="rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-bold text-slate-700"
                >
                  <option value="ALL">Tất cả vai trò</option>
                  <option value="STUDENT">Học sinh</option>
                  <option value="PARENT">Phụ huynh</option>
                  <option value="MENTOR">Cố vấn</option>
                  <option value="SCHOOL_ADMIN">Nhà trường</option>
                  <option value="SUPER_ADMIN">Quản trị</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3">Tài khoản</th>
                    <th className="py-2 pr-3">Tài sản / Gói</th>
                    <th className="py-2 pr-3">Vai trò</th>
                    <th className="py-2 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedUsers.map((u) => (
                    <tr key={u.id}>
                      <td className="py-3 pr-3">
                        <div className="font-extrabold text-slate-900">{u.full_name}</div>
                        <div className="text-[11px] text-slate-500">{u.email}</div>
                      </td>
                      <td className="py-3 pr-3 text-[11px]">
                        <div className="font-bold text-indigo-700">
                          Gói: {u.current_plan_code || 'FREE'}
                        </div>
                        {u.xp_points !== null && (
                          <div className="text-amber-700">
                            {u.xp_points} XP · {u.streak_days || 0} ngày
                          </div>
                        )}
                        {u.arena_points !== null && (
                          <div className="text-sky-700">
                            Đấu trường: {u.arena_points.toLocaleString('vi-VN')}đ
                            {u.arena_tier ? ` (${u.arena_tier.name})` : ''}
                          </div>
                        )}
                        {u.wallet_balance !== null && (
                          <div className="text-emerald-700">Ví: {formatVnd(u.wallet_balance)}</div>
                        )}
                      </td>
                      <td className="py-3 pr-3">
                        <select
                          value={u.role_code}
                          onChange={(e) => requestRoleChange(u, e.target.value as RoleCode)}
                          className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-bold"
                        >
                          <option value="STUDENT">Học sinh</option>
                          <option value="PARENT">Phụ huynh</option>
                          <option value="MENTOR">Cố vấn</option>
                          <option value="SCHOOL_ADMIN">Nhà trường</option>
                          <option value="SUPER_ADMIN">Quản trị</option>
                        </select>
                      </td>
                      <td className="py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openAdjustModal(u)}
                            className="inline-flex items-center gap-1 rounded-xl bg-indigo-50 px-2.5 py-1.5 text-[11px] font-extrabold text-indigo-700 hover:bg-indigo-100"
                          >
                            <Wrench className="h-3 w-3" /> Chỉnh tài sản
                          </button>
                          <button
                            type="button"
                            onClick={() => requestToggleActive(u)}
                            className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-extrabold ${
                              u.is_active
                                ? 'bg-emerald-100 text-emerald-800 hover:bg-rose-100 hover:text-rose-700'
                                : 'bg-rose-100 text-rose-700 hover:bg-emerald-100 hover:text-emerald-800'
                            }`}
                          >
                            {u.is_active ? <Unlock className="h-3 w-3" /> : <Lock className="h-3 w-3" />}
                            <span>{u.is_active ? 'Mở' : 'Khóa'}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {totalUserPages > 1 && (
              <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-600">
                <span>
                  Trang {userPage} / {totalUserPages}
                </span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={userPage <= 1}
                    onClick={() => setUserPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 font-bold disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" /> Trước
                  </button>
                  <button
                    type="button"
                    disabled={userPage >= totalUserPages}
                    onClick={() => setUserPage((p) => Math.min(totalUserPages, p + 1))}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 font-bold disabled:opacity-40"
                  >
                    Sau <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </section>

          <form
            onSubmit={(e) => void handleCreateUser(e)}
            className="kio-card h-fit space-y-3.5 p-6 lg:col-span-4"
          >
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <PlusCircle className="h-5 w-5 text-indigo-600" /> Tạo tài khoản mới
            </h2>
            <div>
              <label className="kio-label">Họ và tên</label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Nguyễn Minh Anh"
                className="kio-input"
              />
            </div>
            <div>
              <label className="kio-label">Email</label>
              <input
                type="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="email@kiostudy.vn"
                className="kio-input"
              />
            </div>
            <div>
              <label className="kio-label">Mật khẩu (tối thiểu 6 ký tự)</label>
              <input
                type="password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Nhập mật khẩu"
                className="kio-input"
              />
            </div>
            <div>
              <label className="kio-label">Vai trò</label>
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as RoleCode)}
                className="kio-input font-semibold"
              >
                <option value="STUDENT">Học sinh</option>
                <option value="PARENT">Phụ huynh</option>
                <option value="MENTOR">Cố vấn</option>
                <option value="SCHOOL_ADMIN">Nhà trường</option>
                <option value="SUPER_ADMIN">Quản trị hệ thống</option>
              </select>
            </div>
            <button type="submit" className="kio-btn-primary w-full">
              Tạo tài khoản ngay
            </button>
          </form>
        </div>
      )}

      {/* TAB 6: TRƯỜNG HỌC & KHU VỰC */}
      {activeTab === 'schools' && (
        <AdminSchoolsTab users={users} onRefreshUsers={loadAll} />
      )}

      {/* TAB 7: CONTRACTS & MENTORS */}
      {activeTab === 'contracts' && <AdminContractsMentorsTab />}

      {/* TAB 7: NOTIFICATIONS BROADCAST */}
      {activeTab === 'notifications' && <AdminNotificationsTab />}

      {/* TAB 8: FEATURE FLAGS & AUDIT LOGS */}
      {activeTab === 'system' && (
        <div className="space-y-6">
          <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-extrabold text-slate-900">
              Cấu hình Tính năng Vận hành Hệ thống
            </h2>
            <div className="grid gap-3 md:grid-cols-2">
              {flags.map((f) => {
                const meta = FLAG_META[f.flag_key];
                return (
                  <div
                    key={f.flag_key}
                    className="flex items-start justify-between gap-4 rounded-2xl border border-slate-200 bg-slate-50 p-4"
                  >
                    <div className="space-y-1">
                      <div className="text-sm font-extrabold text-slate-900">
                        {meta?.title || f.flag_key}
                      </div>
                      <p className="text-xs leading-relaxed text-slate-600">
                        {meta?.impact || f.description || 'Cấu hình tính năng hệ thống.'}
                      </p>
                      <div className="font-mono text-[10px] text-slate-400">Mã: {f.flag_key}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        requestToggleFlag(f.flag_key, !f.is_enabled, f.description || undefined)
                      }
                      className={`shrink-0 rounded-full px-4 py-1.5 text-xs font-extrabold transition ${
                        f.is_enabled
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                          : 'bg-slate-300 text-slate-700 hover:bg-slate-400'
                      }`}
                    >
                      {f.is_enabled ? 'ĐANG BẬT' : 'ĐANG TẮT'}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900">
                <Database className="h-5 w-5 text-indigo-600" />
                Nhật ký Kiểm toán ({filteredAudits.length})
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={auditSearch}
                  onChange={(e) => {
                    setAuditSearch(e.target.value);
                    setAuditPage(1);
                  }}
                  placeholder="Tìm hành động, người thao tác..."
                  className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs"
                />
                <select
                  value={auditTableFilter}
                  onChange={(e) => {
                    setAuditTableFilter(e.target.value);
                    setAuditPage(1);
                  }}
                  className="rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-bold text-slate-700"
                >
                  <option value="ALL">Tất cả bảng</option>
                  {auditTables.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3">Hành động</th>
                    <th className="py-2 pr-3">Bảng / ID</th>
                    <th className="py-2 pr-3">Người thực hiện</th>
                    <th className="py-2">Thời gian</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedAudits.map((log) => (
                    <tr key={log.id}>
                      <td className="py-2.5 pr-3 font-mono font-bold text-indigo-700">{log.action}</td>
                      <td className="py-2.5 pr-3 font-mono text-slate-600">
                        {log.target_table} #{log.target_id}
                      </td>
                      <td className="py-2.5 pr-3 font-semibold text-slate-800">
                        {log.actor_name || 'Hệ thống'}
                      </td>
                      <td className="py-2.5 text-slate-500">
                        {new Date(log.created_at).toLocaleString('vi-VN')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {totalAuditPages > 1 && (
              <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-600">
                <span>
                  Trang {auditPage} / {totalAuditPages}
                </span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={auditPage <= 1}
                    onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 font-bold disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" /> Trước
                  </button>
                  <button
                    type="button"
                    disabled={auditPage >= totalAuditPages}
                    onClick={() => setAuditPage((p) => Math.min(totalAuditPages, p + 1))}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 font-bold disabled:opacity-40"
                  >
                    Sau <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      )}
        </div>
      </div>

      {/* Adjust User Assets Modal */}
      {adjustUser && (
        <div className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-md">
          <form
            onSubmit={(e) => void handleSaveAdjustAssets(e)}
            className="animate-fade-in-up w-full max-w-lg space-y-4 rounded-3xl border border-white/70 bg-white/95 p-6 shadow-2xl backdrop-blur-xl"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  Điều chỉnh tài sản: {adjustUser.full_name}
                </h3>
                <p className="text-xs text-slate-500">{adjustUser.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setAdjustUser(null)}
                className="rounded-xl p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">Điểm XP</label>
                <input
                  type="number"
                  min={0}
                  value={adjXp}
                  onChange={(e) => setAdjXp(e.target.value)}
                  placeholder="Giữ nguyên"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">Streak (ngày)</label>
                <input
                  type="number"
                  min={0}
                  value={adjStreak}
                  onChange={(e) => setAdjStreak(e.target.value)}
                  placeholder="Giữ nguyên"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">Điểm Đấu trường</label>
                <input
                  type="number"
                  min={0}
                  value={adjArenaPoints}
                  onChange={(e) => setAdjArenaPoints(e.target.value)}
                  placeholder="Giữ nguyên"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">Cấp gói cước</label>
                <select
                  value={adjPlan}
                  onChange={(e) => setAdjPlan(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
                >
                  <option value="">-- Không đổi gói --</option>
                  <option value="FREE">FREE</option>
                  <option value="PLUS">PLUS</option>
                  <option value="PRO">PRO</option>
                  <option value="COMBO_PLUS_5">COMBO_PLUS_5 (Combo Plus 5 HS)</option>
                  <option value="COMBO_PRO_5">COMBO_PRO_5 (Combo Pro 5 HS)</option>
                  <option value="PARENT_REPORT_ADDON">PARENT_REPORT_ADDON</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">Thời hạn (ngày)</label>
                <input
                  type="number"
                  min={1}
                  max={3650}
                  value={adjPlanDays}
                  onChange={(e) => setAdjPlanDays(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
                />
              </div>
            </div>

            {adjustUser.role_code === 'MENTOR' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">Ví Cố vấn (VNĐ)</label>
                  <input
                    type="number"
                    min={0}
                    value={adjWallet}
                    onChange={(e) => setAdjWallet(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">Học phí/buổi (VNĐ)</label>
                  <input
                    type="number"
                    min={0}
                    value={adjRate}
                    onChange={(e) => setAdjRate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">
                Đặt lại mật khẩu mới (tùy chọn, ≥ 6 ký tự)
              </label>
              <input
                type="password"
                minLength={6}
                value={adjPassword}
                onChange={(e) => setAdjPassword(e.target.value)}
                placeholder="Bỏ trống nếu không đổi mật khẩu"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAdjustUser(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={savingAdj}
                className="rounded-xl bg-indigo-600 px-5 py-2 text-xs font-extrabold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {savingAdj ? 'Đang lưu...' : 'Áp dụng thay đổi'}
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
