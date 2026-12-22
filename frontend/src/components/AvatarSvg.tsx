'use client';

import React, { useMemo } from 'react';
import type { AvatarConfig, AvatarItem } from '@/contexts/AuthContext';

interface AvatarSvgProps {
  avatarJson?: AvatarConfig | null;
  items?: AvatarItem[];
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AvatarSvgProps['size']>, string> = {
  xs: 'h-8 w-8',
  sm: 'h-10 w-10',
  md: 'h-16 w-16',
  lg: 'h-24 w-24',
  xl: 'h-40 w-40',
};

/** Đường nét SVG chuẩn hóa, mềm mại và có chiều sâu cho 12 vật phẩm Avatar Gen Z */
export function renderPolishedLayer(id: number): React.ReactNode | null {
  switch (id) {
    // HAIR
    case 1: // Tóc Layer Gen Z Năng Động
      return (
        <g>
          <path
            d="M15 31 C14 14, 50 14, 49 31 C47 22, 41 19, 34 21 C29 18, 20 20, 15 31 Z"
            fill="#1E293B"
          />
          <path
            d="M20 19 C25 14, 38 14, 43 19 C38 17, 26 17, 20 19 Z"
            fill="#334155"
            opacity="0.7"
          />
          <path d="M16 27 Q18 33 21 29" fill="#1E293B" />
          <path d="M48 27 Q46 33 43 29" fill="#1E293B" />
        </g>
      );
    case 2: // Tóc Bob Cá Tính
      return (
        <g>
          <path
            d="M13 33 C12 13, 52 13, 51 33 L49 44 C45 43, 44 38, 44 32 C41 21, 23 21, 20 32 C20 38, 19 43, 15 44 Z"
            fill="#312E81"
          />
          <path
            d="M21 19 C27 15, 37 15, 43 19"
            stroke="#6366F1"
            strokeWidth="1.8"
            strokeLinecap="round"
            fill="none"
            opacity="0.6"
          />
        </g>
      );

    // FACE
    case 3: // Ánh Mắt Tự Tin
      return (
        <g>
          {/* Má hồng */}
          <ellipse cx="22" cy="36.5" rx="2.6" ry="1.4" fill="#FDA4AF" opacity="0.55" />
          <ellipse cx="42" cy="36.5" rx="2.6" ry="1.4" fill="#FDA4AF" opacity="0.55" />
          {/* Lông mày */}
          <path d="M22.5 28.5 Q25.5 27 28 28.2" stroke="#1E293B" strokeWidth="1.4" strokeLinecap="round" fill="none" />
          <path d="M36 28.2 Q38.5 27 41.5 28.5" stroke="#1E293B" strokeWidth="1.4" strokeLinecap="round" fill="none" />
          {/* Mắt có ánh sáng */}
          <circle cx="25.5" cy="32.5" r="2.4" fill="#0F172A" />
          <circle cx="26.3" cy="31.7" r="0.8" fill="#FFFFFF" />
          <circle cx="38.5" cy="32.5" r="2.4" fill="#0F172A" />
          <circle cx="39.3" cy="31.7" r="0.8" fill="#FFFFFF" />
          {/* Miệng cười tự tin */}
          <path d="M27.5 39.5 Q32 43.2 36.5 39.5" stroke="#9A3412" strokeWidth="1.8" strokeLinecap="round" fill="none" />
        </g>
      );
    case 4: // Nụ Cười Rạng Rỡ
      return (
        <g>
          <ellipse cx="21.5" cy="36.5" rx="2.8" ry="1.5" fill="#FB7185" opacity="0.45" />
          <ellipse cx="42.5" cy="36.5" rx="2.8" ry="1.5" fill="#FB7185" opacity="0.45" />
          <path d="M22.5 32.5 Q25.5 29.2 28.5 32.5" stroke="#0F172A" strokeWidth="2" strokeLinecap="round" fill="none" />
          <path d="M35.5 32.5 Q38.5 29.2 41.5 32.5" stroke="#0F172A" strokeWidth="2" strokeLinecap="round" fill="none" />
          <path d="M26 38.5 Q32 45.2 38 38.5 Z" fill="#FB7185" />
          <path d="M28 38.8 Q32 40.5 36 38.8" stroke="#FFFFFF" strokeWidth="1.4" strokeLinecap="round" fill="none" />
        </g>
      );

    // OUTFIT
    case 5: // Đồng Phục Học Sinh Thanh Lịch
      return (
        <g>
          <path d="M13 62 C15 48, 22 45, 32 45 C42 45, 49 48, 51 62 Z" fill="#FFFFFF" />
          <path d="M13 62 C15 48, 22 45, 32 45 C42 45, 49 48, 51 62" stroke="#CBD5E1" strokeWidth="1.2" fill="none" />
          <path d="M25 45 L32 52 L39 45" fill="#E0E7FF" stroke="#4F46E5" strokeWidth="1.2" strokeLinejoin="round" />
          <polygon points="30.5,48.5 33.5,48.5 34.2,59 32,61 29.8,59" fill="#E11D48" />
        </g>
      );
    case 6: // Hoodie KIOSTUDY Mint
      return (
        <g>
          <path d="M12 62 C14 47, 21 44, 32 44 C43 44, 50 47, 52 62 Z" fill="#10B981" />
          <path d="M23 45 Q32 51 41 45" stroke="#047857" strokeWidth="2" strokeLinecap="round" fill="none" />
          <line x1="28" y1="48" x2="28" y2="56" stroke="#ECFDF5" strokeWidth="1.4" strokeLinecap="round" />
          <line x1="36" y1="48" x2="36" y2="56" stroke="#ECFDF5" strokeWidth="1.4" strokeLinecap="round" />
        </g>
      );

    // ACCESSORY
    case 7: // Kính Cận Tri Thức
      return (
        <g>
          <rect x="19" y="29" width="11" height="7.5" rx="3" fill="#E0F2FE" fillOpacity="0.35" stroke="#1E293B" strokeWidth="1.8" />
          <rect x="34" y="29" width="11" height="7.5" rx="3" fill="#E0F2FE" fillOpacity="0.35" stroke="#1E293B" strokeWidth="1.8" />
          <path d="M30 32.5 Q32 31.2 34 32.5" stroke="#1E293B" strokeWidth="1.6" fill="none" />
        </g>
      );
    case 8: // Tai Nghe Pomodoro Lo-Fi
      return (
        <g>
          <path d="M14.5 31 C14.5 13, 49.5 13, 49.5 31" stroke="#4F46E5" strokeWidth="3" strokeLinecap="round" fill="none" />
          <rect x="10.5" y="27" width="5.5" height="11" rx="2.75" fill="#4338CA" />
          <rect x="48" y="27" width="5.5" height="11" rx="2.75" fill="#4338CA" />
          <rect x="12" y="29" width="1.8" height="7" rx="0.9" fill="#38BDF8" />
          <rect x="50.2" y="29" width="1.8" height="7" rx="0.9" fill="#38BDF8" />
        </g>
      );
    case 9: // Huy Hiệu Thủ Khoa
      return (
        <g>
          <circle cx="49" cy="16" r="6.5" fill="#FEF3C7" stroke="#F59E0B" strokeWidth="1.5" />
          <polygon points="49,11.5 50.3,14.3 53.3,14.6 51,16.6 51.7,19.6 49,18 46.3,19.6 47,16.6 44.7,14.6 47.7,14.3" fill="#F59E0B" />
        </g>
      );

    // FRAME
    case 10: // Khung Neon Tập Trung
      return (
        <circle cx="32" cy="32" r="30" fill="none" stroke="#0EA5E9" strokeWidth="2.8" />
      );
    case 11: // Khung Chuỗi Streak 7 Ngày
      return (
        <g>
          <circle cx="32" cy="32" r="30" fill="none" stroke="#F97316" strokeWidth="2.8" strokeDasharray="7 3" />
          <circle cx="32" cy="32" r="27.5" fill="none" stroke="#FDBA74" strokeWidth="1" opacity="0.7" />
        </g>
      );
    case 12: // Khung Vàng Đấu Trường Quiz
      return (
        <g>
          <circle cx="32" cy="32" r="30" fill="none" stroke="#EAB308" strokeWidth="3.4" />
          <circle cx="32" cy="32" r="27.2" fill="none" stroke="#FEF08A" strokeWidth="1.2" />
        </g>
      );
    default:
      return null;
  }
}

function extractInnerSvg(svgCode: string): string {
  const trimmed = (svgCode || '').trim();
  const match = /^<svg[^>]*>([\s\S]*)<\/svg>$/i.exec(trimmed);
  return match ? match[1] : '';
}

export function AvatarItemThumbnail({ item }: { item: AvatarItem }) {
  const polished = renderPolishedLayer(Number(item.id));
  return (
    <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-50 via-white to-sky-50 shadow-inner ring-1 ring-slate-200/70">
      <svg viewBox="0 0 64 64" className="h-14 w-14" aria-hidden="true">
        {item.slot === 'FACE' || item.slot === 'HAIR' || item.slot === 'ACCESSORY' ? (
          <circle cx="32" cy="33" r="14" fill="#FDE6D2" opacity="0.65" />
        ) : null}
        {polished ?? (
          <g dangerouslySetInnerHTML={{ __html: extractInnerSvg(item.svg_code) }} />
        )}
      </svg>
    </div>
  );
}

export default function AvatarSvg({
  avatarJson,
  items = [],
  size = 'md',
  className = '',
}: AvatarSvgProps) {
  const layers = useMemo(() => {
    const byId = new Map<number, AvatarItem>();
    for (const item of items) {
      byId.set(Number(item.id), item);
    }

    const cfg: AvatarConfig = avatarJson || {
      hair: 1,
      face: 3,
      outfit: 5,
      accessory: 7,
      frame: 10,
    };

    const orderedIds = [cfg.outfit, cfg.face, cfg.hair, cfg.accessory, cfg.frame].filter(
      (id): id is number => typeof id === 'number' && id > 0
    );

    return orderedIds.map((id) => ({
      id,
      polished: renderPolishedLayer(id),
      fallbackInner: byId.get(id) ? extractInnerSvg(byId.get(id)!.svg_code) : '',
    }));
  }, [avatarJson, items]);

  return (
    <div
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-indigo-100 via-sky-50 to-amber-50 shadow-sm ring-2 ring-white ${SIZE_CLASSES[size]} ${className}`}
    >
      <svg
        viewBox="0 0 64 64"
        className="h-full w-full"
        role="img"
        aria-label="Ảnh đại diện học sinh KIOSTUDY"
      >
        {/* Nền trời sáng dịu */}
        <circle cx="32" cy="32" r="30" fill="#EEF2FF" />
        {/* Cổ & Tai & Khuôn mặt cân đối */}
        <rect x="28" y="42" width="8" height="7" rx="3" fill="#F5CFAF" />
        <circle cx="17.5" cy="34" r="3" fill="#F5CFAF" />
        <circle cx="46.5" cy="34" r="3" fill="#F5CFAF" />
        <ellipse cx="32" cy="33" rx="14.5" ry="15" fill="#FDE6D2" />

        {/* Các lớp trang phục, biểu cảm, tóc, phụ kiện và khung */}
        {layers.map((layer) =>
          layer.polished ? (
            <React.Fragment key={layer.id}>{layer.polished}</React.Fragment>
          ) : layer.fallbackInner ? (
            <g key={layer.id} dangerouslySetInnerHTML={{ __html: layer.fallbackInner }} />
          ) : null
        )}
      </svg>
    </div>
  );
}
