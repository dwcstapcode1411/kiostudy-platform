'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Award,
  Bell,
  BookOpen,
  BrainCircuit,
  CheckCheck,
  FileSignature,
  Megaphone,
  Sparkles,
  Trophy,
  Users,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { createNamespaceSocket, disconnectSocket } from '@/lib/socket';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/ToastProvider';

export interface NotificationItem {
  id: number;
  user_id: number;
  type: string;
  title: string;
  body: string;
  link_url: string | null;
  is_read: boolean;
  silent_in_focus?: boolean;
  created_at: string;
}

export function formatRelativeTimeVi(isoDate: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(isoDate).getTime()) / 1000));
  if (diffSec < 60) return 'Vừa xong';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} phút trước`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} giờ trước`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return `${diffDay} ngày trước`;
  return new Date(isoDate).toLocaleDateString('vi-VN');
}

export function getNotifStyle(type: string) {
  switch (type) {
    case 'ANNOUNCEMENT':
      return { icon: Megaphone, cls: 'bg-amber-100 text-amber-700' };
    case 'EXAM':
      return { icon: BookOpen, cls: 'bg-emerald-100 text-emerald-700' };
    case 'XP':
      return { icon: Trophy, cls: 'bg-yellow-100 text-yellow-700' };
    case 'CONTRACT':
      return { icon: FileSignature, cls: 'bg-indigo-100 text-indigo-700' };
    case 'MENTOR':
      return { icon: Award, cls: 'bg-sky-100 text-sky-700' };
    case 'AI':
      return { icon: BrainCircuit, cls: 'bg-violet-100 text-violet-700' };
    case 'SOCIAL':
      return { icon: Users, cls: 'bg-pink-100 text-pink-700' };
    default:
      return { icon: Sparkles, cls: 'bg-slate-100 text-slate-700' };
  }
}

export default function NotificationBell() {
  const { user, incrementSilencedNotifCount } = useAuth();
  const toast = useToast();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const focusModeRef = useRef(false);

  focusModeRef.current = Boolean(user?.focus_mode || user?.student_profile?.focus_mode);

  const loadNotifications = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiFetch<{ notifications: NotificationItem[]; unread_count: number }>(
        '/api/notifications?limit=12'
      );
      setItems(res.notifications || []);
      setUnreadCount(Number(res.unread_count || 0));
    } catch {
      // ignore transient network errors
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setItems([]);
      setUnreadCount(0);
      return;
    }

    void loadNotifications();
    const poll = setInterval(() => void loadNotifications(), 60_000);

    const socket = createNamespaceSocket('/notifications');
    socket.on('notification:new', (notif: NotificationItem) => {
      setItems((prev) => [notif, ...prev.filter((x) => x.id !== notif.id)].slice(0, 15));
      setUnreadCount((c) => c + 1);
      const isSocialOrLowPriority =
        Boolean(notif.silent_in_focus) || notif.type === 'SOCIAL' || notif.type === 'XP';
      if (focusModeRef.current && isSocialOrLowPriority) {
        incrementSilencedNotifCount();
        return;
      }
      toast.info(`${notif.title}`);
    });

    return () => {
      clearInterval(poll);
      disconnectSocket(socket);
    };
  }, [user, loadNotifications, toast, incrementSilencedNotifCount]);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  if (!user) return null;

  async function handleItemClick(item: NotificationItem) {
    setOpen(false);
    if (!item.is_read) {
      setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, is_read: true } : x)));
      setUnreadCount((c) => Math.max(0, c - 1));
      try {
        await apiFetch(`/api/notifications/${item.id}/read`, { method: 'PATCH' });
      } catch {
        // ignore
      }
    }
    if (item.link_url) {
      router.push(item.link_url);
    }
  }

  async function handleReadAll() {
    setItems((prev) => prev.map((x) => ({ ...x, is_read: true })));
    setUnreadCount(0);
    try {
      await apiFetch('/api/notifications/read-all', { method: 'PATCH' });
    } catch {
      // ignore
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          if (!open) void loadNotifications();
        }}
        className="relative flex h-9 w-9 items-center justify-center rounded-full border border-slate-200/90 bg-white text-slate-700 shadow-sm transition hover:border-indigo-300 hover:text-indigo-700 hover:shadow"
        aria-label="Thông báo"
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span className="kio-num absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-extrabold text-white shadow-sm ring-2 ring-white">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="animate-fade-in-up fixed inset-x-3 top-16 z-50 overflow-hidden rounded-3xl border border-slate-200/80 bg-white/95 shadow-2xl backdrop-blur-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-96">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <div className="text-xs font-extrabold text-slate-900">
              Thông báo {unreadCount > 0 && <span className="text-rose-600">({unreadCount} mới)</span>}
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void handleReadAll()}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:text-indigo-800"
              >
                <CheckCheck className="h-3.5 w-3.5" /> Đánh dấu tất cả đã đọc
              </button>
            )}
          </div>

          <div className="max-h-[360px] divide-y divide-slate-100 overflow-y-auto">
            {items.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                Bạn chưa có thông báo nào.
              </div>
            ) : (
              items.map((item) => {
                const st = getNotifStyle(item.type);
                const Icon = st.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void handleItemClick(item)}
                    className={`flex w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-slate-50 ${
                      !item.is_read ? 'bg-indigo-50/40' : 'bg-white'
                    }`}
                  >
                    <div className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${st.cls}`}>
                      <Icon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className={`text-xs leading-snug ${!item.is_read ? 'font-extrabold text-slate-900' : 'font-semibold text-slate-700'}`}>
                          {item.title}
                        </p>
                        {!item.is_read && (
                          <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-indigo-600" />
                        )}
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-600">{item.body}</p>
                      <span className="mt-1 block text-[10px] font-semibold text-slate-400">
                        {formatRelativeTimeVi(item.created_at)}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <div className="border-t border-slate-100 bg-slate-50 px-4 py-2.5 text-center">
            <Link
              href="/notifications"
              onClick={() => setOpen(false)}
              className="text-xs font-extrabold text-indigo-600 hover:text-indigo-800"
            >
              Xem tất cả thông báo
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
