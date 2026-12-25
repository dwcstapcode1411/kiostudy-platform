'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Building2,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Eye,
  Flame,
  KeyRound,
  RefreshCw,
  Search,
  ShieldCheck,
  Trophy,
  UserMinus,
  Users,
} from 'lucide-react';
import { API_BASE, apiFetch, ApiError, getToken } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/ToastProvider';
import ConfirmModal from '@/components/ui/ConfirmModal';
import StudentProfileModal from '@/components/community/StudentProfileModal';
import EmptyState from '@/components/ui/EmptyState';

interface ManagedSchoolInfo {
  id: number;
  name: string;
  school_level: string;
  join_code: string;
  is_verified: boolean;
  province_name: string;
  district_name: string | null;
}

interface SchoolSummaryKpi {
  total_students: number;
  verified_students: number;
  pending_students: number;
  total_pomodoro_minutes: number;
  avg_exam_score: number;
}

interface SchoolStudentRow {
  id: number;
  full_name: string;
  school_verify_status: 'VERIFIED' | 'PENDING' | 'UNVERIFIED' | string;
  grade_level: number;
  class_name: string | null;
  xp_points: number;
  streak_days: number;
  arena_points: number;
  exams_count: number;
  avg_exam_score: number;
  focused_minutes: number;
  academic_rank_label: string | null;
  academic_rank_verified: boolean;
}

interface SchoolAnalyticsData {
  students_by_grade: Array<{
    grade_level: number;
    student_count: number;
    avg_xp: number;
    avg_streak: number;
  }>;
  scores_by_subject: Array<{
    subject_code: string;
    subject_name: string;
    total_submissions: number;
    avg_score: number;
  }>;
  anonymous_gap_averages: {
    total_diagnoses: number;
    avg_concept_gap: number;
    avg_operation_gap: number;
    avg_comprehension_gap: number;
  };
  weak_topics: Array<{ topic: string; occurrences: number }>;
}

