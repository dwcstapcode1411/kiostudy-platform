'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Award,
  BellOff,
  Building2,
  CheckCircle2,
  Clock,
  Compass,
  Eye,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  MapPin,
  Plus,
  Save,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import {
  useAuth,
  type PrivacyLevel,
  type StudentPrivacySettings,
} from '@/contexts/AuthContext';
import RoleGuard from '@/components/RoleGuard';
import { useToast } from '@/components/ui/ToastProvider';
import { PageSkeleton } from '@/components/ui/Skeleton';
import { MeadowHeroBackdrop, WoodenSignBadge } from '@/components/theme/WildlifeTheme';

interface ProvinceItem {
  id: number;
  code: string;
  name: string;
}

interface DistrictItem {
  id: number;
  province_id: number;
  name: string;
}

interface SchoolItem {
  id: number;
  province_id: number;
  district_id: number | null;
  district_name: string | null;
  school_level: string;
  name: string;
  is_verified: boolean;
}

const ACADEMIC_RANKS = ['', 'Xuất sắc', 'Giỏi', 'Khá', ' Đạt / Tiến bộ'];

const PRIVACY_GROUPS: Array<{
  key: keyof StudentPrivacySettings;
  title: string;
  desc: string;
}> = [
  {
    key: 'identity',
    title: '1. Thông tin cơ bản (Avatar, Họ tên, Khối lớp, Trường / Thành phố)',
    desc: 'Quyết định ai có thể tìm thấy thẻ hồ sơ của bạn trong Cộng đồng học thuật.',
  },
  {
    key: 'arena_stats',
    title: '2. Thành tích Đấu trường, Điểm XP & Chuỗi Streak',
    desc: 'Cho phép hiển thị trên bảng Bản lĩnh Đấu trường và Chiến thần Kỷ luật.',
  },
  {
    key: 'academic_scores',
    title: '3. Biểu đồ môn thế mạnh & Điểm luyện đề trung bình',
    desc: 'Cho phép hiển thị biểu đồ năng lực các môn và tham gia bảng Học thuật / Bứt phá.',
  },
  {
    key: 'achievements',
    title: '4. Danh hiệu Học lực & Thành tích tự hào',
    desc: 'Hiển thị nhãn học lực (Tự khai / Trường xác nhận) và tối đa 6 huy hiệu cá nhân.',
  },
];

export default function StudentSettingsPage() {
  return (
    <RoleGuard allowedRoles={['STUDENT', 'SUPER_ADMIN']}>
      <StudentSettingsContent />
    </RoleGuard>
  );
}

