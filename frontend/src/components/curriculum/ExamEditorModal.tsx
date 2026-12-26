'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  Eye,
  Image as ImageIcon,
  Link2,
  Plus,
  Save,
  Scissors,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import RichContent from '@/components/RichContent';
import { useToast } from '@/components/ui/ToastProvider';
import ConfirmModal from '@/components/ui/ConfirmModal';
import QuestionMediaGallery, {
  compressImageFileToWebPDataUrl,
  MEDIA_SLOT_LABELS,
  resolveMediaSrc,
  type QuestionMediaItem,
  type QuestionMediaSlot,
} from './QuestionMediaGallery';
import ImageCropperModal from './ImageCropperModal';

interface SubjectGradeOption {
  id: number;
  grade_level: number;
  subject_code: string;
  subject_name: string;
}

interface EditableQuestion {
  id: number;
  question_type: 'MCQ' | 'TRUE_FALSE' | 'SHORT_ANSWER';
  content: string;
  options_json: string[] | null;
  correct_answer: string;
  explanation: string | null;
  skill_tag: string | null;
  media?: QuestionMediaItem[];
}

interface ExamEditorModalProps {
  open: boolean;
  examId: number | null; // null = Tạo bộ đề mới
  isAdminOrSchool?: boolean;
  onClose: () => void;
  onSaved?: (examId: number) => void;
}

