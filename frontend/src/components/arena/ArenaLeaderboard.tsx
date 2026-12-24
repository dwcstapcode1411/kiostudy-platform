'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Award,
  Crown,
  Flame,
  Info,
  Medal,
  RefreshCw,
  ShieldCheck,
  Trophy,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useAuth, type AvatarConfig } from '@/contexts/AuthContext';
import AvatarSvg from '@/components/AvatarSvg';
import RankBadge, { type ArenaTierCode, type ArenaTierInfo } from './RankBadge';
import { WildlifeMascot } from '@/components/theme/WildlifeTheme';

export interface LeaderboardEntry {
  rank: number;
  user_id: number;
  full_name: string;
  school_name: string | null;
  grade_level: number;
  avatar_json: AvatarConfig | null;
  arena_points: number;
  period_points: number;
  arena_wins: number;
  arena_matches: number;
  xp_points: number;
  streak_days: number;
  tier: ArenaTierInfo;
}

export interface MyArenaRank {
  rank: number | null;
  total_players: number;
  arena_points: number;
  period_points: number;
  arena_wins: number;
  arena_matches: number;
  tier: ArenaTierInfo;
  next_tier: ArenaTierInfo | null;
  points_to_next_tier: number;
  progress_pct: number;
}

interface LeaderboardResponse {
  top3: LeaderboardEntry[];
  entries: LeaderboardEntry[];
  my_rank: MyArenaRank | null;
  tiers: ArenaTierInfo[];
}

