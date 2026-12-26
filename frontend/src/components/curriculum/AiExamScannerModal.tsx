'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileText,
  Image as ImageIcon,
  Loader2,
  Plus,
  Scissors,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch, ApiError, getToken } from '@/lib/api';
import RichContent from '@/components/RichContent';
import { useToast } from '@/components/ui/ToastProvider';
import ImageCropperModal, { type DocxExtractedImageRef } from './ImageCropperModal';
import QuestionMediaGallery, {
  MEDIA_SLOT_LABELS,
  type QuestionMediaItem,
  type QuestionMediaSlot,
} from './QuestionMediaGallery';

interface SubjectGradeOption {
  id: number;
  grade_level: number;
  subject_code: string;
  subject_name: string;
}

interface DraftMediaAttachment {
  slot: QuestionMediaSlot;
  image_base64: string;
  caption?: string;
}

interface ScannedQuestion {
  question_type: 'MCQ' | 'TRUE_FALSE' | 'SHORT_ANSWER';
  content: string;
  options: string[];
  correct_answer: string;
  explanation: string;
  skill_tag: string;
  ai_solved?: boolean;
  needs_image?: boolean;
  image_hint?: string | null;
  source_page_number?: number;
  media_attachments?: DraftMediaAttachment[];
}

interface InspectResult {
  source_format: 'IMAGE' | 'PDF' | 'DOCX' | 'TEXT';
  total_pages: number;
  default_range: { from: number; to: number };
  max_pages_per_scan: number;
  pages_per_credit: number;
  credits_required: number;
  remaining_credits_today: number;
  used_today: number;
  daily_limit: number;
  plan_code: string;
  docx_image_count: number;
  extracted_docx_images: DocxExtractedImageRef[];
}

interface AiExamScannerModalProps {
  open: boolean;
  isAdminOrSchool?: boolean;
  onClose: () => void;
  onCreated?: (examId: number) => void;
}

async function compressImageIfNeeded(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.size <= 900 * 1024) {
    return file;
  }
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const maxDim = 1600;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const ratio = Math.min(maxDim / width, maxDim / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx?.drawImage(img, 0, 0, width, height);
      URL.revokeObjectURL(url);
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            resolve(file);
            return;
          }
          resolve(new File([blob], file.name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg' }));
        },
        'image/jpeg',
        0.85
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}

