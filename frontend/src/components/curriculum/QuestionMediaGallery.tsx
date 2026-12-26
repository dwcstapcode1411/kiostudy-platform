'use client';

import React, { useEffect, useState } from 'react';
import { Maximize2, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { API_BASE } from '@/lib/api';

export type QuestionMediaSlot =
  | 'QUESTION'
  | 'EXPLANATION'
  | 'OPTION_A'
  | 'OPTION_B'
  | 'OPTION_C'
  | 'OPTION_D';

export interface QuestionMediaItem {
  id?: number;
  slot: QuestionMediaSlot;
  url?: string;
  image_base64?: string;
  external_url?: string | null;
  caption?: string | null;
  alt_text?: string | null;
}

export const MEDIA_SLOT_LABELS: Record<QuestionMediaSlot, string> = {
  QUESTION: 'Đề bài',
  EXPLANATION: 'Lời giải',
  OPTION_A: 'Đáp án A',
  OPTION_B: 'Đáp án B',
  OPTION_C: 'Đáp án C',
  OPTION_D: 'Đáp án D',
};

export function resolveMediaSrc(item: QuestionMediaItem): string {
  if (item.image_base64) return item.image_base64;
  if (item.external_url) return item.external_url;
  if (item.url) {
    if (item.url.startsWith('http://') || item.url.startsWith('https://') || item.url.startsWith('data:')) {
      return item.url;
    }
    return `${API_BASE}${item.url.startsWith('/') ? '' : '/'}${item.url}`;
  }
  return '';
}

/**
 * Nén ảnh từ HTMLCanvasElement sang WebP <= 300KB (chiều rộng tối đa 1200px), giữ độ nét cho hình vẽ/đồ thị
 */
export function compressCanvasToWebPDataUrl(
  sourceCanvas: HTMLCanvasElement,
  maxWidth = 1200,
  maxBytes = 300 * 1024
): { dataUrl: string; sizeBytes: number } {
  let targetW = sourceCanvas.width;
  let targetH = sourceCanvas.height;
  if (targetW > maxWidth) {
    const ratio = maxWidth / targetW;
    targetW = Math.round(targetW * ratio);
    targetH = Math.max(1, Math.round(targetH * ratio));
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = targetW;
  outCanvas.height = targetH;
  const ctx = outCanvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(sourceCanvas, 0, 0, targetW, targetH);
  }

  const qualities = [0.9, 0.82, 0.72, 0.6, 0.48, 0.35];
  let best = outCanvas.toDataURL('image/webp', 0.85);
  const estimateBytes = (du: string) => Math.ceil((du.split(',')[1]?.length || 0) * 0.75);

  for (const q of qualities) {
    const candidate = outCanvas.toDataURL('image/webp', q);
    best = candidate;
    if (estimateBytes(candidate) <= maxBytes) {
      break;
    }
  }

  // Fallback nếu trình duyệt cũ không hỗ trợ WebP encoder
  if (!best.startsWith('data:image/webp')) {
    best = outCanvas.toDataURL('image/jpeg', 0.8);
  }

  return { dataUrl: best, sizeBytes: estimateBytes(best) };
}

export async function compressImageFileToWebPDataUrl(
  file: File | Blob,
  maxWidth = 1200,
  maxBytes = 300 * 1024
): Promise<{ dataUrl: string; sizeBytes: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const objUrl = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || img.width;
        canvas.height = img.naturalHeight || img.height;
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(img, 0, 0);
        URL.revokeObjectURL(objUrl);
        resolve(compressCanvasToWebPDataUrl(canvas, maxWidth, maxBytes));
      } catch (err) {
        URL.revokeObjectURL(objUrl);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      reject(new Error('Không thể đọc tệp ảnh này.'));
    };
    img.src = objUrl;
  });
}

interface QuestionMediaGalleryProps {
  media?: QuestionMediaItem[] | null;
  slot?: QuestionMediaSlot;
  compact?: boolean;
  className?: string;
}

