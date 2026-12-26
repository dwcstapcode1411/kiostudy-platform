'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Award,
  BarChart3,
  Building2,
  CheckCircle2,
  Clock,
  Flame,
  HeartHandshake,
  Loader2,
  Lock,
  MapPin,
  ShieldCheck,
  Sparkles,
  Swords,
  Trophy,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
  Zap,
  Ban,
  MoreVertical,
} from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import { useAuth, type AvatarConfig } from '@/contexts/AuthContext';
import AvatarSvg from '@/components/AvatarSvg';
import RankBadge, { type ArenaRankInfo } from '@/components/arena/RankBadge';
import { useToast } from '@/components/ui/ToastProvider';

export type KudosType = 'INSPIRING' | 'CONSISTENT' | 'EXAM_MASTER' | 'HELPFUL_PEER';

interface StudentProfileData {
  student_id: number;
  is_self: boolean;
  is_in_focus_mode?: boolean;
  privacy_locks: {
    identity: boolean;
    arena_stats: boolean;
    academic_scores: boolean;
    achievements: boolean;
  };
  identity: {
    user_id: number;
    full_name: string;
    avatar_json: AvatarConfig | null;
    grade_level: number;
    enrollment_mode: 'SCHOOL' | 'INDEPENDENT';
    school_id: number | null;
    school_name: string | null;
    school_verify_status: string;
    class_name: string | null;
    province_name: string | null;
    district_name: string | null;
    affiliation_badge: string;
    bio: string | null;
  } | null;
  arena_stats: {
    arena_rank: ArenaRankInfo;
    arena_points: number;
    arena_wins: number;
    arena_matches: number;
    xp_points: number;
    streak_days: number;
    focused_minutes: number;
  } | null;
  academic_scores: {
    exams_completed: number;
    avg_exam_score: number;
    subject_strengths: Array<{
      subject_code: string;
      subject_name: string;
      attempts: number;
      avg_score: number;
    }>;
  } | null;
  achievements: {
    academic_rank_label: string | null;
    academic_rank_verified: boolean;
    verification_badge_label: string;
    achievements_list: string[];
  } | null;
  kudos_summary: {
    total: number;
    counts: Record<KudosType, number>;
  };
  already_kudosed_today: boolean;
  today_kudos_type: KudosType | null;
  match_compatibility: {
    compatibility_pct: number;
    hint: string;
  } | null;
  relationship_state?: {
    is_following: boolean;
    follower_count: number;
    friendship_status: 'NONE' | 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'BLOCKED';
    friendship_id: number | null;
    is_requester: boolean;
    buddy_streak: number;
    can_request_friend: boolean;
    allow_friend_requests: boolean;
    is_blocked: boolean;
    blocked_by_me: boolean;
  };
}

const KUDOS_BUTTONS: Array<{
  type: KudosType;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  cls: string;
}> = [
  {
    type: 'INSPIRING',
    label: 'Truyền cảm hứng',
    icon: Sparkles,
    cls: 'border-amber-200 bg-amber-50/80 text-amber-900 hover:bg-amber-100',
  },
  {
    type: 'CONSISTENT',
    label: 'Bền bỉ mỗi ngày',
    icon: Flame,
    cls: 'border-orange-200 bg-orange-50/80 text-orange-900 hover:bg-orange-100',
  },
  {
    type: 'EXAM_MASTER',
    label: 'Cao thủ giải đề',
    icon: Zap,
    cls: 'border-indigo-200 bg-indigo-50/80 text-indigo-900 hover:bg-indigo-100',
  },
  {
    type: 'HELPFUL_PEER',
    label: 'Bạn học nhiệt tình',
    icon: HeartHandshake,
    cls: 'border-emerald-200 bg-emerald-50/80 text-emerald-900 hover:bg-emerald-100',
  },
];

