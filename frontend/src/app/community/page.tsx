'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Award,
  Building2,
  CheckCircle2,
  Clock,
  Compass,
  Crown,
  Flame,
  HeartHandshake,
  KeyRound,
  Lock,
  MapPin,
  Search,
  Settings,
  Sparkles,
  Swords,
  TrendingUp,
  Trophy,
  Users,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useAuth, type AvatarConfig } from '@/contexts/AuthContext';
import RoleGuard from '@/components/RoleGuard';
import AvatarSvg from '@/components/AvatarSvg';
import RankBadge, { type ArenaTierCode } from '@/components/arena/RankBadge';
import StudentProfileModal from '@/components/community/StudentProfileModal';
import { PageSkeleton } from '@/components/ui/Skeleton';
import EmptyState from '@/components/ui/EmptyState';
import {
  MeadowHeroBackdrop,
  WildlifeMascot,
  WoodenSignBadge,
} from '@/components/theme/WildlifeTheme';

interface ProvinceOption {
  id: number;
  code: string;
  name: string;
}

interface DistrictOption {
  id: number;
  province_id: number;
  name: string;
}

interface SchoolMateItem {
  user_id: number;
  is_me: boolean;
  full_name: string;
  grade_level: number;
  class_name: string | null;
  avatar_json: AvatarConfig | null;
  bio: string | null;
  school_name: string;
  arena_stats_visible: boolean;
  xp_points: number | null;
  streak_days: number | null;
  arena_points: number | null;
  arena_tier: { code: ArenaTierCode; name: string } | null;
}

interface ExemplaryEntry {
  rank: number;
  user_id: number;
  full_name: string;
  grade_level: number;
  class_name: string | null;
  enrollment_mode: 'SCHOOL' | 'INDEPENDENT';
  school_name: string | null;
  school_verify_status: string;
  province_name: string | null;
  affiliation_label: string;
  avatar_json: AvatarConfig | null;
  arena_points: number;
  arena_tier: { code: ArenaTierCode; name: string };
  xp_points: number;
  streak_days: number;
  focused_minutes: number;
  avg_exam_score: number;
  exams_count: number;
  total_kudos: number;
  primary_badge: string;
  secondary_badge: string;
}

interface InterSchoolEntry {
  rank: number;
  school_id: number;
  school_name: string;
  school_level: string;
  province_name: string;
  district_name: string | null;
  verified_students_count: number;
  avg_xp: number;
  avg_arena_points: number;
  avg_streak_days: number;
  total_pomodoro_minutes: number;
  composite_score: number;
}

export default function CommunityPage() {
  return (
    <RoleGuard allowedRoles={['STUDENT', 'SCHOOL_ADMIN', 'SUPER_ADMIN']}>
      <CommunityContent />
    </RoleGuard>
  );
}

