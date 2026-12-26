'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import type { Socket } from 'socket.io-client';
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Award,
  Check,
  CheckCircle2,
  Copy,
  Crown,
  Flame,
  MessageCircleHeart,
  Play,
  Scale,
  Shield,
  Sparkles,
  Swords,
  Trophy,
  Users,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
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

type ArenaMatchFormat = 'FFA' | 'TEAM_1V1' | 'TEAM_3V3' | 'TEAM_5V5';
type ArenaTeamSide = 'A' | 'B';
type ArenaTeamSkillCode = 'FIFTY_FIFTY' | 'SHIELD_STREAK';
type ArenaTeamPingCode = 'GO_TEAM' | 'READ_CAREFULLY' | 'NICE_PLAY' | 'FOCUS';

interface TeamSummary {
  side: ArenaTeamSide;
  name: string;
  score: number;
  comboCount: number;
  memberCount: number;
  connectedCount: number;
  usedSkills: {
    FIFTY_FIFTY: boolean;
    SHIELD_STREAK: boolean;
  };
  shieldActiveOnCurrentQ?: boolean;
}

interface TeamsBundle {
  A: TeamSummary;
  B: TeamSummary;
}

interface LeaderboardRow {
  rank: number;
  userId: number;
  fullName: string;
  teamSide?: ArenaTeamSide | null;
  connected?: boolean;
  isMvp?: boolean;
  accuracyPct?: number;
  arenaPoints?: number;
  score: number;
  correctCount: number;
  streak: number;
  maxStreak: number;
  xpEarned?: number;
  arenaPointsAdded?: number;
  coop_bonus_xp?: number;
  avatar_json?: AvatarConfig | null;
  tier?: ArenaTierInfo;
  total_arena_points?: number;
  old_tier?: ArenaTierInfo;
  new_tier?: ArenaTierInfo;
  ranked_up?: boolean;
  points_to_next_tier?: number;
  progress_pct?: number;
}

interface ActiveQuestionPayload {
  matchFormat?: ArenaMatchFormat;
  questionIndex: number;
  totalQuestions: number;
  durationSec: number;
  serverTimestamp?: number;
  endsAt?: number;
  teams?: TeamsBundle;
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
  matchFormat?: ArenaMatchFormat;
  questionIndex: number;
  totalQuestions: number;
  correctAnswer: string;
  explanation: string | null;
  teams?: TeamsBundle;
  questionTeamDeltas?: {
    A: { delta: number; combo: boolean; activeCount: number };
    B: { delta: number; combo: boolean; activeCount: number };
  } | null;
  leaderboard: LeaderboardRow[];
  nextInSec: number;
  isLast: boolean;
}

interface TeamPingMessage {
  id: string;
  teamSide: ArenaTeamSide;
  pingCode: ArenaTeamPingCode;
  label: string;
  fromUserId: number;
  fromName: string;
}

interface FinishedMeta {
  winnerTeam: 'A' | 'B' | 'DRAW' | null;
  mvps: { A: LeaderboardRow | null; B: LeaderboardRow | null } | null;
  rankedPointsCapped: boolean;
  interSchoolBonusApplied: boolean;
}

const OPTION_STYLES = [
  'bg-gradient-to-br from-indigo-600 to-indigo-700 hover:brightness-105 text-white ring-1 ring-inset ring-white/20 active:scale-[0.98]',
  'bg-gradient-to-br from-sky-500 to-cyan-600 hover:brightness-105 text-white ring-1 ring-inset ring-white/20 active:scale-[0.98]',
  'bg-gradient-to-br from-amber-400 to-amber-500 hover:brightness-105 text-slate-950 ring-1 ring-inset ring-white/35 active:scale-[0.98]',
  'bg-gradient-to-br from-emerald-500 to-teal-600 hover:brightness-105 text-white ring-1 ring-inset ring-white/20 active:scale-[0.98]',
];

const TEAM_PING_BUTTONS: Array<{ code: ArenaTeamPingCode; label: string }> = [
  { code: 'GO_TEAM', label: 'Cố lên!' },
  { code: 'READ_CAREFULLY', label: 'Đọc kỹ đề!' },
  { code: 'NICE_PLAY', label: 'Quá đỉnh!' },
  { code: 'FOCUS', label: 'Tập trung!' },
];

const FORMAT_LABELS: Record<ArenaMatchFormat, string> = {
  FFA: 'Đấu Tự do (FFA)',
  TEAM_1V1: 'Đấu đơn 1v1',
  TEAM_3V3: 'Tổ đội 3v3',
  TEAM_5V5: 'Đại chiến 5v5',
};

