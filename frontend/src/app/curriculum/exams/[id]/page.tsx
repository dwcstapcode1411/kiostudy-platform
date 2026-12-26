'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  BrainCircuit,
  CheckCircle2,
  Clock,
  Flag,
  Flame,
  Maximize2,
  Send,
  ShieldCheck,
  Trophy,
} from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import RoleGuard from '@/components/RoleGuard';
import RichContent from '@/components/RichContent';
import QuestionMediaGallery, {
  type QuestionMediaItem,
  type QuestionMediaSlot,
} from '@/components/curriculum/QuestionMediaGallery';
import {
  ExamProctorReportCard,
  ExamProctorStartScreen,
  ExamProctorWarningOverlay,
} from '@/components/curriculum/ExamProctorOverlay';
import {
  useExamProctor,
  type ProctorEventItem,
  type ProctorMode,
  type ProctorSubmitPayload,
} from '@/hooks/useExamProctor';
import ConfirmModal from '@/components/ui/ConfirmModal';
import { PageSkeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/ToastProvider';

const OPTION_SLOTS: QuestionMediaSlot[] = ['OPTION_A', 'OPTION_B', 'OPTION_C', 'OPTION_D'];

interface ExamDetail {
  id: number;
  subject_grade_id: number;
  title: string;
  exam_category: string;
  duration_minutes: number;
  subject_name: string;
  grade_level: number;
}

interface QuestionItem {
  id: number;
  question_type: 'MCQ' | 'TRUE_FALSE' | 'SHORT_ANSWER';
  content: string;
  options_json: string[] | null;
  skill_tag: string | null;
  media?: QuestionMediaItem[];
}

interface SubmitResult {
  submission_id: number;
  score: number;
  total_correct: number;
  total_questions: number;
  xp_earned: number;
  xp_points: number | null;
  streak_days: number | null;
  proctor_mode?: string;
  proctor_warnings_count?: number;
  tab_switch_count?: number;
  fullscreen_exit_count?: number;
  auto_submitted_by_proctor?: boolean;
  terminated_reason?: string | null;
  proctor_events_json?: ProctorEventItem[];
  proctor_status_label?: string;
  wrong_questions: Array<{
    question_id: number;
    question_type: string;
    content: string;
    your_answer: string;
    correct_answer: string;
    explanation: string | null;
    skill_tag: string | null;
    media?: QuestionMediaItem[];
  }>;
}

interface ExamDraft {
  answers: Record<string, string>;
  flagged: Record<string, boolean>;
  secondsLeft: number;
  startedAt: number;
}

function formatTimer(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function ExamRoomPageContent() {
  const params = useParams();
  const router = useRouter();
  const { user, refreshUser } = useAuth();
  const toast = useToast();
  const examId = String(params?.id || '');
  const draftKey = `kiostudy_exam_draft_${examId}`;

  const [exam, setExam] = useState<ExamDetail | null>(null);
  const [questions, setQuestions] = useState<QuestionItem[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [flagged, setFlagged] = useState<Record<string, boolean>>({});
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [startedAt, setStartedAt] = useState<number>(Date.now());
  const [elapsedSec, setElapsedSec] = useState(0);

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SubmitResult | null>(null);

  // Giám sát Toàn màn hình (Exam Proctor)
  const [examStarted, setExamStarted] = useState(false);
  const [proctorMode, setProctorMode] = useState<ProctorMode>('STRICT_PROCTOR');
  const [terminateOnFirstViolation, setTerminateOnFirstViolation] = useState(false);

  const autoSubmittedRef = useRef(false);
  const warnedTwoMinRef = useRef(false);
  const answersRef = useRef<Record<string, string>>(answers);
  answersRef.current = answers;

  const userInFocusMode = Boolean(user?.focus_mode || user?.student_profile?.focus_mode);
  const isOfficialCategory = Boolean(
    exam?.exam_category && ['MIDTERM', 'FINAL', 'GRADE10', 'THPTQG', 'HSG'].includes(exam.exam_category)
  );
  const proctorLockedStrict = Boolean(userInFocusMode || isOfficialCategory);
  const proctorLockedReason = userInFocusMode
    ? 'Bạn đang bật Chế độ Tập trung — hệ thống tự khóa chế độ Giám sát Toàn màn hình cho bài thi này.'
    : isOfficialCategory
      ? 'Đề kiểm tra / luyện thi chuẩn GDPT 2018 mặc định áp dụng Giám sát Toàn màn hình.'
      : null;

  useEffect(() => {
    if (proctorLockedStrict) {
      setProctorMode('STRICT_PROCTOR');
    }
  }, [proctorLockedStrict]);

  // Load exam + restore draft from localStorage
  useEffect(() => {
    if (!examId) return;
    async function loadExam() {
      try {
        const res = await apiFetch<{ exam: ExamDetail; questions: QuestionItem[] }>(
          `/api/curriculum/exams/${examId}`
        );
        setExam(res.exam);
        setQuestions(res.questions || []);

        const defaultDuration = (res.exam.duration_minutes || 45) * 60;
        const savedRaw = localStorage.getItem(draftKey);
        if (savedRaw) {
          try {
            const draft = JSON.parse(savedRaw) as ExamDraft;
            setAnswers(draft.answers || {});
            setFlagged(draft.flagged || {});
            setSecondsLeft(
              typeof draft.secondsLeft === 'number' && draft.secondsLeft > 0
                ? draft.secondsLeft
                : defaultDuration
            );
            setStartedAt(draft.startedAt || Date.now());
            toast.info('Đã khôi phục bài làm nháp trước đó của bạn.');
          } catch {
            setSecondsLeft(defaultDuration);
            setStartedAt(Date.now());
          }
        } else {
          setSecondsLeft(defaultDuration);
          setStartedAt(Date.now());
        }
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Không thể tải đề thi.');
      } finally {
        setLoading(false);
      }
    }
    void loadExam();
  }, [examId, draftKey, toast]);

  // Auto-save draft to localStorage
  useEffect(() => {
    if (!exam || result || loading) return;
    const payload: ExamDraft = {
      answers,
      flagged,
      secondsLeft,
      startedAt,
    };
    try {
      localStorage.setItem(draftKey, JSON.stringify(payload));
    } catch {
      // ignore storage quota errors
    }
  }, [answers, flagged, secondsLeft, startedAt, exam, result, loading, draftKey]);

  const proctorPayloadGetterRef = useRef<() => ProctorSubmitPayload>(() => ({
    proctor_mode: 'STRICT_PROCTOR',
    proctor_warnings_count: 0,
    tab_switch_count: 0,
    fullscreen_exit_count: 0,
    auto_submitted_by_proctor: false,
    terminated_reason: null,
    proctor_events_json: [],
  }));
  const exitFullscreenRef = useRef<() => Promise<void>>(async () => undefined);

  const executeSubmit = useCallback(
    async (proctorOverride?: ProctorSubmitPayload) => {
      if (submitting || result) return;
      if (!user) {
        toast.warning('Vui lòng đăng nhập để nộp bài và lưu điểm.');
        router.push('/auth');
        return;
      }

      setConfirmOpen(false);
      setSubmitting(true);
      setError(null);
      const usedSeconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      const proctorData = proctorOverride ?? proctorPayloadGetterRef.current();

      try {
        const res = await apiFetch<SubmitResult>(`/api/curriculum/exams/${examId}/submit`, {
          method: 'POST',
          body: {
            answers: answersRef.current,
            ...proctorData,
          },
        });
        localStorage.removeItem(draftKey);
        await exitFullscreenRef.current();
        setElapsedSec(usedSeconds);
        setResult(res);
        await refreshUser();
        if (proctorData.auto_submitted_by_proctor) {
          toast.error(
            `Bài thi đã tự động kết thúc do vi phạm giám sát (${res.score}/10).`
          );
        } else {
          toast.success(`Đã nộp bài! Bạn đạt ${res.score}/10 (+${res.xp_earned} XP).`);
        }
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : 'Không thể nộp bài lúc này.';
        setError(msg);
        toast.error(msg);
      } finally {
        setSubmitting(false);
      }
    },
    [submitting, result, user, router, startedAt, examId, draftKey, refreshUser, toast]
  );

  const proctor = useExamProctor({
    active: Boolean(exam && examStarted && !result && !loading && !submitting),
    mode: proctorMode,
    terminateOnFirstViolation,
    onAutoSubmit: (payload) => {
      autoSubmittedRef.current = true;
      void executeSubmit(payload);
    },
    onGentleWarning: (msg) => {
      toast.warning(msg);
    },
  });

  proctorPayloadGetterRef.current = proctor.getProctorPayload;
  exitFullscreenRef.current = proctor.exitFullscreenSafely;

  async function handleStartExamWithProctor() {
    if (proctorMode !== 'OFF') {
      await proctor.requestFullscreenSafely();
    }
    setStartedAt(Date.now());
    setExamStarted(true);
  }

  // Countdown timer + < 2 min warning + auto-submit on 0 (chỉ đếm sau khi học sinh bấm Bắt đầu làm bài)
  useEffect(() => {
    if (!exam || !examStarted || result || loading) return;
    if (secondsLeft <= 0) {
      if (!autoSubmittedRef.current) {
        autoSubmittedRef.current = true;
        toast.warning('Đã hết thời gian làm bài! Hệ thống đang tự động nộp bài.');
        void executeSubmit();
      }
      return;
    }

    if (secondsLeft <= 120 && !warnedTwoMinRef.current) {
      warnedTwoMinRef.current = true;
      toast.warning('Còn dưới 2 phút! Hãy kiểm tra lại các câu gắn cờ trước khi hết giờ.');
    }

    const timer = setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [exam, examStarted, result, loading, secondsLeft, executeSubmit, toast]);

  const answeredCount = useMemo(
    () => questions.filter((q) => Boolean((answers[String(q.id)] || '').trim())).length,
    [questions, answers]
  );

  const unansweredCount = questions.length - answeredCount;

  // Skill tag accuracy breakdown for post-submit report
  const skillStats = useMemo(() => {
    if (!result) return [];
    const wrongIds = new Set(result.wrong_questions.map((w) => w.question_id));
    const map = new Map<string, { total: number; correct: number }>();

    for (const q of questions) {
      const tag = q.skill_tag || 'Kiến thức chung';
      const entry = map.get(tag) || { total: 0, correct: 0 };
      entry.total += 1;
      if (!wrongIds.has(q.id)) entry.correct += 1;
      map.set(tag, entry);
    }

    return Array.from(map.entries()).map(([tag, stat]) => ({
      tag,
      total: stat.total,
      correct: stat.correct,
      pct: Math.round((stat.correct / Math.max(1, stat.total)) * 100),
    }));
  }, [result, questions]);

  function handleRequestSubmit() {
    if (unansweredCount > 0) {
      setConfirmOpen(true);
    } else {
      void executeSubmit();
    }
  }

  function scrollToQuestion(qId: number) {
    const el = document.getElementById(`question-${qId}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function handleSendWrongToAi() {
    if (!result || !exam) return;
    const summaryText =
      `Bài thi: ${exam.title} (Điểm: ${result.score}/10). Các câu em làm sai:\n` +
      result.wrong_questions
        .map(
          (w, idx) =>
            `${idx + 1}. [${w.skill_tag || 'Chuyên đề'}] ${w.content}\n- Em chọn: "${w.your_answer || '(bỏ trống)'}" | Đáp án đúng: "${w.correct_answer}"`
        )
        .join('\n');

    sessionStorage.setItem(
      'kiostudy_ai_diagnose_draft',
      JSON.stringify({
        subject_grade_id: exam.subject_grade_id,
        content_text: summaryText,
      })
    );
    router.push('/ai-studio?tab=diagnose&fromExam=1');
  }

  if (loading) {
    return <PageSkeleton />;
  }

  if (error && !exam) {
    return (
      <main className="mx-auto max-w-xl px-4 py-12 text-center">
        <div className="rounded-3xl border border-rose-200 bg-rose-50 p-6 text-sm font-bold text-rose-700">
          {error}
        </div>
        <Link
          href="/curriculum"
          className="mt-4 inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600"
        >
          <ArrowLeft className="h-4 w-4" /> Quay lại Kho đề
        </Link>
      </main>
    );
  }

  if (exam && !examStarted && !result) {
    return (
      <ExamProctorStartScreen
        examTitle={exam.title}
        subjectName={exam.subject_name}
        gradeLevel={exam.grade_level}
        durationMinutes={exam.duration_minutes || 45}
        questionCount={questions.length}
        examCategory={exam.exam_category}
        mode={proctorMode}
        lockedStrict={proctorLockedStrict}
        lockedReason={proctorLockedReason}
        terminateOnFirstViolation={terminateOnFirstViolation}
        fullscreenSupported={proctor.fullscreenSupported}
        onChangeMode={setProctorMode}
        onChangeTerminateOnFirst={setTerminateOnFirstViolation}
        onStartExam={() => void handleStartExamWithProctor()}
      />
    );
  }

  const isLowTime = secondsLeft > 0 && secondsLeft <= 120;
  const isWarnTime = secondsLeft > 120 && secondsLeft <= 300;
  const examProgressPct =
    questions.length > 0 ? Math.round((answeredCount / questions.length) * 100) : 0;

  return (
    <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href="/curriculum"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Quay lại Kho học liệu
          </Link>
          <h1 className="mt-1 text-xl font-extrabold text-slate-900 sm:text-2xl">
            {exam?.title}
          </h1>
          <p className="text-xs font-semibold text-slate-500">
            {exam?.subject_name} · {questions.length} câu hỏi chuẩn GDPT 2018
          </p>
        </div>

        {/* Huy hiệu giám sát Toàn màn hình đầu trang phòng thi */}
        {!result && proctorMode !== 'OFF' && (
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-extrabold shadow-sm ${
                proctor.violationCount > 0
                  ? 'bg-rose-600 text-white'
                  : 'bg-[#1B3142] text-emerald-200'
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>
                🛡️ Đang giám sát {proctorMode === 'STRICT_PROCTOR' ? 'Toàn màn hình' : 'Tập trung'}{' '}
                • Vi phạm: {proctor.violationCount}/{proctor.maxViolations}
              </span>
            </span>
            {proctor.fullscreenSupported && !proctor.isFullscreen && (
              <button
                type="button"
                onClick={() => void proctor.requestFullscreenSafely()}
                className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-extrabold text-slate-800 hover:bg-slate-100"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span>Toàn màn hình</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* ==================== POST-SUBMIT RESULTS ==================== */}
      {result ? (
        <section className="space-y-6">
          <ExamProctorReportCard
            proctorMode={result.proctor_mode || proctorMode}
            warningsCount={result.proctor_warnings_count ?? proctor.violationCount}
            tabSwitchCount={result.tab_switch_count ?? proctor.tabSwitchCount}
            fullscreenExitCount={result.fullscreen_exit_count ?? proctor.fullscreenExitCount}
            autoSubmittedByProctor={Boolean(result.auto_submitted_by_proctor)}
            terminatedReason={result.terminated_reason}
            events={result.proctor_events_json || proctor.events}
          />

          <div className="rounded-3xl border border-emerald-200 bg-white p-6 shadow-md">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-5">
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-extrabold text-emerald-700">
                  <CheckCircle2 className="h-4 w-4" /> HOÀN THÀNH BÀI LUYỆN THI
                </span>
                <div className="mt-2 flex items-baseline gap-3">
                  <span className="text-4xl font-extrabold text-indigo-700">{result.score}/10</span>
                  <span className="text-sm font-bold text-slate-600">
                    Đúng {result.total_correct}/{result.total_questions} câu · Thời gian:{' '}
                    {Math.floor(elapsedSec / 60)}p {elapsedSec % 60}s
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <div className="rounded-2xl bg-amber-50 px-4 py-2.5 text-center ring-1 ring-amber-200">
                  <div className="flex items-center justify-center gap-1 text-xs font-bold text-amber-700">
                    <Trophy className="h-3.5 w-3.5" /> XP nhận được
                  </div>
                  <div className="text-lg font-extrabold text-amber-900">
                    +{result.xp_earned} XP
                  </div>
                </div>
                {result.streak_days !== null && (
                  <div className="rounded-2xl bg-orange-50 px-4 py-2.5 text-center ring-1 ring-orange-200">
                    <div className="flex items-center justify-center gap-1 text-xs font-bold text-orange-700">
                      <Flame className="h-3.5 w-3.5" /> Streak
                    </div>
                    <div className="text-lg font-extrabold text-orange-900">
                      {result.streak_days} ngày
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Skill Tag Breakdown */}
            <div className="mt-5">
              <h2 className="text-sm font-extrabold text-slate-900">
                Thống kê tỷ lệ đúng theo từng chuyên đề
              </h2>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {skillStats.map((st) => (
                  <div
                    key={st.tag}
                    className="rounded-2xl border border-slate-100 bg-slate-50 p-3.5"
                  >
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span className="truncate text-slate-700">{st.tag}</span>
                      <span
                        className={
                          st.pct >= 70 ? 'text-emerald-700' : 'text-rose-600'
                        }
                      >
                        {st.correct}/{st.total} ({st.pct}%)
                      </span>
                    </div>
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200">
                      <div
                        className={`h-full rounded-full ${
                          st.pct >= 70 ? 'bg-emerald-500' : 'bg-rose-500'
                        }`}
                        style={{ width: `${st.pct}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Wrong Questions Review */}
          {result.wrong_questions.length > 0 ? (
            <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="flex items-center gap-2 text-base font-extrabold text-rose-700">
                  <AlertCircle className="h-5 w-5" />
                  Chi tiết các câu cần ôn lại ({result.wrong_questions.length} câu)
                </h2>
                <button
                  type="button"
                  onClick={handleSendWrongToAi}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-indigo-700"
                >
                  <BrainCircuit className="h-4 w-4" />
                  <span>Gửi các câu sai cho AI chẩn đoán 3 dạng lỗi</span>
                </button>
              </div>

              {result.wrong_questions.map((w, idx) => (
                <div
                  key={w.question_id}
                  className="space-y-2.5 rounded-2xl border border-rose-100 bg-rose-50/40 p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-rose-700">Câu sai #{idx + 1}</span>
                    {w.skill_tag && (
                      <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-indigo-700 ring-1 ring-indigo-200">
                        {w.skill_tag}
                      </span>
                    )}
                  </div>

                  <RichContent content={w.content} className="font-bold text-slate-900" />
                  <QuestionMediaGallery media={w.media} slot="QUESTION" compact />

                  <div className="grid gap-2 text-xs sm:grid-cols-2">
                    <div className="rounded-xl bg-white p-2.5 ring-1 ring-rose-200">
                      <span className="font-bold text-rose-700">Đáp án bạn chọn: </span>
                      <RichContent
                        inline
                        content={w.your_answer || '(Bỏ trống)'}
                        className="font-semibold text-rose-900"
                      />
                    </div>
                    <div className="rounded-xl bg-white p-2.5 ring-1 ring-emerald-200">
                      <span className="font-bold text-emerald-700">Đáp án đúng: </span>
                      <RichContent
                        inline
                        content={w.correct_answer}
                        className="font-semibold text-emerald-900"
                      />
                    </div>
                  </div>

                  {(w.explanation ||
                    (w.media || []).some((m) => m.slot === 'EXPLANATION')) && (
                    <div className="rounded-xl bg-white/90 p-3 text-xs text-slate-700 ring-1 ring-slate-200/70">
                      <span className="font-extrabold text-indigo-700">Lời giải chi tiết:</span>
                      {w.explanation && <RichContent content={w.explanation} className="mt-1" />}
                      <QuestionMediaGallery media={w.media} slot="EXPLANATION" compact />
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-3xl bg-emerald-50 p-6 text-center text-sm font-extrabold text-emerald-800 ring-1 ring-emerald-200">
              Xuất sắc! Bạn đã trả lời đúng 100% các câu hỏi trong bộ đề này.
            </div>
          )}
        </section>
      ) : (
        /* ==================== 2-COLUMN LIVE EXAM ROOM ==================== */
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left Column: Questions */}
          <section className="space-y-4 lg:col-span-8">
            {questions.map((q, index) => {
              const qKey = String(q.id);
              const selectedVal = answers[qKey] ?? '';
              const isFlagged = Boolean(flagged[qKey]);

              return (
                <div
                  key={q.id}
                  id={`question-${q.id}`}
                  className={`rounded-3xl border bg-white p-5 shadow-sm transition sm:p-6 ${
                    isFlagged ? 'border-amber-300 ring-1 ring-amber-200' : 'border-slate-200'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-extrabold text-indigo-700">
                        Câu {index + 1} ·{' '}
                        {q.question_type === 'MCQ'
                          ? 'Trắc nghiệm'
                          : q.question_type === 'TRUE_FALSE'
                            ? 'Đúng / Sai'
                            : 'Trả lời ngắn'}
                      </span>
                      {q.skill_tag && (
                        <span className="text-xs font-semibold text-slate-400">{q.skill_tag}</span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        setFlagged((prev) => ({ ...prev, [qKey]: !prev[qKey] }))
                      }
                      className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-bold transition ${
                        isFlagged
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-slate-100 text-slate-500 hover:bg-amber-50 hover:text-amber-700'
                      }`}
                    >
                      <Flag className="h-3.5 w-3.5" />
                      <span>{isFlagged ? 'Đã gắn cờ' : 'Xem lại sau'}</span>
                    </button>
                  </div>

                  <div className="mt-3 text-sm font-bold text-slate-900 sm:text-base">
                    <RichContent content={q.content} />
                    <QuestionMediaGallery media={q.media} slot="QUESTION" />
                  </div>

                  {q.question_type === 'SHORT_ANSWER' ? (
                    <div className="mt-4">
                      <input
                        type="text"
                        value={selectedVal}
                        onChange={(e) =>
                          setAnswers((prev) => ({ ...prev, [qKey]: e.target.value }))
                        }
                        placeholder="Nhập đáp án ngắn của bạn..."
                        className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                      />
                    </div>
                  ) : (
                    <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
                      {(q.options_json || ['ĐÚNG', 'SAI']).map((opt, optIdx) => {
                        const active = selectedVal === opt;
                        return (
                          <button
                            key={optIdx}
                            type="button"
                            onClick={() => setAnswers((prev) => ({ ...prev, [qKey]: opt }))}
                            className={`rounded-2xl border px-4 py-3 text-left text-sm font-bold transition ${
                              active
                                ? 'border-indigo-600 bg-indigo-50 text-indigo-900 ring-2 ring-indigo-600/20'
                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-300 hover:bg-white'
                            }`}
                          >
                            <RichContent inline content={opt} />
                            {optIdx < OPTION_SLOTS.length && (
                              <QuestionMediaGallery
                                media={q.media}
                                slot={OPTION_SLOTS[optIdx]}
                                compact
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </section>

          {/* Right Column: Sticky Timer + Question Navigator */}
          <aside className="lg:col-span-4">
            <div className="kio-card sticky top-20 space-y-5 p-5">
              {/* Countdown Timer */}
              <div
                className={`rounded-2xl p-4 text-center shadow-sm ${
                  isLowTime
                    ? 'bg-gradient-to-r from-rose-600 to-rose-500 text-white ring-2 ring-rose-300'
                    : isWarnTime
                      ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-slate-950'
                      : 'bg-gradient-to-r from-[#3B7A14] to-[#4A931C] text-white'
                }`}
              >
                <div className="flex items-center justify-center gap-1.5 text-xs font-bold opacity-90">
                  {isLowTime || isWarnTime ? (
                    <AlertTriangle className="h-4 w-4" />
                  ) : (
                    <Clock className="h-4 w-4 text-amber-300" />
                  )}
                  <span>
                    {isLowTime
                      ? 'Sắp hết thời gian!'
                      : isWarnTime
                        ? 'Còn dưới 5 phút'
                        : 'Thời gian còn lại'}
                  </span>
                </div>
                <div className="kio-num mt-1 font-mono text-3xl font-extrabold tracking-tight">
                  {formatTimer(secondsLeft)}
                </div>
              </div>

              {/* Completion Progress Bar */}
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs font-extrabold text-slate-700">
                  <span>Tiến độ hoàn thành</span>
                  <span className="kio-num text-indigo-600">
                    {answeredCount}/{questions.length} ({examProgressPct}%)
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-indigo-600 to-emerald-500 transition-all duration-300"
                    style={{ width: `${examProgressPct}%` }}
                  />
                </div>
              </div>

              {/* Navigator Grid */}
              <div>
                <div className="mb-2.5 text-xs font-extrabold text-slate-700">
                  Bảng điều hướng câu hỏi
                </div>

                <div className="grid grid-cols-5 gap-2">
                  {questions.map((q, idx) => {
                    const qKey = String(q.id);
                    const isDone = Boolean((answers[qKey] || '').trim());
                    const isFlag = Boolean(flagged[qKey]);
                    let pill = 'border-slate-200 bg-slate-50 text-slate-600 hover:border-indigo-300';
                    if (isFlag) {
                      pill = 'border-amber-400 bg-amber-100 text-amber-900';
                    } else if (isDone) {
                      pill = 'border-emerald-500 bg-emerald-500 text-white shadow-sm';
                    }

                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => scrollToQuestion(q.id)}
                        className={`kio-num flex h-10 items-center justify-center rounded-xl border text-xs font-extrabold transition active:scale-95 ${pill}`}
                      >
                        {idx + 1}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-3 flex flex-wrap gap-3 text-[11px] font-semibold text-slate-500">
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> Đã làm
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2.5 w-2.5 rounded-full bg-amber-400" /> Xem lại
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2.5 w-2.5 rounded-full bg-slate-300" /> Chưa làm
                  </span>
                </div>
              </div>

              <button
                type="button"
                disabled={submitting}
                onClick={handleRequestSubmit}
                className="kio-btn-primary w-full py-3.5 text-sm"
              >
                <Send className="h-4 w-4" />
                <span>{submitting ? 'Đang chấm điểm...' : 'Nộp bài ngay'}</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      <ExamProctorWarningOverlay
        open={proctor.warningOverlayOpen}
        violationCount={proctor.violationCount}
        maxViolations={proctor.maxViolations}
        message={proctor.warningMessage}
        countdownSec={proctor.reenterCountdown}
        onReturnFullscreen={() => void proctor.dismissWarningAndReturnFullscreen()}
      />

      <ConfirmModal
        open={confirmOpen}
        title="Vẫn còn câu chưa trả lời"
        description={`Bạn còn ${unansweredCount} câu chưa chọn đáp án. Bạn có chắc chắn muốn nộp bài ngay bây giờ không?`}
        confirmText="Vẫn nộp bài"
        cancelText="Làm tiếp"
        onConfirm={() => void executeSubmit()}
        onCancel={() => setConfirmOpen(false)}
      />
    </main>
  );
}

export default function ExamRoomPage() {
  return (
    <RoleGuard>
      <ExamRoomPageContent />
    </RoleGuard>
  );
}
