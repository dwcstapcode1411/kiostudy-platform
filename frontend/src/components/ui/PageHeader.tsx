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
      className={`relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#312E81] via-[#4F46E5] to-[#0284C7] p-6 text-white shadow-kio-hover sm:p-8 ${className}`}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-sky-300/20 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 left-1/3 h-56 w-56 rounded-full bg-amber-300/15 blur-3xl"
      />

      <div className="relative flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-2">
          {breadcrumb && (
            <Link
              href={breadcrumb.href}
              className="inline-flex items-center gap-1 text-xs font-bold text-sky-200 transition hover:text-white"
            >
              <span>{breadcrumb.label}</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          )}
          {badge && <div>{badge}</div>}
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">{title}</h1>
          {subtitle && (
            <p className="max-w-2xl text-xs leading-relaxed text-indigo-100/95 sm:text-sm">
              {subtitle}
            </p>
          )}
        </div>

        {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
      </div>
    </section>
  );
}
