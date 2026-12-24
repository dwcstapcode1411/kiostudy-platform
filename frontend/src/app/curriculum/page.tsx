'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  ArrowRight,
  BookOpen,
  BrainCircuit,
  Clock,
  Edit3,
  FileCheck2,
  Filter,
  Lock,
  ScanLine,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import RichContent from '@/components/RichContent';
import AiExamScannerModal from '@/components/curriculum/AiExamScannerModal';
import ExamEditorModal from '@/components/curriculum/ExamEditorModal';
import { PageSkeleton } from '@/components/ui/Skeleton';

interface SubjectGrade {
  id: number;
  grade_level: number;
  subject_code: string;
  subject_name: string;
}

interface LearningResource {
  id: number;
  subject_grade_id: number;
  title: string;
  topic_tag: string | null;
  resource_type: 'LECTURE' | 'SUMMARY' | 'VIDEO';
  content_markdown: string;
  min_plan_tier: string;
  grade_level: number;
  subject_code: string;
  subject_name: string;
  locked: boolean;
}

interface ExamItem {
  id: number;
  subject_grade_id: number;
  title: string;
  exam_category: 'MIDTERM' | 'FINAL' | 'GRADE10' | 'THPTQG' | 'HSG';
  duration_minutes: number;
  min_plan_tier: string;
  grade_level: number;
  subject_code: string;
  subject_name: string;
  question_count: number;
  is_verified?: boolean;
  is_owner?: boolean;
  locked: boolean;
}

const EXAM_CATEGORIES: Array<{ value: string; label: string }> = [
  { value: 'ALL', label: 'Tất cả kỳ thi' },
  { value: 'MIDTERM', label: 'Giữa kỳ' },
  { value: 'FINAL', label: 'Cuối kỳ' },
  { value: 'GRADE10', label: 'Vào lớp 10' },
  { value: 'THPTQG', label: 'Tốt nghiệp THPT' },
  { value: 'HSG', label: 'Học sinh giỏi (HSG)' },
];

