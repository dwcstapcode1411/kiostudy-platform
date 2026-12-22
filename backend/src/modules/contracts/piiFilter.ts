export const MASK_PLACEHOLDER = '[SĐT/Liên kết đã ẩn vì an toàn học đường]';

export function sanitizeMaskedMessage(raw: string): {
  content_sanitized: string;
  blocked_pii: boolean;
} {
  let blocked = false;
  let text = String(raw || '');

  // 1. Chặn URL / link ngoài
  const urlRegex =
    /(?:https?:\/\/[^\s]+|www\.[^\s]+|(?:zalo\.me|fb\.com|facebook\.com|m\.me|t\.me|telegram\.me)\/[^\s]*)/gi;
  if (urlRegex.test(text)) {
    blocked = true;
    text = text.replace(urlRegex, MASK_PLACEHOLDER);
  }

  // 2. Chặn từ khóa mạng xã hội / ứng dụng nhắn tin ngoài
  const keywordRegex = /\b(zalo|facebook|fb|messenger|telegram|viber|whatsapp)\b/gi;
  if (keywordRegex.test(text)) {
    blocked = true;
    text = text.replace(keywordRegex, MASK_PLACEHOLDER);
  }

  // 3. Chặn chuỗi 9–11 chữ số điện thoại
  const phoneRegex = /(?:\+?84|0)(?:[\s.\-_]?\d){8,10}\b|\b(?:\d[\s.\-_]?){9,11}\b/g;
  if (phoneRegex.test(text)) {
    blocked = true;
    text = text.replace(phoneRegex, MASK_PLACEHOLDER);
  }

  return {
    content_sanitized: text.trim(),
    blocked_pii: blocked,
  };
}
