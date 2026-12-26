import { PDFDocument } from 'pdf-lib';
import JSZip from 'jszip';
import type { ScanExamAttachment } from './aiProvider';

export const PAGES_PER_CREDIT = 4;
export const MAX_PAGES_PER_SCAN = 12;
export const MAX_CREDITS_PER_SCAN = 3;
export const CHARS_PER_LOGICAL_PAGE = 2500;
const MAX_DOCX_IMAGES = 20;
const MAX_DOCX_IMAGE_BYTES = 1.5 * 1024 * 1024;

export type ExamSourceFormat = 'IMAGE' | 'PDF' | 'DOCX' | 'TEXT';

export class ExamDocumentError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;

  constructor(code: string, status: number, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ExamDocumentError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface ExtractedDocxImage {
  media_index: number;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  data_url: string;
}

export interface InspectedExamDocument {
  source_format: ExamSourceFormat;
  total_pages: number;
  default_range: { from: number; to: number };
  max_pages_per_scan: number;
  pages_per_credit: number;
  credits_required: number;
  extracted_docx_images: ExtractedDocxImage[];
  docx_image_count: number;
  logical_pages?: string[];
}

export interface ExamScanBatch {
  batch_index: number;
  page_from: number;
  page_to: number;
  raw_text?: string;
  attachments?: ScanExamAttachment[];
}

export function calculateCreditsForPages(selectedPages: number): number {
  const safe = Math.max(1, Math.round(selectedPages));
  return Math.ceil(safe / PAGES_PER_CREDIT);
}

export function validatePageRange(
  totalPages: number,
  rawFrom?: number | string | null,
  rawTo?: number | string | null
): { pageFrom: number; pageTo: number; selectedPages: number; creditsRequired: number } {
  const safeTotal = Math.max(1, totalPages);
  const parsedFrom =
    rawFrom !== undefined && rawFrom !== null && String(rawFrom).trim() !== ''
      ? Math.round(Number(rawFrom))
      : 1;
  const parsedTo =
    rawTo !== undefined && rawTo !== null && String(rawTo).trim() !== ''
      ? Math.round(Number(rawTo))
      : Math.min(safeTotal, MAX_PAGES_PER_SCAN);

  if (!Number.isFinite(parsedFrom) || !Number.isFinite(parsedTo) || parsedFrom < 1) {
    throw new ExamDocumentError(
      'INVALID_PAGE_RANGE',
      400,
      'Khoảng trang quét không hợp lệ. Trang bắt đầu phải từ 1 trở lên.'
    );
  }

  const pageFrom = Math.min(parsedFrom, safeTotal);
  const pageTo = Math.min(Math.max(parsedTo, pageFrom), safeTotal);

  // Kiểm tra trường hợp người dùng cố tình gửi page_to - page_from + 1 > 12 (kể cả trên tài liệu > 12 trang)
  const requestedSpan = parsedTo - parsedFrom + 1;
  if (requestedSpan > MAX_PAGES_PER_SCAN || pageTo - pageFrom + 1 > MAX_PAGES_PER_SCAN) {
    throw new ExamDocumentError(
      'PAGE_LIMIT_EXCEEDED',
      400,
      `Tối đa ${MAX_PAGES_PER_SCAN} trang (${MAX_CREDITS_PER_SCAN} lượt AI) mỗi lần quét. Vui lòng chọn khoảng trang cần quét (ví dụ 1–4, 1–8 hoặc 1–12).`,
      {
        max_pages_per_scan: MAX_PAGES_PER_SCAN,
        pages_per_credit: PAGES_PER_CREDIT,
        total_pages: safeTotal,
      }
    );
  }

  const selectedPages = pageTo - pageFrom + 1;
  return {
    pageFrom,
    pageTo,
    selectedPages,
    creditsRequired: calculateCreditsForPages(selectedPages),
  };
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      try {
        return String.fromCodePoint(parseInt(hex, 16));
      } catch {
        return '';
      }
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      try {
        return String.fromCodePoint(parseInt(dec, 10));
      } catch {
        return '';
      }
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function extractDirectTagBlocks(xml: string, tagName: string): string[] {
  const results: string[] = [];
  const openToken = `<${tagName}`;
  const closeToken = `</${tagName}>`;
  let cursor = 0;

  while (cursor < xml.length) {
    const start = xml.indexOf(openToken, cursor);
    if (start === -1) break;
    const afterName = xml[start + openToken.length];
    if (afterName && !/[\s/>]/.test(afterName)) {
      cursor = start + openToken.length;
      continue;
    }
    const gt = xml.indexOf('>', start);
    if (gt === -1) break;
    if (xml[gt - 1] === '/') {
      results.push('');
      cursor = gt + 1;
      continue;
    }

    let depth = 1;
    let scan = gt + 1;
    while (depth > 0 && scan < xml.length) {
      const nextOpen = xml.indexOf(openToken, scan);
      const nextClose = xml.indexOf(closeToken, scan);
      if (nextClose === -1) break;
      if (nextOpen !== -1 && nextOpen < nextClose) {
        const ch = xml[nextOpen + openToken.length];
        const openGt = xml.indexOf('>', nextOpen);
        if (ch && /[\s/>]/.test(ch) && openGt !== -1 && xml[openGt - 1] !== '/') {
          depth += 1;
        }
        scan = openGt !== -1 ? openGt + 1 : nextOpen + openToken.length;
      } else {
        depth -= 1;
        if (depth === 0) {
          results.push(xml.slice(gt + 1, nextClose));
          cursor = nextClose + closeToken.length;
        } else {
          scan = nextClose + closeToken.length;
        }
      }
    }
    if (depth > 0) break;
  }

  return results;
}

function replaceTagRecursive(
  xml: string,
  tagName: string,
  transform: (inner: string, openTagAttrs: string) => string
): string {
  const openToken = `<${tagName}`;
  const closeToken = `</${tagName}>`;
  let out = '';
  let cursor = 0;

  while (cursor < xml.length) {
    const start = xml.indexOf(openToken, cursor);
    if (start === -1) {
      out += xml.slice(cursor);
      break;
    }
    const afterName = xml[start + openToken.length];
    if (afterName && !/[\s/>]/.test(afterName)) {
      out += xml.slice(cursor, start + openToken.length);
      cursor = start + openToken.length;
      continue;
    }
    const gt = xml.indexOf('>', start);
    if (gt === -1) {
      out += xml.slice(cursor);
      break;
    }

    out += xml.slice(cursor, start);
    if (xml[gt - 1] === '/') {
      cursor = gt + 1;
      continue;
    }

    const attrs = xml.slice(start + openToken.length, gt);
    let depth = 1;
    let scan = gt + 1;
    let endIdx = -1;
    while (depth > 0 && scan < xml.length) {
      const nextOpen = xml.indexOf(openToken, scan);
      const nextClose = xml.indexOf(closeToken, scan);
      if (nextClose === -1) break;
      if (nextOpen !== -1 && nextOpen < nextClose) {
        const ch = xml[nextOpen + openToken.length];
        const openGt = xml.indexOf('>', nextOpen);
        if (ch && /[\s/>]/.test(ch) && openGt !== -1 && xml[openGt - 1] !== '/') {
          depth += 1;
        }
        scan = openGt !== -1 ? openGt + 1 : nextOpen + openToken.length;
      } else {
        depth -= 1;
        if (depth === 0) {
          endIdx = nextClose;
        } else {
          scan = nextClose + closeToken.length;
        }
      }
    }

    if (endIdx === -1) {
      out += xml.slice(start);
      break;
    }

    const inner = xml.slice(gt + 1, endIdx);
    out += transform(inner, attrs);
    cursor = endIdx + closeToken.length;
  }

  return out;
}

/**
 * Chuyển đổi công thức Word Equation OMML (<m:oMath>) sang chuỗi LaTeX chuẩn KaTeX.
 * Hỗ trợ phân số (<m:f>), mũ (<m:sSup>), chỉ số dưới (<m:sSub>), căn thức (<m:rad>),
 * vectơ/mũ dấu (<m:acc>), tích phân/tổng (<m:nary>) và ký tự toán (<m:t>).
 */
export function convertOmmlToLatex(ommlInner: string): string {
  let s = ommlInner;

  // 1. Phân số <m:f>
  s = replaceTagRecursive(s, 'm:f', (inner) => {
    const num = extractDirectTagBlocks(inner, 'm:num')[0] || '';
    const den = extractDirectTagBlocks(inner, 'm:den')[0] || '';
    return `\\frac{${convertOmmlToLatex(num)}}{${convertOmmlToLatex(den)}}`;
  });

  // 2. Căn thức <m:rad>
  s = replaceTagRecursive(s, 'm:rad', (inner) => {
    const deg = extractDirectTagBlocks(inner, 'm:deg')[0] || '';
    const e = extractDirectTagBlocks(inner, 'm:e')[0] || '';
    const degClean = convertOmmlToLatex(deg).trim();
    const bodyClean = convertOmmlToLatex(e).trim();
    return degClean ? `\\sqrt[${degClean}]{${bodyClean}}` : `\\sqrt{${bodyClean}}`;
  });

  // 3. Dấu trên đầu <m:acc> (đặc biệt vectơ \vec / \overrightarrow)
  s = replaceTagRecursive(s, 'm:acc', (inner) => {
    const chrMatch = /<m:chr\b[^>]*m:val="([^"]*)"/i.exec(inner);
    const accChar = chrMatch ? decodeXmlEntities(chrMatch[1]) : '→';
    const e = extractDirectTagBlocks(inner, 'm:e')[0] || '';
    const body = convertOmmlToLatex(e).trim();
    const isArrow = /[→⃗⇀⃐⟶⇒\u20d7\u2192]/.test(accChar) || accChar === '';
    if (isArrow) {
      const plainLen = body.replace(/[^a-zA-Z0-9]/g, '').length;
      return plainLen >= 2 ? `\\overrightarrow{${body}}` : `\\vec{${body}}`;
    }
    if (accChar === '^' || accChar === '\u0302') return `\\hat{${body}}`;
    if (accChar === '¯' || accChar === '\u0304' || accChar === '_') return `\\overline{${body}}`;
    return `\\vec{${body}}`;
  });

  // 4. Vừa chỉ số dưới vừa mũ <m:sSubSup>
  s = replaceTagRecursive(s, 'm:sSubSup', (inner) => {
    const e = convertOmmlToLatex(extractDirectTagBlocks(inner, 'm:e')[0] || '').trim();
    const sub = convertOmmlToLatex(extractDirectTagBlocks(inner, 'm:sub')[0] || '').trim();
    const sup = convertOmmlToLatex(extractDirectTagBlocks(inner, 'm:sup')[0] || '').trim();
    return `${e}_{${sub}}^{${sup}}`;
  });

  // 5. Lũy thừa <m:sSup>
  s = replaceTagRecursive(s, 'm:sSup', (inner) => {
    const e = convertOmmlToLatex(extractDirectTagBlocks(inner, 'm:e')[0] || '').trim();
    const sup = convertOmmlToLatex(extractDirectTagBlocks(inner, 'm:sup')[0] || '').trim();
    return `${e}^{${sup}}`;
  });

  // 6. Chỉ số dưới <m:sSub>
  s = replaceTagRecursive(s, 'm:sSub', (inner) => {
    const e = convertOmmlToLatex(extractDirectTagBlocks(inner, 'm:e')[0] || '').trim();
    const sub = convertOmmlToLatex(extractDirectTagBlocks(inner, 'm:sub')[0] || '').trim();
    return `${e}_{${sub}}`;
  });

  // 7. Toán tử n-ary (Tích phân, Tổng Sigma)
  s = replaceTagRecursive(s, 'm:nary', (inner) => {
    const chrMatch = /<m:chr\b[^>]*m:val="([^"]*)"/i.exec(inner);
    const opChar = chrMatch ? decodeXmlEntities(chrMatch[1]) : '∫';
    const opLatex =
      opChar === '∑' ? '\\sum' : opChar === '∏' ? '\\prod' : '\\int';
    const sub = convertOmmlToLatex(extractDirectTagBlocks(inner, 'm:sub')[0] || '').trim();
    const sup = convertOmmlToLatex(extractDirectTagBlocks(inner, 'm:sup')[0] || '').trim();
    const e = convertOmmlToLatex(extractDirectTagBlocks(inner, 'm:e')[0] || '').trim();
    return `${opLatex}${sub ? `_{${sub}}` : ''}${sup ? `^{${sup}}` : ''} ${e}`.trim();
  });

  // 8. Ngoặc đơn / móc <m:d>
  s = replaceTagRecursive(s, 'm:d', (inner) => {
    const begMatch = /<m:begChr\b[^>]*m:val="([^"]*)"/i.exec(inner);
    const endMatch = /<m:endChr\b[^>]*m:val="([^"]*)"/i.exec(inner);
    const beg = begMatch ? decodeXmlEntities(begMatch[1]) : '(';
    const end = endMatch ? decodeXmlEntities(endMatch[1]) : ')';
    const eParts = extractDirectTagBlocks(inner, 'm:e').map((p) => convertOmmlToLatex(p).trim());
    return `${beg}${eParts.join(', ')}${end}`;
  });

  // 9. Bỏ thẻ trang trí <m:rPr> / <w:rPr> / <m:*Pr> và gom text <m:t>
  s = s.replace(/<m:[a-zA-Z]+Pr\b[^>]*>[\s\S]*?<\/m:[a-zA-Z]+Pr>/g, '');
  s = s.replace(/<w:rPr\b[^>]*>[\s\S]*?<\/w:rPr>/g, '');
  s = s.replace(/<[^>]+>/g, '');
  s = decodeXmlEntities(s)
    .replace(/×/g, '\\times ')
    .replace(/÷/g, '\\div ')
    .replace(/≤/g, '\\le ')
    .replace(/≥/g, '\\ge ')
    .replace(/≠/g, '\\neq ')
    .replace(/∞/g, '\\infty ')
    .replace(/±/g, '\\pm ')
    .replace(/π/g, '\\pi ')
    .replace(/\s+/g, ' ')
    .trim();

  return s;
}