export default function ArenaLeaderboard() {
  const { user, avatarItems } = useAuth();

  const [tierFilter, setTierFilter] = useState<'ALL' | ArenaTierCode>('ALL');
  const [period, setPeriod] = useState<'ALL' | 'WEEK' | 'MONTH'>('ALL');
  const [grade, setGrade] = useState<string>('ALL');

  const [data, setData] = useState<LeaderboardResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const loadLeaderboard = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (tierFilter !== 'ALL') qs.set('tier', tierFilter);
      if (period !== 'ALL') qs.set('period', period);
      if (grade !== 'ALL') qs.set('grade', grade);
      qs.set('limit', '50');

      const res = await apiFetch<LeaderboardResponse>(`/api/arena/leaderboard?${qs.toString()}`);
      setData(res);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [tierFilter, period, grade]);

  useEffect(() => {
    void loadLeaderboard();
  }, [loadLeaderboard]);

  const top1 = data?.top3?.find((e) => e.rank === 1) || null;
  const top2 = data?.top3?.find((e) => e.rank === 2) || null;
  const top3 = data?.top3?.find((e) => e.rank === 3) || null;
  const myRank = data?.my_rank || null;

  const winRate =
    myRank && myRank.arena_matches > 0
      ? Math.round((myRank.arena_wins / myRank.arena_matches) * 100)
      : 0;

  return (
    <div className="space-y-6">
      {/* 1. THẺ CẤP BẬC CỦA TÔI */}
      {myRank && (
        <section className="rounded-3xl border border-indigo-200 bg-gradient-to-br from-indigo-950 via-indigo-900 to-sky-900 p-5 text-white shadow-lg sm:p-6">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-center gap-4">
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-white/10 ring-2 ring-white/25 backdrop-blur">
                <RankBadge tierCode={myRank.tier.code} size="lg" showLabel={false} />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-sky-200">
                    Cấp bậc Đấu trường của bạn
                  </span>
                  <RankBadge tierCode={myRank.tier.code} size="sm" />
                </div>
                <div className="mt-1 flex flex-wrap items-baseline gap-2.5">
                  <span className="text-2xl font-extrabold sm:text-3xl">
                    {myRank.arena_points.toLocaleString('vi-VN')} điểm
                  </span>
                  {myRank.rank !== null && (
                    <span className="rounded-full bg-amber-400/20 px-2.5 py-0.5 text-xs font-extrabold text-amber-200">
                      Hạng #{myRank.rank} / {myRank.total_players}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5 sm:gap-3 lg:w-80">
              <div className="rounded-2xl bg-white/10 px-3 py-2.5 text-center backdrop-blur-sm">
                <div className="text-[11px] font-semibold text-indigo-200">Số trận</div>
                <div className="mt-0.5 text-lg font-extrabold">{myRank.arena_matches}</div>
              </div>
              <div className="rounded-2xl bg-white/10 px-3 py-2.5 text-center backdrop-blur-sm">
                <div className="text-[11px] font-semibold text-amber-200">Hạng 1</div>
                <div className="mt-0.5 text-lg font-extrabold">{myRank.arena_wins}</div>
              </div>
              <div className="rounded-2xl bg-white/10 px-3 py-2.5 text-center backdrop-blur-sm">
                <div className="text-[11px] font-semibold text-emerald-200">Tỉ lệ thắng</div>
                <div className="mt-0.5 text-lg font-extrabold">{winRate}%</div>
              </div>
            </div>
          </div>

          {/* Thanh tiến độ thăng hạng */}
          <div className="mt-5">
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
              <span className="text-indigo-100">
                {myRank.next_tier
                  ? `Tiến độ lên Hạng ${myRank.next_tier.name}`
                  : 'Bạn đã chạm đỉnh cao Hạng Kim Cương!'}
              </span>
              <span className="text-amber-200">
                {myRank.next_tier
                  ? `Còn thiếu ${myRank.points_to_next_tier.toLocaleString('vi-VN')} điểm (${myRank.progress_pct}%)`
                  : '100% · Đỉnh cao Đấu trường'}
              </span>
            </div>
            <div className="h-3 w-full overflow-hidden rounded-full bg-white/15">
              <div
                className="h-full rounded-full bg-gradient-to-r from-amber-400 via-sky-400 to-emerald-400 transition-all duration-500"
                style={{ width: `${myRank.progress_pct}%` }}
              />
            </div>
          </div>
        </section>
      )}

      {/* 2. BỘ LỌC HẠNG, KỲ & KHỐI LỚP */}
      <section className="space-y-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setTierFilter('ALL')}
              className={`rounded-full border-2 px-4 py-1.5 text-xs font-extrabold transition duration-200 ${
                tierFilter === 'ALL'
                  ? 'border-[#356610] bg-[#468216] text-white shadow-sm'
                  : 'border-[#D4EBF7] bg-white text-slate-700 hover:bg-meadow-50'
              }`}
            >
              Tất cả ({data?.tiers?.reduce((acc, t) => acc + (t.student_count || 0), 0) ?? 0})
            </button>

            {(data?.tiers || []).map((t) => (
              <button
                key={t.code}
                type="button"
                onClick={() => setTierFilter(t.code)}
                className={`inline-flex items-center gap-1.5 rounded-full border-2 px-3.5 py-1.5 text-xs font-extrabold transition duration-200 ${
                  tierFilter === t.code
                    ? 'border-[#132431] bg-[#1B3142] text-white shadow-sm'
                    : 'border-[#D4EBF7] bg-white text-slate-700 hover:bg-meadow-50'
                }`}
              >
                <RankBadge tierCode={t.code} size="sm" showLabel={false} />
                <span>{t.name}</span>
                <span
                  className={`kio-num rounded-full px-1.5 py-0.5 text-[10px] ${
                    tierFilter === t.code ? 'bg-white/20 text-[#FDB827]' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {t.student_count ?? 0}
                </span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-bold">
              {(
                [
                  { id: 'ALL', label: 'Mọi thời gian' },
                  { id: 'WEEK', label: 'Tuần này' },
                  { id: 'MONTH', label: 'Tháng này' },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPeriod(p.id)}
                  className={`rounded-lg px-2.5 py-1 transition ${
                    period === p.id
                      ? 'bg-white text-indigo-700 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <select
              value={grade}
              onChange={(e) => setGrade(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700"
            >
              <option value="ALL">Tất cả khối lớp</option>
              {[6, 7, 8, 9, 10, 11, 12].map((g) => (
                <option key={g} value={String(g)}>
                  Khối lớp {g}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => void loadLeaderboard()}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50"
              title="Làm mới bảng xếp hạng"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </section>

      {/* 3. BỤC VINH DANH TOP 1 - 2 - 3 (Viền sáng kim loại Đồng / Bạc / Vàng) */}
      <section className="rounded-[28px] border-2 border-[#FDE09B] bg-gradient-to-b from-[#FFF9EB] via-white to-white p-5 shadow-kio-card sm:p-8">
        <div className="mb-6 flex flex-col items-center text-center">
          <WildlifeMascot animal="lion" size={68} />
          <span className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-[#FFF4D6] px-3.5 py-1 text-xs font-extrabold text-[#6B3E26] ring-1 ring-[#FDE09B]">
            <Trophy className="h-3.5 w-3.5 text-[#D97706]" /> BỤC VINH DANH TOP 3 ĐẤU TRƯỜNG
          </span>
          <h2 className="font-display mt-2 text-xl font-extrabold text-slate-900 sm:text-2xl">
            Những gương mặt dẫn đầu tốc độ &amp; bản lĩnh
          </h2>
        </div>

        {loading && !data ? (
          <div className="grid grid-cols-3 gap-3 sm:gap-5">
            {[1, 2, 3].map((k) => (
              <div key={k} className="h-52 animate-pulse rounded-3xl bg-slate-100" />
            ))}
          </div>
        ) : data && data.top3.length > 0 ? (
          <div className="mx-auto grid max-w-4xl grid-cols-3 items-end gap-2 sm:gap-5">
            {/* HẠNG 2 - TRÁI (BẠC KIM LOẠI) */}
            <div className="flex flex-col items-center">
              {top2 ? (
                <div className="flex w-full flex-col items-center rounded-[28px] border-2 border-slate-300 bg-gradient-to-b from-slate-50 via-white to-slate-100/90 px-2 pb-4 pt-4 text-center shadow-md ring-2 ring-slate-200/80 sm:px-4 sm:pb-6 sm:pt-5">
                  <div className="mb-2 inline-flex items-center gap-1 rounded-full bg-slate-700 px-2.5 py-0.5 text-[11px] font-extrabold text-white">
                    <Medal className="h-3 w-3 text-slate-200" /> #2
                  </div>
                  <AvatarSvg
                    avatarJson={top2.avatar_json}
                    items={avatarItems}
                    size="sm"
                    className="ring-3 ring-slate-300 sm:scale-110"
                  />
                  <div className="mt-3 line-clamp-1 w-full text-xs font-extrabold text-slate-900 sm:text-sm">
                    {top2.full_name}
                  </div>
                  <div className="text-[10px] font-semibold text-slate-500 sm:text-xs">
                    Lớp {top2.grade_level}
                  </div>
                  <div className="mt-2">
                    <RankBadge tierCode={top2.tier.code} size="sm" />
                  </div>
                  <div className="mt-2 text-sm font-extrabold text-indigo-700 sm:text-lg">
                    {(period === 'ALL' ? top2.arena_points : top2.period_points).toLocaleString('vi-VN')}đ
                  </div>
                  <div className="mt-1 hidden text-[11px] text-slate-500 sm:block">
                    {top2.arena_wins} lần nhất · {top2.arena_matches} trận
                  </div>
                </div>
              ) : (
                <div className="flex h-40 w-full items-center justify-center rounded-3xl border border-dashed border-slate-200 bg-slate-50/50 text-xs font-semibold text-slate-400">
                  Vị trí #2
                </div>
              )}
              <div className="mt-1.5 h-3 w-4/5 rounded-b-xl bg-slate-300/70" />
            </div>

            {/* HẠNG 1 - GIỮA (VÀNG KIM LOẠI + VƯƠNG MIỆN) */}
            <div className="flex flex-col items-center">
              {top1 ? (
                <div className="flex w-full flex-col items-center rounded-[28px] border-2 border-[#FDB827] bg-gradient-to-b from-[#FFF7DF] via-white to-[#FEF3C7] px-2 pb-6 pt-4 text-center shadow-xl ring-4 ring-[#FDB827]/25 sm:px-5 sm:pb-8 sm:pt-5">
                  <div className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-amber-500 px-3 py-1 text-xs font-extrabold text-white shadow-sm">
                    <Crown className="h-3.5 w-3.5" /> Hạng #1
                  </div>
                  <AvatarSvg
                    avatarJson={top1.avatar_json}
                    items={avatarItems}
                    size="md"
                    className="ring-4 ring-amber-400"
                  />
                  <div className="mt-3 line-clamp-1 w-full text-xs font-extrabold text-slate-900 sm:text-base">
                    {top1.full_name}
                  </div>
                  <div className="text-[10px] font-semibold text-amber-800 sm:text-xs">
                    Lớp {top1.grade_level}
                    {top1.school_name ? ` · ${top1.school_name}` : ''}
                  </div>
                  <div className="mt-2">
                    <RankBadge tierCode={top1.tier.code} size="sm" />
                  </div>
                  <div className="mt-2 text-base font-extrabold text-amber-700 sm:text-2xl">
                    {(period === 'ALL' ? top1.arena_points : top1.period_points).toLocaleString('vi-VN')}đ
                  </div>
                  <div className="mt-1 hidden text-xs font-semibold text-amber-900/80 sm:block">
                    {top1.arena_wins} lần nhất · {top1.arena_matches} trận
                  </div>
                </div>
              ) : (
                <div className="flex h-48 w-full items-center justify-center rounded-3xl border border-dashed border-amber-200 bg-amber-50/40 text-xs font-semibold text-amber-500">
                  Vị trí #1
                </div>
              )}
              <div className="mt-1.5 h-5 w-4/5 rounded-b-xl bg-amber-300/80" />
            </div>

            {/* HẠNG 3 - PHẢI (ĐỒNG KIM LOẠI) */}
            <div className="flex flex-col items-center">
              {top3 ? (
                <div className="flex w-full flex-col items-center rounded-[28px] border-2 border-[#E3B272] bg-gradient-to-b from-[#FDF6EC] via-white to-[#FCEAD2]/80 px-2 pb-3 pt-4 text-center shadow-md ring-2 ring-[#EFC68E]/60 sm:px-4 sm:pb-5 sm:pt-5">
                  <div className="mb-2 inline-flex items-center gap-1 rounded-full bg-amber-800 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-50">
                    <Award className="h-3 w-3 text-amber-300" /> #3
                  </div>
                  <AvatarSvg
                    avatarJson={top3.avatar_json}
                    items={avatarItems}
                    size="sm"
                    className="ring-3 ring-amber-300 sm:scale-105"
                  />
                  <div className="mt-3 line-clamp-1 w-full text-xs font-extrabold text-slate-900 sm:text-sm">
                    {top3.full_name}
                  </div>
                  <div className="text-[10px] font-semibold text-slate-500 sm:text-xs">
                    Lớp {top3.grade_level}
                  </div>
                  <div className="mt-2">
                    <RankBadge tierCode={top3.tier.code} size="sm" />
                  </div>
                  <div className="mt-2 text-sm font-extrabold text-indigo-700 sm:text-lg">
                    {(period === 'ALL' ? top3.arena_points : top3.period_points).toLocaleString('vi-VN')}đ
                  </div>
                  <div className="mt-1 hidden text-[11px] text-slate-500 sm:block">
                    {top3.arena_wins} lần nhất · {top3.arena_matches} trận
                  </div>
                </div>
              ) : (
                <div className="flex h-36 w-full items-center justify-center rounded-3xl border border-dashed border-orange-200 bg-orange-50/40 text-xs font-semibold text-orange-400">
                  Vị trí #3
                </div>
              )}
              <div className="mt-1.5 h-2.5 w-4/5 rounded-b-xl bg-amber-700/30" />
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-8 text-center text-sm text-slate-500">
            Chưa có thí sinh nào ở bộ lọc này. Hãy tham gia Đấu trường để mở màn bảng vàng!
          </div>
        )}
      </section>

      {/* 4. DANH SÁCH BẢNG XẾP HẠNG CHI TIẾT */}
      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
            <ShieldCheck className="h-5 w-5 text-indigo-600" />
            Bảng xếp hạng chi tiết ({data?.entries?.length || 0} thí sinh)
          </h3>
          <span className="text-xs font-semibold text-slate-500">
            {period === 'ALL'
              ? 'Xếp theo tổng điểm Đấu trường tích lũy'
              : period === 'WEEK'
                ? 'Xếp theo điểm ghi được trong 7 ngày qua'
                : 'Xếp theo điểm ghi được trong 30 ngày qua'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                <th className="py-2.5 pr-3">Hạng</th>
                <th className="py-2.5 pr-3">Học sinh</th>
                <th className="py-2.5 pr-3">Cấp bậc</th>
                <th className="py-2.5 pr-3 text-right">
                  {period === 'ALL' ? 'Điểm Đấu trường' : 'Điểm kỳ này'}
                </th>
                <th className="py-2.5 pr-3 text-right">Thắng / Trận</th>
                <th className="py-2.5 text-right">Streak</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(data?.entries || []).map((row) => {
                const isMe = user?.id === row.user_id;
                return (
                  <tr
                    key={row.user_id}
                    className={`transition ${
                      isMe ? 'bg-indigo-50/90 font-bold' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="py-3 pr-3">
                      <span
                        className={`inline-flex h-7 w-7 items-center justify-center rounded-full text-xs font-extrabold ${
                          row.rank === 1
                            ? 'bg-amber-400 text-amber-950'
                            : row.rank === 2
                              ? 'bg-slate-300 text-slate-800'
                              : row.rank === 3
                                ? 'bg-amber-700 text-amber-50'
                                : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {row.rank}
                      </span>
                    </td>
                    <td className="py-3 pr-3">
                      <div className="flex items-center gap-2.5">
                        <AvatarSvg avatarJson={row.avatar_json} items={avatarItems} size="xs" />
                        <div>
                          <div className="flex items-center gap-1.5 font-extrabold text-slate-900">
                            <span>{row.full_name}</span>
                            {isMe && (
                              <span className="rounded-full bg-indigo-600 px-2 py-0.5 text-[10px] font-extrabold text-white">
                                Bạn
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Lớp {row.grade_level}
                            {row.school_name ? ` · ${row.school_name}` : ''}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 pr-3">
                      <RankBadge tierCode={row.tier.code} size="sm" />
                    </td>
                    <td className="py-3 pr-3 text-right">
                      <div className="text-sm font-extrabold text-indigo-700">
                        {(period === 'ALL' ? row.arena_points : row.period_points).toLocaleString(
                          'vi-VN'
                        )}
                      </div>
                      {period !== 'ALL' && (
                        <div className="text-[10px] text-slate-400">
                          Tổng: {row.arena_points.toLocaleString('vi-VN')}
                        </div>
                      )}
                    </td>
                    <td className="py-3 pr-3 text-right font-bold text-slate-700">
                      {row.arena_wins} / {row.arena_matches}
                    </td>
                    <td className="py-3 text-right">
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 font-bold text-amber-700">
                        <Flame className="h-3 w-3 text-amber-500" /> {row.streak_days}d
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 5. BẢNG QUY CHUẨN 5 CẤP BẬC ĐẤU TRƯỜNG */}
      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <h3 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
          <Info className="h-5 w-5 text-sky-600" />
          Hệ thống 5 cấp bậc Đấu trường KIOSTUDY
        </h3>
        <p className="mt-1 text-xs text-slate-500">
          Mỗi trận thi đấu hoàn tất sẽ tự động cộng điểm tốc độ vào tổng điểm Đấu trường để thăng
          hạng và nhận thông báo vinh danh ngay lập tức.
        </p>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {(data?.tiers || []).map((t) => (
            <div
              key={t.code}
              className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50/70 p-4"
            >
              <div>
                <RankBadge tierCode={t.code} size="md" />
                <div className="mt-3 text-xs font-extrabold text-slate-800">
                  {t.max_points !== null
                    ? `${t.min_points.toLocaleString('vi-VN')} – ${t.max_points.toLocaleString('vi-VN')} điểm`
                    : `Từ ${t.min_points.toLocaleString('vi-VN')} điểm trở lên`}
                </div>
                {t.description && (
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-500">{t.description}</p>
                )}
              </div>
              <div className="mt-3 border-t border-slate-200/80 pt-2 text-[11px] font-bold text-indigo-700">
                {t.student_count ?? 0} học sinh hiện tại
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
