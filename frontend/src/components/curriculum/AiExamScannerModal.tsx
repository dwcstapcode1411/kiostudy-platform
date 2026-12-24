'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  CheckCircle2,
  FileText,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch, ApiError, getToken } from '@/lib/api';
import RichContent from '@/components/RichContent';
import { useToast } from '@/components/ui/ToastProvider';

interface SubjectGradeOption {
  id: number;
  grade_level: number;
  subject_code: string;
  subject_name: string;
}

interface ScannedQuestion {
  question_type: 'MCQ' | 'TRUE_FALSE' | 'SHORT_ANSWER';
  content: string;
  options: string[];
  correct_answer: string;
  explanation: string;
  skill_tag: string;
  ai_solved?: boolean;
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
  const [scanning, setScanning] = useState(false);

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

  // Step 2 state
  const [title, setTitle] = useState('');
  const [subjectGradeId, setSubjectGradeId] = useState<number>(17);
  const [examCategory, setExamCategory] = useState<'MIDTERM' | 'FINAL' | 'GRADE10' | 'THPTQG' | 'HSG'>('MIDTERM');
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [questions, setQuestions] = useState<ScannedQuestion[]>([]);
  const [saving, setSaving] = useState(false);

  // Step 3 state
  const [createdExamId, setCreatedExamId] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep('UPLOAD');
    setFiles([]);
    setRawText('');
    setHintTitle('');
    setQuestions([]);
    setCreatedExamId(null);