function guessMimeTypeFromFilename(fileName: string): string | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return null;
}

function splitTextIntoLogicalPages(fullText: string, targetPageCount: number): string[] {
  const clean = fullText.trim();
  if (!clean) return [''];
  const count = Math.max(1, targetPageCount);
  if (count === 1) return [clean];

  const approxLen = Math.max(500, Math.ceil(clean.length / count));
  const lines = clean.split('\n');
  const pages: string[] = [];
  let buf = '';

  for (const line of lines) {
    if (
      buf.length > 0 &&
      buf.length + line.length + 1 > approxLen &&
      pages.length < count - 1
    ) {
      pages.push(buf.trim());
      buf = line;
    } else {
      buf = buf ? `${buf}\n${line}` : line;
    }
  }
  if (buf.trim()) {
    pages.push(buf.trim());
  }

  // Nếu số trang logic thực tế vẫn ít hơn targetPageCount (do app.xml khai báo nhiều trang ảnh/trống)
  while (pages.length < count) {
    pages.push('');
  }
  return pages;
}

export async function parseDocxFromBuffer(buffer: Buffer): Promise<{
  fullText: string;
  totalPages: number;
  logicalPages: string[];
  extractedImages: ExtractedDocxImage[];
}> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new ExamDocumentError(
      'INVALID_DOCX',
      400,
      'File Word (.docx) bị hỏng hoặc không đúng chuẩn OpenXML. Vui lòng lưu lại bằng Word/Google Docs dạng .docx.'
    );
  }

  const docXmlFile = zip.file('word/document.xml');
  if (!docXmlFile) {
    throw new ExamDocumentError(
      'INVALID_DOCX',
      400,
      'Không tìm thấy nội dung word/document.xml bên trong file .docx.'
    );
  }

  const docXml = await docXmlFile.async('string');

  // 1. Đọc quan hệ rId -> đường dẫn ảnh để bóc ảnh theo đúng thứ tự xuất hiện
  const relIdToTarget = new Map<string, string>();
  const relsFile = zip.file('word/_rels/document.xml.rels');
  if (relsFile) {
    const relsXml = await relsFile.async('string');
    const relRegex = /<Relationship\b[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"[^>]*\/?>/gi;
    let m: RegExpExecArray | null;
    while ((m = relRegex.exec(relsXml)) !== null) {
      relIdToTarget.set(m[1], m[2].replace(/^\/+/, ''));
    }
  }

  const orderedMediaPaths: string[] = [];
  const seenMediaPaths = new Set<string>();
  const embedRegex = /r:embed="([^"]+)"/gi;
  let em: RegExpExecArray | null;
  while ((em = embedRegex.exec(docXml)) !== null) {
    const target = relIdToTarget.get(em[1]);
    if (target && target.toLowerCase().includes('media/')) {
      const normalized = target.startsWith('word/') ? target : `word/${target}`;
      if (!seenMediaPaths.has(normalized)) {
        seenMediaPaths.add(normalized);
        orderedMediaPaths.push(normalized);
      }
    }
  }

  // Bổ sung các ảnh còn lại trong word/media/* (nếu chưa nằm trong rels)
  const allMediaKeys = Object.keys(zip.files)
    .filter((k) => k.startsWith('word/media/') && !zip.files[k].dir)
    .sort();
  for (const key of allMediaKeys) {
    if (!seenMediaPaths.has(key)) {
      seenMediaPaths.add(key);
      orderedMediaPaths.push(key);
    }
  }

  const extractedImages: ExtractedDocxImage[] = [];
  for (const mediaPath of orderedMediaPaths) {
    if (extractedImages.length >= MAX_DOCX_IMAGES) break;
    const fileEntry = zip.file(mediaPath);
    if (!fileEntry) continue;
    const fileName = mediaPath.split('/').pop() || mediaPath;
    const mimeType = guessMimeTypeFromFilename(fileName);
    if (!mimeType) continue;
    const imgBuf = await fileEntry.async('nodebuffer');
    if (imgBuf.length === 0 || imgBuf.length > MAX_DOCX_IMAGE_BYTES) continue;

    extractedImages.push({
      media_index: extractedImages.length + 1,
      file_name: fileName,
      mime_type: mimeType,
      size_bytes: imgBuf.length,
      data_url: `data:${mimeType};base64,${imgBuf.toString('base64')}`,
    });
  }

  // 2. Chuyển công thức OMML <m:oMath> sang LaTeX $...$ trước khi bóc đoạn văn
  let processedXml = replaceTagRecursive(docXml, 'm:oMath', (inner) => {
    const latex = convertOmmlToLatex(inner);
    return latex ? `<w:t> $${latex}$ </w:t>` : '';
  });

  // Giữ ngắt trang cứng <w:br w:type="page"/> thành marker nhận biết trang
  processedXml = processedXml.replace(/<w:br\b[^>]*w:type="page"[^>]*\/?>/gi, '\n[[PAGE_BREAK]]\n');
  processedXml = processedXml.replace(/<w:br\b[^>]*\/?>/gi, '\n');
  processedXml = processedXml.replace(/<w:tab\b[^>]*\/?>/gi, ' ');

  // Chuyển bảng <w:tbl> thành dòng dễ đọc
  processedXml = replaceTagRecursive(processedXml, 'w:tr', (rowInner) => {
    const cells = extractDirectTagBlocks(rowInner, 'w:tc').map((cellXml) => {
      const ps = extractDirectTagBlocks(cellXml, 'w:p').map((pXml) =>
        decodeXmlEntities(pXml.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()
      );
      return ps.filter(Boolean).join(' ');
    });
    return `\n${cells.filter(Boolean).join(' | ')}\n`;
  });

  // Bóc toàn bộ đoạn văn <w:p>
  const paragraphs = extractDirectTagBlocks(processedXml, 'w:p')
    .map((pXml) => {
      const raw = pXml.replace(/<[^>]+>/g, '');
      return decodeXmlEntities(raw).replace(/[ \t]+/g, ' ').trim();
    })
    .filter(Boolean);

  // Ghép nội dung, nếu có bảng đã bung ngoài <w:p> vẫn giữ sạch
  let fullText = paragraphs.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const hardPageBreaks = (fullText.match(/\[\[PAGE_BREAK\]\]/g) || []).length;
  fullText = fullText.replace(/\[\[PAGE_BREAK\]\]/g, '\n');

  // 3. Tính số trang chính xác: đọc <Pages> từ docProps/app.xml + ước lượng chuẩn
  let appPages = 0;
  const appXmlFile = zip.file('docProps/app.xml');
  if (appXmlFile) {
    try {
      const appXml = await appXmlFile.async('string');
      const m = /<Pages>(\d+)<\/Pages>/i.exec(appXml);
      if (m) appPages = Math.max(0, Number(m[1]));
    } catch {
      // ignore
    }
  }

  const estimatedPages = Math.max(
    1,
    Math.ceil((fullText.length + extractedImages.length * 600) / CHARS_PER_LOGICAL_PAGE)
  );
  const totalPages = Math.max(1, appPages, hardPageBreaks + 1, estimatedPages);
  const logicalPages = splitTextIntoLogicalPages(fullText, totalPages);

  return {
    fullText,
    totalPages,
    logicalPages,
    extractedImages,
  };
}

