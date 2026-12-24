'use client';

import React from 'react';

type StatTone = 'indigo' | 'sky' | 'amber' | 'emerald' | 'rose';

const TONE_MAP: Record<StatTone, { iconBg: string; valueCls: string; pillCls: string }> = {
  indigo: {
    iconBg: 'bg-gradient-to-br from-indigo-500 to-indigo-600 text-white shadow-sm shadow-indigo-500/30',
    valueCls: 'text-slate-900',
    pillCls: 'bg-indigo-50 text-indigo-700',
  },
  sky: {
    iconBg: 'bg-gradient-to-br from-sky-500 to-cyan-600 text-white shadow-sm shadow-sky-500/30',
    valueCls: 'text-slate-900',
    pillCls: 'bg-sky-50 text-sky-700',
  },
  amber: {
    iconBg: 'bg-gradient-to-br from-amber-400 to-amber-500 text-slate-950 shadow-sm shadow-amber-500/30',
    valueCls: 'text-slate-900',
    pillCls: 'bg-amber-50 text-amber-800',
  },
  emerald: {
    iconBg: 'bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-sm shadow-emerald-500/30',
    valueCls: 'text-slate-900',
    pillCls: 'bg-emerald-50 text-emerald-700',
  },
  rose: {
    iconBg: 'bg-gradient-to-br from-rose-500 to-pink-600 text-white shadow-sm shadow-rose-500/30',
    valueCls: 'text-slate-900',
    pillCls: 'bg-rose-50 text-rose-700',
  },
};

interface StatCardProps {
  label: string;
  value: string | number;
  icon: React.ComponentType<{ className?: string }>;
  tone?: StatTone;
  trend?: string;
  className?: string;
}

export default function StatCard({
  label,
  value,
  icon: Icon,
  tone = 'indigo',
  trend,
  className = '',
}: StatCardProps) {
  const t = TONE_MAP[tone];
  return (
    <div className={`kio-card-hover p-5 ${className}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-bold text-slate-500">{label}</div>
          <div className={`kio-num mt-1.5 truncate text-2xl font-extrabold ${t.valueCls}`}>
            {value}
          </div>
        </div>
        <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${t.iconBg}`}>
          <Icon className="h-5 w-5" />
        </div>
      </div>
      {trend && (
        <div className="mt-3">
          <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${t.pillCls}`}>
            {trend}
          </span>
        </div>
      )}
    </div>
  );
}