function CommunityContent() {
  const { user, avatarItems } = useAuth();

  const defaultTab: 'mates' | 'exemplary' | 'schools' =
    user?.enrollment_mode === 'SCHOOL' && user?.school_verify_status === 'VERIFIED'
      ? 'mates'
      : 'exemplary';

  const [activeTab, setActiveTab] = useState<'mates' | 'exemplary' | 'schools'>(defaultTab);
  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(null);

  // Danh mục Tỉnh/Thành & Quận/Huyện
  const [provinces, setProvinces] = useState<ProvinceOption[]>([]);
  const [districts, setDistricts] = useState<DistrictOption[]>([]);
  const [provinceId, setProvinceId] = useState<string>('');
  const [districtId, setDistrictId] = useState<string>('');

  // Tab 1: Bạn cùng trường
  const [matesStatus, setMatesStatus] = useState<string>('VERIFIED');
  const [matesMessage, setMatesMessage] = useState<string>('');
  const [mySchoolInfo, setMySchoolInfo] = useState<{ name: string; province_name?: string } | null>(
    null
  );
  const [availableClasses, setAvailableClasses] = useState<string[]>([]);
  const [mates, setMates] = useState<SchoolMateItem[]>([]);
  const [mateGrade, setMateGrade] = useState<string>('ALL');
  const [mateClass, setMateClass] = useState<string>('ALL');
  const [mateQuery, setMateQuery] = useState<string>('');
  const [loadingMates, setLoadingMates] = useState<boolean>(false);

  // Tab 2: Gương mặt Học sinh Tiêu biểu
  const [exScope, setExScope] = useState<'CITY' | 'DISTRICT' | 'SCHOOL'>('CITY');
  const [exCategory, setExCategory] = useState<
    'ARENA' | 'DISCIPLINE' | 'BREAKTHROUGH' | 'ACADEMIC'
  >('ARENA');
  const [exGrade, setExGrade] = useState<string>('ALL');
  const [exLockedReason, setExLockedReason] = useState<string | null>(null);
  const [exemplaryList, setExemplaryList] = useState<ExemplaryEntry[]>([]);
  const [loadingEx, setLoadingEx] = useState<boolean>(false);

  // Tab 3: Bảng xếp hạng Liên trường
  const [interSchools, setInterSchools] = useState<InterSchoolEntry[]>([]);
  const [loadingSchools, setLoadingSchools] = useState<boolean>(false);

  useEffect(() => {
    async function initProvinces() {
      try {
        const res = await apiFetch<{ provinces: ProvinceOption[] }>('/api/locations/provinces', {
          skipAuth: true,
        });
        const list = res.provinces || [];
        setProvinces(list);
        if (user?.province_id) {
          setProvinceId(String(user.province_id));
        } else if (list.length > 0) {
          setProvinceId(String(list[0].id));
        }
      } catch {
        // ignore
      }
    }
    void initProvinces();
  }, [user?.province_id]);

  useEffect(() => {
    if (!provinceId) return;
    async function loadDist() {
      try {
        const res = await apiFetch<{ districts: DistrictOption[] }>(
          `/api/locations/districts?province_id=${provinceId}`,
          { skipAuth: true }
        );
        setDistricts(res.districts || []);
      } catch {
        setDistricts([]);
      }
    }
    void loadDist();
  }, [provinceId]);

  const loadSchoolMates = useCallback(async () => {
    setLoadingMates(true);
    try {
      const qs = new URLSearchParams();
      if (mateGrade !== 'ALL') qs.set('grade_level', mateGrade);
      if (mateClass !== 'ALL') qs.set('class_name', mateClass);
      if (mateQuery.trim()) qs.set('q', mateQuery.trim());

      const res = await apiFetch<{
        mode_status: string;
        message?: string;
        school: { name: string; province_name?: string } | null;
        available_classes: string[];
        mates: SchoolMateItem[];
      }>(`/api/community/school-mates?${qs.toString()}`);

      setMatesStatus(res.mode_status);
      setMatesMessage(res.message || '');
      setMySchoolInfo(res.school);
      setAvailableClasses(res.available_classes || []);
      setMates(res.mates || []);
    } catch {
      setMates([]);
    } finally {
      setLoadingMates(false);
    }
  }, [mateGrade, mateClass, mateQuery]);

  const loadExemplary = useCallback(async () => {
    setLoadingEx(true);
    try {
      const qs = new URLSearchParams({
        scope: exScope,
        category: exCategory,
      });
      if (provinceId) qs.set('province_id', provinceId);
      if (exScope === 'DISTRICT' && districtId) qs.set('district_id', districtId);
      if (exGrade !== 'ALL') qs.set('grade_level', exGrade);

      const res = await apiFetch<{
        scope_locked?: boolean;
        scope_locked_reason?: string;
        entries: ExemplaryEntry[];
      }>(`/api/community/exemplary?${qs.toString()}`);

      setExLockedReason(res.scope_locked ? res.scope_locked_reason || null : null);
      setExemplaryList(res.entries || []);
    } catch {
      setExemplaryList([]);
    } finally {
      setLoadingEx(false);
    }
  }, [exScope, exCategory, provinceId, districtId, exGrade]);

  const loadInterSchools = useCallback(async () => {
    if (!provinceId) return;
    setLoadingSchools(true);
    try {
      const res = await apiFetch<{ schools: InterSchoolEntry[] }>(
        `/api/community/inter-school-ranking?province_id=${provinceId}`
      );
      setInterSchools(res.schools || []);
    } catch {
      setInterSchools([]);
    } finally {
      setLoadingSchools(false);
    }
  }, [provinceId]);

  useEffect(() => {
    if (activeTab === 'mates') void loadSchoolMates();
  }, [activeTab, loadSchoolMates]);

  useEffect(() => {
    if (activeTab === 'exemplary') void loadExemplary();
  }, [activeTab, loadExemplary]);

  useEffect(() => {
    if (activeTab === 'schools') void loadInterSchools();
  }, [activeTab, loadInterSchools]);

  if (!user) return <PageSkeleton />;

  return (
    <main className="mx-auto max-w-7xl space-y-6 px-4 py-7 sm:px-6 sm:py-8">
      {/* Hero Banner */}
      <section className="relative overflow-hidden rounded-[28px] border-2 border-[#C3E6F8] p-6 pb-12 text-slate-900 shadow-kio-card sm:p-8 sm:pb-14">
        <MeadowHeroBackdrop compact />
        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <WildlifeMascot animal="giraffe" size={82} className="hidden sm:block" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <WoodenSignBadge icon={<Compass className="h-3.5 w-3.5" />}>
                  MẠNG LƯỚI HỌC THUẬT ĐA TRƯỜNG &amp; THÀNH PHỐ
                </WoodenSignBadge>
                {user.enrollment_mode === 'SCHOOL' && user.school_verify_status === 'VERIFIED' ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-0.5 text-xs font-extrabold text-emerald-800 ring-1 ring-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                    {user.school_name}
                    {user.class_name ? ` • Lớp ${user.class_name}` : ''}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-3 py-0.5 text-xs font-extrabold text-sky-900 ring-1 ring-sky-300">
                    <MapPin className="h-3.5 w-3.5 text-sky-600" />
                    Học sinh tự do • {user.province_name || 'Thành phố của bạn'}
                  </span>
                )}
              </div>
              <h1 className="font-display mt-2 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
                Cộng đồng Học thuật &amp; Gương mặt Tiêu biểu
              </h1>
              <p className="mt-1 max-w-2xl text-xs font-medium text-slate-700 sm:text-sm">
                Kết nối bạn học cùng trường, tỏa sáng công bằng trên bảng Thành phố (cho cả học sinh
                gắn trường lẫn học sinh tự do) và cổ vũ nhau học tập tích cực mỗi ngày.
              </p>
            </div>
          </div>

          {user.role === 'STUDENT' && (
            <Link href="/student/settings" className="kio-btn-wood px-4 py-2.5 text-xs">
              <Settings className="h-4 w-4 text-meadow-700" />
              <span>Cài đặt Trường &amp; Quyền riêng tư</span>
            </Link>
          )}
        </div>
      </section>

      {/* 3 Main Tabs */}
      <div className="flex flex-wrap gap-2 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-kio-sm">
        {(
          [
            { key: 'mates', label: '1. Bạn cùng trường', icon: Users },
            { key: 'exemplary', label: '2. Học sinh Tiêu biểu', icon: Crown },
            { key: 'schools', label: '3. Bảng xếp hạng Liên trường', icon: Building2 },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setActiveTab(t.key)}
              className={`inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-extrabold transition sm:text-sm ${
                active
                  ? 'bg-gradient-to-r from-[#4F9A1F] to-[#3B7A14] text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* ==================== TAB 1: BẠN CÙNG TRƯỜNG ==================== */}
      {activeTab === 'mates' && (
        <section className="space-y-5">
          {matesStatus !== 'VERIFIED' ? (
            <div className="kio-card mx-auto max-w-2xl space-y-4 p-8 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-100 text-sky-700">
                {matesStatus === 'INDEPENDENT' ? (
                  <MapPin className="h-7 w-7" />
                ) : (
                  <Clock className="h-7 w-7 text-amber-600" />
                )}
              </div>
              <h2 className="text-lg font-extrabold text-slate-900">
                {matesStatus === 'INDEPENDENT'
                  ? 'Bạn đang ở chế độ Học sinh tự do theo Thành phố'
                  : 'Hồ sơ trường học đang chờ xác thực'}
              </h2>
              <p className="text-xs leading-relaxed text-slate-600 sm:text-sm">{matesMessage}</p>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <Link href="/student/settings" className="kio-btn-primary px-5 py-2.5 text-xs">
                  <KeyRound className="h-4 w-4" />
                  <span>Nhập Mã mời Trường / Cài đặt Hồ sơ</span>
                </Link>
                <button
                  type="button"
                  onClick={() => setActiveTab('exemplary')}
                  className="kio-btn-secondary px-5 py-2.5 text-xs"
                >
                  <Crown className="h-4 w-4 text-amber-500" />
                  <span>Xem Học sinh Tiêu biểu Thành phố</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="kio-card flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="flex items-center gap-2 text-xs font-extrabold text-emerald-800 sm:text-sm">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  <span>{mySchoolInfo?.name || user.school_name}</span>
                  <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px]">
                    {mates.length} học sinh hiển thị
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={mateQuery}
                      onChange={(e) => setMateQuery(e.target.value)}
                      placeholder="Tìm tên bạn hoặc lớp..."
                      className="kio-input w-48 py-1.5 pl-8 text-xs"
                    />
                  </div>

                  <select
                    value={mateGrade}
                    onChange={(e) => setMateGrade(e.target.value)}
                    className="kio-input w-32 py-1.5 text-xs font-semibold"
                  >
                    <option value="ALL">Mọi khối (6–12)</option>
                    {[6, 7, 8, 9, 10, 11, 12].map((g) => (
                      <option key={g} value={String(g)}>
                        Khối {g}
                      </option>
                    ))}
                  </select>

                  <select
                    value={mateClass}
                    onChange={(e) => setMateClass(e.target.value)}
                    className="kio-input w-32 py-1.5 text-xs font-semibold"
                  >
                    <option value="ALL">Mọi lớp</option>
                    {availableClasses.map((cls) => (
                      <option key={cls} value={cls}>
                        Lớp {cls}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {loadingMates ? (
                <PageSkeleton />
              ) : mates.length === 0 ? (
                <EmptyState
                  icon={Users}
                  title="Chưa tìm thấy bạn học phù hợp bộ lọc"
                  description="Hãy thử chọn Tất cả khối/lớp hoặc rủ bạn bè cùng lớp nhập Mã mời Trường để tham gia nhé!"
                />
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {mates.map((m) => (
                    <button
                      key={m.user_id}
                      type="button"
                      onClick={() => setSelectedStudentId(m.user_id)}
                      className="kio-card-hover flex flex-col justify-between p-5 text-left"
                    >
                      <div className="flex items-start gap-3.5">
                        <AvatarSvg avatarJson={m.avatar_json} items={avatarItems} size="md" />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-800">
                              {m.class_name ? `Lớp ${m.class_name}` : `Khối ${m.grade_level}`}
                            </span>
                            {m.is_me && (
                              <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-extrabold text-indigo-700">
                                Bạn
                              </span>
                            )}
                          </div>
                          <h3 className="mt-1 truncate text-sm font-extrabold text-slate-900">
                            {m.full_name}
                          </h3>
                          <p className="mt-0.5 line-clamp-2 text-xs text-slate-500">
                            {m.bio || `Học sinh xác thực tại ${m.school_name}`}
                          </p>
                        </div>
                      </div>

                      <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-xs">
                        {m.arena_stats_visible && m.arena_tier ? (
                          <>
                            <RankBadge tierCode={m.arena_tier.code} size="sm" />
                            <span className="kio-num inline-flex items-center gap-1 font-extrabold text-amber-700">
                              <Flame className="h-3.5 w-3.5 text-amber-500" />
                              {m.streak_days ?? 0} ngày · {(m.xp_points ?? 0).toLocaleString('vi-VN')} XP
                            </span>
                          </>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-400">
                            <Lock className="h-3 w-3" /> Đang ẩn chỉ số thi đấu
                          </span>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* ==================== TAB 2: HỌC SINH TIÊU BIỂU ==================== */}
      {activeTab === 'exemplary' && (
        <section className="space-y-5">
          {/* Bộ lọc Phạm vi + Tỉnh/Thành + Khối */}
          <div className="kio-card space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1 text-xs font-extrabold">
                {(
                  [
                    { code: 'CITY', label: 'Toàn Thành phố' },
                    { code: 'DISTRICT', label: 'Cùng Quận / Huyện' },
                    { code: 'SCHOOL', label: 'Trong trường tôi' },
                  ] as const
                ).map((sc) => (
                  <button
                    key={sc.code}
                    type="button"
                    onClick={() => setExScope(sc.code)}
                    className={`rounded-lg px-3.5 py-1.5 transition ${
                      exScope === sc.code
                        ? 'bg-white text-meadow-800 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {sc.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {exScope !== 'SCHOOL' && (
                  <select
                    value={provinceId}
                    onChange={(e) => {
                      setProvinceId(e.target.value);
                      setDistrictId('');
                    }}
                    className="kio-input w-48 py-1.5 text-xs font-semibold"
                  >
                    {provinces.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                )}

                {exScope === 'DISTRICT' && (
                  <select
                    value={districtId}
                    onChange={(e) => setDistrictId(e.target.value)}
                    className="kio-input w-44 py-1.5 text-xs font-semibold"
                  >
                    <option value="">Tất cả Quận/Huyện</option>
                    {districts.map((d) => (
                      <option key={d.id} value={String(d.id)}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                )}

                <select
                  value={exGrade}
                  onChange={(e) => setExGrade(e.target.value)}
                  className="kio-input w-36 py-1.5 text-xs font-semibold"
                >
                  <option value="ALL">Tất cả khối (6–12)</option>
                  {[6, 7, 8, 9, 10, 11, 12].map((g) => (
                    <option key={g} value={String(g)}>
                      Khối lớp {g}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* 4 Sub-tabs Hạng mục vinh danh */}
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              {(
                [
                  {
                    code: 'ARENA',
                    label: 'Bản lĩnh Đấu trường',
                    sub: 'Điểm Quiz & số trận Top 1',
                    icon: Swords,
                  },
                  {
                    code: 'DISCIPLINE',
                    label: 'Chiến thần Kỷ luật',
                    sub: 'Streak, XP & phút Pomodoro',
                    icon: Flame,
                  },
                  {
                    code: 'BREAKTHROUGH',
                    label: 'Gương mặt Bứt phá',
                    sub: 'Tiến bộ luyện đề 30 ngày',
                    icon: TrendingUp,
                  },
                  {
                    code: 'ACADEMIC',
                    label: 'Học thuật toàn diện',
                    sub: 'Điểm luyện đề TB & số đề',
                    icon: Award,
                  },
                ] as const
              ).map((cat) => {
                const Icon = cat.icon;
                const active = exCategory === cat.code;
                return (
                  <button
                    key={cat.code}
                    type="button"
                    onClick={() => setExCategory(cat.code)}
                    className={`flex items-center gap-3 rounded-2xl border-2 p-3 text-left transition ${
                      active
                        ? 'border-meadow-500 bg-meadow-50/80 text-slate-900 shadow-sm'
                        : 'border-slate-200/80 bg-white text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                        active ? 'bg-meadow-600 text-white' : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-xs font-extrabold">{cat.label}</div>
                      <div className="truncate text-[10px] text-slate-500">{cat.sub}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {exLockedReason ? (
            <div className="kio-card mx-auto max-w-xl space-y-3 p-7 text-center">
              <p className="text-xs font-semibold text-slate-700 sm:text-sm">{exLockedReason}</p>
              <button
                type="button"
                onClick={() => setExScope('CITY')}
                className="kio-btn-primary px-5 py-2 text-xs"
              >
                Chuyển sang Toàn Thành phố
              </button>
            </div>
          ) : loadingEx ? (
            <PageSkeleton />
          ) : exemplaryList.length === 0 ? (
            <EmptyState
              icon={Sparkles}
              title="Chưa có học sinh bật hồ sơ Công khai ở bộ lọc này"
              description="Chỉ những học sinh chủ động bật quyền hiển thị Công khai mới xuất hiện trên bảng vinh danh Thành phố. Bạn có thể bật Công khai tại Cài đặt Hồ sơ!"
            />
          ) : (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {exemplaryList.map((st) => {
                const isTop3 = st.rank <= 3;
                const medalColors =
                  st.rank === 1
                    ? 'border-amber-300 bg-gradient-to-b from-amber-50/90 via-white to-white'
                    : st.rank === 2
                      ? 'border-slate-300 bg-gradient-to-b from-slate-50/90 via-white to-white'
                      : st.rank === 3
                        ? 'border-orange-300 bg-gradient-to-b from-orange-50/80 via-white to-white'
                        : 'border-slate-200/90 bg-white';

                return (
                  <button
                    key={st.user_id}
                    type="button"
                    onClick={() => setSelectedStudentId(st.user_id)}
                    className={`group flex flex-col justify-between rounded-3xl border-2 p-5 text-left shadow-kio-card transition hover:-translate-y-0.5 hover:shadow-kio-hover ${medalColors}`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`kio-num inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-extrabold ${
                            isTop3
                              ? 'bg-amber-400 text-slate-950 shadow-sm'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          <Trophy className="h-3 w-3" /> #{st.rank}
                        </span>
                        <RankBadge tierCode={st.arena_tier.code} size="sm" />
                      </div>

                      <div className="mt-3.5 flex items-center gap-3.5">
                        <AvatarSvg avatarJson={st.avatar_json} items={avatarItems} size="md" />
                        <div className="min-w-0 flex-1">
                          <h3 className="truncate text-base font-extrabold text-slate-900 group-hover:text-meadow-800">
                            {st.full_name}
                          </h3>
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                              Khối {st.grade_level}
                            </span>
                            {st.enrollment_mode === 'SCHOOL' && st.school_name ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-800">
                                <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-600" />
                                <span className="truncate">
                                  {st.school_name}
                                  {st.class_name ? ` • ${st.class_name}` : ''}
                                </span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-extrabold text-sky-900">
                                <MapPin className="h-3 w-3 shrink-0 text-sky-600" />
                                <span>Học sinh tự do • {st.province_name || 'Việt Nam'}</span>
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="mt-4 rounded-2xl border border-slate-100 bg-slate-50/80 p-3">
                        <div className="kio-num text-sm font-extrabold text-meadow-800">
                          {st.primary_badge}
                        </div>
                        <div className="kio-num mt-0.5 text-[11px] font-semibold text-slate-500">
                          {st.secondary_badge}
                        </div>
                      </div>
                    </div>

                    <div className="mt-3.5 flex items-center justify-between text-xs font-bold text-slate-500">
                      <span className="inline-flex items-center gap-1 text-emerald-700">
                        <HeartHandshake className="h-3.5 w-3.5" /> {st.total_kudos} lời cổ vũ
                      </span>
                      <span className="text-indigo-600 group-hover:underline">
                        Xem hồ sơ &amp; Cổ vũ →
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* ==================== TAB 3: BẢNG XẾP HẠNG LIÊN TRƯỜNG ==================== */}
      {activeTab === 'schools' && (
        <section className="space-y-4">
          <div className="kio-card flex flex-wrap items-center justify-between gap-3 p-5">
            <div>
              <h2 className="text-base font-extrabold text-slate-900">
                Bảng xếp hạng Phong trào Tự học Liên trường
              </h2>
              <p className="text-xs text-slate-500">
                Tính điểm công bằng theo <strong>bình quân trên mỗi học sinh đã xác thực</strong>{' '}
                (trường ít học sinh vẫn thi đua sòng phẳng với trường đông học sinh; học sinh tự do
                không cộng vào trường nào).
              </p>
            </div>

            <select
              value={provinceId}
              onChange={(e) => setProvinceId(e.target.value)}
              className="kio-input w-56 text-xs font-bold"
            >
              {provinces.map((p) => (
                <option key={p.id} value={String(p.id)}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          {loadingSchools ? (
            <PageSkeleton />
          ) : interSchools.length === 0 ? (
            <EmptyState
              icon={Building2}
              title="Chưa có trường học nào trong khu vực này"
              description="Danh sách trường học tại Tỉnh/Thành phố này đang được cập nhật."
            />
          ) : (
            <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-kio-card">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-3.5">Hạng</th>
                      <th className="px-4 py-3.5">Trường học</th>
                      <th className="px-4 py-3.5">Quận / Huyện</th>
                      <th className="px-4 py-3.5 text-right">HS Xác thực</th>
                      <th className="px-4 py-3.5 text-right">XP bình quân</th>
                      <th className="px-4 py-3.5 text-right">Tổng phút Pomodoro</th>
                      <th className="px-4 py-3.5 text-right">Điểm Phong trào TB</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {interSchools.map((sch) => (
                      <tr key={sch.school_id} className="transition hover:bg-meadow-50/40">
                        <td className="kio-num px-4 py-3.5 font-extrabold">
                          {sch.rank <= 3 && sch.verified_students_count > 0 ? (
                            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-amber-400 text-slate-950">
                              {sch.rank}
                            </span>
                          ) : (
                            <span className="pl-1.5 text-slate-500">#{sch.rank}</span>
                          )}
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="font-extrabold text-slate-900">{sch.school_name}</div>
                          <div className="text-[11px] text-slate-500">Cấp {sch.school_level}</div>
                        </td>
                        <td className="px-4 py-3.5 text-slate-600">
                          {sch.district_name || sch.province_name}
                        </td>
                        <td className="kio-num px-4 py-3.5 text-right font-bold text-slate-800">
                          {sch.verified_students_count}
                        </td>
                        <td className="kio-num px-4 py-3.5 text-right font-bold text-meadow-700">
                          {sch.avg_xp.toLocaleString('vi-VN')} XP
                        </td>
                        <td className="kio-num px-4 py-3.5 text-right font-bold text-sky-700">
                          {sch.total_pomodoro_minutes.toLocaleString('vi-VN')}p
                        </td>
                        <td className="kio-num px-4 py-3.5 text-right text-sm font-extrabold text-indigo-700">
                          {sch.composite_score.toLocaleString('vi-VN')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Modal Hồ sơ Học sinh + Kudos 1 chạm */}
      <StudentProfileModal
        studentId={selectedStudentId}
        mode="modal"
        onClose={() => setSelectedStudentId(null)}
      />
    </main>
  );
}