function ArenaRoomPageContent() {
  const params = useParams();
  const roomCode = decodeURIComponent(String(params?.code || 'KIO-529')).toUpperCase();
  const { user, avatarItems, refreshUser } = useAuth();

  const socketRef = useRef<Socket | null>(null);
  const mutedRef = useRef(false);
  const [muted, setMuted] = useState(false);

  const [roomTitle, setRoomTitle] = useState<string>('');
  const [examTitle, setExamTitle] = useState<string>('');
  const [hostId, setHostId] = useState<number>(0);
  const [matchFormat, setMatchFormat] = useState<ArenaMatchFormat>('FFA');
  const [maxPlayers, setMaxPlayers] = useState<number>(30);
  const [teams, setTeams] = useState<TeamsBundle | null>(null);

  const [status, setStatus] = useState<'WAITING' | 'LIVE' | 'INTERMISSION' | 'FINISHED'>('WAITING');
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [activeQ, setActiveQ] = useState<ActiveQuestionPayload | null>(null);
  const [summary, setSummary] = useState<QuestionSummaryPayload | null>(null);
  const [finishedMeta, setFinishedMeta] = useState<FinishedMeta | null>(null);

  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [timeLeft, setTimeLeft] = useState(20);
  const [answered, setAnswered] = useState(false);
  const [shortInput, setShortInput] = useState('');
  const [lastFeedback, setLastFeedback] = useState<{
    isCorrect: boolean;
    pointsAwarded: number;
    streak: number;
    shieldSavedStreak?: boolean;
  } | null>(null);

  const [eliminatedOptions, setEliminatedOptions] = useState<string[]>([]);
  const [skillBanner, setSkillBanner] = useState<string | null>(null);
  const [teamComboBanner, setTeamComboBanner] = useState<{
    teamSide: ArenaTeamSide;
    teamName: string;
    pointsAdded: number;
  } | null>(null);
  const [teamPings, setTeamPings] = useState<TeamPingMessage[]>([]);
  const [pingCooldownUntil, setPingCooldownUntil] = useState<number>(0);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  // Pre-fetch room metadata for instant title & matchFormat display
  useEffect(() => {
    apiFetch<{
      arena?: {
        title?: string;
        exam_title?: string;
        host_id?: number;
        match_format?: ArenaMatchFormat;
        max_players?: number;
        team_a_name?: string;
        team_b_name?: string;
      };
    }>(`/api/arena/rooms/${encodeURIComponent(roomCode)}`)
      .then((res) => {
        if (!res.arena) return;
        setRoomTitle(res.arena.title || '');
        setExamTitle(res.arena.exam_title || '');
        if (res.arena.host_id) setHostId(Number(res.arena.host_id));
        if (res.arena.match_format) setMatchFormat(res.arena.match_format);
        if (res.arena.max_players) setMaxPlayers(Number(res.arena.max_players));
      })
      .catch(() => {
        // Fallback smoothly to Socket.IO payload
      });
  }, [roomCode]);

  useEffect(() => {
    const socket = createNamespaceSocket('/quiz-arena');
    socketRef.current = socket;

    socket.on('connect', () => {
      setErrorMsg(null);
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
      (payload: {
        hostId?: number;
        matchFormat?: ArenaMatchFormat;
        maxPlayers?: number;
        status?: 'WAITING' | 'LIVE' | 'INTERMISSION' | 'FINISHED';
        teams?: TeamsBundle;
        leaderboard: LeaderboardRow[];
      }) => {
        if (payload.hostId) setHostId(payload.hostId);
        if (payload.matchFormat) setMatchFormat(payload.matchFormat);
        if (payload.maxPlayers) setMaxPlayers(payload.maxPlayers);
        if (payload.status) setStatus(payload.status);
        if (payload.teams) setTeams(payload.teams);
        if (Array.isArray(payload.leaderboard)) setLeaderboard(payload.leaderboard);
      }
    );

    socket.on('arena:balanced', (payload: { message?: string }) => {
      setNoticeMsg(payload.message || 'Đã cân bằng đội hình 2 phe!');
      setTimeout(() => setNoticeMsg(null), 4000);
    });

    socket.on('arena:question', (payload: ActiveQuestionPayload) => {
      setErrorMsg(null);
      setStatus('LIVE');
      setSummary(null);
      setActiveQ(payload);
      if (payload.matchFormat) setMatchFormat(payload.matchFormat);
      if (payload.teams) setTeams(payload.teams);
      setTimeLeft(payload.durationSec || 20);
      setEndsAt(payload.endsAt || Date.now() + (payload.durationSec || 20) * 1000);
      if (payload.serverTimestamp) {
        setClockOffsetMs(payload.serverTimestamp - Date.now());
      }
      setAnswered(false);
      setShortInput('');
      setLastFeedback(null);
      setEliminatedOptions([]);
      setSkillBanner(null);
    });

    socket.on(
      'arena:skill_applied',
      (payload: {
        skill: ArenaTeamSkillCode;
        teamSide: ArenaTeamSide;
        eliminatedOptions?: string[];
        triggeredBy?: string;
      }) => {
        if (payload.skill === 'FIFTY_FIFTY' && Array.isArray(payload.eliminatedOptions)) {
          setEliminatedOptions(payload.eliminatedOptions);
          setSkillBanner(
            `${payload.triggeredBy || 'Đồng đội'} vừa kích hoạt kỹ năng 50/50 — loại bỏ 2 phương án sai cho cả đội!`
          );
        } else if (payload.skill === 'SHIELD_STREAK') {
          setSkillBanner(
            `${payload.triggeredBy || 'Đồng đội'} vừa bật Khiên giữ chuỗi — cả đội được bảo vệ Streak trong câu này!`
          );
        }
        setTimeout(() => setSkillBanner(null), 5000);
      }
    );

    socket.on(
      'arena:team_combo',
      (payload: { teamSide: ArenaTeamSide; teamName: string; pointsAdded: number }) => {
        setTeamComboBanner(payload);
        setTimeout(() => setTeamComboBanner(null), 3800);
      }
    );

    socket.on('arena:team_ping_received', (ping: TeamPingMessage) => {
      setTeamPings((prev) => [...prev.slice(-3), ping]);
      setTimeout(() => {
        setTeamPings((prev) => prev.filter((item) => item.id !== ping.id));
      }, 4500);
    });

    socket.on('arena:question_summary', (payload: QuestionSummaryPayload) => {
      setStatus('INTERMISSION');
      setSummary(payload);
      if (payload.teams) setTeams(payload.teams);
      if (Array.isArray(payload.leaderboard)) setLeaderboard(payload.leaderboard);
    });

    socket.on(
      'arena:answer_result',
      (res: {
        isCorrect: boolean;
        pointsAwarded: number;
        streak: number;
        shieldSavedStreak?: boolean;
      }) => {
        setLastFeedback(res);
        if (res.isCorrect) playCorrectSound(mutedRef.current);
        else playWrongSound(mutedRef.current);
      }
    );

    socket.on(
      'arena:finished',
      (payload: {
        matchFormat?: ArenaMatchFormat;
        winnerTeam?: 'A' | 'B' | 'DRAW' | null;
        teams?: TeamsBundle;
        mvps?: { A: LeaderboardRow | null; B: LeaderboardRow | null } | null;
        rankedPointsCapped?: boolean;
        interSchoolBonusApplied?: boolean;
        leaderboard: LeaderboardRow[];
      }) => {
        setStatus('FINISHED');
        setActiveQ(null);
        setSummary(null);
        if (payload.matchFormat) setMatchFormat(payload.matchFormat);
        if (payload.teams) setTeams(payload.teams);
        if (Array.isArray(payload.leaderboard)) setLeaderboard(payload.leaderboard);
        setFinishedMeta({
          winnerTeam: payload.winnerTeam ?? null,
          mvps: payload.mvps ?? null,
          rankedPointsCapped: Boolean(payload.rankedPointsCapped),
          interSchoolBonusApplied: Boolean(payload.interSchoolBonusApplied),
        });
        playFanfareSound(mutedRef.current);
        void refreshUser();
      }
    );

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

  // Cooldown ticker for team pings
  useEffect(() => {
    if (pingCooldownUntil <= Date.now()) return;
    const t = setInterval(() => setNowTick(Date.now()), 250);
    return () => clearInterval(t);
  }, [pingCooldownUntil]);

  const isTeamMode = matchFormat !== 'FFA';
  const myRow = user ? leaderboard.find((p) => p.userId === user.id) || null : null;
  const myTeamSide: ArenaTeamSide | null = myRow?.teamSide ?? null;
  const myTeam = myTeamSide && teams ? teams[myTeamSide] : null;
  const isHost = Boolean(user && (user.id === hostId || user.role === 'SUPER_ADMIN'));

  const teamAPlayers = leaderboard.filter((p) => p.teamSide === 'A');
  const teamBPlayers = leaderboard.filter((p) => p.teamSide === 'B');
  const capPerTeam = Math.max(1, Math.ceil(maxPlayers / 2));

  const teamReadyToStart =
    !isTeamMode ||
    (matchFormat === 'TEAM_1V1' && teamAPlayers.length >= 1 && teamBPlayers.length >= 1) ||
    (matchFormat === 'TEAM_3V3' && teamAPlayers.length >= 2 && teamBPlayers.length >= 2) ||
    (matchFormat === 'TEAM_5V5' && teamAPlayers.length >= 3 && teamBPlayers.length >= 3);

  function handleSwitchTeam(side: ArenaTeamSide) {
    setErrorMsg(null);
    socketRef.current?.emit(
      'arena:switch_team',
      { roomCode, teamSide: side },
      (ack?: { ok?: boolean; error?: string }) => {
        if (ack && ack.ok === false && ack.error) {
          setErrorMsg(ack.error);
        }
      }
    );
  }

  function handleAutoBalance() {
    setErrorMsg(null);
    socketRef.current?.emit(
      'arena:auto_balance',
      { roomCode },
      (ack?: { ok?: boolean; error?: string }) => {
        if (ack && ack.ok === false && ack.error) {
          setErrorMsg(ack.error);
        }
      }
    );
  }

  function handleStartMatch() {
    setErrorMsg(null);
    socketRef.current?.emit(
      'arena:start',
      {
        roomCode,
        questionDurationSec: 20,
        userId: user?.id || 0,
        fullName: user?.full_name || 'Thí sinh KIOSTUDY',
      },
      (ack?: { ok?: boolean; error?: string }) => {
        if (ack && ack.ok === false && ack.error) {
          setErrorMsg(ack.error);
        }
      }
    );
  }

  function handleUseTeamSkill(skill: ArenaTeamSkillCode) {
    setErrorMsg(null);
    socketRef.current?.emit(
      'arena:use_team_skill',
      { roomCode, skill },
      (ack?: { ok?: boolean; error?: string }) => {
        if (ack && ack.ok === false && ack.error) {
          setErrorMsg(ack.error);
        }
      }
    );
  }

  function handleSendTeamPing(pingCode: ArenaTeamPingCode) {
    if (Date.now() < pingCooldownUntil) return;
    socketRef.current?.emit(
      'arena:team_ping',
      { roomCode, pingCode },
      (ack?: { ok?: boolean; error?: string }) => {
        if (ack && ack.ok) {
          setPingCooldownUntil(Date.now() + 4000);
          setNowTick(Date.now());
        } else if (ack?.error) {
          setErrorMsg(ack.error);
        }
      }
    );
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

  const canUseFiftyFifty =
    Boolean(myTeam && !myTeam.usedSkills.FIFTY_FIFTY) &&
    Boolean(activeQ && activeQ.question.question_type === 'MCQ' && (activeQ.question.options_json?.length || 0) >= 3) &&
    !answered;

  const canUseShield = Boolean(myTeam && !myTeam.usedSkills.SHIELD_STREAK) && !answered;
  const pingCooldownSec = Math.max(0, Math.ceil((pingCooldownUntil - nowTick) / 1000));

  const teamAName = teams?.A.name || 'Đội Xanh';
  const teamBName = teams?.B.name || 'Đội Đỏ';

  return (
    <main className="mx-auto max-w-6xl space-y-5 px-4 py-8 sm:px-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href="/arena"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-700 hover:text-indigo-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Quay lại danh sách Đấu trường
          </Link>
          {roomTitle && (
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <h1 className="text-base font-extrabold text-slate-900 sm:text-lg">{roomTitle}</h1>
              <span className="rounded-full bg-[#1B3142] px-2.5 py-0.5 text-[10px] font-extrabold text-white">
                {FORMAT_LABELS[matchFormat]}
              </span>
            </div>
          )}
          {examTitle && <p className="text-xs text-slate-500">Bộ đề: {examTitle}</p>}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMuted((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            {muted ? (
              <VolumeX className="h-4 w-4 text-rose-500" />
            ) : (
              <Volume2 className="h-4 w-4 text-indigo-600" />
            )}
            <span>{muted ? 'Tắt tiếng' : 'Âm thanh'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopyCode()}
            className="inline-flex items-center gap-2 rounded-2xl bg-amber-100 px-4 py-2 font-mono text-sm font-extrabold text-amber-900 ring-1 ring-amber-300"
          >
            <span>Mã phòng: {roomCode}</span>
            {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-bold text-rose-800">
          {errorMsg}
        </div>
      )}

      {noticeMsg && (
        <div className="rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm font-bold text-sky-900">
          {noticeMsg}
        </div>
      )}

      {/* ==================== TEAM SCORE BAR (LIVE / INTERMISSION) ==================== */}
      {isTeamMode && teams && (status === 'LIVE' || status === 'INTERMISSION') && (
        <section className="overflow-hidden rounded-3xl border-2 border-slate-200 bg-white shadow-sm">
          <div className="grid grid-cols-11 items-center gap-2 p-4">
            {/* Team A */}
            <div className="col-span-5 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-left">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-sky-900 sm:text-sm">
                  <Shield className="h-4 w-4 text-sky-600" />
                  {teamAName}
                  {myTeamSide === 'A' && (
                    <span className="rounded-full bg-sky-600 px-2 py-0.5 text-[10px] text-white">
                      Đội bạn
                    </span>
                  )}
                </span>
                <span className="text-[11px] font-bold text-sky-700">
                  {teams.A.connectedCount}/{teams.A.memberCount} online
                </span>
              </div>
              <div className="kio-num mt-1 flex items-baseline justify-between">
                <span className="text-2xl font-extrabold text-sky-900 sm:text-3xl">
                  {teams.A.score.toLocaleString('vi-VN')}đ
                </span>
                {teams.A.comboCount > 0 && (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-900">
                    Combo x1.5 ×{teams.A.comboCount}
                  </span>
                )}
              </div>
            </div>

            {/* VS divider */}
            <div className="col-span-1 flex flex-col items-center justify-center">
              <span className="rounded-full bg-[#1B3142] px-2.5 py-1 text-xs font-extrabold text-amber-300">
                VS
              </span>
            </div>

            {/* Team B */}
            <div className="col-span-5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-right">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-rose-700">
                  {teams.B.connectedCount}/{teams.B.memberCount} online
                </span>
                <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-rose-900 sm:text-sm">
                  {myTeamSide === 'B' && (
                    <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[10px] text-white">
                      Đội bạn
                    </span>
                  )}
                  {teamBName}
                  <Shield className="h-4 w-4 text-rose-600" />
                </span>
              </div>
              <div className="kio-num mt-1 flex items-baseline justify-between">
                {teams.B.comboCount > 0 ? (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-900">
                    Combo x1.5 ×{teams.B.comboCount}
                  </span>
                ) : (
                  <span />
                )}
                <span className="text-2xl font-extrabold text-rose-900 sm:text-3xl">
                  {teams.B.score.toLocaleString('vi-VN')}đ
                </span>
              </div>
            </div>
          </div>

          {/* Live visual tug-of-war progress bar */}
          <div className="flex h-2 w-full bg-slate-100">
            {(() => {
              const total = teams.A.score + teams.B.score;
              const pctA = total > 0 ? Math.round((teams.A.score / total) * 100) : 50;
              return (
                <>
                  <div
                    className="h-full bg-sky-600 transition-all duration-500"
                    style={{ width: `${pctA}%` }}
                  />
                  <div
                    className="h-full bg-rose-600 transition-all duration-500"
                    style={{ width: `${100 - pctA}%` }}
                  />
                </>
              );
            })()}
          </div>
        </section>
      )}

      {/* Celebratory Team Combo x1.5 Banner */}
      {teamComboBanner && (
        <div
          className={`flex items-center justify-center gap-2.5 rounded-2xl border-2 px-5 py-3 text-center text-sm font-extrabold shadow-md ${
            teamComboBanner.teamSide === 'A'
              ? 'border-sky-400 bg-sky-600 text-white'
              : 'border-rose-400 bg-rose-600 text-white'
          }`}
        >
          <Flame className="h-5 w-5 text-amber-300" />
          <span>
            ĐỒNG LÒNG x1.5! {teamComboBanner.teamName} có 100% thành viên trả lời đúng (+
            {teamComboBanner.pointsAdded}đ)!
          </span>
        </div>
      )}

      {/* Incoming Team Pings Strip */}
      {isTeamMode && teamPings.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-2.5">
          <MessageCircleHeart className="h-4 w-4 text-amber-700" />
          {teamPings.map((ping) => (
            <span
              key={ping.id}
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-extrabold text-slate-900 shadow-sm ring-1 ring-amber-300"
            >
              <span className="text-indigo-700">{ping.fromName}:</span>
              <span>{ping.label}</span>
            </span>
          ))}
        </div>
      )}

      {/* ==================== LOBBY ==================== */}
      {status === 'WAITING' && !isTeamMode && (
        <section className="rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-100 px-3.5 py-1 text-xs font-extrabold text-indigo-700">
            <Users className="h-4 w-4" /> SẢNH CHỜ ĐẤU TRƯỜNG ({leaderboard.length}/{maxPlayers}{' '}
            người)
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
                <AvatarSvg avatarJson={p.avatar_json} items={avatarItems} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-extrabold text-slate-900">{p.fullName}</div>
                  <div className="mt-0.5 flex items-center gap-2">
                    <span className="text-xs font-semibold text-emerald-600">Đã sẵn sàng</span>
                    {p.tier && <RankBadge tierCode={p.tier.code} size="sm" />}
                  </div>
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
            <span>
              {leaderboard.length <= 1 ? 'Bắt đầu tự luyện tốc độ' : 'Bắt đầu trận đấu ngay!'}
            </span>
          </button>
        </section>
      )}

      {/* ==================== TEAM LOBBY (1v1 / 3v3 / 5v5) ==================== */}
      {status === 'WAITING' && isTeamMode && (
        <section className="space-y-6 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-5">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-100 px-3.5 py-1 text-xs font-extrabold text-indigo-800">
                <Swords className="h-4 w-4" /> SẢNH CHIA ĐỘI · {FORMAT_LABELS[matchFormat]} (
                {leaderboard.length}/{maxPlayers} người)
              </span>
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <span className="font-mono text-3xl font-extrabold tracking-widest text-[#1B3142]">
                  {roomCode}
                </span>
                <span className="text-xs font-medium text-slate-600">
                  Chia sẻ mã phòng để bạn bè vào sảnh và chọn phe!
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {myTeamSide && (
                <button
                  type="button"
                  onClick={() => handleSwitchTeam(myTeamSide === 'A' ? 'B' : 'A')}
                  className="inline-flex items-center gap-1.5 rounded-xl border-2 border-slate-300 bg-white px-4 py-2 text-xs font-extrabold text-slate-800 transition hover:bg-slate-50"
                >
                  <ArrowLeftRight className="h-4 w-4 text-indigo-600" />
                  <span>Đổi sang {myTeamSide === 'A' ? teamBName : teamAName}</span>
                </button>
              )}

              {isHost && (
                <button
                  type="button"
                  onClick={handleAutoBalance}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B3142] px-4 py-2 text-xs font-extrabold text-white shadow-sm transition hover:bg-slate-800"
                >
                  <Scale className="h-4 w-4 text-amber-300" />
                  <span>Cân bằng 2 đội theo Rank</span>
                </button>
              )}
            </div>
          </div>

          {/* 2 Team Columns */}
          <div className="grid gap-5 md:grid-cols-2">
            {/* Team A Column */}
            <div className="rounded-3xl border-2 border-sky-200 bg-sky-50/60 p-5">
              <div className="mb-4 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-600 text-white">
                    <Shield className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-extrabold text-sky-950">{teamAName}</h2>
                    <div className="text-xs font-bold text-sky-700">
                      {teamAPlayers.length} / {capPerTeam} thành viên
                    </div>
                  </div>
                </div>
                {myTeamSide !== 'A' && teamAPlayers.length < capPerTeam && (
                  <button
                    type="button"
                    onClick={() => handleSwitchTeam('A')}
                    className="rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-sky-700"
                  >
                    Vào phe này
                  </button>
                )}
              </div>

              <div className="space-y-2.5">
                {teamAPlayers.map((p) => (
                  <div
                    key={`${p.userId}-${p.fullName}`}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-sky-200 bg-white p-3 shadow-sm"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <AvatarSvg avatarJson={p.avatar_json} items={avatarItems} size="sm" />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-extrabold text-slate-900">
                          {p.fullName}
                          {user?.id === p.userId ? ' (Bạn)' : ''}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2">
                          {p.tier && <RankBadge tierCode={p.tier.code} size="sm" />}
                          <span className="text-[11px] font-bold text-slate-500">
                            {(p.arenaPoints ?? 0).toLocaleString('vi-VN')} điểm hạng
                          </span>
                        </div>
                      </div>
                    </div>
                    {p.userId === hostId && (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-900">
                        Chủ phòng
                      </span>
                    )}
                  </div>
                ))}

                {Array.from({ length: Math.max(0, capPerTeam - teamAPlayers.length) }).map(
                  (_, idx) => (
                    <div
                      key={`empty-a-${idx}`}
                      className="flex items-center justify-center rounded-2xl border-2 border-dashed border-sky-200 bg-white/50 py-4 text-xs font-semibold text-sky-700/70"
                    >
                      Chờ đồng đội tham gia...
                    </div>
                  )
                )}
              </div>
            </div>

            {/* Team B Column */}
            <div className="rounded-3xl border-2 border-rose-200 bg-rose-50/60 p-5">
              <div className="mb-4 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-600 text-white">
                    <Shield className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-extrabold text-rose-950">{teamBName}</h2>
                    <div className="text-xs font-bold text-rose-700">
                      {teamBPlayers.length} / {capPerTeam} thành viên
                    </div>
                  </div>
                </div>
                {myTeamSide !== 'B' && teamBPlayers.length < capPerTeam && (
                  <button
                    type="button"
                    onClick={() => handleSwitchTeam('B')}
                    className="rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-rose-700"
                  >
                    Vào phe này
                  </button>
                )}
              </div>

              <div className="space-y-2.5">
                {teamBPlayers.map((p) => (
                  <div
                    key={`${p.userId}-${p.fullName}`}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-white p-3 shadow-sm"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <AvatarSvg avatarJson={p.avatar_json} items={avatarItems} size="sm" />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-extrabold text-slate-900">
                          {p.fullName}
                          {user?.id === p.userId ? ' (Bạn)' : ''}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2">
                          {p.tier && <RankBadge tierCode={p.tier.code} size="sm" />}
                          <span className="text-[11px] font-bold text-slate-500">
                            {(p.arenaPoints ?? 0).toLocaleString('vi-VN')} điểm hạng
                          </span>
                        </div>
                      </div>
                    </div>
                    {p.userId === hostId && (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-900">
                        Chủ phòng
                      </span>
                    )}
                  </div>
                ))}

                {Array.from({ length: Math.max(0, capPerTeam - teamBPlayers.length) }).map(
                  (_, idx) => (
                    <div
                      key={`empty-b-${idx}`}
                      className="flex items-center justify-center rounded-2xl border-2 border-dashed border-rose-200 bg-white/50 py-4 text-xs font-semibold text-rose-700/70"
                    >
                      Chờ đối thủ tham gia...
                    </div>
                  )
                )}
              </div>
            </div>
          </div>

          {/* Tactical Rules & Start Button */}
          <div className="flex flex-col items-center gap-3 rounded-2xl bg-slate-50 p-5 text-center">
            <p className="text-xs font-semibold text-slate-600">
              {matchFormat === 'TEAM_1V1'
                ? 'Điều kiện bắt đầu 1v1: Mỗi phe có 1 thí sinh (1 vs 1). Điểm tính trực tiếp và vinh danh người chiến thắng.'
                : matchFormat === 'TEAM_3V3'
                  ? 'Điều kiện bắt đầu 3v3: Tối thiểu 2 thí sinh mỗi phe (2v2 hoặc 3v3). Có Team Combo x1.5, kỹ năng 50/50 & Khiên giữ chuỗi.'
                  : 'Điều kiện bắt đầu 5v5: Tối thiểu 3 thí sinh mỗi phe (3v3 đến 5v5). Đội thắng có ≥ 3 bạn cùng trường xác thực nhận +25 điểm Liên trường!'}
            </p>
            <button
              type="button"
              disabled={!teamReadyToStart}
              onClick={handleStartMatch}
              className="inline-flex items-center gap-2 rounded-2xl bg-indigo-600 px-8 py-3.5 text-sm font-extrabold text-white shadow-lg transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
            >
              <Play className="h-5 w-5" />
              <span>
                {teamReadyToStart
                  ? `Bắt đầu trận ${FORMAT_LABELS[matchFormat]} ngay!`
                  : 'Đang chờ đủ thành viên hai phe...'}
              </span>
            </button>
          </div>
        </section>
      )}

      {/* ==================== LIVE ==================== */}
      {status === 'LIVE' && activeQ && (
        <section className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-5 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-8">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-extrabold">
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-indigo-100 px-3 py-1 text-indigo-800">
                  Câu {activeQ.questionIndex + 1} / {activeQ.totalQuestions}
                </span>
                {myTeam?.shieldActiveOnCurrentQ && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-emerald-800 ring-1 ring-emerald-300">
                    <Shield className="h-3.5 w-3.5" /> Khiên giữ chuỗi đang bật!
                  </span>
                )}
              </div>
              <span className="font-mono text-base text-rose-600">{timeLeft}s</span>
            </div>

            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 via-amber-400 to-rose-500 transition-all duration-300"
                style={{ width: `${pctLeft}%` }}
              />
            </div>

            {skillBanner && (
              <div className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-extrabold text-amber-950">
                <Sparkles className="mr-1.5 inline h-4 w-4 text-amber-600" />
                {skillBanner}
              </div>
            )}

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
                {(activeQ.question.options_json || ['ĐÚNG', 'SAI']).map((opt, idx) => {
                  const isEliminated = eliminatedOptions.includes(opt);
                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={answered || isEliminated}
                      onClick={() => handleSubmitAnswer(opt)}
                      className={`rounded-2xl p-4 text-left text-sm font-extrabold shadow-sm transition ${
                        isEliminated
                          ? 'cursor-not-allowed border-2 border-dashed border-slate-300 bg-slate-100 text-slate-400 line-through opacity-55'
                          : `${OPTION_STYLES[idx % OPTION_STYLES.length]} disabled:opacity-65`
                      }`}
                    >
                      <RichContent inline content={opt} className="text-inherit" />
                      {idx < ARENA_OPTION_SLOTS.length && !isEliminated && (
                        <QuestionMediaGallery
                          media={activeQ.question.media}
                          slot={ARENA_OPTION_SLOTS[idx]}
                          compact
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Team Skills + Safe Team Pings Bar */}
            {isTeamMode && myTeam && (
              <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                    Kỹ năng Đội (1 lần / trận)
                  </span>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={!canUseFiftyFifty}
                      onClick={() => handleUseTeamSkill('FIFTY_FIFTY')}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
                        myTeam.usedSkills.FIFTY_FIFTY
                          ? 'cursor-not-allowed bg-slate-200 text-slate-500'
                          : 'bg-indigo-600 text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50'
                      }`}
                    >
                      <Zap className="h-3.5 w-3.5" />
                      <span>
                        50/50 {myTeam.usedSkills.FIFTY_FIFTY ? '(Đã dùng)' : '(1/1)'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={!canUseShield}
                      onClick={() => handleUseTeamSkill('SHIELD_STREAK')}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
                        myTeam.usedSkills.SHIELD_STREAK
                          ? 'cursor-not-allowed bg-slate-200 text-slate-500'
                          : 'bg-emerald-600 text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50'
                      }`}
                    >
                      <Shield className="h-3.5 w-3.5" />
                      <span>
                        Khiên giữ chuỗi{' '}
                        {myTeam.usedSkills.SHIELD_STREAK ? '(Đã dùng)' : '(1/1)'}
                      </span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3">
                  <span className="text-[11px] font-bold text-slate-600">
                    Ping đồng đội{pingCooldownSec > 0 ? ` (${pingCooldownSec}s)` : ''}:
                  </span>
                  {TEAM_PING_BUTTONS.map((btn) => (
                    <button
                      key={btn.code}
                      type="button"
                      disabled={pingCooldownSec > 0}
                      onClick={() => handleSendTeamPing(btn.code)}
                      className="rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-extrabold text-slate-800 transition hover:border-indigo-400 hover:bg-indigo-50 disabled:opacity-50"
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {lastFeedback && (
              <div
                className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-3 text-sm font-extrabold ${
                  lastFeedback.isCorrect
                    ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200'
                    : 'bg-rose-50 text-rose-700 ring-1 ring-rose-200'
                }`}
              >
                <span>
                  {lastFeedback.isCorrect
                    ? `Chính xác! +${lastFeedback.pointsAwarded} điểm tốc độ`
                    : lastFeedback.shieldSavedStreak
                      ? 'Chưa đúng câu này — nhưng Khiên giữ chuỗi đã bảo vệ Streak của bạn!'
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

          {/* Live Leaderboard / Team Roster */}
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-4">
            <h3 className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
              <Trophy className="h-4 w-4 text-amber-500" />
              {isTeamMode ? 'Đội hình thi đấu trực tiếp' : 'BXH Trực tiếp'}
            </h3>

            {isTeamMode ? (
              <div className="mt-4 space-y-4">
                {[
                  { side: 'A' as const, name: teamAName, players: teamAPlayers, headCls: 'bg-sky-100 text-sky-900' },
                  { side: 'B' as const, name: teamBName, players: teamBPlayers, headCls: 'bg-rose-100 text-rose-900' },
                ].map((grp) => (
                  <div key={grp.side} className="space-y-1.5">
                    <div
                      className={`flex items-center justify-between rounded-xl px-3 py-1.5 text-xs font-extrabold ${grp.headCls}`}
                    >
                      <span>{grp.name}</span>
                      <span>{(teams?.[grp.side].score ?? 0).toLocaleString('vi-VN')}đ</span>
                    </div>
                    {grp.players.map((row) => (
                      <div
                        key={`${row.userId}-${row.fullName}`}
                        className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              row.connected === false ? 'bg-slate-300' : 'bg-emerald-500'
                            }`}
                            title={row.connected === false ? 'Mất kết nối' : 'Đang trực tuyến'}
                          />
                          <span className="truncate font-bold text-slate-900">{row.fullName}</span>
                        </div>
                        <span className="kio-num font-extrabold text-indigo-700">{row.score}đ</span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            ) : (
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
            )}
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

          {isTeamMode && summary.questionTeamDeltas && (
            <div className="grid grid-cols-2 gap-3 text-left">
              <div className="rounded-2xl border border-sky-200 bg-sky-50 p-3.5">
                <div className="text-xs font-extrabold text-sky-900">{teamAName}</div>
                <div className="kio-num mt-1 text-lg font-extrabold text-sky-700">
                  +{summary.questionTeamDeltas.A.delta}đ bình quân
                </div>
                {summary.questionTeamDeltas.A.combo && (
                  <span className="mt-1 inline-block rounded-full bg-amber-300 px-2 py-0.5 text-[10px] font-extrabold text-slate-950">
                    ĐỒNG LÒNG x1.5!
                  </span>
                )}
              </div>
              <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3.5">
                <div className="text-xs font-extrabold text-rose-900">{teamBName}</div>
                <div className="kio-num mt-1 text-lg font-extrabold text-rose-700">
                  +{summary.questionTeamDeltas.B.delta}đ bình quân
                </div>
                {summary.questionTeamDeltas.B.combo && (
                  <span className="mt-1 inline-block rounded-full bg-amber-300 px-2 py-0.5 text-[10px] font-extrabold text-slate-950">
                    ĐỒNG LÒNG x1.5!
                  </span>
                )}
              </div>
            </div>
          )}

          <div className="space-y-2 text-left">
            <div className="text-xs font-extrabold uppercase text-slate-500">
              Bảng điểm cá nhân tạm thời
            </div>
            {summary.leaderboard.slice(0, 6).map((row) => (
              <div
                key={`${row.userId}-${row.fullName}`}
                className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-2.5 text-xs font-bold"
              >
                <span className="flex items-center gap-2">
                  <span>#{row.rank} · {row.fullName}</span>
                  {isTeamMode && row.teamSide && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                        row.teamSide === 'A'
                          ? 'bg-sky-100 text-sky-900'
                          : 'bg-rose-100 text-rose-900'
                      }`}
                    >
                      {row.teamSide === 'A' ? teamAName : teamBName}
                    </span>
                  )}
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
            <span>{summary.isLast ? 'Xem kết quả chung cuộc' : 'Câu tiếp theo ngay'}</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </section>
      )}

      {/* ==================== FINISHED — TEAM ARENA ==================== */}
      {status === 'FINISHED' && isTeamMode && (() => {
        const myEntry = user ? leaderboard.find((p) => p.userId === user.id) || null : null;
        const winner = finishedMeta?.winnerTeam ?? null;
        const mvpA = finishedMeta?.mvps?.A || null;
        const mvpB = finishedMeta?.mvps?.B || null;
        const winnerHeading =
          winner === 'A'
            ? `${teamAName} GIÀNH CHIẾN THẮNG!`
            : winner === 'B'
              ? `${teamBName} GIÀNH CHIẾN THẮNG!`
              : 'TRẬN ĐẤU HÒA KỊCH TÍNH!';

        return (
          <section className="space-y-6 rounded-3xl border-2 border-amber-300 bg-white p-6 text-center shadow-md sm:p-8">
            <div className="flex flex-col items-center">
              <WildlifeMascot animal="tiger" size={84} />
              <span className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-4 py-1 text-xs font-extrabold text-amber-950 ring-1 ring-amber-300">
                <Trophy className="h-4 w-4 text-amber-600" /> KẾT QUẢ {FORMAT_LABELS[matchFormat].toUpperCase()}
              </span>
              <h2 className="font-display mt-2 text-2xl font-extrabold text-slate-900 sm:text-3xl">
                {winnerHeading}
              </h2>
              {finishedMeta?.interSchoolBonusApplied && (
                <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-4 py-1 text-xs font-extrabold text-emerald-900 ring-1 ring-emerald-300">
                  <Award className="h-4 w-4 text-emerald-700" />
                  Thưởng Liên trường 5v5: +25 điểm hạng cho thành viên cùng trường chiến thắng!
                </div>
              )}
            </div>

            {/* Final Team Score Comparison */}
            {teams && (
              <div className="mx-auto grid max-w-2xl grid-cols-2 gap-4">
                <div
                  className={`rounded-3xl border-2 p-5 ${
                    winner === 'A'
                      ? 'border-sky-500 bg-sky-50 shadow-md'
                      : 'border-slate-200 bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-center gap-1.5 text-sm font-extrabold text-sky-900">
                    {winner === 'A' && <Crown className="h-4 w-4 text-amber-500" />}
                    <span>{teamAName}</span>
                  </div>
                  <div className="kio-num mt-2 text-3xl font-extrabold text-sky-700">
                    {teams.A.score.toLocaleString('vi-VN')}đ
                  </div>
                  <div className="mt-1 text-xs font-semibold text-slate-600">
                    {teams.A.comboCount} lần Đồng lòng x1.5
                  </div>
                </div>

                <div
                  className={`rounded-3xl border-2 p-5 ${
                    winner === 'B'
                      ? 'border-rose-500 bg-rose-50 shadow-md'
                      : 'border-slate-200 bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-center gap-1.5 text-sm font-extrabold text-rose-900">
                    {winner === 'B' && <Crown className="h-4 w-4 text-amber-500" />}
                    <span>{teamBName}</span>
                  </div>
                  <div className="kio-num mt-2 text-3xl font-extrabold text-rose-700">
                    {teams.B.score.toLocaleString('vi-VN')}đ
                  </div>
                  <div className="mt-1 text-xs font-semibold text-slate-600">
                    {teams.B.comboCount} lần Đồng lòng x1.5
                  </div>
                </div>
              </div>
            )}

            {/* 2 Spotlight MVP Cards (Team A & Team B) */}
            <div className="mx-auto grid max-w-3xl gap-4 sm:grid-cols-2">
              {[
                { label: `MVP ${teamAName}`, mvp: mvpA, cardCls: 'border-sky-300 bg-sky-50/70' },
                { label: `MVP ${teamBName}`, mvp: mvpB, cardCls: 'border-rose-300 bg-rose-50/70' },
              ].map((item) => (
                <div
                  key={item.label}
                  className={`flex flex-col items-center rounded-3xl border-2 p-5 ${item.cardCls}`}
                >
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-400 px-3 py-0.5 text-xs font-extrabold text-slate-950">
                    <Crown className="h-3.5 w-3.5" /> {item.label}
                  </span>
                  {item.mvp ? (
                    <>
                      <div className="mt-3">
                        <AvatarSvg
                          avatarJson={item.mvp.avatar_json}
                          items={avatarItems}
                          size="md"
                          className="ring-4 ring-amber-300"
                        />
                      </div>
                      <div className="mt-2.5 text-base font-extrabold text-slate-900">
                        {item.mvp.fullName}
                      </div>
                      {item.mvp.new_tier && (
                        <div className="mt-1">
                          <RankBadge tierCode={item.mvp.new_tier.code} size="sm" />
                        </div>
                      )}
                      <div className="kio-num mt-2 text-lg font-extrabold text-indigo-700">
                        {item.mvp.score.toLocaleString('vi-VN')}đ · {item.mvp.accuracyPct ?? 0}% chuẩn
                      </div>
                      <div className="mt-1 rounded-full bg-white px-3 py-0.5 text-[11px] font-extrabold text-emerald-700 ring-1 ring-emerald-200">
                        Thưởng MVP: +20 điểm hạng · +30 XP
                      </div>
                    </>
                  ) : (
                    <div className="py-6 text-xs text-slate-500">Không có thí sinh</div>
                  )}
                </div>
              ))}
            </div>

            {finishedMeta?.rankedPointsCapped && (
              <div className="mx-auto max-w-2xl rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs font-bold text-amber-950">
                Bạn và đối thủ này đã hoàn thành đủ 2 trận 1v1 tính điểm hạng hôm nay — trận này vẫn
                cộng đầy đủ XP luyện tập, nhưng không cộng thêm điểm hạng để bảo đảm công bằng Bảng
                xếp hạng.
              </div>
            )}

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
              </div>
            )}

            {myEntry && myEntry.new_tier && (
              <div className="mx-auto max-w-xl rounded-2xl border border-indigo-100 bg-indigo-50/70 p-4 text-left">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <RankBadge tierCode={myEntry.new_tier.code} size="sm" />
                    <span className="text-xs font-extrabold text-slate-900">
                      Tổng {(myEntry.total_arena_points ?? 0).toLocaleString('vi-VN')} điểm hạng
                    </span>
                  </div>
                  <span className="text-xs font-bold text-indigo-700">
                    +{myEntry.arenaPointsAdded ?? 0} điểm hạng · +{myEntry.xpEarned ?? 30} XP
                    {(myEntry.coop_bonus_xp ?? 0) > 0
                      ? ` (gồm +${myEntry.coop_bonus_xp} XP Bạn học thân)`
                      : ''}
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

            <div className="flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/arena?tab=leaderboard"
                className="inline-flex items-center gap-2 rounded-2xl bg-amber-500 px-6 py-3 text-sm font-extrabold text-slate-950 shadow-sm hover:bg-amber-400"
              >
                <Trophy className="h-4 w-4" /> Xem Bảng xếp hạng 5 cấp bậc
              </Link>
              <Link
                href="/arena"
                className="inline-flex items-center gap-2 rounded-2xl bg-indigo-600 px-6 py-3 text-sm font-extrabold text-white shadow-sm hover:bg-indigo-700"
              >
                <Swords className="h-4 w-4" /> Trở về Đấu trường
              </Link>
            </div>
          </section>
        );
      })()}

      {/* ==================== FINISHED PODIUM (FFA) ==================== */}
      {status === 'FINISHED' && !isTeamMode && (() => {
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
                className="inline-flex items-center gap-2 rounded-2xl bg-amber-500 px-6 py-3 text-sm font-extrabold text-slate-950 shadow-sm hover:bg-amber-400"
              >
                <Trophy className="h-4 w-4" /> Xem Bảng xếp hạng 5 cấp bậc
              </Link>
              <Link
                href="/arena"
                className="inline-flex items-center gap-2 rounded-2xl bg-indigo-600 px-6 py-3 text-sm font-extrabold text-white shadow-sm hover:bg-indigo-700"
              >
                Chơi trận mới
              </Link>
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
