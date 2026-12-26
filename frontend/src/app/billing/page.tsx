'use client';

import React, { Suspense } from 'react';
import RoleGuard from '@/components/RoleGuard';
import BillingHubView from '@/components/billing/BillingHubView';
import { PageSkeleton } from '@/components/ui/Skeleton';

export default function BillingHubPage() {
  return (
    <RoleGuard allowedRoles={['STUDENT', 'PARENT', 'MENTOR', 'SUPER_ADMIN']}>
      <Suspense fallback={<PageSkeleton />}>
        <BillingHubView />
      </Suspense>
    </RoleGuard>
  );
}
