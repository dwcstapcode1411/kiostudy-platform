'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  BellRing,
  Check,
  CheckCircle2,
  CheckSquare,
  Coffee,
  Copy,
  Crown,
  EyeOff,
  Flame,
  KeyRound,
  Lock,
  MessageSquare,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Save,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import type { Socket } from 'socket.io-client';
import { apiFetch, ApiError } from '@/lib/api';
import { createNamespaceSocket, disconnectSocket } from '@/lib/socket';
import { useAuth, type AvatarConfig } from '@/contexts/AuthContext';
import RoleGuard from '@/components/RoleGuard';
import AvatarSvg from '@/components/AvatarSvg';
import { useToast } from '@/components/ui/ToastProvider';
import ConfirmModal from '@/components/ui/ConfirmModal';
import { roomAudioEngine } from '@/lib/roomAudioEngine';
import { useRoomWebRTC } from '@/hooks/useRoomWebRTC';
import RoomAudioMixer from '@/components/social/RoomAudioMixer';
import RoomHostControlsModal, {
  type RoomSettingsState,
} from '@/components/social/RoomHostControlsModal';
import RoomMediaGrid, { type MediaGridMember } from '@/components/social/RoomMediaGrid';
import RoomMiniGamesPanel, {
  type FlashcardDeckOption,
  type MiniGameType,
  type RoomGamePublicState,
} from '@/components/social/RoomMiniGamesPanel';

interface ChecklistItem {
  task: string;
  done: boolean;
}

interface SafeMemberDto {
  member_id: number;
  member_role: 'HOST' | 'MEMBER';
  is_anonymous: boolean;
  display_name: string;
  avatar_json: AvatarConfig | null;
  checklist: ChecklistItem[];
  peer_verified_count: number;
  focused_minutes: number;
  is_self: boolean;
  user_id?: number;
  full_name?: string;
  school_name?: string | null;
  class_name?: string | null;
}

interface RoomDbInfo {
  id: number;
  host_id: number;
  room_code: string;
  title: string;
  room_type: string;
  visibility: 'PUBLIC' | 'FRIENDS_SCHOOL' | 'PRIVATE';
  has_password: boolean;
  pomodoro_work_min: number;
  pomodoro_break_min: number;
  max_members: number;
  max_media_slots: number;
  room_mode: 'STRICT_FOCUS' | 'OPEN_DISCUSSION';
  allow_camera: boolean;
  allow_mic: boolean;
  allow_anonymous: boolean;
  auto_mute_in_focus: boolean;
  allow_break_games: boolean;
  is_locked: boolean;
  require_host_approval: boolean;
  invite_version?: number;
  has_valid_invite?: boolean;
  status: string;
  host_name: string;
  active_member_count: number;
  is_host: boolean;
  is_member: boolean;
  requires_join: boolean;
  my_member_id: number | null;
  my_is_anonymous: boolean;
  my_anonymous_alias: string | null;
  members: SafeMemberDto[];
}

interface PendingKnockItem {
  user_id: number;
  full_name: string;
  avatar_json: AvatarConfig | null;
  join_anonymous: boolean;
  requested_at: string;
}

interface BuddyOption {
  id: number;
  full_name: string;
  school_name: string | null;
  grade_level: number | null;
  avatar_json: AvatarConfig | null;
  focus_mode?: boolean;
}

interface LiveSocketMember {
  socketId?: string;
  memberId: number;
  memberRole: 'HOST' | 'MEMBER';
  isAnonymous: boolean;
  displayName: string;
  avatarJson: AvatarConfig | null;
  checklist: ChecklistItem[];
  peerVerifiedCount: number;
  focusedMinutes: number;
  camOn: boolean;
  micOn: boolean;
  speaking: boolean;
  deskMode: boolean;
  blurOn: boolean;
  schoolName?: string | null;
  className?: string | null;
}

interface RoomChatMessage {
  id: string;
  memberId?: number;
  displayName?: string;
  fullName: string;
  isAnonymous?: boolean;
  content_sanitized: string;
  blocked_pii: boolean;
  createdAt: string;
}

