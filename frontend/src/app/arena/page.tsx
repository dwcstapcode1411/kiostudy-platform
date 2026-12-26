'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowRight,
  Crown,
  Flame,
  PlusCircle,
  Shield,
  Sparkles,
  Swords,
  Trophy,
  Users,
  Zap,
} from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import RoleGuard from '@/components/RoleGuard';
import RankBadge from '@/components/arena/RankBadge';
import ArenaLeaderboard from '@/components/arena/ArenaLeaderboard';
import {
  MeadowHeroBackdrop,
  WildlifeMascot,
  WoodenSignBadge,
} from '@/components/theme/WildlifeTheme';

export type ArenaMatchFormat = 'FFA' | 'TEAM_1V1' | 'TEAM_3V3' | 'TEAM_5V5';

interface ArenaRoom {
  id: number;
  exam_id: number;
  room_code: string;
  title: string;
  mode: 'QUIZIZZ_CLASSIC' | 'BLOOKET_RACE';
  match_format: ArenaMatchFormat;
  team_a_name: string;
  team_b_name: string;
  winner_team: 'A' | 'B' | 'DRAW' | null;
  team_a_score: number;
  team_b_score: number;
  is_ranked: boolean;
  max_players: number;
  current_players: number;
  team_a_count: number;
  team_b_count: number;
  status: 'WAITING' | 'LIVE' | 'FINISHED';
  host_name: string;
  exam_title: string;
  question_count: number;
  attempt_count: number;
}

interface ExamOption {
  id: number;
  title: string;
  subject_name: string;
  question_count: number;
}

const MATCH_FORMAT_META: Record<
  ArenaMatchFormat,
  {
    shortLabel: string;
    title: string;
    desc: string;
    maxPlayers: number;
    badgeCls: string;
  }
> = {
  FFA: {
    shortLabel: 'Tự do',
    title: 'Đấu Tự do (FFA)',
    desc: 'Tối đa 30 người · Tự luyện hoặc cả lớp',
    maxPlayers: 30,
    badgeCls: 'bg-indigo-100 text-indigo-800 border-indigo-200',
  },
  TEAM_1V1: {
    shortLabel: '1v1',
    title: '1v1 Đấu đơn',
    desc: '2 người · Đối đầu trực tiếp tính hạng',
    maxPlayers: 2,
    badgeCls: 'bg-rose-100 text-rose-800 border-rose-200',
  },
  TEAM_3V3: {
    shortLabel: '3v3',
    title: '3v3 Tổ đội',
    desc: '6 người · Team Combo x1.5 & Kỹ năng Đội',
    maxPlayers: 6,
    badgeCls: 'bg-sky-100 text-sky-900 border-sky-200',
  },
  TEAM_5V5: {
    shortLabel: '5v5',
    title: '5v5 Đại chiến',
    desc: '10 người · Liên trường +25 điểm hạng',
    maxPlayers: 10,
    badgeCls: 'bg-amber-100 text-amber-900 border-amber-300',
  },
};