export default function AiExamScannerModal({
  open,
  isAdminOrSchool = false,
  onClose,
  onCreated,
}: AiExamScannerModalProps) {
  const toast = useToast();
  const [step, setStep] = useState<'UPLOAD' | 'REVIEW' | 'DONE'>('UPLOAD');
  const [subjects, setSubjects] = useState<SubjectGradeOption[]>([]);

  // Step 1 state
  const [files, setFiles] = useState<File[]>([]);
  const [filePreviews, setFilePreviews] = useState<Array<{ file: File; url: string | null }>>([]);
  const [rawText, setRawText] = useState('');
  const [hintGrade, setHintGrade] = useState<number>(10);
  const [hintSubject, setHintSubject] = useState('TOAN');
  const [hintTitle, setHintTitle] = useState('');

  // Inspect & Page Picker state
  const [inspecting, setInspecting] = useState(false);
  const [inspectInfo, setInspectInfo] = useState<InspectResult | null>(null);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [pageFrom, setPageFrom] = useState<number>(1);
  const [pageTo, setPageTo] = useState<number>(4);
  const [scanning, setScanning] = useState(false);
  const [scanSummaryNote, setScanSummaryNote] = useState<string | null>(null);
  const [docxImages, setDocxImages] = useState<DocxExtractedImageRef[]>([]);

  // Step 2 state
  const [title, setTitle] = useState('');
  const [subjectGradeId, setSubjectGradeId] = useState<number>(17);
  const [examCategory, setExamCategory] = useState<
    'MIDTERM' | 'FINAL' | 'GRADE10' | 'THPTQG' | 'HSG'
  >('MIDTERM');
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [questions, setQuestions] = useState<ScannedQuestion[]>([]);
  const [saving, setSaving] = useState(false);

  // Cropper & DOCX Image Tray state
  const [cropTargetIdx, setCropTargetIdx] = useState<number | null>(null);
  const [cropInitialPage, setCropInitialPage] = useState<number>(1);
  const [cropSourceOverride, setCropSourceOverride] = useState<'IMAGE' | 'PDF' | 'DOCX' | null>(
    null
  );
  const [docxTrayTargetIdx, setDocxTrayTargetIdx] = useState<number | null>(null);

  // Step 3 state
  const [createdExamId, setCreatedExamId] = useState<number | null>(null);

  useEffect(() => {
    const mapped = files.map((file) => ({
      file,
      url: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
    }));
    setFilePreviews(mapped);
    return () => {
      mapped.forEach((m) => {
        if (m.url) URL.revokeObjectURL(m.url);
      });
    };
  }, [files]);

  useEffect(() => {
    if (!open) return;
    setStep('UPLOAD');
    setFiles([]);
    setRawText('');
    setHintTitle('');
    setInspectInfo(null);
    setInspectError(null);
    setPageFrom(1);
    setPageTo(4);
    setScanSummaryNote(null);
    setDocxImages([]);
    setQuestions([]);
    setCreatedExamId(null);
    setCropTargetIdx(null);
    setDocxTrayTargetIdx(null);

    void apiFetch<{ subjects: SubjectGradeOption[] }>('/api/curriculum/subjects')
      .then((res) => setSubjects(res.subjects || []))
      .catch(() => {});
  }, [open]);

  async function runInspect(nextFiles: File[], nextText: string) {
    if (nextFiles.length === 0 && nextText.trim().length < 15) {
      setInspectInfo(null);
      setInspectError(null);
      return;
    }
    setInspecting(true);
    setInspectError(null);
    try {
      const formData = new FormData();
      for (const f of nextFiles) {
        formData.append('files', f);
      }
      if (nextText.trim()) formData.append('raw_text', nextText.trim());

      const base = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5001').replace(/\/+$/, '');
      const token = getToken();
      const resp = await fetch(`${base}/api/curriculum/exams/ai-scan/inspect`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData,
      });
      const data = await resp.json();
      if (!resp.ok) {
        setInspectInfo(null);
        setInspectError(data.error || 'Không thể kiểm tra tệp tài liệu.');
        return;
      }
      const info = data as InspectResult;
      setInspectInfo(info);
      setPageFrom(info.default_range.from);
      setPageTo(info.default_range.to);
      if (Array.isArray(info.extracted_docx_images)) {
        setDocxImages(info.extracted_docx_images);
      }
    } catch {
      setInspectError('Không thể phân tích số trang tài liệu.');
    } finally {
      setInspecting(false);
    }
  }

  function handleFilePick(selected: FileList | null) {
    if (!selected || selected.length === 0) return;
    const incoming = Array.from(selected);

    // Chặn mềm .doc cũ ngay tại trình duyệt (backend cũng kiểm tra lại)
    const legacyDoc = incoming.find(
      (f) => f.name.toLowerCase().endsWith('.doc') && !f.name.toLowerCase().endsWith('.docx')
    );
    if (legacyDoc) {
      const msg =
        'Định dạng Word cũ (.doc) chưa được hỗ trợ. Hãy mở trong Word/Google Docs và chọn "Lưu dưới dạng .docx" hoặc .pdf rồi tải lại.';
      setInspectError(msg);
      toast.warning(msg);
      return;
    }

    const isSingleDoc = incoming.some((f) => /\.(pdf|docx)$/i.test(f.name));
    const nextFiles = isSingleDoc
      ? [incoming.find((f) => /\.(pdf|docx)$/i.test(f.name))!]
      : [...files.filter((f) => f.type.startsWith('image/')), ...incoming].slice(0, 12);

    setFiles(nextFiles);
    void runInspect(nextFiles, rawText);
  }

  const selectedPagesCount = Math.max(1, pageTo - pageFrom + 1);
  const liveCreditsRequired = Math.ceil(selectedPagesCount / 4);
  const pageLimitExceeded = selectedPagesCount > 12;
  const quotaExceeded =
    inspectInfo !== null && liveCreditsRequired > inspectInfo.remaining_credits_today;

  async function handleScan(e: React.FormEvent) {
    e.preventDefault();
    if (files.length === 0 && rawText.trim().length < 15) {
      toast.error(
        'Vui lòng tải lên Ảnh, PDF, Word (.docx) hoặc dán nội dung đề (tối thiểu 15 ký tự).'
      );
      return;
    }
    if (pageLimitExceeded) {
      toast.error('Tối đa 12 trang (3 lượt AI) mỗi lần quét. Vui lòng thu hẹp khoảng trang.');
      return;
    }

    setScanning(true);
    try {
      const formData = new FormData();
      for (const f of files) {
        const processed = await compressImageIfNeeded(f);
        formData.append('files', processed);
      }
      if (rawText.trim()) formData.append('raw_text', rawText.trim());
      formData.append('grade_level', String(hintGrade));
      formData.append('subject_code', hintSubject);
      if (hintTitle.trim()) formData.append('title', hintTitle.trim());
      formData.append('page_from', String(pageFrom));
      formData.append('page_to', String(pageTo));

      const base = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5001').replace(/\/+$/, '');
      const token = getToken();
      const resp = await fetch(`${base}/api/curriculum/exams/ai-scan`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData,
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Không thể quét đề thi lúc này.');
      }

      const draft = data.draft;
      setTitle(draft.title || hintTitle || `Đề luyện tập lớp ${hintGrade}`);
      setSubjectGradeId(Number(draft.suggested_subject_grade_id || subjects[0]?.id || 17));
      setExamCategory(draft.exam_category || 'MIDTERM');
      setDurationMinutes(Number(draft.duration_minutes || 45));
      setQuestions(
        (draft.questions || []).map((q: ScannedQuestion) => ({
          ...q,
          media_attachments: [],
        }))
      );
      if (Array.isArray(data.extracted_docx_images)) {
        setDocxImages(data.extracted_docx_images);
      }
      setScanSummaryNote(
        `Đã quét trang ${pageFrom}–${pageTo} (${data.batches_total || 1} lô) · Tiêu thụ ${data.credits_consumed ?? 0} lượt AI · Còn lại ${data.remaining_credits_today ?? 0}/${data.daily_limit ?? 0} lượt hôm nay.`
      );
      setStep('REVIEW');
      toast.success(data.message || `Đã tách thành công ${draft.questions?.length || 0} câu hỏi!`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể phân tích đề thi.');
    } finally {
      setScanning(false);
    }
  }

  function updateQuestion(idx: number, patch: Partial<ScannedQuestion>) {
    setQuestions((prev) => prev.map((q, i) => (i === idx ? { ...q, ...patch } : q)));
  }

  function attachMediaToQuestion(idx: number, media: DraftMediaAttachment) {
    setQuestions((prev) =>
      prev.map((q, i) => {
        if (i !== idx) return q;
        const current = q.media_attachments || [];
        const sameSlotCount = current.filter((m) => m.slot === media.slot).length;
        if (sameSlotCount >= 2) {
          toast.warning(`Vị trí ${MEDIA_SLOT_LABELS[media.slot]} đã đạt tối đa 2 ảnh.`);
          return q;
        }
        return {
          ...q,
          media_attachments: [...current, media],
        };
      })
    );
  }

  function removeMediaFromQuestion(qIdx: number, mediaIdx: number) {
    setQuestions((prev) =>
      prev.map((q, i) => {
        if (i !== qIdx) return q;
        return {
          ...q,
          media_attachments: (q.media_attachments || []).filter((_, mi) => mi !== mediaIdx),
        };
      })
    );
  }

  function removeQuestion(idx: number) {
    setQuestions((prev) => prev.filter((_, i) => i !== idx));
  }

  function addBlankQuestion() {
    setQuestions((prev) => [
      ...prev,
      {
        question_type: 'MCQ',
        content: 'Nội dung câu hỏi mới...',
        options: ['Phương án A', 'Phương án B', 'Phương án C', 'Phương án D'],
        correct_answer: 'Phương án A',
        explanation: '',
        skill_tag: 'Bổ sung',
        media_attachments: [],
      },
    ]);
  }

  async function handleSaveExam() {
    if (questions.length === 0) {
      toast.error('Cần có ít nhất 1 câu hỏi để lưu bộ đề.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch<{ message: string; exam_id: number; media_count?: number }>(
        '/api/curriculum/exams/from-scan',
        {
          method: 'POST',
          body: {
            subject_grade_id: subjectGradeId,
            title: title.trim() || `Đề luyện tập lớp ${hintGrade}`,
            exam_category: examCategory,
            duration_minutes: durationMinutes,
            is_verified: isAdminOrSchool,
            questions: questions.map((q) => ({
              question_type: q.question_type,
              content: q.content.trim(),
              options_json: q.question_type === 'SHORT_ANSWER' ? null : q.options,
              correct_answer: q.correct_answer.trim(),
              explanation: q.explanation.trim() || null,
              skill_tag: q.skill_tag.trim() || null,
              media_attachments: q.media_attachments || [],
            })),
          },
        }
      );
      setCreatedExamId(res.exam_id);
      setStep('DONE');
      toast.success(res.message);
      onCreated?.(res.exam_id);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể lưu bộ đề vừa quét.');
    } finally {
      setSaving(false);
    }
  }

  const canOpenCropper =
    files.length > 0 &&
    (inspectInfo?.source_format === 'PDF' ||
      inspectInfo?.source_format === 'IMAGE' ||
      docxImages.length > 0);

  const effectiveCropSource: 'IMAGE' | 'PDF' | 'DOCX' =
    cropSourceOverride ||
    (inspectInfo?.source_format === 'PDF'
      ? 'PDF'
      : inspectInfo?.source_format === 'DOCX'
        ? 'DOCX'
        : 'IMAGE');

  if (!open) return null;

  return (
    <>
      <div className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-900/55 p-3 backdrop-blur-sm sm:p-5">
        <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-slate-100 bg-gradient-to-r from-indigo-50 to-sky-50 px-6 py-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#1B3142] text-white">
                <Sparkles className="h-5 w-5 text-amber-400" />
              </div>
              <div>
                <h2 className="text-base font-extrabold text-slate-900 sm:text-lg">
                  AI Quét Đề Thi (Ảnh, PDF &amp; Word .docx)
                </h2>
                <p className="text-xs text-slate-600">
                  Quy đổi minh bạch 4 trang = 1 lượt (tối đa 12 trang = 3 lượt) · Hỗ trợ kéo cắt
                  hình vẽ trực tiếp.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl p-1.5 text-slate-400 hover:bg-white hover:text-slate-700"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-6">
            {step === 'UPLOAD' && (
              <form onSubmit={(e) => void handleScan(e)} className="space-y-5">
                <div className="grid gap-3.5 sm:grid-cols-3">
                  <div>
                    <label className="kio-label">Khối lớp</label>
                    <select
                      value={hintGrade}
                      onChange={(e) => setHintGrade(Number(e.target.value))}
                      className="kio-input font-semibold"
                    >
                      {[6, 7, 8, 9, 10, 11, 12].map((g) => (
                        <option key={g} value={g}>
                          Lớp {g}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="kio-label">Môn học</label>
                    <select
                      value={hintSubject}
                      onChange={(e) => setHintSubject(e.target.value)}
                      className="kio-input font-semibold"
                    >
                      <option value="TOAN">Toán học</option>
                      <option value="VAN">Ngữ văn</option>
                      <option value="ANH">Tiếng Anh</option>
                      <option value="LY">Vật lí</option>
                      <option value="HOA">Hóa học</option>
                      <option value="SINH">Sinh học</option>
                      <option value="SU">Lịch sử</option>
                      <option value="DIA">Địa lí</option>
                      <option value="KHTN">Khoa học tự nhiên</option>
                    </select>
                  </div>
                  <div>
                    <label className="kio-label">Tên đề (tùy chọn)</label>
                    <input
                      type="text"
                      value={hintTitle}
                      onChange={(e) => setHintTitle(e.target.value)}
                      placeholder="VD: Đề kiểm tra Giữa kỳ 1 Toán 10"
                      className="kio-input"
                    />
                  </div>
                </div>

                {/* Dropzone hỗ trợ Ảnh (tối đa 12), PDF, Word (.docx) */}
                <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-sky-300 bg-sky-50/50 p-6 text-center transition hover:border-sky-500 hover:bg-sky-50">
                  <Upload className="h-7 w-7 text-sky-600" />
                  <div className="mt-2 text-sm font-extrabold text-slate-900">
                    Chọn Ảnh chụp (tối đa 12 ảnh), tệp PDF (.pdf) hoặc Word (.docx)
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    Tự động bảo toàn công thức Toán Word OMML &amp; bóc sẵn ảnh minh họa từ tệp
                    .docx (tổng &le; 15MB).
                  </p>
                  <input
                    type="file"
                    multiple
                    accept="image/jpeg,image/png,image/webp,application/pdf,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                    className="hidden"
                    onChange={(e) => handleFilePick(e.target.files)}
                  />
                </label>

                {filePreviews.length > 0 && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                      <span>Đã chọn {filePreviews.length} tệp</span>
                      <button
                        type="button"
                        onClick={() => {
                          setFiles([]);
                          setInspectInfo(null);
                          setInspectError(null);
                          setDocxImages([]);
                        }}
                        className="inline-flex items-center gap-1 font-extrabold text-rose-600 hover:text-rose-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Xóa tệp
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {filePreviews.map((fp, i) => (
                        <div
                          key={`${fp.file.name}-${i}`}
                          className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-800"
                        >
                          {fp.url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={fp.url}
                              alt={fp.file.name}
                              className="h-7 w-7 rounded object-cover"
                            />
                          ) : (
                            <FileText className="h-4 w-4 text-sky-600" />
                          )}
                          <span className="max-w-[180px] truncate">{fp.file.name}</span>
                          <span className="text-[10px] text-slate-500">
                            {(fp.file.size / 1024).toFixed(0)}KB
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Ô dán văn bản tùy chọn */}
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-xs font-bold text-slate-700">
                      Hoặc dán trực tiếp nội dung văn bản đề thi
                    </label>
                    {rawText.trim().length >= 15 && files.length === 0 && (
                      <button
                        type="button"
                        onClick={() => void runInspect([], rawText)}
                        className="text-[11px] font-extrabold text-sky-700 hover:underline"
                      >
                        Kiểm tra số trang &amp; lượt AI
                      </button>
                    )}
                  </div>
                  <textarea
                    rows={4}
                    value={rawText}
                    onChange={(e) => setRawText(e.target.value)}
                    placeholder="Dán nội dung đề thi có sẵn tại đây nếu không tải tệp..."
                    className="w-full rounded-2xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-sky-500 focus:outline-none"
                  />
                </div>

                {/* Khối Kiểm tra trang & Chọn khoảng trang minh bạch (0 lượt AI) */}
                {inspecting && (
                  <div className="flex items-center gap-2 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs font-bold text-sky-900">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Đang đếm số trang tài liệu &amp; kiểm tra hạn mức AI...</span>
                  </div>
                )}

                {inspectError && (
                  <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-800">
                    {inspectError}
                  </div>
                )}

                {inspectInfo && (
                  <div className="space-y-3 rounded-2xl border-2 border-sky-200 bg-sky-50/60 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-extrabold text-slate-900">
                        📄 Tài liệu{' '}
                        <span className="text-sky-700">{inspectInfo.source_format}</span> có{' '}
                        <span className="text-base text-indigo-700">
                          {inspectInfo.total_pages} trang
                        </span>{' '}
                        • Quy đổi: 4 trang = 1 lượt (tối đa 12 trang = 3 lượt)
                      </div>
                      {inspectInfo.docx_image_count > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-800">
                          <ImageIcon className="h-3.5 w-3.5" />
                          Tìm thấy {inspectInfo.docx_image_count} ảnh gốc trong Word
                        </span>
                      )}
                    </div>

                    {/* Bộ chọn khoảng trang (Page Picker) */}
                    {inspectInfo.total_pages > 1 && (
                      <div className="flex flex-wrap items-center gap-2.5">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                          <span>Từ trang</span>
                          <input
                            type="number"
                            min={1}
                            max={inspectInfo.total_pages}
                            value={pageFrom}
                            onChange={(e) => {
                              const v = Math.max(
                                1,
                                Math.min(inspectInfo.total_pages, Number(e.target.value) || 1)
                              );
                              setPageFrom(v);
                              if (pageTo < v) setPageTo(v);
                            }}
                            className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1 text-center font-mono font-extrabold text-slate-900"
                          />
                          <span>đến</span>
                          <input
                            type="number"
                            min={pageFrom}
                            max={inspectInfo.total_pages}
                            value={pageTo}
                            onChange={(e) => {
                              const v = Math.max(
                                pageFrom,
                                Math.min(inspectInfo.total_pages, Number(e.target.value) || pageFrom)
                              );
                              setPageTo(v);
                            }}
                            className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1 text-center font-mono font-extrabold text-slate-900"
                          />
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          {[
                            { label: 'Trang 1–4 (1 lượt)', to: Math.min(4, inspectInfo.total_pages) },
                            ...(inspectInfo.total_pages > 4
                              ? [
                                  {
                                    label: `Trang 1–${Math.min(8, inspectInfo.total_pages)} (2 lượt)`,
                                    to: Math.min(8, inspectInfo.total_pages),
                                  },
                                ]
                              : []),
                            ...(inspectInfo.total_pages > 8
                              ? [
                                  {
                                    label: `Trang 1–${Math.min(12, inspectInfo.total_pages)} (3 lượt)`,
                                    to: Math.min(12, inspectInfo.total_pages),
                                  },
                                ]
                              : []),
                          ].map((preset) => (
                            <button
                              key={preset.label}
                              type="button"
                              onClick={() => {
                                setPageFrom(1);
                                setPageTo(preset.to);
                              }}
                              className="rounded-lg border border-sky-300 bg-white px-2.5 py-1 text-[11px] font-extrabold text-sky-900 hover:bg-sky-100"
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Báo cáo số lượt sẽ tiêu thụ */}
                    <div
                      className={`rounded-xl px-3.5 py-2.5 text-xs font-extrabold ${
                        pageLimitExceeded || quotaExceeded
                          ? 'border border-rose-300 bg-rose-50 text-rose-800'
                          : 'border border-emerald-200 bg-white text-slate-900'
                      }`}
                    >
                      {pageLimitExceeded ? (
                        <span>
                          ⚠️ Đang chọn {selectedPagesCount} trang (vượt trần 12 trang/lần). Hãy chọn
                          khoảng tối đa 12 trang!
                        </span>
                      ) : quotaExceeded ? (
                        <span>
                          ⚠️ Quét {selectedPagesCount} trang cần {liveCreditsRequired} lượt AI, nhưng
                          bạn chỉ còn {inspectInfo.remaining_credits_today}/{inspectInfo.daily_limit}{' '}
                          lượt hôm nay. Hãy thu hẹp xuống 1–4 trang (1 lượt) hoặc nâng cấp gói.
                        </span>
                      ) : (
                        <span>
                          ⚡ Sẽ tiêu thụ{' '}
                          <strong className="text-indigo-700">{liveCreditsRequired} lượt AI</strong>{' '}
                          cho {selectedPagesCount} trang (Bạn còn{' '}
                          <strong className="text-emerald-700">
                            {inspectInfo.remaining_credits_today}/{inspectInfo.daily_limit}
                          </strong>{' '}
                          lượt hôm nay · Nếu AI lỗi sẽ hoàn lại 0 lượt).
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {scanning && (
                  <div className="flex items-center gap-3 rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-xs font-extrabold text-indigo-900">
                    <Loader2 className="h-5 w-5 animate-spin text-indigo-600" />
                    <span>
                      Đang quét đề theo lô 4 trang/lượt ({liveCreditsRequired} lô) &amp; chuẩn hóa
                      công thức Toán/Lý/Hóa LaTeX... Vui lòng giữ cửa sổ mở.
                    </span>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-4">
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-extrabold text-slate-700 hover:bg-slate-100"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={scanning || pageLimitExceeded || quotaExceeded}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#3B7A14] px-6 py-2.5 text-sm font-extrabold text-white shadow-sm hover:bg-emerald-800 disabled:opacity-50"
                  >
                    {scanning ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Đang phân tích...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-4 w-4" />
                        <span>
                          Bắt đầu quét AI ({liveCreditsRequired} lượt)
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}

            {/* BƯỚC 2: RÀ SOÁT CÂU HỎI & GẮN/CẮT HÌNH MINH HỌA */}
            {step === 'REVIEW' && (
              <div className="space-y-5">
                {scanSummaryNote && (
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-extrabold text-emerald-900">
                    ✅ {scanSummaryNote}
                  </div>
                )}

                {/* Thông tin bộ đề */}
                <div className="grid gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-3">
                  <div className="sm:col-span-3">
                    <label className="mb-1 block text-xs font-bold text-slate-700">
                      Tiêu đề bộ đề
                    </label>
                    <input
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-bold text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-bold text-slate-700">
                      Môn học &amp; Lớp
                    </label>
                    <select
                      value={subjectGradeId}
                      onChange={(e) => setSubjectGradeId(Number(e.target.value))}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900"
                    >
                      {subjects.map((s) => (
                        <option key={s.id} value={s.id}>
                          Lớp {s.grade_level} – {s.subject_name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-bold text-slate-700">Kỳ thi</label>
                    <select
                      value={examCategory}
                      onChange={(e) =>
                        setExamCategory(
                          e.target.value as 'MIDTERM' | 'FINAL' | 'GRADE10' | 'THPTQG' | 'HSG'
                        )
                      }
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900"
                    >
                      <option value="MIDTERM">Giữa kỳ</option>
                      <option value="FINAL">Cuối kỳ</option>
                      <option value="GRADE10">Ôn thi vào 10</option>
                      <option value="THPTQG">Ôn thi THPTQG</option>
                      <option value="HSG">Học sinh giỏi</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-bold text-slate-700">
                      Thời lượng (phút)
                    </label>
                    <input
                      type="number"
                      min={5}
                      max={180}
                      value={durationMinutes}
                      onChange={(e) => setDurationMinutes(Number(e.target.value) || 45)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-extrabold text-slate-900"
                    />
                  </div>
                </div>

                {/* Danh sách câu hỏi tách được */}
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-extrabold text-slate-900">
                    Danh sách câu hỏi ({questions.length} câu)
                  </h3>
                  <button
                    type="button"
                    onClick={addBlankQuestion}
                    className="inline-flex items-center gap-1 rounded-xl bg-sky-100 px-3 py-1.5 text-xs font-extrabold text-sky-900 hover:bg-sky-200"
                  >
                    <Plus className="h-3.5 w-3.5" /> Thêm câu hỏi
                  </button>
                </div>

                <div className="space-y-4">
                  {questions.map((q, idx) => (
                    <div
                      key={idx}
                      className={`space-y-3 rounded-2xl border p-4 ${
                        q.needs_image && (!q.media_attachments || q.media_attachments.length === 0)
                          ? 'border-amber-300 bg-amber-50/40'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-lg bg-[#1B3142] px-2.5 py-0.5 text-xs font-extrabold text-white">
                            Câu {idx + 1}
                          </span>
                          <select
                            value={q.question_type}
                            onChange={(e) =>
                              updateQuestion(idx, {
                                question_type: e.target.value as
                                  | 'MCQ'
                                  | 'TRUE_FALSE'
                                  | 'SHORT_ANSWER',
                              })
                            }
                            className="rounded-lg border border-slate-300 bg-white px-2 py-0.5 text-xs font-bold text-slate-800"
                          >
                            <option value="MCQ">Trắc nghiệm</option>
                            <option value="TRUE_FALSE">Đúng / Sai</option>
                            <option value="SHORT_ANSWER">Trả lời ngắn</option>
                          </select>
                          {q.source_page_number && (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                              Trang {q.source_page_number}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {canOpenCropper && (
                            <button
                              type="button"
                              onClick={() => {
                                setCropTargetIdx(idx);
                                setCropSourceOverride(null);
                                setCropInitialPage(q.source_page_number || 1);
                              }}
                              className="inline-flex items-center gap-1 rounded-xl bg-amber-500 px-2.5 py-1.5 text-[11px] font-extrabold text-slate-950 shadow-sm hover:bg-amber-600"
                            >
                              <Scissors className="h-3.5 w-3.5" />
                              Cắt hình từ Trang {q.source_page_number || 1}
                            </button>
                          )}

                          {docxImages.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setDocxTrayTargetIdx((cur) => (cur === idx ? null : idx))
                              }
                              className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-2.5 py-1.5 text-[11px] font-extrabold text-white shadow-sm hover:bg-emerald-700"
                            >
                              <ImageIcon className="h-3.5 w-3.5" />
                              Chọn ảnh từ Word ({docxImages.length})
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => removeQuestion(idx)}
                            className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-50"
                            title="Xóa câu hỏi"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      {/* Cảnh báo câu cần hình minh họa */}
                      {q.needs_image && (!q.media_attachments || q.media_attachments.length === 0) && (
                        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-100/70 px-3 py-2 text-xs font-extrabold text-amber-950">
                          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
                          <span>
                            Câu này cần hình minh họa (Trang {q.source_page_number || 1})
                            {q.image_hint ? `: ${q.image_hint}` : ''}
                          </span>
                        </div>
                      )}

                      {/* Khay chọn ảnh có sẵn từ file Word (.docx) */}
                      {docxTrayTargetIdx === idx && docxImages.length > 0 && (
                        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3">
                          <div className="mb-2 flex items-center justify-between text-xs font-extrabold text-emerald-950">
                            <span>Bấm 1 chạm để gắn ảnh tách từ Word vào Câu {idx + 1}:</span>
                            <button
                              type="button"
                              onClick={() => setDocxTrayTargetIdx(null)}
                              className="text-slate-500 hover:text-slate-900"
                            >
                              Đóng
                            </button>
                          </div>
                          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                            {docxImages.map((img) => (
                              <div
                                key={img.media_index}
                                className="flex flex-col items-center gap-1 rounded-xl border border-emerald-200 bg-white p-2"
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={img.data_url}
                                  alt={img.file_name}
                                  className="h-16 w-full rounded object-contain"
                                />
                                <div className="flex w-full gap-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      attachMediaToQuestion(idx, {
                                        slot: 'QUESTION',
                                        image_base64: img.data_url,
                                        caption: q.image_hint || `Hình ${img.media_index}`,
                                      });
                                      setDocxTrayTargetIdx(null);
                                      toast.success(`Đã gắn ảnh #${img.media_index} vào Câu ${idx + 1}!`);
                                    }}
                                    className="flex-1 rounded-lg bg-[#3B7A14] py-1 text-[10px] font-extrabold text-white hover:bg-emerald-800"
                                  >
                                    Gắn
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDocxTrayTargetIdx(null);
                                      setCropTargetIdx(idx);
                                      setCropSourceOverride('DOCX');
                                      setCropInitialPage(img.media_index);
                                    }}
                                    className="rounded-lg bg-amber-100 px-1.5 py-1 text-[10px] font-extrabold text-amber-900 hover:bg-amber-200"
                                    title="Cắt lại ảnh này"
                                  >
                                    ✂️
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Xem trước ảnh đã gắn cho câu hỏi */}
                      {q.media_attachments && q.media_attachments.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {q.media_attachments.map((m, mi) => (
                            <div
                              key={mi}
                              className="relative flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-2 shadow-sm"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={m.image_base64}
                                alt={m.caption || 'Hình đính kèm'}
                                className="h-14 w-14 rounded-lg object-contain"
                              />
                              <div className="pr-5 text-[11px]">
                                <div className="font-extrabold text-slate-900">
                                  {MEDIA_SLOT_LABELS[m.slot]}
                                </div>
                                {m.caption && (
                                  <div className="max-w-[140px] truncate text-slate-500">
                                    {m.caption}
                                  </div>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => removeMediaFromQuestion(idx, mi)}
                                className="absolute right-1.5 top-1.5 rounded-full bg-rose-100 p-1 text-rose-700 hover:bg-rose-200"
                                title="Xóa ảnh"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      <textarea
                        rows={2}
                        value={q.content}
                        onChange={(e) => updateQuestion(idx, { content: e.target.value })}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
                      />
                      <div className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-800">
                        <RichContent content={q.content} />
                        {q.media_attachments && q.media_attachments.length > 0 && (
                          <QuestionMediaGallery
                            media={q.media_attachments as QuestionMediaItem[]}
                            slot="QUESTION"
                            compact
                          />
                        )}
                      </div>

                      {q.question_type !== 'SHORT_ANSWER' && (
                        <div className="grid gap-2 sm:grid-cols-2">
                          {q.options.map((opt, oi) => (
                            <div key={oi} className="flex items-center gap-1.5">
                              <span className="font-mono text-xs font-extrabold text-slate-500">
                                {String.fromCharCode(65 + oi)}.
                              </span>
                              <input
                                type="text"
                                value={opt}
                                onChange={(e) => {
                                  const nextOpts = q.options.map((o, j) =>
                                    j === oi ? e.target.value : o
                                  );
                                  updateQuestion(idx, { options: nextOpts });
                                }}
                                className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                              />
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="grid gap-2 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-[11px] font-bold text-emerald-700">
                            Đáp án đúng
                          </label>
                          <input
                            type="text"
                            value={q.correct_answer}
                            onChange={(e) => updateQuestion(idx, { correct_answer: e.target.value })}
                            className="w-full rounded-lg border border-emerald-300 bg-emerald-50/40 px-2.5 py-1.5 text-xs font-bold text-slate-900"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-bold text-slate-600">
                            Chuyên đề / Kỹ năng
                          </label>
                          <input
                            type="text"
                            value={q.skill_tag}
                            onChange={(e) => updateQuestion(idx, { skill_tag: e.target.value })}
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4">
                  <button
                    type="button"
                    onClick={() => setStep('UPLOAD')}
                    className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-extrabold text-slate-700 hover:bg-slate-100"
                  >
                    Quét lại tệp khác
                  </button>
                  <button
                    type="button"
                    disabled={saving || questions.length === 0}
                    onClick={() => void handleSaveExam()}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#3B7A14] px-6 py-2.5 text-sm font-extrabold text-white shadow-sm hover:bg-emerald-800 disabled:opacity-50"
                  >
                    {saving ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Đang lưu bộ đề &amp; hình ảnh...</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="h-4 w-4" />
                        <span>Lưu thành bộ đề ({questions.length} câu)</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            {/* BƯỚC 3: HOÀN TẤT */}
            {step === 'DONE' && createdExamId && (
              <div className="py-8 text-center">
                <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-600" />
                <h3 className="mt-3 text-xl font-extrabold text-slate-900">
                  Đã tạo bộ đề thành công!
                </h3>
                <p className="mt-1.5 text-sm text-slate-600">
                  Bộ đề <strong>{title}</strong> cùng toàn bộ công thức LaTeX và hình ảnh minh họa đã
                  sẵn sàng.
                </p>
                <div className="mt-6 flex flex-wrap justify-center gap-3">
                  <Link
                    href={`/curriculum/exams/${createdExamId}`}
                    onClick={onClose}
                    className="inline-flex items-center gap-2 rounded-2xl bg-[#3B7A14] px-6 py-3 text-sm font-extrabold text-white shadow-sm hover:bg-emerald-800"
                  >
                    <span>Vào làm bài ngay</span>
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-2xl border border-slate-300 bg-white px-5 py-3 text-sm font-extrabold text-slate-700 hover:bg-slate-100"
                  >
                    Đóng
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Modal kéo cắt hình trực tiếp từ đề gốc */}
      <ImageCropperModal
        open={cropTargetIdx !== null}
        sourceType={effectiveCropSource}
        files={files}
        docxImages={docxImages}
        initialPage={cropInitialPage}
        defaultSlot="QUESTION"
        defaultCaption={
          cropTargetIdx !== null ? questions[cropTargetIdx]?.image_hint || '' : ''
        }
        onConfirm={(res) => {
          if (cropTargetIdx !== null) {
            attachMediaToQuestion(cropTargetIdx, {
              slot: res.slot,
              image_base64: res.image_base64,
              caption: res.caption,
            });
            toast.success(
              `Đã cắt & gắn hình (${Math.round(res.size_bytes / 1024)}KB WebP) vào Câu ${cropTargetIdx + 1}!`
            );
          }
          setCropTargetIdx(null);
        }}
        onClose={() => setCropTargetIdx(null)}
      />
    </>
  );
}
