'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import type { Socket } from 'socket.io-client';
import {
  ArrowLeft,
  CheckCircle2,
  CheckSquare,
  Clock,
  Coffee,
  MessageSquare,
  Pause,
  Play,
  Plus,
  Save,
  Send,
  ShieldAlert,
  ThumbsUp,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import { createNamespaceSocket, disconnectSocket } from '@/lib/socket';
import { playPomodoroChime } from '@/lib/sound';
import { useAuth, type AvatarConfig } from '@/contexts/AuthContext';
import RoleGuard from '@/components/RoleGuard';
import AvatarSvg from '@/components/AvatarSvg';
import { useToast } from '@/components/ui/ToastProvider';

interface ChecklistItem {
  task: string;
  done: boolean;
}

interface RoomMember {
  userId: number;
  fullName: string;
  avatarJson: AvatarConfig | null;
  checklist: ChecklistItem[];
  peerVerifiedCount: number;
  focusedMinutes?: number;
}

interface RoomChatMessage {
  id: string;
  userId: number;
  fullName: string;
  content_sanitized: string;
  blocked_pii: boolean;
  createdAt: string;
}

interface RoomDbInfo {
  id: number;
  room_code: string;
  title: string;
  pomodoro_work_min: number;
  pomodoro_break_min: number;
  members: Array<{
    user_id: number;
    full_name: string;
    avatar_json: AvatarConfig | null;
    checklist_json: ChecklistItem[] | null;
    peer_verified_count: number;
    focused_minutes: number;
  }>;
}

function formatClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function StudyRoomPageContent() {
  const params = useParams();
  const roomCode = decodeURIComponent(String(params?.code || 'PHC-10A5')).toUpperCase();
  const { user, avatarItems, refreshUser } = useAuth();
  const toast = useToast();

  const socketRef = useRef<Socket | null>(null);
  const [roomDb, setRoomDb] = useState<RoomDbInfo | null>(null);
  const [connected, setConnected] = useState(false);

  const [phase, setPhase] = useState<'WORK' | 'BREAK'>('WORK');
  const [workMinutes, setWorkMinutes] = useState(25);
  const [breakMinutes, setBreakMinutes] = useState(5);
  const [secondsLeft, setSecondsLeft] = useState(25 * 60);
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [isRunning, setIsRunning] = useState(false);
  const [muted, setMuted] = useState(false);
  const [savingFocus, setSavingFocus] = useState(false);

  const [members, setMembers] = useState<RoomMember[]>([]);
  const [myChecklist, setMyChecklist] = useState<ChecklistItem[]>([
    { task: 'Hoàn thành 1 phiên Pomodoro 25 phút tập trung', done: false },
  ]);
  const [newTask, setNewTask] = useState('');

  // Quick Safe Room Chat
  const [chatMessages, setChatMessages] = useState<RoomChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');

  const completedSessionRef = useRef(false);

  const persistFocusMinutes = useCallback(
    async (minutesToLog: number) => {
      if (!user || minutesToLog <= 0 || savingFocus) return;
      setSavingFocus(true);
      try {
        const res = await apiFetch<{ message: string; total_focused_minutes: number }>(
          `/api/social/rooms/${roomDb?.id || roomCode}/focus-log`,
          {
            method: 'POST',
            body: { minutes: minutesToLog },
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

  // Load persisted room metadata if available
  useEffect(() => {
    if (!user) return;
    async function loadRoomDb() {
      try {
        const res = await apiFetch<{ room: RoomDbInfo }>(`/api/social/rooms/${roomCode}`);
        setRoomDb(res.room);
        const wMin = res.room.pomodoro_work_min || 25;
        const bMin = res.room.pomodoro_break_min || 5;
        setWorkMinutes(wMin);
        setBreakMinutes(bMin);
        setSecondsLeft(wMin * 60);
        const me = res.room.members.find((m) => m.user_id === user?.id);
        if (me?.checklist_json && Array.isArray(me.checklist_json) && me.checklist_json.length > 0) {
          setMyChecklist(me.checklist_json);
        }
        setMembers(
          res.room.members.map((m) => ({
            userId: m.user_id,
            fullName: m.full_name,
            avatarJson: m.avatar_json,
            checklist: Array.isArray(m.checklist_json) ? m.checklist_json : [],
            peerVerifiedCount: m.peer_verified_count || 0,
            focusedMinutes: m.focused_minutes || 0,
          }))
        );
      } catch {
        // Custom room code not in DB still works smoothly over Socket.IO
      }
    }
    void loadRoomDb();
  }, [roomCode, user]);

  // Connect Socket.IO /study-room namespace
  useEffect(() => {
    const socket = createNamespaceSocket('/study-room');
    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      socket.emit('room:join', {
        roomCode,
        userId: user?.id || 0,
        fullName: user?.full_name || 'Thành viên KIOSTUDY',
        avatarJson: user?.student_profile?.avatar_json || null,
        workMinutes,
        breakMinutes,
      });
    });

    socket.on('disconnect', () => setConnected(false));

    socket.on(
      'room:state',
      (state: {
        phase: 'WORK' | 'BREAK';
        workMinutes?: number;
        breakMinutes?: number;
        secondsLeft: number;
        isRunning: boolean;
        serverTimestamp?: number;
        endsAt?: number | null;
        members: Record<string, RoomMember>;
      }) => {
        setPhase(state.phase);
        if (state.workMinutes) setWorkMinutes(state.workMinutes);
        if (state.breakMinutes) setBreakMinutes(state.breakMinutes);
        setIsRunning(state.isRunning);
        setEndsAt(state.endsAt ?? null);
        if (state.serverTimestamp) {
          setClockOffsetMs(state.serverTimestamp - Date.now());
        }
        setSecondsLeft(state.secondsLeft);
        if (state.members) setMembers(Object.values(state.members));
      }
    );

    socket.on(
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
          if (prev !== p.phase) playPomodoroChime(muted);
          return p.phase;
        });
        if (p.workMinutes) setWorkMinutes(p.workMinutes);
        if (p.breakMinutes) setBreakMinutes(p.breakMinutes);
        setIsRunning(p.isRunning);
        setEndsAt(p.endsAt ?? null);
        if (p.serverTimestamp) {
          setClockOffsetMs(p.serverTimestamp - Date.now());
        }
        setSecondsLeft(p.secondsLeft);
        completedSessionRef.current = false;
      }
    );

    socket.on('checklist:updated', (payload: { members?: Record<string, RoomMember> }) => {
      if (payload.members) setMembers(Object.values(payload.members));
    });

    socket.on('room:chat_message', (msg: RoomChatMessage) => {
      setChatMessages((prev) => [...prev.slice(-49), msg]);
    });

    return () => {
      disconnectSocket(socket);
      socketRef.current = null;
    };
  }, [roomCode, user?.id, user?.full_name, user?.student_profile?.avatar_json, workMinutes, breakMinutes, muted]);

  // Server-timestamp synced countdown tick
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
          playPomodoroChime(muted);
          if (phase === 'WORK') {
            void persistFocusMinutes(workMinutes);
          }
        }
      } else {
        setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
      }
    }, 500);
    return () => clearInterval(timer);
  }, [isRunning, endsAt, clockOffsetMs, muted, phase, workMinutes, persistFocusMinutes]);

  function handleStartPause() {
    if (!socketRef.current) return;
    if (isRunning) {
      socketRef.current.emit('pomodoro:pause', { roomCode, secondsLeft });
    } else {
      socketRef.current.emit('pomodoro:start', { roomCode, secondsLeft });
    }
  }

  function handleSwitchPhase() {
    if (!socketRef.current) return;
    const nextPhase = phase === 'WORK' ? 'BREAK' : 'WORK';
    socketRef.current.emit('pomodoro:switch_phase', { roomCode, phase: nextPhase });
  }

  function handleSaveCurrentSession() {
    const totalSec = workMinutes * 60;
    const elapsedMin = Math.max(1, Math.round((totalSec - secondsLeft) / 60));
    void persistFocusMinutes(elapsedMin);
  }

  async function syncChecklist(updated: ChecklistItem[]) {
    setMyChecklist(updated);
    socketRef.current?.emit('checklist:update', {
      roomCode,
      userId: user?.id,
      checklist: updated,
    });
    if (roomDb?.id && user) {
      try {
        await apiFetch(`/api/social/rooms/${roomDb.id}/checklist`, {
          method: 'PATCH',
          body: { checklist: updated },
        });
      } catch {
        // ignore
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
    const next = myChecklist.map((item, i) =>
      i === idx ? { ...item, done: !item.done } : item
    );
    void syncChecklist(next);
  }

  async function handlePeerVerify(targetUserId: number) {
    if (!targetUserId || targetUserId === user?.id) return;
    socketRef.current?.emit('checklist:peer_verify', { roomCode, targetUserId });
    toast.success('Đã gửi xác nhận chéo cho bạn cùng phòng!');
    if (roomDb?.id && user) {
      try {
        await apiFetch(`/api/social/rooms/${roomDb.id}/checklist`, {
          method: 'PATCH',
          body: { peer_verify_user_id: targetUserId },
        });
      } catch {
        // ignore
      }
    }
  }

  function handleSendRoomChat(e: React.FormEvent) {
    e.preventDefault();
    if (!chatInput.trim() || !socketRef.current) return;
    socketRef.current.emit('room:chat', {
      roomCode,
      userId: user?.id || 0,
      fullName: user?.full_name || 'Thành viên',
      content: chatInput.trim(),
    });
    setChatInput('');
  }

  const totalPhaseSec = (phase === 'WORK' ? workMinutes : breakMinutes) * 60;
  const progressRatio = Math.max(0, Math.min(1, secondsLeft / Math.max(1, totalPhaseSec)));
  const ringR = 88;
  const ringC = 2 * Math.PI * ringR;

  return (
    <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href="/social"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Quay lại Học tập Xã hội
          </Link>
          <h1 className="mt-1 text-2xl font-extrabold text-slate-900">
            {roomDb?.title || `Phòng học Pomodoro ${roomCode}`}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setMuted((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            {muted ? <VolumeX className="h-4 w-4 text-rose-500" /> : <Volume2 className="h-4 w-4 text-indigo-600" />}
            <span>{muted ? 'Đang tắt chuông' : 'Chuông báo bật'}</span>
          </button>

          <span className="rounded-xl bg-indigo-100 px-3 py-1.5 font-mono text-xs font-extrabold text-indigo-800">
            Mã phòng: {roomCode}
          </span>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold ${
              connected ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
            }`}
          >
            <span className={`h-2 w-2 rounded-full ${connected ? 'bg-emerald-500' : 'bg-amber-500'}`} />
            {connected ? 'Đã kết nối phòng học' : 'Đang kết nối...'}
          </span>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Circular SVG Pomodoro Clock — Tông rừng cỏ yên tĩnh & trời dịu */}
        <section className="relative flex flex-col items-center justify-between overflow-hidden rounded-3xl border-2 border-meadow-700 bg-gradient-to-br from-[#1B3A10] via-[#2D5E18] to-[#0369A1] p-8 text-center text-white shadow-kio-hover lg:col-span-5">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-16 h-56 w-56 rounded-full bg-sky-300/20 blur-3xl"
          />
          <span className="relative inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3.5 py-1 text-xs font-extrabold uppercase tracking-wider ring-1 ring-white/20 backdrop-blur">
            {phase === 'WORK' ? (
              <>
                <Clock className="h-3.5 w-3.5 text-amber-300" /> Pha Tập trung ({workMinutes} phút)
              </>
            ) : (
              <>
                <Coffee className="h-3.5 w-3.5 text-emerald-300" /> Pha Nghỉ giải lao ({breakMinutes} phút)
              </>
            )}
          </span>

          {/* Circular SVG Progress Ring */}
          <div className="relative my-6 flex h-56 w-56 items-center justify-center">
            <svg viewBox="0 0 200 200" className="h-full w-full -rotate-90 drop-shadow-md">
              <circle cx="100" cy="100" r={ringR} fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth="12" />
              <circle
                cx="100"
                cy="100"
                r={ringR}
                fill="none"
                stroke={phase === 'WORK' ? '#FBBF24' : '#34D399'}
                strokeWidth="12"
                strokeLinecap="round"
                strokeDasharray={ringC}
                strokeDashoffset={ringC * (1 - progressRatio)}
                className="transition-all duration-500"
              />
            </svg>
            <div className="absolute text-center">
              <div className="kio-num font-mono text-5xl font-extrabold tracking-tight">
                {formatClock(secondsLeft)}
              </div>
              <div className="mt-1 text-xs font-semibold text-sky-100">
                {isRunning ? 'Đang đồng bộ cả phòng' : 'Đang tạm dừng'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={handleStartPause}
              className="inline-flex items-center gap-2 rounded-2xl bg-amber-400 px-5 py-3 text-sm font-extrabold text-slate-950 shadow-md transition hover:bg-amber-300"
            >
              {isRunning ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              <span>{isRunning ? 'Tạm dừng' : 'Bắt đầu'}</span>
            </button>

            <button
              type="button"
              onClick={handleSwitchPhase}
              className="inline-flex items-center gap-2 rounded-2xl bg-white/15 px-4 py-3 text-xs font-bold text-white backdrop-blur hover:bg-white/25"
            >
              <Coffee className="h-4 w-4" />
              <span>Đổi pha {phase === 'WORK' ? 'Nghỉ' : 'Học'}</span>
            </button>
          </div>

          {user && (
            <button
              type="button"
              disabled={savingFocus}
              onClick={handleSaveCurrentSession}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/90 px-4 py-2 text-xs font-extrabold text-white transition hover:bg-emerald-500 disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{savingFocus ? 'Đang lưu...' : 'Kết thúc & Lưu phút tập trung'}</span>
            </button>
          )}
        </section>

        {/* Right: Members + Peer Checklist + Quick Safe Chat */}
        <section className="space-y-5 lg:col-span-7">
          {/* Room Members */}
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
              <Users className="h-4 w-4 text-indigo-600" />
              Thành viên đang học chung ({members.length})
            </h2>

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {members.map((m, idx) => (
                <div
                  key={`${m.userId}-${idx}`}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-slate-100 bg-slate-50 p-3"
                >
                  <div className="flex items-center gap-2.5">
                    <AvatarSvg avatarJson={m.avatarJson} items={avatarItems} size="sm" />
                    <div>
                      <div className="text-xs font-extrabold text-slate-900">{m.fullName}</div>
                      <div className="text-[11px] font-semibold text-slate-500">
                        {m.focusedMinutes || 0} phút · {m.peerVerifiedCount} xác nhận chéo
                      </div>
                    </div>
                  </div>

                  {user && m.userId > 0 && m.userId !== user.id && (
                    <button
                      type="button"
                      onClick={() => void handlePeerVerify(m.userId)}
                      className="inline-flex items-center gap-1 rounded-xl bg-emerald-100 px-2.5 py-1.5 text-[11px] font-extrabold text-emerald-800 hover:bg-emerald-200"
                    >
                      <ThumbsUp className="h-3 w-3" /> Xác nhận
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Peer Checklist */}
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
              <CheckSquare className="h-4 w-4 text-emerald-600" />
              Bảng Theo dõi chéo bài tập (Peer Checklist)
            </h2>

            <form onSubmit={handleAddTask} className="mt-3 flex gap-2">
              <input
                type="text"
                value={newTask}
                onChange={(e) => setNewTask(e.target.value)}
                placeholder="Thêm mục tiêu cần xong trong phiên này..."
                className="flex-1 rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-indigo-700"
              >
                <Plus className="h-4 w-4" /> Thêm
              </button>
            </form>

            <div className="mt-3 space-y-2">
              {myChecklist.map((item, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => handleToggleTask(idx)}
                  className={`flex w-full items-center gap-3 rounded-xl border px-3.5 py-2 text-left text-xs font-semibold transition ${
                    item.done
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800 line-through'
                      : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-white'
                  }`}
                >
                  <CheckCircle2
                    className={`h-4 w-4 shrink-0 ${
                      item.done ? 'text-emerald-600' : 'text-slate-300'
                    }`}
                  />
                  <span>{item.task}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Quick Safe Room Chat */}
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
              <MessageSquare className="h-4 w-4 text-sky-600" />
              Trao đổi nhanh trong phòng (An toàn học đường)
            </h2>

            <div className="mt-3 max-h-40 space-y-2 overflow-y-auto rounded-2xl bg-slate-50 p-3">
              {chatMessages.length === 0 ? (
                <p className="text-center text-xs text-slate-400">
                  Chưa có tin nhắn nào. Nhắn lời động viên bạn cùng phòng nhé!
                </p>
              ) : (
                chatMessages.map((m) => (
                  <div key={m.id} className="text-xs">
                    <span className="font-extrabold text-indigo-700">{m.fullName}: </span>
                    <span className="text-slate-800">{m.content_sanitized}</span>
                    {m.blocked_pii && (
                      <span className="ml-1.5 inline-flex items-center gap-0.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                        <ShieldAlert className="h-3 w-3" /> Đã ẩn SĐT/Link
                      </span>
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
                placeholder="Nhắn trao đổi nhanh về bài học..."
                className="flex-1 rounded-xl border border-slate-300 px-3.5 py-2 text-xs focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!chatInput.trim()}
                className="inline-flex items-center gap-1 rounded-xl bg-sky-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-sky-700 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" /> Gửi
              </button>
            </form>
          </div>
        </section>
      </div>
    </main>
  );
}

export default function StudyRoomPage() {
  return (
    <RoleGuard>
      <StudyRoomPageContent />
    </RoleGuard>
  );
}