export function SchoolStudentsManager() {
  const { user } = useAuth();
  const toast = useToast();

  const [selectedSchoolId, setSelectedSchoolId] = useState<string>('');
  const [availableSchools, setAvailableSchools] = useState<
    Array<{ id: number; name: string; province_name: string }>
  >([]);
  const [school, setSchool] = useState<ManagedSchoolInfo | null>(null);
  const [summary, setSummary] = useState<SchoolSummaryKpi | null>(null);

  const [students, setStudents] = useState<SchoolStudentRow[]>([]);
  const [classes, setClasses] = useState<string[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [page, setPage] = useState<number>(1);
  const [totalPages, setTotalPages] = useState<number>(1);

  const [gradeFilter, setGradeFilter] = useState<string>('ALL');
  const [classFilter, setClassFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchQ, setSearchQ] = useState<string>('');

  const [copiedCode, setCopiedCode] = useState<boolean>(false);
  const [exportingCsv, setExportingCsv] = useState<boolean>(false);
  const [profileStudentId, setProfileStudentId] = useState<number | null>(null);

  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    confirmText: string;
    variant: 'primary' | 'danger';
    reasonLabel?: string;
    onConfirm: (reason?: string) => Promise<void>;
  } | null>(null);
  const [confirmLoading, setConfirmLoading] = useState<boolean>(false);

  const buildSchoolQuery = useCallback(
    (extra?: Record<string, string>) => {
      const qs = new URLSearchParams(extra || {});
      if (user?.role === 'SUPER_ADMIN' && selectedSchoolId) {
        qs.set('school_id', selectedSchoolId);
      }
      return qs.toString();
    },
    [user?.role, selectedSchoolId]
  );

  const loadSchoolHeader = useCallback(async () => {
    try {
      const qs = buildSchoolQuery();
      const res = await apiFetch<{
        school: ManagedSchoolInfo;
        summary: SchoolSummaryKpi;
        available_schools?: Array<{ id: number; name: string; province_name: string }>;
      }>(`/api/school/my-school${qs ? `?${qs}` : ''}`);
      setSchool(res.school);
      setSummary(res.summary);
      if (Array.isArray(res.available_schools) && res.available_schools.length > 0) {
        setAvailableSchools(res.available_schools);
        if (!selectedSchoolId) {
          setSelectedSchoolId(String(res.school.id));
        }
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải thông tin trường học.');
    }
  }, [buildSchoolQuery, selectedSchoolId, toast]);

  const loadStudents = useCallback(async () => {
    try {
      const params: Record<string, string> = {
        page: String(page),
        limit: '12',
      };
      if (gradeFilter !== 'ALL') params.grade_level = gradeFilter;
      if (classFilter !== 'ALL') params.class_name = classFilter;
      if (statusFilter !== 'ALL') params.verify_status = statusFilter;
      if (searchQ.trim()) params.q = searchQ.trim();

      const qs = buildSchoolQuery(params);
      const res = await apiFetch<{
        total: number;
        total_pages: number;
        available_classes: string[];
        students: SchoolStudentRow[];
      }>(`/api/school/students?${qs}`);

      setStudents(res.students || []);
      setClasses(res.available_classes || []);
      setTotal(res.total || 0);
      setTotalPages(res.total_pages || 1);
    } catch {
      setStudents([]);
    }
  }, [page, gradeFilter, classFilter, statusFilter, searchQ, buildSchoolQuery]);

  useEffect(() => {
    void loadSchoolHeader();
  }, [loadSchoolHeader]);

  useEffect(() => {
    void loadStudents();
  }, [loadStudents]);

  async function handleCopyJoinCode() {
    if (!school?.join_code) return;
    try {
      await navigator.clipboard.writeText(school.join_code);
      setCopiedCode(true);
      toast.success(`Đã sao chép Mã mời Trường: ${school.join_code}`);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // ignore
    }
  }

  function requestRegenerateCode() {
    if (!school) return;
    setConfirmState({
      title: 'Tạo Mã mời Trường mới?',
      description: `Mã mời hiện tại (${school.join_code}) sẽ ngừng hiệu lực cho các lượt đăng ký mới. Các học sinh đã xác thực trước đó vẫn giữ nguyên trạng thái.`,
      confirmText: 'Đổi mã mới',
      variant: 'primary',
      onConfirm: async () => {
        const qs = buildSchoolQuery();
        const res = await apiFetch<{ message: string; join_code: string }>(
          `/api/school/join-code/regenerate${qs ? `?${qs}` : ''}`,
          { method: 'POST' }
        );
        toast.success(res.message);
        await loadSchoolHeader();
      },
    });
  }

  async function handleApproveOneTap(st: SchoolStudentRow) {
    try {
      const qs = buildSchoolQuery();
      const res = await apiFetch<{ message: string }>(
        `/api/school/students/${st.id}/verify${qs ? `?${qs}` : ''}`,
        {
          method: 'PATCH',
          body: { action: 'APPROVE' },
        }
      );
      toast.success(res.message);
      await Promise.all([loadSchoolHeader(), loadStudents()]);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể duyệt học sinh.');
    }
  }

  async function handleToggleVerifyRank(st: SchoolStudentRow) {
    try {
      const qs = buildSchoolQuery();
      const nextAction = st.academic_rank_verified ? 'UNVERIFY_RANK' : 'VERIFY_RANK';
      const res = await apiFetch<{ message: string }>(
        `/api/school/students/${st.id}/verify${qs ? `?${qs}` : ''}`,
        {
          method: 'PATCH',
          body: {
            action: nextAction,
            academic_rank_label: st.academic_rank_label || 'Giỏi',
          },
        }
      );
      toast.success(res.message);
      await loadStudents();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể cập nhật học lực.');
    }
  }

  function requestRemoveStudent(st: SchoolStudentRow) {
    setConfirmState({
      title: `Gỡ ${st.full_name} khỏi danh sách trường?`,
      description:
        'Tài khoản này sẽ chuyển sang chế độ Học sinh tự do theo Thành phố (không mất điểm XP, Streak hay lịch sử luyện đề) và không còn gắn huy hiệu của trường.',
      confirmText: 'Xác nhận gỡ khỏi trường',
      variant: 'danger',
      reasonLabel: 'Lý do gỡ (tùy chọn, gửi thông báo tới học sinh)',
      onConfirm: async (reason) => {
        const qs = buildSchoolQuery();
        const res = await apiFetch<{ message: string }>(
          `/api/school/students/${st.id}/verify${qs ? `?${qs}` : ''}`,
          {
            method: 'PATCH',
            body: { action: 'REMOVE_FROM_SCHOOL', reason },
          }
        );
        toast.success(res.message);
        await Promise.all([loadSchoolHeader(), loadStudents()]);
      },
    });
  }

  async function handleExportCsv() {
    setExportingCsv(true);
    try {
      const qs = buildSchoolQuery();
      const token = getToken();
      const resp = await fetch(
        `${API_BASE}/api/school/students/export-csv${qs ? `?${qs}` : ''}`,
        {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        }
      );
      if (!resp.ok) {
        throw new Error('Không thể xuất file CSV.');
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `danh-sach-hoc-sinh-${school?.join_code || 'truong'}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('Đã xuất file Excel (CSV chuẩn UTF-8) danh sách học sinh!');
    } catch {
      toast.error('Không thể tải xuống file CSV lúc này.');
    } finally {
      setExportingCsv(false);
    }
  }

  async function executeConfirm(reason?: string) {
    if (!confirmState) return;
    setConfirmLoading(true);
    try {
      await confirmState.onConfirm(reason);
      setConfirmState(null);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Thao tác không thành công.');
    } finally {
      setConfirmLoading(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Thẻ Thông tin Trường + Mã mời Trường (Join Code) */}
      <section className="rounded-3xl border-2 border-[#EFC68E] bg-gradient-to-r from-[#FDF6EC] via-white to-[#F2FAEA] p-6 shadow-kio-savanna">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-0.5 text-xs font-extrabold text-emerald-800">
                <Building2 className="h-3.5 w-3.5 text-emerald-600" />
                {school?.school_level || 'THPT'} · {school?.district_name ? `${school.district_name}, ` : ''}
                {school?.province_name || 'Việt Nam'}
              </span>
              {user?.role === 'SUPER_ADMIN' && availableSchools.length > 0 && (
                <select
                  value={selectedSchoolId}
                  onChange={(e) => {
                    setSelectedSchoolId(e.target.value);
                    setPage(1);
                  }}
                  className="rounded-xl border border-amber-300 bg-white px-3 py-1 text-xs font-extrabold text-slate-800"
                >
                  {availableSchools.map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      Chuyển trường: {s.name} ({s.province_name})
                    </option>
                  ))}
                </select>
              )}
            </div>
            <h2 className="text-xl font-extrabold text-[#522F1C] sm:text-2xl">
              {school?.name || 'Đang tải thông tin trường...'}
            </h2>
            <p className="text-xs text-slate-600">
              Chỉ hiển thị học sinh đăng ký gắn với trường của bạn — tách biệt hoàn toàn với trường
              khác và học sinh tự do.
            </p>
          </div>

          {/* Khung Mã mời Trường */}
          <div className="flex flex-wrap items-center gap-2.5 rounded-2xl border-2 border-emerald-200 bg-white px-4 py-3 shadow-sm">
            <div>
              <div className="flex items-center gap-1 text-[11px] font-bold text-slate-500">
                <KeyRound className="h-3 w-3 text-emerald-600" /> Mã mời Trường cho Học sinh
              </div>
              <div className="font-mono text-lg font-extrabold tracking-widest text-emerald-800">
                {school?.join_code || '---'}
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleCopyJoinCode()}
              className="kio-btn-primary px-3.5 py-2 text-xs"
            >
              {copiedCode ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedCode ? 'Đã chép' : 'Sao chép'}</span>
            </button>

            <button
              type="button"
              onClick={requestRegenerateCode}
              className="kio-btn-secondary px-3 py-2 text-xs"
              title="Đổi mã mời mới"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Đổi mã mới</span>
            </button>
          </div>
        </div>

        {summary && (
          <div className="kio-num mt-5 grid grid-cols-2 gap-3 sm:grid-cols-5">
            <div className="rounded-2xl border border-slate-200/80 bg-white p-3">
              <div className="text-[11px] font-bold text-slate-500">Tổng HS đăng ký</div>
              <div className="mt-0.5 text-xl font-extrabold text-slate-900">
                {summary.total_students}
              </div>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3">
              <div className="text-[11px] font-bold text-emerald-700">Đã xác thực</div>
              <div className="mt-0.5 text-xl font-extrabold text-emerald-900">
                {summary.verified_students}
              </div>
            </div>
            <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-3">
              <div className="text-[11px] font-bold text-amber-700">Chờ duyệt</div>
              <div className="mt-0.5 text-xl font-extrabold text-amber-900">
                {summary.pending_students}
              </div>
            </div>
            <div className="rounded-2xl border border-sky-200 bg-sky-50/60 p-3">
              <div className="text-[11px] font-bold text-sky-700">Tổng phút Pomodoro</div>
              <div className="mt-0.5 text-xl font-extrabold text-sky-900">
                {summary.total_pomodoro_minutes.toLocaleString('vi-VN')}p
              </div>
            </div>
            <div className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-3">
              <div className="text-[11px] font-bold text-indigo-700">Điểm luyện đề TB</div>
              <div className="mt-0.5 text-xl font-extrabold text-indigo-900">
                {summary.avg_exam_score.toFixed(2)}/10
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Bộ lọc & Nút Xuất Excel (CSV) */}
      <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-extrabold text-slate-900">
            Danh sách Học sinh Trường ({total})
          </h3>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQ}
                onChange={(e) => {
                  setSearchQ(e.target.value);
                  setPage(1);
                }}
                placeholder="Tìm tên học sinh, lớp..."
                className="kio-input w-48 py-1.5 pl-8 text-xs"
              />
            </div>

            <select
              value={gradeFilter}
              onChange={(e) => {
                setGradeFilter(e.target.value);
                setPage(1);
              }}
              className="kio-input w-28 py-1.5 text-xs font-semibold"
            >
              <option value="ALL">Mọi khối</option>
              {[6, 7, 8, 9, 10, 11, 12].map((g) => (
                <option key={g} value={String(g)}>
                  Khối {g}
                </option>
              ))}
            </select>

            <select
              value={classFilter}
              onChange={(e) => {
                setClassFilter(e.target.value);
                setPage(1);
              }}
              className="kio-input w-28 py-1.5 text-xs font-semibold"
            >
              <option value="ALL">Mọi lớp</option>
              {classes.map((c) => (
                <option key={c} value={c}>
                  Lớp {c}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="kio-input w-36 py-1.5 text-xs font-semibold"
            >
              <option value="ALL">Mọi trạng thái</option>
              <option value="PENDING">Chờ duyệt</option>
              <option value="VERIFIED">Đã xác thực</option>
            </select>

            <button
              type="button"
              disabled={exportingCsv}
              onClick={() => void handleExportCsv()}
              className="kio-btn-wood px-3.5 py-1.5 text-xs"
            >
              <Download className="h-3.5 w-3.5 text-meadow-700" />
              <span>{exportingCsv ? 'Đang xuất...' : 'Xuất Excel (CSV)'}</span>
            </button>
          </div>
        </div>

        {students.length === 0 ? (
          <EmptyState
            icon={Users}
            title="Chưa có học sinh nào khớp bộ lọc"
            description="Chia sẻ Mã mời Trường phía trên cho học sinh hoặc giáo viên chủ nhiệm để học sinh tham gia."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-3 py-3">Học sinh</th>
                  <th className="px-3 py-3">Khối / Lớp</th>
                  <th className="px-3 py-3">Xác thực</th>
                  <th className="px-3 py-3 text-right">XP &amp; Streak</th>
                  <th className="px-3 py-3 text-right">Điểm Đề TB</th>
                  <th className="px-3 py-3">Học lực</th>
                  <th className="px-3 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {students.map((st) => (
                  <tr key={st.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-3 font-extrabold text-slate-900">{st.full_name}</td>
                    <td className="px-3 py-3 font-semibold text-slate-700">
                      Khối {st.grade_level}
                      {st.class_name ? ` • Lớp ${st.class_name}` : ''}
                    </td>
                    <td className="px-3 py-3">
                      {st.school_verify_status === 'VERIFIED' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-800">
                          <CheckCircle2 className="h-3 w-3" /> Đã xác thực
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-800">
                          <Clock className="h-3 w-3" /> Chờ duyệt
                        </span>
                      )}
                    </td>
                    <td className="kio-num px-3 py-3 text-right">
                      <div className="font-extrabold text-meadow-700">
                        {st.xp_points.toLocaleString('vi-VN')} XP
                      </div>
                      <div className="inline-flex items-center gap-0.5 text-[11px] text-amber-600">
                        <Flame className="h-3 w-3" /> {st.streak_days} ngày
                      </div>
                    </td>
                    <td className="kio-num px-3 py-3 text-right">
                      <div className="font-extrabold text-indigo-700">
                        {st.avg_exam_score.toFixed(2)}/10
                      </div>
                      <div className="text-[11px] text-slate-500">{st.exams_count} đề</div>
                    </td>
                    <td className="px-3 py-3">
                      {st.academic_rank_label ? (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                            st.academic_rank_verified
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {st.academic_rank_verified && <ShieldCheck className="h-3 w-3" />}
                          {st.academic_rank_label} (
                          {st.academic_rank_verified ? 'Trường xác nhận' : 'Tự khai'})
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-400">Chưa khai</span>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        {st.school_verify_status !== 'VERIFIED' && (
                          <button
                            type="button"
                            onClick={() => void handleApproveOneTap(st)}
                            className="rounded-xl bg-emerald-600 px-2.5 py-1 text-[11px] font-extrabold text-white hover:bg-emerald-700"
                          >
                            Duyệt 1 chạm
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => void handleToggleVerifyRank(st)}
                          className="rounded-xl border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-bold text-indigo-800 hover:bg-indigo-100"
                        >
                          {st.academic_rank_verified ? 'Gỡ XN học lực' : 'Xác nhận học lực'}
                        </button>

                        <button
                          type="button"
                          onClick={() => setProfileStudentId(st.id)}
                          className="rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                          title="Xem hồ sơ học sinh"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => requestRemoveStudent(st)}
                          className="rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-100"
                          title="Gỡ khỏi trường"
                        >
                          <UserMinus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-600">
            <span>
              Trang {page} / {totalPages}
            </span>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 font-bold disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Trước
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 font-bold disabled:opacity-40"
              >
                Sau <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </section>

      <StudentProfileModal
        studentId={profileStudentId}
        mode="modal"
        onClose={() => setProfileStudentId(null)}
      />

      {confirmState && (
        <ConfirmModal
          open
          title={confirmState.title}
          description={confirmState.description}
          confirmText={confirmState.confirmText}
          variant={confirmState.variant}
          reasonLabel={confirmState.reasonLabel}
          loading={confirmLoading}
          onConfirm={(r) => void executeConfirm(r)}
          onCancel={() => setConfirmState(null)}
        />
      )}
    </div>
  );
}

export function SchoolAnalyticsView() {
  const [data, setData] = useState<SchoolAnalyticsData | null>(null);

  useEffect(() => {
    async function load() {
      try {
        const res = await apiFetch<SchoolAnalyticsData>('/api/school/analytics');
        setData(res);
      } catch {
        setData(null);
      }
    }
    void load();
  }, []);

  if (!data) {
    return (
      <div className="rounded-3xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
        Đang tổng hợp dữ liệu thống kê học thuật trường...
      </div>
    );
  }

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      {/* Phân bố học sinh theo Khối */}
      <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-5">
        <h3 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
          <Trophy className="h-5 w-5 text-meadow-600" /> Phân bố Học sinh theo Khối lớp
        </h3>
        {data.students_by_grade.length === 0 ? (
          <p className="text-xs text-slate-500">Chưa có dữ liệu học sinh theo khối.</p>
        ) : (
          <div className="space-y-2.5">
            {data.students_by_grade.map((g) => (
              <div
                key={g.grade_level}
                className="flex items-center justify-between rounded-2xl border border-slate-100 bg-slate-50 p-3.5 text-xs"
              >
                <div>
                  <div className="font-extrabold text-slate-900">Khối lớp {g.grade_level}</div>
                  <div className="text-[11px] text-slate-500">
                    Streak TB: {g.avg_streak} ngày · XP TB: {g.avg_xp.toLocaleString('vi-VN')}
                  </div>
                </div>
                <span className="kio-num rounded-full bg-meadow-100 px-3 py-1 font-extrabold text-meadow-800">
                  {g.student_count} học sinh
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Điểm luyện đề TB theo môn & Top chuyên đề cần ôn tập */}
      <section className="space-y-5 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-7">
        <div>
          <h3 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
            <BarChart3 className="h-5 w-5 text-indigo-600" /> Điểm Luyện đề Trung bình theo Môn
          </h3>
          {data.scores_by_subject.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">Chưa có lượt nộp đề thi nào từ học sinh trường.</p>
          ) : (
            <div className="mt-3 space-y-3">
              {data.scores_by_subject.map((s) => (
                <div key={s.subject_code}>
                  <div className="mb-1 flex justify-between text-xs font-bold">
                    <span className="text-slate-700">
                      {s.subject_name}{' '}
                      <span className="text-[11px] font-medium text-slate-400">
                        ({s.total_submissions} lượt làm đề)
                      </span>
                    </span>
                    <span className="kio-num text-indigo-700">{s.avg_score.toFixed(2)} / 10</span>
                  </div>
                  <div className="h-2.5 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-sky-500"
                      style={{ width: `${Math.min(100, s.avg_score * 10)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="border-t border-slate-100 pt-4">
          <h4 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
            <AlertTriangle className="h-4 w-4 text-amber-500" /> Thống kê Ẩn danh Chuyên đề Cần Tăng cường Ôn tập
          </h4>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Tổng hợp ẩn danh từ {data.anonymous_gap_averages.total_diagnoses} lượt chẩn đoán AI của
            học sinh toàn trường (Khái niệm {data.anonymous_gap_averages.avg_concept_gap}% · Thao
            tác {data.anonymous_gap_averages.avg_operation_gap}% · Đọc hiểu{' '}
            {data.anonymous_gap_averages.avg_comprehension_gap}%).
          </p>

          {data.weak_topics.length > 0 ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {data.weak_topics.map((wt) => (
                <span
                  key={wt.topic}
                  className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-bold text-amber-900"
                >
                  <span>{wt.topic}</span>
                  <span className="kio-num rounded-full bg-white px-2 py-0.5 text-[10px] font-extrabold">
                    {wt.occurrences} lượt
                  </span>
                </span>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-xs text-slate-400">Chưa có chuyên đề cảnh báo nào.</p>
          )}
        </div>
      </section>
    </div>
  );
}
