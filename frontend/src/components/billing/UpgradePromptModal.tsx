'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Crown, HeartHandshake, Send, Sparkles, Users, X } from 'lucide-react';
import { apiFetch, ApiError } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/ToastProvider';

interface UpgradePromptModalProps {
  open: boolean;
  title?: string;
  description?: string;
  suggestedPlanCode?: 'PLUS' | 'PRO' | 'COMBO_PLUS_5' | 'COMBO_PRO_5';
  onClose: () => void;
}

export default function UpgradePromptModal({
  open,
  title = 'Mở khóa toàn bộ sức mạnh học tập KIOSTUDY',
  description = 'Nâng cấp gói Plus cá nhân hoặc tham gia Combo Nhóm 5 tài khoản để nhận tới 50–100 lượt AI/ngày, mở khóa toàn bộ kho đề GDPT 2018 và tủ đồ Avatar độc quyền.',
  suggestedPlanCode = 'PLUS',
  onClose,
}: UpgradePromptModalProps) {
  const { user } = useAuth();
  const toast = useToast();
  const [linkedParents, setLinkedParents] = useState<Array<{ id: number; full_name: string }>>([]);
  const [sendingParentReq, setSendingParentReq] = useState(false);

  useEffect(() => {
    if (!open || user?.role !== 'STUDENT') return;
    apiFetch<{ linked_parents?: Array<{ id: number; full_name: string }> }>('/api/billing/overview')
      .then((res) => setLinkedParents(res.linked_parents || []))
      .catch(() => setLinkedParents([]));
  }, [open, user?.role]);

  if (!open) return null;

  async function handleAskParent() {
    setSendingParentReq(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/billing/upgrade-requests', {
        method: 'POST',
        body: {
          plan_code: suggestedPlanCode,
          billing_cycle: 'MONTHLY',
          note: 'Con muốn nâng cấp gói để ôn luyện AI và làm thêm bộ đề chuẩn trên KIOSTUDY ạ.',
        },
      });
      toast.success(res.message);
      onClose();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể gửi đề xuất cho Phụ huynh.');
    } finally {
      setSendingParentReq(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 bg-gradient-to-r from-[#EFFBFF] via-[#FFF8E6] to-white px-6 py-5">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#1B3142] text-amber-300 shadow-sm">
              <Crown className="h-5 w-5" />
            </div>
            <div>
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-extrabold text-amber-900">
                <Sparkles className="h-3 w-3" /> ĐẶC QUYỀN PLUS &amp; COMBO 5 HS
              </span>
              <h3 className="mt-1 text-base font-extrabold text-slate-900">{title}</h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Đóng"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-6">
          <p className="text-xs leading-relaxed text-slate-600 sm:text-sm">{description}</p>

          <div className="space-y-2.5">
            <Link
              href="/billing?tab=individual"
              onClick={onClose}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-4 py-3 text-sm font-extrabold text-white shadow-sm transition hover:bg-indigo-700"
            >
              <Crown className="h-4 w-4" />
              <span>Nâng cấp Plus cá nhân</span>
            </Link>

            <Link
              href="/billing?tab=combo"
              onClick={onClose}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#3B7A14] px-4 py-3 text-sm font-extrabold text-white shadow-sm transition hover:bg-emerald-800"
            >
              <Users className="h-4 w-4" />
              <span>Mua Combo 5 người (tiết kiệm)</span>
            </Link>

            {user?.role === 'STUDENT' && linkedParents.length > 0 && (
              <button
                type="button"
                disabled={sendingParentReq}
                onClick={() => void handleAskParent()}
                className="flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-extrabold text-amber-950 transition hover:bg-amber-100 disabled:opacity-60"
              >
                <HeartHandshake className="h-4 w-4 text-amber-700" />
                <Send className="h-3.5 w-3.5 text-amber-700" />
                <span>
                  {sendingParentReq
                    ? 'Đang gửi đề xuất...'
                    : `Nhờ Phụ huynh duyệt mua (${linkedParents[0].full_name})`}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
