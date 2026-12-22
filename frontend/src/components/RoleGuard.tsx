'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowLeft, ShieldAlert } from 'lucide-react';
import { getRoleHomePath, useAuth, type RoleCode } from '@/contexts/AuthContext';
import { PageSkeleton } from '@/components/ui/Skeleton';

const ROLE_VI: Record<RoleCode, string> = {
  STUDENT: 'Học sinh',
  PARENT: 'Phụ huynh',
  MENTOR: 'Cố vấn',
  SCHOOL_ADMIN: 'Nhà trường',
  SUPER_ADMIN: 'Quản trị hệ thống',
};

interface RoleGuardProps {
  allowedRoles: RoleCode[];
  children: React.ReactNode;
}

export default function RoleGuard({ allowedRoles, children }: RoleGuardProps) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (!loading && !user) {
      const target = pathname && pathname !== '/auth' ? `?redirect=${encodeURIComponent(pathname)}` : '';
      router.replace(`/auth${target}`);
    }
  }, [loading, user, pathname, router]);

  // Chặn nháy giao diện nội bộ trong khi đang xác thực phiên hoặc đang chuyển hướng
  if (loading || !user) {
    return <PageSkeleton />;
  }

  if (!allowedRoles.includes(user.role)) {
    const homePath = getRoleHomePath(user.role);
    return (
      <main className="mx-auto flex min-h-[70vh] max-w-xl items-center justify-center px-4 py-12">
        <div className="w-full rounded-3xl border border-rose-100 bg-white p-8 text-center shadow-sm">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
            <ShieldAlert className="h-7 w-7" />
          </div>
          <h1 className="mt-4 text-xl font-extrabold text-slate-900">
            Không có quyền truy cập khu vực này
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Tài khoản hiện tại của bạn đang đăng nhập với vai trò{' '}
            <span className="font-bold text-slate-900">{ROLE_VI[user.role]}</span>, không thuộc
            nhóm quyền được phép mở trang này.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Link
              href={homePath}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-extrabold text-white transition hover:bg-indigo-700"
            >
              <ArrowLeft className="h-4 w-4" />
              Quay về không gian của bạn
            </Link>
            <Link
              href="/"
              className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-slate-50"
            >
              Về trang chủ
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return <>{children}</>;
}
