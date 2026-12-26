'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  CheckCircle2,
  Flame,
  Gift,
  HeartHandshake,
  Loader2,
  Plus,
  Send,
  Sparkles,
  Swords,
  Target,
  UserCheck,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import { useAuth, type AvatarConfig } from '@/contexts/AuthContext';
import AvatarSvg from '@/components/AvatarSvg';
import { useToast } from '@/components/ui/ToastProvider';

interface ConnectionUser {
  id: number;
  friendship_id?: number;
  full_name: string;
  school_name: string | null;
  province_name: string | null;
  grade_level: number | null;
  class_name: string | null;
  xp_points: number;
  streak_days: number;
  avatar_json: AvatarConfig | null;
  buddy_streak?: number;
  best_buddy_streak?: number;
  focus_mode?: boolean;
  is_in_focus_mode?: boolean;
}

interface ConnectionsPayload {
  following: ConnectionUser[];
  followers: ConnectionUser[];
  friends: ConnectionUser[];
  incoming_requests: ConnectionUser[];
  outgoing_requests: ConnectionUser[];
  coop_bonus_today: { used: number; max: number };
}

interface CoopQuestItem {
  id: number;
  title: string;
  quest_type: 'POMODORO_MINUTES' | 'EXAMS_HIGH_SCORE' | 'JOURNAL_GAPS_SOLVED';
  target_value: number;
  current_value: number;
  reward_xp: number;
  week_start_date: string;
  status: 'ACTIVE' | 'COMPLETED' | 'EXPIRED';
  my_contributed_value: number;
  my_reward_claimed: boolean;
  progress_pct: number;
  members: Array<{
    student_id: number;
    full_name: string;
    contributed_value: number;
    reward_claimed: boolean;
    avatar_json: AvatarConfig | null;
  }>;
}

const QUEST_TYPE_LABELS: Record<
  CoopQuestItem['quest_type'],
  { label: string; unit: string; defaultTarget: number; reward: number }
> = {
  POMODORO_MINUTES: {
    label: 'Tổng phút tập trung Pomodoro',
    unit: 'phút',
    defaultTarget: 150,
    reward: 150,
  },
  EXAMS_HIGH_SCORE: {
    label: 'Số đề luyện thi đạt ≥ 7.5 điểm',
    unit: 'đề',
    defaultTarget: 4,
    reward: 200,
  },
  JOURNAL_GAPS_SOLVED: {
    label: 'Số chỗ hổng gỡ xong trong Nhật ký',
    unit: 'chỗ hổng',
    defaultTarget: 4,
    reward: 160,
  },
};

