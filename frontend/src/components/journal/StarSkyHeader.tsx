'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  HeartHandshake,
  Sparkles,
  Star,
  CheckCircle2,
} from 'lucide-react';

export interface SkyEntryPoint {
  entry_date: string;
  subject_name: string | null;
  helped_nickname: string | null;
  mood: string;
  gap_resolved: boolean;
  has_gap: boolean;
  level_before: number | null;
  level_after: number | null;
}

interface StarSkyHeaderProps {
  month: string; // YYYY-MM
  today: string; // YYYY-MM-DD
  skyEntries: SkyEntryPoint[];
  totals: {
    total_entries: number;
    total_helped: number;
    total_gaps_resolved: number;
    open_gaps_count: number;
  };
  onMonthChange: (nextMonth: string) => void;
  onSelectDate: (ymd: string) => void;
}

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  return `${yy}-${mm}`;
}

function getDaysInMonth(ym: string): number {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-');
  return `Tháng ${Number(m)}/${y}`;
}

/** Vị trí hữu cơ nhưng cố định cho từng ngày 1..31 trên bầu trời 560x220 */
function computeStarPosition(day: number, totalDays: number, monthSeed: number) {
  const cols = 8;
  const idx = day - 1;
  const col = idx % cols;
  const row = Math.floor(idx / cols);
  const rows = Math.ceil(totalDays / cols);

  const cellW = 500 / cols;
  const cellH = 152 / Math.max(1, rows);

  // Jitter nhẹ mang tính xác định theo ngày & tháng để giống bầu trời sao tự nhiên
  const hash1 = Math.sin((day * 12.9898 + monthSeed * 78.233) * 0.65) * 43758.5453;
  const hash2 = Math.cos((day * 39.346 + monthSeed * 11.135) * 0.72) * 24634.6345;
  const fracX = hash1 - Math.floor(hash1) - 0.5;
  const fracY = hash2 - Math.floor(hash2) - 0.5;

  const x = Math.round(36 + col * cellW + cellW / 2 + fracX * 22);
  const y = Math.round(32 + row * cellH + cellH / 2 + fracY * 14);
  return { x, y };
}

/** Tạo đường path ngôi sao 4 cánh sắc nét */
function fourPointStarPath(cx: number, cy: number, outerR: number, innerR: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 8; i += 1) {
    const angle = (i * Math.PI) / 4 - Math.PI / 2;
    const r = i % 2 === 0 ? outerR : innerR;
    const px = cx + Math.cos(angle) * r;
    const py = cy + Math.sin(angle) * r;
    pts.push(`${i === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`);
  }
  return `${pts.join(' ')} Z`;
}

