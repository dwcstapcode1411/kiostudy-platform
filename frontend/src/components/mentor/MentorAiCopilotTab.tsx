'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BookOpen,
  CheckCircle2,
  Crown,
  Loader2,
  Send,
  Sparkles,
  Upload,
} from 'lucide-react';
import { API_BASE, apiFetch, ApiError, getToken } from '@/lib/api';
import RichContent from '@/components/RichContent';
import { useToast } from '@/components/ui/ToastProvider';

interface MentorQuota {
  used_today: number;
  daily_limit: number;
  remaining: number;
  plan: {
    code: string;
    name: string;
    max_attachments_per_grade: number;
    max_file_mb: number;
    platform_fee_discount_pct: number;
  };
}

interface AiGradingResult {
  extracted_work_summary?: string;
  suggested_score?: number;
  score_breakdown?: Array<{ item: string; score: number; max_score: number; comment: string }>;
  three_axis_errors?: { concept_pct: number; operation_pct: number; reading_pct: number };
  specific_mistakes?: Array<{ step: string; issue: string; fix_hint: string }>;
  praise_points?: string[];
  mentor_feedback_draft?: string;
  parent_report_snippet?: string;
  targeted_practice?: Array<{ question: string; hint: string; answer: string }>;
  lesson_plan_30m?: string | null;
  contains_contact_pii?: boolean;
}

interface GradingRecord {
  id: number;
  student_id: number | null;
  student_name?: string | null;
  contract_id: number | null;
  channel_key: string | null;
  attachment_id: number | null;
  subject_name: string | null;
  assignment_title: string | null;
  suggested_score: number | null;
  final_score: number | null;
  mentor_edited_feedback: string | null;
  status: 'DRAFT' | 'PUBLISHED';
  ai_result: AiGradingResult;
  created_at: string;
}

export interface PreselectedAttachmentContext {
  attachmentId: number;
  contractId: number;
  studentId: number;
  channelKey: string;
  studentName?: string;
  subjectName?: string | null;
  fileName?: string;
}

