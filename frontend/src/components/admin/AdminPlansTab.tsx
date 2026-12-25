'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CreditCard, PlusCircle, Save, Users } from 'lucide-react';
import { apiFetch, ApiError, formatVnd } from '@/lib/api';
import { useToast } from '@/components/ui/ToastProvider';
import ConfirmModal from '@/components/ui/ConfirmModal';

interface PlanRow {
  id: number;
  code: string;
  name: string;
  monthly_price: number;
  daily_ai_limit: number;
  trial_days: number;
  plan_group: 'INDIVIDUAL' | 'COMBO' | 'ADDON';
  effective_tier: 'FREE' | 'PLUS' | 'PRO';
  max_seats: number;
  badge_text: string | null;
  target_role?: 'STUDENT' | 'MENTOR';
  max_attachments_per_grade?: number;
  max_file_mb?: number;
  platform_fee_discount_pct?: number;
  features_json: { badge?: string; highlights?: string[] } | null;
  is_active: boolean;
}

const PLAN_GROUP_LABEL: Record<string, string> = {
  INDIVIDUAL: 'Cá nhân',
  COMBO: 'Combo nhóm',
  ADDON: 'Tiện ích',
};

export default function AdminPlansTab() {
  const toast = useToast();
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [roleTab, setRoleTab] = useState<'STUDENT' | 'MENTOR'>('STUDENT');
  const [loading, setLoading] = useState(true);
  const [drafts, setDrafts] = useState<
    Record<
      number,
      {
        name: string;
        monthly_price: number;
        daily_ai_limit: number;
        trial_days: number;
        plan_group: 'INDIVIDUAL' | 'COMBO' | 'ADDON';
        effective_tier: 'FREE' | 'PLUS' | 'PRO';
        max_seats: number;
        badge_text: string;
        target_role: 'STUDENT' | 'MENTOR';
        max_attachments_per_grade: number;
        max_file_mb: number;
        platform_fee_discount_pct: number;
        highlightsText: string;
        is_active: boolean;
      }
    >
  >({});

  const [pendingSave, setPendingSave] = useState<PlanRow | null>(null);
  const [saving, setSaving] = useState(false);

  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newPrice, setNewPrice] = useState(0);
  const [newAiLimit, setNewAiLimit] = useState(50);
  const [newGroup, setNewGroup] = useState<'INDIVIDUAL' | 'COMBO' | 'ADDON'>('COMBO');
  const [newTier, setNewTier] = useState<'FREE' | 'PLUS' | 'PRO'>('PLUS');
  const [newSeats, setNewSeats] = useState(5);
  const [newBadge, setNewBadge] = useState('');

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
          plan_group: p.plan_group || 'INDIVIDUAL',
          effective_tier: p.effective_tier || 'FREE',
          max_seats: Number(p.max_seats || 1),
          badge_text: p.badge_text || p.features_json?.badge || '',
          target_role: p.target_role === 'MENTOR' ? 'MENTOR' : 'STUDENT',
          max_attachments_per_grade: Number(p.max_attachments_per_grade || 2),
          max_file_mb: Number(p.max_file_mb || 2),
          platform_fee_discount_pct: Number(p.platform_fee_discount_pct || 0),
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
          plan_group: d.plan_group,
          effective_tier: d.effective_tier,
          max_seats: Number(d.max_seats),
          badge_text: d.badge_text.trim() || null,
          target_role: d.target_role,
          max_attachments_per_grade: Number(d.max_attachments_per_grade),
          max_file_mb: Number(d.max_file_mb),
          platform_fee_discount_pct: Number(d.platform_fee_discount_pct),
          is_active: d.is_active,
          features_json: {
            ...(pendingSave.features_json || {}),
            badge: d.badge_text.trim() || undefined,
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
          code: newCode.trim().toUpperCase(),
          name: newName.trim(),
          monthly_price: Number(newPrice),
          daily_ai_limit: Number(newAiLimit),
          trial_days: 0,
          plan_group: newGroup,
          effective_tier: newTier,
          max_seats: Number(newSeats),
          badge_text: newBadge.trim() || null,
          is_active: true,
        },
      });
      setNewCode('');
      setNewName('');
      setNewBadge('');
      toast.success(res.message);
      await loadPlans();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tạo gói cước mới.');
    }
  }

  if (loading) {
    return <div className="py-12 text-center text-sm text-slate-500">Đang tải bảng giá gói cước...</div>;
  }

  const visiblePlans = plans.filter((p) => (p.target_role || 'STUDENT') === roleTab);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm">
        <button
          type="button"
          onClick={() => setRoleTab('STUDENT')}
          className={`rounded-xl px-4 py-2 text-xs font-extrabold transition ${
            roleTab === 'STUDENT'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          Gói Học sinh &amp; Combo ({plans.filter((p) => (p.target_role || 'STUDENT') === 'STUDENT').length})
        </button>
        <button
          type="button"
          onClick={() => setRoleTab('MENTOR')}
          className={`rounded-xl px-4 py-2 text-xs font-extrabold transition ${
            roleTab === 'MENTOR'
              ? 'bg-amber-600 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          Gói Cố vấn (Mentor SaaS) ({plans.filter((p) => p.target_role === 'MENTOR').length})
        </button>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {visiblePlans.map((p) => {
          const d = drafts[p.id];
          if (!d) return null;
          const isCombo = d.plan_group === 'COMBO';
          return (
            <div
              key={p.id}
              className={`space-y-3 rounded-3xl border bg-white p-5 shadow-sm ${
                isCombo ? 'border-amber-300 ring-1 ring-amber-200/70' : 'border-slate-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {isCombo ? (
                    <Users className="h-4 w-4 text-amber-600" />
                  ) : (
                    <CreditCard className="h-4 w-4 text-indigo-600" />
                  )}
                  <span className="rounded-lg bg-indigo-100 px-2.5 py-0.5 font-mono text-xs font-extrabold text-indigo-800">
                    {p.code}
                  </span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-extrabold text-slate-700">
                    {PLAN_GROUP_LABEL[d.plan_group] || d.plan_group} · {d.max_seats} suất · Bậc {d.effective_tier}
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
                      className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold"
                    />
                  </div>
                  {d.target_role === 'MENTOR' ? (
                    <div>
                      <label className="mb-1 block text-[11px] font-bold text-slate-600">
                        Giảm phí nền tảng (%)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={10}
                        step={0.5}
                        value={d.platform_fee_discount_pct}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [p.id]: {
                              ...prev[p.id],
                              platform_fee_discount_pct: Number(e.target.value),
                            },
                          }))
                        }
                        className="w-full rounded-xl border border-amber-200 bg-amber-50/40 px-3 py-1.5 text-xs font-extrabold text-amber-800"
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="mb-1 block text-[11px] font-bold text-slate-600">
                        Số suất HS
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={d.max_seats}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [p.id]: { ...prev[p.id], max_seats: Number(e.target.value) },
                          }))
                        }
                        className="w-full rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-bold"
                      />
                    </div>
                  )}
                </div>

                {d.target_role === 'MENTOR' && (
                  <div className="grid grid-cols-2 gap-2 sm:col-span-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-bold text-slate-600">
                        Tối đa tệp / lần chấm AI
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={d.max_attachments_per_grade}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [p.id]: {
                              ...prev[p.id],
                              max_attachments_per_grade: Number(e.target.value),
                            },
                          }))
                        }
                        className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-bold text-slate-600">
                        Dung lượng tối đa (MB / tệp)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={d.max_file_mb}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [p.id]: {
                              ...prev[p.id],
                              max_file_mb: Number(e.target.value),
                            },
                          }))
                        }
                        className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-[11px] font-bold text-slate-600">Nhóm gói</label>
                  <select
                    value={d.plan_group}
                    onChange={(e) =>
                      setDrafts((prev) => ({
                        ...prev,
                        [p.id]: {
                          ...prev[p.id],
                          plan_group: e.target.value as 'INDIVIDUAL' | 'COMBO' | 'ADDON',
                        },
                      }))
                    }
                    className="w-full rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-bold"
                  >
                    <option value="INDIVIDUAL">Cá nhân</option>
                    <option value="COMBO">Combo nhóm</option>
                    <option value="ADDON">Tiện ích</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-bold text-slate-600">
                    Bậc quyền lợi thực tế
                  </label>
                  <select
                    value={d.effective_tier}
                    onChange={(e) =>
                      setDrafts((prev) => ({
                        ...prev,
                        [p.id]: {
                          ...prev[p.id],
                          effective_tier: e.target.value as 'FREE' | 'PLUS' | 'PRO',
                        },
                      }))
                    }
                    className="w-full rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-bold"
                  >
                    <option value="FREE">FREE</option>
                    <option value="PLUS">PLUS</option>
                    <option value="PRO">PRO</option>
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="mb-1 block text-[11px] font-bold text-slate-600">
                    Nhãn ưu đãi hiển thị trên bảng giá
                  </label>
                  <input
                    type="text"
                    value={d.badge_text}
                    onChange={(e) =>
                      setDrafts((prev) => ({
                        ...prev,
                        [p.id]: { ...prev[p.id], badge_text: e.target.value },
                      }))
                    }
                    placeholder="VD: Tiết kiệm so với mua lẻ / Mức ưu đãi nhóm lớn"
                    className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold"
                  />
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
        className="grid gap-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-4"
      >
        <div className="sm:col-span-4">
          <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
            <PlusCircle className="h-4 w-4 text-emerald-600" /> Thêm gói cước / gói Combo mới
          </h3>
        </div>
        <input
          type="text"
          required
          value={newCode}
          onChange={(e) => setNewCode(e.target.value.toUpperCase())}
          placeholder="Mã gói (VD: COMBO_10)"
          className="rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs font-bold uppercase"
        />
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
        <select
          value={newGroup}
          onChange={(e) => setNewGroup(e.target.value as 'INDIVIDUAL' | 'COMBO' | 'ADDON')}
          className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
        >
          <option value="INDIVIDUAL">Cá nhân</option>
          <option value="COMBO">Combo nhóm</option>
          <option value="ADDON">Tiện ích</option>
        </select>
        <select
          value={newTier}
          onChange={(e) => setNewTier(e.target.value as 'FREE' | 'PLUS' | 'PRO')}
          className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
        >
          <option value="FREE">Bậc FREE</option>
          <option value="PLUS">Bậc PLUS</option>
          <option value="PRO">Bậc PRO</option>
        </select>
        <input
          type="number"
          min={1}
          max={100}
          value={newSeats}
          onChange={(e) => setNewSeats(Number(e.target.value))}
          placeholder="Số suất học sinh"
          className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
        />
        <div className="flex gap-2">
          <input
            type="text"
            value={newBadge}
            onChange={(e) => setNewBadge(e.target.value)}
            placeholder="Nhãn ưu đãi..."
            className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs"
          />
          <button
            type="submit"
            className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-emerald-700"
          >
            Tạo
          </button>
        </div>
      </form>

      <ConfirmModal
        open={Boolean(pendingSave)}
        title={`Cập nhật bảng giá gói ${pendingSave?.code || ''}`}
        description={`Thay đổi giá tiền, số suất, hạn mức AI và nhãn ưu đãi của gói ${pendingSave?.name || ''} sẽ áp dụng ngay lập tức cho bảng giá trang chủ và thanh toán.`}
        confirmText="Lưu thay đổi"
        loading={saving}
        onConfirm={() => void confirmSavePlan()}
        onCancel={() => setPendingSave(null)}
      />
    </div>
  );
}