export default function StarSkyHeader({
  month,
  today,
  skyEntries,
  totals,
  onMonthChange,
  onSelectDate,
}: StarSkyHeaderProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [hoveredDay, setHoveredDay] = useState<{
    ymd: string;
    day: number;
    x: number;
    y: number;
    entry: SkyEntryPoint | null;
  } | null>(null);
  const [downloading, setDownloading] = useState(false);

  const currentYm = today.slice(0, 7);
  const canGoNext = month < currentYm;
  const daysInMonth = getDaysInMonth(month);

  const monthSeed = useMemo(() => {
    const [y, m] = month.split('-').map(Number);
    return y * 13 + m;
  }, [month]);

  const entryByDate = useMemo(() => {
    const map = new Map<string, SkyEntryPoint>();
    for (const e of skyEntries) {
      map.set(e.entry_date, e);
    }
    return map;
  }, [skyEntries]);

  const stars = useMemo(() => {
    const arr: Array<{
      day: number;
      ymd: string;
      x: number;
      y: number;
      isToday: boolean;
      isFuture: boolean;
      entry: SkyEntryPoint | null;
    }> = [];
    for (let d = 1; d <= daysInMonth; d += 1) {
      const ymd = `${month}-${String(d).padStart(2, '0')}`;
      const pos = computeStarPosition(d, daysInMonth, monthSeed);
      arr.push({
        day: d,
        ymd,
        x: pos.x,
        y: pos.y,
        isToday: ymd === today,
        isFuture: ymd > today,
        entry: entryByDate.get(ymd) || null,
      });
    }
    return arr;
  }, [daysInMonth, month, monthSeed, today, entryByDate]);

  // Chòm sao nối các ngày có giúp bạn (helped_nickname)
  const helpedStars = useMemo(
    () => stars.filter((s) => s.entry && s.entry.helped_nickname && s.entry.helped_nickname.trim()),
    [stars]
  );

  // Các hạt sao nền nhỏ tạo chiều sâu bầu trời đêm
  const dustDots = useMemo(() => {
    const dots: Array<{ cx: number; cy: number; r: number; op: number }> = [];
    for (let i = 0; i < 34; i += 1) {
      const h1 = Math.abs(Math.sin((i + 1) * 91.7 + monthSeed) * 10000) % 1;
      const h2 = Math.abs(Math.cos((i + 3) * 47.3 + monthSeed) * 10000) % 1;
      dots.push({
        cx: Math.round(14 + h1 * 532),
        cy: Math.round(12 + h2 * 196),
        r: i % 3 === 0 ? 1.4 : 0.9,
        op: 0.18 + (i % 4) * 0.08,
      });
    }
    return dots;
  }, [monthSeed]);

  async function handleDownloadPng() {
    if (!svgRef.current) return;
    setDownloading(true);
    try {
      const svgClone = svgRef.current.cloneNode(true) as SVGSVGElement;
      svgClone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      svgClone.setAttribute('width', '1120');
      svgClone.setAttribute('height', '440');

      const serialized = new XMLSerializer().serializeToString(svgClone);
      const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);

      await new Promise<void>((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = 1120;
          canvas.height = 520;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            URL.revokeObjectURL(url);
            resolve();
            return;
          }

          // Nền gradient đồng bộ
          const grad = ctx.createLinearGradient(0, 0, 1120, 520);
          grad.addColorStop(0, '#161b5e');
          grad.addColorStop(0.55, '#2a2ea8');
          grad.addColorStop(1, '#1d4ed8');
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, 1120, 520);

          // Vẽ SVG bầu trời sao
          ctx.drawImage(img, 0, 0, 1120, 440);

          // Dải chú thích thương hiệu & số sao dưới ảnh
          ctx.fillStyle = 'rgba(15, 23, 42, 0.38)';
          ctx.fillRect(0, 440, 1120, 80);

          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 24px "Be Vietnam Pro", system-ui, sans-serif';
          ctx.fillText(`Bầu trời Nhật ký trưởng thành · ${formatMonthLabel(month)}`, 36, 482);

          ctx.fillStyle = '#ffc93c';
          ctx.font = 'bold 20px "Be Vietnam Pro", system-ui, sans-serif';
          ctx.textAlign = 'right';
          ctx.fillText(
            `${skyEntries.length} ngôi sao đã thắp · ${helpedStars.length} lần giúp bạn · KIOSTUDY`,
            1084,
            482
          );

          const pngUrl = canvas.toDataURL('image/png');
          const a = document.createElement('a');
          a.href = pngUrl;
          a.download = `kiostudy-bau-troi-sao-${month}.png`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
          resolve();
        };
        img.onerror = (err) => {
          URL.revokeObjectURL(url);
          reject(err);
        };
        img.src = url;
      });
    } catch {
      // ignore
    } finally {
      setDownloading(false);
    }
  }

  return (
    <section className="overflow-hidden rounded-3xl bg-gradient-to-br from-[#1b2069] via-[#2a2ea8] to-[#1e40af] p-5 text-white shadow-xl sm:p-7">
      <div className="grid items-center gap-6 lg:grid-cols-12">
        {/* Cột trái: Tiêu đề + 3 chỉ số */}
        <div className="space-y-4 lg:col-span-5">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-extrabold tracking-wide text-amber-200 backdrop-blur">
            <Sparkles className="h-3.5 w-3.5 text-[#ffc93c]" />
            <span>KHÔNG GIAN RIÊNG TƯ · KHÔNG CHẤM ĐIỂM</span>
          </div>

          <div>
            <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
              Nhật ký trưởng thành
            </h1>
            <p className="mt-1.5 text-sm font-medium text-sky-100">
              “Tự lập từ sớm, trao giá trị từ sớm”
            </p>
            <p className="mt-2 text-xs leading-relaxed text-indigo-100/90">
              Mỗi tối dành 2 phút ghi lại điều bạn vừa giảng cho bạn học, gọi tên một chỗ còn hổng
              và thắp sáng thêm một ngôi sao trên bầu trời của riêng bạn.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2.5 pt-1">
            <div className="rounded-2xl bg-white/12 p-3 backdrop-blur-sm ring-1 ring-white/15">
              <div className="flex items-center gap-1 text-[11px] font-bold text-[#ffc93c]">
                <Star className="h-3.5 w-3.5 fill-[#ffc93c]" /> Tối đã ghi
              </div>
              <div className="mt-1 text-2xl font-extrabold">{totals.total_entries}</div>
            </div>
            <div className="rounded-2xl bg-white/12 p-3 backdrop-blur-sm ring-1 ring-white/15">
              <div className="flex items-center gap-1 text-[11px] font-bold text-[#8fd3ff]">
                <HeartHandshake className="h-3.5 w-3.5" /> Giúp bạn
              </div>
              <div className="mt-1 text-2xl font-extrabold">{totals.total_helped}</div>
            </div>
            <div className="rounded-2xl bg-white/12 p-3 backdrop-blur-sm ring-1 ring-white/15">
              <div className="flex items-center gap-1 text-[11px] font-bold text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" /> Đã gỡ hổng
              </div>
              <div className="mt-1 text-2xl font-extrabold">{totals.total_gaps_resolved}</div>
            </div>
          </div>
        </div>

        {/* Cột phải: Bầu trời sao tháng tương tác */}
        <div className="space-y-2.5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1 rounded-xl bg-white/12 p-1 backdrop-blur-sm ring-1 ring-white/15">
              <button
                type="button"
                onClick={() => onMonthChange(shiftMonth(month, -1))}
                className="rounded-lg p-1.5 text-white/90 transition hover:bg-white/15"
                title="Tháng trước"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="min-w-[116px] text-center text-xs font-extrabold tracking-wide">
                {formatMonthLabel(month)}
              </span>
              <button
                type="button"
                disabled={!canGoNext}
                onClick={() => canGoNext && onMonthChange(shiftMonth(month, 1))}
                className="rounded-lg p-1.5 text-white/90 transition hover:bg-white/15 disabled:opacity-35"
                title="Tháng sau"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <span className="hidden text-[11px] font-semibold text-sky-200 sm:inline">
                {skyEntries.length}/{daysInMonth} ngôi sao tháng này
              </span>
              <button
                type="button"
                disabled={downloading}
                onClick={() => void handleDownloadPng()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 px-3 py-1.5 text-xs font-extrabold text-white ring-1 ring-white/25 transition hover:bg-white/25 disabled:opacity-60"
              >
                <Download className="h-3.5 w-3.5 text-[#ffc93c]" />
                <span>{downloading ? 'Đang xuất...' : 'Tải ảnh sao (PNG)'}</span>
              </button>
            </div>
          </div>

          {/* Khung SVG bầu trời sao */}
          <div className="relative overflow-hidden rounded-2xl border border-white/20 bg-gradient-to-b from-[#0f1747] via-[#1b2270] to-[#23328c] shadow-inner">
            <svg
              ref={svgRef}
              viewBox="0 0 560 220"
              className="h-auto w-full select-none"
              role="img"
              aria-label={`Bầu trời sao ${formatMonthLabel(month)}`}
            >
              <defs>
                <radialGradient id="kioSkyGlow" cx="50%" cy="25%" r="70%">
                  <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="#0f1747" stopOpacity="0" />
                </radialGradient>
                <radialGradient id="kioStarHalo" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#ffc93c" stopOpacity="0.65" />
                  <stop offset="100%" stopColor="#ffc93c" stopOpacity="0" />
                </radialGradient>
              </defs>

              <rect x="0" y="0" width="560" height="220" fill="#131954" />
              <rect x="0" y="0" width="560" height="220" fill="url(#kioSkyGlow)" />

              {/* Bụi sao nền */}
              {dustDots.map((d, idx) => (
                <circle
                  key={`dust-${idx}`}
                  cx={d.cx}
                  cy={d.cy}
                  r={d.r}
                  fill="#e0f2fe"
                  opacity={d.op}
                />
              ))}

              {/* Đường chòm sao nối các ngày đã giúp bạn */}
              {helpedStars.length >= 2 &&
                helpedStars.slice(0, -1).map((s, idx) => {
                  const next = helpedStars[idx + 1];
                  return (
                    <line
                      key={`const-${s.ymd}-${next.ymd}`}
                      x1={s.x}
                      y1={s.y}
                      x2={next.x}
                      y2={next.y}
                      stroke="#8fd3ff"
                      strokeWidth="1.6"
                      strokeDasharray="4 4"
                      strokeOpacity="0.72"
                    />
                  );
                })}

              {/* Các ngày trong tháng */}
              {stars.map((s) => {
                const isLit = Boolean(s.entry);
                const helped = Boolean(s.entry?.helped_nickname);
                return (
                  <g
                    key={s.ymd}
                    className={s.isFuture ? 'cursor-default opacity-35' : 'cursor-pointer'}
                    onClick={() => {
                      if (!s.isFuture) onSelectDate(s.ymd);
                    }}
                    onMouseEnter={() => {
                      if (!s.isFuture) {
                        setHoveredDay({
                          ymd: s.ymd,
                          day: s.day,
                          x: s.x,
                          y: s.y,
                          entry: s.entry,
                        });
                      }
                    }}
                    onMouseLeave={() => setHoveredDay(null)}
                  >
                    {/* Vòng nét đứt đánh dấu ngày hôm nay */}
                    {s.isToday && (
                      <circle
                        cx={s.x}
                        cy={s.y}
                        r={isLit ? 15 : 11}
                        fill="none"
                        stroke="#8fd3ff"
                        strokeWidth="1.4"
                        strokeDasharray="3 3"
                      />
                    )}

                    {isLit ? (
                      <>
                        <circle cx={s.x} cy={s.y} r={helped ? 14 : 11} fill="url(#kioStarHalo)" />
                        <path
                          d={fourPointStarPath(s.x, s.y, helped ? 9.5 : 8, helped ? 3.2 : 2.8)}
                          fill="#ffc93c"
                          stroke="#fffbeb"
                          strokeWidth="0.7"
                        />
                        {helped && (
                          <circle
                            cx={s.x + 8}
                            cy={s.y - 7}
                            r="2.4"
                            fill="#8fd3ff"
                            stroke="#131954"
                            strokeWidth="0.8"
                          />
                        )}
                      </>
                    ) : (
                      <circle
                        cx={s.x}
                        cy={s.y}
                        r={s.isToday ? 3.6 : 2.4}
                        fill={s.isToday ? '#8fd3ff' : '#cbd5e1'}
                        opacity={s.isToday ? 0.95 : 0.35}
                      />
                    )}

                    <text
                      x={s.x}
                      y={s.y + (isLit ? 17 : 13)}
                      textAnchor="middle"
                      fontSize="8.5"
                      fontWeight={isLit || s.isToday ? '700' : '500'}
                      fill={isLit ? '#fef3c7' : s.isToday ? '#bae6fd' : '#94a3b8'}
                    >
                      {s.day}
                    </text>
                  </g>
                );
              })}
            </svg>

            {/* Tooltip nổi khi di chuột vào ngôi sao */}
            {hoveredDay && (
              <div
                className="pointer-events-none absolute z-10 max-w-[210px] rounded-xl border border-white/25 bg-slate-950/90 px-3 py-2 text-[11px] text-white shadow-lg backdrop-blur"
                style={{
                  left: `${Math.min(72, Math.max(4, (hoveredDay.x / 560) * 100 - 12))}%`,
                  top: hoveredDay.y > 125 ? '8px' : undefined,
                  bottom: hoveredDay.y <= 125 ? '8px' : undefined,
                }}
              >
                <div className="font-extrabold text-[#ffc93c]">
                  Ngày {hoveredDay.ymd.split('-').reverse().join('/')}
                </div>
                {hoveredDay.entry ? (
                  <div className="mt-0.5 space-y-0.5 text-slate-200">
                    <div>Môn: {hoveredDay.entry.subject_name || 'Tự học'}</div>
                    {hoveredDay.entry.helped_nickname && (
                      <div className="text-[#8fd3ff]">
                        Chòm sao giúp bạn: {hoveredDay.entry.helped_nickname}
                      </div>
                    )}
                    <div className="text-[10px] text-slate-400">Bấm để mở xem hoặc sửa</div>
                  </div>
                ) : (
                  <div className="mt-0.5 text-slate-300">
                    Chưa thắp sao — bấm để ghi nhật ký ngày này
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-indigo-100/90">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2.5 w-2.5 rotate-45 bg-[#ffc93c]" /> Ngày đã ghi
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-0.5 w-4 border-t-2 border-dashed border-[#8fd3ff]" /> Chòm sao giúp bạn
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2.5 w-2.5 rounded-full border border-dashed border-[#8fd3ff]" /> Hôm nay
              </span>
            </div>
            <span className="text-[10px] text-sky-200">Bấm vào bất kỳ ngày nào để mở trang</span>
          </div>
        </div>
      </div>
    </section>
  );
}
