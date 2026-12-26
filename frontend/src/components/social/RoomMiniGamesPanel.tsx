'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Clock,
  Crown,
  Flame,
  Gamepad2,
  Hand,
  Layers,
  Lock,
  Play,
  RotateCw,
  Send,
  Square,
  ThumbsUp,
  Trophy,
  Zap,
} from 'lucide-react';
import RichContent from '@/components/RichContent';
import QuestionMediaGallery, {
  type QuestionMediaItem,
  type QuestionMediaSlot,
} from '@/components/curriculum/QuestionMediaGallery';
import { roomAudioEngine } from '@/lib/roomAudioEngine';

const QUIZ_OPTION_SLOTS: QuestionMediaSlot[] = ['OPTION_A', 'OPTION_B', 'OPTION_C', 'OPTION_D'];

export type MiniGameType =
  | 'QUIZ_SPRINT'
  | 'TERM_GUESS'
  | 'REVERSE_PROOF_60S'
  | 'FLASHCARD_RACE';

export interface RoomGameScoreEntry {
  memberId: number;
  displayName: string;
  isAnonymous: boolean;
  score: number;
  streak: number;
  correctCount: number;
  xpAwarded?: number;
}

export interface RoomGamePublicState {
  gameId: string;
  roomCode: string;
  type: MiniGameType;
  status: 'LOBBY' | 'SPINNING' | 'PLAYING' | 'INTERMISSION' | 'ENDED';
  startedByMemberId: number;
  roundIndex: number;
  totalRounds: number;
  phaseEndsAt: number | null;
  serverTimestamp: number;
  scores: RoomGameScoreEntry[];
  quiz?: {
    questionContent: string;
    options: string[];
    skillTag: string | null;
    media?: QuestionMediaItem[];
    answeredMemberIds: number[];
    correctAnswer?: string;
    explanation?: string | null;
  };
  termGuess?: {
    subMode: 'HINTS' | 'WORD_CHAIN';
    subject?: string;
    hintsRevealed?: string[];
    hintLevel?: number;
    solvedByMemberId?: number | null;
    solvedByName?: string | null;
    revealedTerm?: string;
    recentGuesses?: Array<{ memberId: number; displayName: string; guess: string; correct: boolean }>;
    currentWord?: string;
    requiredStartChar?: string;
    usedWords?: string[];
    currentTurnMemberId?: number | null;
    currentTurnName?: string | null;
    chainLength?: number;
    lastMoveNote?: string | null;
  };
  reverseProof?: {
    subPhase: 'LOBBY' | 'SPINNING' | 'TOPIC_INPUT' | 'SPEAKING' | 'RESULT';
    raisedHandMemberIds: number[];
    wheelCandidates: Array<{ memberId: number; displayName: string }>;
    wheelAngle: number;
    speakerMemberId: number | null;
    speakerName: string | null;
    topic: string;
    summaryText: string;
    understoodMemberIds: number[];
    peerTotal: number;
    passed?: boolean;
  };
  flashcard?: {
    deckTitle: string;
    front: string;
    options: string[];
    answeredMemberIds: number[];
    correctBack?: string;
  };
  xpRewards?: Array<{
    memberId: number;
    displayName: string;
    xpAdded: number;
    capped: boolean;
  }>;
}

export interface FlashcardDeckOption {
  id: string | number;
  title: string;
  card_count: number;
  subject?: string;
}

interface RoomMiniGamesPanelProps {
  activeGame: RoomGamePublicState | null;
  isHost: boolean;
  myMemberId: number | null;
  phase: 'WORK' | 'BREAK';
  roomMode: 'STRICT_FOCUS' | 'OPEN_DISCUSSION';
  allowBreakGames: boolean;
  builtinDecks: FlashcardDeckOption[];
  myDecks: FlashcardDeckOption[];
  onStartGame: (payload: {
    type: MiniGameType;
    gradeLevel?: number;
    termSubMode?: 'HINTS' | 'WORD_CHAIN';
    deckId?: string | number;
  }) => Promise<void>;
  onGameAction: (
    payload: { action: string; [key: string]: unknown }
  ) => Promise<{ ok: boolean; error?: string; feedback?: Record<string, unknown> }>;
  onStopGame: () => Promise<void>;
}

const CHOICE_COLORS = [
  'border-indigo-500 bg-indigo-600 text-white hover:bg-indigo-700',
  'border-sky-500 bg-sky-600 text-white hover:bg-sky-700',
  'border-amber-500 bg-amber-500 text-slate-950 hover:bg-amber-600',
  'border-emerald-500 bg-emerald-600 text-white hover:bg-emerald-700',
];

const WHEEL_SLICE_COLORS = [
  '#4F46E5',
  '#0284C7',
  '#10B981',
  '#F59E0B',
  '#EC4899',
  '#8B5CF6',
  '#14B8A6',
  '#EA580C',
];

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeSlice(cx: number, cy: number, r: number, startAngle: number, endAngle: number) {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = endAngle - startAngle <= 180 ? '0' : '1';
  return `M ${cx} ${cy} L ${start.x} ${start.y} A ${r} ${r} 0 ${largeArc} 0 ${end.x} ${end.y} Z`;
}

