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
import {
  generateAnonymousAlias,
  parseAvatarJson,
  parseChecklistJson,
} from '../../utils/studyRoomHelpers';
import { fetchQuestionMediaMap, QuestionMediaMeta } from '../../utils/questionMedia';
import { MiniGameType, RoomMiniGameManager } from './roomGames';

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

export interface StudyRoomSettingsCache {
  roomId: number;
  hostUserId: number;
  visibility: string;
  maxMembers: number;
  maxMediaSlots: number;
  roomMode: 'STRICT_FOCUS' | 'OPEN_DISCUSSION';
  allowCamera: boolean;
  allowMic: boolean;
  allowAnonymous: boolean;
  autoMuteInFocus: boolean;
  allowBreakGames: boolean;
  isLocked: boolean;
  requireHostApproval: boolean;
}

interface PendingKnockEntry {
  userId: number;
  socketId: string;
  fullName: string;
  avatarJson: Record<string, number> | null;
  joinAnonymous: boolean;
  requestedAt: string;
}

export interface LiveRoomPresenceEntry {
  socketId: string;
  memberId: number;
  userId: number; // NEVER broadcast when isAnonymous === true
  memberRole: 'HOST' | 'MEMBER';
  isAnonymous: boolean;
  displayName: string;
  fullName: string; // NEVER broadcast when isAnonymous === true
  schoolName: string | null;
  className: string | null;
  avatarJson: Record<string, number> | null;
  checklist: Array<{ task: string; done: boolean }>;
  peerVerifiedCount: number;
  focusedMinutes: number;
  joinedAt: string;
  joinedOrder: number;
  camOn: boolean;
  micOn: boolean;
  speaking: boolean;
  deskMode: boolean;
  blurOn: boolean;
}

interface StudyRoomRuntimeState {
  roomCode: string;
  settings: StudyRoomSettingsCache;
  phase: 'WORK' | 'BREAK';
  workMinutes: number;
  breakMinutes: number;
  secondsLeft: number;
  isRunning: boolean;
  serverTimestamp: number;
  endsAt: number | null;
  focusStartedAt: number | null;
  accumulatedFocusSeconds: number;
}

export type ArenaMatchFormat = 'FFA' | 'TEAM_1V1' | 'TEAM_3V3' | 'TEAM_5V5';
export type ArenaTeamSide = 'A' | 'B';
export type ArenaTeamSkillCode = 'FIFTY_FIFTY' | 'SHIELD_STREAK';
export type ArenaTeamPingCode = 'GO_TEAM' | 'READ_CAREFULLY' | 'NICE_PLAY' | 'FOCUS';

const TEAM_PING_LABELS: Record<ArenaTeamPingCode, string> = {
  GO_TEAM: 'Cố lên cả đội!',
  READ_CAREFULLY: 'Đọc kỹ đề nhé!',
  NICE_PLAY: 'Quá đỉnh!',
  FOCUS: 'Tập trung câu tiếp theo!',
};

interface ArenaQuestion {
  id: number;
  question_type: string;
  content: string;
  options_json: string[] | null;
  correct_answer: string;
  explanation: string | null;
  skill_tag: string | null;
  media?: QuestionMediaMeta[];
}

interface ArenaPlayerAnswerLog {
  isCorrect: boolean;
  pointsAwarded: number;
  responseMs: number;
}

interface ArenaPlayerState {
  userId: number;
  fullName: string;
  socketId: string;
  connected: boolean;
  teamSide: ArenaTeamSide | null;
  arenaPoints: number;
  avatarJson: Record<string, number> | null;
  schoolId: number | null;
  schoolVerified: boolean;
  score: number;
  correctCount: number;
  streak: number;
  maxStreak: number;
  totalResponseMs: number;
  answeredQuestions: Record<number, ArenaPlayerAnswerLog>;
  lastPingAt: number;
}

interface ArenaTeamRuntime {
  side: ArenaTeamSide;
  name: string;
  score: number;
  comboCount: number;
  usedSkills: {
    FIFTY_FIFTY: boolean;
    SHIELD_STREAK: boolean;
  };
  activeShieldQuestionIndex: number | null;
  eliminatedOptionsByQ: Record<number, string[]>;
}

interface ArenaRuntimeState {
  arenaId: number;
  hostId: number;
  roomCode: string;
  matchFormat: ArenaMatchFormat;
  maxPlayers: number;
  isRanked: boolean;
  status: 'WAITING' | 'LIVE' | 'INTERMISSION' | 'FINISHED';
  currentQuestionIndex: number;
  questionStartedAt: number;
  questionEndsAt: number;
  questionDurationSec: number;
  questions: ArenaQuestion[];
  players: Record<string, ArenaPlayerState>;
  teams: {
    A: ArenaTeamRuntime;
    B: ArenaTeamRuntime;
  };
  scoredQuestions: Record<number, boolean>;
}

const arenaRuntimeCache = new Map<string, ArenaRuntimeState>();

export function getLiveArenaRoomCounts(roomCode: string): {
  current_players: number;
  team_a_count: number;
  team_b_count: number;
} {
  const st = arenaRuntimeCache.get(roomCode.toUpperCase());
  if (!st) return { current_players: 0, team_a_count: 0, team_b_count: 0 };
  const activePlayers = Object.values(st.players).filter((p) => p.connected || st.status !== 'WAITING');
  let a = 0;
  let b = 0;
  for (const p of activePlayers) {
    if (p.teamSide === 'A') a += 1;
    else if (p.teamSide === 'B') b += 1;
  }
  return { current_players: activePlayers.length, team_a_count: a, team_b_count: b };
}