function formatTimer(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function StudyRoomContent() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const roomCode = String(params?.code || '').toUpperCase();
  const { user, avatarItems, refreshUser } = useAuth();
  const toast = useToast();

  const [roomDb, setRoomDb] = useState<RoomDbInfo | null>(null);
  const [loadingRoom, setLoadingRoom] = useState(true);
  const [roomAccessError, setRoomAccessError] = useState<string | null>(null);

  // Pre-join gate + Waiting Room (Gõ cửa chờ duyệt) + Invite Token 1 chạm
  const inviteTokenParam = searchParams?.get('invite') || '';
  const initialWaitingParam = searchParams?.get('waiting') === '1';
  const [needsJoinGate, setNeedsJoinGate] = useState(false);
  const [isWaitingApproval, setIsWaitingApproval] = useState(initialWaitingParam);
  const [waitingStatusText, setWaitingStatusText] = useState(
    'Đang gửi tín hiệu gõ cửa tới Chủ phòng...'
  );
  const [gatePassword, setGatePassword] = useState('');
  const [gateAnonymous, setGateAnonymous] = useState(searchParams?.get('anon') === '1');
  const [joiningGate, setJoiningGate] = useState(false);
  const autoInviteTriedRef = useRef(false);

  // Realtime state
  const [socketState, setSocketState] = useState<Socket | null>(null);
  const [mySocketId, setMySocketId] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [myMemberId, setMyMemberId] = useState<number | null>(null);
  const [myMemberRole, setMyMemberRole] = useState<'HOST' | 'MEMBER'>('MEMBER');
  const [myIsAnonymous, setMyIsAnonymous] = useState(false);
  const [roomSettings, setRoomSettings] = useState<RoomSettingsState>({
    is_locked: false,
    require_host_approval: false,
    max_members: 8,
    max_media_slots: 6,
    room_mode: 'STRICT_FOCUS',
    allow_camera: true,
    allow_mic: true,
    allow_anonymous: true,
    auto_mute_in_focus: true,
    allow_break_games: true,
  });

  // Pending knocks (Host approval tray) + Invite Buddy modal + Regenerate Code confirm
  const [pendingKnocks, setPendingKnocks] = useState<PendingKnockItem[]>([]);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [inviteFriends, setInviteFriends] = useState<BuddyOption[]>([]);
  const [loadingFriends, setLoadingFriends] = useState(false);
  const [invitingFriendId, setInvitingFriendId] = useState<number | null>(null);
  const [invitedLinks, setInvitedLinks] = useState<Record<number, string>>({});
  const [regenConfirmOpen, setRegenConfirmOpen] = useState(false);
  const [regeneratingCode, setRegeneratingCode] = useState(false);

  const [phase, setPhase] = useState<'WORK' | 'BREAK'>('WORK');
  const [workMinutes, setWorkMinutes] = useState(25);
  const [breakMinutes, setBreakMinutes] = useState(5);
  const [secondsLeft, setSecondsLeft] = useState(25 * 60);
  const [isRunning, setIsRunning] = useState(false);
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [activeMediaCount, setActiveMediaCount] = useState(0);
  const [liveMembers, setLiveMembers] = useState<LiveSocketMember[]>([]);

  // Mini-games + Flashcard decks
  const [activeGame, setActiveGame] = useState<RoomGamePublicState | null>(null);
  const [builtinDecks, setBuiltinDecks] = useState<FlashcardDeckOption[]>([]);
  const [myDecks, setMyDecks] = useState<FlashcardDeckOption[]>([]);

  // Checklist + Safe Chat
  const [myChecklist, setMyChecklist] = useState<ChecklistItem[]>([
    { task: 'Hoàn thành 1 phiên tập trung Pomodoro', done: false },
  ]);
  const [newTask, setNewTask] = useState('');
  const [savingFocus, setSavingFocus] = useState(false);
  const [chatMessages, setChatMessages] = useState<RoomChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');

  // Host Modals + Room Closed Summary + Tab-away Focus Indicator
  const [hostModalOpen, setHostModalOpen] = useState(false);
  const [hostModalTab, setHostModalTab] = useState<'settings' | 'transfer'>('settings');
  const [togglingLock, setTogglingLock] = useState(false);
  const [selfTabAway, setSelfTabAway] = useState(false);
  const tabAwayStartedAtRef = useRef<number | null>(null);
  const [hostActionSaving, setHostActionSaving] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deletingRoom, setDeletingRoom] = useState(false);
  const [closedSummary, setClosedSummary] = useState<{
    closedBy?: string;
    minutesSaved?: number;
    totalMinutes?: number;
  } | null>(null);

  const completedSessionRef = useRef(false);
  const stopLocalMediaRef = useRef<() => void>(() => undefined);
  const isHost =
    myMemberRole === 'HOST' ||
    (roomDb !== null && Number(roomDb.host_id) === Number(user?.id)) ||
    user?.role === 'SUPER_ADMIN' ||
    user?.role === 'SCHOOL_ADMIN';

  const loadRoomDetail = useCallback(async () => {
    if (!user || !roomCode) return;
    setLoadingRoom(true);
    setRoomAccessError(null);
    try {
      const res = await apiFetch<{ room: RoomDbInfo }>(`/api/social/rooms/${roomCode}`);
      const r = res.room;
      setRoomDb(r);
      setWorkMinutes(r.pomodoro_work_min || 25);
      setBreakMinutes(r.pomodoro_break_min || 5);
      setSecondsLeft((r.pomodoro_work_min || 25) * 60);
      setRoomSettings({
        is_locked: Boolean(r.is_locked),
        require_host_approval: Boolean(r.require_host_approval),
        max_members: r.max_members || 8,
        max_media_slots: r.max_media_slots || 6,
        room_mode: r.room_mode === 'OPEN_DISCUSSION' ? 'OPEN_DISCUSSION' : 'STRICT_FOCUS',
        allow_camera: Boolean(r.allow_camera),
        allow_mic: Boolean(r.allow_mic),
        allow_anonymous: Boolean(r.allow_anonymous),
        auto_mute_in_focus: Boolean(r.auto_mute_in_focus),
        allow_break_games: Boolean(r.allow_break_games),
      });
      if (r.my_member_id) setMyMemberId(r.my_member_id);
      if (r.is_host) setMyMemberRole('HOST');
      setMyIsAnonymous(Boolean(r.my_is_anonymous));

      const me = r.members.find((m) => m.is_self);
      if (me && Array.isArray(me.checklist) && me.checklist.length > 0) {
        setMyChecklist(me.checklist);
      }

      if (r.status === 'CLOSED') {
        setClosedSummary({
          closedBy: r.host_name,
          minutesSaved: 0,
          totalMinutes: r.members.reduce((sum, m) => sum + (m.focused_minutes || 0), 0),
        });
      } else if (r.requires_join) {
        // Nếu có vé mời Bạn học thân 1 chạm (?invite=... hoặc has_valid_invite) -> tự vào thẳng!
        if ((inviteTokenParam || r.has_valid_invite) && !autoInviteTriedRef.current) {
          autoInviteTriedRef.current = true;
          try {
            const joinRes = await apiFetch<{ status?: string; message: string }>(
              `/api/social/rooms/${roomCode}/join`,
              {
                method: 'POST',
                body: {
                  invite_token: inviteTokenParam || undefined,
                  join_anonymous: Boolean(r.allow_anonymous && gateAnonymous),
                },
              }
            );
            if (joinRes.status === 'JOINED') {
              toast.success(joinRes.message);
              setIsWaitingApproval(false);
              setNeedsJoinGate(false);
              const refreshed = await apiFetch<{ room: RoomDbInfo }>(
                `/api/social/rooms/${roomCode}`
              );
              setRoomDb(refreshed.room);
              if (refreshed.room.my_member_id) setMyMemberId(refreshed.room.my_member_id);
              return;
            }
          } catch {
            // fallback xuống cổng xác nhận thường
          }
        }

        if (initialWaitingParam && r.require_host_approval) {
          setIsWaitingApproval(true);
          setNeedsJoinGate(false);
        } else {
          setNeedsJoinGate(true);
        }
      } else {
        setIsWaitingApproval(false);
        setNeedsJoinGate(false);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setRoomAccessError(err.message);
      } else {
        setRoomAccessError('Không thể tải thông tin phòng học.');
      }
    } finally {
      setLoadingRoom(false);
    }
  }, [gateAnonymous, initialWaitingParam, inviteTokenParam, roomCode, toast, user]);

  useEffect(() => {
    void loadRoomDetail();
  }, [loadRoomDetail]);

  // Nạp danh sách bộ thẻ Flashcard (AI Studio + 3 bộ mẫu) cho FLASHCARD_RACE
  useEffect(() => {
    if (!user) return;
    apiFetch<{ builtin_decks: FlashcardDeckOption[]; my_decks: FlashcardDeckOption[] }>(
      '/api/social/rooms/flashcard-decks'
    )
      .then((res) => {
        setBuiltinDecks(res.builtin_decks || []);
        setMyDecks(res.my_decks || []);
      })
      .catch((err) => {
        console.warn('[room] Failed to load flashcard decks:', err);
      });
  }, [user]);

  // Kết nối phòng chờ Gõ cửa (Waiting Room Socket) khi isWaitingApproval === true
  useEffect(() => {
    if (!user || !roomDb || roomDb.status !== 'ACTIVE' || !isWaitingApproval) return;

    const knockSock = createNamespaceSocket('/study-room');
    setWaitingStatusText('Đang gửi tín hiệu gõ cửa tới Chủ phòng...');

    knockSock.on('connect', () => {
      knockSock.emit(
        'room:knock',
        { roomCode, joinAnonymous: Boolean(roomDb.allow_anonymous && gateAnonymous) },
        (ack?: { ok?: boolean; message?: string; error?: string }) => {
          if (ack && ack.ok === false) {
            toast.error(ack.error || 'Không thể gõ cửa phòng học này.');
            setIsWaitingApproval(false);
            setNeedsJoinGate(true);
          } else {
            setWaitingStatusText(
              ack?.message || 'Đã gõ cửa thành công! Vui lòng chờ Chủ phòng chấp nhận...'
            );
          }
        }
      );
    });

    knockSock.on('room:knock_approved', () => {
      toast.success('Chủ phòng đã chấp nhận! Đang vào phòng học...');
      setIsWaitingApproval(false);
      setNeedsJoinGate(false);
      void loadRoomDetail();
    });

    knockSock.on('room:knock_rejected', (p: { reason?: string }) => {
      toast.error(p?.reason || 'Chủ phòng đã từ chối yêu cầu vào phòng.');
      setIsWaitingApproval(false);
      setNeedsJoinGate(true);
    });

    return () => {
      disconnectSocket(knockSock);
    };
  }, [gateAnonymous, isWaitingApproval, loadRoomDetail, roomCode, roomDb, toast, user]);

  const persistFocusMinutes = useCallback(
    async (minutesToSave: number) => {
      if (!user || minutesToSave <= 0 || savingFocus) return;
      setSavingFocus(true);
      try {
        const res = await apiFetch<{ message: string }>(
          `/api/social/rooms/${roomDb?.id || roomCode}/focus-log`,
          {
            method: 'POST',
            body: { minutes: minutesToSave },
          }
        );
        await refreshUser();
        toast.success(res.message);
      } catch (err) {
        toast.error(err instanceof ApiError ? err.message : 'Không thể lưu phút tập trung.');
      } finally {
        setSavingFocus(false);
      }
    },
    [user, savingFocus, roomDb?.id, roomCode, refreshUser, toast]
  );

  // Kết nối Socket.IO /study-room sau khi đã vượt qua Join Gate & Waiting Room
  useEffect(() => {
    if (!user || !roomDb || roomDb.status !== 'ACTIVE' || needsJoinGate || isWaitingApproval) return;

    const sock = createNamespaceSocket('/study-room');
    setSocketState(sock);

    const handleConnect = () => {
      setConnected(true);
      setMySocketId(sock.id || null);
      sock.emit('room:join', { roomCode }, (ack?: Record<string, unknown>) => {
        if (ack && ack.ok === false) {
          const code = String(ack.code || '');
          if (code === 'JOIN_REQUIRED') {
            setNeedsJoinGate(true);
          } else {
            toast.error(String(ack.error || 'Không thể kết nối vào phòng.'));
          }
        }
      });
    };

    sock.on('connect', handleConnect);
    sock.on('disconnect', () => {
      setConnected(false);
    });
    sock.on('connect_error', (err: Error) => {
      toast.error(err?.message || 'Không thể kết nối thời gian thực tới phòng học.');
    });

    sock.on(
      'room:joined',
      (payload: {
        mySocketId?: string;
        myMemberId: number;
        myMemberRole: 'HOST' | 'MEMBER';
        myIsAnonymous: boolean;
        members?: LiveSocketMember[];
        state?: { activeGame?: RoomGamePublicState | null };
        pendingKnocks?: PendingKnockItem[];
      }) => {
        if (payload.mySocketId || sock.id) {
          setMySocketId(payload.mySocketId || sock.id || null);
        }
        setMyMemberId(payload.myMemberId);
        setMyMemberRole(payload.myMemberRole);
        setMyIsAnonymous(Boolean(payload.myIsAnonymous));
        if (Array.isArray(payload.members)) {
          setLiveMembers(payload.members);
        }
        if (payload.state?.activeGame !== undefined) {
          setActiveGame(payload.state.activeGame ?? null);
        }
        if (Array.isArray(payload.pendingKnocks)) {
          setPendingKnocks(payload.pendingKnocks);
        }
      }
    );

    sock.on(
      'room:presence_updated',
      (p: {
        activeMediaCount?: number;
        members?: LiveSocketMember[];
      }) => {
        if (typeof p.activeMediaCount === 'number') setActiveMediaCount(p.activeMediaCount);
        if (Array.isArray(p.members)) {
          setLiveMembers(p.members);
          setMyMemberId((curId) => {
            if (curId !== null) {
              const mine = p.members!.find((m) => m.memberId === curId);
              if (mine) setMyMemberRole(mine.memberRole);
            }
            return curId;
          });
        }
      }
    );

    sock.on(
      'room:state',
      (st: {
        phase: 'WORK' | 'BREAK';
        workMinutes?: number;
        breakMinutes?: number;
        secondsLeft: number;
        isRunning: boolean;
        serverTimestamp?: number;
        endsAt?: number | null;
        activeMediaCount?: number;
        maxMediaSlots?: number;
        settings?: {
          maxMembers: number;
          maxMediaSlots: number;
          roomMode: 'STRICT_FOCUS' | 'OPEN_DISCUSSION';
          allowCamera: boolean;
          allowMic: boolean;
          allowAnonymous: boolean;
          autoMuteInFocus: boolean;
          allowBreakGames: boolean;
          isLocked: boolean;
          requireHostApproval?: boolean;
        };
        members?: Record<string, LiveSocketMember>;
        membersList?: LiveSocketMember[];
        activeGame?: RoomGamePublicState | null;
      }) => {
        setPhase(st.phase);
        if (st.workMinutes) setWorkMinutes(st.workMinutes);
        if (st.breakMinutes) setBreakMinutes(st.breakMinutes);
        setIsRunning(st.isRunning);
        setEndsAt(st.endsAt ?? null);
        if (st.serverTimestamp) setClockOffsetMs(st.serverTimestamp - Date.now());
        setSecondsLeft(st.secondsLeft);
        if (typeof st.activeMediaCount === 'number') setActiveMediaCount(st.activeMediaCount);
        if (st.settings) {
          setRoomSettings({
            is_locked: st.settings.isLocked,
            require_host_approval: Boolean(st.settings.requireHostApproval),
            max_members: st.settings.maxMembers,
            max_media_slots: st.settings.maxMediaSlots,
            room_mode: st.settings.roomMode,
            allow_camera: st.settings.allowCamera,
            allow_mic: st.settings.allowMic,
            allow_anonymous: st.settings.allowAnonymous,
            auto_mute_in_focus: st.settings.autoMuteInFocus,
            allow_break_games: st.settings.allowBreakGames,
          });
        }
        const list = Array.isArray(st.membersList)
          ? st.membersList
          : st.members
            ? Object.values(st.members)
            : null;
        if (list) {
          setLiveMembers(list);
          // Đồng bộ vai trò HOST nếu mới được chuyển quyền
          setMyMemberId((curId) => {
            if (curId !== null) {
              const mine = list.find((m) => m.memberId === curId);
              if (mine) setMyMemberRole(mine.memberRole);
            }
            return curId;
          });
        }
        if (st.activeGame !== undefined) {
          setActiveGame(st.activeGame ?? null);
        }
      }
    );

    sock.on('room:knock_list', (p: { knocks?: PendingKnockItem[] }) => {
      if (Array.isArray(p?.knocks)) setPendingKnocks(p.knocks);
    });

    sock.on('room:knock_request', (p: PendingKnockItem) => {
      roomAudioEngine.playSfx('pomodoro_bell');
      toast.info(`🔔 ${p.full_name} đang gõ cửa xin vào phòng học!`);
    });

    sock.on('room:code_regenerated', (p: { old_code?: string; new_code?: string }) => {
      if (p?.new_code) {
        toast.info(`Chủ phòng vừa đổi mã phòng sang ${p.new_code}.`);
        router.replace(`/social/room/${p.new_code}`);
      }
    });

    sock.on(
      'pomodoro:state',
      (p: {
        phase: 'WORK' | 'BREAK';
        workMinutes?: number;
        breakMinutes?: number;
        secondsLeft: number;
        isRunning: boolean;
        serverTimestamp?: number;
        endsAt?: number | null;
      }) => {
        setPhase((prev) => {
          if (prev !== p.phase) {
            roomAudioEngine.playSfx('pomodoro_bell');
            if (p.phase === 'BREAK') {
              toast.success('☕ Giờ giải lao — Đã mở khóa Mic và Mini-game cùng bạn!');
            }
          }
          return p.phase;
        });
        if (p.phase === 'WORK' && p.isRunning) {
          // Nếu đang bật nhạc giải lao -> chuyển êm sang âm thanh nền tập trung
          const audioSt = roomAudioEngine.getState();
          if (audioSt.breakBgmActive) {
            roomAudioEngine.setBreakBgmActive(false);
            if (audioSt.focusAmbience === 'OFF') {
              roomAudioEngine.setFocusAmbience('LOFI');
            }
          }
        }
        if (p.workMinutes) setWorkMinutes(p.workMinutes);
        if (p.breakMinutes) setBreakMinutes(p.breakMinutes);
        setIsRunning(p.isRunning);
        setEndsAt(p.endsAt ?? null);
        if (p.serverTimestamp) setClockOffsetMs(p.serverTimestamp - Date.now());
        setSecondsLeft(p.secondsLeft);
        completedSessionRef.current = false;
      }
    );

    sock.on(
      'media:member_state',
      (p: {
        memberId: number;
        camOn: boolean;
        micOn: boolean;
        speaking: boolean;
        deskMode: boolean;
        blurOn: boolean;
      }) => {
        setLiveMembers((prev) =>
          prev.map((m) =>
            m.memberId === p.memberId
              ? {
                  ...m,
                  camOn: p.camOn,
                  micOn: p.micOn,
                  speaking: p.speaking,
                  deskMode: p.deskMode,
                  blurOn: p.blurOn,
                }
              : m
          )
        );
      }
    );

    sock.on(
      'checklist:updated',
      (p: { members?: Record<string, LiveSocketMember>; membersList?: LiveSocketMember[] }) => {
        if (Array.isArray(p.membersList)) setLiveMembers(p.membersList);
        else if (p.members) setLiveMembers(Object.values(p.members));
      }
    );

    sock.on('room:chat_message', (msg: RoomChatMessage) => {
      setChatMessages((prev) => [...prev.slice(-49), msg]);
    });

    sock.on(
      'room:settings_updated',
      (p?: {
        settings?: {
          isLocked?: boolean;
          requireHostApproval?: boolean;
          maxMembers?: number;
          maxMediaSlots?: number;
          roomMode?: 'STRICT_FOCUS' | 'OPEN_DISCUSSION';
          allowCamera?: boolean;
          allowMic?: boolean;
          allowAnonymous?: boolean;
          autoMuteInFocus?: boolean;
          allowBreakGames?: boolean;
        };
        room?: Partial<RoomSettingsState> & { is_locked?: boolean };
      }) => {
        if (p?.room) {
          const r = p.room;
          setRoomSettings((prev) => ({
            is_locked: r.is_locked ?? prev.is_locked,
            require_host_approval: r.require_host_approval ?? prev.require_host_approval,
            max_members: r.max_members ?? prev.max_members,
            max_media_slots: r.max_media_slots ?? prev.max_media_slots,
            room_mode: r.room_mode ?? prev.room_mode,
            allow_camera: r.allow_camera ?? prev.allow_camera,
            allow_mic: r.allow_mic ?? prev.allow_mic,
            allow_anonymous: r.allow_anonymous ?? prev.allow_anonymous,
            auto_mute_in_focus: r.auto_mute_in_focus ?? prev.auto_mute_in_focus,
            allow_break_games: r.allow_break_games ?? prev.allow_break_games,
          }));
          setRoomDb((prev) => (prev ? { ...prev, ...r } : prev));
        } else if (p?.settings) {
          const s = p.settings;
          setRoomSettings((prev) => ({
            is_locked: s.isLocked ?? prev.is_locked,
            require_host_approval: s.requireHostApproval ?? prev.require_host_approval,
            max_members: s.maxMembers ?? prev.max_members,
            max_media_slots: s.maxMediaSlots ?? prev.max_media_slots,
            room_mode: s.roomMode ?? prev.room_mode,
            allow_camera: s.allowCamera ?? prev.allow_camera,
            allow_mic: s.allowMic ?? prev.allow_mic,
            allow_anonymous: s.allowAnonymous ?? prev.allow_anonymous,
            auto_mute_in_focus: s.autoMuteInFocus ?? prev.auto_mute_in_focus,
            allow_break_games: s.allowBreakGames ?? prev.allow_break_games,
          }));
        }
        toast.info('Chủ phòng vừa cập nhật cài đặt phòng học.');
      }
    );

    sock.on(
      'room:host_changed',
      (p: { newHostMemberId: number; newHostDisplayName: string; reason?: string }) => {
        toast.info(
          p.reason === 'AUTO_TRANSFER_DISCONNECT'
            ? `Chủ phòng cũ rời kết nối quá 45s — ${p.newHostDisplayName} trở thành Chủ phòng mới.`
            : `${p.newHostDisplayName} đã trở thành Chủ phòng mới.`
        );
        setMyMemberId((cur) => {
          if (cur !== null) {
            setMyMemberRole(cur === p.newHostMemberId ? 'HOST' : 'MEMBER');
          }
          return cur;
        });
      }
    );

    sock.on('room:kicked', (p: { reason?: string; isBanned?: boolean }) => {
      stopLocalMediaRef.current();
      roomAudioEngine.stopAll();
      toast.error(
        p.isBanned
          ? `Bạn đã bị mời rời phòng và chặn vào lại: ${p.reason || ''}`
          : `Bạn đã được Chủ phòng mời rời khỏi phòng: ${p.reason || ''}`
      );
      router.push('/social');
    });

    sock.on(
      'room:closed',
      (p: {
        closedBy?: string;
        minutesSaved?: number;
        summary?: { total_room_focused_minutes?: number };
      }) => {
        stopLocalMediaRef.current();
        roomAudioEngine.stopAll();
        setClosedSummary({
          closedBy: p.closedBy || 'Chủ phòng',
          minutesSaved: p.minutesSaved || 0,
          totalMinutes: p.summary?.total_room_focused_minutes || 0,
        });
      }
    );

    sock.on('game:state', (gState: RoomGamePublicState | null) => {
      setActiveGame(gState);
    });

    sock.on('game:ended', (gState: RoomGamePublicState) => {
      setActiveGame(gState);
      void refreshUser();
    });

    return () => {
      if (sock.connected) {
        sock.emit('room:leave');
      }
      roomAudioEngine.stopAll();
      disconnectSocket(sock);
      setSocketState(null);
      setMySocketId(null);
    };
  }, [isWaitingApproval, needsJoinGate, refreshUser, roomCode, roomDb, router, toast, user]);

  // Danh sách peer đang online kèm socketId thực cho WebRTC Mesh P2P
  const webrtcPeers = useMemo(
    () =>
      liveMembers
        .filter((m): m is LiveSocketMember & { socketId: string } => Boolean(m.socketId))
        .map((m) => ({ socketId: m.socketId, memberId: m.memberId })),
    [liveMembers]
  );

  const webrtc = useRoomWebRTC({
    socket: socketState,
    mySocketId,
    myMemberId,
    myIsAnonymous,
    peers: webrtcPeers,
    onForceMuted: (info) => {
      if (info.reason === 'AUTO_MUTE_IN_FOCUS') {
        toast.info('Phiên Tập trung đã bắt đầu — Micro đã được tự động tắt.');
      } else if (info.reason === 'HOST_FORCE_MUTE') {
        toast.warning(
          info.muteCam
            ? `Chủ phòng ${info.byHostName || ''} đã tắt Camera & Micro của bạn.`
            : `Chủ phòng ${info.byHostName || ''} đã tắt Micro của bạn.`
        );
      } else {
        toast.warning('Quyền Camera/Micro vừa được điều chỉnh theo cài đặt phòng.');
      }
    },
    onMediaError: (msg) => toast.warning(msg),
  });

  stopLocalMediaRef.current = webrtc.stopAllLocalMedia;

  // Đếm ngược đồng hồ Pomodoro theo serverTimestamp
  useEffect(() => {
    if (!isRunning) return;
    const timer = setInterval(() => {
      if (endsAt) {
        const syncedNow = Date.now() + clockOffsetMs;
        const left = Math.max(0, Math.ceil((endsAt - syncedNow) / 1000));
        setSecondsLeft(left);
        if (left === 0 && !completedSessionRef.current) {
          completedSessionRef.current = true;
          setIsRunning(false);
          roomAudioEngine.playSfx('pomodoro_bell');
          if (phase === 'WORK') {
            void persistFocusMinutes(workMinutes);
            // Tự động mở khóa sang pha BREAK nếu là Chủ phòng
            if (isHost && socketState) {
              socketState.emit('pomodoro:switch_phase', { roomCode, phase: 'BREAK' });
            }
          }
        }
      } else {
        setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
      }
    }, 400);
    return () => clearInterval(timer);
  }, [
    isRunning,
    endsAt,
    clockOffsetMs,
    phase,
    workMinutes,
    persistFocusMinutes,
    isHost,
    socketState,
    roomCode,
  ]);

  async function handleSubmitJoinGate(e: React.FormEvent) {
    e.preventDefault();
    void roomAudioEngine.unlockAudio();
    setJoiningGate(true);
    try {
      const res = await apiFetch<{ status?: string; message: string }>(
        `/api/social/rooms/${roomCode}/join`,
        {
          method: 'POST',
          body: {
            room_password: gatePassword.trim() || undefined,
            invite_token: inviteTokenParam || undefined,
            join_anonymous: Boolean(roomDb?.allow_anonymous && gateAnonymous),
          },
        }
      );
      if (res.status === 'WAITING_APPROVAL') {
        toast.info(res.message);
        setNeedsJoinGate(false);
        setIsWaitingApproval(true);
        return;
      }
      toast.success(res.message);
      setNeedsJoinGate(false);
      await loadRoomDetail();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể vào phòng học.');
    } finally {
      setJoiningGate(false);
    }
  }

  function handleRespondKnock(targetUserId: number, approve: boolean) {
    if (!socketState) return;
    socketState.emit(
      'host:respond_knock',
      { roomCode, user_id: targetUserId, approve },
      (res?: { ok?: boolean; error?: string }) => {
        if (res?.ok) {
          toast.success(approve ? 'Đã chấp nhận bạn học vào phòng!' : 'Đã từ chối yêu cầu vào phòng.');
        } else {
          toast.error(res?.error || 'Không thể xử lý yêu cầu gõ cửa.');
        }
      }
    );
  }

  async function openInviteBuddyModal() {
    setInviteModalOpen(true);
    setLoadingFriends(true);
    try {
      const res = await apiFetch<{ friends?: BuddyOption[] }>('/api/social/connections');
      setInviteFriends(res.friends || []);
    } catch {
      toast.error('Không thể tải danh sách Bạn học thân.');
    } finally {
      setLoadingFriends(false);
    }
  }

  async function handleInviteBuddy(friendId: number) {
    setInvitingFriendId(friendId);
    try {
      const res = await apiFetch<{ message: string; direct_url: string }>(
        `/api/social/rooms/${roomCode}/invite-buddy`,
        {
          method: 'POST',
          body: { invitee_id: friendId },
        }
      );
      toast.success(res.message);
      setInvitedLinks((prev) => ({ ...prev, [friendId]: res.direct_url }));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể gửi lời mời.');
    } finally {
      setInvitingFriendId(null);
    }
  }

  async function handleRegenerateRoomCode() {
    setRegeneratingCode(true);
    try {
      const res = await apiFetch<{ message: string; new_code: string }>(
        `/api/social/rooms/${roomCode}/regenerate-code`,
        { method: 'POST' }
      );
      setRegenConfirmOpen(false);
      toast.success(res.message);
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        void navigator.clipboard.writeText(res.new_code).catch(() => undefined);
      }
      router.replace(`/social/room/${res.new_code}`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể đổi mã phòng mới.');
    } finally {
      setRegeneratingCode(false);
    }
  }

  function handleStartPause() {
    void roomAudioEngine.unlockAudio();
    if (!socketState || !socketState.connected) {
      toast.error('Mất kết nối máy chủ phòng học. Vui lòng đợi kết nối lại.');
      return;
    }
    if (isRunning) {
      socketState.emit('pomodoro:pause', { roomCode, secondsLeft });
    } else {
      socketState.emit('pomodoro:start', { roomCode, secondsLeft });
    }
  }

  function handleSwitchPhase() {
    void roomAudioEngine.unlockAudio();
    if (!socketState || !socketState.connected) {
      toast.error('Mất kết nối máy chủ phòng học. Vui lòng đợi kết nối lại.');
      return;
    }
    const nextPhase = phase === 'WORK' ? 'BREAK' : 'WORK';
    socketState.emit('pomodoro:switch_phase', { roomCode, phase: nextPhase });
  }

  function handleSaveCurrentSession() {
    const totalSec = workMinutes * 60;
    const elapsedMin = Math.max(1, Math.round((totalSec - secondsLeft) / 60));
    void persistFocusMinutes(elapsedMin);
  }

  async function syncChecklist(updated: ChecklistItem[]) {
    setMyChecklist(updated);
    socketState?.emit('checklist:update', { roomCode, checklist: updated });
    if (roomDb?.id && user) {
      try {
        await apiFetch(`/api/social/rooms/${roomDb.id}/checklist`, {
          method: 'PATCH',
          body: { checklist: updated },
        });
      } catch (err) {
        toast.error(
          err instanceof ApiError ? err.message : 'Không thể lưu mục tiêu checklist lên máy chủ.'
        );
      }
    }
  }

  function handleAddTask(e: React.FormEvent) {
    e.preventDefault();
    if (!newTask.trim()) return;
    const next = [...myChecklist, { task: newTask.trim(), done: false }];
    setNewTask('');
    void syncChecklist(next);
  }

  function handleToggleTask(idx: number) {
    const next = myChecklist.map((item, i) => (i === idx ? { ...item, done: !item.done } : item));
    void syncChecklist(next);
  }

  async function handlePeerVerify(targetMemberId: number) {
    if (!targetMemberId || targetMemberId === myMemberId) return;
    socketState?.emit('checklist:peer_verify', { roomCode, targetMemberId });
    if (roomDb?.id && user) {
      try {
        await apiFetch(`/api/social/rooms/${roomDb.id}/checklist`, {
          method: 'PATCH',
          body: { peer_verify_member_id: targetMemberId },
        });
        toast.success('Đã gửi xác nhận chéo (+15 XP cho bạn cùng phòng)!');
      } catch (err) {
        toast.error(
          err instanceof ApiError ? err.message : 'Không thể ghi nhận xác nhận chéo lúc này.'
        );
      }
    }
  }

  function handleSendRoomChat(e: React.FormEvent) {
    e.preventDefault();
    if (!chatInput.trim()) return;
    if (!socketState || !socketState.connected) {
      toast.error('Mất kết nối máy chủ phòng học. Vui lòng đợi kết nối lại.');
      return;
    }
    const content = chatInput.trim();
    setChatInput('');
    socketState.emit(
      'room:chat',
      { roomCode, content },
      (ack?: { ok?: boolean; error?: string }) => {
        if (ack && ack.ok === false) {
          toast.error(ack.error || 'Không thể gửi tin nhắn.');
        }
      }
    );
  }

  // Chỉ báo Tập trung thực tế: nhắc nhẹ nếu rời tab quá 8 giây trong lúc pha Pomodoro Học đang chạy
  useEffect(() => {
    if (phase !== 'WORK' || !isRunning) {
      setSelfTabAway(false);
      tabAwayStartedAtRef.current = null;
      return;
    }
    const onVisibilityChange = () => {
      if (document.hidden) {
        tabAwayStartedAtRef.current = Date.now();
        setSelfTabAway(true);
      } else {
        const started = tabAwayStartedAtRef.current;
        tabAwayStartedAtRef.current = null;
        if (started && Date.now() - started >= 8000) {
          toast.info('Chào mừng quay lại! Hãy giữ tập trung trong phiên Pomodoro để tính trọn phút học nhé.');
        }
        setTimeout(() => setSelfTabAway(false), 3000);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [phase, isRunning, toast]);

  const isMicLockedByFocus =
    phase === 'WORK' &&
    isRunning &&
    (roomSettings.room_mode === 'STRICT_FOCUS' || roomSettings.auto_mute_in_focus);

  const hostTransferCandidates = useMemo(
    () =>
      liveMembers.map((m) => ({
        member_id: m.memberId,
        display_name: m.displayName,
        is_anonymous: m.isAnonymous,
        member_role: m.memberRole,
      })),
    [liveMembers]
  );

  async function handleQuickToggleLock(nextLocked: boolean) {
    setTogglingLock(true);
    try {
      const res = await apiFetch<{ settings?: RoomSettingsState; room?: Partial<RoomDbInfo> }>(
        `/api/social/rooms/${roomCode}/settings`,
        {
          method: 'PATCH',
          body: { is_locked: nextLocked },
        }
      );
      if (res.settings) {
        setRoomSettings(res.settings);
      } else {
        setRoomSettings((prev) => ({ ...prev, is_locked: nextLocked }));
      }
      if (res.room) {
        setRoomDb((prev) => (prev ? { ...prev, ...res.room } : prev));
      }
      toast.success(nextLocked ? 'Đã khóa phòng học!' : 'Đã mở khóa phòng học!');
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể thay đổi trạng thái khóa phòng.');
      throw err;
    } finally {
      setTogglingLock(false);
    }
  }

  async function handleSaveHostSettings(next: RoomSettingsState) {
    setHostActionSaving(true);
    try {
      const res = await apiFetch<{ settings?: RoomSettingsState; room?: Partial<RoomDbInfo> }>(
        `/api/social/rooms/${roomCode}/settings`,
        {
          method: 'PATCH',
          body: next,
        }
      );
      setRoomSettings(res.settings ?? next);
      if (res.room) {
        setRoomDb((prev) => (prev ? { ...prev, ...res.room } : prev));
      }
      setHostModalOpen(false);
      toast.success('Đã lưu cài đặt phòng học thành công!');
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể lưu cài đặt phòng.');
    } finally {
      setHostActionSaving(false);
    }
  }

  async function handleTransferHost(targetMemberId: number) {
    setHostActionSaving(true);
    try {
      const res = await apiFetch<{ message: string }>(
        `/api/social/rooms/${roomCode}/transfer-host`,
        {
          method: 'POST',
          body: { target_member_id: targetMemberId },
        }
      );
      toast.success(res.message);
      setHostModalOpen(false);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể chuyển quyền Chủ phòng.');
    } finally {
      setHostActionSaving(false);
    }
  }

  async function handleKickMember(targetMemberId: number, banFromRoom: boolean, reason: string) {
    try {
      const res = await apiFetch<{ message: string }>(`/api/social/rooms/${roomCode}/kick`, {
        method: 'POST',
        body: {
          target_member_id: targetMemberId,
          ban_from_room: banFromRoom,
          reason: reason || 'Chủ phòng mời rời khỏi phòng học.',
        },
      });
      toast.success(res.message);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể mời thành viên rời phòng.');
    }
  }

  async function handleReportMember(targetMemberId: number, reason: string) {
    try {
      const res = await apiFetch<{ message: string }>(`/api/social/rooms/${roomCode}/report`, {
        method: 'POST',
        body: { target_member_id: targetMemberId, reason },
      });
      toast.success(res.message);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể gửi báo cáo.');
    }
  }

  async function handleDeleteRoomConfirmed() {
    setDeletingRoom(true);
    try {
      const res = await apiFetch<{
        deleted?: boolean;
        message: string;
        unlogged_minutes_preserved: number;
        total_room_focused_minutes: number;
      }>(`/api/social/rooms/${encodeURIComponent(roomCode)}`, { method: 'DELETE' });
      webrtc.stopAllLocalMedia();
      roomAudioEngine.stopAll();
      toast.success(res.message || 'Đã xóa và giải tán phòng học an toàn.');
      setDeleteConfirmOpen(false);
      router.push('/social');
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể giải tán phòng học.');
    } finally {
      setDeletingRoom(false);
    }
  }

  function handleForceMute(targetMemberId: number, muteCam: boolean) {
    if (!socketState) {
      toast.error('Chưa kết nối tới máy chủ phòng học.');
      return;
    }
    socketState.emit(
      'host:force_mute',
      { target_member_id: targetMemberId, mute_cam: muteCam },
      (res?: { ok?: boolean; error?: string }) => {
        if (res?.ok) {
          toast.success(muteCam ? 'Đã tắt Camera & Micro của thành viên.' : 'Đã tắt Micro của thành viên.');
        } else {
          toast.error(res?.error || 'Không thể tắt Mic/Cam từ xa.');
        }
      }
    );
  }

  function handleStartMiniGame(payload: {
    type: MiniGameType;
    gradeLevel?: number;
    termSubMode?: 'HINTS' | 'WORD_CHAIN';
    deckId?: string | number;
  }): Promise<void> {
    void roomAudioEngine.unlockAudio();
    return new Promise((resolve) => {
      if (!socketState) {
        toast.error('Chưa kết nối máy chủ phòng học.');
        resolve();
        return;
      }
      socketState.emit('game:start', payload, (res?: { ok?: boolean; error?: string }) => {
        if (res && !res.ok) {
          toast.warning(res.error || 'Không thể bắt đầu Mini-game.');
        }
        resolve();
      });
    });
  }

  function handleMiniGameAction(payload: {
    action: string;
    [key: string]: unknown;
  }): Promise<{ ok: boolean; error?: string; feedback?: Record<string, unknown> }> {
    return new Promise((resolve) => {
      if (!socketState) {
        toast.error('Chưa kết nối phòng học.');
        resolve({ ok: false, error: 'Chưa kết nối phòng học.' });
        return;
      }
      socketState.emit(
        'game:action',
        payload,
        (res?: { ok?: boolean; error?: string; feedback?: Record<string, unknown> }) => {
          if (res && !res.ok && res.error) {
            toast.warning(res.error);
          }
          resolve({ ok: Boolean(res?.ok), error: res?.error, feedback: res?.feedback });
        }
      );
    });
  }

  function handleStopMiniGame(): Promise<void> {
    return new Promise((resolve) => {
      if (!socketState) {
        resolve();
        return;
      }
      socketState.emit('game:stop', {}, (res?: { ok?: boolean; error?: string }) => {
        if (res && !res.ok && res.error) {
          toast.error(res.error);
        }
        resolve();
      });
    });
  }

  function handleLeaveRoomSafely() {
    if (socketState?.connected) {
      socketState.emit('room:leave');
    }
    webrtc.stopAllLocalMedia();
    roomAudioEngine.stopAll();
    router.push('/social');
  }

  const mediaMembers: MediaGridMember[] = useMemo(() => {
    return liveMembers.map((m) => ({
      socketId: m.socketId,
      memberId: m.memberId,
      memberRole: m.memberRole,
      isAnonymous: m.isAnonymous,
      displayName: m.displayName,
      avatarJson: m.avatarJson,
      focusedMinutes: m.focusedMinutes,
      peerVerifiedCount: m.peerVerifiedCount,
      camOn: m.camOn,
      micOn: m.micOn,
      speaking: m.speaking,
      deskMode: m.deskMode,
      blurOn: m.blurOn,
      schoolName: m.schoolName,
      className: m.className,
    }));
  }, [liveMembers]);

  const totalPhaseSec = (phase === 'WORK' ? workMinutes : breakMinutes) * 60;
  const progressRatio = Math.max(0, Math.min(1, secondsLeft / Math.max(1, totalPhaseSec)));
  const ringR = 82;
  const ringC = 2 * Math.PI * ringR;

  if (loadingRoom) {
    return (
      <main className="mx-auto max-w-5xl px-4 py-16 text-center text-sm font-bold text-slate-500">
        Đang tải phòng học {roomCode}...
      </main>
    );
  }

  if (roomAccessError) {
    return (
      <main className="mx-auto max-w-lg px-4 py-16 text-center">
        <div className="rounded-3xl border border-rose-200 bg-white p-8 shadow-sm">
          <Lock className="mx-auto h-11 w-11 text-rose-600" />
          <h1 className="mt-3 text-lg font-extrabold text-slate-900">Không thể truy cập phòng học</h1>
          <p className="mt-2 text-sm text-slate-600">{roomAccessError}</p>
          <Link
            href="/social"
            className="mt-6 inline-flex items-center gap-2 rounded-xl bg-[#1B3142] px-5 py-2.5 text-xs font-extrabold text-white"
          >
            <ArrowLeft className="h-4 w-4" /> Quay lại danh sách phòng
          </Link>
        </div>
      </main>
    );
  }

  if (closedSummary) {
    return (
      <main className="mx-auto max-w-lg px-4 py-16 text-center">
        <div className="rounded-3xl border border-emerald-200 bg-white p-8 shadow-lg">
          <Sparkles className="mx-auto h-11 w-11 text-emerald-600" />
          <h1 className="mt-3 text-xl font-extrabold text-slate-900">Phòng học đã kết thúc an toàn</h1>
          <p className="mt-2 text-sm text-slate-600">
            Phòng <strong>{roomDb?.title || roomCode}</strong> đã được đóng bởi{' '}
            <strong>{closedSummary.closedBy || 'Chủ phòng'}</strong>.
          </p>
          <div className="mt-4 grid grid-cols-2 gap-3 rounded-2xl bg-emerald-50 p-4 text-center">
            <div>
              <div className="text-xs font-bold text-emerald-700">Phút đang chạy được bảo toàn</div>
              <div className="mt-1 text-2xl font-black text-emerald-900">
                +{closedSummary.minutesSaved || 0} phút
              </div>
            </div>
            <div>
              <div className="text-xs font-bold text-sky-700">Tổng thời gian tập trung phòng</div>
              <div className="mt-1 text-2xl font-black text-sky-900">
                {closedSummary.totalMinutes || 0} phút
              </div>
            </div>
          </div>
          <Link
            href="/social"
            className="mt-6 inline-flex items-center gap-2 rounded-xl bg-[#3B7A14] px-6 py-3 text-sm font-extrabold text-white hover:bg-emerald-800"
          >
            <ArrowLeft className="h-4 w-4" /> Về trang Học tập Xã hội
          </Link>
        </div>
      </main>
    );
  }

  // Màn hình Phòng chờ Gõ cửa (Waiting Room) khi Chủ phòng bật require_host_approval
  if (isWaitingApproval && roomDb) {
    return (
      <main className="mx-auto max-w-lg px-4 py-14">
        <div className="rounded-3xl border-2 border-amber-200 bg-white p-7 text-center shadow-xl">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-100 text-amber-700">
            <BellRing className="h-8 w-8 animate-pulse" />
          </div>
          <div className="mt-4 inline-flex items-center gap-2 rounded-full bg-[#1B3142] px-3 py-1 font-mono text-xs font-extrabold text-white">
            <span>{roomDb.room_code}</span>
            <span>·</span>
            <span>PHÒNG CHỜ DUYỆT</span>
          </div>
          <h1 className="mt-3 text-xl font-extrabold text-slate-900">{roomDb.title}</h1>
          <p className="mt-2 text-sm font-semibold text-amber-900">{waitingStatusText}</p>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
            Chủ phòng <strong>{roomDb.host_name}</strong> đang bật chế độ Gõ cửa duyệt. Ngay khi
            được chấp nhận, bạn sẽ tự động vào phòng học mà không cần tải lại trang.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setIsWaitingApproval(false);
                router.push('/social');
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-extrabold text-slate-700 hover:bg-slate-100"
            >
              <ArrowLeft className="h-4 w-4" /> Hủy gõ cửa &amp; Quay lại
            </button>
          </div>
        </div>
      </main>
    );
  }

  // Màn hình xác nhận vào phòng (Mật khẩu / Ẩn danh / Mở khóa Audio iOS Safari)
  if (needsJoinGate && roomDb) {
    return (
      <main className="mx-auto max-w-lg px-4 py-14">
        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xl sm:p-8">
          <Link
            href="/social"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-sky-700 hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Quay lại danh sách phòng
          </Link>

          <div className="mt-3 flex items-center gap-2">
            <span className="rounded-lg bg-[#1B3142] px-2.5 py-1 font-mono text-xs font-extrabold text-white">
              {roomDb.room_code}
            </span>
            <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-extrabold text-emerald-800">
              {roomDb.active_member_count}/{roomDb.max_members} thành viên
            </span>
          </div>

          <h1 className="mt-2 text-xl font-extrabold text-slate-900">{roomDb.title}</h1>
          <p className="mt-1 text-xs font-medium text-slate-600">
            Chủ phòng: {roomDb.host_name} · Nhịp Pomodoro {roomDb.pomodoro_work_min}/
            {roomDb.pomodoro_break_min} phút
          </p>

          <form onSubmit={(e) => void handleSubmitJoinGate(e)} className="mt-5 space-y-4">
            {roomDb.has_password && (
              <div>
                <label className="mb-1.5 flex items-center gap-1.5 text-xs font-extrabold text-slate-800">
                  <KeyRound className="h-4 w-4 text-amber-600" />
                  Mật khẩu phòng học
                </label>
                <input
                  type="password"
                  required
                  value={gatePassword}
                  onChange={(e) => setGatePassword(e.target.value)}
                  placeholder="Nhập mật khẩu được Chủ phòng chia sẻ..."
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900"
                />
              </div>
            )}

            {roomDb.allow_anonymous && (
              <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-indigo-200 bg-indigo-50 p-3.5">
                <input
                  type="checkbox"
                  checked={gateAnonymous}
                  onChange={(e) => setGateAnonymous(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-indigo-600"
                />
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-indigo-950">
                    <EyeOff className="h-3.5 w-3.5" />
                    Tham gia ở chế độ Ẩn danh
                  </div>
                  <p className="mt-0.5 text-[11px] text-indigo-800">
                    Ẩn tên thật, trường, lớp; tự cấp biệt danh thú học thuật &amp; tự động khóa
                    Camera để bảo vệ riêng tư.
                  </p>
                </div>
              </label>
            )}

            <button
              type="submit"
              disabled={joiningGate}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#3B7A14] px-5 py-3 text-sm font-extrabold text-white shadow-sm hover:bg-emerald-800 disabled:opacity-60"
            >
              <span>{joiningGate ? 'Đang kết nối...' : 'Vào phòng học & Bật âm thanh'}</span>
            </button>
          </form>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
      {/* ==================================================================== */}
      {/* THANH ĐIỀU KHIỂN ĐẦU PHÒNG (TOP BAR)                                 */}
      {/* ==================================================================== */}
      <header className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <Link
              href="/social"
              onClick={() => {
                if (socketState?.connected) socketState.emit('room:leave');
                webrtc.stopAllLocalMedia();
                roomAudioEngine.stopAll();
              }}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-sky-700 hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Quay lại Học tập Xã hội
            </Link>

            <div className="mt-1 flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-extrabold text-slate-900 sm:text-2xl">
                {roomDb?.title || `Phòng học ${roomCode}`}
              </h1>
              <button
                type="button"
                onClick={() => {
                  if (typeof navigator !== 'undefined' && navigator.clipboard) {
                    void navigator.clipboard.writeText(roomCode);
                    toast.success(`Đã sao chép mã phòng ${roomCode}!`);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B3142] px-3 py-1 font-mono text-xs font-extrabold text-white hover:bg-slate-800"
                title="Sao chép mã phòng"
              >
                <span>{roomCode}</span>
                <Copy className="h-3 w-3" />
              </button>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs font-bold">
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 ${
                  connected ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    connected ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                />
                {connected ? 'Trực tuyến' : 'Đang kết nối...'}
              </span>

              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-slate-800">
                <Users className="h-3.5 w-3.5 text-sky-600" />
                {liveMembers.length} / {roomSettings.max_members} thành viên
              </span>

              <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2.5 py-0.5 text-sky-900">
                <Video className="h-3.5 w-3.5" />
                Cam/Mic: {activeMediaCount} / {roomSettings.max_media_slots}
              </span>

              <span
                className={`rounded-full px-2.5 py-0.5 ${
                  roomSettings.room_mode === 'OPEN_DISCUSSION'
                    ? 'bg-amber-100 text-amber-900'
                    : 'bg-indigo-100 text-indigo-900'
                }`}
              >
                {roomSettings.room_mode === 'OPEN_DISCUSSION'
                  ? 'Thảo luận mở'
                  : 'Tập trung nghiêm túc'}
              </span>

              {roomDb?.visibility === 'PRIVATE' && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-amber-950">
                  <Lock className="h-3 w-3" /> Riêng tư (Ẩn công khai)
                </span>
              )}

              {roomSettings.require_host_approval && (
                <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2.5 py-0.5 text-indigo-900">
                  <BellRing className="h-3 w-3" /> Gõ cửa duyệt
                </span>
              )}

              {roomSettings.is_locked && (
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-rose-800">
                  <Lock className="h-3 w-3" /> Đang khóa phòng
                </span>
              )}
            </div>
          </div>

          {/* Cụm nút bên phải: Mời Bạn thân + Bộ trộn Âm thanh + Menu Chủ phòng */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void openInviteBuddyModal()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#3B7A14] px-3 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-emerald-800"
            >
              <UserPlus className="h-4 w-4" />
              <span>Mời Bạn thân</span>
            </button>

            <RoomAudioMixer />

            {isHost && (
              <>
                <button
                  type="button"
                  onClick={() => setRegenConfirmOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-extrabold text-amber-900 hover:bg-amber-100"
                  title="Đổi mã phòng mới và vô hiệu hóa mã cũ"
                >
                  <RefreshCw className="h-4 w-4 text-amber-700" />
                  <span className="hidden md:inline">Đổi mã</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setHostModalTab('settings');
                    setHostModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-extrabold text-slate-800 hover:bg-slate-100"
                >
                  <Settings className="h-4 w-4 text-slate-600" />
                  <span>Cài đặt phòng</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setHostModalTab('transfer');
                    setHostModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-extrabold text-amber-900 hover:bg-amber-100"
                >
                  <Crown className="h-4 w-4 text-amber-600" />
                  <span className="hidden sm:inline">Chuyển Chủ phòng</span>
                </button>

                <button
                  type="button"
                  onClick={() => setDeleteConfirmOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-rose-700"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>Xóa phòng</span>
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Khay duyệt Gõ cửa (Waiting Room Tray — Chỉ hiển thị cho Chủ phòng khi có người gõ cửa) */}
      {isHost && pendingKnocks.length > 0 && (
        <section className="space-y-2.5 rounded-3xl border-2 border-amber-400 bg-amber-50 p-4 shadow-md">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-extrabold text-amber-950">
              <BellRing className="h-5 w-5 text-amber-700" />
              <span>Có {pendingKnocks.length} bạn học đang gõ cửa xin vào phòng</span>
            </div>
            <span className="rounded-full bg-[#1B3142] px-2.5 py-0.5 text-[10px] font-extrabold text-white">
              Chế độ Gõ cửa duyệt
            </span>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {pendingKnocks.map((k) => (
              <div
                key={k.user_id}
                className="flex items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-white p-3"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <AvatarSvg avatarJson={k.avatar_json} items={avatarItems} size="sm" />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-extrabold text-slate-900">
                      {k.full_name}
                    </div>
                    <div className="text-[11px] font-semibold text-slate-500">
                      {k.join_anonymous ? 'Xin vào ở chế độ Ẩn danh' : 'Xin vào bằng tài khoản thật'}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleRespondKnock(k.user_id, true)}
                    className="inline-flex items-center gap-1 rounded-xl bg-[#3B7A14] px-3 py-1.5 text-xs font-extrabold text-white hover:bg-emerald-800"
                  >
                    <Check className="h-3.5 w-3.5" /> Duyệt
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRespondKnock(k.user_id, false)}
                    className="inline-flex items-center gap-1 rounded-xl bg-rose-100 px-2.5 py-1.5 text-xs font-extrabold text-rose-700 hover:bg-rose-200"
                  >
                    <X className="h-3.5 w-3.5" /> Từ chối
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Băng rôn mở khóa Mic & Mini-game khi chuyển sang pha Break */}
      {phase === 'BREAK' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-emerald-300 bg-gradient-to-r from-emerald-50 via-teal-50 to-amber-50 px-5 py-3.5 shadow-sm">
          <div className="text-sm font-extrabold text-emerald-950">
            ☕ Giờ giải lao ({breakMinutes} phút) — Đã mở khóa Mic và Mini-game cùng bạn!
          </div>
          {roomSettings.allow_break_games && (
            <a
              href="#mini-games-section"
              className="rounded-xl bg-[#3B7A14] px-3.5 py-1.5 text-xs font-extrabold text-white shadow-sm hover:bg-emerald-800"
            >
              Chơi Mini-game ngay
            </a>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* LƯỚI CAMERA / AVATAR HỌC TẬP (WEBRTC MESH P2P)                       */}
      {/* ==================================================================== */}
      <RoomMediaGrid
        members={mediaMembers}
        avatarItems={avatarItems}
        mySocketId={mySocketId}
        myMemberId={myMemberId}
        myIsAnonymous={myIsAnonymous}
        isHost={isHost}
        allowCamera={roomSettings.allow_camera}
        allowMic={roomSettings.allow_mic}
        isMicLockedByFocus={isMicLockedByFocus}
        selfTabAway={selfTabAway}
        activeMediaCount={activeMediaCount}
        maxMediaSlots={roomSettings.max_media_slots}
        localStream={webrtc.localStream}
        remoteStreams={webrtc.remoteStreams}
        remoteStreamsBySocket={webrtc.remoteStreamsBySocket}
        camOn={webrtc.camOn}
        micOn={webrtc.micOn}
        blurOn={webrtc.blurOn}
        deskMode={webrtc.deskMode}
        pttHolding={webrtc.pttHolding}
        isSpeakingLocal={webrtc.isSpeakingLocal}
        remoteSpeakingMap={webrtc.remoteSpeakingMap}
        onToggleCamera={webrtc.toggleCamera}
        onToggleMic={webrtc.toggleMic}
        onStartPushToTalk={webrtc.startPushToTalk}
        onStopPushToTalk={webrtc.stopPushToTalk}
        onToggleBlur={webrtc.toggleBlur}
        onToggleDeskMode={webrtc.toggleDeskMode}
        onLeaveRoom={handleLeaveRoomSafely}
        onForceMute={handleForceMute}
        onTransferHost={handleTransferHost}
        onKickMember={handleKickMember}
        onReportMember={handleReportMember}
      />

      {/* ==================================================================== */}
      {/* 4 MINI-GAME HỌC THUẬT GIỜ GIẢI LAO                                   */}
      {/* ==================================================================== */}
      <div id="mini-games-section">
        <RoomMiniGamesPanel
          activeGame={activeGame}
          isHost={isHost}
          myMemberId={myMemberId}
          phase={phase}
          roomMode={roomSettings.room_mode}
          allowBreakGames={roomSettings.allow_break_games}
          builtinDecks={builtinDecks}
          myDecks={myDecks}
          onStartGame={handleStartMiniGame}
          onGameAction={handleMiniGameAction}
          onStopGame={handleStopMiniGame}
        />
      </div>

      {/* ==================================================================== */}
      {/* POMODORO + PEER CHECKLIST + PHÒNG CHAT AN TOÀN                       */}
      {/* ==================================================================== */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Cột trái: Đồng hồ Pomodoro SVG đồng bộ serverTimestamp */}
        <section className="flex flex-col items-center justify-between rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-5">
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-extrabold ${
                phase === 'WORK'
                  ? 'bg-indigo-100 text-indigo-800'
                  : 'bg-emerald-100 text-emerald-800'
              }`}
            >
              {phase === 'WORK' ? (
                <>
                  <Flame className="h-3.5 w-3.5" /> PHA TẬP TRUNG ({workMinutes} PHÚT)
                </>
              ) : (
                <>
                  <Coffee className="h-3.5 w-3.5" /> GIỜ GIẢI LAO ({breakMinutes} PHÚT)
                </>
              )}
            </span>
          </div>

          <div className="relative my-5 flex h-52 w-52 items-center justify-center">
            <svg className="h-full w-full -rotate-90" viewBox="0 0 200 200">
              <circle cx="100" cy="100" r={ringR} fill="none" stroke="#E2E8F0" strokeWidth="12" />
              <circle
                cx="100"
                cy="100"
                r={ringR}
                fill="none"
                stroke={phase === 'WORK' ? '#4F46E5' : '#10B981'}
                strokeWidth="12"
                strokeLinecap="round"
                strokeDasharray={ringC}
                strokeDashoffset={ringC * (1 - progressRatio)}
                className="transition-all duration-500"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <div className="font-mono text-4xl font-black tracking-tight text-slate-900">
                {formatTimer(secondsLeft)}
              </div>
              <div className="mt-1 text-[11px] font-bold text-slate-500">
                {isRunning ? 'Đang chạy đồng bộ' : 'Đang tạm dừng'}
              </div>
            </div>
          </div>

          <div className="flex w-full flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={handleStartPause}
              className={`inline-flex items-center gap-2 rounded-2xl px-5 py-2.5 text-xs font-extrabold text-white shadow-sm transition ${
                isRunning ? 'bg-amber-600 hover:bg-amber-700' : 'bg-[#3B7A14] hover:bg-emerald-800'
              }`}
            >
              {isRunning ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              <span>{isRunning ? 'Tạm dừng' : 'Bắt đầu'}</span>
            </button>

            <button
              type="button"
              onClick={handleSwitchPhase}
              className="rounded-2xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-extrabold text-slate-800 hover:bg-slate-100"
            >
              Đổi sang {phase === 'WORK' ? 'Giải lao' : 'Tập trung'}
            </button>

            <button
              type="button"
              disabled={savingFocus}
              onClick={handleSaveCurrentSession}
              className="inline-flex items-center gap-1.5 rounded-2xl bg-[#1B3142] px-4 py-2.5 text-xs font-extrabold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{savingFocus ? 'Đang lưu...' : 'Lưu phút học'}</span>
            </button>
          </div>
        </section>

        {/* Cột phải: Peer Checklist + Phòng Chat An toàn */}
        <div className="space-y-6 lg:col-span-7">
          {/* Peer Checklist */}
          <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
              <CheckSquare className="h-5 w-5 text-emerald-600" />
              Mục tiêu phiên học &amp; Xác nhận chéo (Peer Checklist)
            </h2>

            <form onSubmit={handleAddTask} className="mt-3 flex gap-2">
              <input
                type="text"
                value={newTask}
                onChange={(e) => setNewTask(e.target.value)}
                placeholder="VD: Hoàn thành 10 câu hàm số bậc 2..."
                className="flex-1 rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-xl bg-sky-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-sky-700"
              >
                <Plus className="h-4 w-4" /> Thêm
              </button>
            </form>

            <ul className="mt-3 space-y-2">
              {myChecklist.map((item, idx) => (
                <li
                  key={idx}
                  className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2"
                >
                  <label className="flex cursor-pointer items-center gap-2.5 text-xs font-bold text-slate-800">
                    <input
                      type="checkbox"
                      checked={item.done}
                      onChange={() => handleToggleTask(idx)}
                      className="h-4 w-4 accent-[#3B7A14]"
                    />
                    <span className={item.done ? 'text-slate-400 line-through' : ''}>
                      {item.task}
                    </span>
                  </label>
                </li>
              ))}
            </ul>

            {/* Nút xác nhận chéo cho bạn cùng phòng (dùng memberId an toàn ẩn danh) */}
            {liveMembers.filter((m) => m.memberId !== myMemberId).length > 0 && (
              <div className="mt-4 border-t border-slate-100 pt-3">
                <div className="mb-2 text-[11px] font-extrabold uppercase tracking-wide text-slate-500">
                  Xác nhận chéo tiến độ bạn cùng phòng (+15 XP)
                </div>
                <div className="flex flex-wrap gap-2">
                  {liveMembers
                    .filter((m) => m.memberId !== myMemberId)
                    .map((peer) => (
                      <button
                        key={peer.memberId}
                        type="button"
                        onClick={() => void handlePeerVerify(peer.memberId)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-extrabold text-emerald-800 hover:bg-emerald-100"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>
                          Xác nhận cho {peer.displayName} ({peer.peerVerifiedCount})
                        </span>
                      </button>
                    ))}
                </div>
              </div>
            )}
          </section>

          {/* Safe Quick Chat (Masked-Phone Proxy) */}
          <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
                <MessageSquare className="h-5 w-5 text-sky-600" />
                Trao đổi nhanh trong phòng
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                <ShieldCheck className="h-3.5 w-3.5" /> Bảo vệ học đường (chặn SĐT/link ngoài)
              </span>
            </div>

            <div className="mt-3 max-h-56 space-y-2 overflow-y-auto rounded-2xl border border-slate-200 bg-slate-50 p-3">
              {chatMessages.length === 0 ? (
                <p className="py-6 text-center text-xs font-medium text-slate-500">
                  Chưa có tin nhắn nào. Chào các bạn cùng phòng để bắt đầu phiên học nhé!
                </p>
              ) : (
                chatMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-slate-900">
                        {msg.displayName || msg.fullName}
                        {msg.isAnonymous && (
                          <span className="ml-1.5 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
                            Ẩn danh
                          </span>
                        )}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {new Date(msg.createdAt).toLocaleTimeString('vi-VN', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <p className="mt-1 text-slate-800">{msg.content_sanitized}</p>
                    {msg.blocked_pii && (
                      <p className="mt-1 text-[10px] font-bold text-amber-700">
                        ⚠️ Thông tin liên hệ ngoài / số điện thoại đã được ẩn tự động để bảo vệ an toàn học đường.
                      </p>
                    )}
                  </div>
                ))
              )}
            </div>

            <form onSubmit={handleSendRoomChat} className="mt-3 flex gap-2">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Nhắn tin trao đổi bài tập với cả phòng..."
                className="flex-1 rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B3142] px-4 py-2.5 text-xs font-extrabold text-white hover:bg-slate-800"
              >
                <Send className="h-4 w-4" /> Gửi
              </button>
            </form>
          </section>
        </div>
      </div>

      {/* Modal Mời Bạn học thân 1 chạm vào thẳng phòng (bỏ qua mật khẩu & phòng chờ) */}
      {inviteModalOpen && (
        <div
          className="fixed inset-0 z-[88] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-4">
              <div>
                <h3 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
                  <UserPlus className="h-4.5 w-4.5 text-[#3B7A14]" />
                  Mời Bạn học thân vào thẳng
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Vé mời có hiệu lực 24 giờ, giúp bạn thân vào thẳng không cần mật khẩu hay chờ duyệt.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInviteModalOpen(false)}
                className="rounded-xl p-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto p-5">
              {loadingFriends ? (
                <div className="py-8 text-center text-xs font-bold text-slate-500">
                  Đang tải danh sách Bạn học thân...
                </div>
              ) : inviteFriends.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-600">
                  Bạn chưa có Bạn học thân nào được chấp nhận kết bạn. Hãy gửi lời mời kết bạn tại
                  mục <strong>Bạn học &amp; Theo dõi</strong> hoặc chia sẻ mã phòng{' '}
                  <strong className="font-mono text-slate-900">{roomCode}</strong>.
                </div>
              ) : (
                inviteFriends.map((f) => {
                  const directUrl = invitedLinks[f.id];
                  const isBusy = invitingFriendId === f.id;
                  return (
                    <div
                      key={f.id}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-3"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <AvatarSvg avatarJson={f.avatar_json} items={avatarItems} size="sm" />
                        <div className="min-w-0">
                          <div className="truncate text-xs font-extrabold text-slate-900">
                            {f.full_name}
                          </div>
                          <div className="truncate text-[11px] text-slate-500">
                            {f.grade_level ? `Lớp ${f.grade_level} · ` : ''}
                            {f.school_name || 'KIOSTUDY'}
                            {f.focus_mode ? ' · Đang Focus Mode' : ''}
                          </div>
                        </div>
                      </div>

                      {directUrl ? (
                        <button
                          type="button"
                          onClick={() => {
                            const fullUrl =
                              typeof window !== 'undefined'
                                ? `${window.location.origin}${directUrl}`
                                : directUrl;
                            if (typeof navigator !== 'undefined' && navigator.clipboard) {
                              void navigator.clipboard.writeText(fullUrl);
                              toast.success('Đã sao chép liên kết vào thẳng cho bạn thân!');
                            }
                          }}
                          className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-emerald-100 px-3 py-1.5 text-xs font-extrabold text-emerald-900 hover:bg-emerald-200"
                        >
                          <Copy className="h-3.5 w-3.5" /> Đã mời · Copy link
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleInviteBuddy(f.id)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#3B7A14] px-3 py-1.5 text-xs font-extrabold text-white hover:bg-emerald-800 disabled:opacity-60"
                        >
                          <UserPlus className="h-3.5 w-3.5" />
                          <span>{isBusy ? 'Đang gửi...' : 'Mời vào thẳng'}</span>
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal Cài đặt & Chuyển quyền Chủ phòng */}
      <RoomHostControlsModal
        open={hostModalOpen}
        initialTab={hostModalTab}
        roomCode={roomCode}
        visibility={roomDb?.visibility}
        onlineCount={liveMembers.length}
        settings={roomSettings}
        candidates={hostTransferCandidates}
        myMemberId={myMemberId}
        saving={hostActionSaving}
        togglingLock={togglingLock}
        onClose={() => setHostModalOpen(false)}
        onToggleLock={handleQuickToggleLock}
        onSaveSettings={handleSaveHostSettings}
        onTransferHost={handleTransferHost}
        onRequestRegenerateCode={() => setRegenConfirmOpen(true)}
        onRequestDeleteRoom={() => setDeleteConfirmOpen(true)}
      />

      {/* ConfirmModal Đổi mã phòng mới */}
      <ConfirmModal
        open={regenConfirmOpen}
        title="Đổi mã phòng học mới ngay lập tức?"
        description={`Mã hiện tại (${roomCode}) và tất cả lời mời cũ đang chờ sẽ bị vô hiệu hóa ngay. Các bạn đang ngồi học trong phòng vẫn ở lại bình thường và tự động đồng bộ sang mã mới.`}
        confirmText="Đổi mã phòng mới"
        loading={regeneratingCode}
        onConfirm={() => void handleRegenerateRoomCode()}
        onCancel={() => setRegenConfirmOpen(false)}
      />

      {/* ConfirmModal Giải tán phòng an toàn */}
      <ConfirmModal
        open={deleteConfirmOpen}
        title="Xác nhận xóa & giải tán phòng học?"
        description="Phòng sẽ chuyển sang trạng thái Đóng và mọi thành viên sẽ nhận tổng kết phiên học. Hệ thống tự động bảo toàn số phút Pomodoro đang học dở (từ 5 phút trở lên) cùng chuỗi Streak của tất cả thành viên trước khi đóng phòng."
        confirmText="Xóa phòng & Bảo toàn phút học"
        variant="danger"
        loading={deletingRoom}
        onConfirm={() => void handleDeleteRoomConfirmed()}
        onCancel={() => setDeleteConfirmOpen(false)}
      />
    </main>
  );
}

export default function StudyRoomPage() {
  return (
    <RoleGuard>
      <StudyRoomContent />
    </RoleGuard>
  );
}
