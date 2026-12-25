import { RoleCode } from '../middleware/auth';

export type PrivacyLevel = 'PUBLIC' | 'SCHOOL_ONLY' | 'PRIVATE';
export type EnrollmentMode = 'SCHOOL' | 'INDEPENDENT';
export type SchoolVerifyStatus = 'UNVERIFIED' | 'PENDING' | 'VERIFIED';

export interface StudentPrivacySettings {
  identity: PrivacyLevel;
  arena_stats: PrivacyLevel;
  academic_scores: PrivacyLevel;
  achievements: PrivacyLevel;
}

export interface PrivacyTargetStudent {
  id: number;
  enrollment_mode: EnrollmentMode | string;
  school_id: number | null;
  school_verify_status: SchoolVerifyStatus | string;
}

export interface PrivacyViewer {
  id: number;
  role: RoleCode;
  enrollment_mode?: EnrollmentMode | string;
  school_id?: number | null;
  school_verify_status?: SchoolVerifyStatus | string;
  linked_student_ids?: number[];
}

export const DEFAULT_SCHOOL_PRIVACY: StudentPrivacySettings = {
  identity: 'SCHOOL_ONLY',
  arena_stats: 'SCHOOL_ONLY',
  academic_scores: 'SCHOOL_ONLY',
  achievements: 'PRIVATE',
};

export const DEFAULT_INDEPENDENT_PRIVACY: StudentPrivacySettings = {
  identity: 'PRIVATE',
  arena_stats: 'PRIVATE',
  academic_scores: 'PRIVATE',
  achievements: 'PRIVATE',
};

function normalizeLevel(val: unknown, fallback: PrivacyLevel): PrivacyLevel {
  if (val === 'PUBLIC' || val === 'SCHOOL_ONLY' || val === 'PRIVATE') {
    return val;
  }
  return fallback;
}

export function parsePrivacySettings(
  raw: unknown,
  enrollmentMode: string = 'INDEPENDENT'
): StudentPrivacySettings {
  const defaults =
    enrollmentMode === 'SCHOOL' ? DEFAULT_SCHOOL_PRIVACY : DEFAULT_INDEPENDENT_PRIVACY;

  let obj: Record<string, unknown> | null = null;
  if (raw && typeof raw === 'object') {
    obj = raw as Record<string, unknown>;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      obj = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      obj = null;
    }
  }

  const parsed: StudentPrivacySettings = {
    identity: normalizeLevel(obj?.identity, defaults.identity),
    arena_stats: normalizeLevel(obj?.arena_stats, defaults.arena_stats),
    academic_scores: normalizeLevel(obj?.academic_scores, defaults.academic_scores),
    achievements: normalizeLevel(obj?.achievements, defaults.achievements),
  };

  // Nếu học sinh tự do (không gắn trường), mọi cài đặt SCHOOL_ONLY tự động coi là PRIVATE
  if (enrollmentMode !== 'SCHOOL') {
    if (parsed.identity === 'SCHOOL_ONLY') parsed.identity = 'PRIVATE';
    if (parsed.arena_stats === 'SCHOOL_ONLY') parsed.arena_stats = 'PRIVATE';
    if (parsed.academic_scores === 'SCHOOL_ONLY') parsed.academic_scores = 'PRIVATE';
    if (parsed.achievements === 'SCHOOL_ONLY') parsed.achievements = 'PRIVATE';
  }

  return parsed;
}

export function canViewPrivacyLevel(
  level: PrivacyLevel,
  targetStudent: PrivacyTargetStudent,
  viewer: PrivacyViewer
): boolean {
  // 1. Chính chủ hoặc Super Admin
  if (viewer.id === targetStudent.id || viewer.role === 'SUPER_ADMIN') {
    return true;
  }

  // 2. Ban chuyên môn trường (SCHOOL_ADMIN) quản lý đúng học sinh thuộc trường mình
  if (
    viewer.role === 'SCHOOL_ADMIN' &&
    targetStudent.enrollment_mode === 'SCHOOL' &&
    targetStudent.school_id !== null &&
    viewer.school_id !== null &&
    viewer.school_id !== undefined &&
    Number(targetStudent.school_id) === Number(viewer.school_id)
  ) {
    return true;
  }

  // 3. Phụ huynh đã liên kết chính thức với học sinh
  if (
    viewer.role === 'PARENT' &&
    Array.isArray(viewer.linked_student_ids) &&
    viewer.linked_student_ids.includes(targetStudent.id)
  ) {
    return true;
  }

  // 4. Mức Công khai
  if (level === 'PUBLIC') {
    return true;
  }

  // 5. Mức Chỉ trong trường tôi (cả 2 bên phải cùng trường và đều đã VERIFIED)
  if (level === 'SCHOOL_ONLY') {
    if (targetStudent.school_id === null || targetStudent.school_id === undefined) {
      return false;
    }
    return Boolean(
      targetStudent.enrollment_mode === 'SCHOOL' &&
        targetStudent.school_verify_status === 'VERIFIED' &&
        viewer.enrollment_mode === 'SCHOOL' &&
        viewer.school_id !== null &&
        viewer.school_id !== undefined &&
        Number(viewer.school_id) === Number(targetStudent.school_id) &&
        viewer.school_verify_status === 'VERIFIED'
    );
  }

  // 6. Mức Riêng tư
  return false;
}

export function sanitizePlainText(
  input: string | null | undefined,
  maxLength: number
): string | null {
  if (input === null || input === undefined) return null;
  const cleaned = String(input)
    .replace(/<[^>]*>/g, '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  return cleaned.slice(0, maxLength);
}

export function parseAchievementsJson(raw: unknown, maxItems = 6): string[] {
  let arr: unknown[] = [];
  if (Array.isArray(raw)) {
    arr = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) arr = parsed;
    } catch {
      arr = [];
    }
  }

  const result: string[] = [];
  for (const item of arr) {
    const clean = sanitizePlainText(String(item ?? ''), 80);
    if (clean && !result.includes(clean)) {
      result.push(clean);
      if (result.length >= maxItems) break;
    }
  }
  return result;
}
