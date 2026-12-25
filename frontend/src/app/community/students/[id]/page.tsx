'use client';

import React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, Compass } from 'lucide-react';
import RoleGuard from '@/components/RoleGuard';
import StudentProfileModal from '@/components/community/StudentProfileModal';

function StudentProfilePageContent() {
  const params = useParams();
  const studentId = Number(params?.id || 0);

  return (
    <main className="mx-auto max-w-3xl space-y-5 px-4 py-8 sm:px-6">
      <div className="flex items-center justify-between">
        <Link href="/community" className="kio-btn-secondary px-4 py-2 text-xs">
          <ArrowLeft className="h-3.5 w-3.5" /> Quay lại Cộng đồng Học thuật
        </Link>
        <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-meadow-800">
          <Compass className="h-4 w-4 text-meadow-600" /> Hồ sơ Học sinh KIOSTUDY
        </span>
      </div>

      {studentId > 0 && <StudentProfileModal studentId={studentId} mode="page" />}
    </main>
  );
}

export default function StudentPublicProfilePage() {
  return (
    <RoleGuard allowedRoles={['STUDENT', 'SCHOOL_ADMIN', 'SUPER_ADMIN']}>
      <StudentProfilePageContent />
    </RoleGuard>
  );
}
