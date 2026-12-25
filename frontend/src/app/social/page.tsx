'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  Clock,
  Flame,
  PlusCircle,
  Search,
  Sparkles,
  Users,
} from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import { useAuth, type AvatarConfig } from '@/contexts/AuthContext';
import RoleGuard from '@/components/RoleGuard';
import AvatarSvg from '@/components/AvatarSvg';
import SocialConnectionsPanel from '@/components/social/SocialConnectionsPanel';
import {
  MeadowHeroBackdrop,
  WildlifeMascot,
  WoodenSignBadge,
} from '@/components/theme/WildlifeTheme';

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
  room_code: string;
  title: string;
  room_type: 'MATCH_1_1' | 'GROUP_FRIENDS' | 'CLUSTER_1_N';
  pomodoro_work_min: number;
  pomodoro_break_min: number;
  max_members: number;
  host_name: string;
  subject_name: string | null;
  member_count: number;
}

function SocialPageContent() {
  const { user, loading: authLoading, avatarItems } = useAuth();
  const router = useRouter();

  const [subjects, setSubjects] = useState<SubjectOption[]>([]);
  const [rooms, setRooms] = useState<StudyRoomItem[]>([]);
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

  // Create room form
  const [roomTitle, setRoomTitle] = useState('');
  const [roomType, setRoomType] = useState<'MATCH_1_1' | 'GROUP_FRIENDS' | 'CLUSTER_1_N'>(
    'GROUP_FRIENDS'
  );
  const [pomodoroPreset, setPomodoroPreset] = useState<'25/5' | '50/10'>('25/5');
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'rooms' | 'connections' | 'coop'>('rooms');

  const loadRooms = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiFetch<{ rooms: StudyRoomItem[] }>('/api/social/rooms');
      setRooms(res.rooms || []);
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
    if (user) {
      if (user.student_profile?.grade_level) {
        setGradeLevel(user.student_profile.grade_level);
      }
      void loadRooms();
    }
  }, [user, loadRooms]);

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

    const [workMin, breakMin] = pomodoroPreset === '50/10' ? [50, 10] : [25, 5];
    try {
      const res = await apiFetch<{ room: { room_code: string } }>('/api/social/rooms', {
        method: 'POST',
        body: {
          title: roomTitle.trim(),
          room_type: roomType,
          subject_grade_id: subjectGradeId ? Number(subjectGradeId) : undefined,
          pomodoro_work_min: workMin,
          pomodoro_break_min: breakMin,
          max_members: roomType === 'MATCH_1_1' ? 2 : 6,
        },
      });
      router.push(`/social/room/${res.room.room_code}`);
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : 'Không thể tạo phòng học nhóm.');
    } finally {
      setCreatingRoom(false);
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
                MATCHING 1:1 &amp; POMODORO REALTIME
              </WoodenSignBadge>
              <h1 className="font-display mt-2 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
                Học tập Xã hội – Ghép bạn bù trừ lỗ hổng 3 trục
              </h1>
              <p className="mt-1 max-w-2xl text-xs font-medium text-slate-700 sm:text-sm">
                Thuật toán ghép cặp thông minh tìm bạn học cùng khối lớp có điểm mạnh bù trừ chính xác cho
                3 trục Khái niệm – Thao tác – Đọc hiểu của bạn.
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
                ? 'bg-meadow-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {activeTab === 'connections' && (
        <SocialConnectionsPanel
          mode="connections"
          activeRoomCode={rooms[0]?.room_code || null}
        />
      )}

      {activeTab === 'coop' && (
        <SocialConnectionsPanel
          mode="coop"
          activeRoomCode={rooms[0]?.room_code || null}
        />
      )}

      {activeTab === 'rooms' && (
      <>
      {/* Matching 1:1 Section */}
      <section className="kio-card p-6">
        <form onSubmit={(e) => void handleFindMatches(e)} className="grid gap-4 md:grid-cols-4">
          <div>
            <label className="mb-1.5 block text-xs font-bold text-slate-700">Khối lớp (6–12)</label>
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
            <label className="mb-1.5 block text-xs font-bold text-slate-700">Mục tiêu kỳ thi</label>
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
                        <h3 className="text-sm font-extrabold text-slate-900">{peer.full_name}</h3>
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

                  {/* So sánh trực quan 3 trục Bạn vs Bạn học */}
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
                      <div key={row.label} className="flex items-center justify-between text-slate-600">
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

      {/* Create Room + Active Rooms */}
      <section className="grid gap-8 lg:grid-cols-12">
        <form
          onSubmit={(e) => void handleCreateRoom(e)}
          className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-5"
        >
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900">
            <PlusCircle className="h-5 w-5 text-sky-600" />
            Tạo phòng học nhóm bạn bè
          </h2>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-slate-700">Tên phòng học</label>
            <input
              type="text"
              required
              value={roomTitle}
              onChange={(e) => setRoomTitle(e.target.value)}
              placeholder="VD: Pomodoro Ôn Toán 10A5 – Không xao nhãng"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">Loại phòng</label>
              <select
                value={roomType}
                onChange={(e) =>
                  setRoomType(e.target.value as 'MATCH_1_1' | 'GROUP_FRIENDS' | 'CLUSTER_1_N')
                }
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-semibold"
              >
                <option value="GROUP_FRIENDS">Nhóm bạn bè (GROUP_FRIENDS)</option>
                <option value="MATCH_1_1">Đôi 1:1 (MATCH_1_1)</option>
                <option value="CLUSTER_1_N">Cụm ôn thi (CLUSTER_1_N)</option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Nhịp Pomodoro
              </label>
              <select
                value={pomodoroPreset}
                onChange={(e) => setPomodoroPreset(e.target.value as '25/5' | '50/10')}
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-semibold"
              >
                <option value="25/5">25 phút học / 5 phút nghỉ</option>
                <option value="50/10">50 phút học / 10 phút nghỉ</option>
              </select>
            </div>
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

        <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-7">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold text-slate-900">
              Các phòng học đang mở ({rooms.length})
            </h2>
            <button
              type="button"
              onClick={() => void loadRooms()}
              className="text-xs font-bold text-indigo-600 hover:underline"
            >
              Làm mới
            </button>
          </div>

          {rooms.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
              Chưa có phòng học nào đang mở. Hãy tạo phòng đầu tiên bên trái!
            </div>
          ) : (
            <div className="space-y-3">
              {rooms.map((r) => (
                <div
                  key={r.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-lg bg-indigo-100 px-2 py-0.5 font-mono text-[11px] font-extrabold text-indigo-700">
                        {r.room_code}
                      </span>
                      <span className="rounded-md bg-white px-2 py-0.5 text-[10px] font-bold text-slate-600 ring-1 ring-slate-200">
                        {r.room_type}
                      </span>
                      <span className="text-xs font-semibold text-slate-500">
                        {r.pomodoro_work_min}/{r.pomodoro_break_min} phút
                      </span>
                    </div>
                    <h3 className="mt-1 text-sm font-extrabold text-slate-900">{r.title}</h3>
                    <p className="text-xs text-slate-500">
                      Chủ phòng: {r.host_name} · {r.member_count}/{r.max_members} thành viên
                    </p>
                  </div>

                  <Link
                    href={`/social/room/${r.room_code}`}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-emerald-700"
                  >
                    <span>Vào phòng</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
      </>
      )}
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
