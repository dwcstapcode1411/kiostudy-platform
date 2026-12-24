'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  Archive,
  BookOpen,
  BrainCircuit,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Download,
  Edit3,
  Heart,
  HelpCircle,
  Lock,
  MoonStar,
  PhoneCall,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import RoleGuard from '@/components/RoleGuard';
import RichContent from '@/components/RichContent';
import StarSkyHeader, { type SkyEntryPoint } from '@/components/journal/StarSkyHeader';
import WeeklyTabSection, { type WeeklyDataPayload } from '@/components/journal/WeeklyTabSection';
import { useToast } from '@/components/ui/ToastProvider';
import ConfirmModal from '@/components/ui/ConfirmModal';
import { PageSkeleton } from '@/components/ui/Skeleton';

type JournalMood = 'EXCITED' | 'CALM' | 'TIRED' | 'OVERWHELMED';
type JournalTab = 'tonight' | 'gaps' | 'weekly' | 'entries' | 'backup';

interface JournalEntry {
  id: number;
  entry_date: string;
  subject_name: string | null;
  taught_topic: string;
  learned_more: string | null;
  level_before: number | null;
  level_after: number | null;
  why_question: string | null;
  knowledge_gap: string | null;
  gap_resolved: boolean;
  gap_resolution_note: string | null;
  gap_resolved_at: string | null;
  helped_nickname: string | null;
  helped_detail: string | null;
  self_started: boolean;
  mood: JournalMood;
  small_joy: string | null;
}

interface OverviewPayload {
  month: string;
  today: string;
  sky_entries: SkyEntryPoint[];
  totals: {
    total_entries: number;
    total_helped: number;
    total_gaps_resolved: number;
    open_gaps_count: number;
    today_written: boolean;
    consecutive_overwhelmed_days: number;
  };
  today_context: {
    exams: Array<{ title: string; subject_name: string | null; score: number }>;
    study_rooms: Array<{ title: string; focused_minutes: number }>;
    arenas: Array<{ title: string; score: number; rank_position: number }>;
  };
  available_months: string[];
}

const SUBJECTS = [
  'Toán',
  'Ngữ văn',
  'Tiếng Anh',
  'Vật lí',
  'Hóa học',
  'Sinh học',
  'Lịch sử',
  'Địa lí',
  'Tin học',
  'Môn khác',
];

const MOOD_OPTIONS: Array<{
  value: JournalMood;
  label: string;
  desc: string;
  activeCls: string;
}> = [
  {
    value: 'EXCITED',
    label: 'Hào hứng',
    desc: 'Học thấy vào và có cảm hứng',
    activeCls: 'border-amber-400 bg-amber-50 text-amber-900 ring-2 ring-amber-200',
  },
  {
    value: 'CALM',
    label: 'Bình tĩnh',
    desc: 'Nhịp học đều, nhẹ nhàng',
    activeCls: 'border-sky-400 bg-sky-50 text-sky-900 ring-2 ring-sky-200',
  },
  {
    value: 'TIRED',
    label: 'Hơi mệt',
    desc: 'Cần nghỉ ngơi sớm hơn chút',
    activeCls: 'border-slate-400 bg-slate-100 text-slate-900 ring-2 ring-slate-200',
  },
  {
    value: 'OVERWHELMED',
    label: 'Quá tải',
    desc: 'Thấy hơi nặng đầu hoặc áp lực',
    activeCls: 'border-rose-400 bg-rose-50 text-rose-900 ring-2 ring-rose-200',
  },
];

function getTodayVietnamYmd(): string {
  const now = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return now.toISOString().slice(0, 10);
}

function getDraftStorageKey(ymd: string): string {
  return `kiostudy_journal_draft_${ymd}`;
}

export default function StudentJournalPage() {
  return (
    <RoleGuard allowedRoles={['STUDENT']}>
      <Suspense fallback={<PageSkeleton />}>
        <StudentJournalContent />
      </Suspense>
    </RoleGuard>
  );
}