function PrivacyLockedBox({ title }: { title: string }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-dashed border-slate-200 bg-slate-50/80 p-4 text-xs text-slate-500">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-200/70 text-slate-500">
        <Lock className="h-4 w-4" />
      </div>
      <div>
        <div className="font-bold text-slate-700">{title}</div>
        <div>Học sinh đã đặt mục này ở chế độ riêng tư.</div>
      </div>
    </div>
  );
}

interface StudentProfileModalProps {
  studentId: number | null;
  mode?: 'modal' | 'page';
  onClose?: () => void;
}

export default function StudentProfileModal({
  studentId,
  mode = 'modal',
  onClose,
}: StudentProfileModalProps) {
  const { user, avatarItems } = useAuth();
  const router = useRouter();
  const toast = useToast();

  const [profile, setProfile] = useState<StudentProfileData | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [sendingKudos, setSendingKudos] = useState<KudosType | null>(null);
  const [socialBusy, setSocialBusy] = useState<boolean>(false);
  const [duelBusy, setDuelBusy] = useState<boolean>(false);
  const [menuOpen, setMenuOpen] = useState<boolean>(false);

  const loadProfile = useCallback(async () => {
    if (!studentId) return;
    setLoading(true);
    try {
      const res = await apiFetch<StudentProfileData>(`/api/community/students/${studentId}`);
      setProfile(res);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải hồ sơ học sinh.');
      if (mode === 'modal' && onClose) onClose();
    } finally {
      setLoading(false);
    }
  }, [studentId, mode, onClose, toast]);

  useEffect(() => {
    if (studentId) {
      void loadProfile();
    } else {
      setProfile(null);
    }
  }, [studentId, loadProfile]);

  async function handleSendKudos(kType: KudosType) {
    if (!profile || !studentId) return;
    if (user?.role !== 'STUDENT') {
      toast.info('Chỉ tài khoản Học sinh mới có thể gửi lời cổ vũ bạn học.');
      return;
    }
    if (profile.is_self) {
      toast.info('Bạn không thể tự gửi lời cổ vũ cho chính mình.');
      return;
    }
    if (profile.already_kudosed_today) {
      toast.info('Hôm nay bạn đã gửi lời cổ vũ cho bạn học này rồi!');
      return;
    }

    setSendingKudos(kType);
    try {
      const res = await apiFetch<{
        message: string;
        already_kudosed_today: boolean;
        today_kudos_type: KudosType;
        kudos_summary: StudentProfileData['kudos_summary'];
      }>(`/api/community/students/${studentId}/kudos`, {
        method: 'POST',
        body: { kudos_type: kType },
      });
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              already_kudosed_today: res.already_kudosed_today,
              today_kudos_type: res.today_kudos_type,
              kudos_summary: res.kudos_summary,
            }
          : prev
      );
      toast.success(res.message);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể gửi lời cổ vũ.');
    } finally {
      setSendingKudos(null);
    }
  }

  async function handleToggleFollow() {
    if (!studentId || !profile?.relationship_state) return;
    setSocialBusy(true);
    try {
      const isFollowing = profile.relationship_state.is_following;
      const res = await apiFetch<{ message: string; is_following: boolean; follower_count: number }>(
        `/api/social/follow/${studentId}`,
        { method: isFollowing ? 'DELETE' : 'POST' }
      );
      setProfile((prev) =>
        prev && prev.relationship_state
          ? {
              ...prev,
              relationship_state: {
                ...prev.relationship_state,
                is_following: res.is_following,
                follower_count: res.follower_count,
              },
            }
          : prev
      );
      toast.success(res.message);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể cập nhật trạng thái theo dõi.');
    } finally {
      setSocialBusy(false);
    }
  }

  async function handleFriendRequest() {
    if (!studentId) return;
    setSocialBusy(true);
    try {
      const res = await apiFetch<{ message: string; friendship_id: number; status: string }>(
        `/api/social/friends/request/${studentId}`,
        { method: 'POST' }
      );
      toast.success(res.message);
      await loadProfile();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể gửi lời mời kết bạn học.');
    } finally {
      setSocialBusy(false);
    }
  }

  async function handleRespondFriend(action: 'ACCEPTED' | 'DECLINED') {
    const fId = profile?.relationship_state?.friendship_id;
    if (!fId) return;
    setSocialBusy(true);
    try {
      const res = await apiFetch<{ message: string }>(`/api/social/friends/${fId}/respond`, {
        method: 'PATCH',
        body: { action },
      });
      toast.success(res.message);
      await loadProfile();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể xử lý lời mời kết bạn.');
    } finally {
      setSocialBusy(false);
    }
  }

  async function handleUnfriend() {
    if (!studentId) return;
    setSocialBusy(true);
    setMenuOpen(false);
    try {
      const res = await apiFetch<{ message: string }>(`/api/social/friends/${studentId}`, {
        method: 'DELETE',
      });
      toast.success(res.message);
      await loadProfile();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể hủy kết bạn học.');
    } finally {
      setSocialBusy(false);
    }
  }

  async function handleBlockUser() {
    if (!studentId) return;
    setSocialBusy(true);
    setMenuOpen(false);
    try {
      const res = await apiFetch<{ message: string }>(`/api/social/users/${studentId}/block`, {
        method: 'POST',
      });
      toast.success(res.message);
      await loadProfile();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể chặn tài khoản này.');
    } finally {
      setSocialBusy(false);
    }
  }

  async function handleQuickDuel() {
    if (!studentId || !profile) return;
    if (user?.role !== 'STUDENT') {
      if (onClose) onClose();
      router.push('/arena');
      return;
    }
    setDuelBusy(true);
    try {
      const res = await apiFetch<{
        message: string;
        arena: { room_code: string };
      }>('/api/arena/duel/invite', {
        method: 'POST',
        body: { opponent_id: studentId },
      });
      toast.success(res.message || 'Đã gửi lời mời thách đấu 1v1!');
      if (mode === 'modal' && onClose) onClose();
      router.push(`/arena/${res.arena.room_code}`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tạo phòng thách đấu 1v1.');
    } finally {
      setDuelBusy(false);
    }
  }

  if (!studentId) return null;

  const cardContent = (
    <div
      className={`w-full max-w-2xl rounded-3xl border-2 border-[#C3E6F8] bg-white shadow-2xl ${
        mode === 'modal'
          ? 'max-h-[88vh] overflow-y-auto sm:flex sm:flex-col sm:overflow-hidden'
          : 'overflow-hidden'
      }`}
    >
      {loading || !profile ? (
        <div className="flex flex-col items-center justify-center gap-2 py-16 text-xs font-bold text-slate-500">
          <Loader2 className="h-6 w-6 animate-spin text-meadow-600" />
          <span>Đang tải hồ sơ học tập...</span>
        </div>
      ) : profile.privacy_locks.identity || !profile.identity ? (
        <div className="space-y-4 p-8 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-600">
            <Lock className="h-7 w-7" />
          </div>
          <h3 className="text-lg font-extrabold text-slate-900">Hồ sơ đang ở chế độ Riêng tư</h3>
          <p className="mx-auto max-w-md text-xs leading-relaxed text-slate-600">
            Học sinh này hiện chỉ chia sẻ hồ sơ trong phạm vi trường học hoặc đang giữ chế độ riêng
            tư cá nhân.
          </p>
          {mode === 'modal' && onClose && (
            <button type="button" onClick={onClose} className="kio-btn-secondary px-5 py-2 text-xs">
              Đóng
            </button>
          )}
        </div>
      ) : (
        <div className={mode === 'modal' ? 'flex min-h-0 flex-1 flex-col' : ''}>
          {/* Header Identity */}
          <div className="relative shrink-0 border-b border-[#DCEFF8] bg-gradient-to-br from-[#DCF4FF] via-[#F2FBFF] to-[#EAF9E0] px-5 py-4 sm:px-6 sm:py-5">
            {mode === 'modal' && onClose && (
              <button
                type="button"
                onClick={onClose}
                className="absolute right-4 top-4 rounded-xl bg-white/80 p-1.5 text-slate-500 shadow-sm hover:bg-white hover:text-slate-900"
              >
                <X className="h-4 w-4" />
              </button>
            )}

            <div className="flex flex-wrap items-center gap-4">
              <div className="rounded-full bg-white p-1 shadow-md ring-4 ring-white">
                <AvatarSvg
                  avatarJson={profile.identity.avatar_json}
                  items={avatarItems}
                  size="lg"
                />
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-extrabold text-meadow-800 shadow-sm ring-1 ring-meadow-200">
                    Khối {profile.identity.grade_level}
                  </span>
                  {profile.is_in_focus_mode && (
                    <span
                      className="inline-flex items-center gap-1 rounded-full bg-[#1B3142] px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-200 shadow-sm"
                      title="Bạn học đang bật Chế độ Tập trung — lời mời sẽ được lưu im lặng trong hộp thư"
                    >
                      🎯 Đang tập trung
                    </span>
                  )}
                  {profile.identity.enrollment_mode === 'SCHOOL' &&
                  profile.identity.school_verify_status === 'VERIFIED' ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-800 ring-1 ring-emerald-300">
                      <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                      {profile.identity.school_name}
                      {profile.identity.class_name ? ` • Lớp ${profile.identity.class_name}` : ''}
                    </span>
                  ) : profile.identity.enrollment_mode === 'SCHOOL' ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-800">
                      <Building2 className="h-3 w-3" />
                      {profile.identity.school_name || 'Trường học'} (Chờ xác thực)
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2.5 py-0.5 text-[11px] font-extrabold text-sky-900 ring-1 ring-sky-300">
                      <MapPin className="h-3 w-3 text-sky-600" />
                      Học sinh tự do • {profile.identity.province_name || 'Việt Nam'}
                    </span>
                  )}
                </div>

                <h2 className="font-display mt-1.5 text-xl font-extrabold text-slate-900 sm:text-2xl">
                  {profile.identity.full_name}
                </h2>
                {profile.identity.province_name &&
                  profile.identity.enrollment_mode === 'SCHOOL' && (
                    <p className="text-xs font-semibold text-slate-600">
                      {profile.identity.district_name
                        ? `${profile.identity.district_name}, `
                        : ''}
                      {profile.identity.province_name}
                    </p>
                  )}
                {profile.identity.bio && (
                  <p className="mt-2 rounded-xl bg-white/80 px-3 py-2 text-xs leading-relaxed text-slate-700 ring-1 ring-[#DCEFF8]">
                    {profile.identity.bio}
                  </p>
                )}

                {/* Thanh hành động Theo dõi & Kết bạn học */}
                {profile.relationship_state && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-white/95 px-2.5 py-1 text-[11px] font-bold text-slate-600 ring-1 ring-slate-200">
                      <Users className="h-3.5 w-3.5 text-[#1B3142]" />
                      <span className="kio-num font-extrabold text-slate-900">
                        {profile.relationship_state.follower_count}
                      </span>{' '}
                      người theo dõi
                    </span>

                    {!profile.is_self && user?.role === 'STUDENT' && !profile.relationship_state.is_blocked && (
                      <>
                        <button
                          type="button"
                          disabled={socialBusy}
                          onClick={() => void handleToggleFollow()}
                          className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-extrabold transition ${
                            profile.relationship_state.is_following
                              ? 'border border-sky-300 bg-sky-50 text-[#1B3142] hover:bg-sky-100'
                              : 'bg-[#1B3142] text-white shadow-sm hover:bg-[#132431]'
                          }`}
                        >
                          {profile.relationship_state.is_following ? (
                            <>
                              <UserCheck className="h-3.5 w-3.5" /> Đang theo dõi
                            </>
                          ) : (
                            <>
                              <UserPlus className="h-3.5 w-3.5" /> Theo dõi
                            </>
                          )}
                        </button>

                        {profile.relationship_state.friendship_status === 'ACCEPTED' ? (
                          <span className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-extrabold text-emerald-800">
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                            Bạn học thân
                            {profile.relationship_state.buddy_streak > 0 && (
                              <span className="kio-num ml-1 inline-flex items-center gap-0.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-800">
                                <Flame className="h-3 w-3 text-amber-600" />
                                {profile.relationship_state.buddy_streak} ngày
                              </span>
                            )}
                          </span>
                        ) : profile.relationship_state.friendship_status === 'PENDING' ? (
                          profile.relationship_state.is_requester ? (
                            <span className="inline-flex items-center gap-1 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-extrabold text-amber-800">
                              <Clock className="h-3.5 w-3.5" /> Đã gửi lời mời
                            </span>
                          ) : (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={socialBusy}
                                onClick={() => void handleRespondFriend('ACCEPTED')}
                                className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-emerald-700"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" /> Chấp nhận bạn học
                              </button>
                              <button
                                type="button"
                                disabled={socialBusy}
                                onClick={() => void handleRespondFriend('DECLINED')}
                                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50"
                              >
                                Từ chối
                              </button>
                            </div>
                          )
                        ) : profile.relationship_state.can_request_friend ? (
                          <button
                            type="button"
                            disabled={socialBusy}
                            onClick={() => void handleFriendRequest()}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-meadow-300 bg-meadow-50 px-3 py-1.5 text-xs font-extrabold text-meadow-900 hover:bg-meadow-100"
                          >
                            <HeartHandshake className="h-3.5 w-3.5" /> Kết bạn học
                          </button>
                        ) : !profile.relationship_state.allow_friend_requests ? (
                          <span className="text-[11px] font-semibold text-slate-400">
                            Đã tắt lời mời kết bạn
                          </span>
                        ) : null}

                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => setMenuOpen((v) => !v)}
                            className="rounded-xl border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                            title="Tùy chọn"
                          >
                            <MoreVertical className="h-3.5 w-3.5" />
                          </button>
                          {menuOpen && (
                            <div className="absolute right-0 top-9 z-20 w-44 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl">
                              {profile.relationship_state.friendship_status === 'ACCEPTED' && (
                                <button
                                  type="button"
                                  onClick={() => void handleUnfriend()}
                                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-bold text-slate-700 hover:bg-slate-100"
                                >
                                  <UserMinus className="h-3.5 w-3.5" /> Hủy kết bạn học
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void handleBlockUser()}
                                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-bold text-rose-600 hover:bg-rose-50"
                              >
                                <Ban className="h-3.5 w-3.5" /> Chặn người dùng này
                              </button>
                            </div>
                          )}
                        </div>
                      </>
                    )}

                    {profile.relationship_state.is_blocked && (
                      <span className="inline-flex items-center gap-1 rounded-xl bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 ring-1 ring-rose-200">
                        <Ban className="h-3.5 w-3.5" /> Đã chặn tương tác
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {profile.match_compatibility && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white/90 px-3.5 py-2 text-xs shadow-sm ring-1 ring-emerald-200">
                <span className="font-bold text-slate-700">
                  {profile.match_compatibility.hint}
                </span>
                <span className="kio-num rounded-full bg-emerald-100 px-2.5 py-0.5 font-extrabold text-emerald-800">
                  {profile.match_compatibility.compatibility_pct}% tương hợp học nhóm
                </span>
              </div>
            )}

            {/* 2 nút hành động học tập chính đặt nổi bật ngay phía trên */}
            {!profile.is_self && (
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Link
                  href="/social"
                  onClick={onClose}
                  className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl bg-[#3B7A14] px-4 py-2 text-xs font-extrabold text-white shadow-sm transition hover:bg-[#2E620E]"
                >
                  <Users className="h-4 w-4 shrink-0" /> Mời học nhóm Pomodoro
                </Link>
                <button
                  type="button"
                  disabled={duelBusy}
                  onClick={() => void handleQuickDuel()}
                  className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl border border-amber-300 bg-white px-4 py-2 text-xs font-extrabold text-slate-900 shadow-sm transition hover:bg-amber-50 disabled:opacity-60"
                >
                  {duelBusy ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-600" />
                  ) : (
                    <Swords className="h-4 w-4 shrink-0 text-amber-600" />
                  )}
                  <span>{duelBusy ? 'Đang mở phòng 1v1...' : 'Thách đấu 1v1'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Body Sections — Cuộn mượt và có đệm đáy rộng rãi chống cắt trên Laptop 13" & Mobile */}
          <div
            className={`space-y-4 px-5 py-4 pb-8 ${
              mode === 'modal' ? 'sm:min-h-0 sm:flex-1 sm:overflow-y-auto' : ''
            }`}
          >
            {/* 1. Arena, XP & Streak */}
            {profile.privacy_locks.arena_stats || !profile.arena_stats ? (
              <PrivacyLockedBox title="Thành tích Đấu trường, XP & Chuỗi Streak" />
            ) : (
              <div className="rounded-2xl border border-slate-200/90 bg-slate-50/50 p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-slate-600">
                    <Trophy className="h-4 w-4 text-amber-500" /> Đấu trường &amp; Kỷ luật tự học
                  </span>
                  <RankBadge tierCode={profile.arena_stats.arena_rank.tier.code} size="sm" />
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <div className="rounded-xl bg-white p-2.5 text-center ring-1 ring-slate-200/80">
                    <div className="kio-num text-base font-extrabold text-slate-900">
                      {profile.arena_stats.arena_points.toLocaleString('vi-VN')}
                    </div>
                    <div className="text-[11px] text-slate-500">Điểm Đấu trường</div>
                  </div>
                  <div className="rounded-xl bg-white p-2.5 text-center ring-1 ring-slate-200/80">
                    <div className="kio-num text-base font-extrabold text-meadow-700">
                      {profile.arena_stats.xp_points.toLocaleString('vi-VN')}
                    </div>
                    <div className="text-[11px] text-slate-500">Điểm XP</div>
                  </div>
                  <div className="rounded-xl bg-white p-2.5 text-center ring-1 ring-slate-200/80">
                    <div className="kio-num text-base font-extrabold text-amber-600">
                      {profile.arena_stats.streak_days} ngày
                    </div>
                    <div className="text-[11px] text-slate-500">Chuỗi Streak</div>
                  </div>
                  <div className="rounded-xl bg-white p-2.5 text-center ring-1 ring-slate-200/80">
                    <div className="kio-num text-base font-extrabold text-sky-700">
                      {profile.arena_stats.focused_minutes}p
                    </div>
                    <div className="text-[11px] text-slate-500">Phút Pomodoro</div>
                  </div>
                </div>
              </div>
            )}

            {/* 2. Biểu đồ Môn thế mạnh & Điểm luyện đề TB */}
            {profile.privacy_locks.academic_scores || !profile.academic_scores ? (
              <PrivacyLockedBox title="Biểu đồ môn thế mạnh & Điểm luyện đề trung bình" />
            ) : (
              <div className="rounded-2xl border border-slate-200/90 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-slate-600">
                    <BarChart3 className="h-4 w-4 text-indigo-600" /> Năng lực Luyện đề GDPT 2018
                  </span>
                  <div className="kio-num flex items-center gap-2 text-xs font-bold">
                    <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-indigo-800">
                      Điểm TB: {profile.academic_scores.avg_exam_score.toFixed(2)}/10
                    </span>
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-slate-700">
                      {profile.academic_scores.exams_completed} đề đã làm
                    </span>
                  </div>
                </div>

                {profile.academic_scores.subject_strengths.length > 0 ? (
                  <div className="mt-3 space-y-2">
                    {profile.academic_scores.subject_strengths.map((sub) => (
                      <div key={sub.subject_code}>
                        <div className="mb-1 flex items-center justify-between text-xs font-semibold">
                          <span className="text-slate-700">
                            {sub.subject_name}{' '}
                            <span className="text-[11px] text-slate-400">({sub.attempts} đề)</span>
                          </span>
                          <span className="kio-num font-extrabold text-indigo-700">
                            {sub.avg_score.toFixed(2)} / 10
                          </span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-sky-500"
                            style={{ width: `${Math.min(100, sub.avg_score * 10)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-slate-500">
                    Đang tích lũy dữ liệu bài luyện thi các môn học.
                  </p>
                )}
              </div>
            )}

            {/* 3. Học lực & Danh hiệu tự hào */}
            {profile.privacy_locks.achievements || !profile.achievements ? (
              <PrivacyLockedBox title="Học lực & Danh hiệu tự hào" />
            ) : (
              <div className="rounded-2xl border border-amber-200/80 bg-amber-50/40 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-amber-900">
                    <Award className="h-4 w-4 text-amber-600" /> Học lực &amp; Danh hiệu tự hào
                  </span>
                  {profile.achievements.academic_rank_label && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-extrabold text-slate-900 shadow-sm ring-1 ring-amber-200">
                      <span>Học lực: {profile.achievements.academic_rank_label}</span>
                      <span
                        className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                          profile.achievements.academic_rank_verified
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {profile.achievements.academic_rank_verified && (
                          <ShieldCheck className="h-3 w-3 text-emerald-600" />
                        )}
                        {profile.achievements.verification_badge_label}
                      </span>
                    </span>
                  )}
                </div>

                {profile.achievements.achievements_list.length > 0 ? (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {profile.achievements.achievements_list.map((ach) => (
                      <span
                        key={ach}
                        className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-xs font-bold text-amber-900 shadow-sm ring-1 ring-amber-200"
                      >
                        <Sparkles className="h-3 w-3 text-amber-500" />
                        {ach}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-slate-500">Chưa gắn huy hiệu thành tích.</p>
                )}
              </div>
            )}

            {/* 4. Khu vực Tương tác Học thuật Tích cực (Kudos 1 chạm, KHÔNG mở bình luận tự do) */}
            <div className="rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50/50 via-white to-sky-50/50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-extrabold text-slate-900">
                    Gửi lời cổ vũ học tập tích cực ({profile.kudos_summary.total} lượt)
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Tương tác an toàn học đường 1 chạm — mỗi ngày gửi tối đa 1 lời khích lệ cho bạn.
                  </p>
                </div>
                {profile.already_kudosed_today && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-800">
                    <Clock className="h-3 w-3" /> Đã cổ vũ hôm nay
                  </span>
                )}
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2">
                {KUDOS_BUTTONS.map((btn) => {
                  const Icon = btn.icon;
                  const count = profile.kudos_summary.counts[btn.type] || 0;
                  const isTodayChoice = profile.today_kudos_type === btn.type;
                  const disabled =
                    profile.is_self ||
                    user?.role !== 'STUDENT' ||
                    profile.already_kudosed_today ||
                    sendingKudos !== null;

                  return (
                    <button
                      key={btn.type}
                      type="button"
                      disabled={disabled}
                      onClick={() => void handleSendKudos(btn.type)}
                      className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs font-extrabold transition ${
                        isTodayChoice
                          ? 'border-emerald-500 bg-emerald-100 text-emerald-900 ring-2 ring-emerald-500/20'
                          : btn.cls
                      } disabled:cursor-not-allowed disabled:opacity-75`}
                    >
                      <span className="flex items-center gap-1.5">
                        {sendingKudos === btn.type ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Icon className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span>{btn.label}</span>
                      </span>
                      <span className="kio-num rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-extrabold shadow-sm">
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  if (mode === 'page') {
    return <div className="mx-auto flex max-w-2xl justify-center">{cardContent}</div>;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget && onClose) onClose();
      }}
    >
      {cardContent}
    </div>
  );
}
