'use client';

import React, { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Award,
  BookOpen,
  BrainCircuit,
  Building2,
  ChevronDown,
  Compass,
  FileSignature,
  Flame,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  MoonStar,
  Palette,
  Settings,
  Shield,
  Sparkles,
  Swords,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { getRoleHomePath, useAuth, type RoleCode } from '@/contexts/AuthContext';
import AvatarSvg from './AvatarSvg';
import NotificationBell from './NotificationBell';
import PlanStatusBadge from './billing/PlanStatusBadge';
import FocusModeToggle from './FocusModeToggle';

interface NavLinkItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

function getNavLinks(role?: RoleCode): NavLinkItem[] {
  if (!role) {
    return [];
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
        { href: '/community', label: 'Cộng đồng', icon: Compass },
        { href: '/mentors', label: 'Cố vấn', icon: Award },
      ];
    case 'PARENT':
      return [
        { href: '/parent', label: 'Phụ huynh', icon: Users },
        { href: '/billing/combo', label: 'Combo 5 HS', icon: Sparkles },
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
        { href: '/community', label: 'Cộng đồng', icon: Compass },
        { href: '/curriculum', label: 'Kho đề', icon: BookOpen },
      ];
    case 'SUPER_ADMIN':
      return [
        { href: '/admin', label: 'Quản trị', icon: Shield },
        { href: '/school', label: 'Nhà trường', icon: Building2 },
        { href: '/community', label: 'Cộng đồng', icon: Compass },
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
  const isAuthPage = pathname === '/auth' || Boolean(pathname?.startsWith('/auth/'));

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

  function isLinkActive(href: string) {
    if (href === '/') return pathname === '/';
    if (href === '/student') {
      return (
        pathname === '/student' ||
        pathname === '/student/avatar' ||
        pathname === '/student/settings'
      );
    }
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  return (
    <header className="no-print sticky top-0 z-40 border-b-2 border-[#DFF1FA] bg-white/90 shadow-kio-sm backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
        {/* Brand — Giữ nguyên 100% logo KIOSTUDY hiện tại, hiển thị tròn vẹn không cắt mép */}
        <Link href="/" className="group flex shrink-0 items-center gap-2.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white p-0.5 shadow-sm ring-2 ring-[#D4EBF7] transition group-hover:ring-meadow-300">
            <Image
              src="/logo.png"
              alt="KIOSTUDY Logo"
              width={40}
              height={40}
              className="h-full w-full object-contain"
              priority
            />
          </div>
          <div className="leading-tight">
            <span className="font-display text-lg font-extrabold tracking-tight text-meadow-700">
              KIOSTUDY
            </span>
            <p className="hidden text-[10px] font-semibold text-slate-500 2xl:block">
              Học tập có khó, có bạn đây
            </p>
          </div>
        </Link>

        {/* Desktop Nav Pill Container — Chỉ hiển thị khi đã đăng nhập */}
        {user && links.length > 0 && (
          <nav className="hidden items-center gap-0.5 rounded-2xl bg-[#F2FAFF] p-1 ring-1 ring-[#D4EBF7] md:flex">
            {links.map((item) => {
              const Icon = item.icon;
              const active = isLinkActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`inline-flex items-center gap-1 whitespace-nowrap rounded-xl px-2 py-1.5 text-[11px] font-bold transition-all xl:gap-1.5 xl:px-2.5 xl:text-xs ${
                    active
                      ? 'bg-[#EAF8DF] text-[#356F12] shadow-sm ring-1 ring-[#C9EAA9]'
                      : 'text-slate-600 hover:bg-white/80 hover:text-slate-900'
                  }`}
                >
                  <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-[#3B7A14]' : 'text-slate-400'}`} />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        )}

        {/* Right Actions */}
        <div className="flex shrink-0 items-center gap-2">
          {user ? (
            <>
              <PlanStatusBadge size="sm" className="hidden lg:inline-flex" />

              {user.role === 'STUDENT' && (
                <FocusModeToggle compact className="hidden sm:inline-block" />
              )}

              {user.role === 'STUDENT' && user.student_profile && (
                <div className="hidden items-center gap-1.5 xl:flex">
                  <span
                    className="kio-num inline-flex items-center gap-1 rounded-full bg-[#FFF4D6] px-2.5 py-1 text-[11px] font-extrabold text-[#8A5634] ring-1 ring-[#FDE09B]"
                    title="Chuỗi ngày học liên tiếp"
                  >
                    <Flame className="h-3.5 w-3.5 text-[#F59E0B]" />
                    {user.student_profile.streak_days}
                  </span>
                  <span
                    className="kio-num inline-flex items-center gap-1 rounded-full bg-[#FDF6EC] px-2.5 py-1 text-[11px] font-extrabold text-[#6B3E26] ring-1 ring-[#EFC68E]"
                    title="Điểm kinh nghiệm tích lũy"
                  >
                    <Trophy className="h-3.5 w-3.5 text-[#D97706]" />
                    {user.student_profile.xp_points.toLocaleString('vi-VN')} XP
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
                  className="flex items-center gap-2 rounded-full border border-slate-200/90 bg-white py-1 pl-1 pr-2.5 shadow-sm transition hover:border-indigo-300 hover:shadow"
                >
                  <AvatarSvg
                    avatarJson={user.student_profile?.avatar_json}
                    items={avatarItems}
                    size="xs"
                  />
                  <div className="hidden max-w-[104px] text-left leading-tight sm:block">
                    <div className="truncate text-xs font-extrabold text-slate-900">
                      {user.full_name}
                    </div>
                    <div className="truncate text-[10px] font-bold text-indigo-600">
                      {user.role_name}
                    </div>
                  </div>
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-slate-400 transition-transform ${
                      menuOpen ? 'rotate-180 text-indigo-600' : ''
                    }`}
                  />
                </button>

                {menuOpen && (
                  <div className="animate-fade-in-up absolute right-0 mt-2 w-60 overflow-hidden rounded-3xl border border-slate-200/80 bg-white/95 p-1.5 shadow-2xl backdrop-blur-xl">
                    <div className="border-b border-slate-100 px-3 py-2.5">
                      <div className="truncate text-xs font-extrabold text-slate-900">
                        {user.full_name}
                      </div>
                      <div className="truncate text-[11px] text-slate-500">{user.email}</div>
                      <div className="mt-2">
                        <PlanStatusBadge size="sm" onClick={() => setMenuOpen(false)} />
                      </div>
                    </div>

                    <div className="space-y-0.5 py-1">
                      <Link
                        href={getRoleHomePath(user.role)}
                        onClick={() => setMenuOpen(false)}
                        className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 transition hover:bg-indigo-50 hover:text-indigo-700"
                      >
                        <LayoutDashboard className="h-4 w-4 text-indigo-500" />
                        <span>Không gian làm việc</span>
                      </Link>

                      {user.role === 'STUDENT' && (
                        <>
                          <Link
                            href="/student/avatar"
                            onClick={() => setMenuOpen(false)}
                            className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 transition hover:bg-indigo-50 hover:text-indigo-700"
                          >
                            <Palette className="h-4 w-4 text-amber-500" />
                            <span>Tủ đồ Avatar Gen Z</span>
                          </Link>
                          <Link
                            href="/student/journal"
                            onClick={() => setMenuOpen(false)}
                            className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 transition hover:bg-indigo-50 hover:text-indigo-700"
                          >
                            <MoonStar className="h-4 w-4 text-indigo-600" />
                            <span>Nhật ký trưởng thành</span>
                          </Link>
                          <Link
                            href="/student/settings"
                            onClick={() => setMenuOpen(false)}
                            className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 transition hover:bg-indigo-50 hover:text-indigo-700"
                          >
                            <Settings className="h-4 w-4 text-meadow-700" />
                            <span>Hồ sơ, Trường học &amp; Riêng tư</span>
                          </Link>
                        </>
                      )}

                      {(user.role === 'STUDENT' || user.role === 'PARENT') && (
                        <Link
                          href="/billing"
                          onClick={() => setMenuOpen(false)}
                          className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 transition hover:bg-indigo-50 hover:text-indigo-700"
                        >
                          <Sparkles className="h-4 w-4 text-amber-500" />
                          <span>Trung tâm Gói &amp; Combo 5 HS</span>
                        </Link>
                      )}

                      <Link
                        href="/contracts"
                        onClick={() => setMenuOpen(false)}
                        className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 transition hover:bg-indigo-50 hover:text-indigo-700"
                      >
                        <FileSignature className="h-4 w-4 text-emerald-600" />
                        <span>Hợp đồng 3 bên</span>
                      </Link>
                    </div>

                    <div className="border-t border-slate-100 pt-1">
                      <button
                        type="button"
                        onClick={handleLogout}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-bold text-rose-600 transition hover:bg-rose-50"
                      >
                        <LogOut className="h-4 w-4" />
                        <span>Đăng xuất</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : isAuthPage ? (
            <Link href="/" className="kio-btn-secondary min-h-[38px] px-3.5 py-1.5 text-xs">
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Trang chủ</span>
            </Link>
          ) : (
            <div className="flex items-center gap-1.5 sm:gap-2">
              <Link
                href="/auth"
                className="inline-flex min-h-[38px] items-center rounded-xl px-2.5 py-2 text-xs font-bold text-slate-700 transition hover:bg-meadow-50 hover:text-meadow-800 sm:px-3.5"
              >
                Đăng nhập
              </Link>
              <Link href="/auth?tab=register" className="kio-btn-primary min-h-[38px] px-3.5 py-2 text-xs sm:px-4">
                <LogIn className="h-3.5 w-3.5" />
                <span className="sm:hidden">Bắt đầu</span>
                <span className="hidden sm:inline">Bắt đầu miễn phí</span>
              </Link>
            </div>
          )}

          {/* Mobile Menu Toggle — Chỉ hiển thị khi đã đăng nhập */}
          {user && links.length > 0 && (
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white p-2 text-slate-700 shadow-sm md:hidden"
              aria-label="Mở menu điều hướng"
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          )}
        </div>
      </div>

      {/* Mobile Dropdown — Chỉ hiển thị khi đã đăng nhập */}
      {user && links.length > 0 && mobileOpen && (
        <div className="animate-fade-in-up border-t border-slate-200/80 bg-white/95 px-4 py-3 backdrop-blur-xl md:hidden">
          {user && (
            <div className="mb-2.5 flex flex-wrap items-center gap-2 rounded-2xl bg-slate-50 px-3 py-2">
              <PlanStatusBadge size="sm" onClick={() => setMobileOpen(false)} />
              {user.role === 'STUDENT' && user.student_profile && (
                <>
                  <span className="kio-num inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-extrabold text-amber-800">
                    <Flame className="h-3.5 w-3.5 text-amber-500" />
                    {user.student_profile.streak_days} ngày
                  </span>
                  <span className="kio-num inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-extrabold text-indigo-700">
                    <Trophy className="h-3.5 w-3.5 text-indigo-600" />
                    {user.student_profile.xp_points.toLocaleString('vi-VN')} XP
                  </span>
                </>
              )}
            </div>
          )}

          <div className="space-y-1">
            {links.map((item) => {
              const Icon = item.icon;
              const active = isLinkActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-bold transition ${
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
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-bold text-rose-600 hover:bg-rose-50"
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
