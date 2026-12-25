import { Server as HttpServer } from 'http';
import { Server as SocketIOServer, Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import Redis from 'ioredis';
import { RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import { isAllowedOrigin } from '../../config/cors';
import { getJwtSecret } from '../../middleware/auth';
import { awardStudentXpAndStreak } from '../../utils/studentStats';
import { getArenaRankInfo } from '../../utils/arenaRank';
import { sendNotification } from '../../utils/notify';
import { applyCoopBonusXp, getAcceptedFriendIds } from '../../utils/coopRewards';
import { sanitizeMaskedMessage } from '../contracts/piiFilter';

class HybridStateStore {
  private redis: Redis | null = null;
  private useRedis = false;
  private memory = new Map<string, string>();

  constructor() {
    const redisUrl = process.env.REDIS_URL?.trim();
    if (!redisUrl) return;

    try {
      this.redis = new Redis(redisUrl, {
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        retryStrategy: (times) => (times > 2 ? null : Math.min(times * 300, 1000)),
      });

      this.redis.on('ready', () => {
        this.useRedis = true;
        console.log('[realtime] Kết nối Redis thành công cho Socket.IO state.');
      });

      this.redis.on('error', () => {
        this.useRedis = false;
      });
    } catch {
      this.useRedis = false;
      this.redis = null;
    }
  }

  async getJson<T>(key: string): Promise<T | null> {
    if (this.useRedis && this.redis) {
      try {
        const raw = await this.redis.get(key);
        return raw ? (JSON.parse(raw) as T) : null;
      } catch {
        this.useRedis = false;
      }
    }
    const mem = this.memory.get(key);
    return mem ? (JSON.parse(mem) as T) : null;
  }

  async setJson(key: string, value: unknown, ttlSec = 7200): Promise<void> {
    const serialized = JSON.stringify(value);
    this.memory.set(key, serialized);
    if (this.useRedis && this.redis) {
      try {
        await this.redis.set(key, serialized, 'EX', ttlSec);
      } catch {
        this.useRedis = false;
      }
    }
  }

  async close(): Promise<void> {
    if (this.redis) {
      try {
        await this.redis.quit();
      } catch {
        this.redis.disconnect();
      }
    }
  }
}

interface StudyRoomMemberState {
  socketId: string;
  userId: number;
  fullName: string;
  avatarJson: Record<string, number> | null;
  checklist: Array<{ task: string; done: boolean }>;
  peerVerifiedCount: number;
}

interface StudyRoomState {
  roomCode: string;
  phase: 'WORK' | 'BREAK';
  workMinutes: number;
  breakMinutes: number;
  secondsLeft: number;
  isRunning: boolean;
  serverTimestamp: number;
  endsAt: number | null;
  members: Record<string, StudyRoomMemberState>;
}

interface ArenaQuestion {
  id: number;
  question_type: string;
  content: string;
  options_json: string[] | null;
  correct_answer: string;
  explanation: string | null;
  skill_tag: string | null;
}

interface ArenaPlayerState {
  userId: number;
  fullName: string;
  score: number;
  correctCount: number;
  streak: number;
  maxStreak: number;
  answeredQuestions: Record<number, boolean>;
}

interface ArenaRuntimeState {
  arenaId: number;
  roomCode: string;
  status: 'WAITING' | 'LIVE' | 'INTERMISSION' | 'FINISHED';
  currentQuestionIndex: number;
  questionStartedAt: number;
  questionEndsAt: number;
  questionDurationSec: number;
  questions: ArenaQuestion[];
  players: Record<string, ArenaPlayerState>;
}

function normalizeAnswer(val: string | undefined | null): string {
  return String(val ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

let activeContractChatNs: ReturnType<SocketIOServer['of']> | null = null;
let activeNotificationsNs: ReturnType<SocketIOServer['of']> | null = null;

export function emitContractChatMessage(channelKey: string, payload: unknown): void {
  if (!activeContractChatNs) return;
  activeContractChatNs.to(`contract:${channelKey}`).emit('contract:new_message', payload);
}

export function emitUserNotification(userId: number, payload: unknown): void {
  if (!activeNotificationsNs) return;
  activeNotificationsNs.to(`user:${userId}`).emit('notification:new', payload);
}

export function initRealtimeServer(server: HttpServer): {
  io: SocketIOServer;
  closeRealtime: () => Promise<void>;
} {
  const store = new HybridStateStore();
  const arenaTimers = new Map<string, NodeJS.Timeout>();
  const arenaRuntimeCache = new Map<string, ArenaRuntimeState>();

  const io = new SocketIOServer(server, {
    cors: {
      origin: (origin, callback) => {
        if (isAllowedOrigin(origin)) {
          callback(null, true);
        } else {
          callback(new Error(`Socket.IO CORS blocked: ${origin}`));
        }
      },
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  // Middleware bắt buộc xác thực JWT cho tất cả Socket.IO namespace
  const requireSocketJwt = (socket: Socket, next: (err?: Error) => void) => {
    const rawToken =
      (socket.handshake.auth?.token as string | undefined) ||
      (socket.handshake.headers.authorization?.replace(/^Bearer\s+/i, '') as string | undefined);
    if (!rawToken) {
      next(new Error('Vui lòng đăng nhập để kết nối thời gian thực.'));
      return;
    }
    try {
      const decoded = jwt.verify(rawToken, getJwtSecret()) as { sub?: number | string };
      const uid = Number(decoded.sub);
      if (!Number.isInteger(uid) || uid <= 0) {
        next(new Error('Phiên đăng nhập không hợp lệ.'));
        return;
      }
      (socket.data as { userId?: number }).userId = uid;
      next();
    } catch {
      next(new Error('Phiên đăng nhập đã hết hạn.'));
    }
  };

  // ==========================================================================
  // NAMESPACE 1: /study-room (Pomodoro serverTimestamp Sync, Peer Checklist, Safe Quick Chat)
  // ==========================================================================
  const studyRoomNs = io.of('/study-room');
  studyRoomNs.use(requireSocketJwt);

  function computeLiveSecondsLeft(state: StudyRoomState): number {
    if (!state.isRunning || !state.endsAt) return state.secondsLeft;
    return Math.max(0, Math.ceil((state.endsAt - Date.now()) / 1000));
  }

  studyRoomNs.on('connection', (socket) => {
    let joinedRoomCode: string | null = null;
    let joinedUserKey: string | null = null;

    socket.on(
      'room:join',
      async (payload: {
        roomCode?: string;
        userId?: number;
        fullName?: string;
        avatarJson?: Record<string, number> | null;
        workMinutes?: number;
        breakMinutes?: number;
      }) => {
        if (!payload?.roomCode) return;
        const roomCode = payload.roomCode.trim().toUpperCase();
        const userId = Number(payload.userId || 0);
        const userKey = userId > 0 ? String(userId) : socket.id;

        joinedRoomCode = roomCode;
        joinedUserKey = userKey;
        await socket.join(roomCode);

        const stateKey = `study_room:${roomCode}`;
        const existing = (await store.getJson<StudyRoomState>(stateKey)) || {
          roomCode,
          phase: 'WORK',
          workMinutes: Number(payload.workMinutes || 25),
          breakMinutes: Number(payload.breakMinutes || 5),
          secondsLeft: Number(payload.workMinutes || 25) * 60,
          isRunning: false,
          serverTimestamp: Date.now(),
          endsAt: null,
          members: {},
        };

        existing.members[userKey] = {
          socketId: socket.id,
          userId,
          fullName: payload.fullName || 'Học sinh KIOSTUDY',
          avatarJson: payload.avatarJson ?? null,
          checklist: existing.members[userKey]?.checklist || [],
          peerVerifiedCount: existing.members[userKey]?.peerVerifiedCount || 0,
        };
        existing.secondsLeft = computeLiveSecondsLeft(existing);
        existing.serverTimestamp = Date.now();

        await store.setJson(stateKey, existing);
        studyRoomNs.to(roomCode).emit('room:state', existing);
      }
    );

    socket.on(
      'pomodoro:start',
      async (payload: { roomCode?: string; secondsLeft?: number }) => {
        const roomCode = (payload?.roomCode || joinedRoomCode || '').toUpperCase();
        if (!roomCode) return;
        const stateKey = `study_room:${roomCode}`;
        const state = await store.getJson<StudyRoomState>(stateKey);
        if (!state) return;

        const now = Date.now();
        const remaining =
          typeof payload?.secondsLeft === 'number' && payload.secondsLeft > 0
            ? payload.secondsLeft
            : state.secondsLeft > 0
              ? state.secondsLeft
              : (state.phase === 'WORK' ? state.workMinutes : state.breakMinutes) * 60;

        state.isRunning = true;
        state.secondsLeft = remaining;
        state.serverTimestamp = now;
        state.endsAt = now + remaining * 1000;

        await store.setJson(stateKey, state);
        studyRoomNs.to(roomCode).emit('pomodoro:state', {
          roomCode,
          phase: state.phase,
          workMinutes: state.workMinutes,
          breakMinutes: state.breakMinutes,
          secondsLeft: state.secondsLeft,
          isRunning: true,
          serverTimestamp: now,
          endsAt: state.endsAt,
        });
      }
    );

    socket.on(
      'pomodoro:pause',
      async (payload: { roomCode?: string; secondsLeft?: number }) => {
        const roomCode = (payload?.roomCode || joinedRoomCode || '').toUpperCase();
        if (!roomCode) return;
        const stateKey = `study_room:${roomCode}`;
        const state = await store.getJson<StudyRoomState>(stateKey);
        if (!state) return;

        const now = Date.now();
        const remaining =
          typeof payload?.secondsLeft === 'number' && payload.secondsLeft >= 0
            ? payload.secondsLeft
            : computeLiveSecondsLeft(state);

        state.isRunning = false;
        state.secondsLeft = remaining;
        state.serverTimestamp = now;
        state.endsAt = null;

        await store.setJson(stateKey, state);
        studyRoomNs.to(roomCode).emit('pomodoro:state', {
          roomCode,
          phase: state.phase,
          workMinutes: state.workMinutes,
          breakMinutes: state.breakMinutes,
          secondsLeft: state.secondsLeft,
          isRunning: false,
          serverTimestamp: now,
          endsAt: null,
        });
      }
    );

    socket.on(
      'pomodoro:switch_phase',
      async (payload: { roomCode?: string; phase?: 'WORK' | 'BREAK' }) => {
        const roomCode = (payload?.roomCode || joinedRoomCode || '').toUpperCase();
        if (!roomCode) return;
        const stateKey = `study_room:${roomCode}`;
        const state = await store.getJson<StudyRoomState>(stateKey);
        if (!state) return;

        const now = Date.now();
        const nextPhase: 'WORK' | 'BREAK' =
          payload?.phase || (state.phase === 'WORK' ? 'BREAK' : 'WORK');
        state.phase = nextPhase;
        state.secondsLeft =
          (nextPhase === 'WORK' ? state.workMinutes : state.breakMinutes) * 60;
        state.isRunning = false;
        state.serverTimestamp = now;
        state.endsAt = null;

        await store.setJson(stateKey, state);
        studyRoomNs.to(roomCode).emit('pomodoro:state', {
          roomCode,
          phase: state.phase,
          workMinutes: state.workMinutes,
          breakMinutes: state.breakMinutes,
          secondsLeft: state.secondsLeft,
          isRunning: false,
          serverTimestamp: now,
          endsAt: null,
        });
      }
    );

    socket.on(
      'checklist:update',
      async (payload: {
        roomCode?: string;
        userId?: number;
        checklist?: Array<{ task: string; done: boolean }>;
      }) => {
        const roomCode = (payload?.roomCode || joinedRoomCode || '').toUpperCase();
        if (!roomCode || !Array.isArray(payload?.checklist)) return;
        const stateKey = `study_room:${roomCode}`;
        const state = await store.getJson<StudyRoomState>(stateKey);
        if (!state) return;

        const userKey = payload.userId ? String(payload.userId) : joinedUserKey;
        if (userKey && state.members[userKey]) {
          state.members[userKey].checklist = payload.checklist;
          state.serverTimestamp = Date.now();
          await store.setJson(stateKey, state);
          studyRoomNs.to(roomCode).emit('checklist:updated', {
            roomCode,
            userKey,
            members: state.members,
          });
        }
      }
    );

    socket.on(
      'checklist:peer_verify',
      async (payload: { roomCode?: string; targetUserId?: number }) => {
        const roomCode = (payload?.roomCode || joinedRoomCode || '').toUpperCase();
        if (!roomCode || !payload?.targetUserId) return;
        const stateKey = `study_room:${roomCode}`;
        const state = await store.getJson<StudyRoomState>(stateKey);
        if (!state) return;

        const targetKey = String(payload.targetUserId);
        if (state.members[targetKey]) {
          state.members[targetKey].peerVerifiedCount += 1;
          state.serverTimestamp = Date.now();
          await store.setJson(stateKey, state);
          studyRoomNs.to(roomCode).emit('checklist:updated', {
            roomCode,
            verifiedUserId: payload.targetUserId,
            members: state.members,
          });
        }
      }
    );

    // Quick Safe Chat trong phòng học nhóm (dùng chung bộ lọc chặn SĐT/link ngoài)
    socket.on(
      'room:chat',
      (payload: { roomCode?: string; userId?: number; fullName?: string; content?: string }) => {
        const roomCode = (payload?.roomCode || joinedRoomCode || '').toUpperCase();
        const raw = (payload?.content || '').trim();
        if (!roomCode || !raw) return;

        const { content_sanitized, blocked_pii } = sanitizeMaskedMessage(raw.slice(0, 500));
        studyRoomNs.to(roomCode).emit('room:chat_message', {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          userId: Number(payload.userId || 0),
          fullName: payload.fullName || 'Thành viên',
          content_sanitized,
          blocked_pii,
          createdAt: new Date().toISOString(),
        });
      }
    );

    socket.on('disconnect', async () => {
      if (!joinedRoomCode || !joinedUserKey) return;
      const stateKey = `study_room:${joinedRoomCode}`;
      const state = await store.getJson<StudyRoomState>(stateKey);
      if (!state || !state.members[joinedUserKey]) return;

      delete state.members[joinedUserKey];
      state.serverTimestamp = Date.now();
      await store.setJson(stateKey, state);
      studyRoomNs.to(joinedRoomCode).emit('room:state', state);
    });
  });

  // ==========================================================================
  // NAMESPACE 2: /quiz-arena (Multiplayer + Solo Practice + 3s Intermission Summary)
  // ==========================================================================
  const quizArenaNs = io.of('/quiz-arena');
  quizArenaNs.use(requireSocketJwt);

  function clearArenaTimer(roomCode: string) {
    const t = arenaTimers.get(roomCode);
    if (t) {
      clearTimeout(t);
      arenaTimers.delete(roomCode);
    }
  }

  function buildLeaderboard(state: ArenaRuntimeState) {
    return Object.values(state.players)
      .sort((a, b) => b.score - a.score || b.correctCount - a.correctCount)
      .map((p, idx) => ({
        rank: idx + 1,
        userId: p.userId,
        fullName: p.fullName,
        score: p.score,
        correctCount: p.correctCount,
        streak: p.streak,
        maxStreak: p.maxStreak,
      }));
  }

  async function finalizeArena(roomCode: string) {
    clearArenaTimer(roomCode);
    const state = arenaRuntimeCache.get(roomCode);
    if (!state || state.status === 'FINISHED') return;
    state.status = 'FINISHED';

    const baseLeaderboard = buildLeaderboard(state);

    const enrichedLeaderboard: Array<{
      rank: number;
      userId: number;
      fullName: string;
      score: number;
      correctCount: number;
      streak: number;
      maxStreak: number;
      xpEarned: number;
      avatar_json: Record<string, number> | null;
      total_arena_points: number;
      old_tier: ReturnType<typeof getArenaRankInfo>['tier'];
      new_tier: ReturnType<typeof getArenaRankInfo>['tier'];
      ranked_up: boolean;
      points_to_next_tier: number;
      progress_pct: number;
      coop_bonus_xp?: number;
      coop_bonus_count_today?: number;
    }> = [];

    try {
      await pool.query(`UPDATE quiz_arenas SET status = 'FINISHED' WHERE id = ?`, [
        state.arenaId,
      ]);

      for (const entry of baseLeaderboard) {
        const xpEarned = 30 + entry.correctCount * 15 + (entry.rank === 1 ? 50 : 0);
        let avatarJson: Record<string, number> | null = null;
        let oldPoints = 0;
        let newPoints = entry.score;

        if (entry.userId > 0) {
          await pool.query(
            `INSERT INTO quiz_attempts
              (arena_id, student_id, score, correct_count, max_streak, rank_position, xp_earned, completed_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, NOW())`,
            [
              state.arenaId,
              entry.userId,
              entry.score,
              entry.correctCount,
              entry.maxStreak,
              entry.rank,
              xpEarned,
            ]
          );
          await awardStudentXpAndStreak(entry.userId, xpEarned);

          const [spRows] = await pool.query<RowDataPacket[]>(
            `SELECT arena_points, avatar_json FROM student_profiles WHERE user_id = ? LIMIT 1`,
            [entry.userId]
          );
          if (spRows.length > 0) {
            oldPoints = Number(spRows[0].arena_points || 0);
            if (spRows[0].avatar_json && typeof spRows[0].avatar_json === 'object') {
              avatarJson = spRows[0].avatar_json as Record<string, number>;
            } else if (typeof spRows[0].avatar_json === 'string') {
              try {
                avatarJson = JSON.parse(spRows[0].avatar_json) as Record<string, number>;
              } catch {
                avatarJson = null;
              }
            }

            const winInc = entry.rank === 1 ? 1 : 0;
            await pool.query(
              `UPDATE student_profiles
               SET arena_points = arena_points + ?,
                   arena_matches = arena_matches + 1,
                   arena_wins = arena_wins + ?
               WHERE user_id = ?`,
              [entry.score, winInc, entry.userId]
            );
            newPoints = oldPoints + entry.score;
          }
        }

        const oldRankInfo = getArenaRankInfo(oldPoints);
        const newRankInfo = getArenaRankInfo(newPoints);
        const rankedUp = newRankInfo.tier.order > oldRankInfo.tier.order;

        let coopBonusXp = 0;
        let coopBonusCountToday = 0;
        if (entry.userId > 0 && baseLeaderboard.length >= 2) {
          const friendIds = new Set(await getAcceptedFriendIds(entry.userId));
          const playedWithFriend = baseLeaderboard.some(
            (other) => other.userId > 0 && other.userId !== entry.userId && friendIds.has(other.userId)
          );
          if (playedWithFriend) {
            const cb = await applyCoopBonusXp(entry.userId, xpEarned);
            if (cb.awarded) {
              coopBonusXp = cb.bonus_xp;
            }
            coopBonusCountToday = cb.count_today;
          }
        }

        if (entry.userId > 0 && rankedUp) {
          void sendNotification({
            userId: entry.userId,
            type: 'XP',
            title: `Chúc mừng bạn đã thăng hạng ${newRankInfo.tier.name} Đấu trường!`,
            body: `Bạn vừa đạt ${newPoints.toLocaleString('vi-VN')} điểm Đấu trường và chính thức bước lên bậc ${newRankInfo.tier.name}. Tiếp tục giữ vững phong độ nhé!`,
            linkUrl: '/arena?tab=leaderboard',
          });
        }

        enrichedLeaderboard.push({
          ...entry,
          xpEarned: xpEarned + coopBonusXp,
          coop_bonus_xp: coopBonusXp,
          coop_bonus_count_today: coopBonusCountToday,
          avatar_json: avatarJson,
          total_arena_points: newPoints,
          old_tier: oldRankInfo.tier,
          new_tier: newRankInfo.tier,
          ranked_up: rankedUp,
          points_to_next_tier: newRankInfo.points_to_next_tier,
          progress_pct: newRankInfo.progress_pct,
        });
      }
    } catch (error) {
      console.error('[quiz-arena] Error persisting attempts:', error);
    }

    const finalLeaderboard =
      enrichedLeaderboard.length > 0
        ? enrichedLeaderboard
        : baseLeaderboard.map((e) => {
            const info = getArenaRankInfo(e.score);
            return {
              ...e,
              xpEarned: 30 + e.correctCount * 15 + (e.rank === 1 ? 50 : 0),
              avatar_json: null,
              total_arena_points: e.score,
              old_tier: info.tier,
              new_tier: info.tier,
              ranked_up: false,
              points_to_next_tier: info.points_to_next_tier,
              progress_pct: info.progress_pct,
            };
          });

    const podium = finalLeaderboard.slice(0, 3).map((p) => ({
      rank: p.rank,
      userId: p.userId,
      fullName: p.fullName,
      score: p.score,
      correctCount: p.correctCount,
      xpEarned: p.xpEarned,
      avatar_json: p.avatar_json,
      total_arena_points: p.total_arena_points,
      tier: p.new_tier,
      ranked_up: p.ranked_up,
    }));

    await store.setJson(`quiz_arena:${roomCode}`, {
      arenaId: state.arenaId,
      roomCode,
      status: 'FINISHED',
      leaderboard: finalLeaderboard,
      podium,
    });

    quizArenaNs.to(roomCode).emit('arena:finished', {
      roomCode,
      arenaId: state.arenaId,
      leaderboard: finalLeaderboard,
      podium,
    });
  }

  function enterIntermission(roomCode: string) {
    clearArenaTimer(roomCode);
    const state = arenaRuntimeCache.get(roomCode);
    if (!state || state.status === 'FINISHED') return;

    const currentQ = state.questions[state.currentQuestionIndex];
    state.status = 'INTERMISSION';
    const leaderboard = buildLeaderboard(state);
    const isLast = state.currentQuestionIndex >= state.questions.length - 1;

    quizArenaNs.to(roomCode).emit('arena:question_summary', {
      roomCode,
      questionIndex: state.currentQuestionIndex,
      totalQuestions: state.questions.length,
      correctAnswer: currentQ?.correct_answer || '',
      explanation: currentQ?.explanation || null,
      leaderboard,
      nextInSec: 3,
      isLast,
    });

    const timer = setTimeout(() => {
      if (isLast) {
        void finalizeArena(roomCode);
      } else {
        dispatchNextQuestion(roomCode);
      }
    }, 3000);
    arenaTimers.set(roomCode, timer);
  }

  function dispatchNextQuestion(roomCode: string) {
    clearArenaTimer(roomCode);
    const state = arenaRuntimeCache.get(roomCode);
    if (!state || state.status === 'FINISHED') return;

    state.currentQuestionIndex += 1;
    if (state.currentQuestionIndex >= state.questions.length) {
      void finalizeArena(roomCode);
      return;
    }

    const q = state.questions[state.currentQuestionIndex];
    const now = Date.now();
    state.status = 'LIVE';
    state.questionStartedAt = now;
    state.questionEndsAt = now + state.questionDurationSec * 1000;

    quizArenaNs.to(roomCode).emit('arena:question', {
      roomCode,
      questionIndex: state.currentQuestionIndex,
      totalQuestions: state.questions.length,
      durationSec: state.questionDurationSec,
      serverTimestamp: now,
      endsAt: state.questionEndsAt,
      question: {
        id: q.id,
        question_type: q.question_type,
        content: q.content,
        options_json: q.options_json,
        skill_tag: q.skill_tag,
      },
    });

    const timer = setTimeout(() => {
      enterIntermission(roomCode);
    }, state.questionDurationSec * 1000);
    arenaTimers.set(roomCode, timer);
  }

  quizArenaNs.on('connection', (socket) => {
    socket.on(
      'arena:join',
      async (payload: { roomCode?: string; userId?: number; fullName?: string }) => {
        if (!payload?.roomCode) return;
        const roomCode = payload.roomCode.trim().toUpperCase();
        await socket.join(roomCode);

        let state = arenaRuntimeCache.get(roomCode);
        if (!state) {
          const [rows] = await pool.query<RowDataPacket[]>(
            `SELECT id, exam_id, status FROM quiz_arenas WHERE room_code = ? LIMIT 1`,
            [roomCode]
          );
          if (rows.length === 0) {
            socket.emit('arena:error', { error: `Không tìm thấy phòng đấu ${roomCode}.` });
            return;
          }
          state = {
            arenaId: Number(rows[0].id),
            roomCode,
            status: rows[0].status === 'LIVE' ? 'LIVE' : 'WAITING',
            currentQuestionIndex: -1,
            questionStartedAt: 0,
            questionEndsAt: 0,
            questionDurationSec: 20,
            questions: [],
            players: {},
          };
          arenaRuntimeCache.set(roomCode, state);
        }

        const playerKey = payload.userId ? String(payload.userId) : socket.id;
        if (!state.players[playerKey]) {
          state.players[playerKey] = {
            userId: Number(payload.userId || 0),
            fullName: payload.fullName || 'Thí sinh KIOSTUDY',
            score: 0,
            correctCount: 0,
            streak: 0,
            maxStreak: 0,
            answeredQuestions: {},
          };
        }

        const leaderboard = buildLeaderboard(state);
        quizArenaNs.to(roomCode).emit('arena:leaderboard', {
          roomCode,
          status: state.status,
          leaderboard,
        });
      }
    );

    socket.on(
      'arena:start',
      async (payload: { roomCode?: string; questionDurationSec?: number; userId?: number; fullName?: string }) => {
        if (!payload?.roomCode) return;
        const roomCode = payload.roomCode.trim().toUpperCase();
        let state = arenaRuntimeCache.get(roomCode);

        const [arenaRows] = await pool.query<RowDataPacket[]>(
          `SELECT id, exam_id FROM quiz_arenas WHERE room_code = ? LIMIT 1`,
          [roomCode]
        );
        if (arenaRows.length === 0) {
          socket.emit('arena:error', { error: `Không tìm thấy phòng ${roomCode}.` });
          return;
        }

        const [qRows] = await pool.query<RowDataPacket[]>(
          `SELECT id, question_type, content, options_json, correct_answer, explanation, skill_tag
           FROM questions
           WHERE exam_id = ?
           ORDER BY id ASC`,
          [arenaRows[0].exam_id]
        );
        if (qRows.length === 0) {
          socket.emit('arena:error', { error: 'Bộ đề của Đấu trường chưa có câu hỏi.' });
          return;
        }

        if (!state) {
          state = {
            arenaId: Number(arenaRows[0].id),
            roomCode,
            status: 'LIVE',
            currentQuestionIndex: -1,
            questionStartedAt: 0,
            questionEndsAt: 0,
            questionDurationSec: Number(payload.questionDurationSec || 20),
            questions: [],
            players: {},
          };
          arenaRuntimeCache.set(roomCode, state);
        }

        // Hỗ trợ cả tự luyện tốc độ 1 người: đảm bảo người bắt đầu có mặt trong players
        if (Object.keys(state.players).length === 0) {
          const pk = payload.userId ? String(payload.userId) : socket.id;
          state.players[pk] = {
            userId: Number(payload.userId || 0),
            fullName: payload.fullName || 'Thí sinh KIOSTUDY',
            score: 0,
            correctCount: 0,
            streak: 0,
            maxStreak: 0,
            answeredQuestions: {},
          };
        }

        // Reset scores if replaying
        for (const p of Object.values(state.players)) {
          p.score = 0;
          p.correctCount = 0;
          p.streak = 0;
          p.maxStreak = 0;
          p.answeredQuestions = {};
        }

        state.status = 'LIVE';
        state.currentQuestionIndex = -1;
        state.questionDurationSec = Math.max(8, Math.min(60, Number(payload.questionDurationSec || 20)));
        state.questions = qRows.map((q) => ({
          id: Number(q.id),
          question_type: String(q.question_type),
          content: String(q.content),
          options_json: q.options_json || null,
          correct_answer: String(q.correct_answer),
          explanation: q.explanation ? String(q.explanation) : null,
          skill_tag: q.skill_tag ? String(q.skill_tag) : null,
        }));

        await pool.query(
          `UPDATE quiz_arenas SET status = 'LIVE', started_at = NOW() WHERE id = ?`,
          [state.arenaId]
        );

        dispatchNextQuestion(roomCode);
      }
    );

    socket.on(
      'arena:answer',
      async (payload: {
        roomCode?: string;
        userId?: number;
        questionId?: number;
        answer?: string;
      }) => {
        if (!payload?.roomCode) return;
        const roomCode = payload.roomCode.trim().toUpperCase();
        const state = arenaRuntimeCache.get(roomCode);
        if (!state || state.status !== 'LIVE') return;

        const currentQ = state.questions[state.currentQuestionIndex];
        if (!currentQ) return;
        if (payload.questionId && Number(payload.questionId) !== currentQ.id) return;

        const playerKey = payload.userId ? String(payload.userId) : socket.id;
        const player = state.players[playerKey];
        if (!player || player.answeredQuestions[currentQ.id]) return;

        player.answeredQuestions[currentQ.id] = true;
        const isCorrect =
          normalizeAnswer(payload.answer) === normalizeAnswer(currentQ.correct_answer);

        let pointsAwarded = 0;
        if (isCorrect) {
          const elapsedSec = Math.max(0, (Date.now() - state.questionStartedAt) / 1000);
          const speedRatio = Math.max(0, 1 - elapsedSec / Math.max(1, state.questionDurationSec));
          const speedBonus = Math.round(speedRatio * 500);
          player.streak += 1;
          player.maxStreak = Math.max(player.maxStreak, player.streak);
          player.correctCount += 1;
          const streakBonus = Math.min(400, (player.streak - 1) * 100);
          pointsAwarded = 1000 + speedBonus + streakBonus;
          player.score += pointsAwarded;
        } else {
          player.streak = 0;
        }

        socket.emit('arena:answer_result', {
          questionId: currentQ.id,
          isCorrect,
          pointsAwarded,
          totalScore: player.score,
          streak: player.streak,
          correctAnswer: currentQ.correct_answer,
        });

        const leaderboard = buildLeaderboard(state);
        quizArenaNs.to(roomCode).emit('arena:leaderboard', {
          roomCode,
          status: state.status,
          leaderboard,
        });

        // Nếu tất cả người chơi trong phòng đã trả lời xong câu hiện tại -> chuyển ngay sang tổng kết 3s
        const allAnswered = Object.values(state.players).every(
          (p) => Boolean(p.answeredQuestions[currentQ.id])
        );
        if (allAnswered) {
          enterIntermission(roomCode);
        }
      }
    );

    socket.on('arena:next_question', (payload: { roomCode?: string }) => {
      if (!payload?.roomCode) return;
      const roomCode = payload.roomCode.trim().toUpperCase();
      const state = arenaRuntimeCache.get(roomCode);
      if (!state || state.status === 'FINISHED') return;
      if (state.currentQuestionIndex >= state.questions.length - 1) {
        void finalizeArena(roomCode);
      } else {
        dispatchNextQuestion(roomCode);
      }
    });

    socket.on('arena:finish', async (payload: { roomCode?: string }) => {
      if (!payload?.roomCode) return;
      await finalizeArena(payload.roomCode.trim().toUpperCase());
    });
  });

  // ==========================================================================
  // NAMESPACE 3: /contract-chat (Realtime Masked-Phone Contract Chat)
  // ==========================================================================
  const contractChatNs = io.of('/contract-chat');
  contractChatNs.use(requireSocketJwt);
  activeContractChatNs = contractChatNs;

  contractChatNs.on('connection', (socket) => {
    socket.on('contract:join', async (payload: { channelKey?: string }) => {
      if (!payload?.channelKey) return;
      await socket.join(`contract:${payload.channelKey.trim()}`);
    });
  });

  // ==========================================================================
  // NAMESPACE 4: /notifications (Realtime Personal Notifications via user:{id})
  // ==========================================================================
  const notificationsNs = io.of('/notifications');
  activeNotificationsNs = notificationsNs;

  notificationsNs.use(requireSocketJwt);

  notificationsNs.on('connection', (socket) => {
    const uid = (socket.data as { userId?: number }).userId;
    if (uid) {
      void socket.join(`user:${uid}`);
    }
  });

  async function closeRealtime() {
    for (const timer of arenaTimers.values()) {
      clearTimeout(timer);
    }
    arenaTimers.clear();
    activeContractChatNs = null;
    activeNotificationsNs = null;
    io.close();
    await store.close();
  }

  return { io, closeRealtime };
}
