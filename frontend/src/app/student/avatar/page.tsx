'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  CheckCircle2,
  Crown,
  Palette,
  Save,
  ShoppingBag,
  Sparkles,
  Trophy,
} from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import { useAuth, type AvatarConfig, type AvatarItem } from '@/contexts/AuthContext';
import AvatarSvg, { AvatarItemThumbnail } from '@/components/AvatarSvg';
import RoleGuard from '@/components/RoleGuard';
import { useToast } from '@/components/ui/ToastProvider';
import { PageSkeleton } from '@/components/ui/Skeleton';
import ConfirmModal from '@/components/ui/ConfirmModal';

type SlotKey = 'HAIR' | 'FACE' | 'OUTFIT' | 'ACCESSORY' | 'FRAME';

const SLOTS: Array<{ slot: SlotKey; field: keyof AvatarConfig; label: string }> = [
  { slot: 'HAIR', field: 'hair', label: 'Kiểu tóc' },
  { slot: 'FACE', field: 'face', label: 'Biểu cảm' },
  { slot: 'OUTFIT', field: 'outfit', label: 'Trang phục' },
  { slot: 'ACCESSORY', field: 'accessory', label: 'Phụ kiện' },
  { slot: 'FRAME', field: 'frame', label: 'Khung danh hiệu' },
];

export default function AvatarCustomizerPage() {
  return (
    <RoleGuard allowedRoles={['STUDENT', 'SUPER_ADMIN']}>
      <AvatarCustomizerContent />
    </RoleGuard>
  );
}