function ArenaPageContent() {
  const { user } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();

  const initialTab = searchParams.get('tab') === 'leaderboard' ? 'leaderboard' : 'rooms';
  const [activeTab, setActiveTab] = useState<'rooms' | 'leaderboard'>(initialTab);

  useEffect(() => {
    const qTab = searchParams.get('tab');
    if (qTab === 'leaderboard') setActiveTab('leaderboard');
    else if (qTab === 'rooms') setActiveTab('rooms');
  }, [searchParams]);

  const [arenas, setArenas] = useState<ArenaRoom[]>([]);
  const [exams, setExams] = useState<ExamOption[]>([]);
  const [joinCode, setJoinCode] = useState('');
  const [formatFilter, setFormatFilter] = useState<'ALL' | ArenaMatchFormat>('ALL');

  const [title, setTitle] = useState('');
  const [examId, setExamId] = useState('1');
  const [mode, setMode] = useState<'QUIZIZZ_CLASSIC' | 'BLOOKET_RACE'>('QUIZIZZ_CLASSIC');
  const [matchFormat, setMatchFormat] = useState<ArenaMatchFormat>('TEAM_3V3');
  const [teamAName, setTeamAName] = useState('Đội Xanh');
  const [teamBName, setTeamBName] = useState('Đội Đỏ');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [aRes, eRes] = await Promise.all([
        apiFetch<{ arenas: ArenaRoom[] }>('/api/arena/rooms'),
        apiFetch<{ exams: ExamOption[] }>('/api/curriculum/exams'),
      ]);
      setArenas(aRes.arenas || []);
      setExams(eRes.exams || []);
      if (eRes.exams?.length > 0 && !examId) {
        setExamId(String(eRes.exams[0].id));
      }
    } catch {
      // ignore
    }
  }, [examId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  function switchTab(next: 'rooms' | 'leaderboard') {
    setActiveTab(next);
    router.replace(next === 'leaderboard' ? '/arena?tab=leaderboard' : '/arena', {
      scroll: false,
    });
  }

  function handleJoinByCode(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = joinCode.trim().toUpperCase();
    if (!cleaned) return;
    router.push(`/arena/${cleaned}`);
  }

  async function handleCreateArena(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      router.push('/auth');
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const fallbackTitle =
        matchFormat === 'FFA'
          ? 'Đấu trường Tốc độ KIOSTUDY'
          : `Đấu trường ${MATCH_FORMAT_META[matchFormat].shortLabel} · ${teamAName.trim() || 'Đội Xanh'} vs ${teamBName.trim() || 'Đội Đỏ'}`;

      const res = await apiFetch<{ arena: { room_code: string } }>('/api/arena/rooms', {
        method: 'POST',
        body: {
          exam_id: Number(examId),
          title: title.trim() || fallbackTitle,
          mode,
          match_format: matchFormat,
          team_a_name: matchFormat !== 'FFA' ? teamAName.trim() || 'Đội Xanh' : undefined,
          team_b_name: matchFormat !== 'FFA' ? teamBName.trim() || 'Đội Đỏ' : undefined,
          is_ranked: true,
          is_public: true,
        },
      });
      router.push(`/arena/${res.arena.room_code}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể tạo Đấu trường Quiz.');
    } finally {
      setCreating(false);
    }
  }

  const myArenaRank = user?.student_profile?.arena_rank || null;
  const filteredArenas =
    formatFilter === 'ALL'
      ? arenas
      : arenas.filter((a) => (a.match_format || 'FFA') === formatFilter);

  return (
    <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
      {/* Hero + Join Code — Đấu trường Thảo nguyên với Bạn Hổ con năng động */}
      <section className="relative overflow-hidden rounded-3xl border-2 border-[#C3E6F8] p-6 pb-12 text-slate-900 shadow-kio-card sm:p-8 sm:pb-14">
        <MeadowHeroBackdrop compact />
        <div className="relative grid items-center gap-6 lg:grid-cols-12">
          <div className="flex items-start gap-4 lg:col-span-7">
            <WildlifeMascot animal="tiger" size={82} className="hidden sm:block" />
            <div>
              <WoodenSignBadge icon={<Sparkles className="h-3.5 w-3.5" />}>
                ĐẤU TRƯỜNG THẢO NGUYÊN · FFA &amp; TEAM 1v1 / 3v3 / 5v5
              </WoodenSignBadge>
              <h1 className="font-display mt-2 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
                Đấu trường Quiz &amp; Xếp hạng 5 Cấp bậc
              </h1>
              <p className="mt-1 text-xs font-medium text-slate-700 sm:text-sm">
                Thi đấu Tự do hoặc lập đội 1v1 / 3v3 / 5v5 với Team Combo x1.5, Kỹ năng 50/50 &amp;
                Khiên giữ chuỗi, vinh danh MVP 2 phe và thăng hạng Đồng → Kim Cương!
              </p>

              {myArenaRank && (
                <div className="kio-num mt-4 inline-flex flex-wrap items-center gap-3 rounded-2xl border-2 border-[#FDE09B] bg-white/95 px-4 py-2.5 shadow-kio-sm">
                  <RankBadge tierCode={myArenaRank.tier.code} size="sm" />
                  <div className="text-xs font-extrabold text-slate-900">
                    {myArenaRank.points.toLocaleString('vi-VN')} điểm Đấu trường
                  </div>
                  {myArenaRank.next_tier && (
                    <span className="text-[11px] font-bold text-[#8A5634]">
                      · Còn {myArenaRank.points_to_next_tier.toLocaleString('vi-VN')}đ lên{' '}
                      {myArenaRank.next_tier.name}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          <form
            onSubmit={handleJoinByCode}
            className="rounded-3xl border-2 border-[#EFE0C9] bg-white/95 p-4 shadow-kio-savanna lg:col-span-5"
          >
            <label className="mb-1.5 block text-xs font-extrabold uppercase tracking-wider text-[#6B3E26]">
              Tham gia nhanh bằng mã phòng (VD: KIO-529)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
                placeholder="KIO-529"
                className="kio-input flex-1 font-mono font-extrabold uppercase"
              />
              <button type="submit" className="kio-btn-amber shrink-0 px-4">
                <span>Vào trận</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </form>
        </div>
      </section>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm">
          <button
            type="button"
            onClick={() => switchTab('rooms')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-extrabold transition sm:text-sm ${
              activeTab === 'rooms'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Swords className="h-4 w-4" />
            <span>Phòng thi đấu ({arenas.length})</span>
          </button>
          <button
            type="button"
            onClick={() => switchTab('leaderboard')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-extrabold transition sm:text-sm ${
              activeTab === 'leaderboard'
                ? 'bg-amber-500 text-slate-950 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Crown className="h-4 w-4" />
            <span>Bảng xếp hạng &amp; Cấp bậc</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl bg-rose-50 px-4 py-3 text-sm font-bold text-rose-700">
          {error}
        </div>
      )}

      {activeTab === 'leaderboard' ? (
        <ArenaLeaderboard />
      ) : (
        <div className="grid gap-8 lg:grid-cols-12">
          {/* Create New Arena */}
          <form
            onSubmit={(e) => void handleCreateArena(e)}
            className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-5"
          >
            <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900">
              <PlusCircle className="h-5 w-5 text-indigo-600" />
              Tạo đấu trường mới
            </h2>

            {/* 4 thẻ chọn thể thức: FFA, 1v1, 3v3, 5v5 */}
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Chọn thể thức thi đấu
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                {(['FFA', 'TEAM_1V1', 'TEAM_3V3', 'TEAM_5V5'] as ArenaMatchFormat[]).map((fmt) => {
                  const meta = MATCH_FORMAT_META[fmt];
                  const active = matchFormat === fmt;
                  return (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => setMatchFormat(fmt)}
                      className={`rounded-2xl border-2 p-3 text-left transition ${
                        active
                          ? 'border-indigo-600 bg-indigo-50/90 text-indigo-950 shadow-sm'
                          : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-extrabold ${meta.badgeCls}`}
                        >
                          {meta.shortLabel}
                        </span>
                        <span className="text-[10px] font-bold text-slate-500">
                          ≤ {meta.maxPlayers} HS
                        </span>
                      </div>
                      <div className="mt-1.5 text-xs font-extrabold">{meta.title}</div>
                      <div className="mt-0.5 text-[10px] leading-snug text-slate-500">
                        {meta.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {matchFormat !== 'FFA' && (
              <div className="grid grid-cols-2 gap-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-3">
                <div>
                  <label className="mb-1 block text-[11px] font-extrabold text-sky-800">
                    Tên Phe A (Đội Xanh)
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    value={teamAName}
                    onChange={(e) => setTeamAName(e.target.value)}
                    placeholder="Đội Xanh"
                    className="w-full rounded-xl border border-sky-200 bg-white px-3 py-2 text-xs font-bold text-slate-900 focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-extrabold text-rose-800">
                    Tên Phe B (Đội Đỏ)
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    value={teamBName}
                    onChange={(e) => setTeamBName(e.target.value)}
                    placeholder="Đội Đỏ"
                    className="w-full rounded-xl border border-rose-200 bg-white px-3 py-2 text-xs font-bold text-slate-900 focus:border-rose-500 focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Tên đấu trường
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={
                  matchFormat === 'FFA'
                    ? 'VD: Đấu trường Toán 10 – Ai nhanh hơn?'
                    : `VD: Giao hữu ${MATCH_FORMAT_META[matchFormat].shortLabel} Lớp 10A1 vs 10A2`
                }
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Chọn bộ đề GDPT 2018
              </label>
              <select
                value={examId}
                onChange={(e) => setExamId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-semibold"
              >
                {exams.map((ex) => (
                  <option key={ex.id} value={String(ex.id)}>
                    {ex.subject_name} – {ex.title} ({ex.question_count} câu)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Nhịp độ tính điểm
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setMode('QUIZIZZ_CLASSIC')}
                  className={`rounded-2xl border p-3 text-left transition ${
                    mode === 'QUIZIZZ_CLASSIC'
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-900'
                      : 'border-slate-200 bg-slate-50 text-slate-700'
                  }`}
                >
                  <Zap className="h-4 w-4 text-indigo-600" />
                  <div className="mt-1 text-xs font-extrabold">Quizizz Classic</div>
                  <div className="text-[10px] text-slate-500">Điểm tốc độ + Streak</div>
                </button>

                <button
                  type="button"
                  onClick={() => setMode('BLOOKET_RACE')}
                  className={`rounded-2xl border p-3 text-left transition ${
                    mode === 'BLOOKET_RACE'
                      ? 'border-amber-500 bg-amber-50 text-amber-900'
                      : 'border-slate-200 bg-slate-50 text-slate-700'
                  }`}
                >
                  <Flame className="h-4 w-4 text-amber-500" />
                  <div className="mt-1 text-xs font-extrabold">Blooket Race</div>
                  <div className="text-[10px] text-slate-500">Đua nước rút Top 3</div>
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={creating}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-5 py-3 text-sm font-extrabold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60"
            >
              <Swords className="h-4 w-4" />
              <span>
                {creating
                  ? 'Đang khởi tạo...'
                  : `Mở Đấu trường ${MATCH_FORMAT_META[matchFormat].shortLabel}`}
              </span>
            </button>
          </form>

          {/* Public Arenas List */}
          <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900">
                <Trophy className="h-5 w-5 text-amber-500" />
                Đấu trường công khai ({filteredArenas.length})
              </h2>
              <button
                type="button"
                onClick={() => void loadData()}
                className="text-xs font-bold text-indigo-600 hover:underline"
              >
                Làm mới
              </button>
            </div>

            {/* Format filter chips */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'ALL', label: 'Tất cả' },
                  { id: 'FFA', label: 'Tự do' },
                  { id: 'TEAM_1V1', label: '1v1' },
                  { id: 'TEAM_3V3', label: '3v3' },
                  { id: 'TEAM_5V5', label: '5v5' },
                ] as const
              ).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setFormatFilter(chip.id)}
                  className={`rounded-full px-3 py-1 text-xs font-extrabold transition ${
                    formatFilter === chip.id
                      ? 'bg-[#1B3142] text-white'
                      : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            <div className="space-y-3">
              {filteredArenas.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-5 py-8 text-center text-xs font-semibold text-slate-500">
                  Chưa có phòng đấu nào thuộc thể thức này. Hãy tạo phòng mới ở khung bên trái nhé!
                </div>
              ) : (
                filteredArenas.map((a) => {
                  const fmt = (a.match_format || 'FFA') as ArenaMatchFormat;
                  const meta = MATCH_FORMAT_META[fmt] || MATCH_FORMAT_META.FFA;
                  const isTeam = fmt !== 'FFA';
                  return (
                    <div
                      key={a.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 transition hover:border-indigo-200 hover:bg-white"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-lg bg-amber-100 px-2.5 py-0.5 font-mono text-xs font-extrabold text-amber-900">
                            {a.room_code}
                          </span>
                          <span
                            className={`rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold ${meta.badgeCls}`}
                          >
                            {meta.shortLabel}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                              a.status === 'WAITING'
                                ? 'bg-emerald-100 text-emerald-800'
                                : a.status === 'LIVE'
                                  ? 'bg-rose-100 text-rose-700'
                                  : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {a.status === 'WAITING'
                              ? 'Đang mở sảnh'
                              : a.status === 'LIVE'
                                ? 'Đang thi đấu'
                                : 'Đã kết thúc'}
                          </span>
                          <span className="kio-num inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-slate-700 ring-1 ring-slate-200">
                            <Users className="h-3 w-3 text-indigo-600" />
                            {a.current_players ?? 0}/{a.max_players ?? meta.maxPlayers}
                          </span>
                        </div>
                        <h3 className="mt-1.5 text-sm font-extrabold text-slate-900">{a.title}</h3>
                        {isTeam && (
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] font-extrabold">
                            <span className="inline-flex items-center gap-1 rounded-md bg-sky-100 px-2 py-0.5 text-sky-900">
                              <Shield className="h-3 w-3" /> {a.team_a_name || 'Đội Xanh'} (
                              {a.team_a_count ?? 0})
                            </span>
                            <span className="text-slate-400">vs</span>
                            <span className="inline-flex items-center gap-1 rounded-md bg-rose-100 px-2 py-0.5 text-rose-900">
                              <Shield className="h-3 w-3" /> {a.team_b_name || 'Đội Đỏ'} (
                              {a.team_b_count ?? 0})
                            </span>
                          </div>
                        )}
                        <p className="mt-1 text-xs text-slate-500">
                          Đề: {a.exam_title} ({a.question_count} câu) · Chủ phòng: {a.host_name}
                        </p>
                      </div>

                      <Link
                        href={`/arena/${a.room_code}`}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-extrabold text-white shadow-sm transition hover:bg-indigo-700"
                      >
                        <span>{a.status === 'FINISHED' ? 'Xem kết quả' : 'Vào sảnh'}</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

export default function ArenaIndexPage() {
  return (
    <RoleGuard>
      <Suspense
        fallback={
          <div className="mx-auto max-w-7xl px-4 py-12 text-center text-sm text-slate-500">
            Đang tải Đấu trường...
          </div>
        }
      >
        <ArenaPageContent />
      </Suspense>
    </RoleGuard>
  );
}
