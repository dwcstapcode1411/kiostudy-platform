'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  Award,
  BrainCircuit,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  HelpCircle,
  ImagePlus,
  Layers,
  Lightbulb,
  Loader2,
  RotateCcw,
  RotateCw,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Trophy,
  Users,
  XCircle,
} from 'lucide-react';
import { apiFetch, ApiError, formatVnd } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import RoleGuard from '@/components/RoleGuard';
import PlanStatusBadge from '@/components/billing/PlanStatusBadge';
import UpgradePromptModal from '@/components/billing/UpgradePromptModal';
import RichContent from '@/components/RichContent';
import { useToast } from '@/components/ui/ToastProvider';
import { PageSkeleton } from '@/components/ui/Skeleton';
import EmptyState from '@/components/ui/EmptyState';
import {
  OceanSectionBackdrop,
  WildlifeMascot,
} from '@/components/theme/WildlifeTheme';

interface SubjectOption {
  id: number;
  grade_level: number;
  subject_name: string;
}

interface QuotaInfo {
  used_today: number;
  daily_limit: number;
  remaining: number;
  exceeded: boolean;
  plan_code: string;
  plan_name: string;
}

interface DiagnoseResult {
  diagnosis_id: number;
  diagnosis: {
    summary_text: string;
    concept_gap_pct: number;
    operation_gap_pct: number;
    comprehension_gap_pct: number;
    root_cause: string;
    recommended_topics: string[];
    study_advice: string;
  };
  recommended_mentors: Array<{
    user_id: number;
    full_name: string;
    school_name: string;
    hourly_rate: string | number;
    rating_avg: string | number;
  }>;
}

interface FlashcardItem {
  front: string;
  back: string;
  tip?: string;
}

interface MinigameMcq {
  question: string;
  options: string[];
  correct_answer: string;
  explanation?: string;
}

interface ReviewLectureResult {
  deck_id?: number;
  title: string;
  bullet_summary: string[];
  key_concepts: string[];
  flashcards: FlashcardItem[];
  minigame_mcqs: MinigameMcq[];
}

interface SavedDeck {
  id: number;
  title: string;
  cards_json: FlashcardItem[];
  minigame_json: {
    bullet_summary?: string[];
    key_concepts?: string[];
    minigame_mcqs?: MinigameMcq[];
  } | null;
  mastery_pct: number;
  created_at: string;
}

interface SocraticMessage {
  role: 'student' | 'tutor';
  content: string;
  concept_reminder?: string;
  warmup_question?: string;
}

/** Nén & xoay ảnh bằng HTML5 Canvas tối đa 1024px */
async function processImageWithCanvas(
  file: File,
  rotationDeg = 0,
  maxDim = 1024
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((height / width) * maxDim);
          width = maxDim;
        } else {
          width = Math.round((width / height) * maxDim);
          height = maxDim;
        }
      }
      const rad = (rotationDeg * Math.PI) / 180;
      const isSwapped = rotationDeg % 180 !== 0;
      const canvas = document.createElement('canvas');
      canvas.width = isSwapped ? height : width;
      canvas.height = isSwapped ? width : height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(file);
        return;
      }
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(rad);
      ctx.drawImage(img, -width / 2, -height / 2, width, height);
      canvas.toBlob((blob) => resolve(blob || file), 'image/jpeg', 0.84);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Không thể xử lý tệp hình ảnh.'));
    };
    img.src = objectUrl;
  });
}

function GapDonutChart({
  concept,
  operation,
  comprehension,
}: {
  concept: number;
  operation: number;
  comprehension: number;
}) {
  const r = 42;
  const c = 2 * Math.PI * r;
  const seg1 = (concept / 100) * c;
  const seg2 = (operation / 100) * c;
  const seg3 = (comprehension / 100) * c;

  return (
    <div className="relative flex h-32 w-32 shrink-0 items-center justify-center">
      <svg viewBox="0 0 110 110" className="h-full w-full -rotate-90">
        <circle cx="55" cy="55" r={r} fill="none" stroke="#E2E8F0" strokeWidth="14" />
        <circle
          cx="55"
          cy="55"
          r={r}
          fill="none"
          stroke="#4A931C"
          strokeWidth="14"
          strokeDasharray={`${seg1} ${c}`}
          strokeDashoffset="0"
        />
        <circle
          cx="55"
          cy="55"
          r={r}
          fill="none"
          stroke="#0EA5E9"
          strokeWidth="14"
          strokeDasharray={`${seg2} ${c}`}
          strokeDashoffset={-seg1}
        />
        <circle
          cx="55"
          cy="55"
          r={r}
          fill="none"
          stroke="#F59E0B"
          strokeWidth="14"
          strokeDasharray={`${seg3} ${c}`}
          strokeDashoffset={-(seg1 + seg2)}
        />
      </svg>
      <div className="absolute text-center">
        <div className="text-lg font-extrabold text-slate-900">100%</div>
        <div className="text-[10px] font-bold text-slate-500">3 trục lỗi</div>
      </div>
    </div>
  );
}

