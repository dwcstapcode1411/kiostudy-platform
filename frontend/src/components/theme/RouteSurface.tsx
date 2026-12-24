'use client';

import React from 'react';
import { usePathname } from 'next/navigation';

const SAVANNA_PREFIXES = ['/parent', '/mentors', '/mentor-portal', '/contracts', '/school', '/admin'];

/**
 * Tự động chuyển nhánh bề mặt theo không gian người dùng:
 * - Nhánh Warm Savanna (kem dịu ấm, chữ dễ đọc) cho Phụ huynh, Cố vấn, Hợp đồng, Nhà trường, Quản trị.
 * - Phòng làm bài thi (/curriculum/exams/*) dùng nền trắng ấm siêu tối giản để học sinh tập trung 100%.
 * - Nhánh Sky & Meadow cho Trang chủ, Đăng nhập và không gian Học sinh.
 */
export default function RouteSurface({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || '/';

  const isExamRoom = /^\/curriculum\/exams\/[^/]+/.test(pathname);
  const isSavanna = SAVANNA_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );

  const surfaceCls = isExamRoom
    ? 'bg-[#FCFDFC] kio-surface-meadow'
    : isSavanna
      ? 'kio-surface-savanna'
      : 'kio-surface-meadow';

  return (
    <div className={`min-h-[calc(100vh-4rem)] pb-24 transition-colors duration-200 md:pb-0 ${surfaceCls}`}>
      {children}
    </div>
  );
}
