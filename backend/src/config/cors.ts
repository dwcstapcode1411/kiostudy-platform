/**
 * Kiểm tra Origin hợp lệ cho CORS (Express & Socket.IO):
 * - Luôn cho phép http://localhost:3001, http://localhost:3000
 * - Cho phép FRONTEND_URL và danh sách CORS_ORIGIN
 * - Cho phép mọi subdomain *.vercel.app (triển khai Vercel Preview / Production)
 */
export function isAllowedOrigin(origin?: string): boolean {
  if (!origin) return true; // server-to-server, curl, healthcheck

  const normalized = origin.replace(/\/+$/, '');
  const staticAllowed = new Set<string>([
    'http://localhost:3001',
    'http://localhost:3000',
    'http://127.0.0.1:3001',
    'http://127.0.0.1:3000',
  ]);

  const frontendUrl = process.env.FRONTEND_URL?.trim();
  if (frontendUrl) {
    staticAllowed.add(frontendUrl.replace(/\/+$/, ''));
  }

  const extra = (process.env.CORS_ORIGIN || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  for (const item of extra) {
    if (item === '*') return true;
    staticAllowed.add(item);
  }

  if (staticAllowed.has(normalized)) return true;

  try {
    const parsed = new URL(normalized);
    if (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'vercel.app' || parsed.hostname.endsWith('.vercel.app'))
    ) {
      return true;
    }
  } catch {
    return false;
  }

  return false;
}