export default function QuestionMediaGallery({
  media,
  slot = 'QUESTION',
  compact = false,
  className = '',
}: QuestionMediaGalleryProps) {
  const [lightboxItem, setLightboxItem] = useState<QuestionMediaItem | null>(null);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    if (!lightboxItem) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxItem(null);
      if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))));
      if (e.key === '-') setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxItem]);

  const filtered = (media || []).filter((m) => (m.slot || 'QUESTION') === slot && resolveMediaSrc(m));
  if (filtered.length === 0) return null;

  return (
    <>
      <div
        className={`flex flex-wrap gap-3 ${compact ? 'mt-2' : 'mt-3'} ${className}`}
        onClick={(e) => e.stopPropagation()}
      >
        {filtered.map((item, idx) => {
          const src = resolveMediaSrc(item);
          return (
            <figure
              key={item.id ?? `${slot}-${idx}`}
              className={`group relative overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm ${
                compact ? 'max-w-[220px] p-1.5' : 'max-w-md p-2'
              }`}
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setZoom(1);
                  setLightboxItem(item);
                }}
                className="relative block w-full overflow-hidden rounded-xl bg-white text-left focus:outline-none focus:ring-2 focus:ring-sky-500"
                title="Bấm để phóng to hình minh họa"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={src}
                  alt={item.alt_text || item.caption || 'Hình minh họa câu hỏi'}
                  loading="lazy"
                  className={`mx-auto rounded-lg object-contain transition group-hover:scale-[1.01] ${
                    compact ? 'max-h-32 w-auto' : 'max-h-72 w-auto'
                  }`}
                />
                <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-lg bg-slate-900/75 px-2 py-1 text-[10px] font-extrabold text-white opacity-90 backdrop-blur-sm group-hover:bg-sky-600">
                  <Maximize2 className="h-3 w-3" />
                  <span>Phóng to</span>
                </span>
              </button>
              {item.caption && (
                <figcaption className="mt-1.5 px-1 text-center text-[11px] font-semibold text-slate-600">
                  {item.caption}
                </figcaption>
              )}
            </figure>
          );
        })}
      </div>

      {/* Lightbox phóng to hình minh họa (PC + Mobile) */}
      {lightboxItem && (
        <div
          className="fixed inset-0 z-[120] flex flex-col bg-slate-950/90 p-3 backdrop-blur-md sm:p-6"
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxItem(null)}
        >
          <div
            className="mx-auto flex w-full max-w-5xl items-center justify-between gap-2 rounded-2xl bg-slate-900/90 px-4 py-2.5 text-white ring-1 ring-white/15"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="min-w-0 truncate text-xs font-extrabold sm:text-sm">
              {lightboxItem.caption || `Hình minh họa (${MEDIA_SLOT_LABELS[lightboxItem.slot]})`}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                className="rounded-xl bg-white/10 p-2 text-white hover:bg-white/20"
                title="Thu nhỏ"
              >
                <ZoomOut className="h-4 w-4" />
              </button>
              <span className="min-w-[48px] text-center font-mono text-xs font-extrabold">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                className="rounded-xl bg-white/10 p-2 text-white hover:bg-white/20"
                title="Phóng to"
              >
                <ZoomIn className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                className="rounded-xl bg-white/10 p-2 text-white hover:bg-white/20"
                title="Mặc định 100%"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setLightboxItem(null)}
                className="ml-1 rounded-xl bg-rose-600 p-2 text-white hover:bg-rose-700"
                title="Đóng"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div
            className="mt-3 flex flex-1 items-center justify-center overflow-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="rounded-2xl bg-white p-3 shadow-2xl">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={resolveMediaSrc(lightboxItem)}
                alt={lightboxItem.alt_text || lightboxItem.caption || 'Hình phóng to'}
                style={{
                  transform: `scale(${zoom})`,
                  transformOrigin: 'center center',
                }}
                className="max-h-[75vh] max-w-[88vw] object-contain transition-transform duration-150"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