function classifyUploadedFiles(
  files: Express.Multer.File[],
  rawText: string
): ExamSourceFormat {
  if (files.length === 0) {
    if (rawText.trim().length < 15) {
      throw new ExamDocumentError(
        'EMPTY_INPUT',
        400,
        'Vui lòng tải lên Ảnh, PDF, Word (.docx) hoặc dán nội dung đề thi (tối thiểu 15 ký tự).'
      );
    }
    return 'TEXT';
  }

  for (const f of files) {
    const lowerName = (f.originalname || '').toLowerCase();
    if (
      f.mimetype === 'application/msword' ||
      (lowerName.endsWith('.doc') && !lowerName.endsWith('.docx'))
    ) {
      throw new ExamDocumentError(
        'UNSUPPORTED_LEGACY_DOC',
        400,
        'Định dạng Word cũ (.doc) chưa được hỗ trợ trực tiếp. Vui lòng mở tệp trong Word hoặc Google Docs rồi chọn "Lưu dưới dạng .docx" hoặc xuất ra PDF rồi tải lên lại.'
      );
    }
  }

  const first = files[0];
  const lowerFirst = (first.originalname || '').toLowerCase();
  if (
    first.mimetype ===
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    lowerFirst.endsWith('.docx')
  ) {
    if (files.length > 1) {
      throw new ExamDocumentError(
        'SINGLE_DOC_ONLY',
        400,
        'Mỗi lần quét chỉ hỗ trợ 1 tệp Word (.docx).'
      );
    }
    return 'DOCX';
  }

  if (first.mimetype === 'application/pdf' || lowerFirst.endsWith('.pdf')) {
    if (files.length > 1) {
      throw new ExamDocumentError(
        'SINGLE_PDF_ONLY',
        400,
        'Mỗi lần quét chỉ hỗ trợ 1 tệp PDF.'
      );
    }
    return 'PDF';
  }

  const allImages = files.every(
    (f) =>
      ['image/jpeg', 'image/png', 'image/webp'].includes(f.mimetype) ||
      /\.(jpe?g|png|webp)$/i.test(f.originalname || '')
  );
  if (!allImages) {
    throw new ExamDocumentError(
      'UNSUPPORTED_FILE_FORMAT',
      400,
      'Chỉ hỗ trợ Ảnh (JPG, PNG, WebP), PDF (.pdf) hoặc Word (.docx).'
    );
  }
  return 'IMAGE';
}