export default function SocialConnectionsPanel({
  mode,
  activeRoomCode,
}: {
  mode: 'connections' | 'coop';
  activeRoomCode?: string | null;
}) {
  const { avatarItems, refreshUser } = useAuth();
  const router = useRouter();
  const toast = useToast();

  const [connData, setConnData] = useState<ConnectionsPayload | null>(null);
  const [quests, setQuests] = useState<CoopQuestItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [duelingId, setDuelingId] = useState<number | null>(null);

  // Create Co-op Quest modal/form state
  const [creatingQuest, setCreatingQuest] = useState<boolean>(false);
  const [questTitle, setQuestTitle] = useState<string>('Chinh phục 150 phút Pomodoro tuần này');
  const [questType, setQuestType] =
    useState<CoopQuestItem['quest_type']>('POMODORO_MINUTES');
  const [questTarget, setQuestTarget] = useState<number>(150);
  const [selectedFriends, setSelectedFriends] = useState<number[]>([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [cRes, qRes] = await Promise.all([
        apiFetch<ConnectionsPayload>('/api/social/connections'),
        apiFetch<{ quests: CoopQuestItem[] }>('/api/social/coop-quests'),
      ]);
      setConnData(cRes);
      setQuests(qRes.quests || []);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải dữ liệu bạn học.');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleRespond(friendshipId: number, action: 'ACCEPTED' | 'DECLINED') {
    setBusyId(friendshipId);
    try {
      const res = await apiFetch<{ message: string }>(`/api/social/friends/${friendshipId}/respond`, {
        method: 'PATCH',
        body: { action },
      });
      toast.success(res.message);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể xử lý lời mời.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleUnfollow(targetId: number) {
    setBusyId(targetId);
    try {
      await apiFetch(`/api/social/follow/${targetId}`, { method: 'DELETE' });
      toast.success('Đã bỏ theo dõi.');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể bỏ theo dõi.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleInvitePomodoro(friend: ConnectionUser) {
    const code = activeRoomCode || 'POMO-TEAM';
    setBusyId(friend.id);
    try {
      const res = await apiFetch<{ message: string; sent: boolean; focus_mode: boolean }>(
        '/api/social/invite-activity',
        {
          method: 'POST',
          body: {
            target_user_id: friend.id,
            activity_type: 'POMODORO_ROOM',
            room_code: code,
            title: `Phòng học cùng ${friend.full_name}`,
          },
        }
      );
      if (res.focus_mode) {
        toast.info(res.message);
      } else {
        toast.success(res.message);
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể gửi lời mời.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleQuickDuel(friend: ConnectionUser) {
    setDuelingId(friend.id);
    try {
      const res = await apiFetch<{ message: string; arena: { room_code: string } }>(
        '/api/arena/duel/invite',
        {
          method: 'POST',
          body: { opponent_id: friend.id },
        }
      );
      toast.success(res.message || `Đã gửi lời mời thách đấu 1v1 đến ${friend.full_name}!`);
      router.push(`/arena/${res.arena.room_code}`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể mở phòng thách đấu 1v1.');
    } finally {
      setDuelingId(null);
    }
  }

  async function handleCreateQuest(e: React.FormEvent) {
    e.preventDefault();
    if (selectedFriends.length === 0) {
      toast.error('Vui lòng chọn từ 1 đến 3 Bạn học thân để lập Tổ đội.');
      return;
    }
    setCreatingQuest(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/social/coop-quests', {
        method: 'POST',
        body: {
          title: questTitle.trim(),
          quest_type: questType,
          target_value: questTarget,
          member_ids: selectedFriends,
        },
      });
      toast.success(res.message);
      setSelectedFriends([]);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tạo Nhiệm vụ Tổ đội.');
    } finally {
      setCreatingQuest(false);
    }
  }

  async function handleClaimQuest(questId: number) {
    setBusyId(questId);
    try {
      const res = await apiFetch<{ message: string }>(`/api/social/coop-quests/${questId}/claim`, {
        method: 'POST',
      });
      toast.success(res.message);
      await Promise.all([loadAll(), refreshUser()]);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể nhận thưởng XP.');
    } finally {
      setBusyId(null);
    }
  }

  if (loading) {
    return (
      <div className="kio-card flex items-center justify-center gap-2 py-14 text-xs font-bold text-slate-500">
        <Loader2 className="h-5 w-5 animate-spin text-meadow-600" />
        Đang tải dữ liệu bạn học &amp; tổ đội...
      </div>
    );
  }

  if (mode === 'connections') {
    const friends = connData?.friends || [];
    const incoming = connData?.incoming_requests || [];
    const following = connData?.following || [];
    const followers = connData?.followers || [];
    const bonus = connData?.coop_bonus_today || { used: 0, max: 3 };

    return (
      <div className="space-y-6">
        {/* Banner Anti-Farm Co-op Bonus */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-gradient-to-r from-amber-50 via-white to-emerald-50 p-4 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-100 text-amber-700">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-extrabold text-slate-900">
                Bonus +25% XP Đồng đội khi học thật cùng Bạn học thân
              </div>
              <p className="text-xs text-slate-600">
                Áp dụng khi hoàn thành phiên Pomodoro ≥ 25 phút (có tick chéo) hoặc thi Đấu trường Quiz cùng bạn học. Chống cày ảo: tối đa 3 lượt/ngày.
              </p>
            </div>
          </div>
          <span className="kio-num rounded-full bg-amber-100 px-3.5 py-1.5 text-xs font-extrabold text-amber-900 ring-1 ring-amber-300">
            Hôm nay: {bonus.used}/{bonus.max} lượt
          </span>
        </div>

        {/* Lời mời kết bạn đến */}
        {incoming.length > 0 && (
          <div className="kio-card p-5">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-extrabold text-slate-900">
              <HeartHandshake className="h-4 w-4 text-meadow-600" />
              Lời mời kết bạn học chờ duyệt ({incoming.length})
            </h3>
            <div className="grid gap-3 sm:grid-cols-2">
              {incoming.map((reqUser) => (
                <div
                  key={reqUser.friendship_id}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-meadow-200 bg-meadow-50/40 p-3.5"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <AvatarSvg avatarJson={reqUser.avatar_json} items={avatarItems} size="sm" />
                    <div className="min-w-0">
                      <Link
                        href={`/community/students/${reqUser.id}`}
                        className="truncate text-sm font-extrabold text-slate-900 hover:text-meadow-700"
                      >
                        {reqUser.full_name}
                      </Link>
                      <div className="truncate text-xs text-slate-500">
                        Khối {reqUser.grade_level || 10}
                        {reqUser.school_name ? ` • ${reqUser.school_name}` : ''}
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyId === reqUser.friendship_id}
                      onClick={() => void handleRespond(reqUser.friendship_id!, 'ACCEPTED')}
                      className="rounded-xl bg-meadow-600 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-meadow-700"
                    >
                      Chấp nhận
                    </button>
                    <button
                      type="button"
                      disabled={busyId === reqUser.friendship_id}
                      onClick={() => void handleRespond(reqUser.friendship_id!, 'DECLINED')}
                      className="rounded-xl border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-100"
                      title="Từ chối"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Danh sách Bạn học thân & Chuỗi ngày cùng học */}
        <div className="kio-card p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
              <Users className="h-5 w-5 text-meadow-600" />
              Bạn học thân ({friends.length})
            </h3>
            <Link
              href="/community"
              className="text-xs font-extrabold text-[#1B3142] hover:underline"
            >
              + Tìm thêm bạn học trong Cộng đồng →
            </Link>
          </div>

          {friends.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-500">
              Bạn chưa có Bạn học thân nào. Hãy ghé{' '}
              <Link href="/community" className="font-extrabold text-[#1B3142] underline">
                Cộng đồng học thuật
              </Link>{' '}
              để kết bạn và cùng giữ chuỗi ngày học!
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {friends.map((fr) => {
                const inFocus = Boolean(fr.is_in_focus_mode || fr.focus_mode);
                return (
                <div
                  key={fr.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <AvatarSvg avatarJson={fr.avatar_json} items={avatarItems} size="sm" />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Link
                          href={`/community/students/${fr.id}`}
                          className="block truncate text-sm font-extrabold text-slate-900 hover:text-meadow-700"
                        >
                          {fr.full_name}
                        </Link>
                        {inFocus && (
                          <span
                            className="inline-flex items-center gap-1 rounded-full bg-[#1B3142] px-2 py-0.5 text-[10px] font-extrabold text-emerald-200"
                            title="Bạn học đang bật Chế độ Tập trung — lời mời sẽ được lưu im lặng để xem sau"
                          >
                            🎯 Đang tập trung
                          </span>
                        )}
                      </div>
                      <div className="truncate text-xs text-slate-500">
                        Khối {fr.grade_level || 10}
                        {fr.school_name ? ` • ${fr.school_name}` : ''}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <span className="kio-num inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-extrabold text-amber-800 ring-1 ring-amber-200">
                          <Flame className="h-3 w-3 text-amber-600" />
                          Chuỗi cùng học: {fr.buddy_streak || 0} ngày
                        </span>
                        <span className="kio-num text-[11px] font-bold text-slate-500">
                          {fr.xp_points.toLocaleString('vi-VN')} XP
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busyId === fr.id}
                      onClick={() => void handleInvitePomodoro(fr)}
                      title={
                        inFocus
                          ? 'Bạn ấy đang bật Chế độ Tập trung — lời mời sẽ được lưu im lặng vào hộp thư để xem sau'
                          : 'Mời cùng học Pomodoro'
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#3B7A14] px-3 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-[#2E620E]"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Mời Pomodoro
                    </button>
                    <button
                      type="button"
                      disabled={duelingId === fr.id}
                      onClick={() => void handleQuickDuel(fr)}
                      title={
                        inFocus
                          ? 'Bạn ấy đang bật Chế độ Tập trung — hãy cân nhắc mời sau hoặc để lời mời trong hộp thư'
                          : 'Thách đấu Đấu trường 1v1'
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-extrabold text-amber-950 shadow-sm hover:bg-amber-100 disabled:opacity-60"
                    >
                      {duelingId === fr.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-700" />
                      ) : (
                        <Swords className="h-3.5 w-3.5 text-amber-700" />
                      )}
                      Thách đấu 1v1
                    </button>
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Đang theo dõi & Người theo dõi */}
        <div className="grid gap-5 md:grid-cols-2">
          <div className="kio-card p-5">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-extrabold text-slate-900">
              <UserCheck className="h-4 w-4 text-[#1B3142]" />
              Đang theo dõi ({following.length})
            </h3>
            {following.length === 0 ? (
              <p className="text-xs text-slate-500">Bạn chưa theo dõi học sinh nào.</p>
            ) : (
              <div className="space-y-2.5">
                {following.map((u) => (
                  <div
                    key={u.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2"
                  >
                    <Link
                      href={`/community/students/${u.id}`}
                      className="flex items-center gap-2.5 min-w-0"
                    >
                      <AvatarSvg avatarJson={u.avatar_json} items={avatarItems} size="sm" />
                      <div className="min-w-0">
                        <div className="truncate text-xs font-extrabold text-slate-900">
                          {u.full_name}
                        </div>
                        <div className="truncate text-[11px] text-slate-500">
                          Khối {u.grade_level || 10} • {u.xp_points.toLocaleString('vi-VN')} XP
                        </div>
                      </div>
                    </Link>
                    <button
                      type="button"
                      disabled={busyId === u.id}
                      onClick={() => void handleUnfollow(u.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-600 hover:bg-slate-100"
                    >
                      <UserMinus className="h-3 w-3" /> Bỏ
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="kio-card p-5">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-extrabold text-slate-900">
              <Users className="h-4 w-4 text-emerald-600" />
              Người theo dõi bạn ({followers.length})
            </h3>
            {followers.length === 0 ? (
              <p className="text-xs text-slate-500">Chưa có người theo dõi mới.</p>
            ) : (
              <div className="space-y-2.5">
                {followers.map((u) => (
                  <Link
                    key={u.id}
                    href={`/community/students/${u.id}`}
                    className="flex items-center gap-2.5 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2 hover:bg-slate-100"
                  >
                    <AvatarSvg avatarJson={u.avatar_json} items={avatarItems} size="sm" />
                    <div className="min-w-0">
                      <div className="truncate text-xs font-extrabold text-slate-900">
                        {u.full_name}
                      </div>
                      <div className="truncate text-[11px] text-slate-500">
                        Khối {u.grade_level || 10} • {u.xp_points.toLocaleString('vi-VN')} XP
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // mode === 'coop' — Nhiệm vụ Tổ đội Tuần
  const friends = connData?.friends || [];
  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Cột trái: Danh sách Nhiệm vụ Tổ đội */}
      <div className="space-y-4 lg:col-span-7">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
            <Target className="h-5 w-5 text-meadow-600" />
            Nhiệm vụ Tổ đội Tuần của bạn ({quests.length})
          </h3>
        </div>

        {quests.length === 0 ? (
          <div className="kio-card p-8 text-center text-xs text-slate-500">
            Chưa có Nhiệm vụ Tổ đội nào trong tuần này. Hãy rủ 1–3 Bạn học thân ở khung bên phải để
            cùng nhận thưởng +150–200 XP!
          </div>
        ) : (
          quests.map((q) => {
            const meta = QUEST_TYPE_LABELS[q.quest_type];
            return (
              <div key={q.id} className="kio-card space-y-4 p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${
                          q.status === 'COMPLETED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-sky-100 text-sky-800'
                        }`}
                      >
                        {q.status === 'COMPLETED' ? 'Đã hoàn thành' : 'Đang thực hiện'}
                      </span>
                      <span className="kio-num inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-900">
                        <Gift className="h-3 w-3" /> +{q.reward_xp} XP / thành viên
                      </span>
                    </div>
                    <h4 className="mt-1.5 text-base font-extrabold text-slate-900">{q.title}</h4>
                    <p className="text-xs text-slate-500">
                      {meta.label} • Tuần bắt đầu {q.week_start_date}
                    </p>
                  </div>

                  {q.status === 'COMPLETED' && !q.my_reward_claimed && (
                    <button
                      type="button"
                      disabled={busyId === q.id}
                      onClick={() => void handleClaimQuest(q.id)}
                      className="kio-btn-primary px-4 py-2 text-xs"
                    >
                      <Gift className="h-4 w-4" />
                      Nhận +{q.reward_xp} XP
                    </button>
                  )}
                  {q.my_reward_claimed && (
                    <span className="inline-flex items-center gap-1 rounded-xl bg-emerald-50 px-3 py-1.5 text-xs font-extrabold text-emerald-700 ring-1 ring-emerald-200">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Đã nhận thưởng
                    </span>
                  )}
                </div>

                {/* Progress bar */}
                <div>
                  <div className="mb-1 flex justify-between text-xs font-bold text-slate-700">
                    <span>Tiến độ tổ đội</span>
                    <span className="kio-num">
                      {q.current_value} / {q.target_value} {meta.unit} ({q.progress_pct}%)
                    </span>
                  </div>
                  <div className="h-3 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#4A931C] to-[#0EA5E9] transition-all"
                      style={{ width: `${q.progress_pct}%` }}
                    />
                  </div>
                </div>

                {/* Members contribution */}
                <div className="flex flex-wrap gap-2">
                  {q.members.map((m) => (
                    <div
                      key={m.student_id}
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
                    >
                      <span className="font-extrabold text-slate-800">{m.full_name}</span>
                      <span className="kio-num rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-meadow-700 ring-1 ring-slate-200">
                        +{m.contributed_value} {meta.unit}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Cột phải: Tạo Nhiệm vụ Tổ đội mới */}
      <form onSubmit={(e) => void handleCreateQuest(e)} className="kio-card h-fit space-y-4 p-5 lg:col-span-5">
        <div className="flex items-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-meadow-100 text-meadow-700">
            <Plus className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-slate-900">Tạo Nhiệm vụ Tổ đội Tuần</h3>
            <p className="text-xs text-slate-500">Chọn 1–3 Bạn học thân (tổng 2–4 thành viên)</p>
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-bold text-slate-700">Loại mục tiêu tuần</label>
          <select
            value={questType}
            onChange={(e) => {
              const next = e.target.value as CoopQuestItem['quest_type'];
              setQuestType(next);
              const def = QUEST_TYPE_LABELS[next];
              setQuestTarget(def.defaultTarget);
              setQuestTitle(`Cùng chinh phục ${def.defaultTarget} ${def.unit} tuần này`);
            }}
            className="kio-input text-xs"
          >
            {Object.entries(QUEST_TYPE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label} (+{v.reward} XP)
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <div className="col-span-2">
            <label className="mb-1 block text-xs font-bold text-slate-700">Tên nhiệm vụ</label>
            <input
              type="text"
              value={questTitle}
              onChange={(e) => setQuestTitle(e.target.value)}
              className="kio-input text-xs"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">
              Mục tiêu ({QUEST_TYPE_LABELS[questType].unit})
            </label>
            <input
              type="number"
              min={1}
              max={1200}
              value={questTarget}
              onChange={(e) => setQuestTarget(Number(e.target.value))}
              className="kio-input text-xs"
              required
            />
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-bold text-slate-700">
            Mời bạn học thân ({selectedFriends.length}/3)
          </label>
          {friends.length === 0 ? (
            <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">
              Bạn cần có ít nhất 1 Bạn học thân (đã chấp nhận kết bạn) để lập Tổ đội.
            </p>
          ) : (
            <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
              {friends.map((fr) => {
                const checked = selectedFriends.includes(fr.id);
                return (
                  <button
                    key={fr.id}
                    type="button"
                    onClick={() => {
                      setSelectedFriends((prev) =>
                        prev.includes(fr.id)
                          ? prev.filter((id) => id !== fr.id)
                          : prev.length < 3
                            ? [...prev, fr.id]
                            : prev
                      );
                    }}
                    className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-xs transition ${
                      checked
                        ? 'border-meadow-500 bg-meadow-50 font-extrabold text-meadow-900'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span>{fr.full_name}</span>
                    <span className="text-[11px]">
                      {checked ? 'Đã chọn ✓' : `🔥 ${fr.buddy_streak || 0} ngày`}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <button
          type="submit"
          disabled={creatingQuest || friends.length === 0}
          className="kio-btn-primary w-full py-2.5 text-xs"
        >
          {creatingQuest ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          Khởi động Nhiệm vụ Tổ đội
        </button>
      </form>
    </div>
  );
}
