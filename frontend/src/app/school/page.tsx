'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Award,
  BarChart3,
  BookOpen,
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Edit3,
  FileCheck2,
  Image as ImageIcon,
  PlusCircle,
  ScanLine,
  Search,
  ShieldCheck,
  Swords,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react';
import { apiFetch, ApiError, formatVnd } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import RoleGuard from '@/components/RoleGuard';
import {
  SchoolAnalyticsView,
  SchoolStudentsManager,
} from '@/components/school/SchoolStudentsTabs';
import AiExamScannerModal from '@/components/curriculum/AiExamScannerModal';
import ExamEditorModal from '@/components/curriculum/ExamEditorModal';
import { PageSkeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/ToastProvider';
import ConfirmModal from '@/components/ui/ConfirmModal';
import {
  SavannaBackdrop,
  WoodenSignBadge,
} from '@/components/theme/WildlifeTheme';

interface MentorProfileRow {
  user_id: number;
  full_name: string;
  email: string;
  school_name: string | null;
  mentor_type: string;
  hourly_rate: string | number;
  verification_step: number;
  verification_status: string;
  id_card_doc_ref: string | null;
  credential_doc_ref: string | null;
  rating_avg: string | number;
}

interface SchoolExamRow {
  id: number;
  title: string;
  subject_name: string;
  exam_category: string;
  duration_minutes: number;
  question_count: number;
  media_count?: number;
  is_verified: boolean;
}

interface ArenaRow {
  id: number;
  room_code: string;
  title: string;
  mode: string;
  status: string;
  exam_title: string;
}

const MENTOR_STATUS_VI: Record<string, { label: string; cls: string }> = {
  DRAFT: { label: 'Bản nháp', cls: 'bg-slate-100 text-slate-700' },
  STEP1_ID_REVIEW: { label: 'Chờ duyệt Bước 1', cls: 'bg-amber-100 text-amber-800' },
  STEP2_CREDENTIAL: { label: 'Chờ duyệt Bước 2', cls: 'bg-amber-100 text-amber-800' },
  STEP3_FINAL_APPROVAL: { label: 'Chờ duyệt Bước 3', cls: 'bg-sky-100 text-sky-800' },
  VERIFIED_ACTIVE: { label: 'Đã xác thực 3 bước', cls: 'bg-emerald-100 text-emerald-800' },
  REJECTED: { label: 'Đã từ chối', cls: 'bg-rose-100 text-rose-700' },
  SUSPENDED: { label: 'Đang tạm khóa', cls: 'bg-rose-100 text-rose-700' },
};

const PAGE_SIZE = 6;

export default function SchoolPortalPage() {
  return (
    <RoleGuard allowedRoles={['SCHOOL_ADMIN', 'SUPER_ADMIN']}>
      <SchoolPortalContent />
    </RoleGuard>
  );
}

function SchoolPortalContent() {
  const { user } = useAuth();
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<
    'students' | 'analytics' | 'mentors' | 'curriculum' | 'arena'
  >('students');
  const [loading, setLoading] = useState(true);

  const [mentors, setMentors] = useState<MentorProfileRow[]>([]);
  const [mentorFilter, setMentorFilter] = useState<'ALL' | 'PENDING' | 'VERIFIED_ACTIVE' | 'REJECTED'>('ALL');
  const [mentorSearch, setMentorSearch] = useState('');
  const [mentorPage, setMentorPage] = useState(1);

  const [exams, setExams] = useState<SchoolExamRow[]>([]);
  const [examSearch, setExamSearch] = useState('');
  const [examVerifyFilter, setExamVerifyFilter] = useState<'ALL' | 'VERIFIED' | 'UNVERIFIED'>('ALL');
  const [examPage, setExamPage] = useState(1);

  const [arenas, setArenas] = useState<ArenaRow[]>([]);

  const [resTitle, setResTitle] = useState('');
  const [resContent, setResContent] = useState('');
  const [examTitle, setExamTitle] = useState('');
  const [arenaTitle, setArenaTitle] = useState('');
  const [arenaExamId, setArenaExamId] = useState('1');

  const [scannerOpen, setScannerOpen] = useState(false);
  const [editorExamId, setEditorExamId] = useState<number | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);

  const [confirmModal, setConfirmModal] = useState<{
    open: boolean;
    title: string;
    description: string;
    confirmText: string;
    variant: 'primary' | 'danger';
    reasonLabel?: string;
    reasonRequired?: boolean;
    onConfirm: (reason?: string) => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const loadAll = useCallback(async () => {
    if (!user) return;
    try {
      const [mRes, eRes, aRes] = await Promise.all([
        apiFetch<{ mentors: MentorProfileRow[] }>('/api/mentors/all'),
        apiFetch<{ exams: SchoolExamRow[] }>('/api/curriculum/exams'),
        apiFetch<{ arenas: ArenaRow[] }>('/api/arena/rooms'),
      ]);
      setMentors(mRes.mentors || []);
      setExams(eRes.exams || []);
      setArenas(aRes.arenas || []);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải dữ liệu Cổng Nhà trường.');
    } finally {
      setLoading(false);
    }
  }, [user, toast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  function requestReviewMentor(m: MentorProfileRow, decision: 'VERIFIED_ACTIVE' | 'REJECTED') {
    const isReject = decision === 'REJECTED';
    setConfirmModal({
      open: true,
      title: isReject ? `Từ chối hồ sơ Cố vấn ${m.full_name}` : `Phê duyệt Cố vấn ${m.full_name}`,
      description: isReject
        ? 'Hồ sơ sẽ chuyển sang trạng thái Từ chối và không hiển thị công khai với học sinh. Vui lòng ghi rõ lý do để Cố vấn bổ sung.'
        : 'Cố vấn sẽ nhận huy hiệu Đã xác thực 3 bước và có thể mở lịch nhận học sinh học thử.',
      confirmText: isReject ? 'Xác nhận từ chối' : 'Phê duyệt chính thức',
      variant: isReject ? 'danger' : 'primary',
      reasonLabel: isReject ? 'Lý do từ chối hồ sơ' : undefined,
      reasonRequired: isReject,
      onConfirm: async (reason) => {
        const res = await apiFetch<{ message: string }>(`/api/mentors/${m.user_id}/review`, {
          method: 'PATCH',
          body: { decision, note: reason },
        });
        toast.success(res.message);
        await loadAll();
      },
    });
  }

  function requestVerifyExam(ex: SchoolExamRow, nextState: boolean) {
    setConfirmModal({
      open: true,
      title: nextState ? 'Duyệt xác thực đề thi' : 'Hủy trạng thái đã duyệt',
      description: nextState
        ? `Xác nhận đề "${ex.title}" đạt chuẩn chương trình GDPT 2018 để hiển thị huy hiệu chuẩn hóa cho học sinh.`
        : `Tạm gỡ huy hiệu xác thực của đề "${ex.title}" để rà soát lại nội dung câu hỏi.`,
      confirmText: nextState ? 'Duyệt đề chuẩn' : 'Gỡ xác thực',
      variant: nextState ? 'primary' : 'danger',
      onConfirm: async () => {
        const res = await apiFetch<{ message: string }>(`/api/curriculum/school/exams/${ex.id}/verify`, {
          method: 'PATCH',
          body: { is_verified: nextState },
        });
        toast.success(res.message);
        await loadAll();
      },
    });
  }

  async function runConfirmed(reason?: string) {
    if (!confirmModal) return;
    setConfirmBusy(true);
    try {
      await confirmModal.onConfirm(reason);
      setConfirmModal(null);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Thao tác không thành công.');
    } finally {
      setConfirmBusy(false);
    }
  }

  async function handleCreateResource(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch<{ message: string }>('/api/curriculum/school/resources', {
        method: 'POST',
        body: {
          subject_grade_id: 17,
          title: resTitle.trim(),
          topic_tag: 'Chuẩn nhà trường',
          resource_type: 'LECTURE',
          content_markdown: resContent.trim(),
          min_plan_tier: 'FREE',
        },
      });
      setResTitle('');
      setResContent('');
      toast.success(res.message);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể thêm bài giảng.');
    }
  }

  async function handleCreateExam(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch<{ message: string }>('/api/curriculum/school/exams', {
        method: 'POST',
        body: {
          subject_grade_id: 17,
          title: examTitle.trim(),
          exam_category: 'MIDTERM',
          duration_minutes: 30,
          is_verified: true,
          questions: [
            {
              question_type: 'MCQ',
              content: 'Tập xác định của hàm số $y = \\frac{1}{x - 2}$ là?',
              options_json: ['\\mathbb{R} \\setminus \\{2\\}', '\\mathbb{R} \\setminus \\{-2\\}', '\\mathbb{R}', '(2; +\\infty)'],
              correct_answer: '\\mathbb{R} \\setminus \\{2\\}',
              skill_tag: 'Tập xác định',
            },
          ],
        },
      });
      setExamTitle('');
      toast.success(res.message);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tạo bộ đề.');
    }
  }

  async function handleCreateArena(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch<{ message: string }>('/api/arena/rooms', {
        method: 'POST',
        body: {
          exam_id: Number(arenaExamId),
          title: arenaTitle.trim() || 'Giải đấu Học thuật Cấp trường',
          mode: 'QUIZIZZ_CLASSIC',
          is_public: true,
        },
      });
      setArenaTitle('');
      toast.success(res.message);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể mở giải đấu.');
    }
  }

  if (loading) {
    return <PageSkeleton />;
  }

  // Filter + paginate Mentors
  const filteredMentors = mentors.filter((m) => {
    const statusMatch =
      mentorFilter === 'ALL'
        ? true
        : mentorFilter === 'PENDING'
          ? !['VERIFIED_ACTIVE', 'REJECTED', 'SUSPENDED'].includes(m.verification_status)
          : m.verification_status === mentorFilter;
    const q = mentorSearch.trim().toLowerCase();
    const textMatch =
      !q ||
      m.full_name.toLowerCase().includes(q) ||
      m.email.toLowerCase().includes(q) ||
      (m.school_name || '').toLowerCase().includes(q);
    return statusMatch && textMatch;
  });
  const totalMentorPages = Math.max(1, Math.ceil(filteredMentors.length / PAGE_SIZE));
  const pagedMentors = filteredMentors.slice((mentorPage - 1) * PAGE_SIZE, mentorPage * PAGE_SIZE);

  // Filter + paginate Exams
  const filteredExams = exams.filter((ex) => {
    const vMatch =
      examVerifyFilter === 'ALL'
        ? true
        : examVerifyFilter === 'VERIFIED'
          ? ex.is_verified
          : !ex.is_verified;
    const q = examSearch.trim().toLowerCase();
    const textMatch =
      !q || ex.title.toLowerCase().includes(q) || ex.subject_name.toLowerCase().includes(q);
    return vMatch && textMatch;
  });
  const totalExamPages = Math.max(1, Math.ceil(filteredExams.length / PAGE_SIZE));
  const pagedExams = filteredExams.slice((examPage - 1) * PAGE_SIZE, examPage * PAGE_SIZE);

  return (
    <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
      <section className="relative overflow-hidden rounded-3xl border-2 border-[#EFC68E] p-6 pb-12 text-slate-900 shadow-kio-savanna sm:p-8 sm:pb-14">
        <SavannaBackdrop compact />
        <div className="relative">
          <WoodenSignBadge icon={<Building2 className="h-3.5 w-3.5" />}>
            CỔNG NHÀ TRƯỜNG &amp; BAN CHUYÊN MÔN
          </WoodenSignBadge>
          <h1 className="font-display mt-2 text-2xl font-extrabold tracking-tight text-[#522F1C] sm:text-3xl">
            {user?.full_name}
          </h1>
          <p className="mt-1 text-xs font-medium text-slate-700 sm:text-sm">
            Quản trị danh sách học sinh trường, thống kê học thuật ẩn danh, kiểm duyệt Cố vấn bước 3
            và chuẩn hóa ngân hàng đề GDPT 2018.
          </p>

          <div className="mt-5 inline-flex flex-wrap gap-1.5 rounded-2xl border-2 border-[#EFE0C9] bg-white/95 p-1.5 shadow-kio-sm">
            {[
              { key: 'students' as const, label: '1. Danh sách Học sinh Trường', icon: Users },
              { key: 'analytics' as const, label: '2. Thống kê Học thuật Trường', icon: BarChart3 },
              { key: 'mentors' as const, label: '3. Kiểm duyệt Cố vấn (Bước 3)', icon: Award },
              { key: 'curriculum' as const, label: '4. Ngân hàng Học liệu & Đề thi', icon: BookOpen },
              { key: 'arena' as const, label: '5. Giải đấu Học thuật Trường / CLB', icon: Swords },
            ].map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setActiveTab(t.key)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-extrabold transition ${
                    activeTab === t.key
                      ? 'bg-gradient-to-b from-[#4F9A1F] to-[#3F8417] text-white shadow-sm'
                      : 'text-slate-700 hover:bg-[#FDF6EC] hover:text-[#522F1C]'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* TAB 1: DANH SÁCH HỌC SINH TRƯỜNG */}
      {activeTab === 'students' && <SchoolStudentsManager />}

      {/* TAB 2: THỐNG KÊ HỌC THUẬT TRƯỜNG */}
      {activeTab === 'analytics' && <SchoolAnalyticsView />}

      {/* TAB 3: MENTORS */}
      {activeTab === 'mentors' && (
        <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-extrabold text-slate-900">
              Hồ sơ Cố vấn giáo viên ({filteredMentors.length})
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={mentorSearch}
                  onChange={(e) => {
                    setMentorSearch(e.target.value);
                    setMentorPage(1);
                  }}
                  placeholder="Tìm tên, email, đơn vị..."
                  className="rounded-xl border border-slate-200 py-1.5 pl-8 pr-3 text-xs font-medium focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div className="flex flex-wrap gap-1 text-xs font-bold">
                {[
                  { key: 'ALL' as const, label: 'Tất cả' },
                  { key: 'PENDING' as const, label: 'Chờ duyệt' },
                  { key: 'VERIFIED_ACTIVE' as const, label: 'Đã xác thực' },
                  { key: 'REJECTED' as const, label: 'Từ chối' },
                ].map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => {
                      setMentorFilter(f.key);
                      setMentorPage(1);
                    }}
                    className={`rounded-xl px-3 py-1.5 ${
                      mentorFilter === f.key
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-3">
            {pagedMentors.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">
                Không tìm thấy hồ sơ Cố vấn phù hợp bộ lọc.
              </p>
            ) : (
              pagedMentors.map((m) => {
                const st = MENTOR_STATUS_VI[m.verification_status] || {
                  label: m.verification_status,
                  cls: 'bg-slate-100 text-slate-700',
                };
                return (
                  <div
                    key={m.user_id}
                    className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-slate-50 p-4"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-extrabold text-slate-900">{m.full_name}</span>
                        <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${st.cls}`}>
                          {st.label} (Bước {m.verification_step}/3)
                        </span>
                      </div>
                      <p className="text-xs text-slate-600">
                        {m.email} · {m.school_name || 'Cố vấn tự do'} · Học phí:{' '}
                        {formatVnd(m.hourly_rate)}/buổi
                      </p>
                      <p className="font-mono text-[11px] text-slate-500">
                        Thẻ/CCCD: {m.id_card_doc_ref || '(Chưa nộp)'} · Chứng chỉ:{' '}
                        {m.credential_doc_ref || '(Chưa nộp)'}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {m.verification_status !== 'VERIFIED_ACTIVE' && (
                        <button
                          type="button"
                          onClick={() => requestReviewMentor(m, 'VERIFIED_ACTIVE')}
                          className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-emerald-700"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" /> Phê duyệt chính thức
                        </button>
                      )}
                      {m.verification_status !== 'REJECTED' && (
                        <button
                          type="button"
                          onClick={() => requestReviewMentor(m, 'REJECTED')}
                          className="inline-flex items-center gap-1 rounded-xl bg-rose-100 px-3.5 py-2 text-xs font-extrabold text-rose-700 hover:bg-rose-200"
                        >
                          <XCircle className="h-3.5 w-3.5" /> Từ chối
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {totalMentorPages > 1 && (
            <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-600">
              <span>
                Trang {mentorPage} / {totalMentorPages}
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  disabled={mentorPage <= 1}
                  onClick={() => setMentorPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 font-bold disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Trước
                </button>
                <button
                  type="button"
                  disabled={mentorPage >= totalMentorPages}
                  onClick={() => setMentorPage((p) => Math.min(totalMentorPages, p + 1))}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 font-bold disabled:opacity-40"
                >
                  Sau <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* TAB 2: CURRICULUM */}
      {activeTab === 'curriculum' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900">
                <FileCheck2 className="h-5 w-5 text-emerald-600" />
                Ngân hàng Đề thi GDPT 2018 ({filteredExams.length})
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setScannerOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-amber-300"
                >
                  <ScanLine className="h-3.5 w-3.5" /> Quét đề bằng AI (Ảnh/PDF/Word)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditorExamId(null);
                    setEditorOpen(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-indigo-700"
                >
                  <PlusCircle className="h-3.5 w-3.5" /> Tạo đề mới
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={examSearch}
                  onChange={(e) => {
                    setExamSearch(e.target.value);
                    setExamPage(1);
                  }}
                  placeholder="Tìm tên đề, môn..."
                  className="w-full rounded-xl border border-slate-200 py-1.5 pl-8 pr-3 text-xs focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <select
                value={examVerifyFilter}
                onChange={(e) => {
                  setExamVerifyFilter(e.target.value as 'ALL' | 'VERIFIED' | 'UNVERIFIED');
                  setExamPage(1);
                }}
                className="rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-bold text-slate-700"
              >
                <option value="ALL">Tất cả trạng thái</option>
                <option value="VERIFIED">Đã duyệt chuẩn</option>
                <option value="UNVERIFIED">Chưa duyệt</option>
              </select>
            </div>

            <div className="space-y-3">
              {pagedExams.map((ex) => (
                <div
                  key={ex.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-extrabold text-slate-900">{ex.title}</span>
                      {(ex.media_count ?? 0) > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-extrabold text-sky-900">
                          <ImageIcon className="h-3 w-3" /> {ex.media_count} hình minh họa
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500">
                      {ex.subject_name} · {ex.question_count} câu · {ex.duration_minutes} phút
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEditorExamId(ex.id);
                        setEditorOpen(true);
                      }}
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-indigo-50 hover:text-indigo-700"
                    >
                      <Edit3 className="h-3.5 w-3.5" /> Sửa câu hỏi
                    </button>
                    <button
                      type="button"
                      onClick={() => requestVerifyExam(ex, !ex.is_verified)}
                      className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-extrabold ${
                        ex.is_verified
                          ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                          : 'bg-indigo-600 text-white hover:bg-indigo-700'
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>{ex.is_verified ? 'Đã duyệt' : 'Duyệt đề'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmModal({
                          open: true,
                          title: `Xóa bộ đề "${ex.title}"`,
                          description:
                            'Toàn bộ câu hỏi thuộc bộ đề này sẽ bị xóa vĩnh viễn. Bạn có chắc chắn muốn tiếp tục?',
                          confirmText: 'Xóa bộ đề',
                          variant: 'danger',
                          onConfirm: async () => {
                            const res = await apiFetch<{ message: string }>(
                              `/api/curriculum/exams/${ex.id}`,
                              { method: 'DELETE' }
                            );
                            toast.success(res.message);
                            await loadAll();
                          },
                        })
                      }
                      className="rounded-xl bg-rose-50 p-1.5 text-rose-600 hover:bg-rose-100"
                      title="Xóa bộ đề"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {totalExamPages > 1 && (
              <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-600">
                <span>
                  Trang {examPage} / {totalExamPages}
                </span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={examPage <= 1}
                    onClick={() => setExamPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 font-bold disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" /> Trước
                  </button>
                  <button
                    type="button"
                    disabled={examPage >= totalExamPages}
                    onClick={() => setExamPage((p) => Math.min(totalExamPages, p + 1))}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 font-bold disabled:opacity-40"
                  >
                    Sau <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </section>

          <section className="space-y-6 lg:col-span-5">
            <form
              onSubmit={(e) => void handleCreateResource(e)}
              className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
                <PlusCircle className="h-4 w-4 text-indigo-600" /> Thêm nhanh Bài giảng chuẩn
              </h3>
              <input
                type="text"
                required
                value={resTitle}
                onChange={(e) => setResTitle(e.target.value)}
                placeholder="Tiêu đề bài giảng Toán 10..."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
              <textarea
                rows={3}
                required
                minLength={10}
                value={resContent}
                onChange={(e) => setResContent(e.target.value)}
                placeholder="# Nội dung Markdown bài giảng (hỗ trợ công thức LaTeX $...$)..."
                className="w-full rounded-xl border border-slate-300 p-3 text-xs"
              />
              <button
                type="submit"
                className="w-full rounded-xl bg-indigo-600 py-2.5 text-xs font-extrabold text-white hover:bg-indigo-700"
              >
                Đăng &amp; Duyệt bài giảng
              </button>
            </form>

            <form
              onSubmit={(e) => void handleCreateExam(e)}
              className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
                <PlusCircle className="h-4 w-4 text-emerald-600" /> Tạo nhanh Bộ đề kiểm tra
              </h3>
              <input
                type="text"
                required
                value={examTitle}
                onChange={(e) => setExamTitle(e.target.value)}
                placeholder="VD: Đề kiểm tra 15 phút Toán 10 – Chuyên đề Hàm số"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
              <button
                type="submit"
                className="w-full rounded-xl bg-emerald-600 py-2.5 text-xs font-extrabold text-white hover:bg-emerald-700"
              >
                Tạo bộ đề mới
              </button>
            </form>
          </section>
        </div>
      )}

      {/* TAB 3: ARENA */}
      {activeTab === 'arena' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form
            onSubmit={(e) => void handleCreateArena(e)}
            className="h-fit space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-5"
          >
            <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
              <Swords className="h-5 w-5 text-amber-500" />
              Mở Giải đấu Học thuật Trường / CLB
            </h2>
            <input
              type="text"
              required
              value={arenaTitle}
              onChange={(e) => setArenaTitle(e.target.value)}
              placeholder="VD: Rung chuông vàng Khối 10"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
            />
            <select
              value={arenaExamId}
              onChange={(e) => setArenaExamId(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-semibold"
            >
              {exams.map((ex) => (
                <option key={ex.id} value={String(ex.id)}>
                  {ex.title}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="w-full rounded-2xl bg-amber-400 py-3 text-sm font-extrabold text-slate-950 hover:bg-amber-300"
            >
              Phát động Giải đấu ngay
            </button>
          </form>

          <section className="space-y-3 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-7">
            <h2 className="text-base font-extrabold text-slate-900">
              Các giải đấu đang mở ({arenas.length})
            </h2>
            {arenas.map((a) => (
              <div
                key={a.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4"
              >
                <div>
                  <span className="rounded-lg bg-amber-100 px-2.5 py-0.5 font-mono text-xs font-extrabold text-amber-900">
                    {a.room_code}
                  </span>
                  <div className="mt-1 text-sm font-extrabold text-slate-900">{a.title}</div>
                  <div className="text-xs text-slate-500">{a.exam_title}</div>
                </div>
                <Link
                  href={`/arena/${a.room_code}`}
                  className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-indigo-700"
                >
                  Vào sảnh <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            ))}
          </section>
        </div>
      )}

      <AiExamScannerModal
        open={scannerOpen}
        isAdminOrSchool
        onClose={() => setScannerOpen(false)}
        onCreated={() => void loadAll()}
      />

      <ExamEditorModal
        open={editorOpen}
        examId={editorExamId}
        isAdminOrSchool
        onClose={() => setEditorOpen(false)}
        onSaved={() => void loadAll()}
      />

      <ConfirmModal
        open={Boolean(confirmModal?.open)}
        title={confirmModal?.title || ''}
        description={confirmModal?.description || ''}
        confirmText={confirmModal?.confirmText || 'Xác nhận'}
        variant={confirmModal?.variant || 'primary'}
        reasonLabel={confirmModal?.reasonLabel}
        reasonRequired={confirmModal?.reasonRequired}
        loading={confirmBusy}
        onConfirm={(reason) => void runConfirmed(reason)}
        onCancel={() => setConfirmModal(null)}
      />
    </main>
  );
}
