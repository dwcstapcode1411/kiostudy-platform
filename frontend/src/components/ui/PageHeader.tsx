'use client';

import React from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';

interface PageHeaderProps {
  badge?: React.ReactNode;
  title: string;
  subtitle?: string;
  breadcrumb?: { label: string; href: string };
  actions?: React.ReactNode;
  variant?: 'hero' | 'clean';
  className?: string;
}

export default function PageHeader({
  badge,
  title,
  subtitle,
  breadcrumb,
  actions,
  variant = 'hero',
  className = '',
}: PageHeaderProps) {
  if (variant === 'clean') {
    return (
      <header className={`flex flex-wrap items-end justify-between gap-4 ${className}`}>
        <div className="space-y-1.5">
          {breadcrumb && (
            <Link
              href={breadcrumb.href}
              className="inline-flex items-center gap-1 text-xs font-bold text-indigo-600 transition hover:text-indigo-800"
            >
              <span>{breadcrumb.label}</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          )}
          {badge && <div>{badge}</div>}
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
            {title}
          </h1>
          {subtitle && (
            <p className="max-w-2xl text-xs leading-relaxed text-slate-600 sm:text-sm">
              {subtitle}
            </p>
          )}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
      </header>
    );
  }

  return (
    <section
      className={`relative overflow-hidden rounded-3xl border-2 border-[#C3E6F8] bg-gradient-to-b from-[#BCEAFF] via-[#DAF3FF] to-[#EFFAFF] p-6 text-slate-900 shadow-kio-card sm:p-8 ${className}`}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-3 bg-gradient-to-r from-[#7AC935] via-[#66B821] to-[#7AC935]"
      />

      <div className="relative flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-2">
          {breadcrumb && (
            <Link
              href={breadcrumb.href}
              className="inline-flex items-center gap-1 text-xs font-bold text-meadow-700 transition hover:text-meadow-900"
            >
              <span>{breadcrumb.label}</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          )}
          {badge && <div>{badge}</div>}
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
            {title}
          </h1>
          {subtitle && (
            <p className="max-w-2xl text-xs leading-relaxed text-slate-700 sm:text-sm">
              {subtitle}
            </p>
          )}
        </div>

        {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
      </div>
    </section>
  );
}