export async function inspectExamInput(
  files: Express.Multer.File[],
  rawText: string
): Promise<InspectedExamDocument> {
  const format = classifyUploadedFiles(files, rawText);

  if (format === 'IMAGE') {
    const totalPages = files.length;
    if (totalPages > MAX_PAGES_PER_SCAN) {
      throw new ExamDocumentError(
        'PAGE_LIMIT_EXCEEDED',
        400,
        `Tối đa ${MAX_PAGES_PER_SCAN} ảnh (3 lượt AI) mỗi lần quét. Bạn vừa chọn ${totalPages} ảnh.`,
        { total_pages: totalPages, max_pages_per_scan: MAX_PAGES_PER_SCAN }
      );
    }
    const defaultTo = Math.min(totalPages, MAX_PAGES_PER_SCAN);
    return {
      source_format: 'IMAGE',
      total_pages: totalPages,
      default_range: { from: 1, to: defaultTo },
      max_pages_per_scan: MAX_PAGES_PER_SCAN,
      pages_per_credit: PAGES_PER_CREDIT,
      credits_required: calculateCreditsForPages(defaultTo),
      extracted_docx_images: [],
      docx_image_count: 0,
    };
  }

  if (format === 'PDF') {
    let pdfDoc: PDFDocument;
    try {
      pdfDoc = await PDFDocument.load(files[0].buffer, { ignoreEncryption: true });
    } catch {
      throw new ExamDocumentError(
        'INVALID_PDF',
        400,
        'Không thể đọc tệp PDF này (tệp có thể bị lỗi hoặc đặt mật khẩu bảo vệ).'
      );
    }
    const totalPages = Math.max(1, pdfDoc.getPageCount());
    const defaultTo = Math.min(totalPages, MAX_PAGES_PER_SCAN);
    return {
      source_format: 'PDF',
      total_pages: totalPages,
      default_range: { from: 1, to: defaultTo },
      max_pages_per_scan: MAX_PAGES_PER_SCAN,
      pages_per_credit: PAGES_PER_CREDIT,
      credits_required: calculateCreditsForPages(defaultTo),
      extracted_docx_images: [],
      docx_image_count: 0,
    };
  }

  if (format === 'DOCX') {
    const parsed = await parseDocxFromBuffer(files[0].buffer);
    const defaultTo = Math.min(parsed.totalPages, MAX_PAGES_PER_SCAN);
    return {
      source_format: 'DOCX',
      total_pages: parsed.totalPages,
      default_range: { from: 1, to: defaultTo },
      max_pages_per_scan: MAX_PAGES_PER_SCAN,
      pages_per_credit: PAGES_PER_CREDIT,
      credits_required: calculateCreditsForPages(defaultTo),
      extracted_docx_images: parsed.extractedImages,
      docx_image_count: parsed.extractedImages.length,
      logical_pages: parsed.logicalPages,
    };
  }

  // TEXT
  const cleanText = rawText.trim();
  const totalPages = Math.max(1, Math.ceil(cleanText.length / CHARS_PER_LOGICAL_PAGE));
  const defaultTo = Math.min(totalPages, MAX_PAGES_PER_SCAN);
  return {
    source_format: 'TEXT',
    total_pages: totalPages,
    default_range: { from: 1, to: defaultTo },
    max_pages_per_scan: MAX_PAGES_PER_SCAN,
    pages_per_credit: PAGES_PER_CREDIT,
    credits_required: calculateCreditsForPages(defaultTo),
    extracted_docx_images: [],
    docx_image_count: 0,
    logical_pages: splitTextIntoLogicalPages(cleanText, totalPages),
  };
}

