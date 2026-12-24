'use client';

import React, { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Award,
  BookOpen,
  BrainCircuit,
  Building2,
  ChevronDown,
  FileSignature,
  Flame,
  GraduationCap,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  MoonStar,
  Palette,
  Shield,
  Swords,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { getRoleHomePath, useAuth, type RoleCode } from '@/contexts/AuthContext';
import AvatarSvg from './AvatarSvg';
import NotificationBell from './NotificationBell';

interface NavLinkItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

function getNavLinks(role?: RoleCode): NavLinkItem[] {
  if (!role) {
    return [
      { href: '/', label: 'Trang chủ', icon: GraduationCap },
      { href: '/curriculum', label: 'Kho đề 6–12', icon: BookOpen },
      { href: '/mentors', label: 'Cố vấn', icon: Award },
      { href: '/ai-studio', label: 'AI Studio', icon: BrainCircuit },
    ];
  }

  switch (role) {
    case 'STUDENT':
      return [
        { href: '/student', label: 'Học tập', icon: LayoutDashboard },
        { href: '/student/journal', label: 'Nhật ký', icon: MoonStar },
        { href: '/curriculum', label: 'Kho đề', icon: BookOpen },
        { href: '/ai-studio', label: 'AI Studio', icon: BrainCircuit },
        { href: '/social', label: 'Học nhóm', icon: Users },
        { href: '/arena', label: 'Đấu trường', icon: Swords },
        { href: '/mentors', label: 'Cố vấn', icon: Award },
      ];
    case 'PARENT':
      return [
        { href: '/parent', label: 'Phụ huynh', icon: Users },
        { href: '/mentors', label: 'Cố vấn', icon: Award },
        { href: '/contracts', label: 'Hợp đồng', icon: FileSignature },
      ];
    case 'MENTOR':
      return [
        { href: '/mentor-portal', label: 'Cổng Cố vấn', icon: Award },
        { href: '/contracts', label: 'Hợp đồng', icon: FileSignature },
      ];
    case 'SCHOOL_ADMIN':
      return [
        { href: '/school', label: 'Nhà trường', icon: Building2 },
        { href: '/curriculum', label: 'Kho đề', icon: BookOpen },
      ];
    case 'SUPER_ADMIN':
      return [
        { href: '/admin', label: 'Quản trị', icon: Shield },
        { href: '/school', label: 'Nhà trường', icon: Building2 },
        { href: '/curriculum', label: 'Kho đề', icon: BookOpen },
      ];
  }
}

export default function AppNavbar() {
  const { user, avatarItems, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  const links = getNavLinks(user?.role);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  function handleLogout() {
    logout();
    setMenuOpen(false);
    setMobileOpen(false);
    router.push('/');
  }

  return (
    <header className="no-print sticky top-0 z-40 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
        {/* Brand */}
        <Link href="/" className="flex shrink-0 items-center gap-2.5">
          <Image
            src="/logo.png"
            alt="KIOSTUDY Logo"
            width={40}
            height={40}
            className="h-10 w-10 rounded-xl bg-white p-0.5 object-contain shadow-sm ring-1 ring-slate-200"
            priority
          />
          <div className="leading-tight">
            <span className="text-base font-extrabold tracking-tight text-slate-900">
              KIOSTUDY
            </span>
            <p className="hidden text-[10px] font-semibold text-slate-500 xl:block">
              Học tập có khó, có bạn đây
            </p>
          </div>
        </Link>

        {/* Desktop Nav */}
        <nav className="hidden items-center gap-0.5 md:flex">
          {links.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === '/'
                ? pathname === '/'
                : item.href === '/student'
                  ? pathname === '/student' || pathname === '/student/avatar'
                  : pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 py-2 text-xs font-bold transition lg:px-3 ${
                  active
                    ? 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200/70'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        {/* Right Actions */}
        <div className="flex shrink-0 items-center gap-2">
          {user ? (
            <>
              {user.role === 'STUDENT' && user.student_profile && (
                <div className="hidden items-center gap-1.5 xl:flex">
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-extrabold text-amber-700 ring-1 ring-amber-200/80">
                    <Flame className="h-3.5 w-3.5 text-amber-500" />
                    {user.student_profile.streak_days}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-1 text-[11px] font-extrabold text-indigo-700 ring-1 ring-indigo-200/80">
                    <Trophy className="h-3.5 w-3.5 text-indigo-600" />
                    {user.student_profile.xp_points} XP
                  </span>
                </div>
              )}

              {/* Chuông thông báo thời gian thực */}
              <NotificationBell />

              {/* Account Dropdown */}
              <div ref={dropdownRef} className="relative">
                <button
                  type="button"
                  onClick={() => setMenuOpen((v) => !v)}
                  className="flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 py-1 pl-1 pr-2.5 transition hover:border-indigo-300 hover:bg-white"
                >
                  <AvatarSvg
                    avatarJson={user.student_profile?.avatar_json}
                    items={avatarItems}
                    size="xs"
                  />
                  <div className="hidden max-w-[110px] text-left leading-tight sm:block">
                    <div className="truncate text-xs font-bold text-slate-800">
                      {user.full_name}
                    </div>
                    <div className="truncate text-[10px] font-semibold text-indigo-600">
                      {user.role_name}
                    </div>
                  </div>
                  <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                </button>

                {menuOpen && (
                  <div className="absolute right-0 mt-2 w-56 overflow-hidden rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl">
                    <div className="border-b border-slate-100 px-3 py-2">
                      <div className="truncate text-xs font-extrabold text-slate-900">
                        {user.full_name}
                      </div>
                      <div className="truncate text-[11px] text-slate-500">{user.email}</div>
                    </div>

                    <div className="py-1">
                      <Link
                        href={getRoleHomePath(user.role)}
                        onClick={() => setMenuOpen(false)}
                        className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 hover:bg-indigo-50 hover:text-indigo-700"
                      >
                        <LayoutDashboard className="h-4 w-4" />
                        <span>Không gian làm việc</span>
                      </Link>

                      {user.role === 'STUDENT' && (
                        <Link
                          href="/student/avatar"
                          onClick={() => setMenuOpen(false)}
                          className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 hover:bg-indigo-50 hover:text-indigo-700"
                        >
                          <Palette className="h-4 w-4" />
                          <span>Tùy biến Avatar Gen Z</span>
                        </Link>
                      )}

                      <Link
                        href="/contracts"
                        onClick={() => setMenuOpen(false)}
                        className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 hover:bg-indigo-50 hover:text-indigo-700"
                      >
                        <FileSignature className="h-4 w-4" />
                        <span>Hợp đồng 3 bên</span>
                      </Link>
                    </div>

                    <div className="border-t border-slate-100 pt-1">
                      <button
                        type="button"
                        onClick={handleLogout}
                        className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50"
                      >
                        <LogOut className="h-4 w-4" />
                        <span>Đăng xuất</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="flex items-center gap-2">
              <Link
                href="/auth"
                className="hidden rounded-xl px-3 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-100 sm:inline-flex"
              >
                Đăng nhập
              </Link>
              <Link
                href="/auth?tab=register"
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-extrabold text-white shadow-sm transition hover:bg-indigo-700"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>Bắt đầu miễn phí</span>
              </Link>
            </div>
          )}

          {/* Mobile Menu Toggle */}
          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            className="inline-flex items-center justify-center rounded-xl border border-slate-200 p-2 text-slate-700 md:hidden"
            aria-label="Mở menu điều hướng"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Dropdown */}
      {mobileOpen && (
        <div className="border-t border-slate-200 bg-white px-4 py-3 md:hidden">
          <div className="space-y-1">
            {links.map((item) => {
              const Icon = item.icon;
              const active =
                item.href === '/'
                  ? pathname === '/'
                  : pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className={`flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-bold ${
                    active ? 'bg-indigo-50 text-indigo-700' : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{item.label}</span>
                </Link>
              );
            })}

            {user && (
              <button
                type="button"
                onClick={handleLogout}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-bold text-rose-600 hover:bg-rose-50"
              >
                <LogOut className="h-4 w-4" />
                <span>Đăng xuất</span>
              </button>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
