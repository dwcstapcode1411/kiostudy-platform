'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { BellRing, Megaphone, Send, Users } from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import { useToast } from '@/components/ui/ToastProvider';
import ConfirmModal from '@/components/ui/ConfirmModal';

interface BroadcastHistoryRow {
  batch_id: number;
  title: string;
  body: string;
  type: string;
  link_url: string | null;
  sent_at: string;
  recipient_count: number;
  read_count: number;
  sender_name: string;
}

interface SimpleUser {
  id: number;
  full_name: string;
  email: string;
  role_code: string;
}

export default function AdminNotificationsTab() {
  const toast = useToast();
  const [history, setHistory] = useState<BroadcastHistoryRow[]>([]);
  const [users, setUsers] = useState<SimpleUser[]>([]);
  const [loading, setLoading] = useState(true);

  const [targetScope, setTargetScope] = useState<'ALL' | 'ROLE' | 'USER'>('ALL');
  const [targetRole, setTargetRole] = useState<'STUDENT' | 'PARENT' | 'MENTOR' | 'SCHOOL_ADMIN'>('STUDENT');
  const [targetUserId, setTargetUserId] = useState('');
  const [type, setType] = useState<'ANNOUNCEMENT' | 'SYSTEM' | 'EXAM' | 'XP' | 'CONTRACT'>('ANNOUNCEMENT');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [linkUrl, setLinkUrl] = useState('');

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [sending, setSending] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [hRes, uRes] = await Promise.all([
        apiFetch<{ history: BroadcastHistoryRow[] }>('/api/admin/notifications/history'),
        apiFetch<{ users: SimpleUser[] }>('/api/admin/users'),
      ]);
      setHistory(hRes.history || []);
      setUsers(uRes.users || []);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải lịch sử thông báo.');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function executeBroadcast() {
    setSending(true);
    try {
      const res = await apiFetch<{ message: string; recipient_count: number }>(
        '/api/admin/notifications/broadcast',
        {
          method: 'POST',
          body: {
            target_scope: targetScope,
            target_role: targetScope === 'ROLE' ? targetRole : undefined,
            target_user_id: targetScope === 'USER' ? Number(targetUserId) : undefined,
            type,
            title: title.trim(),
            body: body.trim(),
            link_url: linkUrl.trim() || null,
          },
        }
      );
      toast.success(res.message);
      setTitle('');
      setBody('');
      setLinkUrl('');
      setConfirmOpen(false);
      await loadData();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể phát thông báo.');
    } finally {
      setSending(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (title.trim().length < 2 || body.trim().length < 2) {
      toast.error('Vui lòng nhập đầy đủ tiêu đề và nội dung thông báo.');
      return;
    }
    if (targetScope === 'USER' && !targetUserId) {
      toast.error('Vui lòng chọn người dùng nhận thông báo.');
      return;
    }
    setConfirmOpen(true);
  }

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Compose Broadcast */}
      <form
        onSubmit={handleSubmit}
        className="h-fit space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-5"
      >
        <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
          <Megaphone className="h-5 w-5 text-amber-500" />
          Soạn &amp; Phát Thông báo Hệ thống
        </h2>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Đối tượng nhận</label>
            <select
              value={targetScope}
              onChange={(e) => setTargetScope(e.target.value as 'ALL' | 'ROLE' | 'USER')}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
            >
              <option value="ALL">Toàn bộ hệ thống</option>
              <option value="ROLE">Theo vai trò</option>
              <option value="USER">1 người dùng cụ thể</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Loại thông báo</label>
            <select
              value={type}
              onChange={(e) =>
                setType(e.target.value as 'ANNOUNCEMENT' | 'SYSTEM' | 'EXAM' | 'XP' | 'CONTRACT')
              }
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
            >
              <option value="ANNOUNCEMENT">Thông báo chung</option>
              <option value="SYSTEM">Hệ thống</option>
              <option value="EXAM">Học liệu &amp; Đề thi</option>
              <option value="XP">Sự kiện XP / Quà tặng</option>
              <option value="CONTRACT">Cố vấn &amp; Hợp đồng</option>
            </select>
          </div>
        </div>

        {targetScope === 'ROLE' && (
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Chọn nhóm vai trò</label>
            <select
              value={targetRole}
              onChange={(e) =>
                setTargetRole(
                  e.target.value as 'STUDENT' | 'PARENT' | 'MENTOR' | 'SCHOOL_ADMIN'
                )
              }
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
            >
              <option value="STUDENT">Tất cả Học sinh</option>
              <option value="PARENT">Tất cả Phụ huynh</option>
              <option value="MENTOR">Tất cả Cố vấn</option>
              <option value="SCHOOL_ADMIN">Tất cả Nhà trường</option>
            </select>
          </div>
        )}

        {targetScope === 'USER' && (
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Chọn người dùng</label>
            <select
              value={targetUserId}
              onChange={(e) => setTargetUserId(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
            >
              <option value="">-- Chọn tài khoản --</option>
              {users.map((u) => (
                <option key={u.id} value={String(u.id)}>
                  {u.full_name} ({u.email})
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label className="mb-1 block text-xs font-bold text-slate-700">Tiêu đề *</label>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="VD: Mở giải đấu Toán 10 cuối tuần này!"
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-bold text-slate-700">Nội dung thông báo *</label>
          <textarea
            rows={4}
            required
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Nhập nội dung ngắn gọn, rõ ràng gửi tới người dùng..."
            className="w-full rounded-xl border border-slate-200 p-3 text-xs"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-bold text-slate-700">
            Đường dẫn đích khi bấm vào (tùy chọn)
          </label>
          <input
            type="text"
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            placeholder="VD: /curriculum hoặc /arena"
            className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs"
          />
        </div>

        <button
          type="submit"
          className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 py-3 text-xs font-extrabold text-white shadow-sm hover:bg-indigo-700"
        >
          <Send className="h-4 w-4" /> Phát thông báo tức thì
        </button>
      </form>

      {/* Broadcast History */}
      <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-7">
        <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
          <BellRing className="h-5 w-5 text-indigo-600" />
          Lịch sử các đợt thông báo đã phát ({history.length})
        </h2>

        {loading ? (
          <div className="py-10 text-center text-xs text-slate-500">Đang tải lịch sử...</div>
        ) : history.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 py-10 text-center text-xs text-slate-500">
            Chưa có đợt thông báo quản trị nào được phát.
          </div>
        ) : (
          <div className="space-y-3">
            {history.map((h) => (
              <div
                key={`${h.batch_id}-${h.sent_at}`}
                className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-extrabold text-slate-900">{h.title}</span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2.5 py-0.5 text-[10px] font-extrabold text-indigo-800">
                    <Users className="h-3 w-3" /> {h.recipient_count} người nhận · Đã đọc {h.read_count}
                  </span>
                </div>
                <p className="mt-1.5 text-slate-600">{h.body}</p>
                <div className="mt-2 flex flex-wrap items-center justify-between text-[10px] font-semibold text-slate-400">
                  <span>
                    Người gửi: {h.sender_name} · Loại: {h.type}
                  </span>
                  <span>{new Date(h.sent_at).toLocaleString('vi-VN')}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <ConfirmModal
        open={confirmOpen}
        title="Xác nhận phát thông báo thời gian thực"
        description={`Thông báo "${title}" sẽ được gửi ngay lập tức tới ${
          targetScope === 'ALL'
            ? 'toàn bộ người dùng đang hoạt động'
            : targetScope === 'ROLE'
              ? `toàn bộ nhóm ${targetRole}`
              : 'người dùng đã chọn'
        }.`}
        confirmText="Phát ngay"
        loading={sending}
        onConfirm={() => void executeBroadcast()}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