export default function ExamEditorModal({
  open,
  examId,
  isAdminOrSchool = false,
  onClose,
  onSaved,
}: ExamEditorModalProps) {
  const toast = useToast();
  const [subjects, setSubjects] = useState<SubjectGradeOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [savingMeta, setSavingMeta] = useState(false);

  const [currentExamId, setCurrentExamId] = useState<number | null>(examId);
  const [title, setTitle] = useState('');
  const [subjectGradeId, setSubjectGradeId] = useState<number>(17);
  const [examCategory, setExamCategory] = useState<'MIDTERM' | 'FINAL' | 'GRADE10' | 'THPTQG' | 'HSG'>('MIDTERM');
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [minPlanTier, setMinPlanTier] = useState<'FREE' | 'PLUS' | 'PRO'>('FREE');
  const [isVerified, setIsVerified] = useState(isAdminOrSchool);

  const [questions, setQuestions] = useState<EditableQuestion[]>([]);
  const [editingQId, setEditingQId] = useState<number | 'NEW' | null>(null);
  const [qType, setQType] = useState<'MCQ' | 'TRUE_FALSE' | 'SHORT_ANSWER'>('MCQ');
  const [qContent, setQContent] = useState('');
  const [qOptionsText, setQOptionsText] = useState('');
  const [qCorrect, setQCorrect] = useState('');
  const [qExplanation, setQExplanation] = useState('');
  const [qSkillTag, setQSkillTag] = useState('');
  const [savingQ, setSavingQ] = useState(false);
  const [previewLatex, setPreviewLatex] = useState(false);

  // Media attachments for question editor
  const [qPendingMedia, setQPendingMedia] = useState<
    Array<{
      slot: QuestionMediaSlot;
      image_base64?: string;
      external_url?: string;
      caption?: string;
    }>
  >([]);
  const [mediaSlot, setMediaSlot] = useState<QuestionMediaSlot>('QUESTION');
  const [mediaCaption, setMediaCaption] = useState('');
  const [mediaExternalUrl, setMediaExternalUrl] = useState('');
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [cropFiles, setCropFiles] = useState<File[]>([]);
  const [cropSourceType, setCropSourceType] = useState<'IMAGE' | 'PDF'>('IMAGE');
  const [cropOpen, setCropOpen] = useState(false);

  const [deleteTargetId, setDeleteTargetId] = useState<number | null>(null);
  const [deletingQ, setDeletingQ] = useState(false);

  const loadData = useCallback(async () => {
    if (!open) return;
    setLoading(true);
    try {
      const subRes = await apiFetch<{ subjects: SubjectGradeOption[] }>('/api/curriculum/subjects');
      setSubjects(subRes.subjects || []);

      if (examId) {
        const res = await apiFetch<{
          exam: {
            id: number;
            title: string;
            subject_grade_id: number;
            exam_category: 'MIDTERM' | 'FINAL' | 'GRADE10' | 'THPTQG' | 'HSG';
            duration_minutes: number;
            min_plan_tier: 'FREE' | 'PLUS' | 'PRO';
            is_verified: boolean;
          };
          questions: EditableQuestion[];
        }>(`/api/curriculum/exams/${examId}/manage`);
        setCurrentExamId(res.exam.id);
        setTitle(res.exam.title);
        setSubjectGradeId(Number(res.exam.subject_grade_id));
        setExamCategory(res.exam.exam_category);
        setDurationMinutes(Number(res.exam.duration_minutes));
        setMinPlanTier(res.exam.min_plan_tier);
        setIsVerified(Boolean(res.exam.is_verified));
        setQuestions(res.questions || []);
      } else {
        setCurrentExamId(null);
        setTitle('');
        setSubjectGradeId(subRes.subjects?.[0]?.id || 17);
        setExamCategory('MIDTERM');
        setDurationMinutes(45);
        setMinPlanTier('FREE');
        setIsVerified(isAdminOrSchool);
        setQuestions([]);
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải dữ liệu bộ đề.');
    } finally {
      setLoading(false);
    }
  }, [open, examId, isAdminOrSchool, toast]);

  useEffect(() => {
    if (open) {
      setEditingQId(null);
      void loadData();
    }
  }, [open, loadData]);

  async function reloadQuestions(targetId: number) {
    const res = await apiFetch<{ questions: EditableQuestion[] }>(
      `/api/curriculum/exams/${targetId}/manage`
    );
    setQuestions(res.questions || []);
  }

  async function handleSaveMeta(e: React.FormEvent) {
    e.preventDefault();
    if (title.trim().length < 3) {
      toast.error('Tiêu đề bộ đề cần tối thiểu 3 ký tự.');
      return;
    }
    setSavingMeta(true);
    try {
      if (currentExamId) {
        const res = await apiFetch<{ message: string }>(`/api/curriculum/exams/${currentExamId}`, {
          method: 'PUT',
          body: {
            title: title.trim(),
            subject_grade_id: subjectGradeId,
            exam_category: examCategory,
            duration_minutes: durationMinutes,
            min_plan_tier: minPlanTier,
            is_verified: isVerified,
          },
        });
        toast.success(res.message);
        onSaved?.(currentExamId);
      } else {
        const res = await apiFetch<{ message: string; exam_id: number }>('/api/curriculum/exams', {
          method: 'POST',
          body: {
            title: title.trim(),
            subject_grade_id: subjectGradeId,
            exam_category: examCategory,
            duration_minutes: durationMinutes,
            min_plan_tier: minPlanTier,
            is_verified: isVerified,
            questions: [],
          },
        });
        setCurrentExamId(res.exam_id);
        toast.success(res.message);
        onSaved?.(res.exam_id);
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể lưu thông tin bộ đề.');
    } finally {
      setSavingMeta(false);
    }
  }

  function startNewQuestion() {
    setEditingQId('NEW');
    setQType('MCQ');
    setQContent('');
    setQOptionsText('Phương án A\nPhương án B\nPhương án C\nPhương án D');
    setQCorrect('Phương án A');
    setQExplanation('');
    setQSkillTag('');
    setQPendingMedia([]);
    setMediaSlot('QUESTION');
    setMediaCaption('');
    setMediaExternalUrl('');
    setPreviewLatex(false);
  }

  function startEditQuestion(q: EditableQuestion) {
    setEditingQId(q.id);
    setQType(q.question_type);
    setQContent(q.content);
    setQOptionsText(Array.isArray(q.options_json) ? q.options_json.join('\n') : '');
    setQCorrect(q.correct_answer);
    setQExplanation(q.explanation || '');
    setQSkillTag(q.skill_tag || '');
    setQPendingMedia([]);
    setMediaSlot('QUESTION');
    setMediaCaption('');
    setMediaExternalUrl('');
    setPreviewLatex(false);
  }

  const activeEditingMedia: QuestionMediaItem[] =
    editingQId === 'NEW'
      ? qPendingMedia.map((m, idx) => ({
          id: -(idx + 1),
          slot: m.slot,
          image_base64: m.image_base64,
          external_url: m.external_url || null,
          caption: m.caption || null,
        }))
      : typeof editingQId === 'number'
        ? questions.find((q) => q.id === editingQId)?.media || []
        : [];

  async function attachMediaItem(item: {
    slot: QuestionMediaSlot;
    image_base64?: string;
    external_url?: string;
    caption?: string;
  }) {
    const slotCount = activeEditingMedia.filter((m) => m.slot === item.slot).length;
    if (slotCount >= 2) {
      toast.warning(`Mỗi vị trí (${MEDIA_SLOT_LABELS[item.slot]}) chỉ hỗ trợ tối đa 2 hình minh họa.`);
      return;
    }

    if (editingQId === 'NEW') {
      setQPendingMedia((prev) => [...prev, item]);
      toast.success(`Đã gắn hình vào ${MEDIA_SLOT_LABELS[item.slot]} (sẽ lưu cùng câu hỏi).`);
      return;
    }

    if (typeof editingQId === 'number' && currentExamId) {
      setUploadingMedia(true);
      try {
        await apiFetch(`/api/curriculum/questions/${editingQId}/media`, {
          method: 'POST',
          body: item,
        });
        await reloadQuestions(currentExamId);
        onSaved?.(currentExamId);
        toast.success(`Đã đính kèm hình vào ${MEDIA_SLOT_LABELS[item.slot]}!`);
      } catch (err) {
        toast.error(err instanceof ApiError ? err.message : 'Không thể tải hình minh họa lên.');
      } finally {
        setUploadingMedia(false);
      }
    }
  }

  async function handleUploadImageFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const file = fileList[0];
    if (!file.type.startsWith('image/')) {
      toast.error('Vui lòng chọn tệp ảnh PNG, JPG hoặc WebP.');
      return;
    }
    setUploadingMedia(true);
    try {
      const { dataUrl } = await compressImageFileToWebPDataUrl(file, 1200, 300 * 1024);
      await attachMediaItem({
        slot: mediaSlot,
        image_base64: dataUrl,
        caption: mediaCaption.trim() || undefined,
      });
      setMediaCaption('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể nén và tải ảnh lên.');
    } finally {
      setUploadingMedia(false);
    }
  }

  async function handlePasteInEditor(e: React.ClipboardEvent) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.type.startsWith('image/')) {
        const blob = item.getAsFile();
        if (!blob) continue;
        e.preventDefault();
        setUploadingMedia(true);
        try {
          const { dataUrl } = await compressImageFileToWebPDataUrl(blob, 1200, 300 * 1024);
          await attachMediaItem({
            slot: mediaSlot,
            image_base64: dataUrl,
            caption: mediaCaption.trim() || undefined,
          });
          setMediaCaption('');
        } catch (err) {
          toast.error(err instanceof Error ? err.message : 'Không thể dán ảnh từ clipboard.');
        } finally {
          setUploadingMedia(false);
        }
        return;
      }
    }
  }

  async function handleAddExternalUrl() {
    const clean = mediaExternalUrl.trim();
    if (!clean.startsWith('https://')) {
      toast.error('Liên kết ảnh ngoài phải bắt đầu bằng https://');
      return;
    }
    await attachMediaItem({
      slot: mediaSlot,
      external_url: clean,
      caption: mediaCaption.trim() || undefined,
    });
    setMediaExternalUrl('');
    setMediaCaption('');
  }

  async function handleRemoveMedia(mediaId: number | undefined, idx: number) {
    if (editingQId === 'NEW') {
      setQPendingMedia((prev) => prev.filter((_, i) => i !== idx));
      return;
    }
    if (!mediaId || mediaId <= 0 || !currentExamId) return;
    setUploadingMedia(true);
    try {
      await apiFetch(`/api/curriculum/media/${mediaId}`, { method: 'DELETE' });
      await reloadQuestions(currentExamId);
      onSaved?.(currentExamId);
      toast.success('Đã gỡ hình minh họa.');
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể xóa hình minh họa.');
    } finally {
      setUploadingMedia(false);
    }
  }

  function handleSelectFileForCrop(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const f = fileList[0];
    const isPdf = f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf');
    if (!isPdf && !f.type.startsWith('image/')) {
      toast.error('Công cụ cắt hình hỗ trợ ảnh (PNG/JPG/WebP) hoặc tệp PDF.');
      return;
    }
    setCropFiles([f]);
    setCropSourceType(isPdf ? 'PDF' : 'IMAGE');
    setCropOpen(true);
  }

  async function handleSaveQuestion(e: React.FormEvent) {
    e.preventDefault();
    if (!currentExamId) {
      toast.error('Hãy lưu thông tin bộ đề trước khi thêm câu hỏi.');
      return;
    }

    const parsedOptions =
      qType === 'TRUE_FALSE'
        ? ['Đúng', 'Sai']
        : qType === 'SHORT_ANSWER'
          ? null
          : qOptionsText
              .split('\n')
              .map((s) => s.trim())
              .filter(Boolean);

    if (qType === 'MCQ' && (!parsedOptions || parsedOptions.length < 2)) {
      toast.error('Câu trắc nghiệm cần ít nhất 2 phương án (mỗi phương án 1 dòng).');
      return;
    }

    setSavingQ(true);
    try {
      const payload = {
        question_type: qType,
        content: qContent.trim(),
        options_json: parsedOptions,
        correct_answer: qCorrect.trim(),
        explanation: qExplanation.trim() || null,
        skill_tag: qSkillTag.trim() || null,
      };

      if (editingQId === 'NEW') {
        await apiFetch(`/api/curriculum/exams/${currentExamId}/questions`, {
          method: 'POST',
          body: {
            ...payload,
            media_attachments: qPendingMedia,
          },
        });
        toast.success('Đã thêm câu hỏi mới!');
      } else if (typeof editingQId === 'number') {
        await apiFetch(`/api/curriculum/questions/${editingQId}`, {
          method: 'PUT',
          body: payload,
        });
        toast.success('Đã cập nhật câu hỏi!');
      }

      setEditingQId(null);
      setQPendingMedia([]);
      await reloadQuestions(currentExamId);
      onSaved?.(currentExamId);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể lưu câu hỏi.');
    } finally {
      setSavingQ(false);
    }
  }

  async function confirmDeleteQuestion() {
    if (!deleteTargetId || !currentExamId) return;
    setDeletingQ(true);
    try {
      await apiFetch(`/api/curriculum/questions/${deleteTargetId}`, { method: 'DELETE' });
      toast.success('Đã xóa câu hỏi khỏi bộ đề.');
      setDeleteTargetId(null);
      await reloadQuestions(currentExamId);
      onSaved?.(currentExamId);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể xóa câu hỏi.');
    } finally {
      setDeletingQ(false);
    }
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/55 p-3 backdrop-blur-sm sm:p-5">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">
              {currentExamId ? `Biên tập Bộ đề #${currentExamId}` : 'Tạo Bộ đề Luyện thi Mới'}
            </h2>
            <p className="text-xs text-slate-500">
              Hỗ trợ đủ 3 dạng câu hỏi GDPT 2018 (Trắc nghiệm, Đúng/Sai, Trả lời ngắn) và công thức
              toán LaTeX ($...$).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto p-6">
          {loading ? (
            <div className="py-12 text-center text-sm text-slate-500">Đang tải dữ liệu bộ đề...</div>
          ) : (
            <>
              {/* Exam Metadata Form */}
              <form
                onSubmit={(e) => void handleSaveMeta(e)}
                className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-4"
              >
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-bold text-slate-700">
                      Tiêu đề bộ đề *
                    </label>
                    <input
                      type="text"
                      required
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="VD: Đề kiểm tra Giữa kỳ 1 Toán 10 – Chuyên đề Hàm số"
                      className="kio-input font-semibold"
                    />
                  </div>

                  <div>
                    <label className="kio-label">Khối lớp &amp; Môn học</label>
                    <select
                      value={subjectGradeId}
                      onChange={(e) => setSubjectGradeId(Number(e.target.value))}
                      className="kio-input font-semibold"
                    >
                      {subjects.map((s) => (
                        <option key={s.id} value={s.id}>
                          Lớp {s.grade_level} – {s.subject_name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="kio-label">Kỳ thi</label>
                    <select
                      value={examCategory}
                      onChange={(e) =>
                        setExamCategory(
                          e.target.value as 'MIDTERM' | 'FINAL' | 'GRADE10' | 'THPTQG' | 'HSG'
                        )
                      }
                      className="kio-input font-semibold"
                    >
                      <option value="MIDTERM">Giữa học kỳ</option>
                      <option value="FINAL">Cuối học kỳ</option>
                      <option value="GRADE10">Ôn thi vào lớp 10</option>
                      <option value="THPTQG">Ôn thi Tốt nghiệp THPT</option>
                      <option value="HSG">Bồi dưỡng Học sinh giỏi</option>
                    </select>
                  </div>

                  <div>
                    <label className="kio-label">Thời lượng (phút)</label>
                    <input
                      type="number"
                      min={5}
                      max={180}
                      value={durationMinutes}
                      onChange={(e) => setDurationMinutes(Number(e.target.value))}
                      className="kio-input kio-num font-semibold"
                    />
                  </div>

                  {isAdminOrSchool && (
                    <div className="flex items-end gap-3">
                      <div className="flex-1">
                        <label className="kio-label">Gói yêu cầu</label>
                        <select
                          value={minPlanTier}
                          onChange={(e) =>
                            setMinPlanTier(e.target.value as 'FREE' | 'PLUS' | 'PRO')
                          }
                          className="kio-input font-semibold"
                        >
                          <option value="FREE">Miễn phí (FREE)</option>
                          <option value="PLUS">Plus</option>
                          <option value="PRO">Pro</option>
                        </select>
                      </div>
                      <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700">
                        <input
                          type="checkbox"
                          checked={isVerified}
                          onChange={(e) => setIsVerified(e.target.checked)}
                          className="h-4 w-4 rounded accent-indigo-600"
                        />
                        <span>Duyệt công khai</span>
                      </label>
                    </div>
                  )}
                </div>

                <div className="flex justify-end">
                  <button type="submit" disabled={savingMeta} className="kio-btn-primary">
                    <Save className="h-4 w-4" />
                    <span>
                      {savingMeta
                        ? 'Đang lưu...'
                        : currentExamId
                          ? 'Lưu thông tin bộ đề'
                          : 'Tạo bộ đề & Bắt đầu thêm câu hỏi'}
                    </span>
                  </button>
                </div>
              </form>

              {/* Questions Section */}
              {currentExamId && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-extrabold text-slate-900">
                      Danh sách Câu hỏi ({questions.length})
                    </h3>
                    <button
                      type="button"
                      onClick={startNewQuestion}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-emerald-700"
                    >
                      <Plus className="h-3.5 w-3.5" /> Thêm câu hỏi mới
                    </button>
                  </div>

                  {/* Inline Question Editor */}
                  {editingQId !== null && (
                    <form
                      onSubmit={(e) => void handleSaveQuestion(e)}
                      onPaste={(e) => void handlePasteInEditor(e)}
                      className="space-y-3 rounded-2xl border-2 border-indigo-200 bg-indigo-50/40 p-4"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-extrabold text-indigo-800">
                          {editingQId === 'NEW' ? 'Thêm câu hỏi mới' : `Chỉnh sửa Câu #${editingQId}`}
                        </span>
                        <button
                          type="button"
                          onClick={() => setPreviewLatex((v) => !v)}
                          className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11px] font-bold text-indigo-700 ring-1 ring-indigo-200"
                        >
                          <Eye className="h-3 w-3" /> {previewLatex ? 'Ẩn xem trước' : 'Xem trước LaTeX'}
                        </button>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-[11px] font-bold text-slate-700">
                            Dạng câu hỏi
                          </label>
                          <select
                            value={qType}
                            onChange={(e) => {
                              const next = e.target.value as 'MCQ' | 'TRUE_FALSE' | 'SHORT_ANSWER';
                              setQType(next);
                              if (next === 'TRUE_FALSE') setQCorrect('Đúng');
                            }}
                            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold"
                          >
                            <option value="MCQ">Trắc nghiệm (MCQ)</option>
                            <option value="TRUE_FALSE">Đúng / Sai (TRUE_FALSE)</option>
                            <option value="SHORT_ANSWER">Trả lời ngắn (SHORT_ANSWER)</option>
                          </select>
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-bold text-slate-700">
                            Thẻ kỹ năng / Chuyên đề
                          </label>
                          <input
                            type="text"
                            value={qSkillTag}
                            onChange={(e) => setQSkillTag(e.target.value)}
                            placeholder="VD: Tập xác định, Đạo hàm..."
                            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="mb-1 block text-[11px] font-bold text-slate-700">
                          Nội dung câu hỏi (hỗ trợ LaTeX $...$) *
                        </label>
                        <textarea
                          rows={3}
                          required
                          value={qContent}
                          onChange={(e) => setQContent(e.target.value)}
                          placeholder="VD: Tìm tập xác định của hàm số $y = \frac{1}{x - 2}$"
                          className="w-full rounded-xl border border-slate-300 bg-white p-3 text-xs"
                        />
                        {previewLatex && qContent && (
                          <div className="mt-2 rounded-xl border border-indigo-100 bg-white p-3 text-xs">
                            <RichContent content={qContent} />
                          </div>
                        )}
                      </div>

                      {qType === 'MCQ' && (
                        <div>
                          <label className="mb-1 block text-[11px] font-bold text-slate-700">
                            Các phương án (mỗi phương án 1 dòng) *
                          </label>
                          <textarea
                            rows={4}
                            value={qOptionsText}
                            onChange={(e) => setQOptionsText(e.target.value)}
                            className="w-full rounded-xl border border-slate-300 bg-white p-3 text-xs"
                          />
                        </div>
                      )}

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-[11px] font-bold text-slate-700">
                            Đáp án đúng *
                          </label>
                          {qType === 'TRUE_FALSE' ? (
                            <select
                              value={qCorrect}
                              onChange={(e) => setQCorrect(e.target.value)}
                              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold"
                            >
                              <option value="Đúng">Đúng</option>
                              <option value="Sai">Sai</option>
                            </select>
                          ) : (
                            <input
                              type="text"
                              required
                              value={qCorrect}
                              onChange={(e) => setQCorrect(e.target.value)}
                              placeholder="Khớp đúng 1 dòng phương án hoặc đáp án ngắn"
                              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
                            />
                          )}
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-bold text-slate-700">
                            Lời giải thích chi tiết
                          </label>
                          <input
                            type="text"
                            value={qExplanation}
                            onChange={(e) => setQExplanation(e.target.value)}
                            placeholder="Hướng dẫn giải ngắn gọn từng bước..."
                            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                          />
                        </div>
                      </div>

                      {/* Hình ảnh minh họa câu hỏi */}
                      <div className="space-y-3 rounded-2xl border border-sky-200 bg-white p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#1B3142]">
                            <ImageIcon className="h-4 w-4 text-sky-600" />
                            Hình ảnh minh họa (hình học, đồ thị, mạch điện...)
                          </span>
                          <span className="text-[11px] font-semibold text-slate-500">
                            Tự nén WebP &le; 300KB · Hỗ trợ dán nhanh Ctrl+V
                          </span>
                        </div>

                        <div className="grid gap-2 sm:grid-cols-3">
                          <select
                            value={mediaSlot}
                            onChange={(e) => setMediaSlot(e.target.value as QuestionMediaSlot)}
                            className="rounded-xl border border-slate-300 bg-slate-50 px-2.5 py-2 text-xs font-bold text-slate-800"
                          >
                            {(Object.keys(MEDIA_SLOT_LABELS) as QuestionMediaSlot[]).map((slot) => (
                              <option key={slot} value={slot}>
                                Gắn vào: {MEDIA_SLOT_LABELS[slot]}
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            value={mediaCaption}
                            onChange={(e) => setMediaCaption(e.target.value)}
                            placeholder="Chú thích hình (tùy chọn, VD: Hình 1)..."
                            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 sm:col-span-2"
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#1B3142] px-3 py-2 text-xs font-extrabold text-white hover:bg-slate-800">
                            <Upload className="h-3.5 w-3.5" />
                            <span>{uploadingMedia ? 'Đang tải...' : 'Tải ảnh lên'}</span>
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              disabled={uploadingMedia}
                              onChange={(e) => {
                                void handleUploadImageFiles(e.target.files);
                                e.target.value = '';
                              }}
                              className="hidden"
                            />
                          </label>

                          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400">
                            <Scissors className="h-3.5 w-3.5" />
                            <span>Cắt hình từ Ảnh / PDF</span>
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp,application/pdf,.pdf"
                              disabled={uploadingMedia}
                              onChange={(e) => {
                                handleSelectFileForCrop(e.target.files);
                                e.target.value = '';
                              }}
                              className="hidden"
                            />
                          </label>

                          <div className="flex min-w-[200px] flex-1 items-center gap-1.5">
                            <input
                              type="url"
                              value={mediaExternalUrl}
                              onChange={(e) => setMediaExternalUrl(e.target.value)}
                              placeholder="Hoặc dán link ảnh https://..."
                              className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-800"
                            />
                            <button
                              type="button"
                              disabled={uploadingMedia || !mediaExternalUrl.trim()}
                              onClick={() => void handleAddExternalUrl()}
                              className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-slate-300 bg-slate-100 px-2.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-200 disabled:opacity-50"
                            >
                              <Link2 className="h-3.5 w-3.5" /> Gắn link
                            </button>
                          </div>
                        </div>

                        {activeEditingMedia.length > 0 && (
                          <div className="grid gap-2.5 pt-1 sm:grid-cols-2">
                            {activeEditingMedia.map((m, mIdx) => {
                              const src = resolveMediaSrc(m);
                              return (
                                <div
                                  key={m.id || `${m.slot}-${mIdx}`}
                                  className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-2"
                                >
                                  <div className="flex h-14 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-white p-1">
                                    {src && (
                                      // eslint-disable-next-line @next/next/no-img-element
                                      <img
                                        src={src}
                                        alt={m.caption || MEDIA_SLOT_LABELS[m.slot]}
                                        className="max-h-full max-w-full object-contain"
                                      />
                                    )}
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <span className="inline-block rounded-md bg-sky-100 px-2 py-0.5 text-[10px] font-extrabold text-sky-900">
                                      {MEDIA_SLOT_LABELS[m.slot]}
                                    </span>
                                    <div className="mt-0.5 truncate text-[11px] font-semibold text-slate-600">
                                      {m.caption || 'Không có chú thích'}
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    disabled={uploadingMedia}
                                    onClick={() => void handleRemoveMedia(m.id, mIdx)}
                                    className="rounded-lg bg-rose-50 p-1.5 text-rose-600 hover:bg-rose-100"
                                    title="Gỡ hình ảnh"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingQId(null);
                            setQPendingMedia([]);
                          }}
                          className="rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-bold text-slate-600"
                        >
                          Hủy
                        </button>
                        <button
                          type="submit"
                          disabled={savingQ || uploadingMedia}
                          className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-4 py-1.5 text-xs font-extrabold text-white hover:bg-indigo-700 disabled:opacity-60"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>{savingQ ? 'Đang lưu...' : 'Lưu câu hỏi'}</span>
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Question Cards */}
                  <div className="space-y-3">
                    {questions.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-slate-300 py-8 text-center text-xs text-slate-500">
                        Bộ đề chưa có câu hỏi nào. Bấm &ldquo;Thêm câu hỏi mới&rdquo; để bắt đầu.
                      </div>
                    ) : (
                      questions.map((q, idx) => (
                        <div
                          key={q.id}
                          className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="rounded-lg bg-indigo-100 px-2 py-0.5 text-[10px] font-extrabold text-indigo-800">
                                  Câu {idx + 1} · {q.question_type}
                                </span>
                                {q.skill_tag && (
                                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                                    {q.skill_tag}
                                  </span>
                                )}
                                {q.media && q.media.length > 0 && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-extrabold text-sky-900">
                                    <ImageIcon className="h-3 w-3" /> {q.media.length} hình
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-slate-900">
                                <RichContent content={q.content} />
                              </div>
                              <QuestionMediaGallery media={q.media} slot="QUESTION" compact />
                              {Array.isArray(q.options_json) && q.options_json.length > 0 && (
                                <div className="grid gap-1 pt-1 sm:grid-cols-2">
                                  {q.options_json.map((opt, oi) => {
                                    const optSlots: QuestionMediaSlot[] = [
                                      'OPTION_A',
                                      'OPTION_B',
                                      'OPTION_C',
                                      'OPTION_D',
                                    ];
                                    return (
                                      <div
                                        key={oi}
                                        className={`space-y-1 rounded-lg px-2.5 py-1 text-[11px] ${
                                          opt === q.correct_answer
                                            ? 'bg-emerald-50 font-bold text-emerald-800 ring-1 ring-emerald-200'
                                            : 'bg-slate-50 text-slate-600'
                                        }`}
                                      >
                                        <div className="flex items-start gap-1.5">
                                          <span className="font-extrabold">
                                            {String.fromCharCode(65 + oi)}.
                                          </span>
                                          <RichContent content={opt} inline />
                                        </div>
                                        {oi < optSlots.length && (
                                          <QuestionMediaGallery
                                            media={q.media}
                                            slot={optSlots[oi]}
                                            compact
                                          />
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                              <div className="flex flex-wrap items-center gap-1 text-[11px] font-bold text-emerald-700">
                                <span>Đáp án đúng:</span>
                                <RichContent content={q.correct_answer} inline />
                              </div>
                              {q.explanation && (
                                <div className="text-[11px] text-slate-600">
                                  <span className="font-bold">Lời giải: </span>
                                  <RichContent content={q.explanation} inline />
                                </div>
                              )}
                              <QuestionMediaGallery media={q.media} slot="EXPLANATION" compact />
                            </div>

                            <div className="flex shrink-0 gap-1.5">
                              <button
                                type="button"
                                onClick={() => startEditQuestion(q)}
                                className="rounded-xl bg-slate-100 p-2 text-slate-700 hover:bg-indigo-100 hover:text-indigo-700"
                                title="Sửa câu hỏi"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTargetId(q.id)}
                                className="rounded-xl bg-rose-50 p-2 text-rose-600 hover:bg-rose-100"
                                title="Xóa câu hỏi"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <ImageCropperModal
        open={cropOpen}
        sourceType={cropSourceType}
        files={cropFiles}
        defaultSlot={mediaSlot}
        defaultCaption={mediaCaption}
        onConfirm={(res) => {
          setCropOpen(false);
          void attachMediaItem({
            slot: res.slot,
            image_base64: res.image_base64,
            caption: res.caption || undefined,
          });
        }}
        onClose={() => setCropOpen(false)}
      />

      <ConfirmModal
        open={deleteTargetId !== null}
        title="Xóa câu hỏi khỏi bộ đề"
        description="Bạn có chắc chắn muốn xóa câu hỏi này không? Hành động này không thể hoàn tác."
        confirmText="Xóa câu hỏi"
        variant="danger"
        loading={deletingQ}
        onConfirm={() => void confirmDeleteQuestion()}
        onCancel={() => setDeleteTargetId(null)}
      />
    </div>
  );
}
