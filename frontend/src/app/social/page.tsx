'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  Clock,
  EyeOff,
  Flame,
  Gamepad2,
  Globe,
  KeyRound,
  Lock,
  PlusCircle,
  Search,
  Shield,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import { createNamespaceSocket, disconnectSocket } from '@/lib/socket';
import { useAuth, type AvatarConfig } from '@/contexts/AuthContext';
import RoleGuard from '@/components/RoleGuard';
import AvatarSvg from '@/components/AvatarSvg';
import SocialConnectionsPanel from '@/components/social/SocialConnectionsPanel';
import ConfirmModal from '@/components/ui/ConfirmModal';
import {
  MeadowHeroBackdrop,
  WildlifeMascot,
  WoodenSignBadge,
} from '@/components/theme/WildlifeTheme';
import { useToast } from '@/components/ui/ToastProvider';
import { roomAudioEngine } from '@/lib/roomAudioEngine';

interface SubjectOption {
  id: number;
  grade_level: number;
  subject_name: string;
}

interface MatchedPeer {
  user_id: number;
  full_name: string;
  school_name: string | null;
  grade_level: number;
  target_exam: string;
  xp_points: number;
  streak_days: number;
  avatar_json: AvatarConfig | null;
  compatibility_pct: number;
  gap_profile: {
    concept_gap_pct: number;
    operation_gap_pct: number;
    comprehension_gap_pct: number;
  };
  complementarity_note: string;
}

interface StudyRoomItem {
  id: number;
  host_id: number;
  is_host?: boolean;
  room_code: string;
  title: string;
  room_type: 'MATCH_1_1' | 'GROUP_FRIENDS' | 'CLUSTER_1_N';
  visibility: 'PUBLIC' | 'FRIENDS_SCHOOL' | 'PRIVATE';
  has_password: boolean;
  is_locked: boolean;
  require_host_approval?: boolean;
  room_mode: 'STRICT_FOCUS' | 'OPEN_DISCUSSION';
  allow_camera: boolean;
  allow_mic: boolean;
  allow_anonymous: boolean;
  allow_break_games: boolean;
  pomodoro_work_min: number;
  pomodoro_break_min: number;
  max_members: number;
  host_name: string;
  subject_name: string | null;
  online_count?: number;
  active_member_count: number;
  member_count: number;
}

