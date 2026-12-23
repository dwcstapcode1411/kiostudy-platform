'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Award, FileSignature, Save, ShieldCheck, XCircle } from 'lucide-react';
import { apiFetch, ApiError, formatVnd } from '@/lib/api';
import { useToast } from '@/components/ui/ToastProvider';
import ConfirmModal from '@/components/ui/ConfirmModal';

interface MentorRow {
  user_id: number;
  full_name: string;
  email: string;
  school_name: string | null;
  hourly_rate: number;
  verification_step: number;
  verification_status: string;
  id_card_doc_ref: string | null;
  credential_doc_ref: string | null;
}

interface ContractRow {
  id: number;
  contract_code: string;
  student_name: string;
  parent_name: string;
  mentor_name: string;
  subject_name: string | null;
  session_count: number;
  price_per_session: number;
  platform_fee_pct: number;
  escrow_balance: number;
  status: string;
}

export default function AdminContractsMentorsTab() {
  const toast = useToast();
  const [mentors, setMentors] = useState<MentorRow[]>([]);
  const [contracts, setContracts] = useState<ContractRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [contractEdits, setContractEdits] = useState<
    Record<number, { platform_fee_pct: number; status: string }>
  >({});

  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    confirmText: string;
    variant: 'primary' | 'danger';
    reasonLabel?: string;
    reasonRequired?: boolean;
    run: (reason?: string) => Promise<void>;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [mRes, cRes] = await Promise.all([
        apiFetch<{ mentors: MentorRow[] }>('/api/mentors/all'),
        apiFetch<{ contracts: ContractRow[] }>('/api/admin/contracts'),
      ]);
      setMentors(mRes.mentors || []);
      const cList = cRes.contracts || [];
      setContracts(cList);
      const map: typeof contractEdits = {};
      for (const c of cList) {
        map[c.id] = { platform_fee_pct: Number(c.platform_fee_pct), status: c.status };
      }
      setContractEdits(map);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải hợp đồng & cố vấn.');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function runConfirmed(reason?: string) {
    if (!confirmState) return;
    setBusy(true);
    try {
      await confirmState.run(reason);
      setConfirmState(null);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Thao tác thất bại.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <div className="py-12 text-center text-sm text-slate-500">Đang tải hợp đồng &amp; cố vấn...</div>;
  }

  return (
    <div className="space-y-6">
      {/* Contracts Section */}
      <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
          <FileSignature className="h-5 w-5 text-indigo-600" />
          Quản lý Hợp đồng 3 bên &amp; Phí nền tảng ({contracts.length})
        </h2>
        <div className="space-y-3">
          {contracts.map((c) => {
            const ed = contractEdits[c.id];
            if (!ed) return null;
            return (
              <div
                key={c.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-slate-50 p-4"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/contracts/${c.id}`}
                      className="rounded-lg bg-indigo-100 px-2.5 py-0.5 font-mono text-xs font-extrabold text-indigo-800 hover:underline"
                    >
                      {c.contract_code}
                    </Link>
                    <span className="text-xs font-bold text-slate-700">
                      HS: {c.student_name} · PH: {c.parent_name} · Cố vấn: {c.mentor_name}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">
                    {c.session_count} buổi × {formatVnd(c.price_per_session)} · Số dư ký quỹ:{' '}
                    <strong className="text-emerald-700">{formatVnd(c.escrow_balance)}</strong>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1 text-xs">
                    <span className="font-bold text-slate-600">Phí %:</span>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      step={0.5}
                      value={ed.platform_fee_pct}
                      onChange={(e) =>
                        setContractEdits((prev) => ({
                          ...prev,
                          [c.id]: { ...prev[c.id], platform_fee_pct: Number(e.target.value) },
                        }))
                      }
                      className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-extrabold"
                    />
                  </div>
                  <select
                    value={ed.status}
                    onChange={(e) =>
                      setContractEdits((prev) => ({
                        ...prev,
                        [c.id]: { ...prev[c.id], status: e.target.value },
                      }))
                    }
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold"
                  >
                    <option value="DRAFT">DRAFT</option>
                    <option value="PENDING_SIGN">PENDING_SIGN</option>
                    <option value="ESCROW_PAID">ESCROW_PAID</option>
                    <option value="IN_PROGRESS">IN_PROGRESS</option>
                    <option value="COMPLETED">COMPLETED</option>
                    <option value="DISPUTED">DISPUTED (Khiếu nại)</option>
                    <option value="CANCELLED">CANCELLED</option>
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmState({
                        title: `Điều chỉnh Hợp đồng ${c.contract_code}`,
                        description: `Cập nhật phí nền tảng thành ${ed.platform_fee_pct}% và trạng thái "${ed.status}"?`,
                        confirmText: 'Lưu thay đổi',
                        variant: 'primary',
                        run: async () => {
                          const res = await apiFetch<{ message: string }>(
                            `/api/admin/contracts/${c.id}`,
                            { method: 'PATCH', body: ed }
                          );
                          toast.success(res.message);
                        },
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-indigo-700"
                  >
                    <Save className="h-3.5 w-3.5" /> Lưu
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Mentors Section */}
      <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
          <Award className="h-5 w-5 text-amber-500" />
          Kiểm duyệt Hồ sơ Cố vấn 3 bước ({mentors.length})
        </h2>
        <div className="space-y-3">
          {mentors.map((m) => (
            <div
              key={m.user_id}
              className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-slate-50 p-4"
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-extrabold text-slate-900">{m.full_name}</span>
                  <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-[10px] font-extrabold text-indigo-800">
                    {m.verification_status} (Bước {m.verification_step}/3)
                  </span>
                </div>
                <p className="text-xs text-slate-600">
                  {m.email} · Học phí: {formatVnd(m.hourly_rate)}/buổi
                </p>
              </div>
              <div className="flex gap-2">
                {m.verification_status !== 'VERIFIED_ACTIVE' && (
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmState({
                        title: `Duyệt Cố vấn ${m.full_name}`,
                        description: 'Kích hoạt trạng thái Đã xác thực 3 bước cho Cố vấn này?',
                        confirmText: 'Phê duyệt',
                        variant: 'primary',
                        run: async () => {
                          const res = await apiFetch<{ message: string }>(
                            `/api/mentors/${m.user_id}/review`,
                            { method: 'PATCH', body: { decision: 'VERIFIED_ACTIVE' } }
                          );
                          toast.success(res.message);
                        },
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-extrabold text-white"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" /> Duyệt
                  </button>
                )}
                {m.verification_status !== 'REJECTED' && (
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmState({
                        title: `Từ chối hồ sơ ${m.full_name}`,
                        description: 'Nhập lý do từ chối hồ sơ Cố vấn này.',
                        confirmText: 'Từ chối',
                        variant: 'danger',
                        reasonLabel: 'Lý do từ chối',
                        reasonRequired: true,
                        run: async (reason) => {
                          const res = await apiFetch<{ message: string }>(
                            `/api/mentors/${m.user_id}/review`,
                            { method: 'PATCH', body: { decision: 'REJECTED', note: reason } }
                          );
                          toast.success(res.message);
                        },
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-xl bg-rose-100 px-3 py-1.5 text-xs font-extrabold text-rose-700"
                  >
                    <XCircle className="h-3.5 w-3.5" /> Từ chối
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      <ConfirmModal
        open={Boolean(confirmState)}
        title={confirmState?.title || ''}
        description={confirmState?.description || ''}
        confirmText={confirmState?.confirmText || 'Xác nhận'}
        variant={confirmState?.variant || 'primary'}
        reasonLabel={confirmState?.reasonLabel}
        reasonRequired={confirmState?.reasonRequired}
        loading={busy}
        onConfirm={(r) => void runConfirmed(r)}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
}
