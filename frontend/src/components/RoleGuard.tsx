'use client';

import React, { useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowLeft, ShieldAlert } from 'lucide-react';
import { getRoleHomePath, useAuth, type RoleCode } from '@/contexts/AuthContext';
import { PageSkeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/ToastProvider';

const ROLE_VI: Record<RoleCode, string> = {
  STUDENT: 'Học sinh',
  PARENT: 'Phụ huynh',
  MENTOR: 'Cố vấn',
  SCHOOL_ADMIN: 'Nhà trường',
  SUPER_ADMIN: 'Quản trị hệ thống',
};

interface RoleGuardProps {
  /** Để trống hoặc không truyền để cho phép mọi tài khoản đã đăng nhập (cả 5 vai trò). */
  allowedRoles?: RoleCode[];
  children: React.ReactNode;
}

export default function RoleGuard({ allowedRoles, children }: RoleGuardProps) {
  const { user, loading } = useAuth();
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const redirectedRef = useRef(false);

  useEffect(() => {
    if (!loading && !user) {
      if (!redirectedRef.current) {
        redirectedRef.current = true;
        toast.info('Vui lòng đăng nhập để sử dụng tính năng này.');
      }
      const search = typeof window !== 'undefined' ? window.location.search : '';
      const fullPath = pathname ? `${pathname}${search}` : '';
      const target =
        fullPath && !pathname.startsWith('/auth')
          ? `?redirect=${encodeURIComponent(fullPath)}`
          : '';
      router.replace(`/auth${target}`);
    } else if (user) {
      redirectedRef.current = false;
    }
  }, [loading, user, pathname, router, toast]);

  // Chặn nháy giao diện nội bộ trong khi đang xác thực phiên hoặc đang chuyển hướng
  if (loading || !user) {
    return <PageSkeleton />;
  }

  if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(user.role)) {
    const homePath = getRoleHomePath(user.role);
    return (
      <main className="mx-auto flex min-h-[70vh] max-w-xl items-center justify-center px-4 py-12">
        <div className="kio-card w-full border-rose-100 p-8 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-rose-500 to-rose-600 text-white shadow-md shadow-rose-500/25">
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
              className="kio-btn-primary px-5 py-2.5 text-sm"
            >
              <ArrowLeft className="h-4 w-4" />
              Quay về không gian của bạn
            </Link>
            <Link
              href="/"
              className="kio-btn-secondary px-4 py-2.5 text-sm"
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
