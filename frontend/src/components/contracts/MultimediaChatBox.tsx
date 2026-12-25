'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Download,
  FileText,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  RotateCw,
  Send,
  ShieldCheck,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { API_BASE, apiFetch, ApiError, getToken } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { createNamespaceSocket, disconnectSocket } from '@/lib/socket';
import RichContent from '@/components/RichContent';
import { useToast } from '@/components/ui/ToastProvider';

export interface ChatAttachmentMeta {
  id: number;
  message_id: number;
  category: 'ASSIGNMENT' | 'SUBMISSION' | 'MATERIAL';
  file_name: string;
  mime_type: string;
  file_size: number;
  safety_flagged: boolean;
  safety_note: string | null;
  is_graded?: boolean;
  download_url: string;
  created_at: string;
}

export interface ChatMessageItem {
  id: number;
  channel_key: string;
  sender_id: number;
  sender_name: string;
  receiver_id: number;
  content_sanitized: string;
  blocked_pii: boolean;
  message_type?: 'TEXT' | 'ATTACHMENT' | 'AI_GRADING_CARD';
  metadata_json?: Record<string, unknown> | null;
  attachments?: ChatAttachmentMeta[];
  created_at: string;
}

const CATEGORY_TABS = [
  { id: 'ALL', label: 'Tất cả' },
  { id: 'ASSIGNMENT', label: 'Bài tập giao' },
  { id: 'SUBMISSION', label: 'Bài nộp' },
  { id: 'MATERIAL', label: 'Tài liệu' },
  { id: 'GRADING', label: 'Kết quả AI chấm' },
] as const;

const CATEGORY_BADGE: Record<string, { label: string; cls: string }> = {
  ASSIGNMENT: { label: 'Bài tập giao', cls: 'bg-sky-100 text-sky-800' },
  SUBMISSION: { label: 'Bài nộp học sinh', cls: 'bg-amber-100 text-amber-900' },
  MATERIAL: { label: 'Tài liệu tham khảo', cls: 'bg-emerald-100 text-emerald-800' },
};