export default function MentorAiCopilotTab({
  preselected,
  onClearPreselected,
  onOpenPlansTab,
}: {
  preselected: PreselectedAttachmentContext | null;
  onClearPreselected: () => void;
  onOpenPlansTab: () => void;
}) {
  const toast = useToast();

  const [quota, setQuota] = useState<MentorQuota | null>(null);
  const [history, setHistory] = useState<GradingRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  // Form state
  const [subjectName, setSubjectName] = useState<string>(preselected?.subjectName || 'Toán học');
  const [assignmentTitle, setAssignmentTitle] = useState<string>(
    preselected?.fileName ? `Bài nộp: ${preselected.fileName}` : 'Bài tập về nhà tuần này'
  );
  const [answerKeyText, setAnswerKeyText] = useState<string>('');
  const [rubricText, setRubricText] = useState<string>('');
  const [submissionText, setSubmissionText] = useState<string>('');
  const [files, setFiles] = useState<File[]>([]);
  const [analyzing, setAnalyzing] = useState<boolean>(false);

  // Active draft to edit & publish
  const [activeDraft, setActiveDraft] = useState<GradingRecord | null>(null);
  const [editScore, setEditScore] = useState<string>('8');
  const [editFeedback, setEditFeedback] = useState<string>('');
  const [publishing, setPublishing] = useState<boolean>(false);

  useEffect(() => {
    if (preselected) {
      if (preselected.subjectName) setSubjectName(preselected.subjectName);
      if (preselected.fileName) setAssignmentTitle(`Bài nộp: ${preselected.fileName}`);
    }
  }, [preselected]);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ gradings: GradingRecord[]; quota: MentorQuota }>(
        '/api/mentor/ai-grading/history'
      );
      setHistory(res.gradings || []);
      setQuota(res.quota || null);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải lịch sử AI chấm bài.');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  async function handleAnalyze(e: React.FormEvent) {
    e.preventDefault();
    if (!preselected && files.length === 0 && !submissionText.trim()) {
      toast.error('Vui lòng chọn bài nộp từ Hộp thư, tải ảnh/PDF bài làm hoặc dán nội dung chữ.');
      return;
    }

    setAnalyzing(true);
    try {
      const fd = new FormData();
      fd.append('subject_name', subjectName);
      fd.append('assignment_title', assignmentTitle);
      if (answerKeyText.trim()) fd.append('answer_key_text', answerKeyText.trim());
      if (rubricText.trim()) fd.append('rubric_text', rubricText.trim());
      if (submissionText.trim()) fd.append('submission_text', submissionText.trim());
      if (preselected) {
        fd.append('attachment_id', String(preselected.attachmentId));
        fd.append('contract_id', String(preselected.contractId));
        fd.append('student_id', String(preselected.studentId));
        fd.append('channel_key', preselected.channelKey);
      }
      for (const f of files) {
        fd.append('files', f);
      }

      const token = getToken();
      const resp = await fetch(`${API_BASE}/api/mentor/ai-grading/analyze`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
      const json = (await resp.json()) as {
        message?: string;
        error?: string;
        code?: string;
        grading?: GradingRecord;
        quota?: MentorQuota;
      };

      if (!resp.ok) {
        if (json.code === 'QUOTA_EXCEEDED' || json.code === 'ATTACHMENT_LIMIT_EXCEEDED') {
          toast.error(json.error || 'Đã chạm hạn mức gói Cố vấn hiện tại.');
        } else {
          toast.error(json.error || 'Không thể phân tích bài làm.');
        }
        return;
      }

      if (json.quota) setQuota(json.quota);
      if (json.grading) {
        setActiveDraft(json.grading);
        setEditScore(String(json.grading.suggested_score ?? 8));
        setEditFeedback(json.grading.mentor_edited_feedback || '');
        setHistory((prev) => [json.grading!, ...prev]);
      }
      toast.success(json.message || 'AI đã chấm xong bản nháp!');
    } catch {
      toast.error('Lỗi kết nối khi gọi Trợ lý AI Chấm bài.');
    } finally {
      setAnalyzing(false);
    }
  }

  async function handlePublish() {
    if (!activeDraft) return;
    setPublishing(true);
    try {
      const res = await apiFetch<{ message: string }>(`/api/mentor/ai-grading/${activeDraft.id}/publish`, {
        method: 'PATCH',
        body: {
          final_score: Number(editScore),
          mentor_edited_feedback: editFeedback.trim(),
          include_parent_snippet: true,
        },
      });
      toast.success(res.message);
      setActiveDraft((prev) => (prev ? { ...prev, status: 'PUBLISHED', final_score: Number(editScore) } : prev));
      await loadHistory();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể gửi kết quả chấm.');
    } finally {
      setPublishing(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Thanh hạn mức gói Cố vấn */}
      {quota && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-ocean-200 bg-gradient-to-r from-ocean-50 via-white to-amber-50 p-4 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-ocean-100 text-ocean-700">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2 text-sm font-extrabold text-slate-900">
                <span>Trợ lý AI Chấm bài — Gói {quota.plan.name}</span>
                <span className="kio-num rounded-full bg-ocean-100 px-2.5 py-0.5 text-xs font-extrabold text-ocean-800">
                  Hôm nay: {quota.used_today}/{quota.daily_limit} lượt
                </span>
              </div>
              <p className="text-xs text-slate-600">
                Tối đa {quota.plan.max_attachments_per_grade} tệp/lần (≤ {quota.plan.max_file_mb}MB/tệp)
                {quota.plan.platform_fee_discount_pct > 0
                  ? ` • Ưu đãi giảm ${quota.plan.platform_fee_discount_pct}% phí nền tảng`
                  : ''}
              </p>
            </div>
          </div>
          {quota.plan.code !== 'MENTOR_MASTER' && (
            <button
              type="button"
              onClick={onOpenPlansTab}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-amber-600"
            >
              <Crown className="h-4 w-4" /> Nâng cấp gói Cố vấn
            </button>
          )}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Cột trái: Form gửi bài cho AI chấm */}
        <form onSubmit={(e) => void handleAnalyze(e)} className="kio-card space-y-4 p-5 lg:col-span-5">
          <h3 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
            <Sparkles className="h-5 w-5 text-ocean-600" />
            Phân tích &amp; Đề xuất chấm bài
          </h3>

          {preselected && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
              <div>
                <div className="font-extrabold">Đang chấm bài nộp từ phòng chat</div>
                <div className="text-[11px]">
                  Học sinh: {preselected.studentName || `#${preselected.studentId}`} • Tệp #{preselected.attachmentId}
                </div>
              </div>
              <button
                type="button"
                onClick={onClearPreselected}
                className="rounded-lg bg-white px-2 py-1 text-[11px] font-bold text-slate-600 ring-1 ring-slate-200"
              >
                Bỏ chọn
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">Môn học</label>
              <input
                type="text"
                value={subjectName}
                onChange={(e) => setSubjectName(e.target.value)}
                className="kio-input text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">Tên bài tập</label>
              <input
                type="text"
                value={assignmentTitle}
                onChange={(e) => setAssignmentTitle(e.target.value)}
                className="kio-input text-xs"
                required
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">
              Tải ảnh / PDF bài làm (tối đa {quota?.plan.max_attachments_per_grade || 2} tệp)
            </label>
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50 p-4 text-xs font-bold text-slate-600 hover:border-ocean-400 hover:bg-ocean-50/40">
              <Upload className="h-4 w-4 text-ocean-600" />
              <span>
                {files.length > 0
                  ? `Đã chọn ${files.length} tệp (${files.map((f) => f.name).join(', ')})`
                  : 'Chọn ảnh JPG/PNG/WebP hoặc PDF bài làm'}
              </span>
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,application/pdf"
                className="hidden"
                onChange={(e) => setFiles(Array.from(e.target.files || []))}
              />
            </label>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">
              Hoặc dán nội dung bài làm dạng chữ
            </label>
            <textarea
              rows={3}
              value={submissionText}
              onChange={(e) => setSubmissionText(e.target.value)}
              placeholder="Ví dụ: Giải phương trình x^2 - 5x + 6 = 0 => x = 2 hoặc x = 3..."
              className="kio-input text-xs"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">
              Đáp án mẫu / Biểu điểm Cố vấn (tùy chọn)
            </label>
            <textarea
              rows={2}
              value={answerKeyText}
              onChange={(e) => setAnswerKeyText(e.target.value)}
              placeholder="Dán đáp án chuẩn hoặc yêu cầu thang điểm để AI chấm sát ý nhất..."
              className="kio-input text-xs"
            />
          </div>

          <button
            type="submit"
            disabled={analyzing}
            className="kio-btn-primary w-full py-3 text-xs"
          >
            {analyzing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {analyzing ? 'AI đang đọc bài và phân tích 3 trục...' : 'Chạy Trợ lý AI Chấm bài'}
          </button>
        </form>

        {/* Cột phải: Kết quả nháp có thể chỉnh sửa & Publish */}
        <div className="kio-card space-y-4 p-5 lg:col-span-7">
          {!activeDraft ? (
            <div className="flex h-full flex-col items-center justify-center py-14 text-center text-xs text-slate-500">
              <Award className="mb-2 h-10 w-10 text-slate-300" />
              <p className="font-bold text-slate-700">Chưa có bản chấm nào đang mở</p>
              <p className="mt-1 max-w-sm">
                Chọn 1 bài nộp từ Hộp thư hoặc tải ảnh bài làm ở cột bên trái để AI đề xuất điểm,
                phân tích 3 trục lỗi và soạn lời nhận xét.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${
                      activeDraft.status === 'PUBLISHED'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-900'
                    }`}
                  >
                    {activeDraft.status === 'PUBLISHED' ? 'Đã gửi cho Học sinh' : 'Bản nháp chờ duyệt'}
                  </span>
                  <h4 className="mt-1 text-base font-extrabold text-slate-900">
                    {activeDraft.assignment_title}
                  </h4>
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-xs font-bold text-slate-600">Điểm chốt (/10):</label>
                  <input
                    type="number"
                    step="0.25"
                    min={0}
                    max={10}
                    value={editScore}
                    onChange={(e) => setEditScore(e.target.value)}
                    className="kio-input kio-num w-20 py-1.5 text-center text-sm font-extrabold"
                  />
                </div>
              </div>

              {activeDraft.ai_result.contains_contact_pii && (
                <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  Cảnh báo an toàn: AI phát hiện dấu hiệu SĐT hoặc thông tin liên hệ ngoài trong bài làm.
                </div>
              )}

              {activeDraft.ai_result.extracted_work_summary && (
                <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-700">
                  <div className="mb-1 text-[11px] font-extrabold text-slate-500">Tóm tắt bài làm</div>
                  <RichContent content={activeDraft.ai_result.extracted_work_summary} />
                </div>
              )}

              {/* 3 trục lỗi */}
              {activeDraft.ai_result.three_axis_errors && (
                <div className="grid grid-cols-3 gap-2 text-center text-xs">
                  <div className="rounded-xl bg-indigo-50 p-2.5">
                    <div className="kio-num text-base font-extrabold text-indigo-800">
                      {activeDraft.ai_result.three_axis_errors.concept_pct}%
                    </div>
                    <div className="text-[11px] font-bold text-slate-500">Lỗi Khái niệm</div>
                  </div>
                  <div className="rounded-xl bg-amber-50 p-2.5">
                    <div className="kio-num text-base font-extrabold text-amber-800">
                      {activeDraft.ai_result.three_axis_errors.operation_pct}%
                    </div>
                    <div className="text-[11px] font-bold text-slate-500">Lỗi Thao tác</div>
                  </div>
                  <div className="rounded-xl bg-sky-50 p-2.5">
                    <div className="kio-num text-base font-extrabold text-sky-800">
                      {activeDraft.ai_result.three_axis_errors.reading_pct}%
                    </div>
                    <div className="text-[11px] font-bold text-slate-500">Lỗi Đọc hiểu</div>
                  </div>
                </div>
              )}

              {/* Lời nhận xét có thể chỉnh sửa */}
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">
                  Lời nhận xét của Cố vấn (có thể chỉnh sửa trước khi gửi)
                </label>
                <textarea
                  rows={4}
                  value={editFeedback}
                  onChange={(e) => setEditFeedback(e.target.value)}
                  className="kio-input text-xs"
                />
              </div>

              {/* Bài tập củng cố (Pro/Master) */}
              {activeDraft.ai_result.targeted_practice &&
                activeDraft.ai_result.targeted_practice.length > 0 && (
                  <div className="rounded-2xl border border-ocean-200 bg-ocean-50/50 p-3.5 text-xs">
                    <div className="mb-2 flex items-center gap-1.5 font-extrabold text-ocean-900">
                      <BookOpen className="h-4 w-4" /> Bài tập củng cố đúng lỗ hổng (AI Pro/Master)
                    </div>
                    <div className="space-y-2">
                      {activeDraft.ai_result.targeted_practice.map((tp, idx) => (
                        <div key={idx} className="rounded-xl bg-white p-2.5 ring-1 ring-ocean-100">
                          <RichContent content={tp.question} />
                          <div className="mt-1 text-[11px] text-slate-500">
                            Gợi ý: {tp.hint} • Đáp án: <strong>{tp.answer}</strong>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {/* Giáo án 30 phút (Master) */}
              {activeDraft.ai_result.lesson_plan_30m && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-3.5 text-xs">
                  <div className="mb-1 flex items-center gap-1.5 font-extrabold text-amber-900">
                    <Crown className="h-4 w-4 text-amber-600" /> Gợi ý Giáo án dạy kèm 30 phút (Master)
                  </div>
                  <RichContent content={activeDraft.ai_result.lesson_plan_30m} />
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={publishing}
                  onClick={() => void handlePublish()}
                  className="kio-btn-primary px-5 py-2.5 text-xs"
                >
                  {publishing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  {activeDraft.status === 'PUBLISHED'
                    ? 'Cập nhật lại kết quả đã gửi'
                    : 'Gửi kết quả vào Chat cho Học sinh & Phụ huynh'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Lịch sử chấm bài gần đây */}
      <div className="kio-card p-5">
        <h3 className="mb-3 text-sm font-extrabold text-slate-900">
          Lịch sử chấm bài AI gần đây ({history.length})
        </h3>
        {loading ? (
          <p className="text-xs text-slate-500">Đang tải...</p>
        ) : history.length === 0 ? (
          <p className="text-xs text-slate-500">Bạn chưa có lượt chấm bài AI nào.</p>
        ) : (
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {history.slice(0, 9).map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => {
                  setActiveDraft(h);
                  setEditScore(String(h.final_score ?? h.suggested_score ?? 8));
                  setEditFeedback(h.mentor_edited_feedback || '');
                }}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 text-left transition hover:border-ocean-300 hover:bg-white"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-extrabold text-slate-900">
                      {h.assignment_title || `Bản chấm #${h.id}`}
                    </span>
                    <span className="kio-num shrink-0 rounded-lg bg-emerald-100 px-2 py-0.5 text-xs font-extrabold text-emerald-800">
                      {h.final_score ?? h.suggested_score ?? '-'}/10
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    {h.student_name ? `HS: ${h.student_name} • ` : ''}
                    {h.subject_name || 'Chuyên đề'}
                  </div>
                </div>
                <div className="mt-2 flex items-center justify-between text-[10px] font-bold">
                  <span className={h.status === 'PUBLISHED' ? 'text-emerald-700' : 'text-amber-700'}>
                    {h.status === 'PUBLISHED' ? (
                      <span className="inline-flex items-center gap-0.5">
                        <CheckCircle2 className="h-3 w-3" /> Đã gửi
                      </span>
                    ) : (
                      'Bản nháp'
                    )}
                  </span>
                  <span className="text-slate-400">
                    {new Date(h.created_at).toLocaleDateString('vi-VN')}
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
