'use client';

import React from 'react';
import { usePathname } from 'next/navigation';

const OCEAN_PREFIXES = ['/ai-studio', '/curriculum', '/mentors'];
const SAVANNA_PREFIXES = ['/parent', '/mentor-portal', '/contracts', '/billing/combo', '/school', '/admin'];

/**
 * Tự động điều phối 3 Vùng Sinh Cảnh KIOSTUDY theo đúng chức năng trang:
 * - Phòng làm bài thi (/curriculum/exams/*): Nền trắng ấm siêu tối giản tập trung 100%.
 * - Đại dương Tri thức (Ocean): AI Studio, Kho học liệu, Đội ngũ Cố vấn.
 * - Sa mạc Ấm áp (Savanna): Cổng Phụ huynh, Hợp đồng 3 bên, Combo 5 tài khoản, Cố vấn, Trường, Admin.
 * - Thảo nguyên Xanh (Meadow): Trang chủ, Đăng nhập, Học sinh, Avatar, Đấu trường, Phòng học, Nhật ký.
 */
export default function RouteSurface({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || '/';

  const isExamRoom = /^\/curriculum\/exams\/[^/]+/.test(pathname);
  const isOcean = !isExamRoom && OCEAN_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
  const isSavanna = SAVANNA_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );

  const surfaceCls = isExamRoom
    ? 'bg-[#FCFDFC] kio-surface-meadow'
    : isOcean
      ? 'kio-surface-ocean'
      : isSavanna
        ? 'kio-surface-savanna'
        : 'kio-surface-meadow';

  return (
    <div className={`min-h-[calc(100vh-4rem)] pb-24 transition-colors duration-200 md:pb-0 ${surfaceCls}`}>
      {children}
    </div>
  );
}