function normalizeAnswer(val: string | undefined | null): string {
  return String(val ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

let activeStudyRoomNs: ReturnType<SocketIOServer['of']> | null = null;
let activeContractChatNs: ReturnType<SocketIOServer['of']> | null = null;
let activeNotificationsNs: ReturnType<SocketIOServer['of']> | null = null;

const LOBBY_SOCKET_ROOM = '__STUDY_ROOMS_LOBBY__';

const studyRoomRuntimeMap = new Map<string, StudyRoomRuntimeState>();
const liveRoomPresence = new Map<string, Map<string, LiveRoomPresenceEntry>>();
const roomKnocksMap = new Map<string, Map<number, PendingKnockEntry>>();
const hostTransferTimers = new Map<string, NodeJS.Timeout>();
let activeMiniGameManager: RoomMiniGameManager | null = null;
let memberJoinSeq = 0;

function getRoomPresenceMap(roomCode: string): Map<string, LiveRoomPresenceEntry> {
  const code = roomCode.toUpperCase();
  let map = liveRoomPresence.get(code);
  if (!map) {
    map = new Map<string, LiveRoomPresenceEntry>();
    liveRoomPresence.set(code, map);
  }
  return map;
}

/**
 * Single Source of Truth cho tập userId đang kết nối Socket.IO thật trong phòng học.
 * 1 user mở 2 tab cũng chỉ tính là 1 userId duy nhất.
 */
export function getLiveRoomUserIds(roomCode: string): Set<number> {
  const map = liveRoomPresence.get(roomCode.toUpperCase());
  const ids = new Set<number>();
  if (!map) return ids;
  for (const entry of map.values()) {
    if (entry.userId > 0) ids.add(entry.userId);
  }
  return ids;
}

export function getLiveRoomMemberCount(roomCode: string): number {
  return getLiveRoomUserIds(roomCode).size;
}

export function emitLobbyRoomsChanged(roomCode?: string, reason?: string): void {
  if (!activeStudyRoomNs) return;
  activeStudyRoomNs.to(LOBBY_SOCKET_ROOM).emit('lobby:rooms_changed', {
    roomCode: roomCode ? roomCode.toUpperCase() : null,
    reason: reason || 'UPDATED',
    timestamp: Date.now(),
  });
}

function getPendingKnocksList(roomCode: string): Array<{
  user_id: number;
  full_name: string;
  avatar_json: Record<string, number> | null;
  join_anonymous: boolean;
  requested_at: string;
}> {
  const m = roomKnocksMap.get(roomCode.toUpperCase());
  if (!m) return [];
  return Array.from(m.values()).map((k) => ({
    user_id: k.userId,
    full_name: k.fullName,
    avatar_json: k.avatarJson,
    join_anonymous: k.joinAnonymous,
    requested_at: k.requestedAt,
  }));
}

function notifyHostsOfKnocks(roomCode: string): void {
  if (!activeStudyRoomNs) return;
  const code = roomCode.toUpperCase();
  const state = studyRoomRuntimeMap.get(code);
  const presence = liveRoomPresence.get(code);
  if (!state || !presence) return;
  const list = getPendingKnocksList(code);
  for (const m of presence.values()) {
    if (m.memberRole === 'HOST' || m.userId === state.settings.hostUserId) {
      activeStudyRoomNs.to(m.socketId).emit('room:knock_list', {
        roomCode: code,
        knocks: list,
      });
    }
  }
}

export function migrateStudyRoomCodeRealtime(
  oldCode: string,
  newCode: string,
  inviteVersion: number
): void {
  const oldUpper = oldCode.toUpperCase();
  const newUpper = newCode.toUpperCase();

  const state = studyRoomRuntimeMap.get(oldUpper);
  if (state) {
    state.roomCode = newUpper;
    studyRoomRuntimeMap.delete(oldUpper);
    studyRoomRuntimeMap.set(newUpper, state);
  }

  const presence = liveRoomPresence.get(oldUpper);
  if (presence) {
    liveRoomPresence.delete(oldUpper);
    liveRoomPresence.set(newUpper, presence);
  }

  const knocks = roomKnocksMap.get(oldUpper);
  if (knocks) {
    roomKnocksMap.delete(oldUpper);
    roomKnocksMap.set(newUpper, knocks);
  }

  const timer = hostTransferTimers.get(oldUpper);
  if (timer) {
    hostTransferTimers.delete(oldUpper);
    hostTransferTimers.set(newUpper, timer);
  }

  activeMiniGameManager?.migrateRoomCode(oldUpper, newUpper);

  if (activeStudyRoomNs) {
    const sockets = activeStudyRoomNs.adapter.rooms.get(oldUpper);
    if (sockets) {
      for (const sid of Array.from(sockets)) {
        const s = activeStudyRoomNs.sockets.get(sid);
        if (!s) continue;
        void s.leave(oldUpper);
        void s.join(newUpper);
        (s.data as { activeRoomCode?: string }).activeRoomCode = newUpper;
        s.emit('room:code_regenerated', {
          old_code: oldUpper,
          new_code: newUpper,
          invite_version: inviteVersion,
        });
      }
    }
  }
  emitLobbyRoomsChanged(newUpper, 'CODE_REGENERATED');
}

function computeLiveSecondsLeft(state: StudyRoomRuntimeState): number {
  if (!state.isRunning || !state.endsAt) return state.secondsLeft;
  return Math.max(0, Math.ceil((state.endsAt - Date.now()) / 1000));
}

function serializePresenceMember(m: LiveRoomPresenceEntry): Record<string, unknown> {
  const base: Record<string, unknown> = {
    socketId: m.socketId,
    memberId: m.memberId,
    member_id: m.memberId,
    memberRole: m.memberRole,
    member_role: m.memberRole,
    isAnonymous: m.isAnonymous,
    is_anonymous: m.isAnonymous,
    displayName: m.displayName,
    display_name: m.displayName,
    avatarJson: m.avatarJson,
    checklist: m.checklist,
    peerVerifiedCount: m.peerVerifiedCount,
    focusedMinutes: m.focusedMinutes,
    joinedAt: m.joinedAt,
    camOn: m.camOn,
    micOn: m.micOn,
    speaking: m.speaking,
    deskMode: m.deskMode,
    blurOn: m.blurOn,
  };
  // Nguyên tắc Ẩn danh tuyệt đối: khi isAnonymous === true, KHÔNG broadcast userId, fullName, schoolName, className
  if (!m.isAnonymous) {
    base.userId = m.userId;
    base.user_id = m.userId;
    base.fullName = m.fullName;
    base.schoolName = m.schoolName;
    base.className = m.className;
  }
  return base;
}

function serializeStudyRoomRuntimeForBroadcast(state: StudyRoomRuntimeState) {
  const presence = liveRoomPresence.get(state.roomCode.toUpperCase());
  const ordered = presence
    ? Array.from(presence.values()).sort((a, b) => a.joinedOrder - b.joinedOrder)
    : [];
  const membersRecord: Record<string, Record<string, unknown>> = {};
  const membersList: Array<Record<string, unknown>> = [];
  const activeMediaUserIds = new Set<number>();

  for (const m of ordered) {
    if (m.camOn || m.micOn) activeMediaUserIds.add(m.userId);
    const serialized = serializePresenceMember(m);
    membersList.push(serialized);
    membersRecord[String(m.memberId)] = serialized;
  }

  const onlineCount = getLiveRoomMemberCount(state.roomCode);

  return {
    roomCode: state.roomCode,
    phase: state.phase,
    workMinutes: state.workMinutes,
    breakMinutes: state.breakMinutes,
    secondsLeft: computeLiveSecondsLeft(state),
    isRunning: state.isRunning,
    serverTimestamp: Date.now(),
    endsAt: state.endsAt,
    onlineCount,
    activeMediaCount: activeMediaUserIds.size,
    maxMediaSlots: Math.min(6, state.settings.maxMediaSlots || 6),
    settings: {
      visibility: state.settings.visibility,
      maxMembers: state.settings.maxMembers,
      maxMediaSlots: Math.min(6, state.settings.maxMediaSlots || 6),
      roomMode: state.settings.roomMode,
      allowCamera: state.settings.allowCamera,
      allowMic: state.settings.allowMic,
      allowAnonymous: state.settings.allowAnonymous,
      autoMuteInFocus: state.settings.autoMuteInFocus,
      allowBreakGames: state.settings.allowBreakGames,
      isLocked: state.settings.isLocked,
      requireHostApproval: state.settings.requireHostApproval,
    },
    members: membersRecord,
    membersList,
    activeGame: activeMiniGameManager?.getPublicState(state.roomCode) ?? null,
  };
}

function broadcastStudyRoomState(roomCode: string): void {
  if (!activeStudyRoomNs) return;
  const code = roomCode.toUpperCase();
  const state = studyRoomRuntimeMap.get(code);
  if (!state) return;
  const payload = serializeStudyRoomRuntimeForBroadcast(state);
  activeStudyRoomNs.to(code).emit('room:presence_updated', {
    roomCode: code,
    onlineCount: payload.onlineCount,
    activeMediaCount: payload.activeMediaCount,
    maxMediaSlots: payload.maxMediaSlots,
    members: payload.membersList,
  });
  activeStudyRoomNs.to(code).emit('room:state', payload);
}

export function emitStudyRoomEvent(roomCode: string, event: string, payload: unknown): void {
  if (!activeStudyRoomNs) return;
  activeStudyRoomNs.to(roomCode.toUpperCase()).emit(event, payload);
}

export function syncStudyRoomSettings(
  roomCode: string,
  partial: Partial<StudyRoomSettingsCache>,
  updatedRoom?: Record<string, unknown>
): void {
  const code = roomCode.toUpperCase();
  const state = studyRoomRuntimeMap.get(code);
  const presence = liveRoomPresence.get(code);
  if (state) {
    state.settings = { ...state.settings, ...partial };
    const isRunningFocus = state.phase === 'WORK' && state.isRunning;
    const shouldForceMuteMicNow =
      partial.allowMic === false ||
      (isRunningFocus &&
        (partial.autoMuteInFocus === true || partial.roomMode === 'STRICT_FOCUS'));

    if (presence && (partial.allowCamera === false || shouldForceMuteMicNow)) {
      for (const m of presence.values()) {
        const forceCam = partial.allowCamera === false && m.camOn;
        const forceMic = shouldForceMuteMicNow && m.micOn;
        if (forceCam || forceMic) {
          if (forceCam) m.camOn = false;
          if (forceMic) {
            m.micOn = false;
            m.speaking = false;
          }
          if (activeStudyRoomNs) {
            let reason = 'Chủ phòng đã cập nhật cài đặt phòng học.';
            if (forceCam && !forceMic) {
              reason = 'Chủ phòng đã tắt quyền bật Camera.';
            } else if (partial.allowMic === false && !forceCam) {
              reason = 'Chủ phòng đã tắt quyền bật Micro.';
            } else if (forceCam && forceMic) {
              reason = 'Chủ phòng đã tắt quyền bật Camera và Micro.';
            } else if (isRunningFocus) {
              reason = 'Mic tự khóa trong pha Tập trung nghiêm túc — sẽ tự mở khi tới giờ giải lao.';
            }
            activeStudyRoomNs.to(m.socketId).emit('media:force_muted', {
              muteMic: forceMic,
              muteCam: forceCam,
              reason,
            });
          }
        }
      }
    }

    // Nếu Host chuyển sang STRICT_FOCUS hoặc tắt Mini-game trong khi đang ở pha WORK -> dừng Mini-game ngay
    if (
      activeMiniGameManager?.hasActiveGame(code) &&
      (partial.allowBreakGames === false ||
        (partial.roomMode === 'STRICT_FOCUS' && state.phase === 'WORK'))
    ) {
      void activeMiniGameManager.stopGame(code);
    }

    broadcastStudyRoomState(code);
  }
  const serializedSettings = state
    ? serializeStudyRoomRuntimeForBroadcast(state).settings
    : partial;
  emitStudyRoomEvent(code, 'room:settings_updated', {
    roomCode: code,
    settings: serializedSettings,
    room: updatedRoom ?? null,
  });
  emitLobbyRoomsChanged(code, 'SETTINGS_UPDATED');
}

export function syncStudyRoomHost(
  roomCode: string,
  newHostUserId: number,
  newHostMemberId: number,
  newHostDisplayName: string,
  reason: 'MANUAL_TRANSFER' | 'AUTO_TRANSFER_DISCONNECT' = 'MANUAL_TRANSFER'
): void {
  const code = roomCode.toUpperCase();
  const pending = hostTransferTimers.get(code);
  if (pending) {
    clearTimeout(pending);
    hostTransferTimers.delete(code);
  }

  const state = studyRoomRuntimeMap.get(code);
  const presence = liveRoomPresence.get(code);
  if (state) {
    state.settings.hostUserId = newHostUserId;
    if (presence) {
      for (const m of presence.values()) {
        m.memberRole = m.memberId === newHostMemberId || m.userId === newHostUserId ? 'HOST' : 'MEMBER';
      }
    }
    broadcastStudyRoomState(code);
  }

  emitStudyRoomEvent(code, 'room:host_changed', {
    roomCode: code,
    newHostMemberId,
    newHostDisplayName,
    reason,
  });
}

export function forceKickStudyRoomMember(
  roomCode: string,
  targetUserId: number,
  targetMemberId: number,
  reason: string,
  isBanned: boolean
): void {
  const code = roomCode.toUpperCase();
  const presence = liveRoomPresence.get(code);
  const removedSocketIds: string[] = [];

  if (presence) {
    for (const [sid, entry] of Array.from(presence.entries())) {
      if (entry.userId === targetUserId || entry.memberId === targetMemberId) {
        presence.delete(sid);
        removedSocketIds.push(sid);
      }
    }
  }

  if (activeStudyRoomNs) {
    const sockets = activeStudyRoomNs.adapter.rooms.get(code);
    const targetSids = new Set<string>(removedSocketIds);
    if (sockets) {
      for (const sid of sockets) {
        const s = activeStudyRoomNs.sockets.get(sid);
        if (!s) continue;
        const uid = (s.data as { userId?: number }).userId;
        if (uid === targetUserId) targetSids.add(sid);
      }
    }

    for (const sid of Array.from(targetSids)) {
      const s = activeStudyRoomNs.sockets.get(sid);
      if (s) {
        s.emit('room:kicked', {
          roomCode: code,
          reason: reason || 'Chủ phòng đã mời bạn rời khỏi phòng học.',
          isBanned,
        });
        void s.leave(code);
        (s.data as { activeRoomCode?: string }).activeRoomCode = undefined;
        setTimeout(() => {
          s.disconnect(true);
        }, 120);
      }
      activeStudyRoomNs.to(code).emit('webrtc:peer_left', {
        roomCode: code,
        socketId: sid,
        memberId: targetMemberId,
      });
    }
  }

  broadcastStudyRoomState(code);
  emitLobbyRoomsChanged(code, 'MEMBER_KICKED');
}

export function getLiveUnloggedPomodoroMinutes(roomCode: string): number {
  const code = roomCode.toUpperCase();
  const state = studyRoomRuntimeMap.get(code);
  if (!state) return 0;

  let elapsedSec = state.accumulatedFocusSeconds;
  if (state.phase === 'WORK' && state.isRunning && state.focusStartedAt) {
    elapsedSec += Math.max(0, Math.floor((Date.now() - state.focusStartedAt) / 1000));
  }
  // Chỉ bảo toàn nếu phiên đang chạy dở đạt từ 5 phút trở lên
  if (elapsedSec < 300) return 0;
  return Math.min(state.workMinutes, Math.floor(elapsedSec / 60));
}

export function closeStudyRoomRealtime(
  roomCode: string,
  payload: { closedBy: string; minutesSaved: number; summary: unknown }
): void {
  const code = roomCode.toUpperCase();
  const pending = hostTransferTimers.get(code);
  if (pending) {
    clearTimeout(pending);
    hostTransferTimers.delete(code);
  }
  activeMiniGameManager?.clearRoomGame(code);
  roomKnocksMap.delete(code);
  emitStudyRoomEvent(code, 'room:closed', {
    roomCode: code,
    ...payload,
  });

  // Ngắt các socket khỏi phòng đã giải tán sau khi kịp nhận room:closed
  if (activeStudyRoomNs) {
    const sockets = activeStudyRoomNs.adapter.rooms.get(code);
    if (sockets) {
      for (const sid of Array.from(sockets)) {
        const s = activeStudyRoomNs.sockets.get(sid);
        if (!s) continue;
        void s.leave(code);
        (s.data as { activeRoomCode?: string }).activeRoomCode = undefined;
      }
    }
  }

  liveRoomPresence.delete(code);
  studyRoomRuntimeMap.delete(code);
  emitLobbyRoomsChanged(code, 'ROOM_CLOSED');
}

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
  // NAMESPACE 1: /study-room (Pomodoro Sync, WebRTC Mesh P2P Signaling, Host Controls & 4 Mini-Games)
  // ==========================================================================
  const studyRoomNs = io.of('/study-room');
  activeStudyRoomNs = studyRoomNs;
  studyRoomNs.use(requireSocketJwt);

  activeMiniGameManager = new RoomMiniGameManager(
    (roomCode, event, payload) => {
      studyRoomNs.to(roomCode.toUpperCase()).emit(event, payload);
    },
    (roomCode) => {
      const presence = liveRoomPresence.get(roomCode.toUpperCase());
      if (!presence) return [];
      const seenMemberIds = new Set<number>();
      const list: Array<{
        memberId: number;
        userId: number;
        displayName: string;
        isAnonymous: boolean;
        avatarJson: Record<string, number> | null;
      }> = [];
      for (const m of presence.values()) {
        if (seenMemberIds.has(m.memberId)) continue;
        seenMemberIds.add(m.memberId);
        list.push({
          memberId: m.memberId,
          userId: m.userId,
          displayName: m.displayName,
          isAnonymous: m.isAnonymous,
          avatarJson: m.avatarJson,
        });
      }
      return list;
    }
  );

  function countActiveMediaMembers(roomCode: string, excludeUserId?: number): number {
    const presence = liveRoomPresence.get(roomCode.toUpperCase());
    if (!presence) return 0;
    const activeUserIds = new Set<number>();
    for (const m of presence.values()) {
      if (excludeUserId !== undefined && m.userId === excludeUserId) continue;
      if (m.camOn || m.micOn) activeUserIds.add(m.userId);
    }
    return activeUserIds.size;
  }

  function scheduleAutoHostTransfer(roomCode: string, disconnectedHostMemberId: number): void {
    const code = roomCode.toUpperCase();
    const existingTimer = hostTransferTimers.get(code);
    if (existingTimer) clearTimeout(existingTimer);

    const timer = setTimeout(async () => {
      hostTransferTimers.delete(code);
      const state = studyRoomRuntimeMap.get(code);
      const presence = liveRoomPresence.get(code);
      if (!state || !presence || presence.size === 0) return;

      // Nếu Host đã quay lại thì không cần chuyển
      const currentHostStillHere = Array.from(presence.values()).some(
        (m) => m.memberId === disconnectedHostMemberId || m.memberRole === 'HOST'
      );
      if (currentHostStillHere) return;

      // Chọn thành viên vào sớm nhất còn đang online trong phòng
      const remaining = Array.from(presence.values()).sort(
        (a, b) => a.joinedOrder - b.joinedOrder
      );
      const nextHost = remaining[0];
      if (!nextHost) return;

      try {
        await pool.query(`UPDATE study_rooms SET host_id = ? WHERE id = ? AND status = 'ACTIVE'`, [
          nextHost.userId,
          state.settings.roomId,
        ]);
        await pool.query(
          `UPDATE study_room_members SET member_role = 'MEMBER' WHERE room_id = ?`,
          [state.settings.roomId]
        );
        await pool.query(
          `UPDATE study_room_members SET member_role = 'HOST' WHERE id = ?`,
          [nextHost.memberId]
        );
        syncStudyRoomHost(
          code,
          nextHost.userId,
          nextHost.memberId,
          nextHost.displayName,
          'AUTO_TRANSFER_DISCONNECT'
        );
      } catch (err) {
        console.error('[study-room] Auto host transfer failed:', err);
      }
    }, 45_000);

    hostTransferTimers.set(code, timer);
  }

  studyRoomNs.on('connection', (socket) => {
    const authUserId = Number((socket.data as { userId?: number }).userId || 0);
    let joinedMemberId: number | null = null;
    let joinedUserRole = 'STUDENT';

    const getActiveRoomCode = (fallback?: string): string => {
      const fromData = (socket.data as { activeRoomCode?: string }).activeRoomCode;
      return String(fromData || fallback || '').trim().toUpperCase();
    };

    const getMyPresence = (code?: string): LiveRoomPresenceEntry | undefined => {
      const activeCode = code || getActiveRoomCode();
      if (!activeCode) return undefined;
      return liveRoomPresence.get(activeCode)?.get(socket.id);
    };

    const cleanupCurrentRoomMembership = (reason: 'LEAVE' | 'DISCONNECT'): void => {
      const activeCode = getActiveRoomCode();
      if (!activeCode) return;
      const state = studyRoomRuntimeMap.get(activeCode);
      const presence = liveRoomPresence.get(activeCode);
      if (!presence) {
        (socket.data as { activeRoomCode?: string }).activeRoomCode = undefined;
        return;
      }
      const leaving = presence.get(socket.id);
      if (!leaving) {
        (socket.data as { activeRoomCode?: string }).activeRoomCode = undefined;
        return;
      }

      const wasHost = leaving.memberRole === 'HOST';
      presence.delete(socket.id);
      (socket.data as { activeRoomCode?: string }).activeRoomCode = undefined;
      void socket.leave(activeCode);

      studyRoomNs.to(activeCode).emit('webrtc:peer_left', {
        roomCode: activeCode,
        socketId: socket.id,
        memberId: leaving.memberId,
      });

      if (presence.size === 0) {
        liveRoomPresence.delete(activeCode);
      }

      broadcastStudyRoomState(activeCode);
      emitLobbyRoomsChanged(activeCode, reason === 'LEAVE' ? 'MEMBER_LEFT' : 'MEMBER_DISCONNECTED');

      const remainingOnlineCount = getLiveRoomMemberCount(activeCode);
      if (state && remainingOnlineCount === 0 && state.settings.visibility === 'PRIVATE') {
        void pool
          .query(
            `UPDATE study_rooms SET last_empty_at = NOW() WHERE id = ? AND status = 'ACTIVE'`,
            [state.settings.roomId]
          )
          .catch(() => undefined);
      }

      if (state && wasHost && remainingOnlineCount > 0) {
        scheduleAutoHostTransfer(activeCode, leaving.memberId);
      }
    };

    // Cho phép trang /social đăng ký nhận cập nhật danh sách phòng realtime
    socket.on('lobby:subscribe', () => {
      void socket.join(LOBBY_SOCKET_ROOM);
    });

    socket.on('lobby:unsubscribe', () => {
      void socket.leave(LOBBY_SOCKET_ROOM);
    });

    socket.on(
      'room:leave',
      (
        arg1?: unknown,
        arg2?: (res: Record<string, unknown>) => void
      ) => {
        const ack =
          typeof arg1 === 'function'
            ? (arg1 as (res: Record<string, unknown>) => void)
            : typeof arg2 === 'function'
              ? arg2
              : undefined;
        cleanupCurrentRoomMembership('LEAVE');
        ack?.({ ok: true });
      }
    );

    socket.on(
      'room:join',
      async (
        payload: { roomCode?: string },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        if (!payload?.roomCode || !authUserId) {
          ack?.({ ok: false, code: 'INVALID_REQUEST', error: 'Mã phòng hoặc phiên đăng nhập không hợp lệ.' });
          return;
        }
        const roomCode = payload.roomCode.trim().toUpperCase();

        // Nếu socket này đang ở phòng cũ khác -> rời phòng cũ trước
        const prevCode = getActiveRoomCode();
        if (prevCode && prevCode !== roomCode) {
          cleanupCurrentRoomMembership('LEAVE');
        }

        try {
          const [roomRows] = await pool.query<RowDataPacket[]>(
            `SELECT id, host_id, room_code, pomodoro_work_min, pomodoro_break_min,
                    visibility, room_password_hash, max_members, max_media_slots,
                    room_mode, allow_camera, allow_mic, allow_anonymous,
                    auto_mute_in_focus, allow_break_games, is_locked, require_host_approval, status
             FROM study_rooms
             WHERE UPPER(room_code) = ?
             LIMIT 1`,
            [roomCode]
          );

          if (roomRows.length === 0 || String(roomRows[0].status) !== 'ACTIVE') {
            const errObj = { ok: false, code: 'ROOM_CLOSED', error: 'Phòng học không tồn tại hoặc đã giải tán.' };
            socket.emit('room:error', errObj);
            ack?.(errObj);
            return;
          }

          const roomRow = roomRows[0];
          const roomId = Number(roomRow.id);
          const hostUserId = Number(roomRow.host_id);

          // Lấy thông tin vai trò user
          const [uRows] = await pool.query<RowDataPacket[]>(
            `SELECT u.id, u.full_name, u.school_name, sch.name AS official_school_name,
                    sp.avatar_json, sp.class_name, r.code AS role_code
             FROM users u
             INNER JOIN roles r ON r.id = u.role_id
             LEFT JOIN schools sch ON sch.id = u.school_id
             LEFT JOIN student_profiles sp ON sp.user_id = u.id
             WHERE u.id = ?
             LIMIT 1`,
            [authUserId]
          );
          if (uRows.length === 0) {
            const errObj = { ok: false, code: 'UNAUTHORIZED', error: 'Tài khoản không tồn tại.' };
            socket.emit('room:error', errObj);
            ack?.(errObj);
            return;
          }
          const uRow = uRows[0];
          joinedUserRole = String(uRow.role_code || 'STUDENT');

          // Kiểm tra thành viên trong study_room_members & chặn is_banned
          const [memberRows] = await pool.query<RowDataPacket[]>(
            `SELECT id, member_role, is_anonymous, anonymous_alias, is_banned, kicked_at,
                    checklist_json, peer_verified_count, focused_minutes
             FROM study_room_members
             WHERE room_id = ? AND user_id = ?
             LIMIT 1`,
            [roomId, authUserId]
          );

          let memberRow = memberRows[0];
          if (memberRow && Boolean(memberRow.is_banned)) {
            const errObj = {
              ok: false,
              code: 'ROOM_BANNED',
              error: 'Bạn đã bị Chủ phòng chặn vào lại phòng học này.',
            };
            socket.emit('room:error', errObj);
            ack?.(errObj);
            return;
          }

          const maxMem = Math.max(2, Math.min(12, Number(roomRow.max_members || 8)));
          const liveUsers = getLiveRoomUserIds(roomCode);

          // Kiểm tra trần sĩ số theo người đang ONLINE thật (bỏ qua nếu user đang ở sẵn trong phòng)
          if (
            authUserId !== hostUserId &&
            joinedUserRole !== 'SUPER_ADMIN' &&
            !liveUsers.has(authUserId) &&
            liveUsers.size >= maxMem
          ) {
            const errObj = {
              ok: false,
              code: 'ROOM_FULL',
              error: `Phòng đã đủ sĩ số (${maxMem}/${maxMem} thành viên đang học).`,
            };
            socket.emit('room:error', errObj);
            ack?.(errObj);
            return;
          }

          // Nếu chưa join qua REST và phòng PUBLIC không khóa, không mật khẩu -> tự ghi danh
          if (!memberRow) {
            const visibility = String(roomRow.visibility || 'PUBLIC');
            const isLocked = Boolean(roomRow.is_locked);
            const hasPassword = Boolean(roomRow.room_password_hash);
            if (
              authUserId !== hostUserId &&
              (visibility !== 'PUBLIC' || isLocked || hasPassword || Boolean(roomRow.require_host_approval))
            ) {
              const errObj = {
                ok: false,
                code: 'JOIN_REQUIRED',
                error: 'Vui lòng xác nhận tham gia phòng trước khi kết nối.',
              };
              socket.emit('room:error', errObj);
              ack?.(errObj);
              return;
            }
            await pool.query(
              `INSERT INTO study_room_members (room_id, user_id, member_role, is_anonymous, checklist_json, peer_verified_count, focused_minutes)
               VALUES (?, ?, ?, FALSE, '[]', 0, 0)
               ON DUPLICATE KEY UPDATE kicked_at = NULL`,
              [roomId, authUserId, authUserId === hostUserId ? 'HOST' : 'MEMBER']
            );
            const [refetch] = await pool.query<RowDataPacket[]>(
              `SELECT id, member_role, is_anonymous, anonymous_alias, is_banned, kicked_at,
                      checklist_json, peer_verified_count, focused_minutes
               FROM study_room_members
               WHERE room_id = ? AND user_id = ?
               LIMIT 1`,
              [roomId, authUserId]
            );
            memberRow = refetch[0];
          } else if (memberRow.kicked_at) {
            const errObj = {
              ok: false,
              code: 'JOIN_REQUIRED',
              error: 'Bạn đã rời hoặc bị mời ra khỏi phòng. Vui lòng tham gia lại.',
            };
            socket.emit('room:error', errObj);
            ack?.(errObj);
            return;
          }

          const memberId = Number(memberRow.id);
          const isAnonymous = Boolean(memberRow.is_anonymous);
          const memberRole: 'HOST' | 'MEMBER' =
            authUserId === hostUserId || String(memberRow.member_role) === 'HOST'
              ? 'HOST'
              : 'MEMBER';
          const realName = String(uRow.full_name || 'Học sinh KIOSTUDY');
          const displayName = isAnonymous
            ? String(memberRow.anonymous_alias || 'Bạn Học Ẩn Danh')
            : realName;

          let state = studyRoomRuntimeMap.get(roomCode);
          if (!state) {
            const workMin = Number(roomRow.pomodoro_work_min || 25);
            const breakMin = Number(roomRow.pomodoro_break_min || 5);
            state = {
              roomCode,
              settings: {
                roomId,
                hostUserId,
                visibility: String(roomRow.visibility || 'PUBLIC'),
                maxMembers: maxMem,
                maxMediaSlots: Math.max(2, Math.min(6, Number(roomRow.max_media_slots || 6))),
                roomMode:
                  String(roomRow.room_mode) === 'OPEN_DISCUSSION'
                    ? 'OPEN_DISCUSSION'
                    : 'STRICT_FOCUS',
                allowCamera: Boolean(roomRow.allow_camera ?? true),
                allowMic: Boolean(roomRow.allow_mic ?? true),
                allowAnonymous: Boolean(roomRow.allow_anonymous ?? true),
                autoMuteInFocus: Boolean(roomRow.auto_mute_in_focus ?? true),
                allowBreakGames: Boolean(roomRow.allow_break_games ?? true),
                isLocked: Boolean(roomRow.is_locked ?? false),
                requireHostApproval: Boolean(roomRow.require_host_approval ?? false),
              },
              phase: 'WORK',
              workMinutes: workMin,
              breakMinutes: breakMin,
              secondsLeft: workMin * 60,
              isRunning: false,
              serverTimestamp: Date.now(),
              endsAt: null,
              focusStartedAt: null,
              accumulatedFocusSeconds: 0,
            };
            studyRoomRuntimeMap.set(roomCode, state);
          } else {
            // Đồng bộ các cài đặt mới nhất từ DB
            state.settings.hostUserId = hostUserId;
            state.settings.maxMembers = maxMem;
            state.settings.maxMediaSlots = Math.max(2, Math.min(6, Number(roomRow.max_media_slots || 6)));
            state.settings.roomMode =
              String(roomRow.room_mode) === 'OPEN_DISCUSSION'
                ? 'OPEN_DISCUSSION'
                : 'STRICT_FOCUS';
            state.settings.allowCamera = Boolean(roomRow.allow_camera ?? true);
            state.settings.allowMic = Boolean(roomRow.allow_mic ?? true);
            state.settings.allowAnonymous = Boolean(roomRow.allow_anonymous ?? true);
            state.settings.autoMuteInFocus = Boolean(roomRow.auto_mute_in_focus ?? true);
            state.settings.allowBreakGames = Boolean(roomRow.allow_break_games ?? true);
            state.settings.isLocked = Boolean(roomRow.is_locked ?? false);
            state.settings.requireHostApproval = Boolean(roomRow.require_host_approval ?? false);
          }

          // Nếu có người vào lại phòng -> xóa mốc last_empty_at
          await pool.query(
            `UPDATE study_rooms SET last_empty_at = NULL WHERE id = ? AND last_empty_at IS NOT NULL`,
            [roomId]
          );

          // Nếu Host quay lại trước 45s -> hủy timer tự động bàn giao Host
          if (memberRole === 'HOST') {
            const pending = hostTransferTimers.get(roomCode);
            if (pending) {
              clearTimeout(pending);
              hostTransferTimers.delete(roomCode);
            }
          }

          joinedMemberId = memberId;
          (socket.data as { activeRoomCode?: string }).activeRoomCode = roomCode;
          await socket.join(roomCode);

          const presence = getRoomPresenceMap(roomCode);
          // Nếu cùng userId kết nối lại bằng socket mới trong khi socket cũ bị zombie (đã đứt) -> dọn sạch socket chết
          for (const [oldSid, oldEntry] of Array.from(presence.entries())) {
            if (oldSid !== socket.id && !studyRoomNs.sockets.has(oldSid)) {
              presence.delete(oldSid);
              studyRoomNs.to(roomCode).emit('webrtc:peer_left', {
                roomCode,
                socketId: oldSid,
                memberId: oldEntry.memberId,
              });
            }
          }

          const prevByMember = Array.from(presence.values()).find((x) => x.memberId === memberId);
          memberJoinSeq += 1;
          presence.set(socket.id, {
            socketId: socket.id,
            memberId,
            userId: authUserId,
            memberRole,
            isAnonymous,
            displayName,
            fullName: realName,
            schoolName: uRow.official_school_name
              ? String(uRow.official_school_name)
              : uRow.school_name
                ? String(uRow.school_name)
                : null,
            className: uRow.class_name ? String(uRow.class_name) : null,
            avatarJson: parseAvatarJson(uRow.avatar_json),
            checklist: prevByMember?.checklist ?? parseChecklistJson(memberRow.checklist_json),
            peerVerifiedCount:
              prevByMember?.peerVerifiedCount ?? Number(memberRow.peer_verified_count || 0),
            focusedMinutes: Number(memberRow.focused_minutes || 0),
            joinedAt: new Date().toISOString(),
            joinedOrder: prevByMember?.joinedOrder ?? memberJoinSeq,
            camOn: false,
            micOn: false,
            speaking: false,
            deskMode: false,
            blurOn: false,
          });

          const safeState = serializeStudyRoomRuntimeForBroadcast(state);
          const isHostNow =
            memberRole === 'HOST' ||
            authUserId === hostUserId ||
            joinedUserRole === 'SUPER_ADMIN' ||
            joinedUserRole === 'SCHOOL_ADMIN';
          const joinedPayload = {
            ok: true,
            roomCode,
            mySocketId: socket.id,
            myMemberId: memberId,
            myMemberRole: memberRole,
            myIsAnonymous: isAnonymous,
            myDisplayName: displayName,
            members: safeState.membersList,
            state: safeState,
            pendingKnocks: isHostNow ? getPendingKnocksList(roomCode) : [],
          };
          socket.emit('room:joined', joinedPayload);
          ack?.(joinedPayload);
          broadcastStudyRoomState(roomCode);
          emitLobbyRoomsChanged(roomCode, 'MEMBER_JOINED');
        } catch (err) {
          console.error('[study-room] room:join error:', err);
          const errObj = { ok: false, code: 'SERVER_ERROR', error: 'Không thể kết nối phòng học lúc này.' };
          socket.emit('room:error', errObj);
          ack?.(errObj);
        }
      }
    );

    // ------------------------------------------------------------------------
    // POMODORO SYNC (với Auto-Mute in Focus & Focus duration tracking)
    // ------------------------------------------------------------------------
    socket.on(
      'pomodoro:start',
      (payload: { roomCode?: string; secondsLeft?: number }) => {
        const roomCode = getActiveRoomCode(payload?.roomCode);
        if (!roomCode) return;
        const state = studyRoomRuntimeMap.get(roomCode);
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
        if (state.phase === 'WORK' && !state.focusStartedAt) {
          state.focusStartedAt = now;
        }

        // Tự động tắt mic toàn phòng khi bắt đầu pha Tập trung (STRICT_FOCUS hoặc auto_mute_in_focus)
        if (
          state.phase === 'WORK' &&
          (state.settings.roomMode === 'STRICT_FOCUS' || state.settings.autoMuteInFocus)
        ) {
          const presence = liveRoomPresence.get(roomCode);
          if (presence) {
            for (const m of presence.values()) {
              if (m.micOn) {
                m.micOn = false;
                m.speaking = false;
                studyRoomNs.to(m.socketId).emit('media:force_muted', {
                  muteMic: true,
                  muteCam: false,
                  reason:
                    'Mic tự khóa trong pha Tập trung nghiêm túc — sẽ tự mở khi tới giờ giải lao.',
                });
              }
            }
          }
          // Nếu đang ở STRICT_FOCUS và có Mini-game mở -> dừng ngay
          if (
            state.settings.roomMode === 'STRICT_FOCUS' &&
            activeMiniGameManager?.hasActiveGame(roomCode)
          ) {
            void activeMiniGameManager.stopGame(roomCode);
          }
          broadcastStudyRoomState(roomCode);
        }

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
      (payload: { roomCode?: string; secondsLeft?: number }) => {
        const roomCode = getActiveRoomCode(payload?.roomCode);
        if (!roomCode) return;
        const state = studyRoomRuntimeMap.get(roomCode);
        if (!state) return;

        const now = Date.now();
        if (state.phase === 'WORK' && state.isRunning && state.focusStartedAt) {
          state.accumulatedFocusSeconds += Math.max(
            0,
            Math.floor((now - state.focusStartedAt) / 1000)
          );
          state.focusStartedAt = null;
        }

        const remaining =
          typeof payload?.secondsLeft === 'number' && payload.secondsLeft >= 0
            ? payload.secondsLeft
            : computeLiveSecondsLeft(state);

        state.isRunning = false;
        state.secondsLeft = remaining;
        state.serverTimestamp = now;
        state.endsAt = null;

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
      (payload: { roomCode?: string; phase?: 'WORK' | 'BREAK' }) => {
        const roomCode = getActiveRoomCode(payload?.roomCode);
        if (!roomCode) return;
        const state = studyRoomRuntimeMap.get(roomCode);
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
        state.focusStartedAt = null;
        if (nextPhase === 'WORK') {
          state.accumulatedFocusSeconds = 0;
        }

        // Nếu chuyển sang pha WORK ở chế độ STRICT_FOCUS -> dừng Mini-game nếu còn đang mở
        if (
          nextPhase === 'WORK' &&
          state.settings.roomMode === 'STRICT_FOCUS' &&
          activeMiniGameManager?.hasActiveGame(roomCode)
        ) {
          void activeMiniGameManager.stopGame(roomCode);
        }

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
        broadcastStudyRoomState(roomCode);
      }
    );

    // ------------------------------------------------------------------------
    // WEBRTC MESH P2P SIGNALING THEO SOCKET ID & TRẦN 6 SLOT MEDIA
    // ------------------------------------------------------------------------
    socket.on(
      'media:request_slot',
      (
        payload: { wantCam?: boolean; wantMic?: boolean },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const activeCode = getActiveRoomCode();
        const state = activeCode ? studyRoomRuntimeMap.get(activeCode) : undefined;
        const member = activeCode ? getMyPresence(activeCode) : undefined;
        if (!activeCode || !state || !member) {
          ack?.({ ok: false, code: 'NOT_IN_ROOM', error: 'Bạn chưa kết nối vào phòng học.' });
          return;
        }

        const wantCam = Boolean(payload?.wantCam);
        const wantMic = Boolean(payload?.wantMic);

        // Khóa cứng Camera khi đang ở chế độ Ẩn danh
        if (wantCam && member.isAnonymous) {
          const errObj = {
            ok: false,
            code: 'ANONYMOUS_CAMERA_BLOCKED',
            error:
              'Chế độ Ẩn danh không cho phép bật Camera để bảo vệ danh tính. Bạn chỉ có thể dùng Mic dạng Push-to-Talk.',
          };
          socket.emit('media:slot_denied', errObj);
          ack?.(errObj);
          return;
        }

        if (wantCam && !state.settings.allowCamera) {
          const errObj = {
            ok: false,
            code: 'CAMERA_DISABLED',
            error: 'Chủ phòng hiện đang tắt quyền bật Camera trong phòng này.',
          };
          socket.emit('media:slot_denied', errObj);
          ack?.(errObj);
          return;
        }

        if (wantMic && !state.settings.allowMic) {
          const errObj = {
            ok: false,
            code: 'MIC_DISABLED',
            error: 'Chủ phòng hiện đang tắt quyền bật Mic trong phòng này.',
          };
          socket.emit('media:slot_denied', errObj);
          ack?.(errObj);
          return;
        }

        if (
          wantMic &&
          state.phase === 'WORK' &&
          state.isRunning &&
          (state.settings.roomMode === 'STRICT_FOCUS' || state.settings.autoMuteInFocus)
        ) {
          const errObj = {
            ok: false,
            code: 'MIC_LOCKED_IN_FOCUS',
            error: 'Mic tự khóa trong pha Tập trung nghiêm túc — sẽ tự mở khi tới giờ giải lao.',
          };
          socket.emit('media:slot_denied', errObj);
          ack?.(errObj);
          return;
        }

        const maxSlots = Math.min(6, Math.max(2, state.settings.maxMediaSlots || 6));
        const otherActiveMedia = countActiveMediaMembers(activeCode, member.userId);
        if ((wantCam || wantMic) && otherActiveMedia >= maxSlots) {
          const errObj = {
            ok: false,
            code: 'MEDIA_SLOTS_FULL',
            error: `Phòng đã đạt trần ${maxSlots}/${maxSlots} slot Camera/Mic đồng thời. Vui lòng đợi một bạn tắt Cam/Mic.`,
            maxSlots,
          };
          socket.emit('media:slot_denied', errObj);
          ack?.(errObj);
          return;
        }

        member.camOn = wantCam;
        member.micOn = wantMic;
        if (!wantMic) member.speaking = false;

        const okRes = {
          ok: true,
          socketId: socket.id,
          memberId: member.memberId,
          camOn: member.camOn,
          micOn: member.micOn,
          pushToTalkRequired: member.isAnonymous,
          activeMediaCount: countActiveMediaMembers(activeCode),
          maxMediaSlots: maxSlots,
        };
        socket.emit('media:slot_granted', okRes);
        ack?.(okRes);

        studyRoomNs.to(activeCode).emit('media:member_state', {
          roomCode: activeCode,
          socketId: socket.id,
          memberId: member.memberId,
          camOn: member.camOn,
          micOn: member.micOn,
          speaking: member.speaking,
          deskMode: member.deskMode,
          blurOn: member.blurOn,
        });
        broadcastStudyRoomState(activeCode);
      }
    );

    socket.on(
      'media:state_change',
      (
        payload: {
          camOn?: boolean;
          micOn?: boolean;
          speaking?: boolean;
          deskMode?: boolean;
          blurOn?: boolean;
        },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const activeCode = getActiveRoomCode();
        const state = activeCode ? studyRoomRuntimeMap.get(activeCode) : undefined;
        const member = activeCode ? getMyPresence(activeCode) : undefined;
        if (!activeCode || !state || !member) {
          ack?.({ ok: false, code: 'NOT_IN_ROOM', error: 'Bạn chưa kết nối phòng học.' });
          return;
        }

        let nextCam = payload?.camOn !== undefined ? Boolean(payload.camOn) : member.camOn;
        let nextMic = payload?.micOn !== undefined ? Boolean(payload.micOn) : member.micOn;

        // Cưỡng chế quy tắc an toàn ở máy chủ
        if (member.isAnonymous || !state.settings.allowCamera) nextCam = false;
        if (
          !state.settings.allowMic ||
          (state.phase === 'WORK' &&
            state.isRunning &&
            (state.settings.roomMode === 'STRICT_FOCUS' || state.settings.autoMuteInFocus))
        ) {
          nextMic = false;
        }

        const maxSlots = Math.min(6, Math.max(2, state.settings.maxMediaSlots || 6));
        if ((nextCam || nextMic) && !member.camOn && !member.micOn) {
          if (countActiveMediaMembers(activeCode, member.userId) >= maxSlots) {
            nextCam = false;
            nextMic = false;
          }
        }

        const prevCam = member.camOn;
        const prevMic = member.micOn;
        const prevDesk = member.deskMode;
        const prevBlur = member.blurOn;

        member.camOn = nextCam;
        member.micOn = nextMic;
        member.speaking =
          nextMic && payload?.speaking !== undefined ? Boolean(payload.speaking) : false;
        if (payload?.deskMode !== undefined) member.deskMode = Boolean(payload.deskMode);
        if (payload?.blurOn !== undefined) member.blurOn = Boolean(payload.blurOn);

        studyRoomNs.to(activeCode).emit('media:member_state', {
          roomCode: activeCode,
          socketId: socket.id,
          memberId: member.memberId,
          camOn: member.camOn,
          micOn: member.micOn,
          speaking: member.speaking,
          deskMode: member.deskMode,
          blurOn: member.blurOn,
        });

        // Khi thay đổi trạng thái Cam/Mic/Desk/Blur -> broadcast room:presence_updated + room:state ngay
        if (
          prevCam !== member.camOn ||
          prevMic !== member.micOn ||
          prevDesk !== member.deskMode ||
          prevBlur !== member.blurOn
        ) {
          broadcastStudyRoomState(activeCode);
        }

        ack?.({
          ok: true,
          socketId: socket.id,
          camOn: member.camOn,
          micOn: member.micOn,
        });
      }
    );

    const resolveSameRoomTarget = (
      activeCode: string,
      targetSocketId?: string,
      targetMemberId?: number
    ): LiveRoomPresenceEntry | null => {
      const presence = liveRoomPresence.get(activeCode);
      if (!presence) return null;
      if (targetSocketId && typeof targetSocketId === 'string') {
        const direct = presence.get(targetSocketId);
        if (direct && direct.socketId !== socket.id) return direct;
        return null;
      }
      if (targetMemberId) {
        for (const entry of presence.values()) {
          if (entry.memberId === Number(targetMemberId) && entry.socketId !== socket.id) {
            return entry;
          }
        }
      }
      return null;
    };

    socket.on(
      'webrtc:offer',
      (
        payload: { targetSocketId?: string; targetMemberId?: number; sdp?: unknown },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const activeCode = getActiveRoomCode();
        const sender = activeCode ? getMyPresence(activeCode) : undefined;
        if (!activeCode || !sender || !payload?.sdp) {
          ack?.({ ok: false, error: 'Tín hiệu WebRTC Offer không hợp lệ.' });
          return;
        }
        const target = resolveSameRoomTarget(
          activeCode,
          payload.targetSocketId,
          payload.targetMemberId
        );
        if (!target) {
          ack?.({ ok: false, code: 'PEER_NOT_IN_ROOM', error: 'Peer đích không còn trong phòng.' });
          return;
        }
        studyRoomNs.to(target.socketId).emit('webrtc:offer', {
          roomCode: activeCode,
          fromSocketId: socket.id,
          fromMemberId: sender.memberId,
          sdp: payload.sdp,
        });
        ack?.({ ok: true, targetSocketId: target.socketId });
      }
    );

    socket.on(
      'webrtc:answer',
      (
        payload: { targetSocketId?: string; targetMemberId?: number; sdp?: unknown },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const activeCode = getActiveRoomCode();
        const sender = activeCode ? getMyPresence(activeCode) : undefined;
        if (!activeCode || !sender || !payload?.sdp) {
          ack?.({ ok: false, error: 'Tín hiệu WebRTC Answer không hợp lệ.' });
          return;
        }
        const target = resolveSameRoomTarget(
          activeCode,
          payload.targetSocketId,
          payload.targetMemberId
        );
        if (!target) {
          ack?.({ ok: false, code: 'PEER_NOT_IN_ROOM', error: 'Peer đích không còn trong phòng.' });
          return;
        }
        studyRoomNs.to(target.socketId).emit('webrtc:answer', {
          roomCode: activeCode,
          fromSocketId: socket.id,
          fromMemberId: sender.memberId,
          sdp: payload.sdp,
        });
        ack?.({ ok: true, targetSocketId: target.socketId });
      }
    );

    socket.on(
      'webrtc:ice-candidate',
      (
        payload: { targetSocketId?: string; targetMemberId?: number; candidate?: unknown },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const activeCode = getActiveRoomCode();
        const sender = activeCode ? getMyPresence(activeCode) : undefined;
        if (!activeCode || !sender || !payload?.candidate) {
          ack?.({ ok: false, error: 'ICE Candidate không hợp lệ.' });
          return;
        }
        const target = resolveSameRoomTarget(
          activeCode,
          payload.targetSocketId,
          payload.targetMemberId
        );
        if (!target) {
          ack?.({ ok: false, code: 'PEER_NOT_IN_ROOM', error: 'Peer đích không còn trong phòng.' });
          return;
        }
        studyRoomNs.to(target.socketId).emit('webrtc:ice-candidate', {
          roomCode: activeCode,
          fromSocketId: socket.id,
          fromMemberId: sender.memberId,
          candidate: payload.candidate,
        });
        ack?.({ ok: true, targetSocketId: target.socketId });
      }
    );

    // Chủ phòng tắt Mic/Cam từ xa của thành viên
    socket.on(
      'host:force_mute',
      (
        payload: { target_member_id?: number; target_socket_id?: string; mute_cam?: boolean },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const activeCode = getActiveRoomCode();
        const state = activeCode ? studyRoomRuntimeMap.get(activeCode) : undefined;
        const caller = activeCode ? getMyPresence(activeCode) : undefined;
        const presence = activeCode ? liveRoomPresence.get(activeCode) : undefined;
        if (!activeCode || !state || !caller || !presence) {
          ack?.({ ok: false, error: 'Chưa kết nối phòng học.' });
          return;
        }
        const isHostOrAdmin =
          caller.memberRole === 'HOST' ||
          state.settings.hostUserId === authUserId ||
          joinedUserRole === 'SUPER_ADMIN' ||
          joinedUserRole === 'SCHOOL_ADMIN';
        if (!isHostOrAdmin) {
          ack?.({ ok: false, error: 'Chỉ Chủ phòng mới có quyền tắt Mic/Cam từ xa.' });
          return;
        }

        const targetId = Number(payload?.target_member_id || 0);
        const targetSid = payload?.target_socket_id ? String(payload.target_socket_id) : '';
        const targets = Array.from(presence.values()).filter(
          (m) => (targetSid && m.socketId === targetSid) || (targetId > 0 && m.memberId === targetId)
        );
        if (targets.length === 0) {
          ack?.({ ok: false, error: 'Thành viên mục tiêu hiện không trực tuyến.' });
          return;
        }

        const muteCam = Boolean(payload?.mute_cam);
        for (const target of targets) {
          target.micOn = false;
          target.speaking = false;
          if (muteCam) target.camOn = false;

          studyRoomNs.to(target.socketId).emit('media:force_muted', {
            muteMic: true,
            muteCam,
            byHostName: caller.displayName,
            reason: 'HOST_FORCE_MUTE',
          });

          studyRoomNs.to(activeCode).emit('media:member_state', {
            roomCode: activeCode,
            socketId: target.socketId,
            memberId: target.memberId,
            camOn: target.camOn,
            micOn: target.micOn,
            speaking: false,
            deskMode: target.deskMode,
            blurOn: target.blurOn,
          });
        }

        broadcastStudyRoomState(activeCode);
        ack?.({ ok: true, targetMemberId: targets[0].memberId, muteCam });
      }
    );

    // ------------------------------------------------------------------------
    // PEER CHECKLIST & SAFE CHAT (Ẩn danh an toàn + Masked-Phone Proxy)
    // ------------------------------------------------------------------------
    socket.on(
      'checklist:update',
      (payload: {
        roomCode?: string;
        checklist?: Array<{ task: string; done: boolean }>;
      }) => {
        const roomCode = getActiveRoomCode(payload?.roomCode);
        if (!roomCode || !Array.isArray(payload?.checklist)) return;
        const state = studyRoomRuntimeMap.get(roomCode);
        const presence = liveRoomPresence.get(roomCode);
        const member = presence?.get(socket.id);
        if (!state || !presence || !member) return;

        // Cập nhật checklist cho tất cả socket của member này
        for (const m of presence.values()) {
          if (m.memberId === member.memberId) {
            m.checklist = payload.checklist;
          }
        }
        const safe = serializeStudyRoomRuntimeForBroadcast(state);
        studyRoomNs.to(roomCode).emit('checklist:updated', {
          roomCode,
          memberId: member.memberId,
          members: safe.members,
          membersList: safe.membersList,
        });
      }
    );

    socket.on(
      'checklist:peer_verify',
      (payload: { roomCode?: string; targetMemberId?: number; targetUserId?: number }) => {
        const roomCode = getActiveRoomCode(payload?.roomCode);
        if (!roomCode) return;
        const state = studyRoomRuntimeMap.get(roomCode);
        const presence = liveRoomPresence.get(roomCode);
        const caller = presence?.get(socket.id);
        if (!state || !presence || !caller) return;

        let targetMemberId: number | null = null;
        for (const m of presence.values()) {
          if (payload?.targetMemberId && m.memberId === Number(payload.targetMemberId)) {
            targetMemberId = m.memberId;
            break;
          }
          if (payload?.targetUserId && m.userId === Number(payload.targetUserId)) {
            targetMemberId = m.memberId;
            break;
          }
        }
        if (!targetMemberId || targetMemberId === caller.memberId) return;

        for (const m of presence.values()) {
          if (m.memberId === targetMemberId) {
            m.peerVerifiedCount += 1;
          }
        }
        const safe = serializeStudyRoomRuntimeForBroadcast(state);
        studyRoomNs.to(roomCode).emit('checklist:updated', {
          roomCode,
          verifiedMemberId: targetMemberId,
          members: safe.members,
          membersList: safe.membersList,
        });
      }
    );

    // Quick Safe Chat (chặn SĐT/Zalo/link ngoài + ẩn danh chuẩn)
    socket.on(
      'room:chat',
      (
        payload: { roomCode?: string; content?: string },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const roomCode = getActiveRoomCode(payload?.roomCode);
        const raw = (payload?.content || '').trim();
        const caller = roomCode ? getMyPresence(roomCode) : undefined;
        if (!roomCode || !raw || !caller) {
          ack?.({ ok: false, error: 'Không thể gửi tin nhắn lúc này.' });
          return;
        }

        const { content_sanitized, blocked_pii } = sanitizeMaskedMessage(raw.slice(0, 500));
        const msg = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          memberId: caller.memberId,
          displayName: caller.displayName,
          isAnonymous: caller.isAnonymous,
          // Giữ tương thích trường fullName cho UI nhưng khi ẩn danh CHỈ chứa biệt danh!
          fullName: caller.displayName,
          content_sanitized,
          blocked_pii,
          createdAt: new Date().toISOString(),
        };
        studyRoomNs.to(roomCode).emit('room:chat_message', msg);
        ack?.({ ok: true, message: msg });
      }
    );

    // ------------------------------------------------------------------------
    // 4 MINI-GAME HỌC THUẬT (RAM State Machine)
    // ------------------------------------------------------------------------
    socket.on(
      'game:start',
      async (
        payload: {
          type?: MiniGameType;
          gradeLevel?: number;
          subjectGradeId?: number;
          termSubMode?: 'HINTS' | 'WORD_CHAIN';
          deckId?: string | number;
        },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const activeCode = getActiveRoomCode();
        const state = activeCode ? studyRoomRuntimeMap.get(activeCode) : undefined;
        const caller = activeCode ? getMyPresence(activeCode) : undefined;
        if (!activeCode || !state || !caller || !activeMiniGameManager) {
          ack?.({ ok: false, error: 'Bạn chưa kết nối vào phòng học.' });
          return;
        }

        const isHostOrAdmin =
          caller.memberRole === 'HOST' ||
          state.settings.hostUserId === authUserId ||
          joinedUserRole === 'SUPER_ADMIN' ||
          joinedUserRole === 'SCHOOL_ADMIN';
        if (!isHostOrAdmin) {
          ack?.({ ok: false, error: 'Chỉ Chủ phòng mới có thể bắt đầu Mini-game.' });
          return;
        }
        if (!state.settings.allowBreakGames) {
          ack?.({ ok: false, error: 'Phòng học hiện đang tắt tính năng Mini-game.' });
          return;
        }
        const unlocked =
          state.phase === 'BREAK' || state.settings.roomMode === 'OPEN_DISCUSSION';
        if (!unlocked) {
          ack?.({
            ok: false,
            code: 'GAMES_LOCKED_IN_FOCUS',
            error:
              'Mini-game chỉ mở khi đến giờ giải lao Pomodoro (BREAK) hoặc khi phòng ở chế độ Thảo luận mở.',
          });
          return;
        }

        const gameType = payload?.type;
        if (
          !gameType ||
          !['QUIZ_SPRINT', 'TERM_GUESS', 'REVERSE_PROOF_60S', 'FLASHCARD_RACE'].includes(gameType)
        ) {
          ack?.({ ok: false, error: 'Vui lòng chọn 1 trong 4 Mini-game hợp lệ.' });
          return;
        }

        const res = await activeMiniGameManager.startGame(
          activeCode,
          caller.memberId,
          gameType,
          {
            gradeLevel: payload.gradeLevel,
            subjectGradeId: payload.subjectGradeId,
            termSubMode: payload.termSubMode,
            deckId: payload.deckId,
            hostUserId: authUserId,
          }
        );
        ack?.(res);
      }
    );

    socket.on(
      'game:action',
      async (
        payload: { action?: string; [key: string]: unknown },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const activeCode = getActiveRoomCode();
        const state = activeCode ? studyRoomRuntimeMap.get(activeCode) : undefined;
        const caller = activeCode ? getMyPresence(activeCode) : undefined;
        if (!activeCode || !state || !caller || !activeMiniGameManager) {
          ack?.({ ok: false, error: 'Chưa kết nối phòng học.' });
          return;
        }
        const isHostOrAdmin =
          caller.memberRole === 'HOST' ||
          state.settings.hostUserId === authUserId ||
          joinedUserRole === 'SUPER_ADMIN' ||
          joinedUserRole === 'SCHOOL_ADMIN';

        const res = await activeMiniGameManager.handleAction(
          activeCode,
          {
            memberId: caller.memberId,
            userId: caller.userId,
            displayName: caller.displayName,
            isAnonymous: caller.isAnonymous,
            avatarJson: caller.avatarJson,
          },
          isHostOrAdmin,
          payload || {}
        );
        ack?.(res);
      }
    );

    socket.on(
      'game:stop',
      async (arg1?: unknown, arg2?: (res: Record<string, unknown>) => void) => {
        const ack =
          typeof arg1 === 'function'
            ? (arg1 as (res: Record<string, unknown>) => void)
            : typeof arg2 === 'function'
              ? arg2
              : undefined;
        const activeCode = getActiveRoomCode();
        const state = activeCode ? studyRoomRuntimeMap.get(activeCode) : undefined;
        const caller = activeCode ? getMyPresence(activeCode) : undefined;
        if (!activeCode || !state || !caller || !activeMiniGameManager) {
          ack?.({ ok: false, error: 'Chưa kết nối phòng học.' });
          return;
        }
        const isHostOrAdmin =
          caller.memberRole === 'HOST' ||
          state.settings.hostUserId === authUserId ||
          joinedUserRole === 'SUPER_ADMIN' ||
          joinedUserRole === 'SCHOOL_ADMIN';
        if (!isHostOrAdmin) {
          ack?.({ ok: false, error: 'Chỉ Chủ phòng mới có thể dừng Mini-game.' });
          return;
        }
        await activeMiniGameManager.stopGame(activeCode);
        ack?.({ ok: true });
      }
    );

    // ------------------------------------------------------------------------
    // PHÒNG CHỜ GÕ CỬA CHỜ CHỦ PHÒNG DUYỆT (WAITING ROOM)
    // ------------------------------------------------------------------------
    let knockingRoomCode: string | null = null;

    socket.on(
      'room:knock',
      async (
        payload: { roomCode?: string; joinAnonymous?: boolean },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        if (!payload?.roomCode || !authUserId) {
          ack?.({ ok: false, error: 'Thiếu mã phòng hoặc phiên đăng nhập.' });
          return;
        }
        const roomCode = payload.roomCode.trim().toUpperCase();
        try {
          const [roomRows] = await pool.query<RowDataPacket[]>(
            `SELECT id, host_id, max_members, is_locked, status, require_host_approval, allow_anonymous
             FROM study_rooms WHERE UPPER(room_code) = ? LIMIT 1`,
            [roomCode]
          );
          if (roomRows.length === 0 || String(roomRows[0].status) !== 'ACTIVE') {
            ack?.({ ok: false, code: 'ROOM_CLOSED', error: 'Phòng học không tồn tại hoặc đã đóng.' });
            return;
          }
          const roomRow = roomRows[0];
          const roomId = Number(roomRow.id);

          const [banRows] = await pool.query<RowDataPacket[]>(
            `SELECT is_banned FROM study_room_members WHERE room_id = ? AND user_id = ? LIMIT 1`,
            [roomId, authUserId]
          );
          if (banRows.length > 0 && Boolean(banRows[0].is_banned)) {
            ack?.({ ok: false, code: 'ROOM_BANNED', error: 'Bạn đã bị chặn vào phòng học này.' });
            return;
          }
          if (Boolean(roomRow.is_locked)) {
            ack?.({ ok: false, code: 'ROOM_LOCKED', error: 'Chủ phòng hiện đang khóa phòng.' });
            return;
          }

          const [uRows] = await pool.query<RowDataPacket[]>(
            `SELECT u.full_name, sp.avatar_json
             FROM users u
             LEFT JOIN student_profiles sp ON sp.user_id = u.id
             WHERE u.id = ? LIMIT 1`,
            [authUserId]
          );
          const fullName = String(uRows[0]?.full_name || 'Thành viên KIOSTUDY');
          const avatarJson = parseAvatarJson(uRows[0]?.avatar_json);
          const wantAnon = Boolean(payload.joinAnonymous && Boolean(roomRow.allow_anonymous ?? true));

          if (!roomKnocksMap.has(roomCode)) {
            roomKnocksMap.set(roomCode, new Map());
          }
          const entry: PendingKnockEntry = {
            userId: authUserId,
            socketId: socket.id,
            fullName,
            avatarJson,
            joinAnonymous: wantAnon,
            requestedAt: new Date().toISOString(),
          };
          roomKnocksMap.get(roomCode)!.set(authUserId, entry);
          knockingRoomCode = roomCode;

          // Thông báo trực tiếp tới Chủ phòng đang online trong phòng
          const state = studyRoomRuntimeMap.get(roomCode);
          const presence = liveRoomPresence.get(roomCode);
          if (state && presence) {
            for (const m of presence.values()) {
              if (m.memberRole === 'HOST' || m.userId === state.settings.hostUserId) {
                studyRoomNs.to(m.socketId).emit('room:knock_request', {
                  roomCode,
                  user_id: entry.userId,
                  full_name: entry.fullName,
                  avatar_json: entry.avatarJson,
                  join_anonymous: entry.joinAnonymous,
                  requested_at: entry.requestedAt,
                });
              }
            }
            notifyHostsOfKnocks(roomCode);
          }

          ack?.({
            ok: true,
            status: 'WAITING_APPROVAL',
            message: 'Đã gõ cửa phòng học — đang chờ Chủ phòng duyệt vào...',
          });
        } catch (err) {
          console.error('[study-room] room:knock error:', err);
          ack?.({ ok: false, error: 'Không thể gửi yêu cầu gõ cửa lúc này.' });
        }
      }
    );

    socket.on(
      'host:respond_knock',
      async (
        payload: { roomCode?: string; user_id?: number; approve?: boolean },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const activeCode = getActiveRoomCode(payload?.roomCode);
        const targetUserId = Number(payload?.user_id || 0);
        if (!activeCode || !targetUserId || !joinedMemberId) {
          ack?.({ ok: false, error: 'Thông tin duyệt gõ cửa không hợp lệ.' });
          return;
        }

        const state = studyRoomRuntimeMap.get(activeCode);
        const caller = getMyPresence(activeCode);
        if (!state || !caller) {
          ack?.({ ok: false, error: 'Không tìm thấy trạng thái phòng học.' });
          return;
        }
        const isHostOrAdmin =
          caller.memberRole === 'HOST' ||
          state.settings.hostUserId === authUserId ||
          joinedUserRole === 'SUPER_ADMIN' ||
          joinedUserRole === 'SCHOOL_ADMIN';
        if (!isHostOrAdmin) {
          ack?.({ ok: false, error: 'Chỉ Chủ phòng mới có quyền duyệt người vào phòng.' });
          return;
        }

        const knocks = roomKnocksMap.get(activeCode);
        const knock = knocks?.get(targetUserId);
        if (knocks) {
          knocks.delete(targetUserId);
        }
        notifyHostsOfKnocks(activeCode);

        const approve = Boolean(payload?.approve);
        if (!approve) {
          if (knock) {
            studyRoomNs.to(knock.socketId).emit('room:knock_rejected', {
              roomCode: activeCode,
              reason: 'Chủ phòng đã từ chối yêu cầu vào phòng.',
            });
          }
          ack?.({ ok: true, approved: false });
          return;
        }

        try {
          const roomId = state.settings.roomId;
          // Kiểm tra trần sĩ số theo người đang ONLINE thật
          const liveUsers = getLiveRoomUserIds(activeCode);
          if (!liveUsers.has(targetUserId) && liveUsers.size >= state.settings.maxMembers) {
            if (knock) {
              studyRoomNs.to(knock.socketId).emit('room:knock_rejected', {
                roomCode: activeCode,
                reason: `Phòng đã đủ sĩ số (${state.settings.maxMembers}/${state.settings.maxMembers}).`,
              });
            }
            ack?.({ ok: false, error: 'Phòng đã đủ sĩ số tối đa.' });
            return;
          }

          let alias: string | null = null;
          const wantAnon = Boolean(knock?.joinAnonymous && state.settings.allowAnonymous);
          if (wantAnon) {
            const [aliasRows] = await pool.query<RowDataPacket[]>(
              `SELECT anonymous_alias FROM study_room_members
               WHERE room_id = ? AND anonymous_alias IS NOT NULL`,
              [roomId]
            );
            alias = generateAnonymousAlias(new Set(aliasRows.map((a) => String(a.anonymous_alias))));
          }

          await pool.query(
            `INSERT INTO study_room_members
               (room_id, user_id, member_role, is_anonymous, anonymous_alias, checklist_json, peer_verified_count, focused_minutes)
             VALUES (?, ?, 'MEMBER', ?, ?, '[]', 0, 0)
             ON DUPLICATE KEY UPDATE kicked_at = NULL, is_anonymous = VALUES(is_anonymous), anonymous_alias = COALESCE(anonymous_alias, VALUES(anonymous_alias))`,
            [roomId, targetUserId, wantAnon, alias]
          );
          await pool.query(`UPDATE study_rooms SET last_empty_at = NULL WHERE id = ?`, [roomId]);

          if (knock) {
            studyRoomNs.to(knock.socketId).emit('room:knock_approved', {
              roomCode: activeCode,
              is_anonymous: wantAnon,
              anonymous_alias: alias,
            });
          }

          ack?.({ ok: true, approved: true, user_id: targetUserId });
        } catch (err) {
          console.error('[study-room] host:respond_knock error:', err);
          ack?.({ ok: false, error: 'Không thể duyệt thành viên vào phòng lúc này.' });
        }
      }
    );

    socket.on('disconnect', () => {
      if (knockingRoomCode) {
        const knocks = roomKnocksMap.get(knockingRoomCode);
        if (knocks && knocks.get(authUserId)?.socketId === socket.id) {
          knocks.delete(authUserId);
          notifyHostsOfKnocks(knockingRoomCode);
        }
      }

      cleanupCurrentRoomMembership('DISCONNECT');
    });
  });

  // ==========================================================================
  // NAMESPACE 2: /quiz-arena (FFA + Đấu trường Team 1v1 / 3v3 / 5v5 + Anti-AFK + Anti Win-trading)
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

  function normalizeMatchFormat(raw: unknown): ArenaMatchFormat {
    const v = String(raw || 'FFA').toUpperCase();
    if (v === 'TEAM_1V1' || v === 'TEAM_3V3' || v === 'TEAM_5V5') return v;
    return 'FFA';
  }

  function defaultMaxPlayersForFormat(fmt: ArenaMatchFormat): number {
    if (fmt === 'TEAM_1V1') return 2;
    if (fmt === 'TEAM_3V3') return 6;
    if (fmt === 'TEAM_5V5') return 10;
    return 30;
  }

  function serializeTeams(state: ArenaRuntimeState) {
    const allPlayers = Object.values(state.players);
    const buildSide = (side: ArenaTeamSide) => {
      const team = state.teams[side];
      const members = allPlayers.filter((p) => p.teamSide === side);
      const connectedCount = members.filter((p) => p.connected).length;
      return {
        side,
        name: team.name,
        score: team.score,
        comboCount: team.comboCount,
        memberCount: members.length,
        connectedCount,
        usedSkills: { ...team.usedSkills },
        shieldActiveOnCurrentQ:
          state.status === 'LIVE' && team.activeShieldQuestionIndex === state.currentQuestionIndex,
      };
    };
    return {
      A: buildSide('A'),
      B: buildSide('B'),
    };
  }

  function buildLeaderboard(state: ArenaRuntimeState) {
    const totalQ = Math.max(1, state.questions.length);
    return Object.values(state.players)
      .sort(
        (a, b) =>
          b.score - a.score ||
          b.correctCount - a.correctCount ||
          a.totalResponseMs - b.totalResponseMs
      )
      .map((p, idx) => ({
        rank: idx + 1,
        userId: p.userId,
        fullName: p.fullName,
        teamSide: p.teamSide,
        connected: p.connected,
        arenaPoints: p.arenaPoints,
        avatar_json: p.avatarJson,
        tier: getArenaRankInfo(p.arenaPoints).tier,
        score: p.score,
        correctCount: p.correctCount,
        accuracyPct:
          state.questions.length > 0 ? Math.round((p.correctCount / totalQ) * 100) : 0,
        streak: p.streak,
        maxStreak: p.maxStreak,
      }));
  }

  function emitArenaLeaderboard(roomCode: string, state: ArenaRuntimeState) {
    const leaderboard = buildLeaderboard(state);
    quizArenaNs.to(roomCode).emit('arena:leaderboard', {
      roomCode,
      hostId: state.hostId,
      matchFormat: state.matchFormat,
      maxPlayers: state.maxPlayers,
      isRanked: state.isRanked,
      status: state.status,
      teams: serializeTeams(state),
      leaderboard,
    });
  }

  function pickTeamMvp(players: ArenaPlayerState[]): ArenaPlayerState | null {
    if (players.length === 0) return null;
    const sorted = [...players].sort(
      (a, b) =>
        b.score - a.score ||
        b.correctCount - a.correctCount ||
        a.totalResponseMs - b.totalResponseMs
    );
    return sorted[0] || null;
  }

  function tallyQuestionTeamScores(
    roomCode: string,
    state: ArenaRuntimeState,
    questionId: number
  ): {
    A: { delta: number; combo: boolean; activeCount: number };
    B: { delta: number; combo: boolean; activeCount: number };
  } | null {
    if (state.matchFormat === 'FFA') return null;
    if (state.scoredQuestions[questionId]) return null;
    state.scoredQuestions[questionId] = true;

    const result: {
      A: { delta: number; combo: boolean; activeCount: number };
      B: { delta: number; combo: boolean; activeCount: number };
    } = {
      A: { delta: 0, combo: false, activeCount: 0 },
      B: { delta: 0, combo: false, activeCount: 0 },
    };

    for (const side of ['A', 'B'] as ArenaTeamSide[]) {
      const team = state.teams[side];
      const sidePlayers = Object.values(state.players).filter((p) => p.teamSide === side);
      // Chống AFK: chỉ tính mẫu số trên những thành viên đang kết nối (hoặc đã kịp trả lời câu này)
      const activeTeammates = sidePlayers.filter(
        (p) => p.connected || Boolean(p.answeredQuestions[questionId])
      );
      if (activeTeammates.length === 0) {
        result[side] = { delta: 0, combo: false, activeCount: 0 };
        continue;
      }

      let sumPts = 0;
      let allCorrect = true;
      for (const p of activeTeammates) {
        const ans = p.answeredQuestions[questionId];
        if (ans && ans.isCorrect) {
          sumPts += ans.pointsAwarded;
        } else {
          allCorrect = false;
        }
      }

      const avgRaw = sumPts / activeTeammates.length;
      const isCombo = activeTeammates.length >= 2 && allCorrect && sumPts > 0;
      const delta = Math.round(isCombo ? avgRaw * 1.5 : avgRaw);

      team.score += delta;
      if (isCombo) {
        team.comboCount += 1;
        quizArenaNs.to(roomCode).emit('arena:team_combo', {
          roomCode,
          teamSide: side,
          teamName: team.name,
          multiplier: 1.5,
          pointsAdded: delta,
          questionId,
        });
      }

      result[side] = { delta, combo: isCombo, activeCount: activeTeammates.length };
    }

    return result;
  }

  async function finalizeArena(roomCode: string) {
    clearArenaTimer(roomCode);
    const state = arenaRuntimeCache.get(roomCode);
    if (!state || state.status === 'FINISHED') return;

    // Đảm bảo câu cuối cùng đã được cộng điểm bình quân đội (nếu finish trực tiếp)
    const lastQ = state.questions[state.currentQuestionIndex];
    if (lastQ && state.matchFormat !== 'FFA') {
      tallyQuestionTeamScores(roomCode, state, lastQ.id);
    }

    state.status = 'FINISHED';
    const isTeamMode = state.matchFormat !== 'FFA';
    const totalQuestions = Math.max(1, state.questions.length);
    const baseLeaderboard = buildLeaderboard(state);

    let winnerTeam: 'A' | 'B' | 'DRAW' | null = null;
    let mvpA: ArenaPlayerState | null = null;
    let mvpB: ArenaPlayerState | null = null;
    let rankedPointsCapped = false;
    let interSchoolBonusApplied = false;
    let interSchoolBonusSchoolId: number | null = null;

    if (isTeamMode) {
      const scoreA = state.teams.A.score;
      const scoreB = state.teams.B.score;
      winnerTeam = scoreA > scoreB ? 'A' : scoreB > scoreA ? 'B' : 'DRAW';

      const allPlayers = Object.values(state.players);
      mvpA = pickTeamMvp(allPlayers.filter((p) => p.teamSide === 'A'));
      mvpB = pickTeamMvp(allPlayers.filter((p) => p.teamSide === 'B'));

      // Chống cày Rank ảo 1v1 (Anti Win-trading): cặp 2 học sinh đấu ranked 1v1 >= 2 trận trong ngày -> chặn bơm thêm arena_points
      if (state.matchFormat === 'TEAM_1V1' && state.isRanked) {
        const realIds = allPlayers.map((p) => p.userId).filter((id) => id > 0);
        if (realIds.length === 2) {
          try {
            const [pairRows] = await pool.query<RowDataPacket[]>(
              `SELECT COUNT(DISTINCT a1.arena_id) AS pair_matches_today
               FROM quiz_attempts a1
               INNER JOIN quiz_attempts a2
                 ON a1.arena_id = a2.arena_id AND a2.student_id = ?
               INNER JOIN quiz_arenas qa ON qa.id = a1.arena_id
               WHERE a1.student_id = ?
                 AND qa.match_format = 'TEAM_1V1'
                 AND qa.is_ranked = TRUE
                 AND qa.id <> ?
                 AND DATE(a1.completed_at) = CURDATE()`,
              [realIds[1], realIds[0], state.arenaId]
            );
            if (Number(pairRows[0]?.pair_matches_today || 0) >= 2) {
              rankedPointsCapped = true;
            }
          } catch {
            // ignore
          }
        }
      }

      // Thưởng Liên trường cho 5v5 nếu đội thắng có >= 3 thành viên cùng 1 trường đã VERIFIED
      if (state.matchFormat === 'TEAM_5V5' && (winnerTeam === 'A' || winnerTeam === 'B')) {
        const winners = allPlayers.filter((p) => p.teamSide === winnerTeam);
        const schoolCounter = new Map<number, number>();
        for (const w of winners) {
          if (w.schoolVerified && w.schoolId) {
            schoolCounter.set(w.schoolId, (schoolCounter.get(w.schoolId) || 0) + 1);
          }
        }
        for (const [schId, cnt] of schoolCounter.entries()) {
          if (cnt >= 3) {
            interSchoolBonusApplied = true;
            interSchoolBonusSchoolId = schId;
            break;
          }
        }
      }
    }

    const enrichedLeaderboard: Array<{
      rank: number;
      userId: number;
      fullName: string;
      teamSide: ArenaTeamSide | null;
      isMvp: boolean;
      accuracyPct: number;
      score: number;
      correctCount: number;
      streak: number;
      maxStreak: number;
      xpEarned: number;
      arenaPointsAdded: number;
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
      await pool.query(
        `UPDATE quiz_arenas
         SET status = 'FINISHED',
             winner_team = ?,
             team_a_score = ?,
             team_b_score = ?,
             inter_school_bonus_applied = ?
         WHERE id = ?`,
        [
          winnerTeam,
          isTeamMode ? state.teams.A.score : 0,
          isTeamMode ? state.teams.B.score : 0,
          interSchoolBonusApplied,
          state.arenaId,
        ]
      );

      for (const entry of baseLeaderboard) {
        const runtimePlayer = Object.values(state.players).find(
          (p) => p.userId === entry.userId && p.fullName === entry.fullName
        );
        const accuracyPct = Math.min(
          100,
          Math.max(0, Math.round((entry.correctCount / totalQuestions) * 100))
        );
        const isMvp =
          isTeamMode &&
          ((mvpA !== null && mvpA.userId === entry.userId && mvpA.teamSide === entry.teamSide) ||
            (mvpB !== null && mvpB.userId === entry.userId && mvpB.teamSide === entry.teamSide));

        const wonTeam = isTeamMode && winnerTeam !== null && winnerTeam !== 'DRAW' && entry.teamSide === winnerTeam;
        const drawTeam = isTeamMode && winnerTeam === 'DRAW';

        let xpEarned = 30 + entry.correctCount * 15 + (entry.rank === 1 ? 50 : 0);
        let arenaPointsAdded = entry.score;

        if (isTeamMode) {
          xpEarned =
            30 +
            entry.correctCount * 15 +
            (wonTeam ? 40 : drawTeam ? 20 : 10) +
            (isMvp ? 30 : 0);

          if (!state.isRanked || rankedPointsCapped) {
            arenaPointsAdded = 0;
          } else {
            const basePts = wonTeam
              ? state.matchFormat === 'TEAM_1V1'
                ? 40
                : 45
              : drawTeam
                ? 20
                : 10;
            const mvpBonusPts = isMvp ? 20 : 0;
            const interSchoolPts =
              interSchoolBonusApplied &&
              wonTeam &&
              runtimePlayer?.schoolVerified &&
              runtimePlayer.schoolId === interSchoolBonusSchoolId
                ? 25
                : 0;
            arenaPointsAdded = basePts + mvpBonusPts + interSchoolPts;
          }
        }

        let avatarJson: Record<string, number> | null = runtimePlayer?.avatarJson || null;
        let oldPoints = runtimePlayer?.arenaPoints || 0;
        let newPoints = oldPoints + arenaPointsAdded;

        if (entry.userId > 0) {
          await pool.query(
            `INSERT INTO quiz_attempts
              (arena_id, student_id, team_side, is_mvp, accuracy_pct, score, correct_count, max_streak, rank_position, xp_earned, completed_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
            [
              state.arenaId,
              entry.userId,
              entry.teamSide,
              isMvp,
              accuracyPct,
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
            avatarJson = parseAvatarJson(spRows[0].avatar_json);
            const winInc = isTeamMode ? (wonTeam ? 1 : 0) : entry.rank === 1 ? 1 : 0;
            await pool.query(
              `UPDATE student_profiles
               SET arena_points = arena_points + ?,
                   arena_matches = arena_matches + 1,
                   arena_wins = arena_wins + ?
               WHERE user_id = ?`,
              [arenaPointsAdded, winInc, entry.userId]
            );
            newPoints = oldPoints + arenaPointsAdded;
          }
        }

        const oldRankInfo = getArenaRankInfo(oldPoints);
        const newRankInfo = getArenaRankInfo(newPoints);
        const rankedUp = newRankInfo.tier.order > oldRankInfo.tier.order;

        // Đồng bộ Co-op Bonus XP +25%: chế độ Team yêu cầu có >= 1 Bạn học thân CÙNG ĐỘI; FFA yêu cầu trong phòng
        let coopBonusXp = 0;
        let coopBonusCountToday = 0;
        if (entry.userId > 0 && baseLeaderboard.length >= 2) {
          const friendIds = new Set(await getAcceptedFriendIds(entry.userId));
          const playedWithFriend = baseLeaderboard.some(
            (other) =>
              other.userId > 0 &&
              other.userId !== entry.userId &&
              friendIds.has(other.userId) &&
              (!isTeamMode || other.teamSide === entry.teamSide)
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
          isMvp,
          accuracyPct,
          xpEarned: xpEarned + coopBonusXp,
          arenaPointsAdded,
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
            const info = getArenaRankInfo(e.arenaPoints);
            return {
              ...e,
              isMvp: false,
              accuracyPct: Math.round((e.correctCount / totalQuestions) * 100),
              xpEarned: 30 + e.correctCount * 15,
              arenaPointsAdded: 0,
              avatar_json: e.avatar_json || null,
              total_arena_points: e.arenaPoints,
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
      teamSide: p.teamSide,
      isMvp: p.isMvp,
      score: p.score,
      correctCount: p.correctCount,
      xpEarned: p.xpEarned,
      avatar_json: p.avatar_json,
      total_arena_points: p.total_arena_points,
      tier: p.new_tier,
      ranked_up: p.ranked_up,
    }));

    const mvps = isTeamMode
      ? {
          A: finalLeaderboard.find((p) => p.teamSide === 'A' && p.isMvp) || null,
          B: finalLeaderboard.find((p) => p.teamSide === 'B' && p.isMvp) || null,
        }
      : null;

    const teamsSummary = serializeTeams(state);

    await store.setJson(`quiz_arena:${roomCode}`, {
      arenaId: state.arenaId,
      roomCode,
      matchFormat: state.matchFormat,
      status: 'FINISHED',
      winnerTeam,
      teams: teamsSummary,
      mvps,
      rankedPointsCapped,
      interSchoolBonusApplied,
      leaderboard: finalLeaderboard,
      podium,
    });

    quizArenaNs.to(roomCode).emit('arena:finished', {
      roomCode,
      arenaId: state.arenaId,
      matchFormat: state.matchFormat,
      winnerTeam,
      teams: teamsSummary,
      mvps,
      rankedPointsCapped,
      interSchoolBonusApplied,
      leaderboard: finalLeaderboard,
      podium,
    });
  }

  function enterIntermission(roomCode: string) {
    clearArenaTimer(roomCode);
    const state = arenaRuntimeCache.get(roomCode);
    if (!state || state.status === 'FINISHED') return;

    const currentQ = state.questions[state.currentQuestionIndex];
    const teamDeltas = currentQ ? tallyQuestionTeamScores(roomCode, state, currentQ.id) : null;

    state.status = 'INTERMISSION';
    const leaderboard = buildLeaderboard(state);
    const isLast = state.currentQuestionIndex >= state.questions.length - 1;

    quizArenaNs.to(roomCode).emit('arena:question_summary', {
      roomCode,
      matchFormat: state.matchFormat,
      questionIndex: state.currentQuestionIndex,
      totalQuestions: state.questions.length,
      correctAnswer: currentQ?.correct_answer || '',
      explanation: currentQ?.explanation || null,
      teams: serializeTeams(state),
      questionTeamDeltas: teamDeltas,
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
      matchFormat: state.matchFormat,
      questionIndex: state.currentQuestionIndex,
      totalQuestions: state.questions.length,
      durationSec: state.questionDurationSec,
      serverTimestamp: now,
      endsAt: state.questionEndsAt,
      teams: serializeTeams(state),
      question: {
        id: q.id,
        question_type: q.question_type,
        content: q.content,
        options_json: q.options_json,
        skill_tag: q.skill_tag,
        media: q.media || [],
      },
    });

    const timer = setTimeout(() => {
      enterIntermission(roomCode);
    }, state.questionDurationSec * 1000);
    arenaTimers.set(roomCode, timer);
  }

  quizArenaNs.on('connection', (socket) => {
    const authUserId = Number((socket.data as { userId?: number }).userId || 0);
    let activeArenaCode: string | null = null;
    let activePlayerKey: string | null = null;

    socket.on(
      'arena:join',
      async (
        payload: { roomCode?: string; userId?: number; fullName?: string },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        if (!payload?.roomCode) {
          ack?.({ ok: false, error: 'Thiếu mã phòng Đấu trường.' });
          return;
        }
        const roomCode = payload.roomCode.trim().toUpperCase();
        const effectiveUserId = authUserId || Number(payload.userId || 0);

        let state = arenaRuntimeCache.get(roomCode);
        if (!state) {
          const [rows] = await pool.query<RowDataPacket[]>(
            `SELECT id, exam_id, host_id, status, match_format, team_a_name, team_b_name, max_players, is_ranked
             FROM quiz_arenas
             WHERE UPPER(room_code) = ?
             LIMIT 1`,
            [roomCode]
          );
          if (rows.length === 0) {
            const err = { ok: false, error: `Không tìm thấy phòng đấu ${roomCode}.` };
            socket.emit('arena:error', err);
            ack?.(err);
            return;
          }
          const r = rows[0];
          const fmt = normalizeMatchFormat(r.match_format);
          state = {
            arenaId: Number(r.id),
            hostId: Number(r.host_id || 0),
            roomCode,
            matchFormat: fmt,
            maxPlayers: Number(r.max_players || defaultMaxPlayersForFormat(fmt)),
            isRanked: Boolean(r.is_ranked ?? true),
            status: r.status === 'LIVE' ? 'LIVE' : r.status === 'FINISHED' ? 'FINISHED' : 'WAITING',
            currentQuestionIndex: -1,
            questionStartedAt: 0,
            questionEndsAt: 0,
            questionDurationSec: 20,
            questions: [],
            players: {},
            teams: {
              A: {
                side: 'A',
                name: String(r.team_a_name || 'Đội Xanh'),
                score: 0,
                comboCount: 0,
                usedSkills: { FIFTY_FIFTY: false, SHIELD_STREAK: false },
                activeShieldQuestionIndex: null,
                eliminatedOptionsByQ: {},
              },
              B: {
                side: 'B',
                name: String(r.team_b_name || 'Đội Đỏ'),
                score: 0,
                comboCount: 0,
                usedSkills: { FIFTY_FIFTY: false, SHIELD_STREAK: false },
                activeShieldQuestionIndex: null,
                eliminatedOptionsByQ: {},
              },
            },
            scoredQuestions: {},
          };
          arenaRuntimeCache.set(roomCode, state);
        }

        const playerKey = effectiveUserId > 0 ? String(effectiveUserId) : socket.id;
        const existingPlayer = state.players[playerKey];

        if (!existingPlayer) {
          const currentCount = Object.keys(state.players).length;
          if (currentCount >= state.maxPlayers) {
            const err = {
              ok: false,
              code: 'ARENA_FULL',
              error: `Phòng đấu đã đủ sĩ số (${state.maxPlayers}/${state.maxPlayers}).`,
            };
            socket.emit('arena:error', err);
            ack?.(err);
            return;
          }

          let fullName = payload.fullName || 'Thí sinh KIOSTUDY';
          let arenaPoints = 0;
          let avatarJson: Record<string, number> | null = null;
          let schoolId: number | null = null;
          let schoolVerified = false;

          if (effectiveUserId > 0) {
            const [uRows] = await pool.query<RowDataPacket[]>(
              `SELECT u.full_name, u.school_id, u.enrollment_mode, u.school_verify_status,
                      sp.arena_points, sp.avatar_json
               FROM users u
               LEFT JOIN student_profiles sp ON sp.user_id = u.id
               WHERE u.id = ? LIMIT 1`,
              [effectiveUserId]
            );
            if (uRows.length > 0) {
              fullName = String(uRows[0].full_name || fullName);
              arenaPoints = Number(uRows[0].arena_points || 0);
              avatarJson = parseAvatarJson(uRows[0].avatar_json);
              schoolId = uRows[0].school_id ? Number(uRows[0].school_id) : null;
              schoolVerified =
                String(uRows[0].enrollment_mode || '') === 'SCHOOL' &&
                String(uRows[0].school_verify_status || '') === 'VERIFIED' &&
                Boolean(schoolId);
            }
          }

          let assignedSide: ArenaTeamSide | null = null;
          if (state.matchFormat !== 'FFA') {
            const countA = Object.values(state.players).filter((p) => p.teamSide === 'A').length;
            const countB = Object.values(state.players).filter((p) => p.teamSide === 'B').length;
            assignedSide = countA <= countB ? 'A' : 'B';
          }

          state.players[playerKey] = {
            userId: effectiveUserId,
            fullName,
            socketId: socket.id,
            connected: true,
            teamSide: assignedSide,
            arenaPoints,
            avatarJson,
            schoolId,
            schoolVerified,
            score: 0,
            correctCount: 0,
            streak: 0,
            maxStreak: 0,
            totalResponseMs: 0,
            answeredQuestions: {},
            lastPingAt: 0,
          };
        } else {
          existingPlayer.socketId = socket.id;
          existingPlayer.connected = true;
        }

        const myPlayer = state.players[playerKey];
        activeArenaCode = roomCode;
        activePlayerKey = playerKey;

        await socket.join(roomCode);
        if (myPlayer.teamSide) {
          await socket.join(`${roomCode}:TEAM:${myPlayer.teamSide}`);
        }

        emitArenaLeaderboard(roomCode, state);

        // Nếu reconnect giữa trận LIVE -> gửi lại câu hỏi hiện tại + các đáp án đã bị 50/50 loại
        if (state.status === 'LIVE' && state.currentQuestionIndex >= 0) {
          const curQ = state.questions[state.currentQuestionIndex];
          if (curQ) {
            socket.emit('arena:question', {
              roomCode,
              matchFormat: state.matchFormat,
              questionIndex: state.currentQuestionIndex,
              totalQuestions: state.questions.length,
              durationSec: state.questionDurationSec,
              serverTimestamp: Date.now(),
              endsAt: state.questionEndsAt,
              teams: serializeTeams(state),
              question: {
                id: curQ.id,
                question_type: curQ.question_type,
                content: curQ.content,
                options_json: curQ.options_json,
                skill_tag: curQ.skill_tag,
                media: curQ.media || [],
              },
            });
            if (myPlayer.teamSide) {
              const elim = state.teams[myPlayer.teamSide].eliminatedOptionsByQ[curQ.id];
              if (elim && elim.length > 0) {
                socket.emit('arena:skill_applied', {
                  skill: 'FIFTY_FIFTY',
                  teamSide: myPlayer.teamSide,
                  questionId: curQ.id,
                  eliminatedOptions: elim,
                  triggeredBy: 'Đội của bạn',
                });
              }
            }
          }
        }

        ack?.({
          ok: true,
          roomCode,
          matchFormat: state.matchFormat,
          teamSide: myPlayer.teamSide,
          hostId: state.hostId,
          teams: serializeTeams(state),
        });
      }
    );

    socket.on(
      'arena:switch_team',
      async (
        payload: { roomCode?: string; teamSide?: ArenaTeamSide },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const roomCode = (payload?.roomCode || activeArenaCode || '').trim().toUpperCase();
        const targetSide = payload?.teamSide;
        if (!roomCode || (targetSide !== 'A' && targetSide !== 'B') || !activePlayerKey) {
          ack?.({ ok: false, error: 'Thông tin đổi phe không hợp lệ.' });
          return;
        }
        const state = arenaRuntimeCache.get(roomCode);
        if (!state || state.matchFormat === 'FFA') {
          ack?.({ ok: false, error: 'Phòng đấu này không thuộc thể thức chia đội.' });
          return;
        }
        if (state.status !== 'WAITING') {
          ack?.({ ok: false, error: 'Chỉ có thể đổi phe khi đang ở sảnh chờ.' });
          return;
        }
        const player = state.players[activePlayerKey];
        if (!player) {
          ack?.({ ok: false, error: 'Bạn chưa tham gia phòng đấu này.' });
          return;
        }
        if (player.teamSide === targetSide) {
          ack?.({ ok: true, teamSide: targetSide });
          return;
        }

        const capPerTeam = Math.max(1, Math.ceil(state.maxPlayers / 2));
        const targetCount = Object.values(state.players).filter(
          (p) => p.teamSide === targetSide
        ).length;
        if (targetCount >= capPerTeam) {
          ack?.({
            ok: false,
            code: 'TEAM_FULL',
            error: `${state.teams[targetSide].name} đã đủ ${capPerTeam} thành viên.`,
          });
          return;
        }

        const oldSide = player.teamSide;
        player.teamSide = targetSide;
        if (oldSide) await socket.leave(`${roomCode}:TEAM:${oldSide}`);
        await socket.join(`${roomCode}:TEAM:${targetSide}`);

        emitArenaLeaderboard(roomCode, state);
        ack?.({ ok: true, teamSide: targetSide, teams: serializeTeams(state) });
      }
    );

    socket.on(
      'arena:auto_balance',
      async (
        payload: { roomCode?: string },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const roomCode = (payload?.roomCode || activeArenaCode || '').trim().toUpperCase();
        const state = arenaRuntimeCache.get(roomCode);
        if (!state || state.matchFormat === 'FFA' || state.status !== 'WAITING') {
          ack?.({ ok: false, error: 'Chỉ có thể cân bằng đội ở sảnh chờ thể thức Team.' });
          return;
        }
        if (authUserId !== state.hostId) {
          const [roleRows] = await pool.query<RowDataPacket[]>(
            `SELECT r.code FROM users u INNER JOIN roles r ON r.id = u.role_id WHERE u.id = ? LIMIT 1`,
            [authUserId]
          );
          if (String(roleRows[0]?.code || '') !== 'SUPER_ADMIN') {
            ack?.({ ok: false, error: 'Chỉ Chủ phòng mới có quyền tự cân bằng đội.' });
            return;
          }
        }

        // Snake-draft cân bằng tổng arena_points giữa Đội A & Đội B
        const sorted = Object.values(state.players).sort((a, b) => b.arenaPoints - a.arenaPoints);
        let sumA = 0;
        let sumB = 0;
        let cntA = 0;
        let cntB = 0;
        const capPerTeam = Math.max(1, Math.ceil(state.maxPlayers / 2));

        for (const p of sorted) {
          const oldSide = p.teamSide;
          let nextSide: ArenaTeamSide;
          if (cntA >= capPerTeam) nextSide = 'B';
          else if (cntB >= capPerTeam) nextSide = 'A';
          else if (cntA < cntB) nextSide = 'A';
          else if (cntB < cntA) nextSide = 'B';
          else nextSide = sumA <= sumB ? 'A' : 'B';

          p.teamSide = nextSide;
          if (nextSide === 'A') {
            sumA += p.arenaPoints;
            cntA += 1;
          } else {
            sumB += p.arenaPoints;
            cntB += 1;
          }

          const s = quizArenaNs.sockets.get(p.socketId);
          if (s && oldSide !== nextSide) {
            if (oldSide) await s.leave(`${roomCode}:TEAM:${oldSide}`);
            await s.join(`${roomCode}:TEAM:${nextSide}`);
          }
        }

        emitArenaLeaderboard(roomCode, state);
        quizArenaNs.to(roomCode).emit('arena:balanced', {
          roomCode,
          message: 'Chủ phòng vừa tự động cân bằng 2 đội theo điểm hạng!',
        });
        ack?.({ ok: true, teams: serializeTeams(state) });
      }
    );

    socket.on(
      'arena:start',
      async (
        payload: {
          roomCode?: string;
          questionDurationSec?: number;
          userId?: number;
          fullName?: string;
        },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        if (!payload?.roomCode) {
          ack?.({ ok: false, error: 'Thiếu mã phòng.' });
          return;
        }
        const roomCode = payload.roomCode.trim().toUpperCase();
        let state = arenaRuntimeCache.get(roomCode);

        const [arenaRows] = await pool.query<RowDataPacket[]>(
          `SELECT id, exam_id, host_id, match_format, team_a_name, team_b_name, max_players, is_ranked
           FROM quiz_arenas
           WHERE UPPER(room_code) = ?
           LIMIT 1`,
          [roomCode]
        );
        if (arenaRows.length === 0) {
          const err = { ok: false, error: `Không tìm thấy phòng ${roomCode}.` };
          socket.emit('arena:error', err);
          ack?.(err);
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
          const err = { ok: false, error: 'Bộ đề của Đấu trường chưa có câu hỏi.' };
          socket.emit('arena:error', err);
          ack?.(err);
          return;
        }

        if (!state) {
          const fmt = normalizeMatchFormat(arenaRows[0].match_format);
          state = {
            arenaId: Number(arenaRows[0].id),
            hostId: Number(arenaRows[0].host_id || 0),
            roomCode,
            matchFormat: fmt,
            maxPlayers: Number(arenaRows[0].max_players || defaultMaxPlayersForFormat(fmt)),
            isRanked: Boolean(arenaRows[0].is_ranked ?? true),
            status: 'WAITING',
            currentQuestionIndex: -1,
            questionStartedAt: 0,
            questionEndsAt: 0,
            questionDurationSec: Number(payload.questionDurationSec || 20),
            questions: [],
            players: {},
            teams: {
              A: {
                side: 'A',
                name: String(arenaRows[0].team_a_name || 'Đội Xanh'),
                score: 0,
                comboCount: 0,
                usedSkills: { FIFTY_FIFTY: false, SHIELD_STREAK: false },
                activeShieldQuestionIndex: null,
                eliminatedOptionsByQ: {},
              },
              B: {
                side: 'B',
                name: String(arenaRows[0].team_b_name || 'Đội Đỏ'),
                score: 0,
                comboCount: 0,
                usedSkills: { FIFTY_FIFTY: false, SHIELD_STREAK: false },
                activeShieldQuestionIndex: null,
                eliminatedOptionsByQ: {},
              },
            },
            scoredQuestions: {},
          };
          arenaRuntimeCache.set(roomCode, state);
        }

        // Kiểm tra điều kiện bắt đầu linh hoạt theo thể thức
        if (state.matchFormat !== 'FFA') {
          const cntA = Object.values(state.players).filter((p) => p.teamSide === 'A').length;
          const cntB = Object.values(state.players).filter((p) => p.teamSide === 'B').length;
          let errMsg: string | null = null;
          if (state.matchFormat === 'TEAM_1V1' && (cntA < 1 || cntB < 1)) {
            errMsg = 'Trận 1v1 cần đủ 2 người ở 2 phe (1 vs 1) để bắt đầu.';
          } else if (state.matchFormat === 'TEAM_3V3' && (cntA < 2 || cntB < 2)) {
            errMsg = 'Trận 3v3 cần tối thiểu 2 người mỗi phe (2v2 hoặc 3v3) để bắt đầu.';
          } else if (state.matchFormat === 'TEAM_5V5' && (cntA < 3 || cntB < 3)) {
            errMsg = 'Trận 5v5 cần tối thiểu 3 người mỗi phe (3v3 đến 5v5) để bắt đầu.';
          }
          if (errMsg) {
            socket.emit('arena:error', { ok: false, code: 'TEAM_NOT_READY', error: errMsg });
            ack?.({ ok: false, code: 'TEAM_NOT_READY', error: errMsg });
            return;
          }
        } else if (Object.keys(state.players).length === 0) {
          // FFA tự luyện tốc độ 1 người
          const effUid = authUserId || Number(payload.userId || 0);
          const pk = effUid > 0 ? String(effUid) : socket.id;
          state.players[pk] = {
            userId: effUid,
            fullName: payload.fullName || 'Thí sinh KIOSTUDY',
            socketId: socket.id,
            connected: true,
            teamSide: null,
            arenaPoints: 0,
            avatarJson: null,
            schoolId: null,
            schoolVerified: false,
            score: 0,
            correctCount: 0,
            streak: 0,
            maxStreak: 0,
            totalResponseMs: 0,
            answeredQuestions: {},
            lastPingAt: 0,
          };
        }

        // Reset trạng thái cho lượt đấu mới
        for (const p of Object.values(state.players)) {
          p.score = 0;
          p.correctCount = 0;
          p.streak = 0;
          p.maxStreak = 0;
          p.totalResponseMs = 0;
          p.answeredQuestions = {};
        }
        for (const side of ['A', 'B'] as ArenaTeamSide[]) {
          state.teams[side].score = 0;
          state.teams[side].comboCount = 0;
          state.teams[side].usedSkills = { FIFTY_FIFTY: false, SHIELD_STREAK: false };
          state.teams[side].activeShieldQuestionIndex = null;
          state.teams[side].eliminatedOptionsByQ = {};
        }
        state.scoredQuestions = {};

        const arenaMediaMap = await fetchQuestionMediaMap(qRows.map((q) => Number(q.id)));

        state.status = 'LIVE';
        state.currentQuestionIndex = -1;
        state.questionDurationSec = Math.max(
          8,
          Math.min(60, Number(payload.questionDurationSec || 20))
        );
        state.questions = qRows.map((q) => ({
          id: Number(q.id),
          question_type: String(q.question_type),
          content: String(q.content),
          options_json: q.options_json || null,
          correct_answer: String(q.correct_answer),
          explanation: q.explanation ? String(q.explanation) : null,
          skill_tag: q.skill_tag ? String(q.skill_tag) : null,
          media: arenaMediaMap.get(Number(q.id)) || [],
        }));

        await pool.query(
          `UPDATE quiz_arenas
           SET status = 'LIVE', started_at = NOW(), winner_team = NULL, team_a_score = 0, team_b_score = 0
           WHERE id = ?`,
          [state.arenaId]
        );

        ack?.({ ok: true });
        dispatchNextQuestion(roomCode);
      }
    );

    socket.on(
      'arena:use_team_skill',
      (
        payload: { roomCode?: string; skill?: ArenaTeamSkillCode },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const roomCode = (payload?.roomCode || activeArenaCode || '').trim().toUpperCase();
        const skill = payload?.skill;
        if (
          !roomCode ||
          (skill !== 'FIFTY_FIFTY' && skill !== 'SHIELD_STREAK') ||
          !activePlayerKey
        ) {
          ack?.({ ok: false, error: 'Kỹ năng đội không hợp lệ.' });
          return;
        }
        const state = arenaRuntimeCache.get(roomCode);
        if (!state || state.status !== 'LIVE' || state.matchFormat === 'FFA') {
          ack?.({ ok: false, error: 'Kỹ năng đội chỉ dùng được khi trận đấu Team đang diễn ra.' });
          return;
        }
        const player = state.players[activePlayerKey];
        if (!player || !player.teamSide) {
          ack?.({ ok: false, error: 'Bạn chưa thuộc đội nào trong trận đấu.' });
          return;
        }

        const team = state.teams[player.teamSide];
        if (team.usedSkills[skill]) {
          ack?.({
            ok: false,
            code: 'SKILL_ALREADY_USED',
            error: `Đội của bạn đã sử dụng kỹ năng ${skill === 'FIFTY_FIFTY' ? '50/50' : 'Khiên giữ chuỗi'} trong trận này rồi.`,
          });
          return;
        }

        const currentQ = state.questions[state.currentQuestionIndex];
        if (!currentQ) {
          ack?.({ ok: false, error: 'Không tìm thấy câu hỏi hiện tại.' });
          return;
        }

        if (skill === 'FIFTY_FIFTY') {
          const opts = Array.isArray(currentQ.options_json) ? currentQ.options_json : [];
          if (currentQ.question_type !== 'MCQ' || opts.length < 3) {
            ack?.({
              ok: false,
              error: 'Kỹ năng 50/50 chỉ áp dụng cho câu hỏi Trắc nghiệm nhiều phương án.',
            });
            return;
          }
          const wrongOpts = opts.filter(
            (o) => normalizeAnswer(o) !== normalizeAnswer(currentQ.correct_answer)
          );
          const shuffledWrong = [...wrongOpts].sort(() => Math.random() - 0.5);
          const eliminatedOptions = shuffledWrong.slice(0, Math.min(2, wrongOpts.length - 1 || 2));

          team.usedSkills.FIFTY_FIFTY = true;
          team.eliminatedOptionsByQ[currentQ.id] = eliminatedOptions;

          quizArenaNs.to(`${roomCode}:TEAM:${player.teamSide}`).emit('arena:skill_applied', {
            roomCode,
            skill: 'FIFTY_FIFTY',
            teamSide: player.teamSide,
            questionId: currentQ.id,
            eliminatedOptions,
            triggeredBy: player.fullName,
          });
          emitArenaLeaderboard(roomCode, state);
          ack?.({ ok: true, skill: 'FIFTY_FIFTY', eliminatedOptions });
          return;
        }

        // SHIELD_STREAK
        team.usedSkills.SHIELD_STREAK = true;
        team.activeShieldQuestionIndex = state.currentQuestionIndex;
        quizArenaNs.to(`${roomCode}:TEAM:${player.teamSide}`).emit('arena:skill_applied', {
          roomCode,
          skill: 'SHIELD_STREAK',
          teamSide: player.teamSide,
          questionIndex: state.currentQuestionIndex,
          triggeredBy: player.fullName,
        });
        emitArenaLeaderboard(roomCode, state);
        ack?.({ ok: true, skill: 'SHIELD_STREAK' });
      }
    );

    socket.on(
      'arena:team_ping',
      (
        payload: { roomCode?: string; pingCode?: ArenaTeamPingCode },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const roomCode = (payload?.roomCode || activeArenaCode || '').trim().toUpperCase();
        const pingCode = payload?.pingCode;
        if (!roomCode || !pingCode || !(pingCode in TEAM_PING_LABELS) || !activePlayerKey) {
          ack?.({ ok: false, error: 'Mã Ping cổ vũ không hợp lệ.' });
          return;
        }
        const state = arenaRuntimeCache.get(roomCode);
        if (!state || state.matchFormat === 'FFA') {
          ack?.({ ok: false, error: 'Ping đội chỉ hỗ trợ trong trận đấu Team.' });
          return;
        }
        const player = state.players[activePlayerKey];
        if (!player || !player.teamSide) {
          ack?.({ ok: false, error: 'Bạn chưa thuộc đội nào.' });
          return;
        }

        const now = Date.now();
        if (now - player.lastPingAt < 4000) {
          ack?.({
            ok: false,
            code: 'PING_RATE_LIMITED',
            error: 'Hãy đợi vài giây trước khi gửi Ping cổ vũ tiếp theo nhé!',
          });
          return;
        }
        player.lastPingAt = now;

        const pingEvent = {
          id: `${now}-${player.userId}`,
          roomCode,
          teamSide: player.teamSide,
          pingCode,
          label: TEAM_PING_LABELS[pingCode],
          fromUserId: player.userId,
          fromName: player.fullName,
          createdAt: new Date(now).toISOString(),
        };
        quizArenaNs.to(`${roomCode}:TEAM:${player.teamSide}`).emit('arena:team_ping_received', pingEvent);
        ack?.({ ok: true, ping: pingEvent });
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

        const effUid = authUserId || Number(payload.userId || 0);
        const playerKey = effUid > 0 ? String(effUid) : socket.id;
        const player = state.players[playerKey];
        if (!player || player.answeredQuestions[currentQ.id]) return;

        const responseMs = Math.max(0, Date.now() - state.questionStartedAt);
        const isCorrect =
          normalizeAnswer(payload.answer) === normalizeAnswer(currentQ.correct_answer);

        let pointsAwarded = 0;
        let shieldSavedStreak = false;

        if (isCorrect) {
          const elapsedSec = responseMs / 1000;
          const speedRatio = Math.max(0, 1 - elapsedSec / Math.max(1, state.questionDurationSec));
          const speedBonus = Math.round(speedRatio * 500);
          player.streak += 1;
          player.maxStreak = Math.max(player.maxStreak, player.streak);
          player.correctCount += 1;
          const streakBonus = Math.min(400, (player.streak - 1) * 100);
          pointsAwarded = 1000 + speedBonus + streakBonus;
          player.score += pointsAwarded;
        } else {
          const hasShield =
            state.matchFormat !== 'FFA' &&
            player.teamSide !== null &&
            state.teams[player.teamSide].activeShieldQuestionIndex === state.currentQuestionIndex;
          if (hasShield && player.streak > 0) {
            shieldSavedStreak = true;
          } else {
            player.streak = 0;
          }
        }

        player.totalResponseMs += responseMs;
        player.answeredQuestions[currentQ.id] = {
          isCorrect,
          pointsAwarded,
          responseMs,
        };

        socket.emit('arena:answer_result', {
          questionId: currentQ.id,
          isCorrect,
          pointsAwarded,
          totalScore: player.score,
          streak: player.streak,
          shieldSavedStreak,
          correctAnswer: currentQ.correct_answer,
        });

        emitArenaLeaderboard(roomCode, state);

        // Chuyển sang tổng kết ngay khi tất cả người chơi ĐANG KẾT NỐI đã trả lời xong (chống kẹt do AFK)
        const connectedPlayers = Object.values(state.players).filter((p) => p.connected);
        const allConnectedAnswered =
          connectedPlayers.length > 0 &&
          connectedPlayers.every((p) => Boolean(p.answeredQuestions[currentQ.id]));
        if (allConnectedAnswered) {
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

    socket.on('disconnect', () => {
      if (!activeArenaCode || !activePlayerKey) return;
      const state = arenaRuntimeCache.get(activeArenaCode);
      if (!state) return;
      const p = state.players[activePlayerKey];
      if (!p || p.socketId !== socket.id) return;

      if (state.status === 'WAITING') {
        delete state.players[activePlayerKey];
      } else {
        p.connected = false;
      }
      emitArenaLeaderboard(activeArenaCode, state);

      // Nếu đang LIVE và toàn bộ người chơi còn kết nối đều đã trả lời -> không đợi người rớt mạng
      if (state.status === 'LIVE' && state.currentQuestionIndex >= 0) {
        const curQ = state.questions[state.currentQuestionIndex];
        if (curQ) {
          const connectedPlayers = Object.values(state.players).filter((pl) => pl.connected);
          if (
            connectedPlayers.length > 0 &&
            connectedPlayers.every((pl) => Boolean(pl.answeredQuestions[curQ.id]))
          ) {
            enterIntermission(activeArenaCode);
          }
        }
      }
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

  // Tác vụ định kỳ mỗi 5 phút: tự đóng gọn phòng học RIÊNG TƯ đã trống người quá 15 phút
  const privateRoomCleanupInterval = setInterval(async () => {
    try {
      await pool.query(
        `UPDATE study_rooms
         SET status = 'CLOSED', closed_at = NOW()
         WHERE visibility = 'PRIVATE'
           AND status = 'ACTIVE'
           AND last_empty_at IS NOT NULL
           AND last_empty_at < DATE_SUB(NOW(), INTERVAL 15 MINUTE)`
      );
    } catch {
      // Ignore transient cleanup error
    }
  }, 5 * 60 * 1000);
  privateRoomCleanupInterval.unref();

  async function closeRealtime() {
    clearInterval(privateRoomCleanupInterval);
    for (const timer of arenaTimers.values()) {
      clearTimeout(timer);
    }
    arenaTimers.clear();
    for (const timer of hostTransferTimers.values()) {
      clearTimeout(timer);
    }
    hostTransferTimers.clear();
    for (const code of studyRoomRuntimeMap.keys()) {
      activeMiniGameManager?.clearRoomGame(code);
    }
    studyRoomRuntimeMap.clear();
    liveRoomPresence.clear();
    roomKnocksMap.clear();
    activeMiniGameManager = null;
    activeStudyRoomNs = null;
    activeContractChatNs = null;
    activeNotificationsNs = null;
    io.close();
    await store.close();
  }

  return { io, closeRealtime };
}
