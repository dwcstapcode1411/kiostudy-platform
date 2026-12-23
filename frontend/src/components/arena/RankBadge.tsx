'use client';

import React from 'react';

export type ArenaTierCode = 'BRONZE' | 'SILVER' | 'GOLD' | 'PLATINUM' | 'DIAMOND';

export interface ArenaTierInfo {
  code: ArenaTierCode;
  name: string;
  order: number;
  min_points: number;
  max_points: number | null;
  primary_color: string;
  secondary_color: string;
  badge_bg: string;
  text_color: string;
  description?: string;
  student_count?: number;
}

export interface ArenaRankInfo {
  points: number;
  tier: ArenaTierInfo;
  next_tier: ArenaTierInfo | null;
  points_to_next_tier: number;
  progress_pct: number;
}

const TIER_VISUALS: Record<
  ArenaTierCode,
  {
    name: string;
    gradStart: string;
    gradEnd: string;
    stroke: string;
    pillBg: string;
    pillText: string;
    pillBorder: string;
    emblem: 'shield' | 'star' | 'crown' | 'prism' | 'diamond';
  }
> = {
  BRONZE: {
    name: 'Đồng',
    gradStart: '#D97706',
    gradEnd: '#B45309',
    stroke: '#FDE68A',
    pillBg: 'bg-amber-50',
    pillText: 'text-amber-900',
    pillBorder: 'border-amber-300',
    emblem: 'shield',
  },
  SILVER: {
    name: 'Bạc',
    gradStart: '#CBD5E1',
    gradEnd: '#64748B',
    stroke: '#F8FAFC',
    pillBg: 'bg-slate-100',
    pillText: 'text-slate-800',
    pillBorder: 'border-slate-300',
    emblem: 'star',
  },
  GOLD: {
    name: 'Vàng',
    gradStart: '#FACC15',
    gradEnd: '#CA8A04',
    stroke: '#FEF9C3',
    pillBg: 'bg-yellow-50',
    pillText: 'text-yellow-900',
    pillBorder: 'border-yellow-400',
    emblem: 'crown',
  },
  PLATINUM: {
    name: 'Bạch Kim',
    gradStart: '#22D3EE',
    gradEnd: '#0891B2',
    stroke: '#CFFAFE',
    pillBg: 'bg-cyan-50',
    pillText: 'text-cyan-900',
    pillBorder: 'border-cyan-300',
    emblem: 'prism',
  },
  DIAMOND: {
    name: 'Kim Cương',
    gradStart: '#38BDF8',
    gradEnd: '#4F46E5',
    stroke: '#E0E7FF',
    pillBg: 'bg-indigo-50',
    pillText: 'text-indigo-900',
    pillBorder: 'border-indigo-300',
    emblem: 'diamond',
  },
};

interface RankBadgeProps {
  tierCode: ArenaTierCode;
  size?: 'sm' | 'md' | 'lg';
  showLabel?: boolean;
  className?: string;
}

export default function RankBadge({
  tierCode,
  size = 'md',
  showLabel = true,
  className = '',
}: RankBadgeProps) {
  const visual = TIER_VISUALS[tierCode] || TIER_VISUALS.BRONZE;
  const gradId = `kio-rank-${tierCode}-${size}`;

  const iconSize = size === 'sm' ? 18 : size === 'lg' ? 32 : 22;
  const textSize =
    size === 'sm'
      ? 'text-[11px] px-2 py-0.5 gap-1'
      : size === 'lg'
        ? 'text-sm px-3.5 py-1.5 gap-2'
        : 'text-xs px-2.5 py-1 gap-1.5';

  const emblemSvg = (
    <svg
      width={iconSize}
      height={iconSize}
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className="shrink-0 drop-shadow-sm"
    >
      <defs>
        <linearGradient id={gradId} x1="4" y1="2" x2="32" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={visual.gradStart} />
          <stop offset="100%" stopColor={visual.gradEnd} />
        </linearGradient>
      </defs>

      {/* Outer Shield */}
      <path
        d="M18 2.5L31 7.2V17.4C31 24.8 25.4 30.8 18 33.5C10.6 30.8 5 24.8 5 17.4V7.2L18 2.5Z"
        fill={`url(#${gradId})`}
        stroke={visual.stroke}
        strokeWidth="1.8"
      />
      {/* Inner Highlight */}
      <path
        d="M18 5.4L28.2 9.1V17.2C28.2 23.1 23.7 28 18 30.2C12.3 28 7.8 23.1 7.8 17.2V9.1L18 5.4Z"
        fill="white"
        fillOpacity="0.14"
      />

      {visual.emblem === 'shield' && (
        <path
          d="M18 11.5L22.5 14V19C22.5 21.8 20.4 23.9 18 24.8C15.6 23.9 13.5 21.8 13.5 19V14L18 11.5Z"
          fill="white"
          fillOpacity="0.92"
        />
      )}

      {visual.emblem === 'star' && (
        <path
          d="M18 10.5L20.1 14.9L25 15.5L21.4 18.9L22.3 23.7L18 21.3L13.7 23.7L14.6 18.9L11 15.5L15.9 14.9L18 10.5Z"
          fill="white"
          fillOpacity="0.95"
        />
      )}

      {visual.emblem === 'crown' && (
        <path
          d="M11 22.5L12.5 13.5L16.3 17L18 11.5L19.7 17L23.5 13.5L25 22.5H11Z"
          fill="white"
          fillOpacity="0.96"
        />
      )}

      {visual.emblem === 'prism' && (
        <path
          d="M18 9.5L25.2 17.5L18 25.5L10.8 17.5L18 9.5ZM18 13.5L14.4 17.5L18 21.5L21.6 17.5L18 13.5Z"
          fill="white"
          fillOpacity="0.96"
        />
      )}

      {visual.emblem === 'diamond' && (
        <>
          <path
            d="M13.5 12H22.5L26 16.5L18 25.5L10 16.5L13.5 12Z"
            fill="white"
            fillOpacity="0.95"
          />
          <path
            d="M10 16.5H26M18 12L15 16.5L18 25.5L21 16.5L18 12Z"
            stroke="#4F46E5"
            strokeOpacity="0.35"
            strokeWidth="1"
          />
        </>
      )}
    </svg>
  );

  if (!showLabel) {
    return (
      <span className={`inline-flex items-center justify-center ${className}`} title={`Hạng ${visual.name}`}>
        {emblemSvg}
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center rounded-full border font-extrabold shadow-sm ${visual.pillBg} ${visual.pillText} ${visual.pillBorder} ${textSize} ${className}`}
    >
      {emblemSvg}
      <span>Hạng {visual.name}</span>
    </span>
  );
}