async function compressImageToWebp(file: File, maxBytes = 350 * 1024): Promise<File> {
  if (!file.type.startsWith('image/') || file.size <= maxBytes) return file;
  try {
    const imgUrl = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = imgUrl;
    });
    URL.revokeObjectURL(imgUrl);

    const maxDim = 1600;
    let width = img.width;
    let height = img.height;
    if (width > maxDim || height > maxDim) {
      const ratio = Math.min(maxDim / width, maxDim / height);
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, width, height);

    let quality = 0.82;
    let blob: Blob | null = null;
    while (quality >= 0.45) {
      blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/webp', quality));
      if (blob && blob.size <= maxBytes) break;
      quality -= 0.12;
    }

    if (!blob || blob.size >= file.size) return file;
    const baseName = file.name.replace(/\.[^/.]+$/, '') || 'bai-lam';
    return new File([blob], `${baseName}.webp`, { type: 'image/webp' });
  } catch {
    return file;
  }
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function MultimediaChatBox({
  channelKey,
  receiverId,
  compact = false,
  onTriggerAiGrade,
}: {
  channelKey: string;
  receiverId: number;
  compact?: boolean;
  onTriggerAiGrade?: (attachment: ChatAttachmentMeta) => void;
}) {
  const { user } = useAuth();
  const toast = useToast();

  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [textInput, setTextInput] = useState<string>('');
  const [sending, setSending] = useState<boolean>(false);

  // Attachment upload state
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [uploadCategory, setUploadCategory] = useState<'ASSIGNMENT' | 'SUBMISSION' | 'MATERIAL'>(
    user?.role === 'MENTOR' ? 'ASSIGNMENT' : 'SUBMISSION'
  );
  const [isDragging, setIsDragging] = useState<boolean>(false);

  // Authenticated blob URL cache for image previews
  const [blobUrls, setBlobUrls] = useState<Record<number, string>>({});
  const [lightbox, setLightbox] = useState<{
    url: string;
    fileName: string;
    zoom: number;
    rotate: number;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  const loadMessages = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ messages: ChatMessageItem[] }>(
        `/api/contracts/chat/${encodeURIComponent(channelKey)}?category=${encodeURIComponent(categoryFilter)}`
      );
      setMessages(res.messages || []);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Không thể tải lịch sử trao đổi.');
    } finally {
      setLoading(false);
    }
  }, [channelKey, categoryFilter, toast]);

  useEffect(() => {
    void loadMessages();
  }, [loadMessages]);

  // Socket.IO realtime updates
  useEffect(() => {
    const socket = createNamespaceSocket('/contract-chat');

    const handleConnect = () => {
      socket.emit('contract:join', { channelKey });
    };

    const handleIncoming = (payload: ChatMessageItem) => {
      if (payload.channel_key && payload.channel_key !== channelKey) return;
      setMessages((prev) => {
        if (prev.some((m) => m.id === payload.id)) return prev;
        return [...prev, payload];
      });
    };

    socket.on('connect', handleConnect);
    socket.on('contract:new_message', handleIncoming);
    return () => {
      disconnectSocket(socket);
    };
  }, [channelKey]);

  // Lazy fetch authenticated image blobs for thumbnails
  useEffect(() => {
    const token = getToken();
    if (!token) return;
    const base = API_BASE;

    const imageAtts: ChatAttachmentMeta[] = [];
    for (const m of messages) {
      for (const att of m.attachments || []) {
        if (att.mime_type.startsWith('image/') && !blobUrls[att.id]) {
          imageAtts.push(att);
        }
      }
    }
    if (imageAtts.length === 0) return;

    let cancelled = false;
    (async () => {
      for (const att of imageAtts) {
        try {
          const resp = await fetch(`${base}${att.download_url}`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!resp.ok) continue;
          const blob = await resp.blob();
          const objUrl = URL.createObjectURL(blob);
          if (!cancelled) {
            setBlobUrls((prev) => ({ ...prev, [att.id]: objUrl }));
          }
        } catch {
          // ignore
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [messages, blobUrls]);

  async function handleDownloadFile(att: ChatAttachmentMeta) {
    const token = getToken();
    const base = API_BASE;
    try {
      const resp = await fetch(`${base}${att.download_url}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) {
        toast.error('Không thể tải xuống tệp này.');
        return;
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = att.file_name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch {
      toast.error('Không thể tải xuống tệp đính kèm.');
    }
  }

  async function handleSelectFile(rawFile: File | null) {
    if (!rawFile) return;
    const allowed = [
      'image/jpeg',
      'image/png',
      'image/webp',
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ];
    if (!allowed.includes(rawFile.type)) {
      toast.error('Chỉ hỗ trợ ảnh JPG, PNG, WebP hoặc tệp PDF, DOCX.');
      return;
    }
    const processed = rawFile.type.startsWith('image/')
      ? await compressImageToWebp(rawFile)
      : rawFile;
    if (processed.size > 4 * 1024 * 1024) {
      toast.error('Tệp vượt quá giới hạn tối đa 4MB.');
      return;
    }
    setPendingFile(processed);
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!pendingFile && !textInput.trim()) return;

    setSending(true);
    try {
      if (pendingFile) {
        const fd = new FormData();
        fd.append('file', pendingFile);
        fd.append('category', uploadCategory);
        fd.append('receiver_id', String(receiverId));
        if (textInput.trim()) fd.append('caption', textInput.trim());

        const token = getToken();
        const resp = await fetch(
          `${API_BASE}/api/contracts/chat/${encodeURIComponent(channelKey)}/upload`,
          {
            method: 'POST',
            headers: token ? { Authorization: `Bearer ${token}` } : {},
            body: fd,
          }
        );
        const json = (await resp.json()) as { message?: string; error?: string; data?: ChatMessageItem };
        if (!resp.ok) {
          throw new Error(json.error || 'Không thể gửi tệp đính kèm.');
        }
        if (json.data) {
          setMessages((prev) =>
            prev.some((m) => m.id === json.data!.id) ? prev : [...prev, json.data!]
          );
        }
        setPendingFile(null);
        setTextInput('');
        toast.success(json.message || 'Đã gửi tệp đính kèm!');
      } else {
        const res = await apiFetch<{ message: string; data: ChatMessageItem }>(
          `/api/contracts/chat/${encodeURIComponent(channelKey)}`,
          {
            method: 'POST',
            body: { receiver_id: receiverId, content: textInput.trim() },
          }
        );
        setMessages((prev) =>
          prev.some((m) => m.id === res.data.id) ? prev : [...prev, res.data]
        );
        setTextInput('');
        if (res.data.blocked_pii) {
          toast.info(res.message);
        }
      }
      setTimeout(() => scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 100);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể gửi tin nhắn.');
    } finally {
      setSending(false);
    }
  }

  const isMentor = user?.role === 'MENTOR' || user?.role === 'SUPER_ADMIN';

  return (
    <div
      className="flex flex-col overflow-hidden rounded-3xl border border-slate-200/90 bg-white shadow-sm"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        const f = e.dataTransfer.files?.[0];
        if (f) void handleSelectFile(f);
      }}
    >
      {/* Header + Filter pills */}
      <div className="border-b border-slate-100 bg-slate-50/80 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-extrabold text-slate-800">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            <span>Hộp thư Bài tập &amp; Trao đổi an toàn (Masked-Phone Proxy)</span>
          </div>
          <span className="text-[11px] font-semibold text-slate-500">
            Hỗ trợ ảnh JPG/PNG/WebP, PDF, DOCX ≤ 4MB • Kéo thả hoặc Ctrl+V
          </span>
        </div>

        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {CATEGORY_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setCategoryFilter(t.id)}
              className={`rounded-full px-3 py-1 text-[11px] transition ${
                categoryFilter === t.id
                  ? 'border border-[#1B3142] bg-[#1B3142] font-semibold text-white shadow-sm'
                  : 'border border-slate-200 bg-white font-semibold text-slate-700 hover:bg-slate-50'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Messages Area */}
      <div
        className={`relative space-y-3 overflow-y-auto border-y border-slate-200/80 bg-[#F4F8FB] p-4 ${
          compact ? 'h-[360px]' : 'h-[440px]'
        }`}
      >
        {isDragging && (
          <div className="absolute inset-2 z-20 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#1B3142] bg-sky-50/95 text-[#1B3142]">
            <ImageIcon className="h-8 w-8 text-[#1B3142]" />
            <p className="mt-2 text-sm font-extrabold">Thả ảnh bài làm hoặc tệp PDF/DOCX vào đây</p>
          </div>
        )}

        {loading ? (
          <div className="flex h-full items-center justify-center gap-2 text-xs font-bold text-slate-600">
            <Loader2 className="h-4 w-4 animate-spin text-[#1B3142]" /> Đang tải tin nhắn...
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center text-xs text-slate-500">
            <Paperclip className="mb-2 h-7 w-7 text-slate-300" />
            Chưa có tin nhắn hay tệp bài tập nào trong mục này.
          </div>
        ) : (
          messages.map((m) => {
            const isMine = m.sender_id === user?.id;

            // Render Thẻ Kết quả AI Chấm bài
            if (m.message_type === 'AI_GRADING_CARD' && m.metadata_json) {
              const meta = m.metadata_json;
              const score = Number(meta.final_score ?? meta.suggested_score ?? 0);
              const axes = (meta.three_axis_errors || {}) as {
                concept_pct?: number;
                operation_pct?: number;
                reading_pct?: number;
              };
              const mistakes = Array.isArray(meta.specific_mistakes)
                ? (meta.specific_mistakes as Array<{ step?: string; issue?: string; fix_hint?: string }>)
                : [];
              const praises = Array.isArray(meta.praise_points)
                ? (meta.praise_points as string[])
                : [];

              return (
                <div
                  key={m.id}
                  className="mx-auto max-w-2xl overflow-hidden rounded-2xl border-2 border-emerald-200 bg-white shadow-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-gradient-to-r from-emerald-50 via-teal-50 to-sky-50 px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Award className="h-5 w-5 text-emerald-600" />
                      <div>
                        <div className="text-xs font-extrabold text-emerald-950">
                          Kết quả chấm bài: {String(meta.assignment_title || 'Bài tập về nhà')}
                        </div>
                        <div className="text-[11px] font-semibold text-slate-500">
                          Cố vấn {m.sender_name} • {new Date(m.created_at).toLocaleString('vi-VN')}
                        </div>
                      </div>
                    </div>
                    <span className="kio-num rounded-xl bg-emerald-600 px-3 py-1 text-sm font-extrabold text-white shadow-sm">
                      {score}/10 điểm
                    </span>
                  </div>

                  <div className="space-y-3 p-4 text-xs">
                    <div className="rounded-xl bg-slate-50 p-3 text-slate-800">
                      <div className="mb-1 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                        Nhận xét của Cố vấn
                      </div>
                      <RichContent content={m.content_sanitized} />
                    </div>

                    {/* 3 trục lỗi */}
                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-xl bg-indigo-50/70 p-2">
                        <div className="kio-num font-extrabold text-indigo-800">
                          {axes.concept_pct ?? 0}%
                        </div>
                        <div className="text-[10px] font-bold text-slate-500">Khái niệm</div>
                      </div>
                      <div className="rounded-xl bg-amber-50/70 p-2">
                        <div className="kio-num font-extrabold text-amber-800">
                          {axes.operation_pct ?? 0}%
                        </div>
                        <div className="text-[10px] font-bold text-slate-500">Thao tác</div>
                      </div>
                      <div className="rounded-xl bg-sky-50/70 p-2">
                        <div className="kio-num font-extrabold text-sky-800">
                          {axes.reading_pct ?? 0}%
                        </div>
                        <div className="text-[10px] font-bold text-slate-500">Đọc hiểu</div>
                      </div>
                    </div>

                    {praises.length > 0 && (
                      <div className="rounded-xl border border-emerald-100 bg-emerald-50/50 p-2.5">
                        <div className="mb-1 font-extrabold text-emerald-800">Điểm làm tốt:</div>
                        <ul className="list-disc space-y-0.5 pl-4 text-slate-700">
                          {praises.map((p, idx) => (
                            <li key={idx}>
                              <RichContent content={p} inline />
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {mistakes.length > 0 && (
                      <div className="rounded-xl border border-rose-100 bg-rose-50/50 p-2.5">
                        <div className="mb-1 font-extrabold text-rose-800">Điểm cần sửa:</div>
                        <div className="space-y-1.5">
                          {mistakes.map((ms, idx) => (
                            <div key={idx} className="text-slate-700">
                              <strong className="text-slate-900">{ms.step}:</strong>{' '}
                              <RichContent content={ms.issue || ''} inline />
                              {ms.fix_hint && (
                                <div className="text-[11px] text-emerald-800">
                                  → Gợi ý: <RichContent content={ms.fix_hint} inline />
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            }

            return (
              <div key={m.id} className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs shadow-sm ${
                    isMine
                      ? 'bg-[#1B3142] text-white'
                      : 'border border-slate-200 bg-white text-slate-800'
                  }`}
                >
                  <div
                    className={`mb-1 flex items-center gap-2 text-[10px] font-semibold ${
                      isMine ? 'text-sky-200' : 'text-slate-500'
                    }`}
                  >
                    <span>{m.sender_name}</span>
                    <span>•</span>
                    <span>
                      {new Date(m.created_at).toLocaleTimeString('vi-VN', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>

                  {m.content_sanitized && (
                    <p className="whitespace-pre-wrap leading-relaxed">{m.content_sanitized}</p>
                  )}

                  {m.blocked_pii && (
                    <div
                      className={`mt-1.5 inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[10px] font-bold ${
                        isMine
                          ? 'bg-amber-400/25 text-amber-100'
                          : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'
                      }`}
                    >
                      <AlertTriangle className="h-3 w-3" /> Đã ẩn SĐT / liên kết ngoài để bảo vệ an toàn
                    </div>
                  )}

                  {/* Attachments — luôn dùng thẻ trắng viền rõ độ tương phản 100% */}
                  {m.attachments && m.attachments.length > 0 && (
                    <div className="mt-2 space-y-2">
                      {m.attachments.map((att) => {
                        const isImg = att.mime_type.startsWith('image/');
                        const imgSrc = blobUrls[att.id];
                        const badge = CATEGORY_BADGE[att.category] || CATEGORY_BADGE.SUBMISSION;

                        return (
                          <div
                            key={att.id}
                            className="overflow-hidden rounded-xl border border-slate-200/90 bg-white p-2.5 text-slate-800 shadow-sm"
                          >
                            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
                              <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${badge.cls}`}>
                                {badge.label}
                              </span>
                              <span className="kio-num text-[10px] font-semibold text-slate-500">
                                {formatFileSize(att.file_size)}
                              </span>
                            </div>

                            {isImg && imgSrc ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setLightbox({
                                    url: imgSrc,
                                    fileName: att.file_name,
                                    zoom: 1,
                                    rotate: 0,
                                  })
                                }
                                className="group relative block overflow-hidden rounded-lg border border-slate-100 bg-slate-50"
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={imgSrc}
                                  alt={att.file_name}
                                  className="max-h-52 w-auto rounded-lg object-contain transition group-hover:scale-[1.02]"
                                />
                              </button>
                            ) : (
                              <div className="flex items-center gap-2 text-slate-800">
                                <FileText className="h-5 w-5 shrink-0 text-[#1B3142]" />
                                <span className="truncate font-bold">{att.file_name}</span>
                              </div>
                            )}

                            {att.safety_flagged && (
                              <div className="mt-1.5 flex items-center gap-1 rounded-lg bg-amber-100 px-2 py-1 text-[10px] font-bold text-amber-900">
                                <AlertTriangle className="h-3 w-3 shrink-0" />
                                <span>{att.safety_note || 'Cảnh báo có thể chứa thông tin liên hệ.'}</span>
                              </div>
                            )}

                            <div className="mt-2 flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void handleDownloadFile(att)}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-800 transition hover:bg-slate-200"
                              >
                                <Download className="h-3 w-3" /> Tải xuống
                              </button>

                              {isMentor && att.category === 'SUBMISSION' && onTriggerAiGrade && (
                                <button
                                  type="button"
                                  onClick={() => onTriggerAiGrade(att)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 px-2.5 py-1 text-[11px] font-extrabold text-white shadow-sm hover:brightness-105"
                                >
                                  <Sparkles className="h-3 w-3" />
                                  {att.is_graded ? 'Chấm lại bằng AI' : 'AI Chấm bài này'}
                                </button>
                              )}

                              {att.is_graded && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-800">
                                  <CheckCircle2 className="h-3 w-3" /> Đã chấm
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
        <div ref={scrollEndRef} />
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => void handleSend(e)}
        className="space-y-2 border-t border-slate-100 bg-white p-3.5"
      >
        {pendingFile && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-200 bg-sky-50/70 px-3 py-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <Paperclip className="h-4 w-4 shrink-0 text-[#1B3142]" />
              <span className="truncate font-extrabold text-slate-900">{pendingFile.name}</span>
              <span className="kio-num text-[11px] text-slate-500">
                ({formatFileSize(pendingFile.size)})
              </span>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={uploadCategory}
                onChange={(e) =>
                  setUploadCategory(e.target.value as 'ASSIGNMENT' | 'SUBMISSION' | 'MATERIAL')
                }
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-bold text-slate-700"
              >
                <option value="SUBMISSION">Bài nộp học sinh</option>
                <option value="ASSIGNMENT">Bài tập giao</option>
                <option value="MATERIAL">Tài liệu tham khảo</option>
              </select>
              <button
                type="button"
                onClick={() => setPendingFile(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-white hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf,.docx"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0] || null;
              if (f) void handleSelectFile(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600 transition hover:bg-sky-50 hover:text-[#1B3142]"
            title="Đính kèm ảnh bài làm / PDF / DOCX"
          >
            <Paperclip className="h-4 w-4" />
          </button>

          <input
            type="text"
            value={textInput}
            onChange={(e) => setTextInput(e.target.value)}
            onPaste={(e) => {
              const items = e.clipboardData?.items;
              if (!items) return;
              for (const item of Array.from(items)) {
                if (item.type.startsWith('image/')) {
                  const f = item.getAsFile();
                  if (f) {
                    e.preventDefault();
                    void handleSelectFile(f);
                    break;
                  }
                }
              }
            }}
            placeholder={
              pendingFile
                ? 'Thêm ghi chú cho tệp đính kèm (tùy chọn)...'
                : 'Nhập tin nhắn, hoặc dán ảnh (Ctrl+V) bài làm để gửi ngay...'
            }
            className="kio-input min-h-[44px] flex-1 py-2 text-xs"
          />

          <button
            type="submit"
            disabled={sending || (!pendingFile && !textInput.trim())}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#3B7A14] px-4 text-xs font-semibold text-white shadow-sm transition hover:bg-[#2E620E] disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 disabled:shadow-none"
          >
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            <span>Gửi</span>
          </button>
        </div>

        <p className="text-[11px] text-slate-400">
          Nhắc nhở an toàn học đường: Vui lòng không viết số điện thoại, Zalo hoặc liên kết cá nhân lên ảnh bài làm.
        </p>
      </form>

      {/* Lightbox Zoom & Rotate 90° */}
      {lightbox && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-slate-950/90 p-4 backdrop-blur-sm"
          onClick={() => setLightbox(null)}
        >
          <div
            className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl bg-white/10 px-4 py-2 text-xs font-bold text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="max-w-xs truncate">{lightbox.fileName}</span>
            <button
              type="button"
              onClick={() => setLightbox((p) => (p ? { ...p, zoom: Math.min(3, p.zoom + 0.25) } : p))}
              className="rounded-lg bg-white/15 p-1.5 hover:bg-white/25"
              title="Phóng to"
            >
              <ZoomIn className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setLightbox((p) => (p ? { ...p, zoom: Math.max(0.5, p.zoom - 0.25) } : p))}
              className="rounded-lg bg-white/15 p-1.5 hover:bg-white/25"
              title="Thu nhỏ"
            >
              <ZoomOut className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setLightbox((p) => (p ? { ...p, rotate: (p.rotate + 90) % 360 } : p))}
              className="rounded-lg bg-white/15 p-1.5 hover:bg-white/25"
              title="Xoay 90 độ"
            >
              <RotateCw className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setLightbox(null)}
              className="rounded-lg bg-rose-500/80 p-1.5 hover:bg-rose-500"
              title="Đóng"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="max-h-[82vh] max-w-[92vw] overflow-auto" onClick={(e) => e.stopPropagation()}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={lightbox.url}
              alt={lightbox.fileName}
              style={{
                transform: `scale(${lightbox.zoom}) rotate(${lightbox.rotate}deg)`,
                transition: 'transform 0.2s ease',
              }}
              className="max-h-[78vh] rounded-xl object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
}