function CurriculumContent() {
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const [subjects, setSubjects] = useState<SubjectGrade[]>([]);
  const [resources, setResources] = useState<LearningResource[]>([]);
  const [exams, setExams] = useState<ExamItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [queryText, setQueryText] = useState(searchParams.get('q') || '');
  const [gradeFilter, setGradeFilter] = useState<string>('ALL');
  const [subjectFilter, setSubjectFilter] = useState<string>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [onlyMyExams, setOnlyMyExams] = useState(false);
  const [selectedResource, setSelectedResource] = useState<LearningResource | null>(null);

  const [scannerOpen, setScannerOpen] = useState(false);
  const [editorExamId, setEditorExamId] = useState<number | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [subRes, resRes, examRes] = await Promise.all([
        apiFetch<{ subjects: SubjectGrade[] }>('/api/curriculum/subjects'),
        apiFetch<{ resources: LearningResource[] }>('/api/curriculum/resources'),
        apiFetch<{ exams: ExamItem[] }>('/api/curriculum/exams'),
      ]);
      setSubjects(subRes.subjects || []);
      setResources(resRes.resources || []);
      setExams(examRes.exams || []);
    } catch {
      // ignore transient errors
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const uniqueSubjects = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of subjects) {
      if (gradeFilter !== 'ALL' && s.grade_level !== Number(gradeFilter)) continue;
      if (!map.has(s.subject_code)) {
        map.set(s.subject_code, s.subject_name.replace(/\s+\d+$/, ''));
      }
    }
    return Array.from(map.entries());
  }, [subjects, gradeFilter]);

  const normalizedQ = queryText.trim().toLowerCase();

  const filteredResources = useMemo(() => {
    return resources.filter((r) => {
      if (gradeFilter !== 'ALL' && r.grade_level !== Number(gradeFilter)) return false;
      if (subjectFilter !== 'ALL' && r.subject_code !== subjectFilter) return false;
      if (
        normalizedQ &&
        !r.title.toLowerCase().includes(normalizedQ) &&
        !(r.topic_tag || '').toLowerCase().includes(normalizedQ) &&
        !r.subject_name.toLowerCase().includes(normalizedQ)
      ) {
        return false;
      }
      return true;
    });
  }, [resources, gradeFilter, subjectFilter, normalizedQ]);

  const filteredExams = useMemo(() => {
    return exams.filter((e) => {
      if (onlyMyExams && !e.is_owner) return false;
      if (gradeFilter !== 'ALL' && e.grade_level !== Number(gradeFilter)) return false;
      if (subjectFilter !== 'ALL' && e.subject_code !== subjectFilter) return false;
      if (categoryFilter !== 'ALL' && e.exam_category !== categoryFilter) return false;
      if (
        normalizedQ &&
        !e.title.toLowerCase().includes(normalizedQ) &&
        !e.subject_name.toLowerCase().includes(normalizedQ)
      ) {
        return false;
      }
      return true;
    });
  }, [exams, onlyMyExams, gradeFilter, subjectFilter, categoryFilter, normalizedQ]);

  if (loading) {
    return <PageSkeleton />;
  }

  return (
    <main className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6">
      {/* Header */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#312E81] via-[#4F46E5] to-[#0284C7] p-6 text-white shadow-kio-hover sm:p-8">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-20 -top-20 h-60 w-60 rounded-full bg-sky-300/20 blur-3xl"
        />
        <div className="relative flex flex-wrap items-start justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-extrabold ring-1 ring-white/20 backdrop-blur">
              <Sparkles className="h-3.5 w-3.5 text-amber-300" /> CHƯƠNG TRÌNH GDPT 2018 · LỚP 6–12
            </span>
            <h1 className="mt-2 text-2xl font-extrabold tracking-tight sm:text-3xl">
              Kho Học Liệu &amp; Phòng Luyện Thi Chuẩn
            </h1>
            <p className="mt-1 max-w-2xl text-xs text-indigo-100/95 sm:text-sm">
              Bài giảng hiển thị công thức toán – khoa học chuẩn xác cùng ngân hàng đề luyện thi đủ 3
              dạng Trắc nghiệm, Đúng/Sai và Trả lời ngắn.
            </p>
          </div>

          {user && ['STUDENT', 'MENTOR', 'SCHOOL_ADMIN', 'SUPER_ADMIN'].includes(user.role) && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                className="kio-btn-amber"
              >
                <ScanLine className="h-4 w-4" />
                <span>AI Quét đề thi của bạn</span>
              </button>
              <button
                type="button"
                onClick={() => setOnlyMyExams((v) => !v)}
                className={`rounded-2xl px-4 py-2.5 text-xs font-extrabold transition ${
                  onlyMyExams
                    ? 'bg-white text-indigo-700 shadow-sm'
                    : 'bg-white/15 text-white ring-1 ring-white/20 hover:bg-white/25'
                }`}
              >
                {onlyMyExams ? 'Đang xem: Đề của tôi' : 'Đề cá nhân của tôi'}
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Filter Bar + Horizontal Grade Chips (6-12) */}
      <section className="kio-card space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-500">
            <Filter className="h-4 w-4 text-indigo-600" />
            <span>Chọn nhanh khối lớp</span>
          </div>
          <div className="no-scrollbar flex flex-1 items-center gap-1.5 overflow-x-auto pb-0.5 sm:justify-end">
            <button
              type="button"
              onClick={() => {
                setGradeFilter('ALL');
                setSubjectFilter('ALL');
              }}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-extrabold transition ${
                gradeFilter === 'ALL'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Tất cả (6–12)
            </button>
            {[6, 7, 8, 9, 10, 11, 12].map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => {
                  setGradeFilter(String(g));
                  setSubjectFilter('ALL');
                }}
                className={`kio-num shrink-0 rounded-full px-3.5 py-1.5 text-xs font-extrabold transition ${
                  gradeFilter === String(g)
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                Lớp {g}
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          <div>
            <label className="mb-1.5 block text-xs font-bold text-slate-700">Từ khóa chuyên đề</label>
            <div className="relative">
              <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                placeholder="VD: Parabol, Nguyên tử..."
                className="kio-input pl-10"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-slate-700">Môn học</label>
            <select
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              className="kio-input font-semibold"
            >
              <option value="ALL">Tất cả môn học</option>
              {uniqueSubjects.map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-slate-700">Kỳ thi mục tiêu</label>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-semibold focus:border-indigo-500 focus:outline-none"
            >
              {EXAM_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      <div className="grid gap-8 lg:grid-cols-2">
        {/* Bài giảng Markdown + KaTeX */}
        <section className="space-y-4">
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900">
            <BookOpen className="h-5 w-5 text-indigo-600" />
            Bài giảng &amp; Tóm tắt ({filteredResources.length})
          </h2>

          {filteredResources.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-500">
              Không có bài giảng nào khớp bộ lọc hiện tại.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredResources.map((res) => (
                <div
                  key={res.id}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-indigo-300"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-lg bg-indigo-50 px-2.5 py-0.5 text-[11px] font-extrabold text-indigo-700">
                        {res.subject_name}
                      </span>
                      {res.topic_tag && (
                        <span className="text-xs font-semibold text-slate-500">
                          {res.topic_tag}
                        </span>
                      )}
                    </div>

                    {res.locked ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-800">
                        <Lock className="h-3 w-3" /> Gói {res.min_plan_tier}
                      </span>
                    ) : (
                      <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
                        {res.min_plan_tier}
                      </span>
                    )}
                  </div>

                  <h3 className="mt-2.5 text-base font-extrabold text-slate-900">{res.title}</h3>

                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedResource(res)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-extrabold text-white transition hover:bg-indigo-700"
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                      <span>Đọc bài giảng</span>
                    </button>

                    <Link
                      href={`/ai-studio?tab=review&resourceId=${res.id}`}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-sky-50 px-3.5 py-2 text-xs font-extrabold text-sky-700 ring-1 ring-sky-200 transition hover:bg-sky-100"
                    >
                      <BrainCircuit className="h-3.5 w-3.5" />
                      <span>AI Review &amp; Flashcard</span>
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Bộ đề luyện thi */}
        <section className="space-y-4">
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900">
            <FileCheck2 className="h-5 w-5 text-emerald-600" />
            Bộ đề Luyện thi ({filteredExams.length})
          </h2>

          {filteredExams.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-500">
              Không có bộ đề nào khớp bộ lọc hiện tại.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredExams.map((exam) => (
                <div
                  key={exam.id}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-emerald-300"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-lg bg-emerald-50 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-700">
                        {exam.subject_name}
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500">
                        <Clock className="h-3.5 w-3.5" /> {exam.duration_minutes} phút
                      </span>
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-extrabold text-slate-700">
                        {exam.exam_category}
                      </span>
                    </div>

                    {exam.locked ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-800">
                        <Lock className="h-3 w-3" /> Gói {exam.min_plan_tier}
                      </span>
                    ) : (
                      <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-extrabold text-indigo-700">
                        {exam.question_count} câu
                      </span>
                    )}
                  </div>

                  <h3 className="mt-2.5 text-base font-extrabold text-slate-900">{exam.title}</h3>

                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    {exam.locked ? (
                      <Link
                        href="/#pricing"
                        className="inline-flex items-center gap-1.5 rounded-xl bg-amber-100 px-4 py-2 text-xs font-extrabold text-amber-900 hover:bg-amber-200"
                      >
                        <Lock className="h-3.5 w-3.5" />
                        <span>Nâng cấp gói {exam.min_plan_tier} để mở khóa</span>
                      </Link>
                    ) : (
                      <Link
                        href={`/curriculum/exams/${exam.id}`}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white transition hover:bg-emerald-700"
                      >
                        <span>Vào phòng thi</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    )}

                    {(user?.role === 'SUPER_ADMIN' ||
                      user?.role === 'SCHOOL_ADMIN' ||
                      (exam.is_owner && !exam.is_verified)) && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditorExamId(exam.id);
                          setEditorOpen(true);
                        }}
                        className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-indigo-50 hover:text-indigo-700"
                      >
                        <Edit3 className="h-3.5 w-3.5" /> Sửa đề
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* RichContent Lecture Modal */}
      {selectedResource && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 p-5">
              <div>
                <span className="rounded-lg bg-indigo-100 px-2.5 py-0.5 text-xs font-extrabold text-indigo-700">
                  {selectedResource.subject_name}
                </span>
                <h2 className="mt-1.5 text-lg font-extrabold text-slate-900">
                  {selectedResource.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSelectedResource(null)}
                className="rounded-xl p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6">
              <RichContent content={selectedResource.content_markdown} />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-6 py-4">
              <button
                type="button"
                onClick={() => setSelectedResource(null)}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
              >
                Đóng lại
              </button>
              <Link
                href={`/ai-studio?tab=review&resourceId=${selectedResource.id}`}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-indigo-700"
              >
                <BrainCircuit className="h-4 w-4" />
                <span>Nhờ AI Review &amp; Tạo Flashcard từ bài này</span>
              </Link>
            </div>
          </div>
        </div>
      )}
      <AiExamScannerModal
        open={scannerOpen}
        isAdminOrSchool={user?.role === 'SCHOOL_ADMIN' || user?.role === 'SUPER_ADMIN'}
        onClose={() => setScannerOpen(false)}
        onCreated={() => void loadData()}
      />

      <ExamEditorModal
        open={editorOpen}
        examId={editorExamId}
        isAdminOrSchool={user?.role === 'SCHOOL_ADMIN' || user?.role === 'SUPER_ADMIN'}
        onClose={() => setEditorOpen(false)}
        onSaved={() => void loadData()}
      />
    </main>
  );
}

export default function CurriculumPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <CurriculumContent />
    </Suspense>
  );
}
