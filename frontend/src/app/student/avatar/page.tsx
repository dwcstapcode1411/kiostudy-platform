'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, Lock, Palette, Save, Sparkles, Trophy } from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import { useAuth, type AvatarConfig, type AvatarItem } from '@/contexts/AuthContext';
import AvatarSvg, { AvatarItemThumbnail } from '@/components/AvatarSvg';
import { useToast } from '@/components/ui/ToastProvider';
import { PageSkeleton } from '@/components/ui/Skeleton';
import EmptyState from '@/components/ui/EmptyState';

type SlotKey = 'HAIR' | 'FACE' | 'OUTFIT' | 'ACCESSORY' | 'FRAME';

const SLOTS: Array<{ slot: SlotKey; field: keyof AvatarConfig; label: string }> = [
  { slot: 'HAIR', field: 'hair', label: 'Kiểu tóc' },
  { slot: 'FACE', field: 'face', label: 'Biểu cảm' },
  { slot: 'OUTFIT', field: 'outfit', label: 'Trang phục' },
  { slot: 'ACCESSORY', field: 'accessory', label: 'Phụ kiện' },
  { slot: 'FRAME', field: 'frame', label: 'Khung danh hiệu' },
];

export default function AvatarCustomizerPage() {
  const { user, loading: authLoading, refreshUser } = useAuth();
  const toast = useToast();

  const [items, setItems] = useState<AvatarItem[]>([]);
  const [xpPoints, setXpPoints] = useState(0);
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

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      setLoading(false);
      return;
    }

    async function loadItems() {
      try {
        const res = await apiFetch<{
          xp_points: number;
          current_avatar: AvatarConfig | null;
          items: AvatarItem[];
        }>('/api/users/avatar-items');
        setItems(res.items || []);
        setXpPoints(res.xp_points || 0);
        if (res.current_avatar) {
          setDraft((prev) => ({ ...prev, ...res.current_avatar }));
        }
      } catch (err) {
        toast.error(err instanceof ApiError ? err.message : 'Không thể tải tủ đồ Avatar.');
      } finally {
        setLoading(false);
      }
    }
    void loadItems();
  }, [user, authLoading, toast]);

  function handleSelectItem(field: keyof AvatarConfig, itemId: number) {
    setDraft((prev) => ({ ...prev, [field]: itemId }));
    setPreviewPulse(true);
    setTimeout(() => setPreviewPulse(false), 260);
  }

  async function handleSave() {
    setSaving(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/users/avatar', {
        method: 'PUT',
        body: draft,
      });
      await refreshUser();
      toast.success(res.message || 'Đã lưu ảnh đại diện mới!');
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể lưu Avatar lúc này.');
    } finally {
      setSaving(false);
    }
  }

  if (authLoading || loading) {
    return <PageSkeleton />;
  }

  if (!user) {
    return (
      <main className="mx-auto max-w-xl px-4 py-16">
        <EmptyState
          icon={Palette}
          title="Đăng nhập để tùy biến Avatar Gen Z"
          description="Mở khóa kiểu tóc, trang phục, phụ kiện và khung danh hiệu bằng điểm XP tích lũy khi học tập."
          actionLabel="Đăng nhập ngay"
          actionHref="/auth"
        />
      </main>
    );
  }

  const activeSlotMeta = SLOTS.find((s) => s.slot === activeSlot)!;
  const slotItems = items.filter((item) => item.slot === activeSlot);

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href="/student"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Quay lại Bảng điều khiển
          </Link>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-extrabold text-slate-900">
            <Palette className="h-6 w-6 text-indigo-600" />
            Tùy biến Avatar Gen Z
          </h1>
        </div>

        <div className="inline-flex items-center gap-2 rounded-full bg-amber-100 px-4 py-2 text-xs font-extrabold text-amber-900 ring-1 ring-amber-200">
          <Trophy className="h-4 w-4 text-amber-600" />
          <span>Điểm XP hiện có: {xpPoints} XP</span>
        </div>
      </div>

      <div className="grid gap-8 lg:grid-cols-12">
        {/* Live Preview */}
        <div className="flex flex-col items-center justify-between rounded-3xl border border-slate-200 bg-white p-8 shadow-sm lg:col-span-4">
          <div className="text-center">
            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-3 py-1 text-xs font-bold text-indigo-700">
              <Sparkles className="h-3.5 w-3.5" /> Xem trước trực tiếp
            </span>
            <div
              className={`mt-6 flex justify-center transition-transform duration-300 ${
                previewPulse ? 'scale-105' : 'scale-100'
              }`}
            >
              <AvatarSvg avatarJson={draft} items={items} size="xl" />
            </div>
            <h2 className="mt-5 text-lg font-extrabold text-slate-900">{user.full_name}</h2>
            <p className="mt-1 text-xs text-slate-500">
              Thay đổi sẽ tự động cập nhật ngay trên thanh điều hướng và phòng học nhóm.
            </p>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="mt-8 flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-5 py-3.5 text-sm font-extrabold text-white shadow-md transition hover:bg-indigo-700 disabled:opacity-60"
          >
            <Save className="h-4 w-4" />
            <span>{saving ? 'Đang lưu...' : 'Lưu Avatar'}</span>
          </button>
        </div>

        {/* Slot Tabs & Items */}
        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-8">
          <div className="flex flex-wrap gap-2 border-b border-slate-100 pb-4">
            {SLOTS.map((s) => (
              <button
                key={s.slot}
                type="button"
                onClick={() => setActiveSlot(s.slot)}
                className={`rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
                  activeSlot === s.slot
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          <div className="mt-5 grid gap-4 sm:grid-cols-2 md:grid-cols-3">
            {slotItems.map((item) => {
              const selected = draft[activeSlotMeta.field] === item.id;
              const unlocked = item.unlocked !== false;

              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={!unlocked}
                  onClick={() => handleSelectItem(activeSlotMeta.field, item.id)}
                  className={`relative flex flex-col items-center rounded-2xl border p-4 text-center transition ${
                    selected
                      ? 'border-indigo-600 bg-indigo-50/70 ring-2 ring-indigo-600/20'
                      : unlocked
                        ? 'border-slate-200 bg-slate-50/70 hover:-translate-y-0.5 hover:border-indigo-300 hover:bg-white'
                        : 'cursor-not-allowed border-slate-200 bg-slate-100/70 opacity-65'
                  }`}
                >
                  {selected && (
                    <CheckCircle2 className="absolute right-3 top-3 h-4 w-4 text-indigo-600" />
                  )}
                  {!unlocked && (
                    <Lock className="absolute right-3 top-3 h-4 w-4 text-slate-400" />
                  )}

                  <AvatarItemThumbnail item={item} />

                  <div className="mt-3 text-xs font-extrabold text-slate-900">{item.name}</div>
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        unlocked
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {item.unlock_xp === 0 ? 'Mở sẵn' : `${item.unlock_xp} XP`}
                    </span>
                    {Boolean(item.is_premium) && (
                      <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-700">
                        Plus/Pro
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </main>
  );
}
