'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowUpRight, Crown, Sparkles, Users } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';

interface PlanStatusBadgeProps {
  size?: 'sm' | 'md';
  className?: string;
  onClick?: () => void;
}

export default function PlanStatusBadge({
  size = 'sm',
  className = '',
  onClick,
}: PlanStatusBadgeProps) {
  const { user } = useAuth();
  if (!user) return null;

  const padCls =
    size === 'md'
      ? 'px-3.5 py-1.5 text-xs gap-1.5'
      : 'px-2.5 py-1 text-[11px] gap-1';

  // MENTOR -> điều hướng thẳng tới bảng giá Mentor SaaS trên /mentor-portal?tab=plans
  if (user.role === 'MENTOR') {
    const code = String(user.mentor_profile?.active_mentor_plan_code || 'MENTOR_FREE').toUpperCase();
    const isMaster = code === 'MENTOR_MASTER';
    const isPro = code === 'MENTOR_PRO';
    const label = isMaster ? 'Mentor Master' : isPro ? 'Mentor AI Pro' : 'Mentor Free';
    const styleCls = isMaster
      ? 'bg-amber-400 text-slate-950 ring-1 ring-amber-500 hover:bg-amber-300'
      : isPro
        ? 'bg-[#1B3142] text-white ring-1 ring-slate-700 hover:bg-slate-800'
        : 'bg-slate-100 text-slate-800 ring-1 ring-slate-300 hover:bg-slate-200';

    return (
      <Link
        href="/mentor-portal?tab=plans"
        onClick={onClick}
        className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full font-extrabold transition ${padCls} ${styleCls} ${className}`}
        title="Xem và nâng cấp Gói Cố vấn Mentor SaaS"
      >
        <Crown className="h-3.5 w-3.5 shrink-0" />
        <span>{label}</span>
      </Link>
    );
  }

  // PARENT -> mở thẳng Trung tâm Gói & Combo
  if (user.role === 'PARENT') {
    return (
      <Link
        href="/billing?tab=combo"
        onClick={onClick}
        className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-amber-100 font-extrabold text-amber-950 ring-1 ring-amber-300 transition hover:bg-amber-200 ${padCls} ${className}`}
        title="Quản lý gói học cho con & Combo 5 tài khoản"
      >
        <Users className="h-3.5 w-3.5 shrink-0 text-amber-700" />
        <span>Gói Phụ huynh &amp; Combo</span>
      </Link>
    );
  }

  // SCHOOL_ADMIN / SUPER_ADMIN không cần huy hiệu mua gói học sinh
  if (user.role !== 'STUDENT') return null;

  const sub = user.subscription;
  const source = sub?.source || 'PERSONAL';
  const tier = (sub?.effective_tier || 'FREE').toUpperCase();
  const planCode = (sub?.plan_code || 'FREE').toUpperCase();
  const status = (sub?.status || 'EXPIRED').toUpperCase();

  // Học sinh đang thừa hưởng qua Combo Nhóm 5 tài khoản
  if (source === 'COMBO' && (tier === 'PLUS' || tier === 'PRO')) {
    const isPro = tier === 'PRO';
    return (
      <Link
        href="/billing?tab=combo"
        onClick={onClick}
        className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full font-extrabold transition ${padCls} ${
          isPro
            ? 'bg-amber-400 text-slate-950 ring-1 ring-amber-500 hover:bg-amber-300'
            : 'bg-[#3B7A14] text-white ring-1 ring-emerald-700 hover:bg-emerald-800'
        } ${className}`}
        title={`Đang dùng quyền ${tier} từ Combo nhóm`}
      >
        <Users className="h-3.5 w-3.5 shrink-0" />
        <span>{isPro ? 'Pro (Nhóm 5)' : 'Plus (Nhóm 5)'}</span>
      </Link>
    );
  }

  // Học sinh gói Cá nhân trả phí PRO / PLUS
  if (status === 'ACTIVE' && planCode !== 'FREE' && (tier === 'PRO' || tier === 'PLUS')) {
    const isPro = tier === 'PRO';
    return (
      <Link
        href="/billing?tab=individual"
        onClick={onClick}
        className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full font-extrabold transition ${padCls} ${
          isPro
            ? 'bg-amber-400 text-slate-950 ring-1 ring-amber-500 hover:bg-amber-300'
            : 'bg-indigo-600 text-white ring-1 ring-indigo-700 hover:bg-indigo-700'
        } ${className}`}
        title="Xem quyền lợi gói hiện tại & nâng cấp"
      >
        <Crown className="h-3.5 w-3.5 shrink-0" />
        <span>{isPro ? 'Gói Pro' : 'Gói Plus'}</span>
      </Link>
    );
  }

  // Học sinh gói Miễn phí (FREE / Trial) -> Nút nổi bật nhẹ để mở trang nâng cấp
  return (
    <Link
      href="/billing?tab=individual"
      onClick={onClick}
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-[#FFF4D6] font-extrabold text-[#6B3E26] ring-1 ring-[#F59E0B] transition hover:bg-amber-200 ${padCls} ${className}`}
      title="Xem bảng giá & nâng cấp Plus / Combo 5 tài khoản"
    >
      <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-600" />
      <span>Gói Miễn phí • Nâng cấp</span>
      <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-amber-700" />
    </Link>
  );
}
