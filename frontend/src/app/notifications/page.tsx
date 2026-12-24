'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bell, CheckCheck, Trash2 } from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import RoleGuard from '@/components/RoleGuard';
import {
  formatRelativeTimeVi,
  getNotifStyle,
  type NotificationItem,
} from '@/components/NotificationBell';
import { useToast } from '@/components/ui/ToastProvider';
import { PageSkeleton } from '@/components/ui/Skeleton';
import EmptyState from '@/components/ui/EmptyState';

function NotificationsPageContent() {
  const { user, loading: authLoading } = useAuth();
  const toast = useToast();
  const router = useRouter();

  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [filter, setFilter] = useState<'ALL' | 'UNREAD'>('ALL');
  const [loading, setLoading] = useState(true);

  const loadAll = useCallback(async () => {
    if (!user) return;
    try {
      const qs = filter === 'UNREAD' ? '?limit=100&unread_only=true' : '?limit=100';
      const res = await apiFetch<{ notifications: NotificationItem[]; unread_count: number }>(
        `/api/notifications${qs}`
      );
      setItems(res.notifications || []);
      setUnreadCount(Number(res.unread_count || 0));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải danh sách thông báo.');
    } finally {
      setLoading(false);
    }
  }, [user, filter, toast]);

  useEffect(() => {
    if (!authLoading) {
      if (user) {
        void loadAll();
      } else {
        setLoading(false);
      }
    }
  }, [authLoading, user, loadAll]);

  async function handleReadAll() {
    try {
      await apiFetch('/api/notifications/read-all', { method: 'PATCH' });
      toast.success('Đã đánh dấu tất cả thông báo là đã đọc.');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể cập nhật.');
    }
  }

  async function handleOpen(item: NotificationItem) {
    if (!item.is_read) {
      try {
        await apiFetch(`/api/notifications/${item.id}/read`, { method: 'PATCH' });
      } catch {
        // ignore
      }
    }
    if (item.link_url) {
      router.push(item.link_url);
    } else {
      await loadAll();
    }
  }

  async function handleDelete(id: number) {
    try {
      await apiFetch(`/api/notifications/${id}`, { method: 'DELETE' });
      setItems((prev) => prev.filter((x) => x.id !== id));
      toast.success('Đã xóa thông báo.');
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể xóa thông báo.');
    }
  }

  if (authLoading || loading) return <PageSkeleton />;

  if (!user) {
    return (
      <main className="mx-auto max-w-xl px-4 py-16">
        <EmptyState
          icon={Bell}
          title="Đăng nhập để xem Thông báo"
          description="Nhận cập nhật tức thì về kết quả luyện thi, điểm XP, hợp đồng cố vấn và thông báo từ nhà trường."
          actionLabel="Đăng nhập ngay"
          actionHref="/auth"
        />
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold text-slate-900">
            <Bell className="h-6 w-6 text-indigo-600" />
            Trung tâm Thông báo
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Bạn có <strong className="text-indigo-700">{unreadCount}</strong> thông báo chưa đọc.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-white p-1 text-xs font-bold ring-1 ring-slate-200">
            <button
              type="button"
              onClick={() => setFilter('ALL')}
              className={`rounded-lg px-3 py-1.5 ${
                filter === 'ALL' ? 'bg-indigo-600 text-white' : 'text-slate-600'
              }`}
            >
              Tất cả
            </button>
            <button
              type="button"
              onClick={() => setFilter('UNREAD')}
              className={`rounded-lg px-3 py-1.5 ${
                filter === 'UNREAD' ? 'bg-indigo-600 text-white' : 'text-slate-600'
              }`}
            >
              Chưa đọc ({unreadCount})
            </button>
          </div>

          {unreadCount > 0 && (
            <button
              type="button"
              onClick={() => void handleReadAll()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-50 px-3.5 py-2 text-xs font-extrabold text-indigo-700 hover:bg-indigo-100"
            >
              <CheckCheck className="h-4 w-4" /> Đánh dấu tất cả đã đọc
            </button>
          )}
        </div>
      </div>

      <section className="kio-card overflow-hidden">
        {items.length === 0 ? (
          <div className="py-16 text-center text-sm text-slate-500">
            {filter === 'UNREAD'
              ? 'Tuyệt vời! Bạn đã đọc hết tất cả thông báo.'
              : 'Chưa có thông báo nào.'}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {items.map((item) => {
              const st = getNotifStyle(item.type);
              const Icon = st.icon;
              return (
                <div
                  key={item.id}
                  className={`flex items-start gap-3.5 p-4 transition hover:bg-slate-50 sm:p-5 ${
                    !item.is_read ? 'bg-indigo-50/35' : ''
                  }`}
                >
                  <div
                    className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${st.cls}`}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleOpen(item)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`text-sm ${
                          !item.is_read
                            ? 'font-extrabold text-slate-900'
                            : 'font-semibold text-slate-700'
                        }`}
                      >
                        {item.title}
                      </span>
                      {!item.is_read && (
                        <span className="h-2 w-2 rounded-full bg-indigo-600" />
                      )}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">{item.body}</p>
                    <div className="mt-1.5 text-[11px] font-semibold text-slate-400">
                      {formatRelativeTimeVi(item.created_at)}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(item.id)}
                    className="shrink-0 rounded-xl p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    title="Xóa thông báo"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}

export default function NotificationsPage() {
  return (
    <RoleGuard>
      <NotificationsPageContent />
    </RoleGuard>
  );
}