export default function RoomMiniGamesPanel({
  activeGame,
  isHost,
  myMemberId,
  phase,
  roomMode,
  allowBreakGames,
  builtinDecks,
  myDecks,
  onStartGame,
  onGameAction,
  onStopGame,
}: RoomMiniGamesPanelProps) {
  const [quizGrade, setQuizGrade] = useState<number>(10);
  const [termSubMode, setTermSubMode] = useState<'HINTS' | 'WORD_CHAIN'>('HINTS');
  const [selectedDeckId, setSelectedDeckId] = useState<string>(
    builtinDecks[0]?.id ? String(builtinDecks[0].id) : 'builtin_math'
  );
  const [guessInput, setGuessInput] = useState('');
  const [wordInput, setWordInput] = useState('');
  const [topicInput, setTopicInput] = useState('');
  const [summaryInput, setSummaryInput] = useState('');
  const [selectedChoice, setSelectedChoice] = useState<string | null>(null);
  const [localMsg, setLocalMsg] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);

  const lastTickSecRef = useRef<number>(-1);
  const lastGameStatusRef = useRef<string | null>(null);

  const isUnlocked = allowBreakGames && (phase === 'BREAK' || roomMode === 'OPEN_DISCUSSION');

  // Đồng bộ đồng hồ đếm ngược mượt + âm thanh countdown_tick 5 giây cuối
  useEffect(() => {
    if (!activeGame?.phaseEndsAt) {
      setSecondsLeft(0);
      return;
    }
    const update = () => {
      const rem = Math.max(0, Math.ceil((activeGame.phaseEndsAt! - Date.now()) / 1000));
      setSecondsLeft(rem);
      if (
        activeGame.status === 'PLAYING' &&
        rem > 0 &&
        rem <= 5 &&
        rem !== lastTickSecRef.current
      ) {
        lastTickSecRef.current = rem;
        roomAudioEngine.playSfx('countdown_tick');
      }
    };
    update();
    const id = setInterval(update, 250);
    return () => clearInterval(id);
  }, [activeGame?.phaseEndsAt, activeGame?.status, activeGame?.roundIndex]);

  // Bật/Tắt nhạc nền BREAK_BGM và tiếng wheel_tick / victory_fanfare
  useEffect(() => {
    const running = Boolean(activeGame && activeGame.status !== 'ENDED');
    roomAudioEngine.setBreakBgmActive(running);

    if (activeGame?.status === 'ENDED' && lastGameStatusRef.current !== 'ENDED') {
      roomAudioEngine.playSfx('victory_fanfare');
    }
    lastGameStatusRef.current = activeGame?.status ?? null;

    let wheelTickInterval: ReturnType<typeof setInterval> | null = null;
    if (activeGame?.type === 'REVERSE_PROOF_60S' && activeGame.status === 'SPINNING') {
      let ticks = 0;
      wheelTickInterval = setInterval(() => {
        ticks += 1;
        if (ticks <= 16) roomAudioEngine.playSfx('wheel_tick');
      }, 170);
    }

    return () => {
      if (wheelTickInterval) clearInterval(wheelTickInterval);
    };
  }, [activeGame?.status, activeGame?.type, activeGame]);

  useEffect(() => {
    return () => {
      roomAudioEngine.setBreakBgmActive(false);
    };
  }, []);

  // Reset lựa chọn mỗi vòng mới
  useEffect(() => {
    setSelectedChoice(null);
    setLocalMsg(null);
  }, [activeGame?.gameId, activeGame?.roundIndex]);

  const allDeckOptions = useMemo(() => {
    return [...myDecks, ...builtinDecks];
  }, [myDecks, builtinDecks]);

  if (!allowBreakGames) {
    return (
      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center gap-3 text-slate-600">
          <Gamepad2 className="h-5 w-5 text-slate-400" />
          <p className="text-xs font-bold">
            Chủ phòng hiện đang tắt Mini-game học thuật trong phòng này.
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="rounded-3xl border-2 border-amber-200 bg-gradient-to-br from-white via-amber-50/35 to-sky-50/40 p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-500 text-white shadow-sm">
            <Gamepad2 className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-extrabold text-slate-900">
              4 Mini-game Học thuật Giờ giải lao
            </h2>
            <p className="text-xs font-medium text-slate-600">
              {isUnlocked
                ? 'Đã mở khóa — Cùng cả phòng giải trí nhẹ & nhận XP (tối đa 3 lần/ngày)'
                : 'Tự động mở khóa khi chuyển sang pha nghỉ Pomodoro (Break) hoặc chế độ Thảo luận mở'}
            </p>
          </div>
        </div>

        {activeGame && isHost && (
          <button
            type="button"
            onClick={() => void onStopGame()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-rose-700"
          >
            <Square className="h-3.5 w-3.5" />
            {activeGame.status === 'ENDED' ? 'Đóng bảng kết quả' : 'Kết thúc game'}
          </button>
        )}
      </div>

      {/* Trạng thái khóa trong pha Tập trung */}
      {!activeGame && !isUnlocked && (
        <div className="mt-4 flex items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-4 text-slate-700">
          <Lock className="h-5 w-5 shrink-0 text-amber-600" />
          <div className="text-xs leading-relaxed">
            <span className="font-extrabold text-slate-900">Đang trong pha Tập trung nghiêm túc.</span>{' '}
            Hoàn tất đồng hồ Pomodoro chuyển sang pha <strong>Giải lao (Break)</strong> — hoặc Chủ phòng bật chế độ{' '}
            <strong>Thảo luận mở</strong> — để mở khóa 4 trò chơi học thuật!
          </div>
        </div>
      )}

      {/* Bảng chọn 4 trò chơi */}
      {!activeGame && isUnlocked && (
        <div className="mt-4 grid gap-3.5 sm:grid-cols-2">
          {/* Game 1: QUIZ_SPRINT */}
          <div className="flex flex-col justify-between rounded-2xl border border-indigo-200 bg-white p-4 shadow-sm">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-100 px-2.5 py-0.5 text-[11px] font-extrabold text-indigo-800">
                  <Zap className="h-3.5 w-3.5" /> Đấu trí 5 câu
                </span>
                <span className="text-[11px] font-bold text-emerald-700">+25~40 XP</span>
              </div>
              <h3 className="mt-2 text-sm font-extrabold text-slate-900">
                Đấu trí Chớp nhoáng 5 câu
              </h3>
              <p className="mt-1 text-xs text-slate-600">
                5 câu trắc nghiệm GDPT 2018 · 20 giây/câu · Điểm tốc độ + chuỗi Streak.
              </p>
              {isHost && (
                <div className="mt-3">
                  <label className="mb-1 block text-[11px] font-bold text-slate-600">
                    Lọc khối lớp
                  </label>
                  <select
                    value={quizGrade}
                    onChange={(e) => setQuizGrade(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-bold text-slate-800"
                  >
                    {[6, 7, 8, 9, 10, 11, 12].map((g) => (
                      <option key={g} value={g}>
                        Khối lớp {g}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            {isHost ? (
              <button
                type="button"
                onClick={() => void onStartGame({ type: 'QUIZ_SPRINT', gradeLevel: quizGrade })}
                className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-indigo-700"
              >
                <Play className="h-3.5 w-3.5" /> Bắt đầu Đấu trí 5 câu
              </button>
            ) : (
              <div className="mt-4 rounded-xl bg-slate-100 px-3 py-2 text-center text-[11px] font-bold text-slate-600">
                Chờ Chủ phòng bấm bắt đầu
              </div>
            )}
          </div>

          {/* Game 2: TERM_GUESS */}
          <div className="flex flex-col justify-between rounded-2xl border border-sky-200 bg-white p-4 shadow-sm">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-100 px-2.5 py-0.5 text-[11px] font-extrabold text-sky-800">
                  <BookOpen className="h-3.5 w-3.5" /> Đoán từ / Nối từ
                </span>
                <span className="text-[11px] font-bold text-emerald-700">+25~35 XP</span>
              </div>
              <h3 className="mt-2 text-sm font-extrabold text-slate-900">
                Đoán thuật ngữ 3 gợi ý &amp; Nối từ Tiếng Anh
              </h3>
              <p className="mt-1 text-xs text-slate-600">
                48 thuật ngữ Toán–Lý–Hóa–Sinh–Sử–Anh mở dần 3 gợi ý, hoặc đấu nối từ 12 giây/lượt.
              </p>
              {isHost && (
                <div className="mt-3 flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setTermSubMode('HINTS')}
                    className={`flex-1 rounded-xl px-2.5 py-1.5 text-[11px] font-extrabold transition ${
                      termSubMode === 'HINTS'
                        ? 'bg-[#1B3142] text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    3 gợi ý GDPT
                  </button>
                  <button
                    type="button"
                    onClick={() => setTermSubMode('WORD_CHAIN')}
                    className={`flex-1 rounded-xl px-2.5 py-1.5 text-[11px] font-extrabold transition ${
                      termSubMode === 'WORD_CHAIN'
                        ? 'bg-[#1B3142] text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    Nối từ Tiếng Anh
                  </button>
                </div>
              )}
            </div>
            {isHost ? (
              <button
                type="button"
                onClick={() => void onStartGame({ type: 'TERM_GUESS', termSubMode })}
                className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-sky-700"
              >
                <Play className="h-3.5 w-3.5" /> Bắt đầu{' '}
                {termSubMode === 'HINTS' ? 'Đoán thuật ngữ' : 'Nối từ Tiếng Anh'}
              </button>
            ) : (
              <div className="mt-4 rounded-xl bg-slate-100 px-3 py-2 text-center text-[11px] font-bold text-slate-600">
                Chờ Chủ phòng bấm bắt đầu
              </div>
            )}
          </div>

          {/* Game 3: REVERSE_PROOF_60S */}
          <div className="flex flex-col justify-between rounded-2xl border border-amber-200 bg-white p-4 shadow-sm">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-900">
                  <RotateCw className="h-3.5 w-3.5" /> Bằng chứng ngược
                </span>
                <span className="text-[11px] font-bold text-emerald-700">+30 / +15 XP</span>
              </div>
              <h3 className="mt-2 text-sm font-extrabold text-slate-900">
                Vòng quay &ldquo;Giảng lại 60 giây&rdquo;
              </h3>
              <p className="mt-1 text-xs text-slate-600">
                Giơ tay sẵn sàng, quay vòng quay đồng bộ, giảng lại bài trong 60s. &ge; 50% bạn bấm
                &ldquo;Đã hiểu!&rdquo; cả phòng nhận XP.
              </p>
            </div>
            {isHost ? (
              <button
                type="button"
                onClick={() => void onStartGame({ type: 'REVERSE_PROOF_60S' })}
                className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-amber-700"
              >
                <Play className="h-3.5 w-3.5" /> Mở Vòng quay 60 giây
              </button>
            ) : (
              <div className="mt-4 rounded-xl bg-slate-100 px-3 py-2 text-center text-[11px] font-bold text-slate-600">
                Chờ Chủ phòng bấm bắt đầu
              </div>
            )}
          </div>

          {/* Game 4: FLASHCARD_RACE */}
          <div className="flex flex-col justify-between rounded-2xl border border-emerald-200 bg-white p-4 shadow-sm">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-800">
                  <Layers className="h-3.5 w-3.5" /> Flashcard 3D
                </span>
                <span className="text-[11px] font-bold text-emerald-700">+25~35 XP</span>
              </div>
              <h3 className="mt-2 text-sm font-extrabold text-slate-900">
                Lật thẻ Flashcard tốc độ
              </h3>
              <p className="mt-1 text-xs text-slate-600">
                6 thẻ liên tiếp · 15 giây/thẻ · Dùng bộ thẻ AI Studio của bạn hoặc 3 bộ thẻ mẫu.
              </p>
              {isHost && (
                <div className="mt-3">
                  <label className="mb-1 block text-[11px] font-bold text-slate-600">
                    Chọn bộ thẻ Flashcard
                  </label>
                  <select
                    value={selectedDeckId}
                    onChange={(e) => setSelectedDeckId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-bold text-slate-800"
                  >
                    {myDecks.length > 0 && (
                      <optgroup label="Bộ thẻ AI Studio của bạn">
                        {myDecks.map((d) => (
                          <option key={String(d.id)} value={String(d.id)}>
                            {d.title} ({d.card_count} thẻ)
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label="Bộ thẻ mẫu chuẩn GDPT 2018">
                      {builtinDecks.map((d) => (
                        <option key={String(d.id)} value={String(d.id)}>
                          {d.title} ({d.card_count} thẻ)
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </div>
              )}
            </div>
            {isHost ? (
              <button
                type="button"
                onClick={() =>
                  void onStartGame({
                    type: 'FLASHCARD_RACE',
                    deckId: selectedDeckId.startsWith('builtin_')
                      ? selectedDeckId
                      : Number(selectedDeckId) || allDeckOptions[0]?.id,
                  })
                }
                className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#3B7A14] px-4 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-emerald-800"
              >
                <Play className="h-3.5 w-3.5" /> Bắt đầu Lật thẻ tốc độ
              </button>
            ) : (
              <div className="mt-4 rounded-xl bg-slate-100 px-3 py-2 text-center text-[11px] font-bold text-slate-600">
                Chờ Chủ phòng bấm bắt đầu
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* ĐANG CHƠI GAME HOẶC TỔNG KẾT                                         */}
      {/* ==================================================================== */}
      {activeGame && (
        <div className="mt-4 space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          {/* Thanh trạng thái vòng + đồng hồ */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-lg bg-[#1B3142] px-2.5 py-1 text-xs font-extrabold text-white">
                {activeGame.type === 'QUIZ_SPRINT'
                  ? 'Đấu trí 5 câu'
                  : activeGame.type === 'TERM_GUESS'
                    ? activeGame.termGuess?.subMode === 'WORD_CHAIN'
                      ? 'Nối từ Tiếng Anh'
                      : 'Đoán thuật ngữ 3 gợi ý'
                    : activeGame.type === 'REVERSE_PROOF_60S'
                      ? 'Vòng quay Giảng lại 60 giây'
                      : `Lật thẻ: ${activeGame.flashcard?.deckTitle || 'Flashcard'}`}
              </span>
              {activeGame.type !== 'REVERSE_PROOF_60S' && (
                <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-extrabold text-slate-700">
                  Vòng {Math.min(activeGame.roundIndex + 1, activeGame.totalRounds)} /{' '}
                  {activeGame.totalRounds}
                </span>
              )}
            </div>

            {activeGame.phaseEndsAt && activeGame.status !== 'ENDED' && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1 font-mono text-sm font-black ${
                  secondsLeft <= 5
                    ? 'bg-rose-600 text-white'
                    : 'bg-amber-100 text-amber-900'
                }`}
              >
                <Clock className="h-4 w-4" />
                {secondsLeft}s
              </span>
            )}
          </div>

          {localMsg && (
            <div className="rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs font-extrabold text-sky-900">
              {localMsg}
            </div>
          )}

          {/* MÀN HÌNH KẾT THÚC (TOP 3 + XP) */}
          {activeGame.status === 'ENDED' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-amber-200 bg-gradient-to-r from-amber-50 via-yellow-50 to-emerald-50 p-4 text-center">
                <Trophy className="mx-auto h-9 w-9 text-amber-500" />
                <h3 className="mt-1.5 text-lg font-extrabold text-slate-900">
                  Tổng kết Mini-game!
                </h3>
                {activeGame.type === 'REVERSE_PROOF_60S' && activeGame.reverseProof && (
                  <p className="mt-1 text-xs font-bold text-slate-700">
                    {activeGame.reverseProof.passed
                      ? `🎉 Tuyệt vời! ${activeGame.reverseProof.understoodMemberIds.length} bạn đã bấm "Đã hiểu!" cho phần giảng của ${activeGame.reverseProof.speakerName}.`
                      : `Chưa đạt ngưỡng 50% lượt "Đã hiểu!" — cùng thử lại ở lượt sau nhé!`}
                  </p>
                )}
              </div>

              <div className="space-y-2">
                {activeGame.scores.slice(0, 5).map((s, idx) => (
                  <div
                    key={s.memberId}
                    className={`flex items-center justify-between rounded-2xl border px-4 py-3 ${
                      idx === 0
                        ? 'border-amber-300 bg-amber-50'
                        : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-black ${
                          idx === 0
                            ? 'bg-amber-500 text-white'
                            : idx === 1
                              ? 'bg-slate-400 text-white'
                              : idx === 2
                                ? 'bg-orange-500 text-white'
                                : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        #{idx + 1}
                      </span>
                      <div>
                        <div className="text-sm font-extrabold text-slate-900">
                          {s.displayName} {s.memberId === myMemberId ? '(Bạn)' : ''}
                        </div>
                        <div className="text-[11px] font-semibold text-slate-500">
                          {s.correctCount} câu/lượt chuẩn
                        </div>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono text-sm font-black text-indigo-700">
                        {s.score} điểm
                      </div>
                      {typeof s.xpAwarded === 'number' && s.xpAwarded > 0 && (
                        <div className="text-[11px] font-extrabold text-emerald-700">
                          +{s.xpAwarded} XP
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* GAME 1: QUIZ_SPRINT */}
          {activeGame.status !== 'ENDED' && activeGame.type === 'QUIZ_SPRINT' && activeGame.quiz && (
            <div className="space-y-4">
              {activeGame.quiz.skillTag && (
                <span className="inline-block rounded-full bg-indigo-100 px-3 py-0.5 text-[11px] font-extrabold text-indigo-800">
                  Chuyên đề: {activeGame.quiz.skillTag}
                </span>
              )}
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm font-bold text-slate-900">
                <RichContent content={activeGame.quiz.questionContent} />
                <QuestionMediaGallery media={activeGame.quiz.media} slot="QUESTION" compact />
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2">
                {activeGame.quiz.options.map((opt, idx) => {
                  const answered =
                    myMemberId !== null && activeGame.quiz!.answeredMemberIds.includes(myMemberId);
                  const isCorrectOpt =
                    activeGame.status === 'INTERMISSION' &&
                    activeGame.quiz!.correctAnswer === opt;
                  const isChosen = selectedChoice === opt;
                  return (
                    <button
                      key={`${idx}-${opt}`}
                      type="button"
                      disabled={answered || activeGame.status !== 'PLAYING'}
                      onClick={async () => {
                        setSelectedChoice(opt);
                        const res = await onGameAction({ action: 'answer', answer: opt });
                        if (res.ok && res.feedback) {
                          if (res.feedback.isCorrect) {
                            roomAudioEngine.playSfx('answer_correct', {
                              streak: Number(res.feedback.streak || 0),
                            });
                            setLocalMsg(
                              `🎯 Chính xác! +${res.feedback.pointsAdded} điểm (Streak ${res.feedback.streak})`
                            );
                          } else {
                            roomAudioEngine.playSfx('answer_wrong');
                            setLocalMsg('Chưa chính xác — xem lời giải sau ít giây nhé!');
                          }
                        }
                      }}
                      className={`flex items-start gap-2.5 rounded-2xl border-2 px-4 py-3 text-left text-xs font-extrabold transition ${
                        activeGame.status === 'INTERMISSION'
                          ? isCorrectOpt
                            ? 'border-emerald-600 bg-emerald-600 text-white shadow-md'
                            : isChosen
                              ? 'border-rose-500 bg-rose-100 text-rose-900'
                              : 'border-slate-200 bg-slate-100 text-slate-500 opacity-70'
                          : isChosen
                            ? 'border-slate-900 bg-slate-900 text-white ring-2 ring-slate-400'
                            : CHOICE_COLORS[idx % CHOICE_COLORS.length]
                      } disabled:cursor-default`}
                    >
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-black/15 font-mono text-xs font-black">
                        {String.fromCharCode(65 + idx)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <RichContent content={opt} inline />
                        {idx < QUIZ_OPTION_SLOTS.length && (
                          <QuestionMediaGallery
                            media={activeGame.quiz?.media}
                            slot={QUIZ_OPTION_SLOTS[idx]}
                            compact
                          />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>

              {activeGame.status === 'INTERMISSION' &&
                (activeGame.quiz.explanation ||
                  (activeGame.quiz.media || []).some((m) => m.slot === 'EXPLANATION')) && (
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-950">
                    <div className="font-extrabold text-emerald-800">Giải thích nhanh:</div>
                    {activeGame.quiz.explanation && (
                      <div className="mt-1">
                        <RichContent content={activeGame.quiz.explanation} />
                      </div>
                    )}
                    <QuestionMediaGallery media={activeGame.quiz.media} slot="EXPLANATION" compact />
                  </div>
                )}
            </div>
          )}

          {/* GAME 2: TERM_GUESS (HINTS & WORD_CHAIN) */}
          {activeGame.status !== 'ENDED' &&
            activeGame.type === 'TERM_GUESS' &&
            activeGame.termGuess && (
              <div className="space-y-4">
                {activeGame.termGuess.subMode === 'HINTS' ? (
                  <>
                    <div className="flex items-center justify-between">
                      <span className="rounded-full bg-sky-100 px-3 py-1 text-xs font-extrabold text-sky-900">
                        Môn: {activeGame.termGuess.subject}
                      </span>
                      <span className="text-xs font-bold text-amber-700">
                        Mốc điểm hiện tại:{' '}
                        {activeGame.termGuess.hintLevel === 1
                          ? '100đ'
                          : activeGame.termGuess.hintLevel === 2
                            ? '70đ'
                            : '40đ'}
                      </span>
                    </div>

                    <div className="space-y-2">
                      {(activeGame.termGuess.hintsRevealed || []).map((hint, idx) => (
                        <div
                          key={idx}
                          className="rounded-2xl border border-sky-200 bg-sky-50/70 px-4 py-3 text-xs font-semibold text-slate-900"
                        >
                          <span className="mr-2 rounded-md bg-sky-700 px-2 py-0.5 text-[10px] font-extrabold text-white">
                            Gợi ý {idx + 1}
                          </span>
                          {hint}
                        </div>
                      ))}
                    </div>

                    {activeGame.status === 'INTERMISSION' ? (
                      <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-center">
                        <div className="text-xs font-bold text-emerald-700">Đáp án chuẩn:</div>
                        <div className="mt-1 text-xl font-black text-emerald-900">
                          {activeGame.termGuess.revealedTerm}
                        </div>
                        {activeGame.termGuess.solvedByName && (
                          <div className="mt-1 text-xs font-extrabold text-amber-700">
                            🏆 {activeGame.termGuess.solvedByName} đoán đúng nhanh nhất!
                          </div>
                        )}
                      </div>
                    ) : (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (!guessInput.trim()) return;
                          const g = guessInput.trim();
                          setGuessInput('');
                          const res = await onGameAction({ action: 'guess', guess: g });
                          if (res.ok && res.feedback?.isCorrect) {
                            roomAudioEngine.playSfx('answer_correct', { streak: 2 });
                            setLocalMsg(`🎉 Chuẩn xác! +${res.feedback.pointsAdded} điểm!`);
                          } else {
                            roomAudioEngine.playSfx('answer_wrong');
                            setLocalMsg(`"${g}" chưa đúng — thử lại nhé!`);
                          }
                        }}
                        className="flex gap-2"
                      >
                        <input
                          type="text"
                          value={guessInput}
                          onChange={(e) => setGuessInput(e.target.value)}
                          placeholder="Gõ thuật ngữ bạn đoán (không cần phân biệt hoa thường)..."
                          className="flex-1 rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-semibold text-slate-900"
                        />
                        <button
                          type="submit"
                          className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2.5 text-xs font-extrabold text-white hover:bg-sky-700"
                        >
                          <Send className="h-4 w-4" /> Đoán
                        </button>
                      </form>
                    )}

                    {(activeGame.termGuess.recentGuesses || []).length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {activeGame.termGuess.recentGuesses!.map((rg, idx) => (
                          <span
                            key={idx}
                            className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                              rg.correct
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {rg.displayName}: &ldquo;{rg.guess}&rdquo;
                          </span>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  /* WORD_CHAIN */
                  <>
                    <div className="rounded-2xl border border-indigo-200 bg-indigo-50 p-4 text-center">
                      <div className="text-xs font-bold text-indigo-700">Từ hiện tại</div>
                      <div className="mt-1 font-mono text-2xl font-black uppercase tracking-wider text-indigo-950">
                        {activeGame.termGuess.currentWord}
                      </div>
                      <div className="mt-2 text-xs font-extrabold text-slate-800">
                        Lượt của:{' '}
                        <span className="text-emerald-700">
                          {activeGame.termGuess.currentTurnName}
                          {activeGame.termGuess.currentTurnMemberId === myMemberId
                            ? ' (Lượt của bạn!)'
                            : ''}
                        </span>{' '}
                        · Bắt đầu bằng chữ{' '}
                        <span className="rounded bg-amber-500 px-1.5 py-0.5 font-mono text-white">
                          {activeGame.termGuess.requiredStartChar?.toUpperCase()}
                        </span>
                      </div>
                    </div>

                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!wordInput.trim()) return;
                        const w = wordInput.trim();
                        const res = await onGameAction({ action: 'submit_word', word: w });
                        if (res.ok) {
                          setWordInput('');
                          roomAudioEngine.playSfx('answer_correct', {
                            streak: activeGame.termGuess?.chainLength || 1,
                          });
                          setLocalMsg(`+20 điểm! Nối từ "${w}" thành công!`);
                        } else {
                          roomAudioEngine.playSfx('answer_wrong');
                          setLocalMsg(res.error || 'Từ chưa hợp lệ.');
                        }
                      }}
                      className="flex gap-2"
                    >
                      <input
                        type="text"
                        value={wordInput}
                        disabled={
                          activeGame.termGuess.currentTurnMemberId !== null &&
                          activeGame.termGuess.currentTurnMemberId !== myMemberId
                        }
                        onChange={(e) => setWordInput(e.target.value)}
                        placeholder={`Nhập từ Tiếng Anh bắt đầu bằng "${activeGame.termGuess.requiredStartChar?.toUpperCase()}"...`}
                        className="flex-1 rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-bold text-slate-900 disabled:bg-slate-100"
                      />
                      <button
                        type="submit"
                        disabled={
                          activeGame.termGuess.currentTurnMemberId !== null &&
                          activeGame.termGuess.currentTurnMemberId !== myMemberId
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-extrabold text-white hover:bg-indigo-700 disabled:opacity-50"
                      >
                        <Send className="h-4 w-4" /> Nối từ
                      </button>
                    </form>

                    <div className="flex flex-wrap gap-1.5">
                      {(activeGame.termGuess.usedWords || []).map((w) => (
                        <span
                          key={w}
                          className="rounded-lg bg-slate-100 px-2.5 py-1 font-mono text-xs font-bold text-slate-700"
                        >
                          {w}
                        </span>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

          {/* GAME 3: REVERSE_PROOF_60S (VÒNG QUAY GIẢNG LẠI 60 GIÂY) */}
          {activeGame.status !== 'ENDED' &&
            activeGame.type === 'REVERSE_PROOF_60S' &&
            activeGame.reverseProof && (
              <div className="space-y-4">
                {(activeGame.reverseProof.subPhase === 'LOBBY' ||
                  activeGame.reverseProof.subPhase === 'SPINNING') && (
                  <div className="grid items-center gap-5 md:grid-cols-2">
                    {/* Vòng quay SVG đồng bộ */}
                    <div className="relative mx-auto flex h-56 w-56 items-center justify-center">
                      {/* Kim chỉ trên đỉnh */}
                      <div className="absolute -top-2 left-1/2 z-20 -translate-x-1/2">
                        <div className="h-0 w-0 border-x-[10px] border-t-[18px] border-x-transparent border-t-rose-600 drop-shadow" />
                      </div>
                      <svg
                        viewBox="0 0 200 200"
                        className="h-52 w-52 drop-shadow-md transition-transform duration-[3000ms] ease-out"
                        style={{
                          transform: `rotate(${activeGame.reverseProof.wheelAngle}deg)`,
                        }}
                      >
                        {(activeGame.reverseProof.wheelCandidates.length > 0
                          ? activeGame.reverseProof.wheelCandidates
                          : [{ memberId: 0, displayName: 'KIOSTUDY' }]
                        ).map((cand, idx, arr) => {
                          const seg = 360 / arr.length;
                          const start = idx * seg;
                          const end = start + seg;
                          const mid = start + seg / 2;
                          const textPos = polarToCartesian(100, 100, 62, mid);
                          return (
                            <g key={cand.memberId}>
                              {arr.length === 1 ? (
                                <circle cx={100} cy={100} r={94} fill={WHEEL_SLICE_COLORS[0]} />
                              ) : (
                                <path
                                  d={describeSlice(100, 100, 94, start, end)}
                                  fill={WHEEL_SLICE_COLORS[idx % WHEEL_SLICE_COLORS.length]}
                                  stroke="#ffffff"
                                  strokeWidth="2"
                                />
                              )}
                              <text
                                x={textPos.x}
                                y={textPos.y}
                                fill="#ffffff"
                                fontSize="9.5"
                                fontWeight="800"
                                textAnchor="middle"
                                dominantBaseline="middle"
                              >
                                {cand.displayName.slice(0, 11)}
                              </text>
                            </g>
                          );
                        })}
                        <circle cx={100} cy={100} r={16} fill="#1B3142" stroke="#fff" strokeWidth="3" />
                      </svg>
                    </div>

                    <div className="space-y-3">
                      <h3 className="text-sm font-extrabold text-slate-900">
                        {activeGame.reverseProof.subPhase === 'SPINNING'
                          ? 'Đang quay chọn người giảng bài 60 giây...'
                          : 'Bấm giơ tay nếu bạn sẵn sàng giảng lại kiến thức vừa học!'}
                      </h3>
                      <p className="text-xs text-slate-600">
                        Đã giơ tay:{' '}
                        <span className="font-extrabold text-amber-700">
                          {activeGame.reverseProof.raisedHandMemberIds.length} bạn
                        </span>{' '}
                        (Nếu không ai giơ tay, vòng quay chọn ngẫu nhiên toàn phòng).
                      </p>

                      {activeGame.reverseProof.subPhase === 'LOBBY' && (
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => void onGameAction({ action: 'raise_hand' })}
                            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-extrabold transition ${
                              myMemberId !== null &&
                              activeGame.reverseProof.raisedHandMemberIds.includes(myMemberId)
                                ? 'bg-emerald-600 text-white'
                                : 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                            }`}
                          >
                            <Hand className="h-4 w-4" />
                            {myMemberId !== null &&
                            activeGame.reverseProof.raisedHandMemberIds.includes(myMemberId)
                              ? 'Đã giơ tay sẵn sàng!'
                              : 'Giơ tay sẵn sàng'}
                          </button>

                          {isHost && (
                            <button
                              type="button"
                              onClick={() => void onGameAction({ action: 'spin' })}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-5 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-amber-700"
                            >
                              <RotateCw className="h-4 w-4" /> Quay ngay!
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {activeGame.reverseProof.subPhase === 'TOPIC_INPUT' && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
                    <div className="text-sm font-extrabold text-amber-950">
                      🎤 Người được chọn: {activeGame.reverseProof.speakerName}
                    </div>
                    {activeGame.reverseProof.speakerMemberId === myMemberId || isHost ? (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (!topicInput.trim()) return;
                          await onGameAction({
                            action: 'start_speaking',
                            topic: topicInput.trim(),
                          });
                          setTopicInput('');
                        }}
                        className="mt-3 flex flex-wrap gap-2"
                      >
                        <input
                          type="text"
                          required
                          value={topicInput}
                          onChange={(e) => setTopicInput(e.target.value)}
                          placeholder="VD: Cách tìm cực trị hàm bậc 3 bằng đạo hàm"
                          className="flex-1 rounded-xl border border-amber-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-900"
                        />
                        <button
                          type="submit"
                          className="rounded-xl bg-amber-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-amber-700"
                        >
                          Bắt đầu 60 giây giảng bài!
                        </button>
                      </form>
                    ) : (
                      <p className="mt-1.5 text-xs text-amber-800">
                        Đang chờ {activeGame.reverseProof.speakerName} nhập chủ đề vừa học...
                      </p>
                    )}
                  </div>
                )}

                {activeGame.reverseProof.subPhase === 'SPEAKING' && (
                  <div className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-xs font-bold text-emerald-700">
                          Người giảng: {activeGame.reverseProof.speakerName}
                        </span>
                        <h3 className="text-base font-extrabold text-slate-900">
                          Chủ đề: {activeGame.reverseProof.topic}
                        </h3>
                      </div>
                      <span className="rounded-full bg-emerald-600 px-3 py-1 text-xs font-extrabold text-white">
                        👍 {activeGame.reverseProof.understoodMemberIds.length} /{' '}
                        {Math.max(1, activeGame.reverseProof.peerTotal)} bạn đã hiểu
                      </span>
                    </div>

                    {activeGame.reverseProof.speakerMemberId === myMemberId ? (
                      <div className="space-y-2">
                        <p className="text-xs font-semibold text-slate-700">
                          Bật Mic để giảng trực tiếp (nhạc nền sẽ tự hạ xuống 15%) hoặc gõ ý chính bên dưới:
                        </p>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={summaryInput}
                            onChange={(e) => setSummaryInput(e.target.value)}
                            placeholder="Gõ tóm tắt nhanh ý chính đang giảng..."
                            className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              void onGameAction({
                                action: 'update_summary',
                                summary: summaryInput,
                              })
                            }
                            className="rounded-xl bg-[#1B3142] px-3.5 py-2 text-xs font-extrabold text-white"
                          >
                            Cập nhật
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-medium text-slate-700">
                          {activeGame.reverseProof.summaryText
                            ? `Tóm tắt: "${activeGame.reverseProof.summaryText}"`
                            : 'Hãy lắng nghe bạn giảng qua Mic và bấm "Đã hiểu!" nếu bạn nắm rõ ý chính.'}
                        </p>
                        <button
                          type="button"
                          disabled={
                            myMemberId !== null &&
                            activeGame.reverseProof.understoodMemberIds.includes(myMemberId)
                          }
                          onClick={async () => {
                            const res = await onGameAction({ action: 'understood' });
                            if (res.ok) {
                              roomAudioEngine.playSfx('answer_correct', { streak: 3 });
                            }
                          }}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-emerald-700 disabled:bg-emerald-300"
                        >
                          <ThumbsUp className="h-4 w-4" />
                          {myMemberId !== null &&
                          activeGame.reverseProof.understoodMemberIds.includes(myMemberId)
                            ? 'Bạn đã bấm Đã hiểu!'
                            : 'Đã hiểu! (+1)'}
                        </button>
                      </div>
                    )}

                    {(isHost || activeGame.reverseProof.speakerMemberId === myMemberId) && (
                      <div className="pt-1 text-right">
                        <button
                          type="button"
                          onClick={() => void onGameAction({ action: 'finish' })}
                          className="rounded-xl bg-amber-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-amber-700"
                        >
                          Chốt phần giảng &amp; Tính XP
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

          {/* GAME 4: FLASHCARD_RACE */}
          {activeGame.status !== 'ENDED' &&
            activeGame.type === 'FLASHCARD_RACE' &&
            activeGame.flashcard && (
              <div className="space-y-4">
                {/* Thẻ lật 3D */}
                <div
                  className={`rounded-2xl border-2 p-5 text-center transition-all duration-500 ${
                    activeGame.status === 'INTERMISSION'
                      ? 'border-emerald-400 bg-gradient-to-br from-emerald-50 to-teal-50'
                      : 'border-sky-300 bg-gradient-to-br from-sky-50 to-indigo-50'
                  }`}
                >
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-sky-700">
                    {activeGame.status === 'INTERMISSION' ? 'Mặt sau (Đáp án chuẩn)' : 'Mặt trước thẻ'}
                  </div>
                  <div className="mt-2 text-base font-extrabold text-slate-900">
                    <RichContent
                      content={
                        activeGame.status === 'INTERMISSION' && activeGame.flashcard.correctBack
                          ? activeGame.flashcard.correctBack
                          : activeGame.flashcard.front
                      }
                    />
                  </div>
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  {activeGame.flashcard.options.map((opt, idx) => {
                    const answered =
                      myMemberId !== null &&
                      activeGame.flashcard!.answeredMemberIds.includes(myMemberId);
                    const isCorrect =
                      activeGame.status === 'INTERMISSION' &&
                      activeGame.flashcard!.correctBack === opt;
                    const isChosen = selectedChoice === opt;
                    return (
                      <button
                        key={`${idx}-${opt}`}
                        type="button"
                        disabled={answered || activeGame.status !== 'PLAYING'}
                        onClick={async () => {
                          setSelectedChoice(opt);
                          const res = await onGameAction({ action: 'answer', answer: opt });
                          if (res.ok && res.feedback) {
                            if (res.feedback.isCorrect) {
                              roomAudioEngine.playSfx('answer_correct', {
                                streak: Number(res.feedback.streak || 0),
                              });
                              setLocalMsg(`⚡ Chuẩn tốc độ! +${res.feedback.pointsAdded} điểm`);
                            } else {
                              roomAudioEngine.playSfx('answer_wrong');
                              setLocalMsg('Chưa đúng — ghi nhớ mặt sau khi thẻ lật nhé!');
                            }
                          }
                        }}
                        className={`flex items-center gap-2 rounded-2xl border-2 px-4 py-3 text-left text-xs font-extrabold transition ${
                          activeGame.status === 'INTERMISSION'
                            ? isCorrect
                              ? 'border-emerald-600 bg-emerald-600 text-white'
                              : isChosen
                                ? 'border-rose-500 bg-rose-100 text-rose-900'
                                : 'border-slate-200 bg-slate-100 text-slate-500 opacity-70'
                            : isChosen
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : CHOICE_COLORS[idx % CHOICE_COLORS.length]
                        }`}
                      >
                        <CheckCircle2 className="h-4 w-4 shrink-0 opacity-75" />
                        <span className="min-w-0 flex-1">
                          <RichContent content={opt} inline />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

          {/* Bảng điểm trực tiếp nhỏ phía dưới */}
          {activeGame.status !== 'ENDED' && activeGame.scores.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
              <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-slate-500">
                <Crown className="h-3.5 w-3.5 text-amber-500" /> BXH trực tiếp:
              </span>
              {activeGame.scores.slice(0, 5).map((s, idx) => (
                <span
                  key={s.memberId}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-extrabold text-slate-800"
                >
                  <span className="text-amber-600">#{idx + 1}</span>
                  <span>{s.displayName}</span>
                  <span className="font-mono text-indigo-700">{s.score}đ</span>
                  {s.streak >= 2 && (
                    <span className="inline-flex items-center text-orange-600">
                      <Flame className="h-3 w-3" />
                      {s.streak}
                    </span>
                  )}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