function StudentSettingsContent() {
  const { user, loading: authLoading, refreshUser } = useAuth();
  const toast = useToast();

  const [provinces, setProvinces] = useState<ProvinceItem[]>([]);
  const [districts, setDistricts] = useState<DistrictItem[]>([]);
  const [schools, setSchools] = useState<SchoolItem[]>([]);

  const [enrollmentMode, setEnrollmentMode] = useState<'SCHOOL' | 'INDEPENDENT'>('INDEPENDENT');
  const [provinceId, setProvinceId] = useState<string>('');
  const [districtId, setDistrictId] = useState<string>('');
  const [schoolLevelFilter, setSchoolLevelFilter] = useState<string>('ALL');
  const [schoolId, setSchoolId] = useState<string>('');
  const [gradeLevel, setGradeLevel] = useState<number>(10);
  const [className, setClassName] = useState<string>('');
  const [bio, setBio] = useState<string>('');
  const [rankLabel, setRankLabel] = useState<string>('');
  const [achievements, setAchievements] = useState<string[]>([]);
  const [newAchievement, setNewAchievement] = useState<string>('');

  const [privacy, setPrivacy] = useState<StudentPrivacySettings>({
    identity: 'PRIVATE',
    arena_stats: 'PRIVATE',
    academic_scores: 'PRIVATE',
    achievements: 'PRIVATE',
  });
  const [focusMode, setFocusMode] = useState<boolean>(false);
  const [allowFriendRequests, setAllowFriendRequests] = useState<boolean>(true);
  const [blockedUsers, setBlockedUsers] = useState<
    Array<{ id: number; full_name: string; school_name: string | null; grade_level: number | null }>
  >([]);
  const [unblockingId, setUnblockingId] = useState<number | null>(null);

  const [quickJoinCode, setQuickJoinCode] = useState<string>('');
  const [joiningCode, setJoiningCode] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);

  // Modal đề xuất thêm trường mới
  const [proposeOpen, setProposeOpen] = useState<boolean>(false);
  const [proposeName, setProposeName] = useState<string>('');
  const [proposeLevel, setProposeLevel] = useState<'THCS' | 'THPT' | 'INTERLEVEL'>('THPT');
  const [proposing, setProposing] = useState<boolean>(false);

  // Hydrate từ user hiện tại
  useEffect(() => {
    if (!user) return;
    const mode = user.enrollment_mode === 'SCHOOL' ? 'SCHOOL' : 'INDEPENDENT';
    setEnrollmentMode(mode);
    if (user.province_id) setProvinceId(String(user.province_id));
    setDistrictId(user.district_id ? String(user.district_id) : '');
    setSchoolId(user.school_id ? String(user.school_id) : '');
    setGradeLevel(user.student_profile?.grade_level || 10);
    setClassName(user.class_name || user.student_profile?.class_name || '');
    setBio(user.bio || user.student_profile?.bio || '');
    setRankLabel(user.academic_rank_label || user.student_profile?.academic_rank_label || '');
    setAchievements(
      Array.isArray(user.achievements_json)
        ? user.achievements_json
        : user.student_profile?.achievements_json || []
    );
    const p = user.privacy_settings_json || user.student_profile?.privacy_settings_json;
    if (p) {
      setPrivacy(p);
    } else if (mode === 'SCHOOL') {
      setPrivacy({
        identity: 'SCHOOL_ONLY',
        arena_stats: 'SCHOOL_ONLY',
        academic_scores: 'SCHOOL_ONLY',
        achievements: 'PRIVATE',
      });
    }
    setFocusMode(Boolean(user.focus_mode ?? user.student_profile?.focus_mode));
    setAllowFriendRequests(user.student_profile?.allow_friend_requests !== false);
  }, [user]);

  const loadBlockedUsers = useCallback(async () => {
    try {
      const res = await apiFetch<{
        blocked_users: Array<{
          id: number;
          full_name: string;
          school_name: string | null;
          grade_level: number | null;
        }>;
      }>('/api/social/connections');
      setBlockedUsers(res.blocked_users || []);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (user) void loadBlockedUsers();
  }, [user, loadBlockedUsers]);

  async function handleUnblock(targetId: number) {
    setUnblockingId(targetId);
    try {
      const res = await apiFetch<{ message: string }>(`/api/social/users/${targetId}/block`, {
        method: 'DELETE',
      });
      toast.success(res.message);
      setBlockedUsers((prev) => prev.filter((u) => u.id !== targetId));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể bỏ chặn.');
    } finally {
      setUnblockingId(null);
    }
  }

  useEffect(() => {
    async function loadProvinces() {
      try {
        const res = await apiFetch<{ provinces: ProvinceItem[] }>('/api/locations/provinces', {
          skipAuth: true,
        });
        setProvinces(res.provinces || []);
        if (!provinceId && res.provinces?.length > 0 && !user?.province_id) {
          setProvinceId(String(res.provinces[0].id));
        }
      } catch {
        // ignore
      }
    }
    void loadProvinces();
  }, [provinceId, user?.province_id]);

  useEffect(() => {
    if (!provinceId) {
      setDistricts([]);
      return;
    }
    async function loadDistricts() {
      try {
        const res = await apiFetch<{ districts: DistrictItem[] }>(
          `/api/locations/districts?province_id=${provinceId}`,
          { skipAuth: true }
        );
        setDistricts(res.districts || []);
      } catch {
        setDistricts([]);
      }
    }
    void loadDistricts();
  }, [provinceId]);

  const loadSchools = useCallback(async () => {
    if (!provinceId) {
      setSchools([]);
      return;
    }
    try {
      const qs = new URLSearchParams({ province_id: provinceId });
      if (districtId) qs.set('district_id', districtId);
      if (schoolLevelFilter !== 'ALL') qs.set('level', schoolLevelFilter);
      const res = await apiFetch<{ schools: SchoolItem[] }>(
        `/api/locations/schools?${qs.toString()}`
      );
      setSchools(res.schools || []);
    } catch {
      setSchools([]);
    }
  }, [provinceId, districtId, schoolLevelFilter]);

  useEffect(() => {
    if (enrollmentMode === 'SCHOOL') {
      void loadSchools();
    }
  }, [enrollmentMode, loadSchools]);

  function handleModeSwitch(next: 'SCHOOL' | 'INDEPENDENT') {
    setEnrollmentMode(next);
    if (next === 'INDEPENDENT') {
      // Tự động chuyển các mục SCHOOL_ONLY về PRIVATE khi ở chế độ Học tự do
      setPrivacy((prev) => ({
        identity: prev.identity === 'SCHOOL_ONLY' ? 'PRIVATE' : prev.identity,
        arena_stats: prev.arena_stats === 'SCHOOL_ONLY' ? 'PRIVATE' : prev.arena_stats,
        academic_scores: prev.academic_scores === 'SCHOOL_ONLY' ? 'PRIVATE' : prev.academic_scores,
        achievements: prev.achievements === 'SCHOOL_ONLY' ? 'PRIVATE' : prev.achievements,
      }));
    }
  }

  function handleAddAchievement() {
    const clean = newAchievement.trim();
    if (!clean) return;
    if (achievements.length >= 6) {
      toast.info('Bạn chỉ có thể gắn tối đa 6 danh hiệu tự hào.');
      return;
    }
    if (achievements.includes(clean)) {
      setNewAchievement('');
      return;
    }
    setAchievements((prev) => [...prev, clean]);
    setNewAchievement('');
  }

  async function handleJoinByCode(e: React.FormEvent) {
    e.preventDefault();
    if (!quickJoinCode.trim()) {
      toast.error('Vui lòng nhập Mã mời Trường (VD: PHC-DD-2026).');
      return;
    }
    setJoiningCode(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/users/school/join-by-code', {
        method: 'POST',
        body: {
          join_code: quickJoinCode.trim().toUpperCase(),
          class_name: className.trim() || null,
        },
      });
      await refreshUser();
      setQuickJoinCode('');
      toast.success(res.message);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Mã mời trường không hợp lệ.');
    } finally {
      setJoiningCode(false);
    }
  }

  async function handleSaveAll(e: React.FormEvent) {
    e.preventDefault();
    if (!provinceId) {
      toast.error('Vui lòng chọn Tỉnh/Thành phố.');
      return;
    }
    if (enrollmentMode === 'SCHOOL' && !schoolId) {
      toast.error('Vui lòng chọn Trường học hoặc dùng ô Mã mời Trường phía trên.');
      return;
    }

    setSaving(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/users/profile-settings', {
        method: 'PUT',
        body: {
          enrollment_mode: enrollmentMode,
          province_id: Number(provinceId),
          district_id: enrollmentMode === 'SCHOOL' && districtId ? Number(districtId) : null,
          school_id: enrollmentMode === 'SCHOOL' && schoolId ? Number(schoolId) : null,
          grade_level: gradeLevel,
          class_name: enrollmentMode === 'SCHOOL' ? className.trim() || null : null,
          bio: bio.trim() || null,
          academic_rank_label: rankLabel.trim() || null,
          achievements_json: achievements,
          privacy_settings_json: privacy,
          focus_mode: focusMode,
          allow_friend_requests: allowFriendRequests,
        },
      });
      await refreshUser();
      toast.success(res.message);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể lưu cài đặt.');
    } finally {
      setSaving(false);
    }
  }

  async function handleProposeSchool(e: React.FormEvent) {
    e.preventDefault();
    if (!provinceId) {
      toast.error('Vui lòng chọn Tỉnh/Thành phố trước.');
      return;
    }
    if (proposeName.trim().length < 4) {
      toast.error('Tên trường cần tối thiểu 4 ký tự.');
      return;
    }
    setProposing(true);
    try {
      const res = await apiFetch<{
        message: string;
        school: { id: number; name: string };
      }>('/api/locations/schools/propose', {
        method: 'POST',
        body: {
          province_id: Number(provinceId),
          district_id: districtId ? Number(districtId) : null,
          school_level: proposeLevel,
          name: proposeName.trim(),
        },
      });
      toast.success(res.message);
      setProposeOpen(false);
      setProposeName('');
      await loadSchools();
      setSchoolId(String(res.school.id));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể gửi đề xuất trường học.');
    } finally {
      setProposing(false);
    }
  }

  if (authLoading || !user) return <PageSkeleton />;

  const isVerifiedSchool =
    user.enrollment_mode === 'SCHOOL' && user.school_verify_status === 'VERIFIED';
  const isPendingSchool =
    user.enrollment_mode === 'SCHOOL' && user.school_verify_status !== 'VERIFIED';

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-7 sm:px-6 sm:py-8">
      {/* Header Banner */}
      <section className="relative overflow-hidden rounded-[28px] border-2 border-[#C3E6F8] p-6 pb-12 text-slate-900 shadow-kio-card sm:p-8 sm:pb-14">
        <MeadowHeroBackdrop compact />
        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <WoodenSignBadge>CÀI ĐẶT HỌC SINH</WoodenSignBadge>
              {isVerifiedSchool ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-extrabold text-emerald-800 ring-1 ring-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  Đã xác thực tại {user.school_name}
                  {user.class_name ? ` • Lớp ${user.class_name}` : ''}
                </span>
              ) : isPendingSchool ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-extrabold text-amber-800 ring-1 ring-amber-300">
                  <Clock className="h-3.5 w-3.5 text-amber-600" />
                  Đang chờ trường duyệt • {user.school_name || 'Chưa chọn trường'}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-100 px-3 py-1 text-xs font-extrabold text-sky-900 ring-1 ring-sky-300">
                  <MapPin className="h-3.5 w-3.5 text-sky-600" />
                  Học sinh tự do • {user.province_name || 'Chưa chọn Thành phố'}
                </span>
              )}
            </div>
            <h1 className="font-display text-2xl font-extrabold text-slate-900 sm:text-3xl">
              Hồ sơ, Trường học &amp; Quyền riêng tư
            </h1>
            <p className="max-w-2xl text-xs font-medium text-slate-700 sm:text-sm">
              Linh hoạt chuyển đổi giữa Gắn trường và Học tự do theo Thành phố mà không mất bất kỳ
              điểm XP hay chuỗi Streak nào. Chủ động kiểm soát 3 nấc riêng tư cho từng nhóm thông tin.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link href="/student" className="kio-btn-secondary px-4 py-2 text-xs">
              <ArrowLeft className="h-3.5 w-3.5" /> Về góc học tập
            </Link>
            <Link href="/community" className="kio-btn-primary px-4 py-2 text-xs">
              <Compass className="h-3.5 w-3.5" /> Mở Cộng đồng
            </Link>
          </div>
        </div>
      </section>

      {/* Ô Nhập Mã mời Trường xác thực tức thì */}
      <section className="kio-card border-2 border-emerald-200 bg-gradient-to-r from-emerald-50/70 via-white to-sky-50/60 p-5 sm:p-6">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-800">
              <KeyRound className="h-3.5 w-3.5" /> XÁC THỰC TỨC THÌ BẰNG MÃ TRƯỜNG
            </span>
            <h2 className="mt-1.5 text-base font-extrabold text-slate-900">
              Có Mã mời từ Thầy Cô / Đoàn trường?
            </h2>
            <p className="text-xs text-slate-600">
              Nhập mã mời trường (VD: <code className="font-bold text-emerald-800">PHC-DD-2026</code>)
              để nhận huy hiệu xác thực ngay lập tức mà không cần chờ duyệt.
            </p>
          </div>

          <form onSubmit={(e) => void handleJoinByCode(e)} className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={quickJoinCode}
              onChange={(e) => setQuickJoinCode(e.target.value.toUpperCase())}
              placeholder="Nhập mã trường..."
              className="kio-input w-44 font-mono text-xs font-extrabold uppercase tracking-wider"
            />
            <input
              type="text"
              value={className}
              onChange={(e) => setClassName(e.target.value)}
              placeholder="Lớp (VD: 10A5)"
              className="kio-input w-32 text-xs font-semibold"
            />
            <button
              type="submit"
              disabled={joiningCode}
              className="kio-btn-primary px-4 py-2.5 text-xs"
            >
              {joiningCode ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              <span>Xác thực ngay</span>
            </button>
          </form>
        </div>
      </section>

      <form onSubmit={(e) => void handleSaveAll(e)} className="space-y-6">
        {/* ==================== KHU VỰC 1: CHẾ ĐỘ HỌC TẬP & TRƯỜNG LỚP ==================== */}
        <section className="kio-card space-y-5 p-6">
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-meadow-100 text-meadow-800">
              <Building2 className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-slate-900">
                1. Chế độ Học tập, Khu vực &amp; Hồ sơ Học thuật
              </h2>
              <p className="text-xs text-slate-500">
                Chọn gắn trường/lớp hoặc học tự do theo Tỉnh/Thành phố.
              </p>
            </div>
          </div>

          {/* 2 Thẻ chọn chế độ */}
          <div className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => handleModeSwitch('SCHOOL')}
              className={`flex flex-col items-start rounded-2xl border-2 p-4 text-left transition ${
                enrollmentMode === 'SCHOOL'
                  ? 'border-meadow-600 bg-meadow-50/70 ring-2 ring-meadow-500/15'
                  : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <div className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
                <Building2 className="h-4 w-4 text-meadow-700" />
                <span>Kết nối Trường &amp; Lớp</span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Nhận huy hiệu trường xác thực, tìm bạn học cùng trường và đóng góp vào Bảng xếp hạng
                Liên trường.
              </p>
            </button>

            <button
              type="button"
              onClick={() => handleModeSwitch('INDEPENDENT')}
              className={`flex flex-col items-start rounded-2xl border-2 p-4 text-left transition ${
                enrollmentMode === 'INDEPENDENT'
                  ? 'border-sky-600 bg-sky-50/70 ring-2 ring-sky-500/15'
                  : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <div className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
                <MapPin className="h-4 w-4 text-sky-600" />
                <span>Học tự do (Chỉ chọn Thành phố)</span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Không gắn với bất kỳ trường nào, không hiển thị trong cổng quản lý nhà trường; vẫn
                tham gia bảng Vinh danh Thành phố nếu bật Công khai.
              </p>
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="kio-label">Tỉnh / Thành phố *</label>
              <select
                value={provinceId}
                onChange={(e) => {
                  setProvinceId(e.target.value);
                  setDistrictId('');
                  setSchoolId('');
                }}
                className="kio-input font-semibold"
                required
              >
                <option value="">-- Chọn Tỉnh / Thành phố --</option>
                {provinces.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="kio-label">Khối lớp (6–12) *</label>
              <div className="grid grid-cols-7 gap-1.5">
                {[6, 7, 8, 9, 10, 11, 12].map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGradeLevel(g)}
                    className={`kio-num rounded-xl border py-2 text-xs font-extrabold transition ${
                      gradeLevel === g
                        ? 'border-meadow-600 bg-meadow-600 text-white shadow-sm'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-meadow-400'
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {enrollmentMode === 'SCHOOL' && (
            <div className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="kio-label">Quận / Huyện</label>
                  <select
                    value={districtId}
                    onChange={(e) => {
                      setDistrictId(e.target.value);
                      setSchoolId('');
                    }}
                    className="kio-input text-xs font-semibold"
                  >
                    <option value="">Tất cả Quận / Huyện</option>
                    {districts.map((d) => (
                      <option key={d.id} value={String(d.id)}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="kio-label">Cấp học</label>
                  <select
                    value={schoolLevelFilter}
                    onChange={(e) => {
                      setSchoolLevelFilter(e.target.value);
                      setSchoolId('');
                    }}
                    className="kio-input text-xs font-semibold"
                  >
                    <option value="ALL">Tất cả cấp học</option>
                    <option value="THCS">THCS (Lớp 6–9)</option>
                    <option value="THPT">THPT (Lớp 10–12)</option>
                    <option value="INTERLEVEL">Liên cấp</option>
                  </select>
                </div>

                <div>
                  <label className="kio-label">Tên lớp (VD: 10A5)</label>
                  <input
                    type="text"
                    maxLength={32}
                    value={className}
                    onChange={(e) => setClassName(e.target.value)}
                    placeholder="VD: 10A5"
                    className="kio-input text-xs font-semibold"
                  />
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-extrabold text-slate-700">Trường học *</label>
                  <button
                    type="button"
                    onClick={() => setProposeOpen(true)}
                    className="text-xs font-bold text-indigo-600 hover:underline"
                  >
                    + Không thấy trường của bạn? Đề xuất thêm trường
                  </button>
                </div>
                <select
                  value={schoolId}
                  onChange={(e) => setSchoolId(e.target.value)}
                  className="kio-input font-semibold"
                >
                  <option value="">-- Chọn trường học trong danh sách --</option>
                  {schools.map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.name}
                      {s.district_name ? ` (${s.district_name})` : ''}
                      {!s.is_verified ? ' — Đang chờ duyệt danh mục' : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {/* Bio, Học lực & Danh hiệu tự hào */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="kio-label">Giới thiệu ngắn (tối đa 240 ký tự)</label>
              <textarea
                rows={2}
                maxLength={240}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="VD: Yêu thích Toán & Vật lí, tìm bạn học nhóm Pomodoro 25/5 buổi tối..."
                className="kio-input text-xs"
              />
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="text-xs font-bold text-slate-700">Danh hiệu Học lực</label>
                {rankLabel && (
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${
                      user.academic_rank_verified && isVerifiedSchool
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {user.academic_rank_verified && isVerifiedSchool ? 'Trường xác nhận' : 'Tự khai'}
                  </span>
                )}
              </div>
              <select
                value={rankLabel}
                onChange={(e) => setRankLabel(e.target.value)}
                className="kio-input text-xs font-semibold"
              >
                <option value="">-- Không hiển thị học lực --</option>
                {ACADEMIC_RANKS.filter(Boolean).map((rk) => (
                  <option key={rk} value={rk.trim()}>
                    Học lực {rk.trim()}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[11px] text-slate-500">
                Nếu đã gắn trường, Ban chuyên môn trường có thể đóng dấu xác nhận chính thức học lực
                này.
              </p>
            </div>
          </div>

          <div>
            <label className="kio-label">
              Danh hiệu &amp; Thành tích tự hào ({achievements.length}/6)
            </label>
            <div className="flex flex-wrap gap-2">
              {achievements.map((ach) => (
                <span
                  key={ach}
                  className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-bold text-amber-900"
                >
                  <Award className="h-3.5 w-3.5 text-amber-600" />
                  <span>{ach}</span>
                  <button
                    type="button"
                    onClick={() => setAchievements((prev) => prev.filter((x) => x !== ach))}
                    className="rounded-full p-0.5 text-amber-700 hover:bg-amber-200/60"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
            <div className="mt-2 flex gap-2">
              <input
                type="text"
                maxLength={75}
                value={newAchievement}
                onChange={(e) => setNewAchievement(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddAchievement();
                  }
                }}
                placeholder="VD: Giải Nhì HSG Toán cấp Quận, IELTS 7.0, Chuỗi Streak 14 ngày..."
                className="kio-input flex-1 text-xs"
              />
              <button
                type="button"
                onClick={handleAddAchievement}
                className="kio-btn-secondary shrink-0 px-3.5 py-2 text-xs"
              >
                <Plus className="h-3.5 w-3.5" /> Thêm
              </button>
            </div>
          </div>
        </section>

        {/* ==================== KHU VỰC 2: BẢNG QUYỀN RIÊNG TƯ 3 NẤC ==================== */}
        <section className="kio-card space-y-5 p-6">
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-slate-900">
                2. Bảng Kiểm soát Quyền riêng tư 3 nấc
              </h2>
              <p className="text-xs text-slate-500">
                Bạn toàn quyền chọn mức hiển thị riêng cho từng nhóm thông tin học tập.
              </p>
            </div>
          </div>

          {enrollmentMode === 'INDEPENDENT' && (
            <div className="rounded-2xl border border-sky-200 bg-sky-50/80 px-4 py-3 text-xs font-medium text-sky-900">
              Bạn đang ở chế độ <strong>Học sinh tự do</strong> (không gắn trường), nên tùy chọn{' '}
              <em>&ldquo;Chỉ trong trường tôi&rdquo;</em> được tự động ẩn — chỉ còn 2 mức rõ ràng là{' '}
              <strong>Công khai</strong> (tham gia bảng Vinh danh Thành phố) hoặc{' '}
              <strong>Riêng tư</strong>.
            </div>
          )}

          <div className="space-y-3">
            {PRIVACY_GROUPS.map((grp) => {
              const currentVal = privacy[grp.key];
              const options: Array<{
                value: PrivacyLevel;
                label: string;
                icon: React.ComponentType<{ className?: string }>;
              }> = [
                { value: 'PUBLIC', label: 'Công khai', icon: Globe },
                ...(enrollmentMode === 'SCHOOL'
                  ? [{ value: 'SCHOOL_ONLY' as PrivacyLevel, label: 'Chỉ trong trường tôi', icon: Users }]
                  : []),
                { value: 'PRIVATE', label: 'Riêng tư', icon: Lock },
              ];

              return (
                <div
                  key={grp.key}
                  className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200/90 bg-slate-50/50 p-4 lg:flex-row lg:items-center"
                >
                  <div className="max-w-xl">
                    <div className="text-xs font-extrabold text-slate-900 sm:text-sm">
                      {grp.title}
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">{grp.desc}</p>
                  </div>

                  <div className="inline-flex flex-wrap gap-1.5 rounded-xl bg-white p-1 ring-1 ring-slate-200">
                    {options.map((opt) => {
                      const Icon = opt.icon;
                      const active = currentVal === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() =>
                            setPrivacy((prev) => ({
                              ...prev,
                              [grp.key]: opt.value,
                            }))
                          }
                          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-extrabold transition ${
                            active
                              ? opt.value === 'PUBLIC'
                                ? 'bg-emerald-600 text-white shadow-sm'
                                : opt.value === 'SCHOOL_ONLY'
                                  ? 'bg-indigo-600 text-white shadow-sm'
                                  : 'bg-slate-800 text-white shadow-sm'
                              : 'text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5" />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Cam kết bảo mật cứng */}
          <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs leading-relaxed text-emerald-950">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
            <div>
              <strong className="font-extrabold">Bảo vệ tuyệt đối dữ liệu nhạy cảm:</strong> Địa chỉ
              Email, Số điện thoại, toàn bộ nội dung <strong>Nhật ký trưởng thành</strong>, chi tiết{' '}
              <strong>3 trục lỗ hổng AI</strong> và <strong>Hợp đồng 3 bên</strong> luôn được khóa
              cứng Riêng tư — không bao giờ hiển thị trên bất kỳ trang cộng đồng hay hồ sơ công khai
              nào.
            </div>
          </div>
        </section>

        {/* ==================== KHU VỰC 3: CHẾ ĐỘ CHỈ TẬP TRUNG HỌC (FOCUS MODE) ==================== */}
        <section className="kio-card flex flex-col justify-between gap-4 p-6 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-amber-100 text-amber-800">
              {focusMode ? <BellOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-extrabold text-slate-900">
                  3. Chế độ Chỉ tập trung học (Focus Mode)
                </h2>
                {focusMode && (
                  <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-800">
                    Đang bật
                  </span>
                )}
              </div>
              <p className="mt-0.5 max-w-xl text-xs leading-relaxed text-slate-600">
                Khi bật chế độ này, góc học tập <code>/student</code> sẽ ẩn gọn các khối gợi ý cộng
                đồng và bảng xếp hạng để giữ không gian tự học yên tĩnh tuyệt đối, không áp lực so
                sánh.
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={focusMode}
            onClick={() => setFocusMode((v) => !v)}
            className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full transition ${
              focusMode ? 'bg-meadow-600' : 'bg-slate-300'
            }`}
          >
            <span
              className={`inline-block h-6 w-6 transform rounded-full bg-white shadow transition ${
                focusMode ? 'translate-x-7' : 'translate-x-1'
              }`}
            />
          </button>
        </section>

        {/* ==================== KHU VỰC 4: KẾT BẠN HỌC & DANH SÁCH CHẶN ==================== */}
        <section className="kio-card space-y-5 p-6">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div className="flex items-start gap-3.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-ocean-100 text-ocean-800">
                <Users className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-extrabold text-slate-900">
                  4. Cho phép nhận lời mời Kết bạn học
                </h2>
                <p className="mt-0.5 max-w-xl text-xs leading-relaxed text-slate-600">
                  Khi tắt tùy chọn này, người khác sẽ không thể gửi lời mời kết bạn học 2 chiều
                  nhưng các bạn học hiện tại vẫn giữ nguyên chuỗi ngày cùng học.
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={allowFriendRequests}
              onClick={() => setAllowFriendRequests((v) => !v)}
              className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full transition ${
                allowFriendRequests ? 'bg-meadow-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-6 w-6 transform rounded-full bg-white shadow transition ${
                  allowFriendRequests ? 'translate-x-7' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          <div className="border-t border-slate-100 pt-4">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="text-xs font-extrabold text-slate-700">
                Danh sách tài khoản đã chặn ({blockedUsers.length})
              </span>
            </div>
            {blockedUsers.length === 0 ? (
              <p className="rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs text-slate-500">
                Bạn chưa chặn tài khoản nào.
              </p>
            ) : (
              <div className="space-y-2">
                {blockedUsers.map((bu) => (
                  <div
                    key={bu.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs"
                  >
                    <div>
                      <div className="font-extrabold text-slate-800">{bu.full_name}</div>
                      <div className="text-[11px] text-slate-500">
                        {bu.grade_level ? `Khối ${bu.grade_level}` : 'Học sinh'}
                        {bu.school_name ? ` • ${bu.school_name}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={unblockingId === bu.id}
                      onClick={() => void handleUnblock(bu.id)}
                      className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                    >
                      {unblockingId === bu.id ? 'Đang xử lý...' : 'Bỏ chặn'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="kio-btn-primary px-7 py-3.5 text-sm"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            <span>{saving ? 'Đang lưu cài đặt...' : 'Lưu toàn bộ Cài đặt & Quyền riêng tư'}</span>
          </button>
        </div>
      </form>

      {/* Modal đề xuất thêm trường mới */}
      {proposeOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
          <form
            onSubmit={(e) => void handleProposeSchool(e)}
            className="w-full max-w-md space-y-4 rounded-3xl bg-white p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between">
              <div>
                <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2.5 py-0.5 text-[11px] font-extrabold text-indigo-800">
                  <Sparkles className="h-3 w-3" /> Đề xuất trường mới
                </span>
                <h3 className="mt-1 text-lg font-extrabold text-slate-900">
                  Thêm trường học của bạn
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setProposeOpen(false)}
                className="rounded-xl p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div>
              <label className="kio-label">Cấp học</label>
              <select
                value={proposeLevel}
                onChange={(e) =>
                  setProposeLevel(e.target.value as 'THCS' | 'THPT' | 'INTERLEVEL')
                }
                className="kio-input text-xs font-semibold"
              >
                <option value="THCS">THCS (Lớp 6–9)</option>
                <option value="THPT">THPT (Lớp 10–12)</option>
                <option value="INTERLEVEL">Liên cấp THCS &amp; THPT</option>
              </select>
            </div>

            <div>
              <label className="kio-label">Tên đầy đủ của trường *</label>
              <input
                type="text"
                required
                value={proposeName}
                onChange={(e) => setProposeName(e.target.value)}
                placeholder="VD: THPT Yên Hòa"
                className="kio-input text-sm font-semibold"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setProposeOpen(false)}
                className="kio-btn-secondary px-4 py-2 text-xs"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={proposing}
                className="kio-btn-primary px-5 py-2 text-xs"
              >
                {proposing ? 'Đang gửi...' : 'Gửi đề xuất'}
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
