'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import type { Socket } from 'socket.io-client';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Flame,
  Play,
  Sparkles,
  Trophy,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { createNamespaceSocket, disconnectSocket } from '@/lib/socket';
import { playCorrectSound, playFanfareSound, playWrongSound } from '@/lib/sound';
import { useAuth, type AvatarConfig } from '@/contexts/AuthContext';
import RoleGuard from '@/components/RoleGuard';
import AvatarSvg from '@/components/AvatarSvg';
import RichContent from '@/components/RichContent';
import QuestionMediaGallery, {
  type QuestionMediaItem,
  type QuestionMediaSlot,
} from '@/components/curriculum/QuestionMediaGallery';
import RankBadge, { type ArenaTierInfo } from '@/components/arena/RankBadge';
import { WildlifeMascot } from '@/components/theme/WildlifeTheme';

const ARENA_OPTION_SLOTS: QuestionMediaSlot[] = ['OPTION_A', 'OPTION_B', 'OPTION_C', 'OPTION_D'];

interface LeaderboardRow {
  rank: number;
  userId: number;
  fullName: string;
  score: number;
  correctCount: number;
  streak: number;
  maxStreak: number;
  xpEarned?: number;
  avatar_json?: AvatarConfig | null;
  total_arena_points?: number;
  old_tier?: ArenaTierInfo;
  new_tier?: ArenaTierInfo;
  ranked_up?: boolean;
  points_to_next_tier?: number;
  progress_pct?: number;
}

interface ActiveQuestionPayload {
  questionIndex: number;
  totalQuestions: number;
  durationSec: number;
  serverTimestamp?: number;
  endsAt?: number;
  question: {
    id: number;
    question_type: 'MCQ' | 'TRUE_FALSE' | 'SHORT_ANSWER';
    content: string;
    options_json: string[] | null;
    skill_tag: string | null;
    media?: QuestionMediaItem[];
  };
}

interface QuestionSummaryPayload {
  questionIndex: number;
  totalQuestions: number;
  correctAnswer: string;
  explanation: string | null;
  leaderboard: LeaderboardRow[];
  nextInSec: number;
  isLast: boolean;
}

const OPTION_STYLES = [
  'bg-gradient-to-br from-indigo-600 to-indigo-700 hover:brightness-105 text-white ring-1 ring-inset ring-white/20 active:scale-[0.98]',
  'bg-gradient-to-br from-sky-500 to-cyan-600 hover:brightness-105 text-white ring-1 ring-inset ring-white/20 active:scale-[0.98]',
  'bg-gradient-to-br from-amber-400 to-amber-500 hover:brightness-105 text-slate-950 ring-1 ring-inset ring-white/35 active:scale-[0.98]',
  'bg-gradient-to-br from-emerald-500 to-teal-600 hover:brightness-105 text-white ring-1 ring-inset ring-white/20 active:scale-[0.98]',
];

