'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Loader2,
  RotateCw,
  Scissors,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  compressCanvasToWebPDataUrl,
  MEDIA_SLOT_LABELS,
  type QuestionMediaSlot,
} from './QuestionMediaGallery';

export interface DocxExtractedImageRef {
  media_index: number;
  file_name: string;
  mime_type?: string;
  size_bytes?: number;
  data_url: string;
}

interface ImageCropperModalProps {
  open: boolean;
  sourceType: 'IMAGE' | 'PDF' | 'DOCX';
  files: File[];
  docxImages?: DocxExtractedImageRef[];
  initialPage?: number;
  defaultSlot?: QuestionMediaSlot;
  defaultCaption?: string;
  onConfirm: (result: {
    slot: QuestionMediaSlot;
    image_base64: string;
    caption: string;
    size_bytes: number;
  }) => void;
  onClose: () => void;
}

interface CropRect {
  x: number; // 0..1 normalized
  y: number; // 0..1 normalized
  w: number; // 0..1 normalized
  h: number; // 0..1 normalized
}

type DragMode = 'NONE' | 'NEW' | 'MOVE' | 'NW' | 'NE' | 'SW' | 'SE';

export default function ImageCropperModal({
  open,
  sourceType,
  files,
  docxImages = [],
  initialPage = 1,
  defaultSlot = 'QUESTION',
  defaultCaption = '',
  onConfirm,
  onClose,
}: ImageCropperModalProps) {
  const [totalPages, setTotalPages] = useState(1);
  const [currentPage, setCurrentPage] = useState(1);
  const [rotation, setRotation] = useState(0); // 0 | 90 | 180 | 270
  const [viewZoom, setViewZoom] = useState(1);
  const [loadingPage, setLoadingPage] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [slot, setSlot] = useState<QuestionMediaSlot>(defaultSlot);
  const [caption, setCaption] = useState(defaultCaption);
  const [cropRect, setCropRect] = useState<CropRect>({ x: 0.1, y: 0.12, w: 0.8, h: 0.55 });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const pdfDocRef = useRef<unknown>(null);

  const dragModeRef = useRef<DragMode>('NONE');
  const dragStartRef = useRef<{ px: number; py: number; rect: CropRect }>({
    px: 0,
    py: 0,
    rect: { x: 0.1, y: 0.12, w: 0.8, h: 0.55 },
  });

  useEffect(() => {
    if (!open) return;
    setSlot(defaultSlot);
    setCaption(defaultCaption);
    setRotation(0);
    setViewZoom(1);
    setCropRect({ x: 0.1, y: 0.12, w: 0.8, h: 0.55 });
    setLoadError(null);
  }, [open, defaultSlot, defaultCaption]);

  // Nạp tổng số trang theo loại nguồn (Ảnh / PDF / DOCX)
  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    async function initSource() {
      setLoadingPage(true);
      setLoadError(null);
      try {
        if (sourceType === 'IMAGE') {
          const cnt = Math.max(1, files.length);
          if (!cancelled) {
            setTotalPages(cnt);
            setCurrentPage(Math.min(cnt, Math.max(1, initialPage)));
          }
        } else if (sourceType === 'DOCX') {
          const cnt = Math.max(1, docxImages.length);
          if (!cancelled) {
            setTotalPages(cnt);
            setCurrentPage(Math.min(cnt, Math.max(1, initialPage)));
          }
        } else if (sourceType === 'PDF' && files[0]) {
          // Dynamic import client-side để tránh lỗi SSR/canvas trên Next.js build
          const pdfjsLib = await import('pdfjs-dist');
          pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
          const buf = await files[0].arrayBuffer();
          const task = pdfjsLib.getDocument({ data: buf });
          const doc = await task.promise;
          if (!cancelled) {
            pdfDocRef.current = doc;
            const cnt = Math.max(1, doc.numPages);
            setTotalPages(cnt);
            setCurrentPage(Math.min(cnt, Math.max(1, initialPage)));
          }
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error
              ? `Không thể hiển thị tài liệu gốc để cắt hình: ${err.message}`
              : 'Không thể hiển thị tài liệu gốc.'
          );
        }
      } finally {
        if (!cancelled) setLoadingPage(false);
      }
    }

    void initSource();
    return () => {
      cancelled = true;
    };
  }, [open, sourceType, files, docxImages.length, initialPage]);

  // Vẽ trang hiện tại lên <canvas> với độ phân giải sắc nét + xoay 90 độ
  const renderCurrentPage = useCallback(async () => {
    if (!open || !canvasRef.current) return;
    setLoadingPage(true);
    setLoadError(null);
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    try {
      if (sourceType === 'PDF') {
        const doc = pdfDocRef.current as {
          numPages: number;
          getPage: (n: number) => Promise<{
            getViewport: (o: { scale: number; rotation?: number }) => {
              width: number;
              height: number;
            };
            render: (o: {
              canvasContext: CanvasRenderingContext2D;
              viewport: unknown;
            }) => { promise: Promise<void> };
          }>;
        } | null;
        if (!doc) return;
        const pageNum = Math.min(doc.numPages, Math.max(1, currentPage));
        const page = await doc.getPage(pageNum);
        const viewport = page.getViewport({ scale: 1.8, rotation });
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport }).promise;
      } else {
        // IMAGE hoặc DOCX extracted image
        let imgSrc = '';
        let revokeAfter = false;
        if (sourceType === 'IMAGE') {
          const f = files[Math.min(files.length - 1, Math.max(0, currentPage - 1))];
          if (!f) return;
          imgSrc = URL.createObjectURL(f);
          revokeAfter = true;
        } else {
          const dImg = docxImages[Math.min(docxImages.length - 1, Math.max(0, currentPage - 1))];
          if (!dImg) return;
          imgSrc = dImg.data_url;
        }

        await new Promise<void>((resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            const natW = img.naturalWidth || img.width;
            const natH = img.naturalHeight || img.height;
            const maxDim = 1800;
            const scale = Math.min(1, maxDim / Math.max(natW, natH));
            const drawW = Math.round(natW * scale);
            const drawH = Math.round(natH * scale);

            const rad = (rotation * Math.PI) / 180;
            const swap = rotation === 90 || rotation === 270;
            canvas.width = swap ? drawH : drawW;
            canvas.height = swap ? drawW : drawH;

            ctx.save();
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.translate(canvas.width / 2, canvas.height / 2);
            ctx.rotate(rad);
            ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
            ctx.restore();
            if (revokeAfter) URL.revokeObjectURL(imgSrc);
            resolve();
          };
          img.onerror = () => {
            if (revokeAfter) URL.revokeObjectURL(imgSrc);
            reject(new Error('Không thể đọc ảnh trang đề gốc.'));
          };
          img.src = imgSrc;
        });
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Lỗi hiển thị trang đề gốc.');
    } finally {
      setLoadingPage(false);
    }
  }, [open, sourceType, currentPage, rotation, files, docxImages]);

  useEffect(() => {
    void renderCurrentPage();
  }, [renderCurrentPage]);

  const getRelativePoint = (clientX: number, clientY: number) => {
    const el = stageRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    return { x, y };
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>, mode: DragMode) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getRelativePoint(e.clientX, e.clientY);
    dragModeRef.current = mode;
    dragStartRef.current = { px: pt.x, py: pt.y, rect: { ...cropRect } };
    if (mode === 'NEW') {
      setCropRect({ x: pt.x, y: pt.y, w: 0.02, h: 0.02 });
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const mode = dragModeRef.current;
    if (mode === 'NONE') return;
    const pt = getRelativePoint(e.clientX, e.clientY);
    const start = dragStartRef.current;
    const dx = pt.x - start.px;
    const dy = pt.y - start.py;
    const minSize = 0.04;

    if (mode === 'NEW') {
      const x = Math.min(start.px, pt.x);
      const y = Math.min(start.py, pt.y);
      const w = Math.max(minSize, Math.abs(pt.x - start.px));
      const h = Math.max(minSize, Math.abs(pt.y - start.py));
      setCropRect({ x, y, w: Math.min(1 - x, w), h: Math.min(1 - y, h) });
      return;
    }

    if (mode === 'MOVE') {
      const nx = Math.max(0, Math.min(1 - start.rect.w, start.rect.x + dx));
      const ny = Math.max(0, Math.min(1 - start.rect.h, start.rect.y + dy));
      setCropRect({ ...start.rect, x: nx, y: ny });
      return;
    }

    let { x, y, w, h } = start.rect;
    const right = x + w;
    const bottom = y + h;

    if (mode === 'NW') {
      const nx = Math.max(0, Math.min(right - minSize, x + dx));
      const ny = Math.max(0, Math.min(bottom - minSize, y + dy));
      x = nx;
      y = ny;
      w = right - nx;
      h = bottom - ny;
    } else if (mode === 'NE') {
      const ny = Math.max(0, Math.min(bottom - minSize, y + dy));
      const nRight = Math.min(1, Math.max(x + minSize, right + dx));
      y = ny;
      w = nRight - x;
      h = bottom - ny;
    } else if (mode === 'SW') {
      const nx = Math.max(0, Math.min(right - minSize, x + dx));
      const nBottom = Math.min(1, Math.max(y + minSize, bottom + dy));
      x = nx;
      w = right - nx;
      h = nBottom - y;
    } else if (mode === 'SE') {
      const nRight = Math.min(1, Math.max(x + minSize, right + dx));
      const nBottom = Math.min(1, Math.max(y + minSize, bottom + dy));
      w = nRight - x;
      h = nBottom - y;
    }

    setCropRect({ x, y, w, h });
  };

  const handleStagePointerUp = () => {
    dragModeRef.current = 'NONE';
  };

  const handleConfirmCrop = () => {
    const srcCanvas = canvasRef.current;
    if (!srcCanvas || srcCanvas.width === 0 || srcCanvas.height === 0) return;

    const sx = Math.round(cropRect.x * srcCanvas.width);
    const sy = Math.round(cropRect.y * srcCanvas.height);
    const sw = Math.max(16, Math.round(cropRect.w * srcCanvas.width));
    const sh = Math.max(16, Math.round(cropRect.h * srcCanvas.height));

    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = sw;
    cropCanvas.height = sh;
    const ctx = cropCanvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, sw, sh);
    ctx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

    const compressed = compressCanvasToWebPDataUrl(cropCanvas, 1200, 300 * 1024);
    onConfirm({
      slot,
      image_base64: compressed.dataUrl,
      caption: caption.trim(),
      size_bytes: compressed.sizeBytes,
    });
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/70 p-2 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-[#1B3142] px-4 py-3 text-white sm:px-5">
          <div className="flex items-center gap-2.5">
            <Scissors className="h-5 w-5 text-amber-400" />
            <div>
              <h3 className="text-sm font-extrabold sm:text-base">
                Cắt hình minh họa trực tiếp từ đề gốc
              </h3>
              <p className="text-[11px] text-sky-100">
                Kéo khung trên trang đề (chuột hoặc cảm ứng) · Tự nén WebP &le; 300KB siêu nét
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-white/10 p-1.5 text-white hover:bg-white/20"
            aria-label="Đóng"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Thanh công cụ chọn trang + phóng to + xoay */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="rounded-xl border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="rounded-xl bg-white px-3 py-1.5 text-xs font-extrabold text-slate-900 ring-1 ring-slate-200">
              {sourceType === 'DOCX' ? 'Ảnh' : 'Trang'} {currentPage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="rounded-xl border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setViewZoom((z) => Math.max(0.6, Number((z - 0.2).toFixed(2))))}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
            >
              <ZoomOut className="h-3.5 w-3.5" /> Thu nhỏ
            </button>
            <span className="min-w-[44px] text-center font-mono text-xs font-extrabold text-slate-700">
              {Math.round(viewZoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setViewZoom((z) => Math.min(2.2, Number((z + 0.2).toFixed(2))))}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
            >
              <ZoomIn className="h-3.5 w-3.5" /> Phóng to
            </button>
            <button
              type="button"
              onClick={() => setRotation((r) => (r + 90) % 360)}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
            >
              <RotateCw className="h-3.5 w-3.5" /> Xoay 90°
            </button>
            <button
              type="button"
              onClick={() => setCropRect({ x: 0.02, y: 0.02, w: 0.96, h: 0.96 })}
              className="rounded-xl border border-sky-300 bg-sky-50 px-2.5 py-1.5 text-xs font-extrabold text-sky-900 hover:bg-sky-100"
            >
              Chọn toàn ảnh
            </button>
          </div>
        </div>

        {/* Vùng Canvas & Khung kéo cắt */}
        <div className="relative flex flex-1 items-start justify-center overflow-auto bg-slate-800 p-4">
          {loadingPage && (
            <div className="absolute inset-0 z-30 flex items-center justify-center bg-slate-900/60 text-white">
              <div className="inline-flex items-center gap-2 rounded-2xl bg-slate-900 px-4 py-2.5 text-xs font-extrabold shadow-lg">
                <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                <span>Đang hiển thị trang đề gốc...</span>
              </div>
            </div>
          )}

          {loadError ? (
            <div className="my-12 rounded-2xl border border-rose-300 bg-rose-50 px-5 py-4 text-sm font-bold text-rose-800">
              {loadError}
            </div>
          ) : (
            <div
              ref={stageRef}
              onPointerDown={(e) => handleStagePointerDown(e, 'NEW')}
              onPointerMove={handleStagePointerMove}
              onPointerUp={handleStagePointerUp}
              style={{ width: `${Math.round(680 * viewZoom)}px` }}
              className="relative max-w-none select-none touch-none shadow-2xl"
            >
              <canvas ref={canvasRef} className="block h-auto w-full rounded bg-white" />

              {/* Khung vùng chọn kéo được + 4 góc resize */}
              <div
                onPointerDown={(e) => handleStagePointerDown(e, 'MOVE')}
                style={{
                  left: `${cropRect.x * 100}%`,
                  top: `${cropRect.y * 100}%`,
                  width: `${cropRect.w * 100}%`,
                  height: `${cropRect.h * 100}%`,
                  boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.55)',
                }}
                className="absolute cursor-move border-2 border-amber-400 bg-amber-300/10"
              >
                <span className="pointer-events-none absolute -top-6 left-0 rounded bg-amber-500 px-2 py-0.5 text-[10px] font-extrabold text-slate-950 shadow">
                  Vùng cắt hình
                </span>
                {/* 4 góc kéo chỉnh kích thước */}
                {(
                  [
                    { mode: 'NW' as DragMode, pos: '-left-2 -top-2 cursor-nwse-resize' },
                    { mode: 'NE' as DragMode, pos: '-right-2 -top-2 cursor-nesw-resize' },
                    { mode: 'SW' as DragMode, pos: '-left-2 -bottom-2 cursor-nesw-resize' },
                    { mode: 'SE' as DragMode, pos: '-right-2 -bottom-2 cursor-nwse-resize' },
                  ] as const
                ).map((h) => (
                  <div
                    key={h.mode}
                    onPointerDown={(e) => handleStagePointerDown(e, h.mode)}
                    className={`absolute h-4 w-4 rounded-full border-2 border-white bg-amber-500 shadow ${h.pos}`}
                  />
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer: Chọn vị trí gắn + Chú thích + Nút Cắt & Gắn */}
        <div className="flex flex-wrap items-end justify-between gap-3 border-t border-slate-200 bg-white px-4 py-3.5 sm:px-5">
          <div className="flex flex-1 flex-wrap gap-3">
            <div className="min-w-[150px]">
              <label className="mb-1 block text-[11px] font-extrabold text-slate-700">
                Vị trí gắn hình
              </label>
              <select
                value={slot}
                onChange={(e) => setSlot(e.target.value as QuestionMediaSlot)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-extrabold text-slate-900"
              >
                {(Object.keys(MEDIA_SLOT_LABELS) as QuestionMediaSlot[]).map((k) => (
                  <option key={k} value={k}>
                    {MEDIA_SLOT_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-[200px] flex-1">
              <label className="mb-1 block text-[11px] font-extrabold text-slate-700">
                Chú thích hình (tùy chọn)
              </label>
              <input
                type="text"
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="VD: Đồ thị hàm số y = ax^3 + bx^2 + cx + d"
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-extrabold text-slate-700 hover:bg-slate-100"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={loadingPage || Boolean(loadError)}
              onClick={handleConfirmCrop}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#3B7A14] px-5 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-emerald-800 disabled:opacity-50"
            >
              <Check className="h-4 w-4" />
              <span>Cắt &amp; Gắn vào câu hỏi</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