function StudentJournalContent() {
  const { user, refreshUser } = useAuth();
  const toast = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const initialTabParam = searchParams.get('tab');
  const initialTab: JournalTab =
    initialTabParam === 'gaps' ||
    initialTabParam === 'weekly' ||
    initialTabParam === 'entries' ||
    initialTabParam === 'backup'
      ? initialTabParam
      : 'tonight';

  const [activeTab, setActiveTab] = useState<JournalTab>(initialTab);
  useEffect(() => {
    const t = searchParams.get('tab');
    if (t === 'tonight' || t === 'gaps' || t === 'weekly' || t === 'entries' || t === 'backup') {
      setActiveTab(t);
    }
  }, [searchParams]);

  const todayFallback = useMemo(() => getTodayVietnamYmd(), []);
  const [selectedMonth, setSelectedMonth] = useState(todayFallback.slice(0, 7));
  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);

  // Tab 1: Form Tối nay
  const [entryDate, setEntryDate] = useState(todayFallback);
  const [subjectName, setSubjectName] = useState('Toán');
  const [taughtTopic, setTaughtTopic] = useState('');
  const [learnedMore, setLearnedMore] = useState('');
  const [levelBefore, setLevelBefore] = useState<number | null>(null);
  const [levelAfter, setLevelAfter] = useState<number | null>(null);
  const [whyQuestion, setWhyQuestion] = useState('');
  const [knowledgeGap, setKnowledgeGap] = useState('');
  const [helpedNickname, setHelpedNickname] = useState('');
  const [helpedDetail, setHelpedDetail] = useState('');
  const [selfStarted, setSelfStarted] = useState(false);
  const [mood, setMood] = useState<JournalMood>('CALM');
  const [smallJoy, setSmallJoy] = useState('');
  const [loadingEntry, setLoadingEntry] = useState(false);
  const [savingEntry, setSavingEntry] = useState(false);
  const [wellnessNudge, setWellnessNudge] = useState(false);
  const [hasExistingForDate, setHasExistingForDate] = useState(false);

  // Tab 2: Chỗ còn hổng
  const [gaps, setGaps] = useState<JournalEntry[]>([]);
  const [gapStatusFilter, setGapStatusFilter] = useState<'OPEN' | 'RESOLVED' | 'ALL'>('OPEN');
  const [gapSubjectFilter, setGapSubjectFilter] = useState('ALL');
  const [resolvingDate, setResolvingDate] = useState<string | null>(null);
  const [resolutionNoteInput, setResolutionNoteInput] = useState('');
  const [busyGapDate, setBusyGapDate] = useState<string | null>(null);

  // Tab 3: Nhìn lại tuần
  const [weeklyData, setWeeklyData] = useState<WeeklyDataPayload | null>(null);
  const [loadingWeekly, setLoadingWeekly] = useState(false);

  // Tab 4: Đã ghi
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [entrySearch, setEntrySearch] = useState('');
  const [entrySubjectFilter, setEntrySubjectFilter] = useState('ALL');
  const [entryMoodFilter, setEntryMoodFilter] = useState<'ALL' | JournalMood>('ALL');
  const [deleteTargetDate, setDeleteTargetDate] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Tab 5: Cất giữ & Quyền riêng tư
  const [importJsonText, setImportJsonText] = useState('');
  const [importing, setImporting] = useState(false);
  const [copiedBackup, setCopiedBackup] = useState(false);

  const loadOverview = useCallback(async (ym: string) => {
    try {
      const res = await apiFetch<OverviewPayload>(`/api/journal/overview?month=${ym}`);
      setOverview(res);
      if (res.totals.consecutive_overwhelmed_days >= 3) {
        setWellnessNudge(true);
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải bầu trời sao nhật ký.');
    } finally {
      setLoadingOverview(false);
    }
  }, [toast]);

  const loadEntryForDate = useCallback(async (ymd: string) => {
    setLoadingEntry(true);
    try {
      const res = await apiFetch<{ entry: JournalEntry | null }>(`/api/journal/entries/${ymd}`);
      if (res.entry) {
        const e = res.entry;
        setHasExistingForDate(true);
        setSubjectName(e.subject_name || 'Toán');
        setTaughtTopic(e.taught_topic || '');
        setLearnedMore(e.learned_more || '');
        setLevelBefore(e.level_before);
        setLevelAfter(e.level_after);
        setWhyQuestion(e.why_question || '');
        setKnowledgeGap(e.knowledge_gap || '');
        setHelpedNickname(e.helped_nickname || '');
        setHelpedDetail(e.helped_detail || '');
        setSelfStarted(e.self_started);
        setMood(e.mood || 'CALM');
        setSmallJoy(e.small_joy || '');
      } else {
        setHasExistingForDate(false);
        // Thử khôi phục bản nháp cục bộ nếu có
        let restored = false;
        if (typeof window !== 'undefined') {
          const rawDraft = localStorage.getItem(getDraftStorageKey(ymd));
          if (rawDraft) {
            try {
              const d = JSON.parse(rawDraft) as Record<string, unknown>;
              setSubjectName(String(d.subjectName || 'Toán'));
              setTaughtTopic(String(d.taughtTopic || ''));
              setLearnedMore(String(d.learnedMore || ''));
              setLevelBefore(typeof d.levelBefore === 'number' ? d.levelBefore : null);
              setLevelAfter(typeof d.levelAfter === 'number' ? d.levelAfter : null);
              setWhyQuestion(String(d.whyQuestion || ''));
              setKnowledgeGap(String(d.knowledgeGap || ''));
              setHelpedNickname(String(d.helpedNickname || ''));
              setHelpedDetail(String(d.helpedDetail || ''));
              setSelfStarted(Boolean(d.selfStarted));
              setMood((d.mood as JournalMood) || 'CALM');
              setSmallJoy(String(d.smallJoy || ''));
              restored = true;
            } catch {
              restored = false;
            }
          }
        }
        if (!restored) {
          setSubjectName('Toán');
          setTaughtTopic('');
          setLearnedMore('');
          setLevelBefore(null);
          setLevelAfter(null);
          setWhyQuestion('');
          setKnowledgeGap('');
          setHelpedNickname('');
          setHelpedDetail('');
          setSelfStarted(false);
          setMood('CALM');
          setSmallJoy('');
        }
      }
    } catch {
      // ignore
    } finally {
      setLoadingEntry(false);
    }
  }, []);

  const loadGaps = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ status: gapStatusFilter });
      if (gapSubjectFilter !== 'ALL') qs.set('subject', gapSubjectFilter);
      const res = await apiFetch<{ gaps: JournalEntry[] }>(`/api/journal/gaps?${qs.toString()}`);
      setGaps(res.gaps || []);
    } catch {
      // ignore
    }
  }, [gapStatusFilter, gapSubjectFilter]);

  const loadWeekly = useCallback(async () => {
    setLoadingWeekly(true);
    try {
      const res = await apiFetch<WeeklyDataPayload>('/api/journal/weekly');
      setWeeklyData(res);
    } catch {
      // ignore
    } finally {
      setLoadingWeekly(false);
    }
  }, []);

  const loadEntries = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ limit: '100' });
      if (entrySubjectFilter !== 'ALL') qs.set('subject', entrySubjectFilter);
      if (entryMoodFilter !== 'ALL') qs.set('mood', entryMoodFilter);
      if (entrySearch.trim()) qs.set('q', entrySearch.trim());
      const res = await apiFetch<{ entries: JournalEntry[] }>(`/api/journal/entries?${qs.toString()}`);
      setEntries(res.entries || []);
    } catch {
      // ignore
    }
  }, [entrySubjectFilter, entryMoodFilter, entrySearch]);

  useEffect(() => {
    if (!user) return;
    void loadOverview(selectedMonth);
  }, [user, selectedMonth, loadOverview]);

  useEffect(() => {
    if (!user) return;
    void loadEntryForDate(entryDate);
  }, [user, entryDate, loadEntryForDate]);

  useEffect(() => {
    if (!user) return;
    if (activeTab === 'gaps') void loadGaps();
    if (activeTab === 'weekly') void loadWeekly();
    if (activeTab === 'entries') void loadEntries();
  }, [user, activeTab, loadGaps, loadWeekly, loadEntries]);

  // Tự động lưu nháp vào localStorage khi học sinh đang viết ở ngày chưa lưu
  useEffect(() => {
    if (loadingEntry || hasExistingForDate || typeof window === 'undefined') return;
    const hasAnyContent =
      taughtTopic.trim() ||
      learnedMore.trim() ||
      whyQuestion.trim() ||
      knowledgeGap.trim() ||
      helpedNickname.trim() ||
      smallJoy.trim();
    if (!hasAnyContent) return;

    const draft = {
      subjectName,
      taughtTopic,
      learnedMore,
      levelBefore,
      levelAfter,
      whyQuestion,
      knowledgeGap,
      helpedNickname,
      helpedDetail,
      selfStarted,
      mood,
      smallJoy,
    };
    localStorage.setItem(getDraftStorageKey(entryDate), JSON.stringify(draft));
  }, [
    loadingEntry,
    hasExistingForDate,
    entryDate,
    subjectName,
    taughtTopic,
    learnedMore,
    levelBefore,
    levelAfter,
    whyQuestion,
    knowledgeGap,
    helpedNickname,
    helpedDetail,
    selfStarted,
    mood,
    smallJoy,
  ]);

  function switchTab(next: JournalTab) {
    setActiveTab(next);
    router.replace(next === 'tonight' ? '/student/journal' : `/student/journal?tab=${next}`, {
      scroll: false,
    });
  }

  function handleSelectStarDate(ymd: string) {
    setEntryDate(ymd);
    switchTab('tonight');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 340, behavior: 'smooth' });
    }
  }

  async function handleSaveTonight(e: React.FormEvent) {
    e.preventDefault();
    if (taughtTopic.trim().length < 2) {
      toast.warning('Hãy ghi ít nhất một dòng phần bạn đã giảng lại cho bạn nhé!');
      return;
    }

    setSavingEntry(true);
    try {
      const res = await apiFetch<{
        message: string;
        xp_gained: number;
        is_new_star: boolean;
        wellness_nudge: boolean;
      }>(`/api/journal/entries/${entryDate}`, {
        method: 'PUT',
        body: {
          subject_name: subjectName,
          taught_topic: taughtTopic.trim(),
          learned_more: learnedMore.trim() || null,
          level_before: levelBefore,
          level_after: levelAfter,
          why_question: whyQuestion.trim() || null,
          knowledge_gap: knowledgeGap.trim() || null,
          helped_nickname: helpedNickname.trim() || null,
          helped_detail: helpedDetail.trim() || null,
          self_started: selfStarted,
          mood,
          small_joy: smallJoy.trim() || null,
        },
      });

      if (typeof window !== 'undefined') {
        localStorage.removeItem(getDraftStorageKey(entryDate));
      }
      setHasExistingForDate(true);
      setWellnessNudge(Boolean(res.wellness_nudge));
      toast.success(res.message);

      if (res.xp_gained > 0) {
        await refreshUser();
      }
      const entryYm = entryDate.slice(0, 7);
      if (entryYm !== selectedMonth) {
        setSelectedMonth(entryYm);
      } else {
        await loadOverview(selectedMonth);
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể lưu trang nhật ký.');
    } finally {
      setSavingEntry(false);
    }
  }

  async function handleToggleGapResolved(item: JournalEntry, resolved: boolean, note?: string) {
    setBusyGapDate(item.entry_date);
    try {
      const res = await apiFetch<{ message: string; xp_gained: number }>(
        `/api/journal/entries/${item.entry_date}/gap-status`,
        {
          method: 'PATCH',
          body: {
            gap_resolved: resolved,
            gap_resolution_note: note ?? item.gap_resolution_note ?? null,
          },
        }
      );
      toast.success(res.message);
      setResolvingDate(null);
      setResolutionNoteInput('');
      if (res.xp_gained > 0) {
        await refreshUser();
      }
      await Promise.all([loadGaps(), loadOverview(selectedMonth)]);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể cập nhật chỗ hổng.');
    } finally {
      setBusyGapDate(null);
    }
  }

  async function handleConfirmDeleteEntry() {
    if (!deleteTargetDate) return;
    setDeleting(true);
    try {
      const res = await apiFetch<{ message: string }>(`/api/journal/entries/${deleteTargetDate}`, {
        method: 'DELETE',
      });
      toast.success(res.message);
      setDeleteTargetDate(null);
      await Promise.all([loadEntries(), loadOverview(selectedMonth)]);
      if (deleteTargetDate === entryDate) {
        await loadEntryForDate(entryDate);
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể xóa trang nhật ký.');
    } finally {
      setDeleting(false);
    }
  }

  async function handleExportJson(mode: 'download' | 'copy') {
    try {
      const data = await apiFetch<Record<string, unknown>>('/api/journal/export');
      const jsonStr = JSON.stringify(data, null, 2);
      if (mode === 'copy') {
        await navigator.clipboard.writeText(jsonStr);
        setCopiedBackup(true);
        toast.success('Đã sao chép bản lưu JSON vào bộ nhớ tạm!');
        setTimeout(() => setCopiedBackup(false), 2000);
      } else {
        const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `kiostudy-nhat-ky-${todayFallback}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        toast.success('Đã tải xuống file sao lưu Nhật ký trưởng thành!');
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể xuất bản sao lưu.');
    }
  }

  async function handleImportJson() {
    if (!importJsonText.trim()) {
      toast.warning('Vui lòng dán nội dung JSON hoặc chọn tệp sao lưu trước.');
      return;
    }
    setImporting(true);
    try {
      const parsed = JSON.parse(importJsonText.trim()) as Record<string, unknown>;
      const res = await apiFetch<{ message: string }>('/api/journal/import', {
        method: 'POST',
        body: parsed,
      });
      toast.success(res.message);
      setImportJsonText('');
      await Promise.all([loadOverview(selectedMonth), loadEntries(), loadGaps()]);
    } catch (err) {
      toast.error(
        err instanceof ApiError
          ? err.message
          : 'Tệp JSON không hợp lệ. Vui lòng kiểm tra lại định dạng bản sao lưu.'
      );
    } finally {
      setImporting(false);
    }
  }

  function handleFileImportChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setImportJsonText(String(reader.result || ''));
      toast.info(`Đã nạp tệp "${file.name}". Bấm "Khôi phục ngay" để đồng bộ lên Nhật ký.`);
    };
    reader.readAsText(file, 'utf-8');
  }

  if (loadingOverview && !overview) {
    return <PageSkeleton />;
  }

  const todayStr = overview?.today || todayFallback;
  const hasTodayContext =
    overview &&
    (overview.today_context.exams.length > 0 ||
      overview.today_context.study_rooms.length > 0 ||
      overview.today_context.arenas.length > 0);

  const calibrationFeedback = (() => {
    if (levelBefore === null || levelAfter === null) return null;
    if (levelAfter < levelBefore) {
      return {
        tone: 'bg-amber-50 border-amber-300 text-amber-900',
        text: 'Tưởng đã hiểu mà vẫn hổng. Biết từ tối nay là còn kịp gỡ.',
      };
    }
    if (levelAfter > levelBefore) {
      return {
        tone: 'bg-emerald-50 border-emerald-300 text-emerald-900',
        text: 'Tuyệt vời! Việc tự giảng lại đã giúp bạn hiểu sâu hơn trước khi giảng.',
      };
    }
    return {
      tone: 'bg-sky-50 border-sky-200 text-sky-900',
      text: 'Bạn đang cảm nhận độ hiểu của bản thân rất sát thực tế.',
    };
  })();

  const openGapsBadge = overview?.totals.open_gaps_count ?? 0;

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
      {/* Header Bầu trời sao tháng */}
      <StarSkyHeader
        month={selectedMonth}
        today={todayStr}
        skyEntries={overview?.sky_entries || []}
        totals={
          overview?.totals || {
            total_entries: 0,
            total_helped: 0,
            total_gaps_resolved: 0,
            open_gaps_count: 0,
          }
        }
        onMonthChange={(m) => setSelectedMonth(m)}
        onSelectDate={handleSelectStarDate}
      />

      {/* Lời nhắn ấm áp nếu 3 ngày liên tiếp chọn Quá tải */}
      {wellnessNudge && (
        <div className="flex flex-wrap items-start gap-3 rounded-3xl border border-rose-200 bg-rose-50/90 p-4 text-rose-950 shadow-sm">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-rose-100 text-rose-600">
            <Heart className="h-5 w-5" />
          </div>
          <div className="flex-1 text-xs leading-relaxed sm:text-sm">
            <div className="font-extrabold">
              Mấy hôm nay bạn có vẻ hơi quá tải rồi — dừng lại thở sâu một chút nhé!
            </div>
            <p className="mt-1 text-rose-800">
              Không sao cả nếu hôm nay chưa làm hết bài. Bạn có thể nghỉ sớm hơn 30 phút, trò chuyện
              với người thân tin cậy, thầy cô hoặc gọi miễn phí 24/7 tới{' '}
              <strong className="font-extrabold">Tổng đài quốc gia bảo vệ trẻ em 111</strong> bất
              cứ khi nào cần được lắng nghe.
            </p>
          </div>
        </div>
      )}

      {/* Thanh 5 Tab chức năng */}
      <div className="no-scrollbar overflow-x-auto pb-1">
        <div className="inline-flex min-w-full gap-1.5 rounded-2xl border border-slate-200/80 bg-white/95 p-1.5 shadow-kio-sm backdrop-blur sm:min-w-0">
          {(
            [
              { id: 'tonight', label: 'Tối nay', icon: MoonStar },
              {
                id: 'gaps',
                label: `Chỗ còn hổng${openGapsBadge > 0 ? ` (${openGapsBadge})` : ''}`,
                icon: AlertTriangle,
              },
              { id: 'weekly', label: 'Nhìn lại tuần', icon: Sun },
              { id: 'entries', label: 'Đã ghi', icon: BookOpen },
              { id: 'backup', label: 'Cất giữ & Riêng tư', icon: Archive },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => switchTab(tab.id)}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-extrabold transition sm:px-4 sm:text-sm ${
                  active
                    ? 'bg-[#2a2ea8] text-white shadow-sm'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ==================== TAB 1: TỐI NAY ==================== */}
      {activeTab === 'tonight' && (
        <form
          onSubmit={(e) => void handleSaveTonight(e)}
          className="space-y-6 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7"
        >
          {/* Gợi ý nhẹ từ hoạt động học hôm nay trên KIOSTUDY */}
          {hasTodayContext && entryDate === todayStr && (
            <div className="rounded-2xl border border-sky-200 bg-sky-50/75 p-4 text-xs text-sky-950">
              <div className="flex items-center gap-1.5 font-extrabold text-sky-800">
                <Sparkles className="h-4 w-4 text-sky-600" />
                Gợi ý nhẹ từ hoạt động hôm nay của bạn trên KIOSTUDY:
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                {overview!.today_context.exams.map((ex, idx) => (
                  <span
                    key={`ex-${idx}`}
                    className="rounded-xl bg-white px-3 py-1 font-semibold text-slate-700 ring-1 ring-sky-200"
                  >
                    Đề: {ex.title} ({ex.score}đ)
                  </span>
                ))}
                {overview!.today_context.study_rooms.map((rm, idx) => (
                  <span
                    key={`rm-${idx}`}
                    className="rounded-xl bg-white px-3 py-1 font-semibold text-slate-700 ring-1 ring-sky-200"
                  >
                    Phòng học: {rm.title} ({rm.focused_minutes}p)
                  </span>
                ))}
                {overview!.today_context.arenas.map((ar, idx) => (
                  <span
                    key={`ar-${idx}`}
                    className="rounded-xl bg-white px-3 py-1 font-semibold text-slate-700 ring-1 ring-sky-200"
                  >
                    Đấu trường: {ar.title} (Hạng #{ar.rank_position})
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Hàng đầu: Chọn ngày + trạng thái */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">
                Trang nhật ký ngày {entryDate.split('-').reverse().join('/')}
              </h2>
              <p className="text-xs text-slate-500">
                {hasExistingForDate
                  ? 'Ngôi sao ngày này đã sáng — bạn có thể chỉnh sửa lại bất cứ lúc nào.'
                  : 'Chỉ cần 2 phút tối nay để thắp sáng ngôi sao mới (+15 XP lần đầu).'}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-indigo-600" />
              <input
                type="date"
                value={entryDate}
                max={todayStr}
                onChange={(e) => e.target.value && setEntryDate(e.target.value)}
                className="rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-extrabold text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          {loadingEntry ? (
            <div className="py-10 text-center text-sm font-semibold text-slate-500">
              Đang mở trang nhật ký...
            </div>
          ) : (
            <>
              {/* Cảm xúc hôm nay */}
              <div>
                <label className="mb-2 block text-xs font-extrabold uppercase tracking-wider text-slate-600">
                  Cảm xúc học tập hôm nay của mình
                </label>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {MOOD_OPTIONS.map((m) => (
                    <button
                      key={m.value}
                      type="button"
                      onClick={() => setMood(m.value)}
                      className={`rounded-2xl border p-3 text-left transition ${
                        mood === m.value
                          ? m.activeCls
                          : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <div className="text-xs font-extrabold">{m.label}</div>
                      <div className="mt-0.5 text-[11px] opacity-80">{m.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Chọn môn học */}
              <div>
                <label className="mb-2 block text-xs font-extrabold uppercase tracking-wider text-slate-600">
                  Môn học chính hôm nay
                </label>
                <div className="flex flex-wrap gap-2">
                  {SUBJECTS.map((subj) => (
                    <button
                      key={subj}
                      type="button"
                      onClick={() => setSubjectName(subj)}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-extrabold transition ${
                        subjectName === subj
                          ? 'bg-[#2a2ea8] text-white shadow-sm'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {subj}
                    </button>
                  ))}
                </div>
              </div>

              {/* Câu 1 (Bắt buộc) */}
              <div>
                <label className="mb-1.5 block text-sm font-extrabold text-slate-900">
                  1. Hôm nay mình đã giảng lại (hoặc tự giải thích thành lời) phần gì?{' '}
                  <span className="text-rose-500">*</span>
                </label>
                <textarea
                  required
                  rows={3}
                  value={taughtTopic}
                  onChange={(e) => setTaughtTopic(e.target.value)}
                  placeholder="VD: Mình giảng lại cho bạn cách tìm giao và hiệu hai tập hợp trên trục số..."
                  className="w-full rounded-2xl border border-slate-300 px-4 py-3 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>

              {/* Câu 2 */}
              <div>
                <label className="mb-1.5 block text-sm font-extrabold text-slate-900">
                  2. Nhờ giảng lại, mình hiểu thêm điều gì?
                </label>
                <textarea
                  rows={2}
                  value={learnedMore}
                  onChange={(e) => setLearnedMore(e.target.value)}
                  placeholder="VD: Khi tự vẽ hai trục số song song thì nhìn điểm đầu mút rõ hơn hẳn..."
                  className="w-full rounded-2xl border border-slate-200 bg-slate-50/60 px-4 py-3 text-sm focus:border-indigo-500 focus:bg-white focus:outline-none"
                />
              </div>

              {/* Đo khoảng cách hiểu Trước / Sau khi giảng (1-5) */}
              <div className="rounded-3xl border border-indigo-100 bg-indigo-50/50 p-4 sm:p-5">
                <div className="text-sm font-extrabold text-indigo-950">
                  So sánh mức độ hiểu trước và sau khi giảng (1 = rất mơ hồ, 5 = rất chắc)
                </div>

                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  <div>
                    <div className="mb-2 text-xs font-bold text-slate-700">
                      Trước khi giảng, mình nghĩ mình hiểu mấy phần?
                    </div>
                    <div className="flex gap-2">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={`b-${n}`}
                          type="button"
                          onClick={() => setLevelBefore(levelBefore === n ? null : n)}
                          className={`flex h-10 w-10 items-center justify-center rounded-xl text-sm font-extrabold transition ${
                            levelBefore === n
                              ? 'bg-[#2a2ea8] text-white shadow-md'
                              : 'border border-slate-200 bg-white text-slate-700 hover:border-indigo-400'
                          }`}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="mb-2 text-xs font-bold text-slate-700">
                      Giảng xong rồi, mình thấy thật sự hiểu mấy phần?
                    </div>
                    <div className="flex gap-2">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={`a-${n}`}
                          type="button"
                          onClick={() => setLevelAfter(levelAfter === n ? null : n)}
                          className={`flex h-10 w-10 items-center justify-center rounded-xl text-sm font-extrabold transition ${
                            levelAfter === n
                              ? 'bg-amber-400 text-slate-950 shadow-md'
                              : 'border border-slate-200 bg-white text-slate-700 hover:border-amber-400'
                          }`}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {calibrationFeedback && (
                  <div
                    className={`mt-4 rounded-2xl border px-4 py-2.5 text-xs font-extrabold ${calibrationFeedback.tone}`}
                  >
                    {calibrationFeedback.text}
                  </div>
                )}
              </div>

              {/* Câu 3 & Câu 4 */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
                    <HelpCircle className="h-4 w-4 text-indigo-600" />
                    3. Câu “vì sao?” nào làm mình bí?
                  </label>
                  <textarea
                    rows={3}
                    value={whyQuestion}
                    onChange={(e) => setWhyQuestion(e.target.value)}
                    placeholder="Ghi nguyên câu hỏi làm mình khựng lại (riêng tư, không hiện trong thư gửi cha mẹ)..."
                    className="w-full rounded-2xl border border-slate-200 bg-slate-50/60 px-4 py-3 text-sm focus:border-indigo-500 focus:bg-white focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1.5 flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
                    <AlertTriangle className="h-4 w-4 text-amber-500" />
                    4. Mình còn hổng chỗ nào?
                  </label>
                  <textarea
                    rows={3}
                    value={knowledgeGap}
                    onChange={(e) => setKnowledgeGap(e.target.value)}
                    placeholder="Ghi ngắn gọn chỗ còn yếu để đưa vào danh sách 'Chỗ còn hổng' gỡ dần..."
                    className="w-full rounded-2xl border border-slate-200 bg-slate-50/60 px-4 py-3 text-sm focus:border-amber-500 focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              {/* Câu 5: Giúp bạn */}
              <div className="rounded-3xl border border-sky-100 bg-sky-50/40 p-4 sm:p-5">
                <div className="text-sm font-extrabold text-slate-900">
                  5. Hôm nay mình đã giúp được ai?{' '}
                  <span className="text-xs font-semibold text-slate-500">
                    (Chỉ ghi biệt danh để nối chòm sao trên bầu trời)
                  </span>
                </div>
                <div className="mt-3 grid gap-3 sm:grid-cols-12">
                  <div className="sm:col-span-4">
                    <input
                      type="text"
                      value={helpedNickname}
                      onChange={(e) => setHelpedNickname(e.target.value)}
                      placeholder="Biệt danh (VD: Bông, Mèo Ú...)"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm focus:border-sky-500 focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-8">
                    <input
                      type="text"
                      value={helpedDetail}
                      onChange={(e) => setHelpedDetail(e.target.value)}
                      placeholder="Mình đã giúp bạn điều gì? (VD: cùng vẽ lại sơ đồ lực)"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm focus:border-sky-500 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Niềm vui nhỏ + Tự ngồi vào học */}
              <div className="grid items-center gap-4 sm:grid-cols-12">
                <div className="sm:col-span-7">
                  <label className="mb-1.5 block text-xs font-extrabold text-slate-700">
                    Điều nhỏ làm mình vui hôm nay (tùy chọn)
                  </label>
                  <input
                    type="text"
                    value={smallJoy}
                    onChange={(e) => setSmallJoy(e.target.value)}
                    placeholder="VD: Mẹ pha cốc sữa ấm, hoặc hoàn thành bài sớm hơn dự kiến..."
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/60 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:bg-white focus:outline-none"
                  />
                </div>

                <label className="flex cursor-pointer items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs font-extrabold text-emerald-900 sm:col-span-5">
                  <input
                    type="checkbox"
                    checked={selfStarted}
                    onChange={(e) => setSelfStarted(e.target.checked)}
                    className="h-4 w-4 rounded border-emerald-400 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>Hôm nay mình tự ngồi vào học, không cần ai nhắc</span>
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500">
                  <Lock className="h-3.5 w-3.5 text-indigo-600" />
                  Chỉ mình bạn đọc được trang này. Không ai chấm điểm.
                </span>

                <button
                  type="submit"
                  disabled={savingEntry}
                  className="inline-flex items-center gap-2 rounded-2xl bg-[#2a2ea8] px-6 py-3 text-sm font-extrabold text-white shadow-md transition hover:bg-indigo-800 disabled:opacity-60"
                >
                  <Save className="h-4 w-4 text-[#ffc93c]" />
                  <span>
                    {savingEntry
                      ? 'Đang thắp sao...'
                      : hasExistingForDate
                        ? 'Cập nhật trang nhật ký'
                        : 'Lưu & Thắp sáng ngôi sao (+15 XP)'}
                  </span>
                </button>
              </div>
            </>
          )}
        </form>
      )}

      {/* ==================== TAB 2: CHỖ CÒN HỔNG ==================== */}
      {activeTab === 'gaps' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-extrabold">
              {(
                [
                  { id: 'OPEN', label: 'Chưa gỡ' },
                  { id: 'RESOLVED', label: 'Đã gỡ' },
                  { id: 'ALL', label: 'Tất cả' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setGapStatusFilter(f.id)}
                  className={`rounded-lg px-3 py-1.5 transition ${
                    gapStatusFilter === f.id
                      ? 'bg-white text-indigo-700 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <select
              value={gapSubjectFilter}
              onChange={(e) => setGapSubjectFilter(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700"
            >
              <option value="ALL">Tất cả môn học</option>
              {SUBJECTS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          {gaps.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-10 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" />
              <h3 className="mt-3 text-base font-extrabold text-slate-900">
                {gapStatusFilter === 'OPEN'
                  ? 'Tuyệt quá! Hiện không có chỗ hổng nào đang mở.'
                  : 'Chưa có mục nào trong bộ lọc này.'}
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                Mỗi khi giảng bài mà thấy khựng lại ở một điểm nhỏ, hãy ghi vào Câu 4 ở tab Tối nay
                để danh sách này giúp bạn gỡ dứt điểm từng chỗ một.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {gaps.map((g) => (
                <div
                  key={g.id}
                  className={`rounded-3xl border bg-white p-5 shadow-sm transition ${
                    g.gap_resolved ? 'border-emerald-200 bg-emerald-50/30' : 'border-amber-200'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-[11px] font-extrabold text-indigo-800">
                        {g.subject_name || 'Chung'}
                      </span>
                      <span className="text-xs font-bold text-slate-500">
                        Ngày {g.entry_date.split('-').reverse().join('/')}
                      </span>
                      {g.gap_resolved ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-800">
                          <CheckCircle2 className="h-3.5 w-3.5" /> Đã gỡ được
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-800">
                          <AlertTriangle className="h-3.5 w-3.5" /> Đang cần gỡ
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="mt-3 text-sm font-bold text-slate-900">
                    <RichContent content={g.knowledge_gap || ''} />
                  </div>

                  {g.why_question && (
                    <div className="mt-2 rounded-xl bg-slate-50 px-3.5 py-2 text-xs text-slate-600">
                      <strong className="text-slate-800">Câu hỏi “vì sao?” đi kèm: </strong>
                      <RichContent inline content={g.why_question} />
                    </div>
                  )}

                  {g.gap_resolved && g.gap_resolution_note && (
                    <div className="mt-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-900">
                      <strong>Cách mình đã gỡ: </strong>
                      {g.gap_resolution_note}
                    </div>
                  )}

                  {/* Hành động 1 chạm */}
                  {!g.gap_resolved ? (
                    <div className="mt-4 space-y-3">
                      <div className="flex flex-wrap gap-2">
                        <Link
                          href={`/ai-studio?tab=socratic&q=${encodeURIComponent(
                            `Môn ${g.subject_name || ''}: Mình đang bị hổng chỗ này, hãy gợi mở giúp mình tự hiểu: ${g.knowledge_gap || ''}`
                          )}`}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-indigo-700"
                        >
                          <BrainCircuit className="h-3.5 w-3.5" />
                          <span>Hỏi AI gợi mở</span>
                        </Link>

                        <Link
                          href="/curriculum"
                          className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs font-extrabold text-sky-800 hover:bg-sky-100"
                        >
                          <BookOpen className="h-3.5 w-3.5" />
                          <span>Tìm đề luyện</span>
                        </Link>

                        <button
                          type="button"
                          onClick={() => {
                            setResolvingDate(resolvingDate === g.entry_date ? null : g.entry_date);
                            setResolutionNoteInput(g.gap_resolution_note || '');
                          }}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-emerald-700"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>Đã gỡ được (+10 XP)</span>
                        </button>
                      </div>

                      {resolvingDate === g.entry_date && (
                        <div className="flex flex-wrap gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3">
                          <input
                            type="text"
                            value={resolutionNoteInput}
                            onChange={(e) => setResolutionNoteInput(e.target.value)}
                            placeholder="Ghi 1 dòng: Mình đã hiểu ra điều gì để gỡ được chỗ này?"
                            className="flex-1 rounded-xl border border-emerald-300 bg-white px-3 py-2 text-xs focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={busyGapDate === g.entry_date}
                            onClick={() =>
                              void handleToggleGapResolved(g, true, resolutionNoteInput.trim())
                            }
                            className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-emerald-700 disabled:opacity-60"
                          >
                            {busyGapDate === g.entry_date ? 'Đang lưu...' : 'Xác nhận đã gỡ'}
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="mt-3">
                      <button
                        type="button"
                        disabled={busyGapDate === g.entry_date}
                        onClick={() => void handleToggleGapResolved(g, false)}
                        className="text-xs font-bold text-slate-500 underline hover:text-slate-800"
                      >
                        Mở lại để ôn thêm
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* ==================== TAB 3: NHÌN LẠI TUẦN ==================== */}
      {activeTab === 'weekly' && (
        <WeeklyTabSection weekly={weeklyData} loading={loadingWeekly} onReload={loadWeekly} />
      )}

      {/* ==================== TAB 4: ĐÃ GHI ==================== */}
      {activeTab === 'entries' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center gap-2.5 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={entrySearch}
                onChange={(e) => setEntrySearch(e.target.value)}
                placeholder="Tìm từ khóa trong nhật ký của bạn..."
                className="w-full rounded-xl border border-slate-200 py-2 pl-9 pr-3 text-xs font-semibold focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <select
              value={entrySubjectFilter}
              onChange={(e) => setEntrySubjectFilter(e.target.value)}
              className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700"
            >
              <option value="ALL">Tất cả môn</option>
              {SUBJECTS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>

            <select
              value={entryMoodFilter}
              onChange={(e) => setEntryMoodFilter(e.target.value as 'ALL' | JournalMood)}
              className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700"
            >
              <option value="ALL">Mọi cảm xúc</option>
              {MOOD_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => void loadEntries()}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>

          {entries.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
              Không tìm thấy trang nhật ký nào phù hợp.
            </div>
          ) : (
            <div className="space-y-4">
              {entries.map((item) => {
                const moodObj = MOOD_OPTIONS.find((m) => m.value === item.mood);
                return (
                  <article
                    key={item.id}
                    className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-xl bg-[#2a2ea8] px-3 py-1 font-mono text-xs font-extrabold text-[#ffc93c]">
                          {item.entry_date.split('-').reverse().join('/')}
                        </span>
                        <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-extrabold text-indigo-700">
                          {item.subject_name || 'Tự học'}
                        </span>
                        {moodObj && (
                          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                            {moodObj.label}
                          </span>
                        )}
                        {item.self_started && (
                          <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-800">
                            Tự giác ngồi vào học
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleSelectStarDate(item.entry_date)}
                          className="inline-flex items-center gap-1 rounded-xl bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-indigo-50 hover:text-indigo-700"
                        >
                          <Edit3 className="h-3.5 w-3.5" /> Sửa
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTargetDate(item.entry_date)}
                          className="inline-flex items-center gap-1 rounded-xl bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Xóa
                        </button>
                      </div>
                    </div>

                    <div className="mt-3 space-y-2.5 text-sm text-slate-800">
                      <div>
                        <span className="text-xs font-extrabold uppercase text-indigo-600">
                          Đã giảng lại:{' '}
                        </span>
                        <RichContent inline content={item.taught_topic} />
                      </div>

                      {item.learned_more && (
                        <div>
                          <span className="text-xs font-extrabold uppercase text-sky-600">
                            Hiểu thêm:{' '}
                          </span>
                          <RichContent inline content={item.learned_more} />
                        </div>
                      )}

                      {item.level_before !== null && item.level_after !== null && (
                        <div className="text-xs font-bold text-slate-600">
                          Tự đoán: <strong>{item.level_before}/5</strong> → Giảng xong hiểu thật:{' '}
                          <strong
                            className={
                              item.level_after < item.level_before
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                            }
                          >
                            {item.level_after}/5
                          </strong>
                        </div>
                      )}

                      {item.why_question && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-indigo-50/70 px-3.5 py-2.5 text-xs">
                          <div className="flex-1 text-slate-800">
                            <strong className="text-indigo-800">Câu “vì sao?” còn bí: </strong>
                            <RichContent inline content={item.why_question} />
                          </div>
                          <Link
                            href={`/ai-studio?tab=socratic&q=${encodeURIComponent(item.why_question)}`}
                            className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-indigo-600 px-3 py-1.5 font-extrabold text-white hover:bg-indigo-700"
                          >
                            <BrainCircuit className="h-3.5 w-3.5" /> Hỏi AI câu “vì sao?”
                          </Link>
                        </div>
                      )}

                      {item.knowledge_gap && (
                        <div className="rounded-2xl bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-950">
                          <strong>Chỗ còn hổng: </strong>
                          <RichContent inline content={item.knowledge_gap} />
                          {item.gap_resolved && (
                            <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-800">
                              Đã gỡ
                            </span>
                          )}
                        </div>
                      )}

                      {item.helped_nickname && (
                        <div className="text-xs font-semibold text-sky-800">
                          ✨ Chòm sao giúp bạn: <strong>{item.helped_nickname}</strong>
                          {item.helped_detail ? ` — ${item.helped_detail}` : ''}
                        </div>
                      )}

                      {item.small_joy && (
                        <div className="text-xs italic text-slate-500">
                          Niềm vui nhỏ: “{item.small_joy}”
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* ==================== TAB 5: CẤT GIỮ & QUYỀN RIÊNG TƯ ==================== */}
      {activeTab === 'backup' && (
        <section className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-6">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-extrabold text-emerald-800">
              <ShieldCheck className="h-4 w-4" /> CAM KẾT QUYỀN RIÊNG TƯ
            </div>
            <h3 className="text-lg font-extrabold text-slate-900">
              Nhật ký là không gian an toàn của riêng bạn
            </h3>
            <ul className="space-y-2 text-xs leading-relaxed text-slate-600">
              <li>
                • Toàn bộ các trang nhật ký gốc được lưu bảo mật gắn với tài khoản của riêng bạn.
                <strong> Phụ huynh, Cố vấn, Nhà trường hay Quản trị viên không thể đọc</strong> nội
                dung nhật ký gốc.
              </li>
              <li>
                • Không có bất kỳ điểm số hay xếp hạng nào cho nội dung nhật ký — đây là nơi bạn
                thoải mái gọi tên chỗ chưa hiểu.
              </li>
              <li>
                • Phụ huynh chỉ nhìn thấy <strong>Bản tóm tắt tuần</strong> khi bạn chủ động bấm gửi
                ở tab <em>Nhìn lại tuần</em>.
              </li>
            </ul>

            <div className="flex flex-wrap gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => void handleExportJson('download')}
                className="inline-flex items-center gap-2 rounded-2xl bg-[#2a2ea8] px-4 py-2.5 text-xs font-extrabold text-white hover:bg-indigo-800"
              >
                <Download className="h-4 w-4 text-[#ffc93c]" />
                <span>Tải file sao lưu JSON</span>
              </button>

              <button
                type="button"
                onClick={() => void handleExportJson('copy')}
                className="inline-flex items-center gap-2 rounded-2xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-extrabold text-slate-700 hover:bg-slate-50"
              >
                {copiedBackup ? (
                  <Check className="h-4 w-4 text-emerald-600" />
                ) : (
                  <ClipboardCopy className="h-4 w-4" />
                )}
                <span>{copiedBackup ? 'Đã sao chép' : 'Sao chép bản lưu'}</span>
              </button>
            </div>
          </div>

          <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-6">
            <h3 className="flex items-center gap-2 text-lg font-extrabold text-slate-900">
              <Upload className="h-5 w-5 text-indigo-600" />
              Khôi phục từ bản lưu JSON
            </h3>
            <p className="text-xs text-slate-600">
              Hỗ trợ khôi phục bản sao lưu từ KIOSTUDY lẫn tệp JSON từ bản HTML cũ (
              <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px]">
                kiostudy-nhat-ky-v1
              </code>
              ).
            </p>

            <div>
              <input
                type="file"
                accept=".json,application/json"
                onChange={handleFileImportChange}
                className="block w-full text-xs text-slate-600 file:mr-3 file:rounded-xl file:border-0 file:bg-indigo-50 file:px-3.5 file:py-2 file:text-xs file:font-extrabold file:text-indigo-700 hover:file:bg-indigo-100"
              />
            </div>

            <textarea
              rows={5}
              value={importJsonText}
              onChange={(e) => setImportJsonText(e.target.value)}
              placeholder='Hoặc dán trực tiếp nội dung JSON sao lưu vào đây (VD: {"format":"kiostudy-nhat-ky-v1","entries":{...}})'
              className="w-full rounded-2xl border border-slate-200 bg-slate-50 p-3 font-mono text-xs focus:border-indigo-500 focus:bg-white focus:outline-none"
            />

            <button
              type="button"
              disabled={importing}
              onClick={() => void handleImportJson()}
              className="inline-flex items-center gap-2 rounded-2xl bg-emerald-600 px-5 py-2.5 text-xs font-extrabold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              <Upload className="h-4 w-4" />
              <span>{importing ? 'Đang khôi phục...' : 'Khôi phục từ bản lưu'}</span>
            </button>
          </div>
        </section>
      )}

      {/* Chân trang an toàn học đường */}
      <footer className="rounded-3xl border border-indigo-100 bg-white/90 p-5 text-xs leading-relaxed text-slate-600 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <p className="font-extrabold text-slate-900">
              Nhật ký là của bạn. Bạn quyết định có cho cha mẹ xem hay không. Không dùng để chấm
              điểm.
            </p>
            <p className="text-[11px] text-slate-500">
              Nhóm KIOSTUDY · Trường THPT Phan Huy Chú – Đống Đa (tham khảo Nhật ký trưởng thành của
              dự án “Lắng nghe, thấu hiểu, cùng kiến tạo môi trường hạnh phúc”).
            </p>
          </div>

          <a
            href="tel:111"
            className="inline-flex shrink-0 items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-extrabold text-emerald-900 hover:bg-emerald-100"
          >
            <PhoneCall className="h-4 w-4 text-emerald-600" />
            <span>Tổng đài bảo vệ trẻ em 111 (Miễn phí)</span>
          </a>
        </div>
      </footer>

      <ConfirmModal
        open={Boolean(deleteTargetDate)}
        title={`Xóa trang nhật ký ngày ${deleteTargetDate?.split('-').reverse().join('/')}?`}
        description="Hành động này sẽ xóa vĩnh viễn trang nhật ký của ngày đã chọn khỏi bầu trời sao của bạn."
        confirmText="Xóa trang này"
        variant="danger"
        loading={deleting}
        onConfirm={() => void handleConfirmDeleteEntry()}
        onCancel={() => setDeleteTargetDate(null)}
      />
    </main>
  );
}
