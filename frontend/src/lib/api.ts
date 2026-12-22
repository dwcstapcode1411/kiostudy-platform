const rawBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5001';
export const API_BASE = rawBase.replace(/\/+$/, '');

const TOKEN_STORAGE_KEY = 'kiostudy_token';

export class ApiError extends Error {
  status: number;
  code?: string;
  details?: unknown;

  constructor(message: string, status: number, code?: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setToken(token: string): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(TOKEN_STORAGE_KEY, token);
}

export function clearToken(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(TOKEN_STORAGE_KEY);
}

export interface ApiFetchOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  token?: string | null;
  skipAuth?: boolean;
}

export async function apiFetch<T = unknown>(
  path: string,
  options: ApiFetchOptions = {}
): Promise<T> {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${API_BASE}${normalizedPath}`;

  const headers = new Headers(options.headers || {});
  const isFormData =
    typeof FormData !== 'undefined' && options.body instanceof FormData;

  if (!isFormData && options.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (!options.skipAuth) {
    const authToken = options.token !== undefined ? options.token : getToken();
    if (authToken && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${authToken}`);
    }
  }

  const fetchInit: RequestInit = {
    ...options,
    headers,
    body: isFormData
      ? (options.body as FormData)
      : options.body !== undefined
        ? JSON.stringify(options.body)
        : undefined,
  };

  let response: Response;
  try {
    response = await fetch(url, fetchInit);
  } catch {
    throw new ApiError(
      'Không thể kết nối tới máy chủ KIOSTUDY. Vui lòng kiểm tra kết nối mạng.',
      0,
      'NETWORK_ERROR'
    );
  }

  const text = await response.text();
  let payload: Record<string, unknown> = {};
  if (text) {
    try {
      payload = JSON.parse(text) as Record<string, unknown>;
    } catch {
      payload = { raw: text };
    }
  }

  if (!response.ok) {
    const code =
      typeof payload.code === 'string'
        ? payload.code
        : response.status === 403 && String(payload.error || '').includes('lượt AI')
          ? 'QUOTA_EXCEEDED'
          : undefined;
    const msg =
      typeof payload.error === 'string'
        ? payload.error
        : `Yêu cầu thất bại (HTTP ${response.status}).`;

    throw new ApiError(msg, response.status, code, payload.details ?? payload);
  }

  return payload as T;
}

export function formatVnd(amount: string | number | null | undefined): string {
  const num = Number(amount || 0);
  if (num === 0) return '0đ';
  return `${num.toLocaleString('vi-VN')}đ`;
}
