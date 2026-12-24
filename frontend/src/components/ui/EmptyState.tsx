'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { WildlifeMascot } from '@/components/theme/WildlifeTheme';

interface EmptyStateProps {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  actionLabel?: string;
  actionHref?: string;
  onAction?: () => void;
}

export default function EmptyState({
  icon: Icon,
  title,
  description,
  actionLabel,
  actionHref,
  onAction,
}: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center rounded-3xl border-2 border-dashed border-[#CBE5F4] bg-white/95 px-6 py-10 text-center shadow-kio-sm">
      <div className="flex items-center justify-center gap-3">
        <WildlifeMascot animal="sheep" size={76} />
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-meadow-50 text-meadow-700 ring-2 ring-meadow-200/80">
          <Icon className="h-6 w-6" />
        </div>
      </div>
      <h3 className="mt-4 text-base font-extrabold text-slate-900">{title}</h3>
      <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-600 sm:text-sm">
        {description}
      </p>

      {actionLabel && actionHref && (
        <Link href={actionHref} className="kio-btn-primary mt-5">
          <span>{actionLabel}</span>
          <ArrowRight className="h-4 w-4" />
        </Link>
      )}

      {actionLabel && !actionHref && onAction && (
        <button type="button" onClick={onAction} className="kio-btn-primary mt-5">
          <span>{actionLabel}</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
