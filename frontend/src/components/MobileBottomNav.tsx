'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BookOpen, BrainCircuit, LayoutDashboard, MoonStar, Swords } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';

const MOBILE_STUDENT_TABS = [
  { href: '/student', label: 'Học tập', icon: LayoutDashboard },
  { href: '/curriculum', label: 'Kho đề', icon: BookOpen },
  { href: '/ai-studio', label: 'AI Studio', icon: BrainCircuit },
  { href: '/arena', label: 'Đấu trường', icon: Swords },
  { href: '/student/journal', label: 'Nhật ký', icon: MoonStar },
];

export default function MobileBottomNav() {
  const { user } = useAuth();
  const pathname = usePathname();

  if (!user || user.role !== 'STUDENT') return null;
  if (pathname === '/auth' || pathname.startsWith('/curriculum/exams/')) return null;

  return (
    <nav
      aria-label="Điều hướng nhanh trên di động"
      className="no-print pb-safe fixed inset-x-0 bottom-0 z-40 border-t-2 border-[#DFF1FA] bg-white/95 px-2 pt-1.5 shadow-[0_-8px_24px_-8px_rgba(27,42,30,0.12)] backdrop-blur-xl md:hidden"
    >
      <div className="mx-auto grid max-w-md grid-cols-5 gap-1">
        {MOBILE_STUDENT_TABS.map((item) => {
          const Icon = item.icon;
          const active =
            item.href === '/student'
              ? pathname === '/student' || pathname === '/student/avatar'
              : pathname === item.href || pathname.startsWith(`${item.href}/`);

          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex flex-col items-center justify-center gap-0.5 rounded-2xl py-1.5 text-[10px] font-extrabold transition ${
                active
                  ? 'bg-[#EAF8DF] text-[#356F12] ring-1 ring-[#C9EAA9]'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Icon
                className={`h-[18px] w-[18px] transition-transform ${
                  active ? 'scale-105 text-[#3B7A14]' : 'text-slate-400'
                }`}
              />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
