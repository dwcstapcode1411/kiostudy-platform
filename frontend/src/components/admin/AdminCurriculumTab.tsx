'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Edit3,
  FileCheck2,
  Image as ImageIcon,
  PlusCircle,
  ScanLine,
  Search,
  Trash2,
} from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import AiExamScannerModal from '@/components/curriculum/AiExamScannerModal';
import ExamEditorModal from '@/components/curriculum/ExamEditorModal';
import { useToast } from '@/components/ui/ToastProvider';
import ConfirmModal from '@/components/ui/ConfirmModal';

interface ExamRow {
  id: number;
  title: string;
  subject_name: string;
  grade_level: number;
  exam_category: string;
  duration_minutes: number;
  min_plan_tier: string;
  question_count: number;
  media_count?: number;
  is_verified: boolean;
  creator_name: string | null;
}

interface ResourceRow {
  id: number;
  subject_grade_id: number;
  title: string;
  topic_tag: string | null;
  subject_name: string;
  grade_level: number;
  min_plan_tier: 'FREE' | 'PLUS' | 'PRO';
  is_verified: boolean;
}

interface SubjectRow {
  id: number;
  grade_level: number;
  subject_code: string;
  subject_name: string;
}

export default function AdminCurriculumTab() {
  const toast = useToast();
  const [subTab, setSubTab] = useState<'exams' | 'resources' | 'subjects'>('exams');
  const [exams, setExams] = useState<ExamRow[]>([]);
  const [resources, setResources] = useState<ResourceRow[]>([]);
  const [subjects, setSubjects] = useState<SubjectRow[]>([]);
  const [loading, setLoading] = useState(true);

  const [examSearch, setExamSearch] = useState('');
  const [examFilter, setExamFilter] = useState<'ALL' | 'VERIFIED' | 'PENDING'>('ALL');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [editorExamId, setEditorExamId] = useState<number | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);

  // New resource form
  const [resTitle, setResTitle] = useState('');
  const [resSubjectId, setResSubjectId] = useState(17);
  const [resTier, setResTier] = useState<'FREE' | 'PLUS' | 'PRO'>('FREE');
  const [resMarkdown, setResMarkdown] = useState('');

  // New subject form
  const [subGrade, setSubGrade] = useState(10);
  const [subCode, setSubCode] = useState('');
  const [subName, setSubName] = useState('');

  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    description: string;
    confirmText: string;
    variant: 'primary' | 'danger';
    run: () => Promise<void>;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [eRes, rRes, sRes] = await Promise.all([
        apiFetch<{ exams: ExamRow[] }>('/api/curriculum/exams'),
        apiFetch<{ resources: ResourceRow[] }>('/api/admin/resources'),
        apiFetch<{ subjects: SubjectRow[] }>('/api/curriculum/subjects'),
      ]);
      setExams(eRes.exams || []);
      setResources(rRes.resources || []);
      setSubjects(sRes.subjects || []);
      if (sRes.subjects?.length) setResSubjectId(sRes.subjects[0].id);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải dữ liệu học liệu & đề thi.');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function executeConfirm() {
    if (!confirmAction) return;
    setBusy(true);
    try {
      await confirmAction.run();
      setConfirmAction(null);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Thao tác thất bại.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateResource(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch<{ message: string }>('/api/admin/resources', {
        method: 'POST',
        body: {
          subject_grade_id: resSubjectId,
          title: resTitle.trim(),
          resource_type: 'LECTURE',
          content_markdown: resMarkdown.trim(),
          min_plan_tier: resTier,
          is_verified: true,
        },
      });
      setResTitle('');
      setResMarkdown('');
      toast.success(res.message);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể thêm bài giảng.');
    }
  }

  async function handleCreateSubject(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch<{ message: string }>('/api/admin/subjects', {
        method: 'POST',
        body: {
          grade_level: subGrade,
          subject_code: subCode.trim().toUpperCase(),
          subject_name: subName.trim(),
        },
      });
      setSubCode('');
      setSubName('');
      toast.success(res.message);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể thêm môn học.');
    }
  }

  const filteredExams = exams.filter((ex) => {
    if (examFilter === 'VERIFIED' && !ex.is_verified) return false;
    if (examFilter === 'PENDING' && ex.is_verified) return false;
    const q = examSearch.trim().toLowerCase();
    if (q && !ex.title.toLowerCase().includes(q) && !ex.subject_name.toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });

  if (loading) {
    return <div className="py-12 text-center text-sm text-slate-500">Đang tải kho đề &amp; học liệu...</div>;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {[
            { k: 'exams' as const, label: `Bộ đề thi (${exams.length})` },
            { k: 'resources' as const, label: `Bài giảng (${resources.length})` },
            { k: 'subjects' as const, label: `Môn học 6–12 (${subjects.length})` },
          ].map((t) => (
            <button
              key={t.k}
              type="button"
              onClick={() => setSubTab(t.k)}
              className={`rounded-xl px-4 py-2 text-xs font-extrabold ${
                subTab === t.k
                  ? 'bg-indigo-600 text-white'
                  : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {subTab === 'exams' && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-300"
            >
              <ScanLine className="h-4 w-4" /> AI Quét Đề Thi (Ảnh/PDF/Word)
            </button>
            <button
              type="button"
              onClick={() => {
                setEditorExamId(null);
                setEditorOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-indigo-700"
            >
              <PlusCircle className="h-4 w-4" /> Tạo đề mới
            </button>
          </div>
        )}
      </div>

      {subTab === 'exams' && (
        <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={examSearch}
                onChange={(e) => setExamSearch(e.target.value)}
                placeholder="Tìm tên bộ đề, môn học..."
                className="w-full rounded-xl border border-slate-200 py-2 pl-9 pr-3 text-xs"
              />
            </div>
            <div className="flex gap-1.5 text-xs font-bold">
              {[
                { k: 'ALL' as const, l: 'Tất cả' },
                { k: 'VERIFIED' as const, l: 'Đã duyệt' },
                { k: 'PENDING' as const, l: 'Chờ duyệt (AI/HS gửi)' },
              ].map((f) => (
                <button
                  key={f.k}
                  type="button"
                  onClick={() => setExamFilter(f.k)}
                  className={`rounded-xl px-3 py-1.5 ${
                    examFilter === f.k ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {f.l}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2.5">
            {filteredExams.map((ex) => (
              <div
                key={ex.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <FileCheck2 className="h-4 w-4 text-indigo-600" />
                    <span className="text-sm font-extrabold text-slate-900">{ex.title}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                        ex.is_verified
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {ex.is_verified ? 'Đã duyệt' : 'Chờ duyệt'}
                    </span>
                    {(ex.media_count ?? 0) > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-extrabold text-sky-900">
                        <ImageIcon className="h-3 w-3" /> {ex.media_count} hình minh họa
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    Lớp {ex.grade_level} · {ex.subject_name} · {ex.question_count} câu ·{' '}
                    {ex.duration_minutes} phút · Gói {ex.min_plan_tier}
                    {ex.creator_name ? ` · Tạo bởi: ${ex.creator_name}` : ''}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setEditorExamId(ex.id);
                      setEditorOpen(true);
                    }}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-indigo-50 hover:text-indigo-700"
                  >
                    <Edit3 className="h-3.5 w-3.5" /> Sửa đề &amp; Câu hỏi
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmAction({
                        title: ex.is_verified ? 'Hủy duyệt bộ đề' : 'Duyệt công khai bộ đề',
                        description: `Thay đổi trạng thái công khai của bộ đề "${ex.title}"?`,
                        confirmText: ex.is_verified ? 'Hủy duyệt' : 'Duyệt ngay',
                        variant: ex.is_verified ? 'danger' : 'primary',
                        run: async () => {
                          const res = await apiFetch<{ message: string }>(
                            `/api/curriculum/school/exams/${ex.id}/verify`,
                            { method: 'PATCH', body: { is_verified: !ex.is_verified } }
                          );
                          toast.success(res.message);
                        },
                      })
                    }
                    className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-extrabold ${
                      ex.is_verified
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-indigo-600 text-white'
                    }`}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>{ex.is_verified ? 'Hủy duyệt' : 'Duyệt'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmAction({
                        title: `Xóa bộ đề "${ex.title}"`,
                        description: 'Toàn bộ câu hỏi trong bộ đề sẽ bị xóa vĩnh viễn.',
                        confirmText: 'Xóa vĩnh viễn',
                        variant: 'danger',
                        run: async () => {
                          const res = await apiFetch<{ message: string }>(
                            `/api/curriculum/exams/${ex.id}`,
                            { method: 'DELETE' }
                          );
                          toast.success(res.message);
                        },
                      })
                    }
                    className="rounded-xl bg-rose-50 p-2 text-rose-600 hover:bg-rose-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {subTab === 'resources' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <section className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-7">
            <h3 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
              <BookOpen className="h-4 w-4 text-indigo-600" /> Kho Bài giảng ({resources.length})
            </h3>
            {resources.map((r) => (
              <div
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-slate-50 p-3.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-extrabold text-slate-900">{r.title}</div>
                  <div className="text-[11px] text-slate-500">
                    Lớp {r.grade_level} · {r.subject_name} · Gói {r.min_plan_tier}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <select
                    value={r.min_plan_tier}
                    onChange={(e) => {
                      const nextTier = e.target.value as 'FREE' | 'PLUS' | 'PRO';
                      setConfirmAction({
                        title: 'Đổi hạng gói yêu cầu',
                        description: `Chuyển bài giảng "${r.title}" sang yêu cầu gói ${nextTier}?`,
                        confirmText: 'Cập nhật',
                        variant: 'primary',
                        run: async () => {
                          await apiFetch(`/api/admin/resources/${r.id}`, {
                            method: 'PUT',
                            body: { min_plan_tier: nextTier },
                          });
                          toast.success('Đã cập nhật hạng gói bài giảng!');
                        },
                      });
                    }}
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-bold"
                  >
                    <option value="FREE">FREE</option>
                    <option value="PLUS">PLUS</option>
                    <option value="PRO">PRO</option>
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmAction({
                        title: `Xóa bài giảng "${r.title}"`,
                        description: 'Bài giảng sẽ bị xóa khỏi kho học liệu.',
                        confirmText: 'Xóa bài giảng',
                        variant: 'danger',
                        run: async () => {
                          await apiFetch(`/api/admin/resources/${r.id}`, { method: 'DELETE' });
                          toast.success('Đã xóa bài giảng.');
                        },
                      })
                    }
                    className="rounded-xl bg-rose-50 p-1.5 text-rose-600 hover:bg-rose-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </section>

          <form
            onSubmit={(e) => void handleCreateResource(e)}
            className="h-fit space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-5"
          >
            <h3 className="text-sm font-extrabold text-slate-900">Thêm bài giảng Markdown + LaTeX</h3>
            <select
              value={resSubjectId}
              onChange={(e) => setResSubjectId(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
            >
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  Lớp {s.grade_level} – {s.subject_name}
                </option>
              ))}
            </select>
            <input
              type="text"
              required
              value={resTitle}
              onChange={(e) => setResTitle(e.target.value)}
              placeholder="Tiêu đề bài giảng..."
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
            />
            <select
              value={resTier}
              onChange={(e) => setResTier(e.target.value as 'FREE' | 'PLUS' | 'PRO')}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
            >
              <option value="FREE">Gói FREE</option>
              <option value="PLUS">Gói PLUS</option>
              <option value="PRO">Gói PRO</option>
            </select>
            <textarea
              rows={5}
              required
              minLength={10}
              value={resMarkdown}
              onChange={(e) => setResMarkdown(e.target.value)}
              placeholder="# Nội dung Markdown (hỗ trợ $f(x) = ax^2 + bx + c$)..."
              className="w-full rounded-xl border border-slate-200 p-3 text-xs"
            />
            <button
              type="submit"
              className="w-full rounded-xl bg-indigo-600 py-2.5 text-xs font-extrabold text-white hover:bg-indigo-700"
            >
              Lưu &amp; Xuất bản bài giảng
            </button>
          </form>
        </div>
      )}

      {subTab === 'subjects' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <section className="grid max-h-[520px] gap-2 overflow-y-auto rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-2 lg:col-span-8">
            {subjects.map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between rounded-2xl border border-slate-100 bg-slate-50 px-3.5 py-2.5 text-xs"
              >
                <div>
                  <span className="font-extrabold text-slate-900">{s.subject_name}</span>
                  <span className="ml-2 rounded bg-indigo-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-indigo-700">
                    Lớp {s.grade_level} · {s.subject_code}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setConfirmAction({
                      title: `Xóa môn ${s.subject_name}`,
                      description: 'Chỉ xóa được khi môn học chưa có bài giảng hoặc đề thi liên kết.',
                      confirmText: 'Xóa môn',
                      variant: 'danger',
                      run: async () => {
                        await apiFetch(`/api/admin/subjects/${s.id}`, { method: 'DELETE' });
                        toast.success('Đã xóa môn học.');
                      },
                    })
                  }
                  className="text-rose-500 hover:text-rose-700"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </section>

          <form
            onSubmit={(e) => void handleCreateSubject(e)}
            className="h-fit space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-4"
          >
            <h3 className="text-sm font-extrabold text-slate-900">Thêm môn học GDPT 2018</h3>
            <select
              value={subGrade}
              onChange={(e) => setSubGrade(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
            >
              {[6, 7, 8, 9, 10, 11, 12].map((g) => (
                <option key={g} value={g}>
                  Khối Lớp {g}
                </option>
              ))}
            </select>
            <input
              type="text"
              required
              value={subCode}
              onChange={(e) => setSubCode(e.target.value)}
              placeholder="Mã môn (VD: TIN, GDCD, DIA...)"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs uppercase"
            />
            <input
              type="text"
              required
              value={subName}
              onChange={(e) => setSubName(e.target.value)}
              placeholder="Tên môn (VD: Tin học 10)"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
            />
            <button
              type="submit"
              className="w-full rounded-xl bg-emerald-600 py-2.5 text-xs font-extrabold text-white hover:bg-emerald-700"
            >
              Thêm môn học
            </button>
          </form>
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
        open={Boolean(confirmAction)}
        title={confirmAction?.title || ''}
        description={confirmAction?.description || ''}
        confirmText={confirmAction?.confirmText || 'Xác nhận'}
        variant={confirmAction?.variant || 'primary'}
        loading={busy}
        onConfirm={() => void executeConfirm()}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
}
