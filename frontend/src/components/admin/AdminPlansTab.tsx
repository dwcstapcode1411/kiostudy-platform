'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CreditCard, PlusCircle, Save } from 'lucide-react';
import { apiFetch, ApiError, formatVnd } from '@/lib/api';
import { useToast } from '@/components/ui/ToastProvider';
import ConfirmModal from '@/components/ui/ConfirmModal';

interface PlanRow {
  id: number;
  code: 'FREE' | 'PLUS' | 'PRO' | 'PARENT_REPORT_ADDON' | 'B2B_CLASS';
  name: string;
  monthly_price: number;
  daily_ai_limit: number;
  trial_days: number;
  features_json: { badge?: string; highlights?: string[] } | null;
  is_active: boolean;
}

export default function AdminPlansTab() {
  const toast = useToast();
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [drafts, setDrafts] = useState<
    Record<
      number,
      {
        name: string;
        monthly_price: number;
        daily_ai_limit: number;
        trial_days: number;
        highlightsText: string;
        is_active: boolean;
      }
    >
  >({});

  const [pendingSave, setPendingSave] = useState<PlanRow | null>(null);
  const [saving, setSaving] = useState(false);

  const [newCode, setNewCode] = useState<PlanRow['code']>('B2B_CLASS');
  const [newName, setNewName] = useState('');
  const [newPrice, setNewPrice] = useState(0);
  const [newAiLimit, setNewAiLimit] = useState(50);

  const loadPlans = useCallback(async () => {
    try {
      const res = await apiFetch<{ plans: PlanRow[] }>('/api/admin/plans');
      const list = res.plans || [];
      setPlans(list);
      const nextDrafts: typeof drafts = {};
      for (const p of list) {
        const hl = Array.isArray(p.features_json?.highlights)
          ? p.features_json!.highlights!.join('\n')
          : '';
        nextDrafts[p.id] = {
          name: p.name,
          monthly_price: Number(p.monthly_price),
          daily_ai_limit: Number(p.daily_ai_limit),
          trial_days: Number(p.trial_days),
          highlightsText: hl,
          is_active: Boolean(p.is_active),
        };
      }
      setDrafts(nextDrafts);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải danh sách gói cước.');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);

  async function confirmSavePlan() {
    if (!pendingSave) return;
    const d = drafts[pendingSave.id];
    if (!d) return;
    setSaving(true);
    try {
      const highlights = d.highlightsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await apiFetch<{ message: string }>(`/api/admin/plans/${pendingSave.id}`, {
        method: 'PUT',
        body: {
          name: d.name.trim(),
          monthly_price: Number(d.monthly_price),
          daily_ai_limit: Number(d.daily_ai_limit),
          trial_days: Number(d.trial_days),
          is_active: d.is_active,
          features_json: {
            ...(pendingSave.features_json || {}),
            highlights,
          },
        },
      });
      toast.success(res.message);
      setPendingSave(null);
      await loadPlans();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể cập nhật gói cước.');
    } finally {
      setSaving(false);
    }
  }

  async function handleCreatePlan(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch<{ message: string }>('/api/admin/plans', {
        method: 'POST',
        body: {
          code: newCode,
          name: newName.trim(),
          monthly_price: Number(newPrice),
          daily_ai_limit: Number(newAiLimit),
          trial_days: 0,
          is_active: true,
        },
      });
      setNewName('');
      toast.success(res.message);
      await loadPlans();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tạo gói cước mới.');
    }
  }

  if (loading) {
    return <div className="py-12 text-center text-sm text-slate-500">Đang tải bảng giá gói cước...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-4 lg:grid-cols-2">
        {plans.map((p) => {
          const d = drafts[p.id];
          if (!d) return null;
          return (
            <div
              key={p.id}
              className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CreditCard className="h-4 w-4 text-indigo-600" />
                  <span className="rounded-lg bg-indigo-100 px-2.5 py-0.5 font-mono text-xs font-extrabold text-indigo-800">
                    {p.code}
                  </span>
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-slate-700">
                  <input
                    type="checkbox"
                    checked={d.is_active}
                    onChange={(e) =>
                      setDrafts((prev) => ({
                        ...prev,
                        [p.id]: { ...prev[p.id], is_active: e.target.checked },
                      }))
                    }
                    className="h-4 w-4 accent-emerald-600"
                  />
                  <span>{d.is_active ? 'Đang mở bán' : 'Đang ẩn'}</span>
                </label>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-[11px] font-bold text-slate-600">Tên gói</label>
                  <input
                    type="text"
                    value={d.name}
                    onChange={(e) =>
                      setDrafts((prev) => ({ ...prev, [p.id]: { ...prev[p.id], name: e.target.value } }))
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-slate-600">
                    Giá / tháng (VNĐ) — {formatVnd(d.monthly_price)}
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1000}
                    value={d.monthly_price}
                    onChange={(e) =>
                      setDrafts((prev) => ({
                        ...prev,
                        [p.id]: { ...prev[p.id], monthly_price: Number(e.target.value) },
                      }))
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-extrabold text-indigo-700"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-slate-600">
                      AI / ngày
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={d.daily_ai_limit}
                      onChange={(e) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [p.id]: { ...prev[p.id], daily_ai_limit: Number(e.target.value) },
                        }))
                      }
                      className="w-full rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-bold"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-slate-600">
                      Ngày thử
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={d.trial_days}
                      onChange={(e) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [p.id]: { ...prev[p.id], trial_days: Number(e.target.value) },
                        }))
                      }
                      className="w-full rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-bold"
                    />
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-[11px] font-bold text-slate-600">
                    Danh sách quyền lợi (mỗi dòng 1 quyền lợi)
                  </label>
                  <textarea
                    rows={3}
                    value={d.highlightsText}
                    onChange={(e) =>
                      setDrafts((prev) => ({
                        ...prev,
                        [p.id]: { ...prev[p.id], highlightsText: e.target.value },
                      }))
                    }
                    className="w-full rounded-xl border border-slate-200 p-2.5 text-xs"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setPendingSave(p)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-indigo-700"
                >
                  <Save className="h-3.5 w-3.5" /> Lưu bảng giá
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Add Plan Form */}
      <form
        onSubmit={(e) => void handleCreatePlan(e)}
        className="grid gap-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-5"
      >
        <div className="sm:col-span-5">
          <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
            <PlusCircle className="h-4 w-4 text-emerald-600" /> Thêm gói cước mới
          </h3>
        </div>
        <select
          value={newCode}
          onChange={(e) => setNewCode(e.target.value as PlanRow['code'])}
          className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
        >
          <option value="B2B_CLASS">B2B_CLASS</option>
          <option value="PARENT_REPORT_ADDON">PARENT_REPORT_ADDON</option>
          <option value="PLUS">PLUS</option>
          <option value="PRO">PRO</option>
          <option value="FREE">FREE</option>
        </select>
        <input
          type="text"
          required
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Tên gói hiển thị..."
          className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
        />
        <input
          type="number"
          min={0}
          value={newPrice}
          onChange={(e) => setNewPrice(Number(e.target.value))}
          placeholder="Giá tháng (VNĐ)"
          className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
        />
        <input
          type="number"
          min={0}
          value={newAiLimit}
          onChange={(e) => setNewAiLimit(Number(e.target.value))}
          placeholder="Lượt AI/ngày"
          className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
        />
        <button
          type="submit"
          className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-emerald-700"
        >
          Tạo gói
        </button>
      </form>

      <ConfirmModal
        open={Boolean(pendingSave)}
        title={`Cập nhật bảng giá gói ${pendingSave?.code || ''}`}
        description={`Thay đổi giá tiền, hạn mức AI và trạng thái của gói ${pendingSave?.name || ''} sẽ áp dụng ngay lập tức cho bảng giá trang chủ và thanh toán.`}
        confirmText="Lưu thay đổi"
        loading={saving}
        onConfirm={() => void confirmSavePlan()}
        onCancel={() => setPendingSave(null)}
      />
    </div>
  );
}
