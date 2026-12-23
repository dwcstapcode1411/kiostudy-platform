'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Crown, PlusCircle, Save, Trash2 } from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import { type AvatarItem } from '@/contexts/AuthContext';
import { AvatarItemThumbnail } from '@/components/AvatarSvg';
import { useToast } from '@/components/ui/ToastProvider';
import ConfirmModal from '@/components/ui/ConfirmModal';

export default function AdminAvatarTab() {
  const toast = useToast();
  const [items, setItems] = useState<AvatarItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [edits, setEdits] = useState<
    Record<number, { name: string; unlock_xp: number; is_premium: boolean }>
  >({});

  const [newSlot, setNewSlot] = useState<AvatarItem['slot']>('ACCESSORY');
  const [newName, setNewName] = useState('');
  const [newXp, setNewXp] = useState(150);
  const [newPremium, setNewPremium] = useState(false);
  const [newSvg, setNewSvg] = useState('<circle cx="60" cy="60" r="14" fill="#F59E0B" />');

  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    confirmText: string;
    variant: 'primary' | 'danger';
    run: () => Promise<void>;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const loadItems = useCallback(async () => {
    try {
      const res = await apiFetch<{ items: AvatarItem[] }>('/api/admin/avatar-items');
      const list = res.items || [];
      setItems(list);
      const map: typeof edits = {};
      for (const it of list) {
        map[it.id] = {
          name: it.name,
          unlock_xp: Number(it.unlock_xp),
          is_premium: Boolean(it.is_premium),
        };
      }
      setEdits(map);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải cửa hàng Avatar.');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  async function executeConfirm() {
    if (!confirmState) return;
    setBusy(true);
    try {
      await confirmState.run();
      setConfirmState(null);
      await loadItems();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Thao tác không thành công.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateItem(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch<{ message: string }>('/api/admin/avatar-items', {
        method: 'POST',
        body: {
          slot: newSlot,
          name: newName.trim(),
          unlock_xp: Number(newXp),
          is_premium: newPremium,
          svg_code: newSvg.trim(),
        },
      });
      setNewName('');
      toast.success(res.message);
      await loadItems();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể thêm vật phẩm Avatar.');
    }
  }

  if (loading) {
    return <div className="py-12 text-center text-sm text-slate-500">Đang tải cửa hàng Avatar...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((item) => {
          const ed = edits[item.id];
          if (!ed) return null;
          return (
            <div
              key={item.id}
              className="flex flex-col justify-between space-y-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm"
            >
              <div className="flex items-center gap-3">
                <AvatarItemThumbnail item={item} />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-600">
                    #{item.id} · {item.slot}
                  </span>
                  <input
                    type="text"
                    value={ed.name}
                    onChange={(e) =>
                      setEdits((prev) => ({ ...prev, [item.id]: { ...prev[item.id], name: e.target.value } }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-2 py-1 text-xs font-extrabold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 items-center gap-2">
                <div>
                  <label className="mb-0.5 block text-[10px] font-bold text-slate-500">
                    Giá mua (XP)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={10}
                    value={ed.unlock_xp}
                    onChange={(e) =>
                      setEdits((prev) => ({
                        ...prev,
                        [item.id]: { ...prev[item.id], unlock_xp: Number(e.target.value) },
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-extrabold text-amber-800"
                  />
                </div>
                <label className="mt-4 flex cursor-pointer items-center gap-1.5 text-xs font-bold text-indigo-700">
                  <input
                    type="checkbox"
                    checked={ed.is_premium}
                    onChange={(e) =>
                      setEdits((prev) => ({
                        ...prev,
                        [item.id]: { ...prev[item.id], is_premium: e.target.checked },
                      }))
                    }
                    className="h-4 w-4 accent-indigo-600"
                  />
                  <Crown className="h-3.5 w-3.5" /> Plus/Pro
                </label>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                <button
                  type="button"
                  onClick={() =>
                    setConfirmState({
                      title: `Xóa vật phẩm "${item.name}"`,
                      description: 'Vật phẩm sẽ bị xóa khỏi cửa hàng Avatar.',
                      confirmText: 'Xóa vật phẩm',
                      variant: 'danger',
                      run: async () => {
                        await apiFetch(`/api/admin/avatar-items/${item.id}`, { method: 'DELETE' });
                        toast.success(`Đã xóa "${item.name}".`);
                      },
                    })
                  }
                  className="rounded-xl bg-rose-50 p-2 text-rose-600 hover:bg-rose-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setConfirmState({
                      title: `Lưu vật phẩm "${ed.name}"`,
                      description: `Cập nhật giá ${ed.unlock_xp} XP (${ed.is_premium ? 'Yêu cầu Plus/Pro' : 'Mọi gói'}) ngay lập tức trên cửa hàng Avatar?`,
                      confirmText: 'Lưu cập nhật',
                      variant: 'primary',
                      run: async () => {
                        const res = await apiFetch<{ message: string }>(
                          `/api/admin/avatar-items/${item.id}`,
                          {
                            method: 'PUT',
                            body: {
                              name: ed.name.trim(),
                              unlock_xp: Number(ed.unlock_xp),
                              is_premium: ed.is_premium,
                            },
                          }
                        );
                        toast.success(res.message);
                      },
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-extrabold text-white hover:bg-indigo-700"
                >
                  <Save className="h-3.5 w-3.5" /> Lưu
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Add Avatar Item */}
      <form
        onSubmit={(e) => void handleCreateItem(e)}
        className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm"
      >
        <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
          <PlusCircle className="h-4 w-4 text-emerald-600" /> Thêm vật phẩm Avatar mới
        </h3>
        <div className="grid gap-3 sm:grid-cols-4">
          <select
            value={newSlot}
            onChange={(e) => setNewSlot(e.target.value as AvatarItem['slot'])}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
          >
            <option value="HAIR">HAIR (Kiểu tóc)</option>
            <option value="FACE">FACE (Biểu cảm)</option>
            <option value="OUTFIT">OUTFIT (Trang phục)</option>
            <option value="ACCESSORY">ACCESSORY (Phụ kiện)</option>
            <option value="FRAME">FRAME (Khung danh hiệu)</option>
          </select>
          <input
            type="text"
            required
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Tên vật phẩm..."
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
          />
          <input
            type="number"
            min={0}
            value={newXp}
            onChange={(e) => setNewXp(Number(e.target.value))}
            placeholder="Giá XP"
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
          />
          <label className="flex items-center gap-2 text-xs font-bold text-indigo-700">
            <input
              type="checkbox"
              checked={newPremium}
              onChange={(e) => setNewPremium(e.target.checked)}
              className="h-4 w-4 accent-indigo-600"
            />
            <span>Dành cho Plus/Pro</span>
          </label>
        </div>
        <textarea
          rows={2}
          required
          value={newSvg}
          onChange={(e) => setNewSvg(e.target.value)}
          placeholder="Mã SVG layer (viewBox 0 0 120 120)..."
          className="w-full rounded-xl border border-slate-200 p-2.5 font-mono text-xs"
        />
        <button
          type="submit"
          className="rounded-xl bg-emerald-600 px-5 py-2 text-xs font-extrabold text-white hover:bg-emerald-700"
        >
          Thêm vào cửa hàng
        </button>
      </form>

      <ConfirmModal
        open={Boolean(confirmState)}
        title={confirmState?.title || ''}
        description={confirmState?.description || ''}
        confirmText={confirmState?.confirmText || 'Xác nhận'}
        variant={confirmState?.variant || 'primary'}
        loading={busy}
        onConfirm={() => void executeConfirm()}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
}
