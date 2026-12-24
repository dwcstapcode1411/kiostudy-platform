'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Award,
  Calendar,
  CheckCircle2,
  Eye,
  FileSignature,
  Filter,
  MapPin,
  Search,
  ShieldCheck,
  Star,
  Video,
  X,
} from 'lucide-react';
import { apiFetch, ApiError, formatVnd } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/ToastProvider';
import { PageSkeleton } from '@/components/ui/Skeleton';
import EmptyState from '@/components/ui/EmptyState';

interface VerifiedMentor {
  user_id: number;
  full_name: string;
  school_name: string | null;
  mentor_type: 'HSG' | 'UNIVERSITY_STUDENT' | 'TEACHER';
  bio: string | null;
  subjects_json: string[] | null;
  hourly_rate: string | number;
  verification_step: number;
  verification_status: string;
  rating_avg: string | number;
  bonus_points: number;
  verified_sessions_count?: number;
  reverse_proof_pass_rate?: number;
}

interface DiagnosisSummary {
  id: number;
  summary_text: string;
  concept_gap_pct: number;
  operation_gap_pct: number;
  comprehension_gap_pct: number;
}

const MENTOR_TYPE_LABEL: Record<string, string> = {
  TEACHER: 'Giáo viên',
  UNIVERSITY_STUDENT: 'Sinh viên giỏi',
  HSG: 'Học sinh giỏi / Cựu HSG',
};

