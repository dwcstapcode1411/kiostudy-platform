'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Calendar,
  FileSignature,
  PlusCircle,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch, ApiError, formatVnd } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import RoleGuard from '@/components/RoleGuard';

interface ContractRow {
  id: number;
  contract_code: string;
  student_name: string;
  parent_name: string;
  mentor_name: string;
  subject_name: string | null;
  session_count: number;
  price_per_session: string | number;
  platform_fee_pct: string | number;
  escrow_balance: string | number;
  status: string;
  parent_signed_at: string | null;
  student_signed_at: string | null;
  mentor_signed_at: string | null;
}

interface SessionRow {
  id: number;
  session_type: 'TRIAL' | 'CONTRACT';
  student_id: number;
  mentor_id: number;
  student_name: string;
  mentor_name: string;
  scheduled_at: string;
  location_mode: string;
  focus_gap_note: string | null;
  status: string;
  ai_mastery_score: number | null;
}

function ContractsIndexPageContent() {
  const { user, loading: authLoading } = useAuth();
  const [contracts, setContracts] = useState<ContractRow[]>([]);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [loading, setLoading] = useState(true);

  const [sessionCount, setSessionCount] = useState(4);
  const [pricePerSession, setPricePerSession] = useState(180000);
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadAll = useCallback(async () => {
    if (!user) return;
    try {
      const [cRes, sRes] = await Promise.all([
        apiFetch<{ contracts: ContractRow[] }>('/api/contracts'),
        apiFetch<{ sessions: SessionRow[] }>('/api/contracts/sessions'),
      ]);
      setContracts(cRes.contracts || []);
      setSessions(sRes.sessions || []);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!authLoading) {
      if (user) void loadAll();
      else setLoading(false);
    }
  }, [user, authLoading, loadAll]);

  async function handleCreateContract(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    setNotice(null);
    try {
      const res = await apiFetch<{ message: string }>('/api/contracts', {
        method: 'POST',
        body: {
          student_id: 1,
          parent_id: 3,
          mentor_id: 4,
          subject_grade_id: 17,
          mode: 'ONE_ON_ONE',
          session_count: sessionCount,
          price_per_session: pricePerSession,
          platform_fee_pct: 12,
          trial_session_id: sessions.find((s) => s.session_type === 'TRIAL')?.id ?? null,
        },
      });
      setNotice({ type: 'ok', text: res.message });
      await loadAll();
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Không thể khởi tạo Hợp đồng 3 bên.',
      });
    } finally {
      setCreating(false);
    }
  }

  if (authLoading || loading) {
    return (
      <main className="mx-auto max-w-6xl px-4 py-12 text-center text-sm text-slate-500">
        Đang tải danh sách Hợp đồng 3 bên...
      </main>
    );
  }

  if (!user) {
    return (
      <main className="mx-auto max-w-xl px-4 py-16 text-center">
        <div className="rounded-3xl border border-slate-200 bg-white p-8 shadow-sm">
          <FileSignature className="mx-auto h-12 w-12 text-indigo-600" />
          <h1 className="mt-3 text-xl font-extrabold text-slate-900">
            Đăng nhập để quản lý Hợp đồng 3 bên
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

  const trialSessions = sessions.filter((s) => s.session_type === 'TRIAL');

  return (
    <main className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6">
      <div className="kio-card flex flex-wrap items-center justify-between gap-4 p-6">
        <div>
          <h1 className="flex items-center gap-2.5 text-2xl font-extrabold tracking-tight text-slate-900">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 ring-1 ring-indigo-100">
              <FileSignature className="h-5 w-5" />
            </span>
            <span>Hợp đồng cam kết 3 bên (PH – HS – Cố vấn)</span>
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Quản lý buổi học thử, ký điện tử 3 bên, ký quỹ Escrow và giải ngân qua Kiểm tra thử.
          </p>
        </div>
        <Link href="/mentors" className="kio-btn-primary">
          + Tìm thêm Cố vấn xác thực 3 bước
        </Link>
      </div>

      {notice && (
        <div
          className={`rounded-2xl px-4 py-3 text-sm font-bold ${
            notice.type === 'ok'
              ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200'
              : 'bg-rose-50 text-rose-700 ring-1 ring-rose-200'
          }`}
        >
          {notice.text}
        </div>
      )}

      <div className="grid gap-8 lg:grid-cols-12">
        {/* Contracts List */}
        <section className="space-y-4 lg:col-span-8">
          <h2 className="text-lg font-extrabold text-slate-900">
            Hợp đồng 3 bên ({contracts.length})
          </h2>

          {contracts.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
              Chưa có Hợp đồng 3 bên nào. Hãy khởi tạo chặng 4–6 buổi sau khi học thử!
            </div>
          ) : (
            <div className="space-y-3">
              {contracts.map((c) => {
                const signedCount = [
                  c.parent_signed_at,
                  c.student_signed_at,
                  c.mentor_signed_at,
                ].filter(Boolean).length;

                return (
                  <div
                    key={c.id}
                    className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-indigo-300"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded-lg bg-indigo-100 px-2.5 py-0.5 font-mono text-xs font-extrabold text-indigo-800">
                          {c.contract_code}
                        </span>
                        <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-800">
                          {c.status}
                        </span>
                      </div>
                      <span className="text-xs font-bold text-slate-600">
                        Chữ ký: {signedCount}/3 bên
                      </span>
                    </div>

                    <div className="mt-3 grid gap-2 text-xs text-slate-600 sm:grid-cols-3">
                      <div>
                        <strong>Phụ huynh:</strong> {c.parent_name}
                      </div>
                      <div>
                        <strong>Học sinh:</strong> {c.student_name}
                      </div>
                      <div>
                        <strong>Cố vấn:</strong> {c.mentor_name}
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
                      <div className="text-xs font-bold text-slate-700">
                        {c.session_count} buổi × {formatVnd(c.price_per_session)} · Escrow:{' '}
                        <span className="text-emerald-700">{formatVnd(c.escrow_balance)}</span> (Phí
                        nền tảng {Number(c.platform_fee_pct)}%)
                      </div>

                      <Link
                        href={`/contracts/${c.id}`}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-indigo-700"
                      >
                        <span>Mở chi tiết &amp; Nghiệm thu</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Trial Sessions */}
          <div className="pt-4">
            <h2 className="mb-3 flex items-center gap-2 text-base font-extrabold text-slate-900">
              <Calendar className="h-4 w-4 text-sky-600" />
              Buổi học thử gần đây ({trialSessions.length})
            </h2>
            <div className="space-y-2.5">
              {trialSessions.map((s) => (
                <div
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-4 text-xs"
                >
                  <div>
                    <div className="font-extrabold text-slate-900">
                      Học thử #{s.id}: {s.student_name} ↔ Cố vấn {s.mentor_name}
                    </div>
                    <p className="mt-0.5 text-slate-600">{s.focus_gap_note}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="rounded-full bg-sky-100 px-2.5 py-0.5 font-bold text-sky-800">
                      {s.status}
                    </span>
                    {s.ai_mastery_score !== null && (
                      <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 font-extrabold text-emerald-800">
                        Reverse Proof: {s.ai_mastery_score}/100
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Create New 3-Party Contract Form */}
        <form
          onSubmit={(e) => void handleCreateContract(e)}
          className="h-fit space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-4"
        >
          <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
            <PlusCircle className="h-5 w-5 text-indigo-600" />
            Khởi tạo Hợp đồng 3 bên mới
          </h2>
          <p className="text-xs text-slate-500">
            Khởi tạo chặng 4–6 buổi (hỗ trợ mở rộng 1–12 buổi) giữa Phụ huynh – Học sinh – Cố vấn
            Nguyễn Minh Khôi.
          </p>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-slate-700">
              Số buổi cam kết (1–12 buổi)
            </label>
            <input
              type="number"
              min={1}
              max={12}
              value={sessionCount}
              onChange={(e) => setSessionCount(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-bold"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-slate-700">
              Học phí mỗi buổi (VNĐ)
            </label>
            <input
              type="number"
              min={50000}
              step={10000}
              value={pricePerSession}
              onChange={(e) => setPricePerSession(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-bold"
            />
          </div>

          <div className="rounded-2xl bg-indigo-50 p-3.5 text-xs text-indigo-900">
            <div className="flex items-center gap-1.5 font-extrabold">
              <ShieldCheck className="h-4 w-4 text-indigo-600" /> Minh bạch Escrow &amp; Phí 12%
            </div>
            <p className="mt-1">
              Tổng ký quỹ: <strong>{formatVnd(sessionCount * pricePerSession)}</strong> · Phí bảo
              vệ nền tảng 12% · Giải ngân 88% sau mỗi buổi có Bằng chứng ngược ≥ 70%.
            </p>
          </div>

          <button
            type="submit"
            disabled={creating}
            className="w-full rounded-2xl bg-indigo-600 px-5 py-3 text-sm font-extrabold text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {creating ? 'Đang khởi tạo...' : 'Tạo Hợp đồng 3 bên (Chờ ký)'}
          </button>
        </form>
      </div>
    </main>
  );
}

export default function ContractsIndexPage() {
  return (
    <RoleGuard>
      <ContractsIndexPageContent />
    </RoleGuard>
  );
}