/**
 * Tách khoảng trang đã chọn (pageFrom..pageTo, tối đa 12 trang) thành các lô tối đa 4 trang / lần gọi Gemini
 */
export async function buildExamScanBatches(
  files: Express.Multer.File[],
  rawText: string,
  inspected: InspectedExamDocument,
  pageFrom: number,
  pageTo: number
): Promise<ExamScanBatch[]> {
  const batches: ExamScanBatch[] = [];

  if (inspected.source_format === 'IMAGE') {
    for (let start = pageFrom; start <= pageTo; start += PAGES_PER_CREDIT) {
      const end = Math.min(pageTo, start + PAGES_PER_CREDIT - 1);
      const slice = files.slice(start - 1, end);
      batches.push({
        batch_index: batches.length,
        page_from: start,
        page_to: end,
        attachments: slice.map((f) => ({
          base64: f.buffer.toString('base64'),
          mimeType: f.mimetype || 'image/jpeg',
        })),
      });
    }
    return batches;
  }

  if (inspected.source_format === 'PDF') {
    const srcPdf = await PDFDocument.load(files[0].buffer, { ignoreEncryption: true });
    for (let start = pageFrom; start <= pageTo; start += PAGES_PER_CREDIT) {
      const end = Math.min(pageTo, start + PAGES_PER_CREDIT - 1);
      const subPdf = await PDFDocument.create();
      const pageIndices: number[] = [];
      for (let p = start; p <= end; p += 1) {
        pageIndices.push(p - 1);
      }
      const copiedPages = await subPdf.copyPages(srcPdf, pageIndices);
      for (const cp of copiedPages) {
        subPdf.addPage(cp);
      }
      const bytes = await subPdf.save();
      batches.push({
        batch_index: batches.length,
        page_from: start,
        page_to: end,
        attachments: [
          {
            base64: Buffer.from(bytes).toString('base64'),
            mimeType: 'application/pdf',
          },
        ],
      });
    }
    return batches;
  }

  // DOCX & TEXT
  const logicalPages = inspected.logical_pages || [rawText.trim()];
  for (let start = pageFrom; start <= pageTo; start += PAGES_PER_CREDIT) {
    const end = Math.min(pageTo, start + PAGES_PER_CREDIT - 1);
    const chunkText = logicalPages
      .slice(start - 1, end)
      .map((content, idx) => (content ? `--- [Trang ${start + idx}] ---\n${content}` : ''))
      .filter(Boolean)
      .join('\n\n');

    batches.push({
      batch_index: batches.length,
      page_from: start,
      page_to: end,
      raw_text: chunkText || rawText.trim(),
    });
  }
  return batches;
}