function AvatarCustomizerContent() {
  const { user, refreshUser } = useAuth();
  const toast = useToast();

  const [items, setItems] = useState<AvatarItem[]>([]);
  const [xpPoints, setXpPoints] = useState(0);
  const [hasPremium, setHasPremium] = useState(false);
  const [draft, setDraft] = useState<AvatarConfig>({
    hair: 1,
    face: 3,
    outfit: 5,
    accessory: 7,
    frame: 10,
  });
  const [activeSlot, setActiveSlot] = useState<SlotKey>('HAIR');
  const [previewPulse, setPreviewPulse] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const loadItems = useCallback(async () => {
    try {
      const res = await apiFetch<{
        xp_points: number;
        current_xp?: number;
        has_premium?: boolean;
        current_avatar: AvatarConfig | null;
        items: AvatarItem[];
      }>('/api/users/avatar-items');
      setItems(res.items || []);
      setXpPoints(Number(res.current_xp ?? res.xp_points ?? 0));
      setHasPremium(Boolean(res.has_premium));
      if (res.current_avatar) {
        setDraft((prev) => ({ ...prev, ...res.current_avatar }));
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải tủ đồ Avatar.');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const itemById = useMemo(() => {
    const map = new Map<number, AvatarItem>();
    for (const it of items) map.set(it.id, it);
    return map;
  }, [items]);

  const unownedSelected = useMemo(() => {
    const chosenIds = Array.from(
      new Set(
        Object.values(draft).filter((v): v is number => typeof v === 'number' && v > 0)
      )
    );
    return chosenIds
      .map((id) => itemById.get(id))
      .filter((it): it is AvatarItem => Boolean(it && !it.owned && Number(it.unlock_xp) > 0));
  }, [draft, itemById]);

  const totalXpCost = useMemo(
    () => unownedSelected.reduce((acc, it) => acc + Number(it.unlock_xp || 0), 0),
    [unownedSelected]
  );

  const premiumBlockedItems = useMemo(() => {
    const chosenIds = Array.from(
      new Set(Object.values(draft).filter((v): v is number => typeof v === 'number' && v > 0))
    );
    return chosenIds
      .map((id) => itemById.get(id))
      .filter((it): it is AvatarItem => {
        if (!it) return false;
        const planUnlocked =
          typeof it.plan_unlocked === 'boolean'
            ? it.plan_unlocked
            : !Boolean(it.is_premium) || hasPremium;
        return !planUnlocked;
      });
  }, [draft, itemById, hasPremium]);

  const remainingXp = xpPoints - totalXpCost;
  const insufficientXp = remainingXp < 0;

  function handleSelectItem(field: keyof AvatarConfig, itemId: number) {
    setDraft((prev) => ({ ...prev, [field]: itemId }));
    setPreviewPulse(true);
    setTimeout(() => setPreviewPulse(false), 240);
  }

  async function executeSave() {
    if (saving) return;
    setSaving(true);
    try {
      const res = await apiFetch<{
        message: string;
        avatar_json: AvatarConfig;
        xp_points: number;
        xp_spent: number;
        owned_item_ids?: number[];
      }>('/api/users/avatar', {
        method: 'PUT',
        body: draft,
      });

      const ownedSet = new Set<number>(res.owned_item_ids || []);
      setXpPoints(Number(res.xp_points ?? xpPoints));
      setItems((prev) =>
        prev.map((it) =>
          ownedSet.has(it.id) || Number(it.unlock_xp) === 0 ? { ...it, owned: true } : it
        )
      );
      if (res.avatar_json) {
        setDraft((prev) => ({ ...prev, ...res.avatar_json }));
      }
      setConfirmOpen(false);
      await refreshUser();
      toast.success(res.message || 'Đã lưu Avatar vào hồ sơ!');
    } catch (err) {
      setConfirmOpen(false);
      toast.error(err instanceof ApiError ? err.message : 'Không thể lưu Avatar lúc này.');
    } finally {
      setSaving(false);
    }
  }

  function handleSaveClick() {
    if (saving) return;
    if (premiumBlockedItems.length > 0) {
      toast.error(
        `Vật phẩm "${premiumBlockedItems[0].name}" yêu cầu gói Plus/Pro để mở khóa.`
      );
      return;
    }
    if (insufficientXp) {
      toast.error(
        `Bạn còn thiếu ${Math.abs(remainingXp)} XP để mua các vật phẩm đang chọn.`
      );
      return;
    }
    if (totalXpCost > 0) {
      setConfirmOpen(true);
    } else {
      void executeSave();
    }
  }

  if (loading) {
    return <PageSkeleton />;
  }

  const activeSlotMeta = SLOTS.find((s) => s.slot === activeSlot)!;
  const slotItems = items.filter((item) => item.slot === activeSlot);

  const ctaLabel = saving
    ? 'Đang lưu...'
    : totalXpCost > 0
      ? `Mua & Lưu vào hồ sơ (-${totalXpCost} XP)`
      : 'Lưu vào hồ sơ';

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 pb-44 pt-6 sm:px-6 lg:pb-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href="/student"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Quay lại Bảng điều khiển
          </Link>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-extrabold tracking-tight text-slate-900">
            <Palette className="h-6 w-6 text-indigo-600" />
            Cửa hàng &amp; Tùy biến Avatar
          </h1>
        </div>

        <div className="kio-num inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-amber-100 to-orange-100 px-4 py-2 text-xs font-extrabold text-amber-950 shadow-sm ring-1 ring-amber-300/70">
          <Trophy className="h-4 w-4 text-amber-600" />
          <span>Điểm XP hiện có: {xpPoints.toLocaleString('vi-VN')} XP</span>
        </div>
      </div>

      <div className="grid gap-7 lg:grid-cols-12">
        {/* Live Preview Spotlight Stage — Nền trời mây & bệ cỏ tròn */}
        <div className="kio-card relative flex flex-col items-center justify-between overflow-hidden bg-gradient-to-b from-[#BCEAFF] via-[#E6F7FF] to-[#F4FCEE] p-6 sm:p-8 lg:col-span-4">
          <div className="relative w-full text-center">
            <span className="inline-flex items-center gap-1 rounded-full bg-white/95 px-3 py-1 text-xs font-extrabold text-meadow-800 shadow-sm ring-1 ring-meadow-200">
              <Sparkles className="h-3.5 w-3.5 text-[#F59E0B]" /> Sân khấu mặc thử trực tiếp
            </span>
            <div className="relative mt-6 flex flex-col items-center justify-center">
              <div
                className={`relative z-10 transition-transform duration-300 ${
                  previewPulse ? 'scale-105' : 'scale-100'
                }`}
              >
                <AvatarSvg avatarJson={draft} items={items} size="xl" />
              </div>
              <div
                aria-hidden="true"
                className="-mt-3 h-6 w-40 rounded-full bg-gradient-to-r from-[#7AC935] via-[#66B821] to-[#7AC935] shadow-md ring-2 ring-white/80"
              />
            </div>
            <h2 className="mt-4 text-lg font-extrabold text-slate-900">{user?.full_name}</h2>
            <p className="mt-1 text-xs text-slate-500">
              Món đã mua sẽ thuộc sở hữu vĩnh viễn và mặc lại hoàn toàn miễn phí (0 XP).
            </p>

            {/* Checkout Summary Box (Desktop & Tablet) */}
            {unownedSelected.length > 0 && (
              <div
                className={`kio-num mt-5 rounded-2xl border p-4 text-left text-xs ${
                  insufficientXp || premiumBlockedItems.length > 0
                    ? 'border-rose-200 bg-rose-50 text-rose-800'
                    : 'border-amber-200 bg-amber-50/90 text-amber-950'
                }`}
              >
                <div className="flex items-center justify-between font-extrabold">
                  <span className="inline-flex items-center gap-1.5">
                    <ShoppingBag className="h-3.5 w-3.5" />
                    {unownedSelected.length} món mới đang mặc thử
                  </span>
                  <span className="text-rose-600">-{totalXpCost} XP</span>
                </div>
                <ul className="mt-2 space-y-1 text-[11px] opacity-90">
                  {unownedSelected.map((it) => (
                    <li key={it.id} className="flex justify-between">
                      <span>{it.name}</span>
                      <span className="font-bold">{it.unlock_xp} XP</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-2.5 flex justify-between border-t border-current/15 pt-2 font-bold">
                  <span>XP còn lại sau khi lưu:</span>
                  <span>
                    {insufficientXp ? `Thiếu ${Math.abs(remainingXp)} XP` : `${remainingXp} XP`}
                  </span>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={saving || insufficientXp || premiumBlockedItems.length > 0}
            onClick={handleSaveClick}
            className="kio-btn-primary mt-6 hidden w-full py-3.5 text-sm lg:inline-flex"
          >
            <Save className="h-4 w-4" />
            <span>{ctaLabel}</span>
          </button>
        </div>

        {/* Slot Tabs & Items */}
        <div className="kio-card p-5 sm:p-6 lg:col-span-8">
          <div className="no-scrollbar flex gap-2 overflow-x-auto border-b border-slate-100 pb-4">
            {SLOTS.map((s) => (
              <button
                key={s.slot}
                type="button"
                onClick={() => setActiveSlot(s.slot)}
                className={`shrink-0 rounded-2xl px-4 py-2 text-xs font-extrabold transition ${
                  activeSlot === s.slot
                    ? 'bg-gradient-to-b from-[#4F9A1F] to-[#3F8417] text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-meadow-50 hover:text-meadow-800'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          <div className="mt-5 grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3">
            {slotItems.map((item) => {
              const selected = draft[activeSlotMeta.field] === item.id;
              const isFree = Number(item.unlock_xp) === 0;
              const isOwned = Boolean(item.owned) || isFree;

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectItem(activeSlotMeta.field, item.id)}
                  className={`relative flex flex-col items-center rounded-2xl border p-4 text-center transition-all duration-150 active:scale-[0.98] ${
                    selected
                      ? 'border-indigo-500 bg-indigo-50/75 shadow-kio-sm ring-2 ring-indigo-500/25'
                      : 'border-slate-200/80 bg-slate-50/60 hover:-translate-y-0.5 hover:border-indigo-300 hover:bg-white hover:shadow-kio-sm'
                  }`}
                >
                  {selected && (
                    <CheckCircle2 className="absolute right-2.5 top-2.5 h-4 w-4 text-indigo-600" />
                  )}

                  <AvatarItemThumbnail item={item} />

                  <div className="mt-3 text-xs font-extrabold text-slate-900">{item.name}</div>
                  <div className="kio-num mt-1.5 flex flex-wrap items-center justify-center gap-1">
                    {isFree ? (
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                        Miễn phí
                      </span>
                    ) : isOwned ? (
                      <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-700">
                        Đã sở hữu
                      </span>
                    ) : (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-900">
                        {item.unlock_xp} XP
                      </span>
                    )}
                    {Boolean(item.is_premium) && (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-700">
                        <Crown className="h-2.5 w-2.5" /> Plus/Pro
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Sticky Mobile Checkout Bar — xếp gọn phía trên MobileBottomNav (< md) & sát đáy (md..lg) */}
      <div
        className="fixed inset-x-0 bottom-[62px] z-30 border-t border-slate-200/90 bg-white/95 px-4 py-3 shadow-[0_-6px_24px_rgba(15,23,42,0.1)] backdrop-blur-xl md:bottom-0 lg:hidden"
      >
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
          <div className="kio-num min-w-0 text-xs">
            {totalXpCost > 0 ? (
              <>
                <div className="font-extrabold text-slate-900">
                  {unownedSelected.length} món mới ·{' '}
                  <span className="text-rose-600">-{totalXpCost} XP</span>
                </div>
                <div
                  className={`text-[11px] font-semibold ${
                    insufficientXp ? 'text-rose-600' : 'text-slate-500'
                  }`}
                >
                  {insufficientXp
                    ? `Thiếu ${Math.abs(remainingXp)} XP`
                    : `Còn lại ${remainingXp} XP`}
                </div>
              </>
            ) : (
              <>
                <div className="font-extrabold text-slate-900">Tất cả món đã sở hữu</div>
                <div className="text-[11px] text-slate-500">Không trừ thêm XP (0 XP)</div>
              </>
            )}
          </div>

          <button
            type="button"
            disabled={saving || insufficientXp || premiumBlockedItems.length > 0}
            onClick={handleSaveClick}
            className="kio-btn-primary shrink-0 px-4 py-2.5"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{ctaLabel}</span>
          </button>
        </div>
      </div>

      <ConfirmModal
        open={confirmOpen}
        title={`Xác nhận mua ${unownedSelected.length} vật phẩm Avatar`}
        description={`Hệ thống sẽ trừ trực tiếp ${totalXpCost} XP từ tài khoản của bạn (còn lại ${remainingXp} XP) và lưu các món vào tủ đồ vĩnh viễn: ${unownedSelected.map((i) => i.name).join(', ')}.`}
        confirmText={`Mua & Lưu (-${totalXpCost} XP)`}
        loading={saving}
        onConfirm={() => void executeSave()}
        onCancel={() => setConfirmOpen(false)}
      />
    </main>
  );
}
