'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Clock,
  KeyRound,
  PlusCircle,
  Search,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import { useToast } from '@/components/ui/ToastProvider';
import ConfirmModal from '@/components/ui/ConfirmModal';

interface ProvinceItem {
  id: number;
  name: string;
}

interface DistrictItem {
  id: number;
  province_id: number;
  name: string;
}

interface AdminSchoolRow {
  id: number;
  province_id: number;
  province_name: string;
  district_id: number | null;
  district_name: string | null;
  school_level: 'THCS' | 'THPT' | 'INTERLEVEL' | string;
  name: string;
  join_code: string;
  is_verified: boolean;
  proposed_by_name: string | null;
  verified_students_count: number;
  pending_students_count: number;
  school_admins_count: number;
}

interface SchoolAdminCandidate {
  id: number;
  full_name: string;
  email: string;
  role_code: string;
  school_id?: number | null;
  school_name: string | null;
}

export default function AdminSchoolsTab({
  users,
  onRefreshUsers,
}: {
  users: SchoolAdminCandidate[];
  onRefreshUsers: () => Promise<void>;
}) {
  const toast = useToast();

  const [provinces, setProvinces] = useState<ProvinceItem[]>([]);
  const [districts, setDistricts] = useState<DistrictItem[]>([]);
  const [schools, setSchools] = useState<AdminSchoolRow[]>([]);

  const [filterProvince, setFilterProvince] = useState<string>('');
  const [filterVerify, setFilterVerify] = useState<'ALL' | 'VERIFIED' | 'PENDING'>('ALL');
  const [searchQ, setSearchQ] = useState<string>('');

  // Form tạo trường mới
  const [newProvId, setNewProvId] = useState<string>('');
  const [newDistId, setNewDistId] = useState<string>('');
  const [newLevel, setNewLevel] = useState<'THCS' | 'THPT' | 'INTERLEVEL'>('THPT');
  const [newName, setNewName] = useState<string>('');
  const [newCode, setNewCode] = useState<string>('');
  const [creating, setCreating] = useState<boolean>(false);

  // Gán trường cho tài khoản SCHOOL_ADMIN
  const [selectedAdminUserId, setSelectedAdminUserId] = useState<string>('');
  const [assignSchoolId, setAssignSchoolId] = useState<string>('');
  const [assigning, setAssigning] = useState<boolean>(false);

  const [deleteTarget, setDeleteTarget] = useState<AdminSchoolRow | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);

  const schoolAdminUsers = users.filter((u) => u.role_code === 'SCHOOL_ADMIN');

  const loadSchools = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (filterProvince) qs.set('province_id', filterProvince);
      if (filterVerify !== 'ALL') qs.set('verified', filterVerify);
      if (searchQ.trim()) qs.set('q', searchQ.trim());

      const res = await apiFetch<{ schools: AdminSchoolRow[] }>(
        `/api/admin/schools?${qs.toString()}`
      );
      setSchools(res.schools || []);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải danh mục trường học.');
    }
  }, [filterProvince, filterVerify, searchQ, toast]);

  useEffect(() => {
    async function loadProvinces() {
      try {
        const res = await apiFetch<{ provinces: ProvinceItem[] }>('/api/locations/provinces', {
          skipAuth: true,
        });
        const list = res.provinces || [];
        setProvinces(list);
        if (list.length > 0 && !newProvId) {
          setNewProvId(String(list[0].id));
        }
      } catch {
        // ignore
      }
    }
    void loadProvinces();
  }, [newProvId]);

  useEffect(() => {
    if (!newProvId) return;
    async function loadDist() {
      try {
        const res = await apiFetch<{ districts: DistrictItem[] }>(
          `/api/locations/districts?province_id=${newProvId}`,
          { skipAuth: true }
        );
        setDistricts(res.districts || []);
      } catch {
        setDistricts([]);
      }
    }
    void loadDist();
  }, [newProvId]);

  useEffect(() => {
    void loadSchools();
  }, [loadSchools]);

  async function handleApproveSchool(sch: AdminSchoolRow, nextVerified: boolean) {
    try {
      const res = await apiFetch<{ message: string }>(`/api/admin/schools/${sch.id}`, {
        method: 'PUT',
        body: { is_verified: nextVerified },
      });
      toast.success(res.message);
      await loadSchools();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể cập nhật trường.');
    }
  }

  async function handleCreateSchool(e: React.FormEvent) {
    e.preventDefault();
    if (!newProvId || newName.trim().length < 3) return;
    setCreating(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/admin/schools', {
        method: 'POST',
        body: {
          province_id: Number(newProvId),
          district_id: newDistId ? Number(newDistId) : null,
          school_level: newLevel,
          name: newName.trim(),
          join_code: newCode.trim() ? newCode.trim().toUpperCase() : undefined,
          is_verified: true,
        },
      });
      toast.success(res.message);
      setNewName('');
      setNewCode('');
      await loadSchools();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể thêm trường học.');
    } finally {
      setCreating(false);
    }
  }

  async function handleAssignSchoolToAdmin(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedAdminUserId || !assignSchoolId) {
      toast.error('Vui lòng chọn tài khoản Nhà trường và Trường học cần gán.');
      return;
    }
    setAssigning(true);
    try {
      const res = await apiFetch<{ message: string }>(
        `/api/admin/users/${selectedAdminUserId}`,
        {
          method: 'PUT',
          body: { school_id: Number(assignSchoolId) },
        }
      );
      toast.success(res.message);
      await Promise.all([loadSchools(), onRefreshUsers()]);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể gán trường.');
    } finally {
      setAssigning(false);
    }
  }

  async function confirmDeleteSchool() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await apiFetch<{ message: string }>(`/api/admin/schools/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      toast.success(res.message);
      setDeleteTarget(null);
      await loadSchools();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể xóa trường.');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Khung Gán Trường cho tài khoản SCHOOL_ADMIN & Thêm Trường mới */}
      <div className="grid gap-5 lg:grid-cols-2">
        <form
          onSubmit={(e) => void handleCreateSchool(e)}
          className="kio-card space-y-3.5 p-6"
        >
          <h3 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
            <PlusCircle className="h-5 w-5 text-meadow-600" /> Thêm Trường học Chuẩn vào Danh mục
          </h3>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="kio-label">Tỉnh / Thành phố</label>
              <select
                value={newProvId}
                onChange={(e) => {
                  setNewProvId(e.target.value);
                  setNewDistId('');
                }}
                className="kio-input text-xs font-semibold"
              >
                {provinces.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="kio-label">Quận / Huyện</label>
              <select
                value={newDistId}
                onChange={(e) => setNewDistId(e.target.value)}
                className="kio-input text-xs font-semibold"
              >
                <option value="">-- Không chọn --</option>
                {districts.map((d) => (
                  <option key={d.id} value={String(d.id)}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="kio-label">Cấp học</label>
              <select
                value={newLevel}
                onChange={(e) => setNewLevel(e.target.value as 'THCS' | 'THPT' | 'INTERLEVEL')}
                className="kio-input text-xs font-semibold"
              >
                <option value="THCS">THCS</option>
                <option value="THPT">THPT</option>
                <option value="INTERLEVEL">Liên cấp</option>
              </select>
            </div>
            <div className="col-span-2">
              <label className="kio-label">Mã mời Trường (để trống sẽ tự sinh)</label>
              <input
                type="text"
                value={newCode}
                onChange={(e) => setNewCode(e.target.value.toUpperCase())}
                placeholder="VD: YH-CG-2026"
                className="kio-input font-mono text-xs font-bold uppercase"
              />
            </div>
          </div>

          <div>
            <label className="kio-label">Tên đầy đủ của trường *</label>
            <input
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="VD: THPT Yên Hòa"
              className="kio-input text-xs font-semibold"
            />
          </div>

          <button type="submit" disabled={creating} className="kio-btn-primary w-full py-2.5 text-xs">
            {creating ? 'Đang thêm...' : 'Thêm Trường vào Danh mục'}
          </button>
        </form>

        <form
          onSubmit={(e) => void handleAssignSchoolToAdmin(e)}
          className="kio-card flex flex-col justify-between space-y-3.5 p-6"
        >
          <div className="space-y-3.5">
            <h3 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
              <UserCheck className="h-5 w-5 text-indigo-600" /> Phân quyền Trường cho Tài khoản Nhà trường
            </h3>
            <p className="text-xs leading-relaxed text-slate-600">
              Mỗi tài khoản vai trò <code>SCHOOL_ADMIN</code> sẽ chỉ quản lý được danh sách học sinh
              đúng thuộc trường được gán tại đây.
            </p>

            <div>
              <label className="kio-label">Chọn tài khoản Ban chuyên môn Trường</label>
              <select
                value={selectedAdminUserId}
                onChange={(e) => setSelectedAdminUserId(e.target.value)}
                className="kio-input text-xs font-semibold"
              >
                <option value="">-- Chọn tài khoản SCHOOL_ADMIN --</option>
                {schoolAdminUsers.map((u) => (
                  <option key={u.id} value={String(u.id)}>
                    {u.full_name} ({u.email}) — Hiện tại: {u.school_name || 'Chưa gán trường'}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="kio-label">Gán vào Đơn vị Trường học</label>
              <select
                value={assignSchoolId}
                onChange={(e) => setAssignSchoolId(e.target.value)}
                className="kio-input text-xs font-semibold"
              >
                <option value="">-- Chọn trường học --</option>
                {schools
                  .filter((s) => s.is_verified)
                  .map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.name} ({s.province_name})
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <button type="submit" disabled={assigning} className="kio-btn-navy w-full py-2.5 text-xs">
            {assigning ? 'Đang lưu phân quyền...' : 'Cập nhật Phân quyền Trường học'}
          </button>
        </form>
      </div>

      {/* Bảng Danh mục Trường học & Duyệt đề xuất */}
      <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
            <Building2 className="h-5 w-5 text-meadow-700" /> Danh mục Trường học Toàn quốc ({schools.length})
          </h3>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="Tìm tên trường, mã mời..."
                className="kio-input w-48 py-1.5 pl-8 text-xs"
              />
            </div>

            <select
              value={filterProvince}
              onChange={(e) => setFilterProvince(e.target.value)}
              className="kio-input w-44 py-1.5 text-xs font-semibold"
            >
              <option value="">Tất cả Tỉnh/Thành</option>
              {provinces.map((p) => (
                <option key={p.id} value={String(p.id)}>
                  {p.name}
                </option>
              ))}
            </select>

            <select
              value={filterVerify}
              onChange={(e) => setFilterVerify(e.target.value as 'ALL' | 'VERIFIED' | 'PENDING')}
              className="kio-input w-40 py-1.5 text-xs font-semibold"
            >
              <option value="ALL">Mọi trạng thái</option>
              <option value="PENDING">Đề xuất chờ duyệt</option>
              <option value="VERIFIED">Đã xác thực</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-3 py-3">Trường học</th>
                <th className="px-3 py-3">Khu vực</th>
                <th className="px-3 py-3">Mã mời Trường</th>
                <th className="px-3 py-3 text-right">Học sinh</th>
                <th className="px-3 py-3">Trạng thái</th>
                <th className="px-3 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {schools.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50/70">
                  <td className="px-3 py-3">
                    <div className="font-extrabold text-slate-900">{s.name}</div>
                    <div className="text-[11px] text-slate-500">
                      Cấp {s.school_level}
                      {s.proposed_by_name ? ` · Đề xuất bởi ${s.proposed_by_name}` : ''}
                    </div>
                  </td>
                  <td className="px-3 py-3 text-slate-600">
                    {s.district_name ? `${s.district_name}, ` : ''}
                    {s.province_name}
                  </td>
                  <td className="px-3 py-3">
                    <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 font-mono text-[11px] font-extrabold text-slate-800">
                      <KeyRound className="h-3 w-3 text-emerald-600" />
                      {s.join_code}
                    </span>
                  </td>
                  <td className="kio-num px-3 py-3 text-right">
                    <div className="font-bold text-emerald-700">
                      {s.verified_students_count} xác thực
                    </div>
                    {s.pending_students_count > 0 && (
                      <div className="text-[11px] text-amber-600">
                        +{s.pending_students_count} chờ duyệt
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    {s.is_verified ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-800">
                        <CheckCircle2 className="h-3 w-3" /> Chính thức
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-800">
                        <Clock className="h-3 w-3" /> Chờ duyệt đề xuất
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleApproveSchool(s, !s.is_verified)}
                        className={`rounded-xl px-2.5 py-1 text-[11px] font-extrabold ${
                          s.is_verified
                            ? 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                            : 'bg-emerald-600 text-white hover:bg-emerald-700'
                        }`}
                      >
                        {s.is_verified ? 'Tạm ẩn' : 'Duyệt chính thức'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(s)}
                        className="rounded-xl border border-rose-200 bg-rose-50 px-2 py-1 text-rose-700 hover:bg-rose-100"
                        title="Xóa trường"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {deleteTarget && (
        <ConfirmModal
          open
          title={`Xóa trường "${deleteTarget.name}"?`}
          description="Các học sinh đang gắn với trường này sẽ tự động chuyển về chế độ Học sinh tự do theo Thành phố (không mất tài khoản hay lịch sử học tập)."
          confirmText="Xác nhận xóa trường"
          variant="danger"
          loading={deleting}
          onConfirm={() => void confirmDeleteSchool()}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
}
