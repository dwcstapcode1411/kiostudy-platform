'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ExternalLink, Inbox, Loader2, MessageSquareText, Sparkles } from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import { useAuth, type AvatarConfig } from '@/contexts/AuthContext';
import AvatarSvg from '@/components/AvatarSvg';
import MultimediaChatBox, { type ChatAttachmentMeta } from '@/components/contracts/MultimediaChatBox';
import { useToast } from '@/components/ui/ToastProvider';

interface InboxConversation {
  contract_id: number;
  contract_code: string;
  channel_key: string;
  status: string;
  student_id: number;
  student_name: string;
  student_school: string | null;
  grade_level: number | null;
  avatar_json: AvatarConfig | null;
  parent_name: string;
  subject_name: string | null;
  ungraded_submissions_count: number;
  latest_message: {
    id: number;
    content_sanitized: string;
    message_type: string;
    sender_name: string;
    created_at: string;
  } | null;
}

export default function MentorInboxTab({
  onSelectForAiGrade,
}: {
  onSelectForAiGrade: (payload: {
    attachmentId: number;
    contractId: number;
    studentId: number;
    channelKey: string;
    studentName: string;
    subjectName: string | null;
    fileName: string;
  }) => void;
}) {
  const { avatarItems } = useAuth();
  const toast = useToast();

  const [conversations, setConversations] = useState<InboxConversation[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  const loadInbox = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ conversations: InboxConversation[] }>('/api/mentor/inbox');
      const list = res.conversations || [];
      setConversations(list);
      if (list.length > 0 && !selectedId) {
        setSelectedId(list[0].contract_id);
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải Hộp thư Bài tập.');
    } finally {
      setLoading(false);
    }
  }, [selectedId, toast]);

  useEffect(() => {
    void loadInbox();
  }, [loadInbox]);

  const active = conversations.find((c) => c.contract_id === selectedId) || conversations[0] || null;

  if (loading) {
    return (
      <div className="kio-card flex items-center justify-center gap-2 py-16 text-xs font-bold text-slate-500">
        <Loader2 className="h-5 w-5 animate-spin text-ocean-600" />
        Đang tải Hộp thư Bài tập...
      </div>
    );
  }

  if (conversations.length === 0) {
    return (
      <div className="kio-card p-10 text-center">
        <Inbox className="mx-auto h-10 w-10 text-slate-300" />
        <h3 className="mt-3 text-base font-extrabold text-slate-900">Chưa có hộp thư hợp đồng nào</h3>
        <p className="mt-1 text-xs text-slate-500">
          Khi bạn có Hợp đồng 3 bên với Học sinh &amp; Phụ huynh, toàn bộ bài tập giao và bài nộp sẽ
          hiển thị tập trung tại đây.
        </p>
      </div>
    );
  }

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      {/* Cột trái: Danh sách học sinh đang kèm */}
      <div className="kio-card overflow-hidden lg:col-span-4">
        <div className="border-b border-slate-100 bg-slate-50/80 px-4 py-3">
          <h3 className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
            <MessageSquareText className="h-4 w-4 text-ocean-600" />
            Học sinh đang kèm ({conversations.length})
          </h3>
        </div>
        <div className="max-h-[540px] divide-y divide-slate-100 overflow-y-auto">
          {conversations.map((c) => {
            const isActive = active?.contract_id === c.contract_id;
            return (
              <button
                key={c.contract_id}
                type="button"
                onClick={() => setSelectedId(c.contract_id)}
                className={`flex w-full items-start gap-3 p-3.5 text-left transition ${
                  isActive ? 'bg-ocean-50/80' : 'hover:bg-slate-50'
                }`}
              >
                <AvatarSvg avatarJson={c.avatar_json} items={avatarItems} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-extrabold text-slate-900">
                      {c.student_name}
                    </span>
                    {c.ungraded_submissions_count > 0 && (
                      <span className="kio-num inline-flex shrink-0 items-center gap-0.5 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-900">
                        <Sparkles className="h-2.5 w-2.5" /> {c.ungraded_submissions_count} chưa chấm
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] font-semibold text-slate-500">
                    {c.contract_code}
                    {c.subject_name ? ` • ${c.subject_name}` : ''}
                  </div>
                  {c.latest_message && (
                    <p className="mt-1 truncate text-[11px] text-slate-600">
                      {c.latest_message.sender_name}: {c.latest_message.content_sanitized}
                    </p>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Cột phải: Phòng chat bài tập đa phương tiện */}
      <div className="space-y-3 lg:col-span-8">
        {active && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
              <div>
                <div className="text-sm font-extrabold text-slate-900">
                  {active.student_name}{' '}
                  <span className="text-xs font-semibold text-slate-500">
                    ({active.contract_code})
                  </span>
                </div>
                <div className="text-xs text-slate-500">
                  Phụ huynh: {active.parent_name}
                  {active.subject_name ? ` • Môn: ${active.subject_name}` : ''}
                </div>
              </div>
              <Link
                href={`/contracts/${active.contract_id}`}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-extrabold text-slate-700 hover:bg-slate-100"
              >
                Mở Hợp đồng <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            </div>

            <MultimediaChatBox
              key={active.channel_key}
              channelKey={active.channel_key}
              receiverId={active.student_id}
              onTriggerAiGrade={(att: ChatAttachmentMeta) =>
                onSelectForAiGrade({
                  attachmentId: att.id,
                  contractId: active.contract_id,
                  studentId: active.student_id,
                  channelKey: active.channel_key,
                  studentName: active.student_name,
                  subjectName: active.subject_name,
                  fileName: att.file_name,
                })
              }
            />
          </>
        )}
      </div>
    </div>
  );
}