function AiStudioContent() {
  const { user, loading: authLoading, refreshUser } = useAuth();
  const toast = useToast();
  const searchParams = useSearchParams();

  const initialTab =
    searchParams.get('tab') === 'review'
      ? 'review'
      : searchParams.get('tab') === 'socratic'
        ? 'socratic'
        : 'diagnose';

  const [activeTab, setActiveTab] = useState<'diagnose' | 'review' | 'socratic'>(initialTab);
  const [subjects, setSubjects] = useState<SubjectOption[]>([]);
  const [quota, setQuota] = useState<QuotaInfo | null>(null);
  const [savedDecks, setSavedDecks] = useState<SavedDeck[]>([]);
  const [quotaWarning, setQuotaWarning] = useState<string | null>(null);
  const [upgradeModalOpen, setUpgradeModalOpen] = useState(false);

  // Tab 1: Diagnose state (drag/drop + Ctrl+V + rotate/preview)
  const [diagSubjectId, setDiagSubjectId] = useState<string>('17');
  const [diagText, setDiagText] = useState('');
  const [diagFile, setDiagFile] = useState<File | null>(null);
  const [diagPreviewUrl, setDiagPreviewUrl] = useState<string | null>(null);
  const [diagRotation, setDiagRotation] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [diagLoading, setDiagLoading] = useState(false);
  const [diagResult, setDiagResult] = useState<DiagnoseResult | null>(null);

  // Tab 2: Review Lecture, 3D Flashcards (Space/Arrow shortcuts + mastery progress) & Minigame
  const [reviewResourceId, setReviewResourceId] = useState<string>(
    searchParams.get('resourceId') || ''
  );
  const [reviewTitle, setReviewTitle] = useState('');
  const [reviewText, setReviewText] = useState('');
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewResult, setReviewResult] = useState<ReviewLectureResult | null>(null);
  const [cardIndex, setCardIndex] = useState(0);
  const [cardFlipped, setCardFlipped] = useState(false);
  const [masteredMap, setMasteredMap] = useState<Record<number, boolean>>({});
  const [miniAnswers, setMiniAnswers] = useState<Record<number, string>>({});
  const [miniXpClaimed, setMiniXpClaimed] = useState(false);

  // Tab 3: Socratic Multi-turn Chat
  const [socraticRootQuestion, setSocraticRootQuestion] = useState('');
  const [socraticMessages, setSocraticMessages] = useState<SocraticMessage[]>([]);
  const [socraticInput, setSocraticInput] = useState('');
  const [socraticLoading, setSocraticLoading] = useState(false);

  const loadHistory = useCallback(async () => {
    if (!user) return;
    try {
      const hist = await apiFetch<{
        quota: QuotaInfo;
        flashcard_decks: SavedDeck[];
      }>('/api/ai/history');
      setQuota(hist.quota);
      setSavedDecks(hist.flashcard_decks || []);
    } catch {
      // ignore
    }
  }, [user]);

  useEffect(() => {
    async function loadSubjects() {
      try {
        const res = await apiFetch<{ subjects: SubjectOption[] }>('/api/curriculum/subjects');
        setSubjects(res.subjects || []);
      } catch {
        // ignore
      }
    }
    void loadSubjects();
  }, []);

  useEffect(() => {
    if (user) void loadHistory();
  }, [user, loadHistory]);

  // Load draft from exam room or question from Growth Journal (?tab=socratic&q=...)
  useEffect(() => {
    const tabParam = searchParams.get('tab');
    const qParam = searchParams.get('q');
    if (tabParam === 'socratic') {
      setActiveTab('socratic');
      if (qParam && qParam.trim()) {
        setSocraticRootQuestion(qParam.trim());
      }
    }

    if (searchParams.get('fromExam') === '1') {
      const raw = sessionStorage.getItem('kiostudy_ai_diagnose_draft');
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as { subject_grade_id?: number; content_text?: string };
          if (parsed.subject_grade_id) setDiagSubjectId(String(parsed.subject_grade_id));
          if (parsed.content_text) setDiagText(parsed.content_text);
          sessionStorage.removeItem('kiostudy_ai_diagnose_draft');
        } catch {
          // ignore
        }
      }
    }
  }, [searchParams]);

  // Image file selection helper + cleanup URL
  const attachImageFile = useCallback((file: File | null) => {
    setDiagPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return file ? URL.createObjectURL(file) : null;
    });
    setDiagFile(file);
    setDiagRotation(0);
  }, []);

  // Clipboard Ctrl+V image paste on Tab 1
  useEffect(() => {
    if (activeTab !== 'diagnose') return;
    function handlePaste(e: ClipboardEvent) {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (item.type.startsWith('image/')) {
          const pastedFile = item.getAsFile();
          if (pastedFile) {
            attachImageFile(pastedFile);
            toast.success('Đã dán ảnh bài làm từ bộ nhớ tạm!');
            break;
          }
        }
      }
    }
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [activeTab, attachImageFile, toast]);

  // Keyboard shortcuts for 3D Flashcards (Space = flip, ArrowLeft/ArrowRight = navigate)
  useEffect(() => {
    if (activeTab !== 'review' || !reviewResult?.flashcards?.length) return;
    const total = reviewResult.flashcards.length;

    function handleKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;

      if (e.code === 'Space') {
        e.preventDefault();
        setCardFlipped((v) => !v);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        setCardFlipped(false);
        setCardIndex((prev) => (prev + 1) % total);
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        setCardFlipped(false);
        setCardIndex((prev) => (prev > 0 ? prev - 1 : total - 1));
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeTab, reviewResult?.flashcards?.length]);

  async function handleDiagnose(e: React.FormEvent) {
    e.preventDefault();
    setQuotaWarning(null);
    setDiagLoading(true);
    try {
      let res: DiagnoseResult;
      if (diagFile) {
        const processedBlob = await processImageWithCanvas(diagFile, diagRotation, 1024);
        const formData = new FormData();
        formData.append('file', processedBlob, 'bailam.jpg');
        if (diagSubjectId) formData.append('subject_grade_id', diagSubjectId);
        if (diagText.trim()) formData.append('content_text', diagText.trim());
        res = await apiFetch<DiagnoseResult>('/api/ai/diagnose', {
          method: 'POST',
          body: formData,
        });
      } else {
        res = await apiFetch<DiagnoseResult>('/api/ai/diagnose', {
          method: 'POST',
          body: {
            subject_grade_id: diagSubjectId ? Number(diagSubjectId) : undefined,
            content_text: diagText.trim(),
          },
        });
      }
      setDiagResult(res);
      toast.success('Đã hoàn tất phân tích 3 trục lỗ hổng kiến thức!');
      await loadHistory();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'QUOTA_EXCEEDED') {
        setQuotaWarning(err.message);
        setUpgradeModalOpen(true);
      } else {
        toast.error(err instanceof ApiError ? err.message : 'Không thể phân tích bài làm lúc này.');
      }
    } finally {
      setDiagLoading(false);
    }
  }

  async function handleReviewLecture(e: React.FormEvent) {
    e.preventDefault();
    setQuotaWarning(null);
    setReviewLoading(true);
    setMiniAnswers({});
    setMiniXpClaimed(false);
    setMasteredMap({});
    setCardIndex(0);
    setCardFlipped(false);

    try {
      const payload: Record<string, unknown> = {};
      if (reviewResourceId) {
        payload.resource_id = Number(reviewResourceId);
      } else {
        payload.title = reviewTitle.trim() || 'Ghi chú ôn tập';
        payload.lecture_text = reviewText.trim();
        if (diagSubjectId) payload.subject_grade_id = Number(diagSubjectId);
      }

      const res = await apiFetch<ReviewLectureResult>('/api/ai/review-lecture', {
        method: 'POST',
        body: payload,
      });
      setReviewResult(res);
      toast.success(`Đã tạo ${res.flashcards.length} thẻ Flashcard 3D & Minigame ôn tập!`);
      await loadHistory();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'QUOTA_EXCEEDED') {
        setQuotaWarning(err.message);
        setUpgradeModalOpen(true);
      } else {
        toast.error(err instanceof ApiError ? err.message : 'Không thể tạo bộ Flashcard.');
      }
    } finally {
      setReviewLoading(false);
    }
  }

  async function handleMarkCardMastery(isMastered: boolean) {
    if (!reviewResult?.flashcards?.length) return;
    const nextMap = { ...masteredMap, [cardIndex]: isMastered };
    setMasteredMap(nextMap);

    const masteredCount = Object.values(nextMap).filter(Boolean).length;
    const pct = Math.round((masteredCount / reviewResult.flashcards.length) * 100);

    if (reviewResult.deck_id) {
      try {
        await apiFetch(`/api/ai/flashcards/${reviewResult.deck_id}/progress`, {
          method: 'PATCH',
          body: { mastery_pct: pct },
        });
        await loadHistory();
      } catch {
        // ignore silent save error
      }
    }

    toast.info(
      isMastered
        ? `Đã đánh dấu thuộc thẻ #${cardIndex + 1} (${pct}% bộ thẻ)`
        : `Đã đánh dấu ôn lại thẻ #${cardIndex + 1}`
    );

    if (cardIndex < reviewResult.flashcards.length - 1) {
      setCardFlipped(false);
      setCardIndex((prev) => prev + 1);
    }
  }

  async function handleSelectMiniAnswer(qIdx: number, opt: string) {
    if (!reviewResult || miniAnswers[qIdx]) return;
    const nextAnswers = { ...miniAnswers, [qIdx]: opt };
    setMiniAnswers(nextAnswers);

    const total = reviewResult.minigame_mcqs.length;
    if (Object.keys(nextAnswers).length === total && !miniXpClaimed) {
      const correctCount = reviewResult.minigame_mcqs.filter(
        (q, i) => nextAnswers[i] === q.correct_answer
      ).length;
      const xpBonus = Math.max(5, correctCount * 8);
      setMiniXpClaimed(true);

      if (reviewResult.deck_id) {
        try {
          await apiFetch(`/api/ai/flashcards/${reviewResult.deck_id}/progress`, {
            method: 'PATCH',
            body: {
              mastery_pct: Math.round((correctCount / Math.max(1, total)) * 100),
              xp_bonus: xpBonus,
            },
          });
          await refreshUser();
          toast.success(`Hoàn thành Minigame (${correctCount}/${total} câu đúng) · +${xpBonus} XP!`);
        } catch {
          // ignore
        }
      }
    }
  }

  async function handleSendSocratic(e: React.FormEvent) {
    e.preventDefault();
    const text = socraticInput.trim();
    if (!text) return;

    setQuotaWarning(null);
    const rootQ = socraticRootQuestion || text;
    if (!socraticRootQuestion) setSocraticRootQuestion(text);

    const nextHistory: SocraticMessage[] = [
      ...socraticMessages,
      { role: 'student', content: text },
    ];
    setSocraticMessages(nextHistory);
    setSocraticInput('');
    setSocraticLoading(true);

    try {
      const res = await apiFetch<{
        guiding_hint: string;
        concept_reminder: string;
        warmup_question: string;
      }>('/api/ai/hint-socratic', {
        method: 'POST',
        body: {
          question_text: rootQ,
          student_attempt: socraticMessages.length > 0 ? text : undefined,
          conversation_history: nextHistory.slice(-6).map((m) => ({
            role: m.role,
            content: m.content,
          })),
        },
      });

      setSocraticMessages((prev) => [
        ...prev,
        {
          role: 'tutor',
          content: res.guiding_hint,
          concept_reminder: res.concept_reminder,
          warmup_question: res.warmup_question,
        },
      ]);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'QUOTA_EXCEEDED') {
        setQuotaWarning(err.message);
        setUpgradeModalOpen(true);
      } else {
        toast.error(err instanceof ApiError ? err.message : 'Không thể phản hồi lúc này.');
      }
    } finally {
      setSocraticLoading(false);
    }
  }

  function openSavedDeck(deck: SavedDeck) {
    setReviewResult({
      deck_id: deck.id,
      title: deck.title,
      bullet_summary: deck.minigame_json?.bullet_summary || [],
      key_concepts: deck.minigame_json?.key_concepts || [],
      flashcards: Array.isArray(deck.cards_json) ? deck.cards_json : [],
      minigame_mcqs: deck.minigame_json?.minigame_mcqs || [],
    });
    setCardIndex(0);
    setCardFlipped(false);
    setMasteredMap({});
    setMiniAnswers({});
    setMiniXpClaimed(false);
  }

  if (authLoading) return <PageSkeleton />;

  if (!user) {
    return (
      <main className="mx-auto max-w-xl px-4 py-16">
        <EmptyState
          icon={BrainCircuit}
          title="Đăng nhập để mở Trung tâm AI Học tập"
          description="Phân tích 3 trục lỗ hổng kiến thức, tạo thẻ Flashcard 3D tự động và trao đổi gợi mở tư duy từng bước cùng Trợ lý AI."
          actionLabel="Đăng nhập ngay"
          actionHref="/auth"
        />
      </main>
    );
  }

  const currentCard = reviewResult?.flashcards?.[cardIndex];
  const masteredCount = Object.values(masteredMap).filter(Boolean).length;
  const masteryPct = reviewResult?.flashcards?.length
    ? Math.round((masteredCount / reviewResult.flashcards.length) * 100)
    : 0;
  const miniTotal = reviewResult?.minigame_mcqs?.length || 0;
  const miniAnsweredCount = Object.keys(miniAnswers).length;
  const miniCorrectCount = reviewResult
    ? reviewResult.minigame_mcqs.filter((q, i) => miniAnswers[i] === q.correct_answer).length
    : 0;
  const quotaPct = quota
    ? Math.min(100, Math.round((quota.used_today / Math.max(1, quota.daily_limit)) * 100))
    : 0;

  return (
    <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
      {/* Header + Quota Bar — Sinh cảnh Đại dương Tri thức với Bạn Cá voi thông thái */}
      <section className="relative overflow-hidden rounded-[28px] border-2 border-[#BFE8F7] p-6 pb-12 text-[#1B3142] shadow-kio-ocean sm:p-7 sm:pb-14">
        <OceanSectionBackdrop compact />
        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <WildlifeMascot animal="whale" size={82} className="hidden sm:block" />
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#93E2FA] bg-white/95 px-3.5 py-1 text-xs font-extrabold text-[#1B3142] shadow-kio-sm">
                <Sparkles className="h-3.5 w-3.5 text-[#0284C7]" /> ĐẠI DƯƠNG TRI THỨC · AI ĐỊNH HƯỚNG TƯ DUY
              </span>
              <h1 className="kio-title-sticker-ocean mt-2 text-2xl font-extrabold tracking-tight sm:text-3xl">
                Trung tâm Trợ lý AI KIOSTUDY
              </h1>
            </div>
          </div>

          {quota && (
            <div className="kio-num min-w-[260px] rounded-2xl border-2 border-[#BFE8F7] bg-white/95 p-3.5 shadow-kio-sm">
              <div className="flex items-center justify-between gap-2 text-xs font-extrabold text-[#1B3142]">
                <span>
                  {quota.used_today} / {quota.daily_limit} lượt AI hôm nay
                </span>
                <PlanStatusBadge size="sm" />
              </div>
              <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-ocean-100">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#0284C7] via-[#468216] to-[#FDB827] transition-all duration-300"
                  style={{ width: `${quotaPct}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {/* 3 Segmented Pill Tabs — Navy điểm nhấn */}
        <div className="relative mt-6 inline-flex flex-wrap gap-1.5 rounded-2xl border-2 border-[#BFE8F7] bg-white/95 p-1.5 shadow-kio-sm">
          {[
            { key: 'diagnose' as const, label: '1. Chẩn đoán 3 trục lỗi', icon: BrainCircuit },
            { key: 'review' as const, label: '2. Flashcard 3D & Luyện nhanh', icon: Layers },
            { key: 'socratic' as const, label: '3. Gợi mở tư duy (Chat Socratic)', icon: Lightbulb },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => {
                  setActiveTab(t.key);
                  setQuotaWarning(null);
                }}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-extrabold transition duration-200 ${
                  activeTab === t.key
                    ? 'bg-[#1B3142] text-white shadow-sm'
                    : 'text-[#1B3142] hover:bg-ocean-100'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {quotaWarning && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-3.5 text-sm font-bold text-amber-900">
          <span>{quotaWarning}</span>
          <button
            type="button"
            onClick={() => setUpgradeModalOpen(true)}
            className="rounded-xl bg-indigo-600 px-4 py-1.5 text-xs font-extrabold text-white transition hover:bg-indigo-700"
          >
            Nâng cấp gói Plus / Combo 5 HS
          </button>
        </div>
      )}

      {/* ==================== TAB 1: CHẨN ĐOÁN 3 TRỤC LỖI ==================== */}
      {activeTab === 'diagnose' && (
        <section className="grid gap-8 lg:grid-cols-12">
          <form
            onSubmit={(e) => void handleDiagnose(e)}
            className="kio-card space-y-4 p-6 lg:col-span-5"
          >
            <h2 className="text-lg font-bold text-slate-900">Gửi bài làm để AI phân tích</h2>

            <div>
              <label className="kio-label">Chọn môn học &amp; khối lớp</label>
              <select
                value={diagSubjectId}
                onChange={(e) => setDiagSubjectId(e.target.value)}
                className="kio-input font-semibold"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.subject_name} (Lớp {s.grade_level})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="kio-label">Nội dung bài làm sai / câu hỏi đang vướng</label>
              <textarea
                rows={4}
                value={diagText}
                onChange={(e) => setDiagText(e.target.value)}
                placeholder="Dán nội dung bài làm hoặc câu hỏi cần phân tích..."
                className="kio-textarea"
              />
            </div>

            {/* Drag & Drop + Ctrl+V + Preview + Rotate + Replace */}
            <div>
              <label className="kio-label">
                Tải ảnh bài làm (Kéo-thả, chọn tệp hoặc dán Ctrl+V)
              </label>

              {diagPreviewUrl ? (
                <div className="space-y-2.5 rounded-2xl border border-indigo-200/90 bg-indigo-50/40 p-3">
                  <div className="flex aspect-[16/10] w-full items-center justify-center overflow-hidden rounded-xl border border-slate-200/80 bg-white p-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={diagPreviewUrl}
                      alt="Xem trước ảnh bài làm"
                      style={{ transform: `rotate(${diagRotation}deg)` }}
                      className="max-h-full max-w-full rounded-lg object-contain transition-transform duration-200"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="max-w-[160px] truncate text-xs font-semibold text-slate-600">
                      {diagFile?.name || 'Ảnh đã dán'}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setDiagRotation((r) => (r + 90) % 360)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-xl bg-white px-2.5 py-1 text-xs font-semibold text-indigo-700 ring-1 ring-indigo-200 transition hover:bg-indigo-50"
                      >
                        <RotateCw className="h-3.5 w-3.5" /> Xoay
                      </button>
                      <label className="inline-flex min-h-[34px] cursor-pointer items-center gap-1 rounded-xl bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 transition hover:bg-slate-50">
                        <ImagePlus className="h-3.5 w-3.5 text-indigo-600" /> Đổi ảnh
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => attachImageFile(e.target.files?.[0] || null)}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => attachImageFile(null)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-xl bg-white px-2.5 py-1 text-xs font-semibold text-rose-600 ring-1 ring-rose-200 transition hover:bg-rose-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Xóa
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <label
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    const f = e.dataTransfer.files?.[0];
                    if (f && f.type.startsWith('image/')) attachImageFile(f);
                  }}
                  className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-5 text-center transition ${
                    isDragging
                      ? 'border-indigo-500 bg-indigo-50'
                      : 'border-slate-300 bg-slate-50 hover:border-indigo-400 hover:bg-indigo-50/40'
                  }`}
                >
                  <ImagePlus className="h-5 w-5 text-indigo-600" />
                  <span className="mt-2 text-xs font-semibold text-slate-700">
                    Kéo thả ảnh vào đây, bấm chọn tệp hoặc nhấn Ctrl+V
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => attachImageFile(e.target.files?.[0] || null)}
                  />
                </label>
              )}

              <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                <span>Ảnh bài làm được bảo mật và tự động xóa sau khi phân tích</span>
              </div>
            </div>

            <button
              type="submit"
              disabled={diagLoading || (!diagText.trim() && !diagFile)}
              className="kio-btn-primary w-full py-3"
            >
              {diagLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <BrainCircuit className="h-4 w-4" />
              )}
              <span>{diagLoading ? 'Đang phân tích bài làm...' : 'Chẩn đoán 3 trục lỗi ngay'}</span>
            </button>
          </form>

          {/* Diagnosis Result */}
          <div className="space-y-5 lg:col-span-7">
            {diagResult ? (
              <div className="space-y-5 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-lg font-extrabold text-slate-900">
                    Kết quả phân tích 3 trục kiến thức
                  </h3>
                  <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-700">
                    Hoàn tất
                  </span>
                </div>

                <div className="rounded-2xl bg-indigo-50/70 p-4">
                  <RichContent content={diagResult.diagnosis.summary_text} className="font-semibold" />
                </div>

                {/* Donut + 3 Bars */}
                <div className="flex flex-col items-center gap-6 sm:flex-row">
                  <GapDonutChart
                    concept={diagResult.diagnosis.concept_gap_pct}
                    operation={diagResult.diagnosis.operation_gap_pct}
                    comprehension={diagResult.diagnosis.comprehension_gap_pct}
                  />
                  <div className="w-full flex-1 space-y-3">
                    {[
                      { label: 'Khái niệm / Định lý', pct: diagResult.diagnosis.concept_gap_pct, bar: 'bg-indigo-600', bg: 'bg-indigo-100', text: 'text-indigo-700' },
                      { label: 'Thao tác / Biến đổi', pct: diagResult.diagnosis.operation_gap_pct, bar: 'bg-sky-500', bg: 'bg-sky-100', text: 'text-sky-700' },
                      { label: 'Đọc hiểu đề / Điều kiện', pct: diagResult.diagnosis.comprehension_gap_pct, bar: 'bg-amber-500', bg: 'bg-amber-100', text: 'text-amber-700' },
                    ].map((axis) => (
                      <div key={axis.label}>
                        <div className="mb-1 flex justify-between text-xs font-extrabold">
                          <span className={axis.text}>{axis.label}</span>
                          <span>{axis.pct}%</span>
                        </div>
                        <div className={`h-3 overflow-hidden rounded-full ${axis.bg}`}>
                          <div className={`h-full rounded-full ${axis.bar}`} style={{ width: `${axis.pct}%` }} />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
                    <div className="text-xs font-extrabold uppercase text-slate-500">
                      Bước sai &amp; Nguyên nhân gốc
                    </div>
                    <RichContent content={diagResult.diagnosis.root_cause} className="mt-1.5 text-xs" />
                  </div>
                  <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
                    <div className="text-xs font-extrabold uppercase text-slate-500">
                      Lộ trình tự sửa bài
                    </div>
                    <RichContent content={diagResult.diagnosis.study_advice} className="mt-1.5 text-xs" />
                  </div>
                </div>

                {/* Clickable Recommended Topics -> /curriculum?q=... */}
                <div>
                  <div className="mb-2 text-xs font-extrabold uppercase text-slate-500">
                    Chuyên đề cần ôn tập (bấm để mở bài giảng / đề thi)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {diagResult.diagnosis.recommended_topics.map((topic, idx) => (
                      <Link
                        key={idx}
                        href={`/curriculum?q=${encodeURIComponent(topic)}`}
                        className="rounded-full bg-amber-100 px-3 py-1.5 text-xs font-bold text-amber-900 transition hover:bg-amber-200"
                      >
                        #{topic} →
                      </Link>
                    ))}
                  </div>
                </div>

                {/* Suggested Mentors */}
                {diagResult.recommended_mentors.length > 0 && (
                  <div className="border-t border-slate-100 pt-4">
                    <div className="mb-3 flex items-center gap-2 text-xs font-extrabold uppercase text-emerald-700">
                      <Award className="h-4 w-4" />
                      <span>Cố vấn kiểm duyệt 3 bước gợi ý</span>
                    </div>
                    <div className="space-y-2.5">
                      {diagResult.recommended_mentors.map((m) => (
                        <div
                          key={m.user_id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/50 p-3.5"
                        >
                          <div>
                            <div className="text-sm font-extrabold text-slate-900">
                              {m.full_name} · <span className="text-amber-600">{m.rating_avg} ★</span>
                            </div>
                            <div className="text-xs text-slate-600">
                              {m.school_name} · {formatVnd(m.hourly_rate)}/buổi
                            </div>
                          </div>
                          <div className="flex gap-2">
                            <Link
                              href="/social"
                              className="inline-flex items-center gap-1 rounded-xl bg-white px-3 py-1.5 text-xs font-bold text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-50"
                            >
                              <Users className="h-3.5 w-3.5" /> Tìm bạn học
                            </Link>
                            <Link
                              href="/mentors"
                              className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                            >
                              Đặt buổi học thử
                            </Link>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <EmptyState
                icon={BrainCircuit}
                title="Chưa có kết quả phân tích"
                description="Nhập nội dung bài làm sai, kéo-thả ảnh hoặc nhấn Ctrl+V để AI chỉ rõ lỗ hổng Khái niệm – Thao tác – Đọc hiểu."
              />
            )}
          </div>
        </section>
      )}

      {/* ==================== TAB 2: FLASHCARD 3D & MINIGAME ==================== */}
      {activeTab === 'review' && (
        <section className="grid gap-8 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-5">
            <form
              onSubmit={(e) => void handleReviewLecture(e)}
              className="kio-card space-y-4 p-6"
            >
              <h2 className="text-lg font-bold text-slate-900">
                Tạo bộ Flashcard 3D &amp; Luyện nhanh
              </h2>

              {reviewResourceId ? (
                <div className="flex items-center justify-between rounded-xl bg-indigo-50 px-3.5 py-2.5 text-xs font-bold text-indigo-800">
                  <span>Đang chọn bài giảng từ Kho học liệu #{reviewResourceId}</span>
                  <button
                    type="button"
                    onClick={() => setReviewResourceId('')}
                    className="text-indigo-600 underline"
                  >
                    Tự dán ghi chú
                  </button>
                </div>
              ) : (
                <>
                  <div>
                    <label className="kio-label">Tiêu đề bài học</label>
                    <input
                      type="text"
                      value={reviewTitle}
                      onChange={(e) => setReviewTitle(e.target.value)}
                      placeholder="VD: Hàm số bậc hai & Parabol..."
                      className="kio-input"
                    />
                  </div>
                  <div>
                    <label className="kio-label">Nội dung bài giảng / ghi chú</label>
                    <textarea
                      rows={5}
                      value={reviewText}
                      onChange={(e) => setReviewText(e.target.value)}
                      placeholder="Dán nội dung bài giảng hoặc ghi chú trên lớp (tối thiểu 20 ký tự)..."
                      className="kio-textarea"
                    />
                  </div>
                </>
              )}

              <button
                type="submit"
                disabled={reviewLoading || (!reviewResourceId && reviewText.trim().length < 20)}
                className="kio-btn-primary w-full py-3"
              >
                {reviewLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Layers className="h-4 w-4" />
                )}
                <span>{reviewLoading ? 'Đang tạo bộ thẻ...' : 'Tạo Flashcard 3D ngay'}</span>
              </button>
            </form>

            {/* Saved Flashcard Decks */}
            <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
              <h3 className="text-sm font-extrabold text-slate-900">
                Bộ Flashcard đã lưu ({savedDecks.length})
              </h3>
              <div className="mt-3 space-y-2">
                {savedDecks.map((deck) => (
                  <button
                    key={deck.id}
                    type="button"
                    onClick={() => openSavedDeck(deck)}
                    className="flex w-full items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-left text-xs font-bold text-slate-800 transition hover:border-indigo-400 hover:bg-indigo-50"
                  >
                    <span className="truncate">{deck.title}</span>
                    <span className="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-800">
                      {deck.mastery_pct}% thuộc
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 3D Flashcards + Keyboard Shortcuts + Mastery + Minigame */}
          <div className="space-y-6 lg:col-span-7">
            {reviewResult ? (
              <>
                <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-lg font-extrabold text-slate-900">{reviewResult.title}</h3>
                    <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-extrabold text-emerald-800">
                      Mức thuộc: {masteryPct}%
                    </span>
                  </div>

                  {reviewResult.bullet_summary.length > 0 && (
                    <ul className="mt-3 space-y-1.5 rounded-2xl bg-slate-50 p-4 text-xs text-slate-700">
                      {reviewResult.bullet_summary.map((b, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-600" />
                          <RichContent inline content={b} />
                        </li>
                      ))}
                    </ul>
                  )}

                  {currentCard && (
                    <div className="mt-5">
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-500">
                        <span>
                          Thẻ {cardIndex + 1} / {reviewResult.flashcards.length}
                        </span>
                        <span className="text-[11px] text-indigo-600">
                          Phím tắt: Space (Lật thẻ) · ← / → (Chuyển thẻ)
                        </span>
                      </div>

                      <div
                        onClick={() => setCardFlipped((v) => !v)}
                        className="perspective-1000 h-56 w-full cursor-pointer select-none"
                      >
                        <div
                          className={`preserve-3d relative h-full w-full transition-transform duration-500 ${
                            cardFlipped ? 'rotate-y-180' : ''
                          }`}
                        >
                          <div className="backface-hidden absolute inset-0 flex flex-col items-center justify-center rounded-3xl bg-gradient-to-br from-indigo-600 to-sky-500 p-6 text-center text-white shadow-md">
                            <span className="rounded-full bg-white/20 px-3 py-0.5 text-[10px] font-extrabold uppercase">
                              Mặt trước · Câu hỏi
                            </span>
                            <div className="mt-3 text-base font-extrabold leading-snug text-white">
                              <RichContent content={currentCard.front} className="text-white [&_p]:text-white [&_strong]:text-white" />
                            </div>
                          </div>

                          <div className="backface-hidden rotate-y-180 absolute inset-0 flex flex-col items-center justify-center rounded-3xl border-2 border-indigo-200 bg-amber-50 p-6 text-center shadow-md">
                            <span className="rounded-full bg-amber-200 px-3 py-0.5 text-[10px] font-extrabold uppercase text-amber-900">
                              Mặt sau · Kiến thức chuẩn
                            </span>
                            <div className="mt-3 text-sm font-extrabold text-slate-900">
                              <RichContent content={currentCard.back} />
                            </div>
                            {currentCard.tip && (
                              <p className="mt-2 text-xs font-semibold text-indigo-700">
                                Mẹo nhớ: {currentCard.tip}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Navigation + Mastery buttons */}
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setCardFlipped(false);
                              setCardIndex((prev) =>
                                prev > 0 ? prev - 1 : reviewResult.flashcards.length - 1
                              );
                            }}
                            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                          >
                            <ChevronLeft className="h-4 w-4" /> Trước
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCardFlipped(false);
                              setCardIndex((prev) => (prev + 1) % reviewResult.flashcards.length);
                            }}
                            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                          >
                            Tiếp <ChevronRight className="h-4 w-4" />
                          </button>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleMarkCardMastery(false)}
                            className="inline-flex items-center gap-1 rounded-xl bg-amber-100 px-3.5 py-2 text-xs font-extrabold text-amber-900 hover:bg-amber-200"
                          >
                            <RotateCcw className="h-3.5 w-3.5" /> Ôn lại
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleMarkCardMastery(true)}
                            className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-emerald-700"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> Đã thuộc
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Minigame 5 câu với thanh tiến độ + phản hồi tức thì + cộng XP */}
                {miniTotal > 0 && (
                  <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
                    <div className="flex items-center justify-between">
                      <h3 className="text-base font-extrabold text-slate-900">
                        Luyện nhanh ({miniAnsweredCount}/{miniTotal} câu)
                      </h3>
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-3 py-1 text-xs font-extrabold text-amber-900">
                        <Trophy className="h-3.5 w-3.5 text-amber-600" /> Đúng {miniCorrectCount}/
                        {miniTotal}
                      </span>
                    </div>

                    <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-indigo-600 transition-all"
                        style={{ width: `${Math.round((miniAnsweredCount / miniTotal) * 100)}%` }}
                      />
                    </div>

                    {reviewResult.minigame_mcqs.map((q, idx) => {
                      const chosen = miniAnswers[idx];
                      const answered = Boolean(chosen);
                      return (
                        <div key={idx} className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
                          <div className="text-sm font-extrabold text-slate-900">
                            <span className="mr-1.5 text-indigo-700">Câu {idx + 1}:</span>
                            <RichContent inline content={q.question} />
                          </div>
                          <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                            {q.options.map((opt, oIdx) => {
                              const isCorrect = opt === q.correct_answer;
                              const isPicked = chosen === opt;
                              let btnClass =
                                'border-slate-200 bg-white text-slate-700 hover:border-indigo-300';
                              if (answered) {
                                if (isCorrect) {
                                  btnClass = 'border-emerald-500 bg-emerald-50 text-emerald-900';
                                } else if (isPicked) {
                                  btnClass = 'border-rose-400 bg-rose-50 text-rose-800';
                                }
                              }

                              return (
                                <button
                                  key={oIdx}
                                  type="button"
                                  disabled={answered}
                                  onClick={() => void handleSelectMiniAnswer(idx, opt)}
                                  className={`flex items-center justify-between rounded-xl border px-3 py-2 text-left text-xs font-bold transition ${btnClass}`}
                                >
                                  <RichContent inline content={opt} />
                                  {answered && isCorrect && (
                                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                                  )}
                                  {answered && isPicked && !isCorrect && (
                                    <XCircle className="h-4 w-4 shrink-0 text-rose-600" />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                          {answered && q.explanation && (
                            <div className="mt-2.5 rounded-xl bg-white p-2.5 text-xs text-slate-700 ring-1 ring-slate-200/70">
                              <strong className="text-indigo-700">Giải thích: </strong>
                              <RichContent inline content={q.explanation} />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            ) : (
              <EmptyState
                icon={Layers}
                title="Chưa chọn bộ Flashcard nào"
                description="Chọn một bộ thẻ đã lưu bên trái hoặc dán bài giảng để AI tự động tạo thẻ lật 3D và 5 câu luyện nhanh."
              />
            )}
          </div>
        </section>
      )}

      {/* ==================== TAB 3: SOCRATIC MULTI-TURN CHAT ==================== */}
      {activeTab === 'socratic' && (
        <section className="mx-auto max-w-4xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-6 py-4">
            <div>
              <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
                <Lightbulb className="h-5 w-5 text-amber-500" />
                Trợ lý gợi mở tư duy từng bước (Socratic)
              </h2>
              <p className="text-xs text-slate-500">
                Trao đổi nhiều lượt tự nhiên — AI dẫn dắt để bạn tự tìm ra cách giải thay vì giải hộ.
              </p>
            </div>
            {socraticMessages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSocraticMessages([]);
                  setSocraticRootQuestion('');
                  setSocraticInput('');
                }}
                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-100"
              >
                Bắt đầu bài mới
              </button>
            )}
          </div>

          <div className="min-h-[360px] max-h-[520px] space-y-4 overflow-y-auto p-6">
            {socraticMessages.length === 0 ? (
              <div className="py-12 text-center">
                <HelpCircle className="mx-auto h-10 w-10 text-amber-300" />
                <p className="mt-3 text-sm font-bold text-slate-700">
                  Nhập câu hỏi hoặc bước giải bạn đang bí bên dưới
                </p>
                <div className="mt-1.5 text-xs text-slate-500">
                  <span>Ví dụ: </span>
                  <RichContent inline content="Tìm giá trị nhỏ nhất của hàm số $y = x^2 - 6x + 14$" />
                </div>
              </div>
            ) : (
              socraticMessages.map((msg, idx) => (
                <div
                  key={idx}
                  className={`flex ${msg.role === 'student' ? 'justify-end' : 'justify-start'}`}
                >
                  {msg.role === 'student' ? (
                    <div className="max-w-[80%] rounded-2xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white shadow-sm">
                      <RichContent
                        content={msg.content}
                        className="text-white [&_p]:text-white [&_strong]:text-white"
                      />
                    </div>
                  ) : (
                    <div className="max-w-[85%] space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm">
                      <RichContent content={msg.content} />
                      {msg.concept_reminder && (
                        <div className="rounded-xl bg-sky-50 px-3 py-2 text-xs text-sky-950 ring-1 ring-sky-200/70">
                          <strong className="text-sky-700">Nhắc lại khái niệm: </strong>
                          <RichContent inline content={msg.concept_reminder} />
                        </div>
                      )}
                      {msg.warmup_question && (
                        <div className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-950 ring-1 ring-amber-200/70">
                          <strong className="text-amber-700">Thử bước này nhé: </strong>
                          <RichContent inline content={msg.warmup_question} />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}
            {socraticLoading && (
              <div className="text-xs font-semibold text-indigo-600">
                Trợ lý đang suy nghĩ gợi ý tiếp theo...
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => void handleSendSocratic(e)}
            className="flex gap-2.5 border-t border-slate-200 bg-white p-4"
          >
            <input
              type="text"
              value={socraticInput}
              onChange={(e) => setSocraticInput(e.target.value)}
              placeholder={
                socraticMessages.length === 0
                  ? 'Nhập bài tập hoặc câu hỏi em đang vướng...'
                  : 'Trả lời gợi ý trên hoặc nhập bước làm tiếp theo của em...'
              }
              className="kio-input flex-1"
            />
            <button
              type="submit"
              disabled={socraticLoading || !socraticInput.trim()}
              className="kio-btn-primary shrink-0 px-5"
            >
              {socraticLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              <span>Gửi</span>
            </button>
          </form>
        </section>
      )}

      <UpgradePromptModal
        open={upgradeModalOpen}
        title="Hết lượt AI miễn phí hôm nay"
        description="Nâng cấp gói Plus (50 lượt AI/ngày), gói Pro (100 lượt AI/ngày) hoặc tham gia Combo Nhóm 5 học sinh để tiếp tục Chẩn đoán 3 trục lỗi, tạo Flashcard 3D và hỏi Trợ lý Socratic không giới hạn cảm hứng!"
        suggestedPlanCode="PLUS"
        onClose={() => setUpgradeModalOpen(false)}
      />
    </main>
  );
}

export default function AiStudioPage() {
  return (
    <RoleGuard>
      <Suspense fallback={<PageSkeleton />}>
        <AiStudioContent />
      </Suspense>
    </RoleGuard>
  );
}
