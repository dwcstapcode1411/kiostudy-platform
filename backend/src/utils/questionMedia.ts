import { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../config/db';

export const QUESTION_MEDIA_SLOTS = [
  'QUESTION',
  'EXPLANATION',
  'OPTION_A',
  'OPTION_B',
  'OPTION_C',
  'OPTION_D',
] as const;

export type QuestionMediaSlot = (typeof QUESTION_MEDIA_SLOTS)[number];

export const MAX_QUESTION_MEDIA_BYTES = 350 * 1024; // 350KB WebP/PNG/JPG
export const MAX_IMAGES_PER_SLOT = 2;
const ALLOWED_IMAGE_MIMES = new Set(['image/webp', 'image/png', 'image/jpeg', 'image/jpg']);

export interface QuestionMediaMeta {
  id: number;
  slot: QuestionMediaSlot;
  url: string;
  mime_type: string;
  file_size: number;
  caption: string | null;
  alt_text: string | null;
  sort_order: number;
}

export interface MediaAttachmentInput {
  slot?: QuestionMediaSlot;
  image_base64?: string | null;
  external_url?: string | null;
  caption?: string | null;
  alt_text?: string | null;
  sort_order?: number;
}

export function isValidQuestionMediaSlot(slot: unknown): slot is QuestionMediaSlot {
  return typeof slot === 'string' && (QUESTION_MEDIA_SLOTS as readonly string[]).includes(slot);
}

export function isSafeHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      host.endsWith('.local')
    ) {
      return false;
    }
    return rawUrl.trim().length <= 500;
  } catch {
    return false;
  }
}

export function decodeBase64Image(raw: string): {
  buffer: Buffer;
  mimeType: string;
} {
  const trimmed = raw.trim();
  const dataUrlMatch = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(trimmed);
  let mimeType = 'image/webp';
  let b64 = trimmed;
  if (dataUrlMatch) {
    mimeType = dataUrlMatch[1].toLowerCase();
    b64 = dataUrlMatch[2].replace(/\s+/g, '');
  } else {
    b64 = trimmed.replace(/\s+/g, '');
  }

  if (mimeType === 'image/jpg') mimeType = 'image/jpeg';
  if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
    throw new Error('Chỉ hỗ trợ định dạng ảnh WebP, PNG hoặc JPG.');
  }

  const buffer = Buffer.from(b64, 'base64');
  if (buffer.length === 0) {
    throw new Error('Dữ liệu ảnh trống hoặc không hợp lệ.');
  }
  if (buffer.length > MAX_QUESTION_MEDIA_BYTES) {
    throw new Error(
      `Dung lượng ảnh vượt giới hạn ${Math.round(MAX_QUESTION_MEDIA_BYTES / 1024)}KB (hiện tại ${Math.round(buffer.length / 1024)}KB). Vui lòng nén sang WebP trước khi tải lên.`
    );
  }
  return { buffer, mimeType };
}

/**
 * Truy vấn metadata ảnh nhẹ cho nhiều câu hỏi (TUYỆT ĐỐI KHÔNG SELECT file_data)
 */
export async function fetchQuestionMediaMap(
  questionIds: number[],
  executor: Pool | PoolConnection = pool
): Promise<Map<number, QuestionMediaMeta[]>> {
  const map = new Map<number, QuestionMediaMeta[]>();
  const cleanIds = Array.from(new Set(questionIds.filter((id) => Number.isInteger(id) && id > 0)));
  if (cleanIds.length === 0) return map;

  const [rows] = await executor.query<RowDataPacket[]>(
    `SELECT id, question_id, slot, mime_type, file_size, caption, alt_text, sort_order
     FROM question_media
     WHERE question_id IN (?)
     ORDER BY sort_order ASC, id ASC`,
    [cleanIds]
  );

  for (const r of rows) {
    const qId = Number(r.question_id);
    if (!map.has(qId)) map.set(qId, []);
    map.get(qId)!.push({
      id: Number(r.id),
      slot: (isValidQuestionMediaSlot(r.slot) ? r.slot : 'QUESTION') as QuestionMediaSlot,
      url: `/api/curriculum/media/${Number(r.id)}`,
      mime_type: String(r.mime_type || 'image/webp'),
      file_size: Number(r.file_size || 0),
      caption: r.caption ? String(r.caption) : null,
      alt_text: r.alt_text ? String(r.alt_text) : null,
      sort_order: Number(r.sort_order || 0),
    });
  }
  return map;
}

export async function insertQuestionMediaAttachments(
  executor: Pool | PoolConnection,
  questionId: number,
  attachments: MediaAttachmentInput[],
  createdBy: number | null
): Promise<QuestionMediaMeta[]> {
  if (!Array.isArray(attachments) || attachments.length === 0) return [];

  // Kiểm tra số ảnh hiện có theo từng slot để giữ trần tối đa 2 ảnh/slot
  const [existingCounts] = await executor.query<RowDataPacket[]>(
    `SELECT slot, COUNT(*) AS cnt FROM question_media WHERE question_id = ? GROUP BY slot`,
    [questionId]
  );
  const slotCounts = new Map<string, number>();
  for (const row of existingCounts) {
    slotCounts.set(String(row.slot), Number(row.cnt || 0));
  }

  const inserted: QuestionMediaMeta[] = [];

  for (let i = 0; i < attachments.length; i += 1) {
    const item = attachments[i];
    if (!item) continue;
    const slot: QuestionMediaSlot = isValidQuestionMediaSlot(item.slot) ? item.slot : 'QUESTION';
    const currentInSlot = slotCounts.get(slot) || 0;
    if (currentInSlot >= MAX_IMAGES_PER_SLOT) {
      throw new Error(`Mỗi vị trí (${slot}) chỉ được gắn tối đa ${MAX_IMAGES_PER_SLOT} hình ảnh.`);
    }

    let fileData: Buffer | null = null;
    let externalUrl: string | null = null;
    let mimeType = 'image/webp';
    let fileSize = 0;

    if (item.image_base64 && item.image_base64.trim()) {
      const decoded = decodeBase64Image(item.image_base64);
      fileData = decoded.buffer;
      mimeType = decoded.mimeType;
      fileSize = decoded.buffer.length;
    } else if (item.external_url && item.external_url.trim()) {
      if (!isSafeHttpsUrl(item.external_url)) {
        throw new Error('Link ảnh bên ngoài phải dùng giao thức https:// công khai hợp lệ.');
      }
      externalUrl = item.external_url.trim();
      mimeType = 'image/webp';
      fileSize = 0;
    } else {
      continue;
    }

    const caption = item.caption ? String(item.caption).trim().slice(0, 200) : null;
    const altText = item.alt_text ? String(item.alt_text).trim().slice(0, 200) : caption;
    const sortOrder = typeof item.sort_order === 'number' ? Math.max(0, Math.min(20, item.sort_order)) : currentInSlot;

    const [res] = await executor.query<ResultSetHeader>(
      `INSERT INTO question_media
         (question_id, slot, mime_type, file_size, file_data, external_url, caption, alt_text, sort_order, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [questionId, slot, mimeType, fileSize, fileData, externalUrl, caption, altText, sortOrder, createdBy]
    );

    slotCounts.set(slot, currentInSlot + 1);
    inserted.push({
      id: res.insertId,
      slot,
      url: `/api/curriculum/media/${res.insertId}`,
      mime_type: mimeType,
      file_size: fileSize,
      caption,
      alt_text: altText,
      sort_order: sortOrder,
    });
  }

  return inserted;
}