    void apiFetch<{ subjects: SubjectGradeOption[] }>('/api/curriculum/subjects')
      .then((res) => setSubjects(res.subjects || []))
      .catch(() => {});
  }, [open]);

  function handleFilePick(selected: FileList | null) {
    if (!selected) return;
    const incoming = Array.from(selected).slice(0, 5);
    setFiles((prev) => [...prev, ...incoming].slice(0, 5));
  }

  async function handleScan(e: React.FormEvent) {
    e.preventDefault();
    if (files.length === 0 && rawText.trim().length < 15) {
      toast.error('Vui lòng tải lên ảnh/PDF đề thi hoặc dán nội dung đề (tối thiểu 15 ký tự).');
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
      setQuestions(draft.questions || []);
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
      const res = await apiFetch<{ message: string; exam_id: number }>(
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

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-900/55 p-3 backdrop-blur-sm sm:p-5">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 bg-gradient-to-r from-indigo-50 to-sky-50 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-indigo-600 text-white">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-slate-900 sm:text-lg">
                AI Quét Đề Thi thành Bộ Đề Luyện Thi
              </h2>
              <p className="text-xs text-slate-600">
                Tải 1–5 ảnh chụp, file PDF (≤ 10MB) hoặc dán văn bản — AI tự tách câu hỏi &amp; công
                thức LaTeX.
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
                    <option value="KHTN">Khoa học tự nhiên</option>
                  </select>
                </div>
                <div>
                  <label className="kio-label">Tên đề (tùy chọn)</label>
                  <input
                    type="text"
                    value={hintTitle}
                    onChange={(e) => setHintTitle(e.target.value)}
                    placeholder="VD: Đề kiểm tra 15p Toán 10"
                    className="kio-input"
                  />
                </div>
              </div>

              {/* Dropzone */}
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-indigo-200 bg-indigo-50/40 p-6 text-center transition hover:border-indigo-400 hover:bg-indigo-50">
                <Upload className="h-6 w-6 text-indigo-600" />
                <div className="mt-2 text-sm font-bold text-slate-900">
                  Chọn ảnh chụp đề thi (tối đa 5 ảnh) hoặc 1 file PDF
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Hỗ trợ JPG, PNG, WEBP, PDF (tối đa 10MB). Ảnh lớn sẽ tự động nén nhẹ trước khi gửi.
                </p>
                <input
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  className="hidden"
                  onChange={(e) => handleFilePick(e.target.files)}
                />
              </label>

              {filePreviews.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
                    <span className="kio-num">Đã chọn {filePreviews.length} / 5 tệp</span>
                    <button
                      type="button"
                      onClick={() => setFiles([])}
                      className="inline-flex items-center gap-1 font-semibold text-rose-600 hover:text-rose-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Xóa tất cả
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {filePreviews.map((item, idx) => (
                      <div
                        key={`${item.file.name}-${idx}`}
                        className="overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-kio-sm"
                      >
                        <div className="flex aspect-[4/3] w-full items-center justify-center bg-slate-50 p-2">
                          {item.url ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={item.url}
                              alt={item.file.name}
                              className="max-h-full max-w-full rounded-lg object-contain"
                            />
                          ) : (
                            <div className="flex flex-col items-center gap-1 text-rose-500">
                              <FileText className="h-7 w-7" />
                              <span className="text-[10px] font-bold uppercase">PDF</span>
                            </div>
                          )}
                        </div>
                        <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-2.5 py-2">
                          <span className="truncate text-[11px] font-semibold text-slate-700">
                            {item.file.name}
                          </span>
                          <button
                            type="button"
                            onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                            aria-label="Xóa tệp"
                            className="shrink-0 rounded-lg p-1 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="kio-label">
                  Hoặc dán trực tiếp văn bản đề thi (Word / PDF)
                </label>
                <textarea
                  rows={5}
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  placeholder="Câu 1: Tập xác định của hàm số y = 1/(x-3) là: A. R\{3}  B. R\{-3}  C. R  D. (3; +∞)..."
                  className="kio-textarea"
                />
              </div>

              <div className="flex justify-end gap-2.5">
                <button type="button" onClick={onClose} className="kio-btn-secondary">
                  Đóng
                </button>
                <button type="submit" disabled={scanning} className="kio-btn-primary">
                  {scanning ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>AI đang đọc &amp; tách câu hỏi...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" />
                      <span>AI Quét &amp; Tách câu hỏi</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          )}

          {step === 'REVIEW' && (
            <div className="space-y-5">
              <div className="grid gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-[11px] font-bold text-slate-700">
                    Tiêu đề bộ đề
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-slate-700">
                    Khối lớp &amp; Môn học
                  </label>
                  <select
                    value={subjectGradeId}
                    onChange={(e) => setSubjectGradeId(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold"
                  >
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        Lớp {s.grade_level} – {s.subject_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-slate-700">Kỳ thi</label>
                    <select
                      value={examCategory}
                      onChange={(e) =>
                        setExamCategory(
                          e.target.value as 'MIDTERM' | 'FINAL' | 'GRADE10' | 'THPTQG' | 'HSG'
                        )
                      }
                      className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs font-bold"
                    >
                      <option value="MIDTERM">Giữa kỳ</option>
                      <option value="FINAL">Cuối kỳ</option>
                      <option value="GRADE10">Vào lớp 10</option>
                      <option value="THPTQG">THPT QG</option>
                      <option value="HSG">HSG</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-slate-700">
                      Phút làm bài
                    </label>
                    <input
                      type="number"
                      min={5}
                      max={180}
                      value={durationMinutes}
                      onChange={(e) => setDurationMinutes(Number(e.target.value))}
                      className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs font-bold"
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-slate-900">
                  Xem trước &amp; Chỉnh sửa ({questions.length} câu hỏi)
                </h3>
                <button
                  type="button"
                  onClick={addBlankQuestion}
                  className="inline-flex items-center gap-1 rounded-xl bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-200"
                >
                  <Plus className="h-3.5 w-3.5" /> Thêm câu
                </button>
              </div>

              <div className="space-y-4">
                {questions.map((q, idx) => (
                  <div
                    key={idx}
                    className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded-lg bg-indigo-100 px-2.5 py-0.5 text-[11px] font-extrabold text-indigo-800">
                          Câu {idx + 1}
                        </span>
                        <select
                          value={q.question_type}
                          onChange={(e) =>
                            updateQuestion(idx, {
                              question_type: e.target.value as 'MCQ' | 'TRUE_FALSE' | 'SHORT_ANSWER',
                            })
                          }
                          className="rounded-lg border border-slate-200 px-2 py-0.5 text-[11px] font-bold"
                        >
                          <option value="MCQ">Trắc nghiệm</option>
                          <option value="TRUE_FALSE">Đúng/Sai</option>
                          <option value="SHORT_ANSWER">Trả lời ngắn</option>
                        </select>
                        {q.ai_solved && (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                            AI gợi ý đáp án
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => removeQuestion(idx)}
                        className="rounded-lg p-1 text-rose-500 hover:bg-rose-50"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>

                    <textarea
                      rows={2}
                      value={q.content}
                      onChange={(e) => updateQuestion(idx, { content: e.target.value })}
                      className="w-full rounded-xl border border-slate-200 p-2.5 text-xs"
                    />
                    <div className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-700">
                      <RichContent content={q.content} />
                    </div>

                    {q.question_type === 'MCQ' && (
                      <div className="space-y-2">
                        <textarea
                          rows={3}
                          value={q.options.join('\n')}
                          onChange={(e) =>
                            updateQuestion(idx, {
                              options: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean),
                            })
                          }
                          className="w-full rounded-xl border border-slate-200 p-2 text-xs"
                          placeholder="Mỗi phương án 1 dòng..."
                        />
                        {q.options.length > 0 && (
                          <div className="grid gap-1.5 sm:grid-cols-2">
                            {q.options.map((opt, oi) => (
                              <div
                                key={oi}
                                className={`flex items-start gap-1.5 rounded-xl px-2.5 py-1.5 text-xs ${
                                  opt === q.correct_answer
                                    ? 'bg-emerald-50 font-bold text-emerald-900 ring-1 ring-emerald-200'
                                    : 'bg-slate-50 text-slate-700'
                                }`}
                              >
                                <span className="font-extrabold">{String.fromCharCode(65 + oi)}.</span>
                                <RichContent content={opt} inline />
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="grid gap-2 sm:grid-cols-2">
                      <div className="space-y-1">
                        <input
                          type="text"
                          value={q.correct_answer}
                          onChange={(e) => updateQuestion(idx, { correct_answer: e.target.value })}
                          placeholder="Đáp án đúng..."
                          className="w-full rounded-xl border border-emerald-300 bg-emerald-50/40 px-3 py-1.5 text-xs font-bold text-emerald-900"
                        />
                        {q.correct_answer && (
                          <div className="px-1 text-[11px] text-emerald-800">
                            Xem trước đáp án: <RichContent content={q.correct_answer} inline />
                          </div>
                        )}
                      </div>
                      <div className="space-y-1">
                        <input
                          type="text"
                          value={q.explanation}
                          onChange={(e) => updateQuestion(idx, { explanation: e.target.value })}
                          placeholder="Lời giải thích..."
                          className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs"
                        />
                        {q.explanation && (
                          <div className="px-1 text-[11px] text-slate-600">
                            <RichContent content={q.explanation} inline />
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => setStep('UPLOAD')}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600"
                >
                  Quét lại đề khác
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveExam()}
                  className="inline-flex items-center gap-2 rounded-2xl bg-emerald-600 px-5 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-60"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{saving ? 'Đang lưu bộ đề...' : 'Lưu thành bộ đề luyện thi'}</span>
                </button>
              </div>
            </div>
          )}

          {step === 'DONE' && createdExamId && (
            <div className="py-10 text-center">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-emerald-100 text-emerald-600">
                <CheckCircle2 className="h-9 w-9" />
              </div>
              <h3 className="mt-4 text-xl font-extrabold text-slate-900">
                Đã tạo bộ đề luyện thi thành công!
              </h3>
              <p className="mt-1 text-sm text-slate-600">
                Bộ đề <strong>{title}</strong> ({questions.length} câu hỏi) đã sẵn sàng để làm bài
                trực tuyến và chấm điểm tự động.
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                <Link
                  href={`/curriculum/exams/${createdExamId}`}
                  onClick={onClose}
                  className="inline-flex items-center gap-2 rounded-2xl bg-indigo-600 px-6 py-3 text-sm font-extrabold text-white shadow-md hover:bg-indigo-700"
                >
                  <span>Làm đề vừa tạo ngay</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-2xl border border-slate-200 px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50"
                >
                  Đóng cửa sổ
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