export default function MentorsPage() {
  const { user } = useAuth();
  const toast = useToast();
  const router = useRouter();

  const [mentors, setMentors] = useState<VerifiedMentor[]>([]);
  const [diagnoses, setDiagnoses] = useState<DiagnosisSummary[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters & Sort
  const [searchQ, setSearchQ] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [feeFilter, setFeeFilter] = useState<'ALL' | 'UNDER_150' | '150_250' | 'OVER_250'>('ALL');
  const [sortBy, setSortBy] = useState<'RATING' | 'PRICE_ASC'>('RATING');

  // Modals
  const [profileMentor, setProfileMentor] = useState<VerifiedMentor | null>(null);
  const [bookingMentor, setBookingMentor] = useState<VerifiedMentor | null>(null);
  const [locationMode, setLocationMode] = useState<'ONLINE_ROOM' | 'SCHOOL_LIBRARY'>('ONLINE_ROOM');
  const [scheduledAt, setScheduledAt] = useState('2026-12-26T19:30');
  const [diagnosisId, setDiagnosisId] = useState<string>('');
  const [focusNote, setFocusNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    async function load() {
      try {
        const res = await apiFetch<{ mentors: VerifiedMentor[] }>('/api/mentors', {
          skipAuth: true,
        });
        setMentors(res.mentors || []);
      } catch {
        // ignore
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, []);

  useEffect(() => {
    if (!user || user.role !== 'STUDENT') return;
    async function loadDiags() {
      try {
        const res = await apiFetch<{ diagnoses: DiagnosisSummary[] }>('/api/ai/history');
        setDiagnoses(res.diagnoses || []);
        if (res.diagnoses?.length > 0) setDiagnosisId(String(res.diagnoses[0].id));
      } catch {
        // ignore
      }
    }
    void loadDiags();
  }, [user]);

  const filteredMentors = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    const list = mentors.filter((m) => {
      if (
        q &&
        !m.full_name.toLowerCase().includes(q) &&
        !(m.school_name || '').toLowerCase().includes(q) &&
        !(m.bio || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      if (subjectFilter !== 'ALL') {
        const subs = (m.subjects_json || []).map((s) => s.toUpperCase());
        if (!subs.includes(subjectFilter)) return false;
      }
      if (typeFilter !== 'ALL' && m.mentor_type !== typeFilter) return false;

      const rate = Number(m.hourly_rate || 0);
      if (feeFilter === 'UNDER_150' && rate > 150000) return false;
      if (feeFilter === '150_250' && (rate < 150000 || rate > 250000)) return false;
      if (feeFilter === 'OVER_250' && rate <= 250000) return false;
      return true;
    });

    return list.sort((a, b) =>
      sortBy === 'PRICE_ASC'
        ? Number(a.hourly_rate) - Number(b.hourly_rate)
        : Number(b.rating_avg) - Number(a.rating_avg)
    );
  }, [mentors, searchQ, subjectFilter, typeFilter, feeFilter, sortBy]);

  async function handleBookTrial(e: React.FormEvent) {
    e.preventDefault();
    if (!bookingMentor) return;
    if (!user) {
      router.push('/auth');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/contracts/trial-session', {
        method: 'POST',
        body: {
          mentor_id: bookingMentor.user_id,
          diagnosis_id: diagnosisId ? Number(diagnosisId) : null,
          scheduled_at: scheduledAt,
          location_mode: locationMode,
          focus_gap_note:
            focusNote.trim() || 'Buổi học thử gỡ lỗ hổng 3 trục kiến thức theo báo cáo AI.',
        },
      });
      toast.success(res.message);
      setBookingMentor(null);
      setFocusNote('');
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể đặt buổi học thử.');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <PageSkeleton />;

  return (
    <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
      <section className="relative flex flex-wrap items-center justify-between gap-4 overflow-hidden rounded-3xl bg-gradient-to-br from-[#312E81] via-[#4F46E5] to-[#059669] p-6 text-white shadow-kio-hover sm:p-8">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-16 -top-16 h-60 w-60 rounded-full bg-emerald-300/20 blur-3xl"
        />
        <div className="relative">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-extrabold ring-1 ring-white/20 backdrop-blur">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" /> KIỂM DUYỆT 3 BƯỚC · HỢP ĐỒNG 3 BÊN
          </span>
          <h1 className="mt-2 text-2xl font-extrabold tracking-tight sm:text-3xl">
            Đội ngũ Cố vấn Học tập KIOSTUDY
          </h1>
          <p className="mt-1 max-w-2xl text-xs text-indigo-100/95 sm:text-sm">
            100% Cố vấn đã qua xác minh danh tính, học lực và Ban chuyên môn duyệt. Đặt 01 buổi học
            thử trước khi đồng hành chính thức.
          </p>
        </div>

        <Link href="/contracts" className="kio-btn-amber relative">
          <FileSignature className="h-4 w-4" />
          <span>Hợp đồng 3 bên của tôi</span>
        </Link>
      </section>

      {/* Filter & Sort Bar */}
      <section className="kio-card p-5">
        <div className="mb-3 flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-500">
          <Filter className="h-4 w-4 text-indigo-600" />
          <span>Tìm kiếm &amp; Lọc Cố vấn</span>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              placeholder="Tên Cố vấn, trường..."
              className="w-full rounded-xl border border-slate-300 py-2 pl-9 pr-3 text-xs font-semibold focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <select
            value={subjectFilter}
            onChange={(e) => setSubjectFilter(e.target.value)}
            className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold"
          >
            <option value="ALL">Tất cả môn học</option>
            <option value="TOAN">Toán học</option>
            <option value="VAT_LI">Vật lí</option>
            <option value="HOA_HOC">Hóa học</option>
            <option value="TIENG_ANH">Tiếng Anh</option>
            <option value="NGU_VAN">Ngữ văn</option>
          </select>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold"
          >
            <option value="ALL">Mọi loại Cố vấn</option>
            <option value="TEACHER">Giáo viên</option>
            <option value="UNIVERSITY_STUDENT">Sinh viên giỏi</option>
            <option value="HSG">Học sinh giỏi / Cựu HSG</option>
          </select>

          <select
            value={feeFilter}
            onChange={(e) =>
              setFeeFilter(e.target.value as 'ALL' | 'UNDER_150' | '150_250' | 'OVER_250')
            }
            className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold"
          >
            <option value="ALL">Mọi mức học phí</option>
            <option value="UNDER_150">Dưới 150.000đ/buổi</option>
            <option value="150_250">150.000đ – 250.000đ</option>
            <option value="OVER_250">Trên 250.000đ/buổi</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'RATING' | 'PRICE_ASC')}
            className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold"
          >
            <option value="RATING">Sắp xếp: Đánh giá cao nhất</option>
            <option value="PRICE_ASC">Sắp xếp: Học phí thấp → cao</option>
          </select>
        </div>
      </section>

      {filteredMentors.length === 0 ? (
        <EmptyState
          icon={Award}
          title="Không tìm thấy Cố vấn phù hợp"
          description="Hãy thử nới lỏng bộ lọc môn học hoặc mức học phí để xem thêm các Cố vấn đã xác thực."
          actionLabel="Đặt lại bộ lọc"
          onAction={() => {
            setSearchQ('');
            setSubjectFilter('ALL');
            setTypeFilter('ALL');
            setFeeFilter('ALL');
          }}
        />
      ) : (
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {filteredMentors.map((m) => (
            <div
              key={m.user_id}
              className="flex flex-col justify-between rounded-3xl border border-slate-200 bg-white p-6 shadow-sm transition hover:border-emerald-300 hover:shadow-md"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-1 text-[11px] font-extrabold text-emerald-800">
                    <ShieldCheck className="h-3.5 w-3.5" /> Đã xác thực 3 bước
                  </span>
                  <span className="inline-flex items-center gap-1 text-xs font-extrabold text-amber-600">
                    <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" />
                    {m.rating_avg}
                  </span>
                </div>

                <h2 className="mt-3 text-lg font-extrabold text-slate-900">{m.full_name}</h2>
                <p className="text-xs font-semibold text-indigo-700">
                  {MENTOR_TYPE_LABEL[m.mentor_type] || m.mentor_type} · {m.school_name}
                </p>

                <p className="mt-3 line-clamp-3 text-xs leading-relaxed text-slate-600">{m.bio}</p>

                <div className="mt-4 grid grid-cols-2 gap-2 rounded-2xl bg-slate-50 p-3 text-center text-[11px]">
                  <div>
                    <div className="font-extrabold text-slate-900">
                      {m.verified_sessions_count ?? 1} buổi
                    </div>
                    <div className="text-slate-500">Đã nghiệm thu</div>
                  </div>
                  <div>
                    <div className="font-extrabold text-emerald-700">
                      {m.reverse_proof_pass_rate ?? 100}%
                    </div>
                    <div className="text-slate-500">Đạt Bằng chứng ngược</div>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap gap-1.5">
                  {(m.subjects_json || []).map((subj) => (
                    <span
                      key={subj}
                      className="rounded-lg bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold text-indigo-700"
                    >
                      {subj}
                    </span>
                  ))}
                </div>
              </div>

              <div className="mt-5 border-t border-slate-100 pt-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-500">Học phí chuẩn</span>
                  <span className="text-base font-extrabold text-slate-900">
                    {formatVnd(m.hourly_rate)}/buổi
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setProfileMentor(m)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-extrabold text-slate-700 hover:bg-slate-100"
                  >
                    <Eye className="h-3.5 w-3.5" /> Xem hồ sơ
                  </button>
                  <button
                    type="button"
                    onClick={() => setBookingMentor(m)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2.5 text-xs font-extrabold text-white hover:bg-indigo-700"
                  >
                    <Award className="h-3.5 w-3.5" /> Đặt học thử
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Modal Hồ sơ chi tiết Cố vấn */}
      {profileMentor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg space-y-4 rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-0.5 text-[11px] font-extrabold text-emerald-800">
                  <ShieldCheck className="h-3.5 w-3.5" /> Hồ sơ Cố vấn xác thực 3 bước
                </span>
                <h3 className="mt-1.5 text-xl font-extrabold text-slate-900">
                  {profileMentor.full_name}
                </h3>
                <p className="text-xs font-semibold text-indigo-700">
                  {MENTOR_TYPE_LABEL[profileMentor.mentor_type]} · {profileMentor.school_name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setProfileMentor(null)}
                className="rounded-xl p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="rounded-2xl bg-slate-50 p-4 text-xs leading-relaxed text-slate-700">
              {profileMentor.bio}
            </p>

            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="rounded-2xl border border-slate-200 p-3">
                <div className="text-lg font-extrabold text-amber-600">
                  {profileMentor.rating_avg} ★
                </div>
                <div className="text-[11px] text-slate-500">Đánh giá</div>
              </div>
              <div className="rounded-2xl border border-slate-200 p-3">
                <div className="text-lg font-extrabold text-indigo-700">
                  {profileMentor.verified_sessions_count ?? 1}
                </div>
                <div className="text-[11px] text-slate-500">Buổi nghiệm thu</div>
              </div>
              <div className="rounded-2xl border border-slate-200 p-3">
                <div className="text-lg font-extrabold text-emerald-700">
                  {profileMentor.reverse_proof_pass_rate ?? 100}%
                </div>
                <div className="text-[11px] text-slate-500">Đạt Bằng chứng ngược</div>
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-slate-100 pt-4">
              <div>
                <div className="text-[11px] text-slate-500">Học phí chuẩn</div>
                <div className="text-lg font-extrabold text-slate-900">
                  {formatVnd(profileMentor.hourly_rate)}/buổi
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  const target = profileMentor;
                  setProfileMentor(null);
                  setBookingMentor(target);
                }}
                className="rounded-2xl bg-indigo-600 px-5 py-3 text-xs font-extrabold text-white hover:bg-indigo-700"
              >
                Đặt 01 buổi học thử ngay
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Đặt buổi học thử */}
      {bookingMentor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
          <form
            onSubmit={(e) => void handleBookTrial(e)}
            className="w-full max-w-lg space-y-4 rounded-3xl bg-white p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between">
              <div>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Đặt 01 buổi học thử
                </span>
                <h3 className="mt-1 text-lg font-extrabold text-slate-900">
                  Cố vấn {bookingMentor.full_name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setBookingMentor(null)}
                className="rounded-xl p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Hình thức học thử
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setLocationMode('ONLINE_ROOM')}
                  className={`flex items-center gap-2 rounded-xl border p-3 text-xs font-bold ${
                    locationMode === 'ONLINE_ROOM'
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-900'
                      : 'border-slate-200 bg-slate-50 text-slate-600'
                  }`}
                >
                  <Video className="h-4 w-4" /> Phòng Online KIOSTUDY
                </button>
                <button
                  type="button"
                  onClick={() => setLocationMode('SCHOOL_LIBRARY')}
                  className={`flex items-center gap-2 rounded-xl border p-3 text-xs font-bold ${
                    locationMode === 'SCHOOL_LIBRARY'
                      ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                      : 'border-slate-200 bg-slate-50 text-slate-600'
                  }`}
                >
                  <MapPin className="h-4 w-4" /> Thư viện trường
                </button>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                <Calendar className="mr-1 inline h-3.5 w-3.5" /> Thời gian dự kiến
              </label>
              <input
                type="datetime-local"
                required
                value={scheduledAt}
                onChange={(e) => setScheduledAt(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-semibold"
              />
            </div>

            {diagnoses.length > 0 && (
              <div>
                <label className="mb-1.5 block text-xs font-bold text-slate-700">
                  Đính kèm bản Chẩn đoán 3 lỗi AI gần nhất
                </label>
                <select
                  value={diagnosisId}
                  onChange={(e) => setDiagnosisId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold"
                >
                  <option value="">-- Không đính kèm --</option>
                  {diagnoses.map((d) => (
                    <option key={d.id} value={String(d.id)}>
                      #{d.id}: Khái niệm {d.concept_gap_pct}% · Thao tác {d.operation_gap_pct}% ·
                      Đọc hiểu {d.comprehension_gap_pct}%
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Ghi chú trọng tâm cần gỡ lỗi
              </label>
              <textarea
                rows={3}
                value={focusNote}
                onChange={(e) => setFocusNote(e.target.value)}
                placeholder="VD: Em cần ôn lại phần đỉnh parabol và biện luận giao điểm..."
                className="w-full rounded-xl border border-slate-300 p-3 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-2xl bg-indigo-600 px-5 py-3 text-sm font-extrabold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              {submitting ? 'Đang gửi lịch...' : 'Xác nhận đặt buổi học thử'}
            </button>
          </form>
        </div>
      )}
    </main>
  );
}