function ArenaRoomPageContent() {
  const params = useParams();
  const roomCode = decodeURIComponent(String(params?.code || 'KIO-529')).toUpperCase();
  const { user, avatarItems, refreshUser } = useAuth();

  const socketRef = useRef<Socket | null>(null);
  const mutedRef = useRef(false);
  const [muted, setMuted] = useState(false);

  const [status, setStatus] = useState<'WAITING' | 'LIVE' | 'INTERMISSION' | 'FINISHED'>('WAITING');
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [activeQ, setActiveQ] = useState<ActiveQuestionPayload | null>(null);
  const [summary, setSummary] = useState<QuestionSummaryPayload | null>(null);
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [timeLeft, setTimeLeft] = useState(20);
  const [answered, setAnswered] = useState(false);
  const [shortInput, setShortInput] = useState('');
  const [lastFeedback, setLastFeedback] = useState<{
    isCorrect: boolean;
    pointsAwarded: number;
    streak: number;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    const socket = createNamespaceSocket('/quiz-arena');
    socketRef.current = socket;

    socket.on('connect', () => {
      socket.emit('arena:join', {
        roomCode,
        userId: user?.id || 0,
        fullName: user?.full_name || 'Thí sinh KIOSTUDY',
      });
    });

    socket.on('arena:error', (payload: { error?: string }) => {
      setErrorMsg(payload.error || 'Lỗi phòng đấu trường.');
    });

    socket.on(
      'arena:leaderboard',
      (payload: { status?: 'WAITING' | 'LIVE' | 'INTERMISSION' | 'FINISHED'; leaderboard: LeaderboardRow[] }) => {
        if (payload.status) setStatus(payload.status);
        if (Array.isArray(payload.leaderboard)) setLeaderboard(payload.leaderboard);
      }
    );

    socket.on('arena:question', (payload: ActiveQuestionPayload) => {
      setStatus('LIVE');
      setSummary(null);
      setActiveQ(payload);
      setTimeLeft(payload.durationSec || 20);
      setEndsAt(payload.endsAt || Date.now() + (payload.durationSec || 20) * 1000);
      if (payload.serverTimestamp) {
        setClockOffsetMs(payload.serverTimestamp - Date.now());
      }
      setAnswered(false);
      setShortInput('');
      setLastFeedback(null);
    });

    socket.on('arena:question_summary', (payload: QuestionSummaryPayload) => {
      setStatus('INTERMISSION');
      setSummary(payload);
      if (Array.isArray(payload.leaderboard)) setLeaderboard(payload.leaderboard);
    });

    socket.on(
      'arena:answer_result',
      (res: { isCorrect: boolean; pointsAwarded: number; streak: number }) => {
        setLastFeedback(res);
        if (res.isCorrect) playCorrectSound(mutedRef.current);
        else playWrongSound(mutedRef.current);
      }
    );

    socket.on('arena:finished', (payload: { leaderboard: LeaderboardRow[] }) => {
      setStatus('FINISHED');
      setActiveQ(null);
      setSummary(null);
      if (Array.isArray(payload.leaderboard)) setLeaderboard(payload.leaderboard);
      playFanfareSound(mutedRef.current);
      void refreshUser();
    });

    return () => {
      disconnectSocket(socket);
      socketRef.current = null;
    };
  }, [roomCode, user?.id, user?.full_name, refreshUser]);

  // Server-synced countdown tick
  useEffect(() => {
    if (status !== 'LIVE' || !activeQ) return;
    const timer = setInterval(() => {
      if (endsAt) {
        const syncedNow = Date.now() + clockOffsetMs;
        setTimeLeft(Math.max(0, Math.ceil((endsAt - syncedNow) / 1000)));
      } else {
        setTimeLeft((prev) => (prev > 0 ? prev - 1 : 0));
      }
    }, 300);
    return () => clearInterval(timer);
  }, [status, activeQ, endsAt, clockOffsetMs]);

  function handleStartMatch() {
    socketRef.current?.emit('arena:start', {
      roomCode,
      questionDurationSec: 20,
      userId: user?.id || 0,
      fullName: user?.full_name || 'Thí sinh KIOSTUDY',
    });
  }

  function handleNextQuestionNow() {
    socketRef.current?.emit('arena:next_question', { roomCode });
  }

  function handleSubmitAnswer(answer: string) {
    if (!activeQ || answered) return;
    setAnswered(true);
    socketRef.current?.emit('arena:answer', {
      roomCode,
      userId: user?.id || 0,
      questionId: activeQ.question.id,
      answer,
    });
  }

  async function handleCopyCode() {
    try {
      await navigator.clipboard.writeText(roomCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  }

  const pctLeft = activeQ
    ? Math.max(0, Math.round((timeLeft / Math.max(1, activeQ.durationSec)) * 100))
    : 0;

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/arena"
          className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-800"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Quay lại danh sách Đấu trường
        </Link>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMuted((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            {muted ? <VolumeX className="h-4 w-4 text-rose-500" /> : <Volume2 className="h-4 w-4 text-indigo-600" />}
            <span>{muted ? 'Tắt tiếng' : 'Âm thanh'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopyCode()}
            className="inline-flex items-center gap-2 rounded-2xl bg-amber-100 px-4 py-2 font-mono text-sm font-extrabold text-amber-900"
          >
            <span>Mã phòng: {roomCode}</span>
            {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-2xl bg-rose-50 px-4 py-3 text-sm font-bold text-rose-700">
          {errorMsg}
        </div>
      )}

      {/* ==================== LOBBY ==================== */}
      {status === 'WAITING' && (
        <section className="rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-100 px-3.5 py-1 text-xs font-extrabold text-indigo-700">
            <Users className="h-4 w-4" /> SẢNH CHỜ ĐẤU TRƯỜNG ({leaderboard.length} người)
          </span>
          <div className="mt-4 font-mono text-5xl font-extrabold tracking-widest text-indigo-700">
            {roomCode}
          </div>
          <p className="mt-2 text-sm text-slate-600">
            Mời bạn bè nhập mã để thi đấu cùng nhóm, hoặc bấm bắt đầu ngay để tự luyện tốc độ!
          </p>

          <div className="mx-auto mt-6 grid max-w-2xl gap-3 sm:grid-cols-2">
            {leaderboard.map((p) => (
              <div
                key={`${p.userId}-${p.fullName}`}
                className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3 text-left"
              >
                <AvatarSvg items={avatarItems} size="sm" />
                <div>
                  <div className="text-sm font-extrabold text-slate-900">{p.fullName}</div>
                  <div className="text-xs font-semibold text-emerald-600">Đã sẵn sàng</div>
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={handleStartMatch}
            className="mt-8 inline-flex items-center gap-2 rounded-2xl bg-indigo-600 px-8 py-4 text-base font-extrabold text-white shadow-lg transition hover:bg-indigo-700"
          >
            <Play className="h-5 w-5" />
            <span>{leaderboard.length <= 1 ? 'Bắt đầu tự luyện tốc độ' : 'Bắt đầu trận đấu ngay!'}</span>
          </button>
        </section>
      )}

      {/* ==================== LIVE ==================== */}
      {status === 'LIVE' && activeQ && (
        <section className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-5 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-8">
            <div className="flex items-center justify-between text-xs font-extrabold">
              <span className="rounded-full bg-indigo-100 px-3 py-1 text-indigo-700">
                Câu {activeQ.questionIndex + 1} / {activeQ.totalQuestions}
              </span>
              <span className="font-mono text-base text-rose-600">{timeLeft}s</span>
            </div>

            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 via-amber-400 to-rose-500 transition-all duration-300"
                style={{ width: `${pctLeft}%` }}
              />
            </div>

            <div className="text-lg font-extrabold leading-relaxed text-slate-900 sm:text-xl">
              <RichContent content={activeQ.question.content} />
              <QuestionMediaGallery media={activeQ.question.media} slot="QUESTION" />
            </div>

            {activeQ.question.question_type === 'SHORT_ANSWER' ? (
              <div className="flex gap-2">
                <input
                  type="text"
                  disabled={answered}
                  value={shortInput}
                  onChange={(e) => setShortInput(e.target.value)}
                  placeholder="Nhập nhanh đáp án..."
                  className="flex-1 rounded-2xl border border-slate-300 px-4 py-3 text-sm font-bold"
                />
                <button
                  type="button"
                  disabled={answered || !shortInput.trim()}
                  onClick={() => handleSubmitAnswer(shortInput.trim())}
                  className="rounded-2xl bg-indigo-600 px-6 py-3 text-sm font-extrabold text-white disabled:opacity-50"
                >
                  Gửi
                </button>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {(activeQ.question.options_json || ['ĐÚNG', 'SAI']).map((opt, idx) => (
                  <button
                    key={idx}
                    type="button"
                    disabled={answered}
                    onClick={() => handleSubmitAnswer(opt)}
                    className={`rounded-2xl p-4 text-left text-sm font-extrabold shadow-sm transition disabled:opacity-65 ${
                      OPTION_STYLES[idx % OPTION_STYLES.length]
                    }`}
                  >
                    <RichContent inline content={opt} className="text-inherit" />
                    {idx < ARENA_OPTION_SLOTS.length && (
                      <QuestionMediaGallery
                        media={activeQ.question.media}
                        slot={ARENA_OPTION_SLOTS[idx]}
                        compact
                      />
                    )}
                  </button>
                ))}
              </div>
            )}

            {lastFeedback && (
              <div
                className={`flex items-center justify-between rounded-2xl px-4 py-3 text-sm font-extrabold ${
                  lastFeedback.isCorrect
                    ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200'
                    : 'bg-rose-50 text-rose-700 ring-1 ring-rose-200'
                }`}
              >
                <span>
                  {lastFeedback.isCorrect
                    ? `Chính xác! +${lastFeedback.pointsAwarded} điểm tốc độ`
                    : 'Chưa đúng câu này! Cố lên ở câu tiếp theo nhé.'}
                </span>
                {lastFeedback.streak >= 2 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-400 px-3 py-0.5 text-xs text-slate-950">
                    <Flame className="h-3.5 w-3.5" /> Streak x{lastFeedback.streak}!
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Live Leaderboard */}
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-4">
            <h3 className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
              <Trophy className="h-4 w-4 text-amber-500" />
              BXH Trực tiếp
            </h3>
            <div className="mt-4 space-y-2.5">
              {leaderboard.map((row) => (
                <div
                  key={`${row.userId}-${row.fullName}`}
                  className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50 px-3 py-2.5 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-600 font-extrabold text-white">
                      {row.rank}
                    </span>
                    <span className="font-bold text-slate-900">{row.fullName}</span>
                  </div>
                  <span className="font-extrabold text-indigo-700">{row.score}đ</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* ==================== 3-SECOND INTERMISSION SUMMARY ==================== */}
      {status === 'INTERMISSION' && summary && (
        <section className="mx-auto max-w-3xl space-y-5 rounded-3xl border border-indigo-200 bg-white p-7 text-center shadow-md">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3.5 py-1 text-xs font-extrabold text-emerald-800">
            <CheckCircle2 className="h-4 w-4" /> Tổng kết câu {summary.questionIndex + 1}/
            {summary.totalQuestions} · Tự động chuyển sau {summary.nextInSec}s
          </span>

          <div className="rounded-2xl bg-emerald-50 p-4 ring-1 ring-emerald-200">
            <div className="text-xs font-bold uppercase text-emerald-700">Đáp án chính xác</div>
            <div className="mt-1 text-lg font-extrabold text-emerald-950">
              <RichContent inline content={summary.correctAnswer} />
            </div>
            {summary.explanation && (
              <div className="mt-2 text-xs text-slate-700">
                <RichContent content={summary.explanation} />
              </div>
            )}
          </div>

          <div className="space-y-2 text-left">
            <div className="text-xs font-extrabold uppercase text-slate-500">
              Bảng xếp hạng tạm thời
            </div>
            {summary.leaderboard.slice(0, 5).map((row) => (
              <div
                key={`${row.userId}-${row.fullName}`}
                className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-2.5 text-xs font-bold"
              >
                <span>
                  #{row.rank} · {row.fullName}
                </span>
                <span className="font-extrabold text-indigo-700">
                  {row.score}đ ({row.correctCount} đúng)
                </span>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={handleNextQuestionNow}
            className="inline-flex items-center gap-1.5 rounded-2xl bg-indigo-600 px-6 py-3 text-xs font-extrabold text-white hover:bg-indigo-700"
          >
            <span>{summary.isLast ? 'Xem bục vinh danh ngay' : 'Câu tiếp theo ngay'}</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </section>
      )}

      {/* ==================== FINISHED PODIUM ==================== */}
      {status === 'FINISHED' && (() => {
        const p1 = leaderboard.find((p) => p.rank === 1) || null;
        const p2 = leaderboard.find((p) => p.rank === 2) || null;
        const p3 = leaderboard.find((p) => p.rank === 3) || null;
        const myEntry = user ? leaderboard.find((p) => p.userId === user.id) || null : null;

        return (
          <section className="space-y-6 rounded-3xl border border-amber-200 bg-white p-6 text-center shadow-md sm:p-8">
            <div className="flex flex-col items-center">
              <WildlifeMascot animal="tiger" size={84} />
              <span className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-[#FFF4D6] px-4 py-1 text-xs font-extrabold text-[#6B3E26] ring-1 ring-[#FDE09B]">
                <Trophy className="h-4 w-4 text-[#D97706]" /> VINH DANH TOP 3 ĐẤU TRƯỜNG
              </span>
              <h2 className="font-display mt-2 text-2xl font-extrabold text-slate-900">
                Trận đấu đã khép lại đầy kịch tính!
              </h2>
            </div>

            {myEntry?.ranked_up && myEntry.new_tier && (
              <div className="mx-auto max-w-xl rounded-3xl border-2 border-amber-400 bg-gradient-to-r from-amber-50 via-yellow-50 to-indigo-50 p-5 shadow-md">
                <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-400 px-3 py-0.5 text-xs font-extrabold text-slate-950">
                  <Sparkles className="h-3.5 w-3.5" /> THĂNG HẠNG ĐẤU TRƯỜNG!
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
                  {myEntry.old_tier && <RankBadge tierCode={myEntry.old_tier.code} size="sm" />}
                  <ArrowRight className="h-4 w-4 text-amber-600" />
                  <RankBadge tierCode={myEntry.new_tier.code} size="md" />
                </div>
                <p className="mt-2 text-xs font-bold text-slate-700">
                  Chúc mừng bạn đã đạt{' '}
                  <strong className="text-indigo-700">
                    {(myEntry.total_arena_points ?? myEntry.score).toLocaleString('vi-VN')} điểm Đấu trường
                  </strong>{' '}
                  và bước lên Hạng {myEntry.new_tier.name}!
                </p>
              </div>
            )}

            {/* Bục Top 2 - Top 1 - Top 3 */}
            <div className="mx-auto grid max-w-3xl grid-cols-3 items-end gap-2 sm:gap-5">
              {/* Top 2 */}
              <div className="flex flex-col items-center">
                {p2 ? (
                  <div className="flex w-full flex-col items-center rounded-3xl border border-slate-300 bg-slate-50 px-2 py-4 sm:p-5">
                    <span className="rounded-full bg-slate-700 px-2.5 py-0.5 text-[11px] font-extrabold text-white">
                      Hạng #2
                    </span>
                    <div className="mt-3">
                      <AvatarSvg avatarJson={p2.avatar_json} items={avatarItems} size="sm" />
                    </div>
                    <div className="mt-2 line-clamp-1 text-xs font-extrabold text-slate-900 sm:text-sm">
                      {p2.fullName}
                    </div>
                    {p2.new_tier && (
                      <div className="mt-1.5">
                        <RankBadge tierCode={p2.new_tier.code} size="sm" />
                      </div>
                    )}
                    <div className="mt-2 text-base font-extrabold text-indigo-700 sm:text-lg">
                      +{p2.score}đ
                    </div>
                    <div className="text-[11px] font-semibold text-slate-500">
                      {p2.correctCount} đúng
                    </div>
                  </div>
                ) : (
                  <div className="h-32 w-full rounded-3xl border border-dashed border-slate-200 bg-slate-50/40" />
                )}
              </div>

              {/* Top 1 */}
              <div className="flex flex-col items-center">
                {p1 && (
                  <div className="flex w-full flex-col items-center rounded-3xl border-2 border-amber-400 bg-gradient-to-b from-amber-50 to-yellow-50 px-2 py-5 shadow-lg sm:p-6">
                    <span className="rounded-full bg-amber-500 px-3 py-0.5 text-xs font-extrabold text-white">
                      Quán quân #1
                    </span>
                    <div className="mt-3">
                      <AvatarSvg
                        avatarJson={p1.avatar_json}
                        items={avatarItems}
                        size="md"
                        className="ring-4 ring-amber-300"
                      />
                    </div>
                    <div className="mt-3 line-clamp-1 text-sm font-extrabold text-slate-900 sm:text-base">
                      {p1.fullName}
                    </div>
                    {p1.new_tier && (
                      <div className="mt-1.5">
                        <RankBadge tierCode={p1.new_tier.code} size="sm" />
                      </div>
                    )}
                    <div className="mt-2 text-lg font-extrabold text-amber-700 sm:text-2xl">
                      +{p1.score}đ
                    </div>
                    <div className="text-xs font-semibold text-amber-900/80">
                      {p1.correctCount} đúng · Streak {p1.maxStreak}
                    </div>
                  </div>
                )}
              </div>

              {/* Top 3 */}
              <div className="flex flex-col items-center">
                {p3 ? (
                  <div className="flex w-full flex-col items-center rounded-3xl border border-orange-300 bg-orange-50/60 px-2 py-3 sm:p-4">
                    <span className="rounded-full bg-amber-800 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-50">
                      Hạng #3
                    </span>
                    <div className="mt-2.5">
                      <AvatarSvg avatarJson={p3.avatar_json} items={avatarItems} size="sm" />
                    </div>
                    <div className="mt-2 line-clamp-1 text-xs font-extrabold text-slate-900 sm:text-sm">
                      {p3.fullName}
                    </div>
                    {p3.new_tier && (
                      <div className="mt-1.5">
                        <RankBadge tierCode={p3.new_tier.code} size="sm" />
                      </div>
                    )}
                    <div className="mt-2 text-base font-extrabold text-indigo-700 sm:text-lg">
                      +{p3.score}đ
                    </div>
                    <div className="text-[11px] font-semibold text-slate-500">
                      {p3.correctCount} đúng
                    </div>
                  </div>
                ) : (
                  <div className="h-28 w-full rounded-3xl border border-dashed border-orange-200 bg-orange-50/30" />
                )}
              </div>
            </div>

            {/* Thanh tiến độ hạng cá nhân sau trận */}
            {myEntry && myEntry.new_tier && (
              <div className="mx-auto max-w-xl rounded-2xl border border-indigo-100 bg-indigo-50/70 p-4 text-left">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <RankBadge tierCode={myEntry.new_tier.code} size="sm" />
                    <span className="text-xs font-extrabold text-slate-900">
                      Tổng {(myEntry.total_arena_points ?? myEntry.score).toLocaleString('vi-VN')} điểm
                    </span>
                  </div>
                  <span className="text-xs font-bold text-indigo-700">
                    +{myEntry.score} điểm trận này · +{myEntry.xpEarned ?? 30} XP
                  </span>
                </div>
                <div className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-indigo-200/70">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-indigo-600 to-sky-500 transition-all"
                    style={{ width: `${myEntry.progress_pct ?? 0}%` }}
                  />
                </div>
                <div className="mt-1 text-[11px] font-semibold text-slate-600">
                  {(myEntry.points_to_next_tier ?? 0) > 0
                    ? `Còn thiếu ${(myEntry.points_to_next_tier ?? 0).toLocaleString('vi-VN')} điểm để lên hạng tiếp theo.`
                    : 'Bạn đang ở cấp bậc cao nhất: Kim Cương!'}
                </div>
              </div>
            )}

            <div className="mx-auto max-w-xl rounded-2xl bg-emerald-50 p-4 text-xs font-bold text-emerald-800 ring-1 ring-emerald-200">
              <Sparkles className="mr-1.5 inline h-4 w-4 text-emerald-600" />
              Điểm Đấu trường, XP &amp; chuỗi Streak đã được tự động lưu vào hồ sơ! Ghé{' '}
              <Link href="/student/avatar" className="underline">
                Tủ đồ Avatar Gen Z
              </Link>{' '}
              để mở khóa vật phẩm mới.
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/arena?tab=leaderboard"
                className="inline-flex items-center gap-2 rounded-2xl bg-amber-400 px-5 py-2.5 text-xs font-extrabold text-slate-950 shadow-sm hover:bg-amber-300"
              >
                <Trophy className="h-4 w-4" /> Xem Bảng xếp hạng Đấu trường
              </Link>
              <button
                type="button"
                onClick={handleStartMatch}
                className="inline-flex items-center gap-2 rounded-2xl border border-indigo-200 bg-indigo-50 px-5 py-2.5 text-xs font-extrabold text-indigo-700 hover:bg-indigo-100"
              >
                <Play className="h-4 w-4" /> Chơi lại trận mới
              </button>
            </div>
          </section>
        );
      })()}
    </main>
  );
}

export default function ArenaRoomPage() {
  return (
    <RoleGuard>
      <ArenaRoomPageContent />
    </RoleGuard>
  );
}
