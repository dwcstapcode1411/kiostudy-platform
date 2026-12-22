'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BrainCircuit,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Database,
  Download,
  Lock,
  PlusCircle,
  Search,
  Shield,
  Sliders,
  Sparkles,
  Unlock,
  Users,
  Wallet,
} from 'lucide-react';
import { apiFetch, ApiError, formatVnd } from '@/lib/api';
import { useAuth, type RoleCode } from '@/contexts/AuthContext';
import RoleGuard from '@/components/RoleGuard';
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

const ROLE_LABELS: Record<RoleCode, string> = {
  STUDENT: 'Học sinh',
  PARENT: 'Phụ huynh',
  MENTOR: 'Cố vấn',
  SCHOOL_ADMIN: 'Nhà trường',
  SUPER_ADMIN: 'Quản trị hệ thống',
};

const FLAG_META: Record<string, { title: string; impact: string }> = {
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

const FUTURE_FLAGS = [
  { key: 'enable_b2b_class_plan', desc: 'Mở rộng gói lớp học / trường học B2B trả phí' },
  { key: 'enable_micro_session_30m', desc: 'Cho phép đặt buổi học ngắn 30 phút gỡ 1 chuyên đề' },
  { key: 'enable_public_quiz', desc: 'Mở Đấu trường Public Quiz liên trường toàn quốc' },
];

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
  const [activeTab, setActiveTab] = useState<'users' | 'flags' | 'audit'>('users');
  const [loading, setLoading] = useState(true);

  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState<'ALL' | RoleCode>('ALL');
  const [userPage, setUserPage] = useState(1);

  const [flags, setFlags] = useState<FeatureFlagRow[]>([]);

  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditTableFilter, setAuditTableFilter] = useState('ALL');
  const [auditPage, setAuditPage] = useState(1);

  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<RoleCode>('STUDENT');
  const [exporting, setExporting] = useState(false);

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
      const [ov, us, fl, al] = await Promise.all([
        apiFetch<AdminOverview>('/api/admin/overview'),
        apiFetch<{ users: AdminUserRow[] }>('/api/admin/users'),
        apiFetch<{ feature_flags: FeatureFlagRow[] }>('/api/admin/feature-flags'),
        apiFetch<{ audit_logs: AuditLogRow[] }>('/api/admin/audit-logs?limit=150'),
      ]);
      setOverview(ov);
      setUsers(us.users || []);
      setFlags(fl.feature_flags || []);
      setAuditLogs(al.audit_logs || []);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải bảng quản trị hệ thống.');
    } finally {
      setLoading(false);
    }
  }, [user, toast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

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
      description: `Chuyển quyền của ${target.email} từ "${ROLE_LABELS[target.role_code]}" sang "${ROLE_LABELS[nextRole]}"? Thay đổi này được ghi vào nhật ký kiểm toán.`,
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
        : `Khôi phục quyền đăng nhập và hoạt động bình thường cho tài khoản ${target.email}.`,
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
    const displayName = meta?.title || flagKey;
    setConfirmModal({
      open: true,
      title: `${nextVal ? 'Bật' : 'Tắt'} tính năng: ${displayName}`,
      description: `${meta?.impact || description || 'Thay đổi cấu hình vận hành hệ thống.'} Thao tác này có hiệu lực tức thì và được lưu nhật ký kiểm toán.`,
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

  // Users filter & pagination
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

  // Audit filter & pagination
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

  return (
    <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
      {/* Header */}
      <section className="rounded-3xl bg-gradient-to-r from-slate-900 via-indigo-900 to-indigo-700 p-6 text-white shadow-lg sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-extrabold text-amber-300">
              <Shield className="h-3.5 w-3.5" /> QUẢN TRỊ TOÀN HỆ THỐNG
            </span>
            <h1 className="mt-2 text-2xl font-extrabold sm:text-3xl">
              Trung tâm Điều hành KIOSTUDY
            </h1>
          </div>

          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExportBackup()}
            className="inline-flex items-center gap-2 rounded-2xl bg-amber-400 px-5 py-3 text-xs font-extrabold text-slate-950 shadow-sm hover:bg-amber-300 disabled:opacity-60"
          >
            <Download className="h-4 w-4" />
            <span>{exporting ? 'Đang tạo bản sao lưu...' : 'Sao lưu Dữ liệu Hệ thống (JSON)'}</span>
          </button>
        </div>

        {/* 6 KPI Cards */}
        {m && (
          <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <div className="rounded-2xl bg-white/10 p-3.5 backdrop-blur-sm">
              <div className="flex items-center gap-1 text-[11px] font-bold text-indigo-200">
                <Users className="h-3.5 w-3.5" /> Tổng người dùng
              </div>
              <div className="mt-1 text-2xl font-extrabold">{m.total_users}</div>
            </div>
            <div className="rounded-2xl bg-white/10 p-3.5 backdrop-blur-sm">
              <div className="flex items-center gap-1 text-[11px] font-bold text-sky-200">
                <CreditCard className="h-3.5 w-3.5" /> Doanh thu Gói
              </div>
              <div className="mt-1 text-xl font-extrabold">
                {formatVnd(m.total_subscription_revenue)}
              </div>
            </div>
            <div className="rounded-2xl bg-white/10 p-3.5 backdrop-blur-sm">
              <div className="flex items-center gap-1 text-[11px] font-bold text-emerald-200">
                <Wallet className="h-3.5 w-3.5" /> Tổng quỹ Escrow
              </div>
              <div className="mt-1 text-xl font-extrabold">
                {formatVnd(m.total_escrow_balance)}
              </div>
            </div>
            <div className="rounded-2xl bg-white/10 p-3.5 backdrop-blur-sm">
              <div className="flex items-center gap-1 text-[11px] font-bold text-amber-200">
                <Activity className="h-3.5 w-3.5" /> Phí dịch vụ 12%
              </div>
              <div className="mt-1 text-xl font-extrabold">
                {formatVnd(m.total_platform_fee_revenue)}
              </div>
            </div>
            <div className="rounded-2xl bg-white/10 p-3.5 backdrop-blur-sm">
              <div className="flex items-center gap-1 text-[11px] font-bold text-amber-300">
                <Sparkles className="h-3.5 w-3.5" /> Quỹ thưởng Cố vấn
              </div>
              <div className="mt-1 text-2xl font-extrabold">
                {Number(m.total_mentor_bonus_points || 0)} điểm
              </div>
            </div>
            <div className="rounded-2xl bg-white/10 p-3.5 backdrop-blur-sm">
              <div className="flex items-center gap-1 text-[11px] font-bold text-sky-300">
                <BrainCircuit className="h-3.5 w-3.5" /> Lượt AI Chẩn đoán
              </div>
              <div className="mt-1 text-2xl font-extrabold">{m.total_ai_diagnoses}</div>
            </div>
          </div>
        )}

        {overview?.users_by_role && (
          <div className="mt-4 flex flex-wrap gap-2 text-[11px] font-bold">
            {overview.users_by_role.map((r) => (
              <span key={r.role_code} className="rounded-full bg-white/15 px-3 py-1">
                {r.role_name}: {r.total}
              </span>
            ))}
          </div>
        )}
      </section>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { key: 'users' as const, label: '1. Người dùng & Phân quyền', icon: Users },
          { key: 'flags' as const, label: '2. Cấu hình Tính năng Hệ thống', icon: Sliders },
          { key: 'audit' as const, label: '3. Nhật ký Kiểm toán & Sao lưu', icon: Database },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setActiveTab(t.key)}
              className={`inline-flex items-center gap-1.5 rounded-2xl px-4 py-2.5 text-xs font-extrabold transition ${
                activeTab === t.key
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: USERS */}
      {activeTab === 'users' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-8">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-extrabold text-slate-900">
                Danh sách Tài khoản ({filteredUsers.length})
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
                    className="rounded-xl border border-slate-200 py-1.5 pl-8 pr-3 text-xs focus:border-indigo-500 focus:outline-none"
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
                  <option value="SUPER_ADMIN">Quản trị hệ thống</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3">Họ tên / Email</th>
                    <th className="py-2 pr-3">Vai trò</th>
                    <th className="py-2 text-right">Trạng thái</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedUsers.map((u) => (
                    <tr key={u.id}>
                      <td className="py-3 pr-3">
                        <div className="font-extrabold text-slate-900">{u.full_name}</div>
                        <div className="text-[11px] text-slate-500">{u.email}</div>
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
                          <option value="SUPER_ADMIN">Quản trị hệ thống</option>
                        </select>
                      </td>
                      <td className="py-3 text-right">
                        <button
                          type="button"
                          onClick={() => requestToggleActive(u)}
                          className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-extrabold ${
                            u.is_active
                              ? 'bg-emerald-100 text-emerald-800 hover:bg-rose-100 hover:text-rose-700'
                              : 'bg-rose-100 text-rose-700 hover:bg-emerald-100 hover:text-emerald-800'
                          }`}
                        >
                          {u.is_active ? <Unlock className="h-3 w-3" /> : <Lock className="h-3 w-3" />}
                          <span>{u.is_active ? 'Đang hoạt động' : 'Đã khóa'}</span>
                        </button>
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
            className="h-fit space-y-3 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-4"
          >
            <h2 className="flex items-center gap-1.5 text-base font-extrabold text-slate-900">
              <PlusCircle className="h-4 w-4 text-indigo-600" /> Tạo tài khoản mới
            </h2>
            <input
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Họ và tên..."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              type="email"
              required
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="Email..."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              type="password"
              required
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Mật khẩu (tối thiểu 6 ký tự)"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as RoleCode)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold"
            >
              <option value="STUDENT">Học sinh</option>
              <option value="PARENT">Phụ huynh</option>
              <option value="MENTOR">Cố vấn</option>
              <option value="SCHOOL_ADMIN">Nhà trường</option>
              <option value="SUPER_ADMIN">Quản trị hệ thống</option>
            </select>
            <button
              type="submit"
              className="w-full rounded-2xl bg-indigo-600 py-2.5 text-xs font-extrabold text-white hover:bg-indigo-700"
            >
              Tạo tài khoản ngay
            </button>
          </form>
        </div>
      )}

      {/* TAB 2: FEATURE FLAGS */}
      {activeTab === 'flags' && (
        <section className="space-y-6 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">
              Cấu hình Tính năng Vận hành Hệ thống
            </h2>
            <p className="text-xs text-slate-500">
              Điều khiển bật/tắt tức thì từng phân hệ dịch vụ. Mọi thay đổi đều yêu cầu xác nhận và
              lưu lại trong Nhật ký Kiểm toán.
            </p>
          </div>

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
                    <div className="font-mono text-[10px] text-slate-400">Mã cấu hình: {f.flag_key}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => requestToggleFlag(f.flag_key, !f.is_enabled, f.description || undefined)}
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

          <div className="border-t border-slate-100 pt-4">
            <h3 className="mb-3 text-xs font-extrabold uppercase tracking-wider text-indigo-700">
              Nhóm tính năng mở rộng theo lộ trình
            </h3>
            <div className="flex flex-wrap gap-2">
              {FUTURE_FLAGS.map((ff) => {
                const existing = flags.find((x) => x.flag_key === ff.key);
                const enabled = existing?.is_enabled ?? false;
                const meta = FLAG_META[ff.key];
                return (
                  <button
                    key={ff.key}
                    type="button"
                    onClick={() => requestToggleFlag(ff.key, !enabled, ff.desc)}
                    className={`rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
                      enabled
                        ? 'border-emerald-400 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300'
                    }`}
                  >
                    {meta?.title || ff.key}: {enabled ? 'ĐANG BẬT' : 'ĐANG TẮT'}
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* TAB 3: AUDIT LOGS */}
      {activeTab === 'audit' && (
        <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-extrabold text-slate-900">
              Nhật ký Kiểm toán Hệ thống ({filteredAudits.length})
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={auditSearch}
                  onChange={(e) => {
                    setAuditSearch(e.target.value);
                    setAuditPage(1);
                  }}
                  placeholder="Tìm hành động, người thao tác, mã..."
                  className="rounded-xl border border-slate-200 py-1.5 pl-8 pr-3 text-xs font-semibold focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <select
                value={auditTableFilter}
                onChange={(e) => {
                  setAuditTableFilter(e.target.value);
                  setAuditPage(1);
                }}
                className="rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-bold text-slate-700"
              >
                <option value="ALL">Tất cả phân hệ</option>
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
                  <th className="py-2 pr-3">Phân hệ / Mã bản ghi</th>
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