function SocialPageContent() {
  const { user, loading: authLoading, avatarItems } = useAuth();
  const router = useRouter();
  const toast = useToast();

  const [subjects, setSubjects] = useState<SubjectOption[]>([]);
  const [rooms, setRooms] = useState<StudyRoomItem[]>([]);
  const [privateRooms, setPrivateRooms] = useState<StudyRoomItem[]>([]);
  const [matches, setMatches] = useState<MatchedPeer[]>([]);
  const [myGapProfile, setMyGapProfile] = useState<{
    concept_gap_pct: number;
    operation_gap_pct: number;
    comprehension_gap_pct: number;
  } | null>(null);
  const [matchLoading, setMatchLoading] = useState(false);

  // Match filters
  const [gradeLevel, setGradeLevel] = useState<number>(10);
  const [subjectGradeId, setSubjectGradeId] = useState<string>('17');
  const [targetExam, setTargetExam] = useState<string>('FINAL');

  // Create room form (nâng cấp đầy đủ)
  const [roomTitle, setRoomTitle] = useState('');
  const [roomType, setRoomType] = useState<'MATCH_1_1' | 'GROUP_FRIENDS' | 'CLUSTER_1_N'>(
    'GROUP_FRIENDS'
  );
  const [pomodoroPreset, setPomodoroPreset] = useState<'25/5' | '50/10'>('25/5');
  const [maxMembers, setMaxMembers] = useState<number>(8);
  const [visibility, setVisibility] = useState<'PUBLIC' | 'FRIENDS_SCHOOL' | 'PRIVATE'>('PUBLIC');
  const [roomPassword, setRoomPassword] = useState('');
  const [requireHostApproval, setRequireHostApproval] = useState(false);
  const [roomMode, setRoomMode] = useState<'STRICT_FOCUS' | 'OPEN_DISCUSSION'>('STRICT_FOCUS');
  const [allowCamera, setAllowCamera] = useState(true);
  const [allowMic, setAllowMic] = useState(true);
  const [allowAnonymous, setAllowAnonymous] = useState(true);
  const [allowBreakGames, setAllowBreakGames] = useState(true);
  const [creatingRoom, setCreatingRoom] = useState(false);

  // Join by 6-char code
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [joinPasswordInput, setJoinPasswordInput] = useState('');
  const [showJoinPasswordField, setShowJoinPasswordField] = useState(false);
  const [joinCodeAnonymous, setJoinCodeAnonymous] = useState(false);
  const [joiningRoomCode, setJoiningRoomCode] = useState<string | null>(null);
  const [anonPrefByRoom, setAnonPrefByRoom] = useState<Record<string, boolean>>({});

  const [notice, setNotice] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'rooms' | 'connections' | 'coop'>('rooms');
  const [deleteTargetRoom, setDeleteTargetRoom] = useState<StudyRoomItem | null>(null);
  const [deletingRoom, setDeletingRoom] = useState(false);
  const lobbyRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadRooms = useCallback(
    async (silent = false) => {
      if (!user) return;
      try {
        const [pubRes, privRes] = await Promise.all([
          apiFetch<{ rooms: StudyRoomItem[] }>('/api/social/rooms'),
          apiFetch<{ rooms: StudyRoomItem[] }>('/api/social/rooms?scope=my_private'),
        ]);
        setRooms(pubRes.rooms || []);
        setPrivateRooms(privRes.rooms || []);
      } catch (err) {
        if (!silent) {
          toast.error(
            err instanceof ApiError ? err.message : 'Không thể tải danh sách phòng học lúc này.'
          );
        }
      }
    },
    [toast, user]
  );

  useEffect(() => {
    async function loadSubjects() {
      try {
        const res = await apiFetch<{ subjects: SubjectOption[] }>('/api/curriculum/subjects');
        setSubjects(res.subjects || []);
      } catch (err) {
        console.warn('[social] loadSubjects error:', err);
      }
    }
    void loadSubjects();
  }, []);

  useEffect(() => {
    if (!user) return;
    if (user.student_profile?.grade_level) {
      setGradeLevel(user.student_profile.grade_level);
    }
    void loadRooms(false);

    // Đồng bộ sĩ số online thực tế: Socket lobby + focus/visibilitychange + làm mới định kỳ 10s
    const sock = createNamespaceSocket('/study-room');
    sock.on('connect', () => {
      sock.emit('lobby:subscribe');
    });
    sock.on('lobby:rooms_changed', () => {
      if (lobbyRefreshTimerRef.current) clearTimeout(lobbyRefreshTimerRef.current);
      lobbyRefreshTimerRef.current = setTimeout(() => {
        void loadRooms(true);
      }, 250);
    });

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void loadRooms(true);
      }
    };
    const onFocus = () => {
      void loadRooms(true);
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);

    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadRooms(true);
      }
    }, 10_000);

    return () => {
      if (lobbyRefreshTimerRef.current) clearTimeout(lobbyRefreshTimerRef.current);
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      sock.emit('lobby:unsubscribe');
      disconnectSocket(sock);
    };
  }, [user, loadRooms]);

  async function handleConfirmDeleteRoom() {
    if (!deleteTargetRoom) return;
    setDeletingRoom(true);
    try {
      const code = deleteTargetRoom.room_code;
      const res = await apiFetch<{ message: string; deleted?: boolean }>(
        `/api/social/rooms/${encodeURIComponent(code)}`,
        { method: 'DELETE' }
      );
      setRooms((prev) => prev.filter((r) => r.room_code !== code));
      setPrivateRooms((prev) => prev.filter((r) => r.room_code !== code));
      setDeleteTargetRoom(null);
      toast.success(res.message || `Đã xóa phòng học ${code}.`);
      void loadRooms(true);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể xóa phòng học lúc này.');
    } finally {
      setDeletingRoom(false);
    }
  }

  async function handleFindMatches(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setMatchLoading(true);
    setNotice(null);
    try {
      const res = await apiFetch<{
        matches: MatchedPeer[];
        my_gap_profile?: {
          concept_gap_pct: number;
          operation_gap_pct: number;
          comprehension_gap_pct: number;
        };
      }>('/api/social/match', {
        method: 'POST',
        body: {
          grade_level: gradeLevel,
          subject_grade_id: subjectGradeId ? Number(subjectGradeId) : undefined,
        },
      });
      setMatches(res.matches || []);
      if (res.my_gap_profile) setMyGapProfile(res.my_gap_profile);
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : 'Không thể tìm bạn học.');
    } finally {
      setMatchLoading(false);
    }
  }

  async function handlePairAndOpenRoom(peer: MatchedPeer) {
    setCreatingRoom(true);
    setNotice(null);
    void roomAudioEngine.unlockAudio();
    try {
      const res = await apiFetch<{ room: { room_code: string } }>('/api/social/rooms', {
        method: 'POST',
        body: {
          title: `Học 1:1 cùng ${peer.full_name} (Lớp ${peer.grade_level})`,
          room_type: 'MATCH_1_1',
          subject_grade_id: subjectGradeId ? Number(subjectGradeId) : undefined,
          pomodoro_work_min: 25,
          pomodoro_break_min: 5,
          max_members: 2,
          visibility: 'PUBLIC',
          room_mode: 'STRICT_FOCUS',
        },
      });
      router.push(`/social/room/${res.room.room_code}`);
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : 'Không thể mở phòng 1:1.');
    } finally {
      setCreatingRoom(false);
    }
  }

  async function handleCreateRoom(e: React.FormEvent) {
    e.preventDefault();
    if (!roomTitle.trim()) return;
    setCreatingRoom(true);
    setNotice(null);
    void roomAudioEngine.unlockAudio();

    const [workMin, breakMin] = pomodoroPreset === '50/10' ? [50, 10] : [25, 5];
    const effectiveMax = roomType === 'MATCH_1_1' ? 2 : Math.max(2, Math.min(12, maxMembers));

    try {
      const res = await apiFetch<{ room: { room_code: string } }>('/api/social/rooms', {
        method: 'POST',
        body: {
          title: roomTitle.trim(),
          room_type: roomType,
          subject_grade_id: subjectGradeId ? Number(subjectGradeId) : undefined,
          pomodoro_work_min: workMin,
          pomodoro_break_min: breakMin,
          max_members: effectiveMax,
          max_media_slots: Math.min(6, effectiveMax),
          visibility,
          room_password: visibility === 'PRIVATE' && roomPassword.trim() ? roomPassword.trim() : null,
          require_host_approval: visibility === 'PRIVATE' ? requireHostApproval : false,
          room_mode: roomMode,
          allow_camera: allowCamera,
          allow_mic: allowMic,
          allow_anonymous: allowAnonymous,
          auto_mute_in_focus: roomMode === 'STRICT_FOCUS',
          allow_break_games: allowBreakGames,
        },
      });
      toast.success(`Đã mở phòng học ${res.room.room_code}!`);
      router.push(`/social/room/${res.room.room_code}`);
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : 'Không thể tạo phòng học nhóm.');
    } finally {
      setCreatingRoom(false);
    }
  }

  async function handleJoinRoomCard(room: StudyRoomItem) {
    void roomAudioEngine.unlockAudio();
    const wantAnon = Boolean(room.allow_anonymous && anonPrefByRoom[room.room_code]);
    if (room.has_password && room.visibility !== 'PRIVATE') {
      router.push(`/social/room/${room.room_code}${wantAnon ? '?anon=1' : ''}`);
      return;
    }

    setJoiningRoomCode(room.room_code);
    setNotice(null);
    try {
      const res = await apiFetch<{ status?: string; message: string; room_code: string }>(
        `/api/social/rooms/${room.room_code}/join`,
        {
          method: 'POST',
          body: { join_anonymous: wantAnon },
        }
      );
      if (res.status === 'WAITING_APPROVAL') {
        toast.info(res.message);
        router.push(`/social/room/${res.room_code}?waiting=1${wantAnon ? '&anon=1' : ''}`);
        return;
      }
      toast.success(res.message);
      router.push(`/social/room/${res.room_code}`);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'INVALID_ROOM_PASSWORD') {
        router.push(`/social/room/${room.room_code}${wantAnon ? '?anon=1' : ''}`);
        return;
      }
      const msg = err instanceof ApiError ? err.message : 'Không thể vào phòng học.';
      setNotice(msg);
      toast.error(msg);
    } finally {
      setJoiningRoomCode(null);
    }
  }

  async function handleJoinByCode(e: React.FormEvent) {
    e.preventDefault();
    const cleanCode = joinCodeInput.trim().toUpperCase();
    if (!cleanCode) return;
    void roomAudioEngine.unlockAudio();

    setJoiningRoomCode(cleanCode);
    setNotice(null);
    try {
      const res = await apiFetch<{ status?: string; message: string; room_code: string }>(
        `/api/social/rooms/${cleanCode}/join`,
        {
          method: 'POST',
          body: {
            room_password: joinPasswordInput.trim() || undefined,
            join_anonymous: joinCodeAnonymous,
          },
        }
      );
      if (res.status === 'WAITING_APPROVAL') {
        toast.info(res.message);
        router.push(
          `/social/room/${res.room_code}?waiting=1${joinCodeAnonymous ? '&anon=1' : ''}`
        );
        return;
      }
      toast.success(res.message);
      router.push(`/social/room/${res.room_code}`);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'INVALID_ROOM_PASSWORD') {
          setShowJoinPasswordField(true);
        }
        setNotice(err.message);
        toast.error(err.message);
      } else {
        setNotice('Không thể vào phòng với mã đã nhập.');
      }
    } finally {
      setJoiningRoomCode(null);
    }
  }

  if (authLoading) {
    return (
      <main className="mx-auto max-w-6xl px-4 py-12 text-center text-sm text-slate-500">
        Đang tải không gian Học tập Xã hội...
      </main>
    );
  }

  if (!user) {
    return (
      <main className="mx-auto max-w-xl px-4 py-16 text-center">
        <div className="rounded-3xl border border-slate-200 bg-white p-8 shadow-sm">
          <Users className="mx-auto h-12 w-12 text-indigo-600" />
          <h1 className="mt-3 text-xl font-extrabold text-slate-900">
            Đăng nhập để Matching 1:1 &amp; Học nhóm Pomodoro
          </h1>
          <Link
            href="/auth"
            className="mt-5 inline-flex items-center gap-2 rounded-2xl bg-indigo-600 px-6 py-3 text-sm font-extrabold text-white"
          >
            Đăng nhập ngay <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6">
      <section className="relative overflow-hidden rounded-3xl border-2 border-[#C3E6F8] p-6 pb-12 text-slate-900 shadow-kio-card sm:p-8 sm:pb-14">
        <MeadowHeroBackdrop compact />
        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <WildlifeMascot animal="giraffe" size={82} className="hidden sm:block" />
            <div>
              <WoodenSignBadge icon={<Sparkles className="h-3.5 w-3.5" />}>
                PHÒNG HỌC TƯƠNG TÁC ĐA PHƯƠNG TIỆN &amp; MATCHING 1:1
              </WoodenSignBadge>
              <h1 className="font-display mt-2 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
                Học tập Xã hội – Ghép bạn &amp; Phòng Pomodoro Tương tác
              </h1>
              <p className="mt-1 max-w-2xl text-xs font-medium text-slate-700 sm:text-sm">
                Bàn học trực tiếp Camera/Mic P2P, chế độ Ẩn danh bảo vệ danh tính, âm thanh tập trung
                Web Audio API và 4 Mini-game học thuật giờ giải lao.
              </p>
            </div>
          </div>
        </div>
      </section>

      {notice && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-bold text-rose-700">
          {notice}
        </div>
      )}

      {/* Thanh chuyển tab Học tập Xã hội */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200/90 bg-white p-1.5 shadow-sm">
        {[
          { id: 'rooms', label: 'Matching 1:1 & Phòng Pomodoro' },
          { id: 'connections', label: 'Bạn học & Theo dõi' },
          { id: 'coop', label: 'Nhiệm vụ Tổ đội Tuần (Study Co-op)' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id as 'rooms' | 'connections' | 'coop')}
            className={`rounded-xl px-4 py-2 text-xs font-extrabold transition sm:text-sm ${
              activeTab === t.id
                ? 'bg-[#3B7A14] text-white shadow-sm'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {activeTab === 'connections' && (
        <SocialConnectionsPanel mode="connections" activeRoomCode={rooms[0]?.room_code || null} />
      )}

      {activeTab === 'coop' && (
        <SocialConnectionsPanel mode="coop" activeRoomCode={rooms[0]?.room_code || null} />
      )}

      {activeTab === 'rooms' && (
        <>
          {/* Matching 1:1 Section */}
          <section className="kio-card p-6">
            <form onSubmit={(e) => void handleFindMatches(e)} className="grid gap-4 md:grid-cols-4">
              <div>
                <label className="mb-1.5 block text-xs font-bold text-slate-700">
                  Khối lớp (6–12)
                </label>
                <select
                  value={gradeLevel}
                  onChange={(e) => setGradeLevel(Number(e.target.value))}
                  className="kio-input font-semibold"
                >
                  {[6, 7, 8, 9, 10, 11, 12].map((g) => (
                    <option key={g} value={g}>
                      Lớp {g}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-bold text-slate-700">Môn học</label>
                <select
                  value={subjectGradeId}
                  onChange={(e) => setSubjectGradeId(e.target.value)}
                  className="kio-input font-semibold"
                >
                  {subjects.map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.subject_name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-bold text-slate-700">
                  Mục tiêu kỳ thi
                </label>
                <select
                  value={targetExam}
                  onChange={(e) => setTargetExam(e.target.value)}
                  className="kio-input font-semibold"
                >
                  <option value="MIDTERM">Thi Giữa kỳ</option>
                  <option value="FINAL">Thi Cuối kỳ</option>
                  <option value="GRADE10">Ôn thi vào 10</option>
                  <option value="THPTQG">Ôn thi THPTQG</option>
                  <option value="HSG">Bồi dưỡng HSG</option>
                </select>
              </div>

              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={matchLoading}
                  className="kio-btn-primary w-full py-3 text-sm"
                >
                  <Search className="h-4 w-4" />
                  <span>{matchLoading ? 'Đang quét bạn học...' : 'Tìm bạn học 1:1'}</span>
                </button>
              </div>
            </form>

            {matches.length > 0 && (
              <div className="mt-6 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {matches.map((peer) => (
                  <div
                    key={peer.user_id}
                    className="flex flex-col justify-between rounded-2xl border border-indigo-200 bg-indigo-50/40 p-5"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <AvatarSvg avatarJson={peer.avatar_json} items={avatarItems} size="sm" />
                          <div>
                            <h3 className="text-sm font-extrabold text-slate-900">
                              {peer.full_name}
                            </h3>
                            <p className="text-[11px] font-medium text-slate-600">
                              Lớp {peer.grade_level} · {peer.school_name || 'KIOSTUDY'}
                            </p>
                          </div>
                        </div>
                        <span className="rounded-full bg-emerald-600 px-2.5 py-1 text-xs font-extrabold text-white">
                          {peer.compatibility_pct}% hợp
                        </span>
                      </div>

                      <p className="mt-3 text-xs leading-relaxed text-slate-700">
                        {peer.complementarity_note}
                      </p>

                      <div className="mt-3 space-y-1.5 rounded-xl bg-white p-3 text-[11px] ring-1 ring-indigo-100">
                        <div className="font-extrabold text-indigo-800">
                          So sánh bù trừ 3 trục (Bạn vs {peer.full_name.split(' ').slice(-1)[0]})
                        </div>
                        {[
                          {
                            label: 'Khái niệm',
                            mine: myGapProfile?.concept_gap_pct ?? 40,
                            theirs: peer.gap_profile.concept_gap_pct,
                          },
                          {
                            label: 'Thao tác',
                            mine: myGapProfile?.operation_gap_pct ?? 35,
                            theirs: peer.gap_profile.operation_gap_pct,
                          },
                          {
                            label: 'Đọc hiểu',
                            mine: myGapProfile?.comprehension_gap_pct ?? 25,
                            theirs: peer.gap_profile.comprehension_gap_pct,
                          },
                        ].map((row) => (
                          <div
                            key={row.label}
                            className="flex items-center justify-between text-slate-600"
                          >
                            <span className="font-semibold">{row.label}</span>
                            <span className="font-mono font-bold">
                              <span className="text-indigo-700">{row.mine}%</span> ↔{' '}
                              <span className="text-emerald-700">{row.theirs}%</span>
                            </span>
                          </div>
                        ))}
                      </div>

                      <div className="mt-3 flex items-center gap-3 text-[11px] font-bold text-slate-600">
                        <span className="inline-flex items-center gap-1 text-amber-600">
                          <Flame className="h-3.5 w-3.5" /> {peer.streak_days} ngày
                        </span>
                        <span>{peer.xp_points} XP</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={creatingRoom}
                      onClick={() => void handlePairAndOpenRoom(peer)}
                      className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-extrabold text-white hover:bg-indigo-700"
                    >
                      <span>Ghép cặp &amp; Mở phòng 1:1</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Thanh Vào nhanh bằng Mã phòng 6 ký tự (phòng Riêng tư / có mật khẩu) */}
          <section className="rounded-3xl border border-sky-200 bg-gradient-to-r from-sky-50 via-white to-emerald-50 p-5 shadow-sm">
            <form
              onSubmit={(e) => void handleJoinByCode(e)}
              className="flex flex-wrap items-end gap-3"
            >
              <div className="min-w-[200px] flex-1">
                <label className="mb-1.5 flex items-center gap-1.5 text-xs font-extrabold text-slate-800">
                  <KeyRound className="h-4 w-4 text-sky-600" />
                  Vào trực tiếp phòng Riêng tư bằng Mã phòng (6 ký tự)
                </label>
                <input
                  type="text"
                  value={joinCodeInput}
                  onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                  placeholder="VD: K8P4M2 hoặc POMO-ABCD"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm font-extrabold uppercase tracking-wider text-slate-900 focus:border-sky-500 focus:outline-none"
                />
              </div>

              {(showJoinPasswordField || joinPasswordInput.length > 0) && (
                <div className="min-w-[180px] flex-1">
                  <label className="mb-1.5 block text-xs font-extrabold text-slate-800">
                    Mật khẩu phòng
                  </label>
                  <input
                    type="password"
                    value={joinPasswordInput}
                    onChange={(e) => setJoinPasswordInput(e.target.value)}
                    placeholder="Nhập mật khẩu phòng..."
                    className="w-full rounded-xl border border-amber-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-900 focus:border-amber-500 focus:outline-none"
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2.5">
                {!showJoinPasswordField && (
                  <button
                    type="button"
                    onClick={() => setShowJoinPasswordField(true)}
                    className="rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                  >
                    + Có mật khẩu
                  </button>
                )}

                <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2.5 text-xs font-extrabold text-indigo-900">
                  <input
                    type="checkbox"
                    checked={joinCodeAnonymous}
                    onChange={(e) => setJoinCodeAnonymous(e.target.checked)}
                    className="h-3.5 w-3.5 accent-indigo-600"
                  />
                  <EyeOff className="h-3.5 w-3.5" />
                  <span>Ẩn danh</span>
                </label>

                <button
                  type="submit"
                  disabled={!joinCodeInput.trim() || joiningRoomCode !== null}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B3142] px-5 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-slate-800 disabled:opacity-50"
                >
                  <span>{joiningRoomCode ? 'Đang vào...' : 'Vào phòng ngay'}</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </form>
          </section>

          {/* Create Room (Nâng cấp) + Active Rooms */}
          <section className="grid gap-8 lg:grid-cols-12">
            <form
              onSubmit={(e) => void handleCreateRoom(e)}
              className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-5"
            >
              <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900">
                <PlusCircle className="h-5 w-5 text-sky-600" />
                Tạo phòng học nhóm Tương tác
              </h2>

              <div>
                <label className="mb-1.5 block text-xs font-bold text-slate-700">
                  Tên phòng học
                </label>
                <input
                  type="text"
                  required
                  value={roomTitle}
                  onChange={(e) => setRoomTitle(e.target.value)}
                  placeholder="VD: Pomodoro Ôn Toán 10A5 – Không xao nhãng"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-sky-500 focus:outline-none"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700">
                    Loại phòng
                  </label>
                  <select
                    value={roomType}
                    onChange={(e) => {
                      const val = e.target.value as 'MATCH_1_1' | 'GROUP_FRIENDS' | 'CLUSTER_1_N';
                      setRoomType(val);
                      if (val === 'MATCH_1_1') setMaxMembers(2);
                    }}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-bold text-slate-800"
                  >
                    <option value="GROUP_FRIENDS">Nhóm bạn bè</option>
                    <option value="MATCH_1_1">Học đôi 1:1 (2 người)</option>
                    <option value="CLUSTER_1_N">Cụm ôn thi (tới 12 người)</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700">
                    Nhịp Pomodoro
                  </label>
                  <select
                    value={pomodoroPreset}
                    onChange={(e) => setPomodoroPreset(e.target.value as '25/5' | '50/10')}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-bold text-slate-800"
                  >
                    <option value="25/5">25 phút học / 5 phút nghỉ</option>
                    <option value="50/10">50 phút học / 10 phút nghỉ</option>
                  </select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700">
                    Giới hạn sĩ số (2–12)
                  </label>
                  <input
                    type="number"
                    min={2}
                    max={12}
                    disabled={roomType === 'MATCH_1_1'}
                    value={roomType === 'MATCH_1_1' ? 2 : maxMembers}
                    onChange={(e) =>
                      setMaxMembers(Math.max(2, Math.min(12, Number(e.target.value) || 2)))
                    }
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-extrabold text-slate-900 disabled:bg-slate-100"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700">
                    Phạm vi truy cập
                  </label>
                  <select
                    value={visibility}
                    onChange={(e) =>
                      setVisibility(e.target.value as 'PUBLIC' | 'FRIENDS_SCHOOL' | 'PRIVATE')
                    }
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-bold text-slate-800"
                  >
                    <option value="PUBLIC">Công khai (Mọi bạn học)</option>
                    <option value="FRIENDS_SCHOOL">Chỉ Bạn thân &amp; Cùng trường</option>
                    <option value="PRIVATE">Riêng tư (Vào bằng mã 6 ký tự)</option>
                  </select>
                </div>
              </div>

              {visibility === 'PRIVATE' && (
                <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5">
                  <div>
                    <label className="mb-1 block text-xs font-extrabold text-amber-950">
                      Mật khẩu phòng (tùy chọn)
                    </label>
                    <input
                      type="password"
                      value={roomPassword}
                      onChange={(e) => setRoomPassword(e.target.value)}
                      placeholder="Để trống nếu chỉ cần mã phòng 6 ký tự"
                      className="w-full rounded-xl border border-amber-300 bg-white px-3.5 py-2 text-sm text-slate-900"
                    />
                  </div>
                  <label className="flex cursor-pointer items-start gap-2.5 text-xs font-bold text-slate-800">
                    <input
                      type="checkbox"
                      checked={requireHostApproval}
                      onChange={(e) => setRequireHostApproval(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded accent-[#1B3142]"
                    />
                    <span>
                      Bật <strong>Gõ cửa chờ duyệt (Waiting Room)</strong> — Khách nhập mã phải chờ
                      bạn chấp nhận mới được vào phòng
                    </span>
                  </label>
                  <p className="text-[11px] font-medium leading-relaxed text-amber-900">
                    🔒 Phòng Riêng tư <strong>hoàn toàn tàng hình</strong> khỏi danh sách công khai.
                    Bạn học thân được mời 1 chạm sẽ vào thẳng; phòng tự đóng sau 15 phút nếu trống
                    người.
                  </p>
                </div>
              )}

              <div>
                <label className="mb-1.5 block text-xs font-bold text-slate-700">
                  Nội quy phòng
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setRoomMode('STRICT_FOCUS')}
                    className={`rounded-xl border px-3 py-2.5 text-left text-xs font-extrabold transition ${
                      roomMode === 'STRICT_FOCUS'
                        ? 'border-[#1B3142] bg-[#1B3142] text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <div>Tập trung nghiêm túc</div>
                    <div
                      className={`mt-0.5 text-[10px] font-medium ${
                        roomMode === 'STRICT_FOCUS' ? 'text-sky-100' : 'text-slate-500'
                      }`}
                    >
                      Tự tắt mic trong pha học
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRoomMode('OPEN_DISCUSSION')}
                    className={`rounded-xl border px-3 py-2.5 text-left text-xs font-extrabold transition ${
                      roomMode === 'OPEN_DISCUSSION'
                        ? 'border-[#3B7A14] bg-[#3B7A14] text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <div>Thảo luận mở</div>
                    <div
                      className={`mt-0.5 text-[10px] font-medium ${
                        roomMode === 'OPEN_DISCUSSION' ? 'text-emerald-100' : 'text-slate-500'
                      }`}
                    >
                      Bật Mic &amp; Mini-game tự do
                    </div>
                  </button>
                </div>
              </div>

              {/* 4 Công tắc gọn */}
              <div className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-200 bg-slate-50 p-3">
                {[
                  { label: 'Cho phép Camera', checked: allowCamera, onChange: setAllowCamera },
                  { label: 'Cho phép Mic', checked: allowMic, onChange: setAllowMic },
                  { label: 'Cho phép Ẩn danh', checked: allowAnonymous, onChange: setAllowAnonymous },
                  {
                    label: 'Mini-game giải lao',
                    checked: allowBreakGames,
                    onChange: setAllowBreakGames,
                  },
                ].map((sw) => (
                  <label
                    key={sw.label}
                    className="flex cursor-pointer items-center gap-2 text-xs font-bold text-slate-800"
                  >
                    <input
                      type="checkbox"
                      checked={sw.checked}
                      onChange={(e) => sw.onChange(e.target.checked)}
                      className="h-4 w-4 rounded accent-[#3B7A14]"
                    />
                    <span>{sw.label}</span>
                  </label>
                ))}
              </div>

              <button
                type="submit"
                disabled={creatingRoom || !roomTitle.trim()}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-sky-600 px-5 py-3 text-sm font-extrabold text-white shadow-sm hover:bg-sky-700 disabled:opacity-60"
              >
                <Clock className="h-4 w-4" />
                <span>{creatingRoom ? 'Đang mở phòng...' : 'Mở phòng Pomodoro ngay'}</span>
              </button>
            </form>

            {/* Danh sách phòng đang mở + Phòng riêng tư của tôi */}
            <div className="space-y-5 lg:col-span-7">
              {privateRooms.length > 0 && (
                <div className="space-y-3 rounded-3xl border-2 border-amber-200 bg-amber-50/40 p-5 shadow-sm">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
                      <Lock className="h-4 w-4 text-amber-700" />
                      Phòng riêng tư của tôi ({privateRooms.length})
                    </h2>
                    <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-extrabold text-amber-900">
                      Ẩn khỏi công khai
                    </span>
                  </div>
                  <div className="space-y-2.5">
                    {privateRooms.map((r) => {
                      const count = r.online_count ?? r.active_member_count ?? 0;
                      const isRoomHost =
                        Boolean(r.is_host) ||
                        Number(r.host_id) === Number(user.id) ||
                        user.role === 'SUPER_ADMIN' ||
                        user.role === 'SCHOOL_ADMIN';
                      return (
                        <div
                          key={r.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-white p-3.5 shadow-sm"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded-lg bg-[#1B3142] px-2 py-0.5 font-mono text-[11px] font-extrabold text-white">
                                {r.room_code}
                              </span>
                              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-900">
                                Riêng tư
                              </span>
                              {r.require_host_approval && (
                                <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-extrabold text-indigo-800">
                                  Gõ cửa duyệt
                                </span>
                              )}
                              {r.has_password && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                                  <KeyRound className="h-3 w-3" /> Có mật khẩu
                                </span>
                              )}
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                                <Users className="h-3 w-3" />
                                {count}/{r.max_members} đang học
                              </span>
                            </div>
                            <h3 className="mt-1 truncate text-sm font-extrabold text-slate-900">
                              {r.title}
                            </h3>
                            <p className="text-[11px] font-medium text-slate-500">
                              Chủ phòng: {r.host_name} · Pomodoro {r.pomodoro_work_min}/
                              {r.pomodoro_break_min} phút
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            {isRoomHost && (
                              <button
                                type="button"
                                onClick={() => setDeleteTargetRoom(r)}
                                title="Xóa phòng học này"
                                className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-extrabold text-rose-700 transition hover:bg-rose-600 hover:text-white"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>Xóa</span>
                              </button>
                            )}
                            <Link
                              href={`/social/room/${r.room_code}`}
                              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#1B3142] px-4 py-2 text-xs font-extrabold text-white hover:bg-slate-800"
                            >
                              <span>Mở phòng</span>
                              <ArrowRight className="h-3.5 w-3.5" />
                            </Link>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-extrabold text-slate-900">
                    Các phòng học công khai đang mở ({rooms.length})
                  </h2>
                  <button
                    type="button"
                    onClick={() => void loadRooms(false)}
                    className="text-xs font-bold text-indigo-600 hover:underline"
                  >
                    Làm mới
                  </button>
                </div>

                {rooms.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
                    Chưa có phòng học công khai nào đang mở. Hãy tạo phòng đầu tiên bên trái!
                  </div>
                ) : (
                  <div className="space-y-3">
                    {rooms.map((r) => {
                      const count = r.online_count ?? r.active_member_count ?? 0;
                      const isRoomHost =
                        Boolean(r.is_host) ||
                        Number(r.host_id) === Number(user.id) ||
                        user.role === 'SUPER_ADMIN' ||
                        user.role === 'SCHOOL_ADMIN';
                      const isFull = count >= r.max_members;
                      const anonOn = Boolean(anonPrefByRoom[r.room_code]);

                      return (
                        <div
                          key={r.id}
                          className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 transition hover:border-sky-300 hover:bg-white"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="rounded-lg bg-[#1B3142] px-2 py-0.5 font-mono text-[11px] font-extrabold text-white">
                                  {r.room_code}
                                </span>
                                <span
                                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                                    isFull
                                      ? 'bg-rose-100 text-rose-800'
                                      : count > 0
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : 'bg-slate-200 text-slate-700'
                                  }`}
                                >
                                  <Users className="h-3 w-3" />
                                  {count}/{r.max_members} đang học
                                </span>
                                <span className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-slate-700 ring-1 ring-slate-200">
                                  {r.visibility === 'FRIENDS_SCHOOL' ? (
                                    <>
                                      <Shield className="h-3 w-3 text-indigo-600" /> Bạn thân &amp; Trường
                                    </>
                                  ) : (
                                    <>
                                      <Globe className="h-3 w-3 text-sky-600" /> Công khai
                                    </>
                                  )}
                                </span>
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                                    r.room_mode === 'OPEN_DISCUSSION'
                                      ? 'bg-amber-100 text-amber-900'
                                      : 'bg-sky-100 text-sky-900'
                                  }`}
                                >
                                  {r.room_mode === 'OPEN_DISCUSSION'
                                    ? 'Thảo luận mở'
                                    : 'Tập trung nghiêm túc'}
                                </span>
                                {r.is_locked && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-extrabold text-rose-800">
                                    <Lock className="h-3 w-3" /> Đang khóa
                                  </span>
                                )}
                                {r.has_password && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-900">
                                    <KeyRound className="h-3 w-3" /> Có mật khẩu
                                  </span>
                                )}
                                {r.allow_break_games && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-extrabold text-indigo-800">
                                    <Gamepad2 className="h-3 w-3" /> 4 Mini-game
                                  </span>
                                )}
                              </div>

                              <h3 className="mt-1.5 text-sm font-extrabold text-slate-900">
                                {r.title}
                              </h3>
                              <p className="text-xs font-medium text-slate-600">
                                Chủ phòng: {r.host_name} · Pomodoro {r.pomodoro_work_min}/
                                {r.pomodoro_break_min} phút
                              </p>
                            </div>

                            <div className="flex flex-col items-end gap-2">
                              <div className="flex items-center gap-2">
                                {isRoomHost && (
                                  <button
                                    type="button"
                                    onClick={() => setDeleteTargetRoom(r)}
                                    title="Xóa phòng học này"
                                    className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-extrabold text-rose-700 transition hover:bg-rose-600 hover:text-white"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    <span>Xóa</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={
                                    joiningRoomCode === r.room_code ||
                                    (isFull && !isRoomHost && !r.has_password)
                                  }
                                  onClick={() => void handleJoinRoomCard(r)}
                                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#3B7A14] px-4 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-emerald-800 disabled:bg-slate-300 disabled:text-slate-600"
                                >
                                  <span>
                                    {joiningRoomCode === r.room_code
                                      ? 'Đang vào...'
                                      : isFull && !isRoomHost
                                        ? 'Đã đủ người'
                                        : 'Vào phòng'}
                                  </span>
                                  <ArrowRight className="h-3.5 w-3.5" />
                                </button>
                              </div>

                              {r.allow_anonymous && (
                                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-bold text-indigo-800">
                                  <input
                                    type="checkbox"
                                    checked={anonOn}
                                    onChange={(e) =>
                                      setAnonPrefByRoom((prev) => ({
                                        ...prev,
                                        [r.room_code]: e.target.checked,
                                      }))
                                    }
                                    className="h-3.5 w-3.5 accent-indigo-600"
                                  />
                                  <EyeOff className="h-3 w-3" />
                                  <span>Vào ở chế độ Ẩn danh</span>
                                </label>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </section>
        </>
      )}

      <ConfirmModal
        open={Boolean(deleteTargetRoom)}
        title={`Xóa phòng học "${deleteTargetRoom?.title || ''}"?`}
        description={`Phòng mã ${deleteTargetRoom?.room_code || ''} sẽ được đóng và xóa khỏi danh sách ngay lập tức. Toàn bộ phút tập trung Pomodoro trước đó của thành viên vẫn được bảo toàn.`}
        confirmText="Xác nhận xóa phòng"
        variant="danger"
        loading={deletingRoom}
        onConfirm={() => void handleConfirmDeleteRoom()}
        onCancel={() => {
          if (!deletingRoom) setDeleteTargetRoom(null);
        }}
      />
    </main>
  );
}

export default function SocialPage() {
  return (
    <RoleGuard>
      <SocialPageContent />
    </RoleGuard>
  );
}
