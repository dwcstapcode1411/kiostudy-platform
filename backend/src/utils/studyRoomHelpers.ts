import { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { pool } from '../config/db';
import { awardStudentXpAndStreak } from './studentStats';

export const ANONYMOUS_ANIMAL_PREFIXES = [
  'Cáo Chăm Chỉ',
  'Cú Giải Tích',
  'Mèo Ngữ Pháp',
  'Gấu Vật Lý',
  'Thỏ Hóa Học',
  'Sóc Lập Trình',
  'Voi Thông Thái',
  'Hươu Lịch Sử',
  'Gấu Trúc Hình Học',
  'Chim Ưng Tiếng Anh',
  'Rái Cá Sinh Học',
  'Nhím Địa Lý',
  'Hổ Con Đạo Hàm',
  'Cừu Văn Học',
  'Báo Tốc Độ',
  'Chồn Lượng Giác',
];

export function generateAnonymousAlias(existingAliases?: Set<string>): string {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const prefix =
      ANONYMOUS_ANIMAL_PREFIXES[Math.floor(Math.random() * ANONYMOUS_ANIMAL_PREFIXES.length)];
    const num = 10 + Math.floor(Math.random() * 90);
    const alias = `${prefix} #${num}`;
    if (!existingAliases || !existingAliases.has(alias)) {
      return alias;
    }
  }
  return `Bạn Học Ẩn Danh #${10 + Math.floor(Math.random() * 90)}`;
}

export function generateSixCharRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i += 1) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

export function parseChecklistJson(raw: unknown): Array<{ task: string; done: boolean }> {
  if (Array.isArray(raw)) {
    return raw
      .filter((x) => x && typeof x === 'object' && typeof (x as { task?: unknown }).task === 'string')
      .map((x) => ({
        task: String((x as { task: string }).task),
        done: Boolean((x as { done?: unknown }).done),
      }));
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return parseChecklistJson(parsed);
    } catch {
      return [];
    }
  }
  return [];
}

export function parseAvatarJson(raw: unknown): Record<string, number> | null {
  if (!raw) return null;
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, number>;
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, number>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export interface RawRoomMemberRow {
  member_id: number;
  room_id?: number;
  user_id: number;
  member_role?: string | null;
  is_anonymous?: number | boolean | null;
  anonymous_alias?: string | null;
  is_banned?: number | boolean | null;
  kicked_at?: string | Date | null;
  checklist_json?: unknown;
  peer_verified_count?: number | null;
  focused_minutes?: number | null;
  full_name?: string | null;
  school_name?: string | null;
  official_school_name?: string | null;
  class_name?: string | null;
  avatar_json?: unknown;
}

export interface SafeRoomMemberDto {
  member_id: number;
  member_role: 'HOST' | 'MEMBER';
  is_anonymous: boolean;
  display_name: string;
  avatar_json: Record<string, number> | null;
  checklist: Array<{ task: string; done: boolean }>;
  peer_verified_count: number;
  focused_minutes: number;
  is_self: boolean;
  // Các trường định danh thật CHỈ xuất hiện khi KHÔNG ẩn danh (hoặc chính chủ)
  user_id?: number;
  full_name?: string;
  school_name?: string | null;
  class_name?: string | null;
}

/**
 * Tuân thủ tuyệt đối nguyên tắc bảo vệ Ẩn danh:
 * Nếu is_anonymous === true và viewerUserId !== member.user_id:
 * KHÔNG trả về user_id, full_name, school_name, class_name.
 */
export function serializeRoomMemberForViewer(
  row: RawRoomMemberRow,
  viewerUserId: number | null,
  hostUserId?: number | null
): SafeRoomMemberDto {
  const realUserId = Number(row.user_id);
  const isSelf = viewerUserId !== null && realUserId === viewerUserId;
  const isAnonymous = Boolean(row.is_anonymous);
  const role: 'HOST' | 'MEMBER' =
    String(row.member_role || '').toUpperCase() === 'HOST' ||
    (hostUserId !== undefined && hostUserId !== null && realUserId === Number(hostUserId))
      ? 'HOST'
      : 'MEMBER';

  const alias = String(row.anonymous_alias || 'Bạn Học Ẩn Danh').trim();
  const realName = String(row.full_name || 'Thành viên KIOSTUDY').trim();

  const base: SafeRoomMemberDto = {
    member_id: Number(row.member_id),
    member_role: role,
    is_anonymous: isAnonymous,
    display_name: isAnonymous ? alias : realName,
    avatar_json: parseAvatarJson(row.avatar_json),
    checklist: parseChecklistJson(row.checklist_json),
    peer_verified_count: Number(row.peer_verified_count || 0),
    focused_minutes: Number(row.focused_minutes || 0),
    is_self: isSelf,
  };

  if (!isAnonymous) {
    base.user_id = realUserId;
    base.full_name = realName;
    base.school_name = row.official_school_name
      ? String(row.official_school_name)
      : row.school_name
        ? String(row.school_name)
        : null;
    base.class_name = row.class_name ? String(row.class_name) : null;
  } else if (isSelf) {
    // Chính người ẩn danh vẫn biết user_id của chính mình để xử lý UI tự quản lý,
    // nhưng tuyệt đối không lộ ra cho người khác.
    base.user_id = realUserId;
  }

  return base;
}

export async function awardRoomGameXpWithDailyCap(
  userId: number,
  xpToAdd: number,
  executor: Pool | PoolConnection = pool
): Promise<{
  awarded: boolean;
  xp_added: number;
  count_today: number;
  max_per_day: number;
  xp_points?: number;
  streak_days?: number;
}> {
  const MAX_PER_DAY = 3;
  const safeXp = Math.max(0, Math.min(60, Math.round(xpToAdd)));
  if (safeXp <= 0) {
    return { awarded: false, xp_added: 0, count_today: 0, max_per_day: MAX_PER_DAY };
  }

  const [rows] = await executor.query<RowDataPacket[]>(
    `SELECT DATE_FORMAT(room_game_xp_date, '%Y-%m-%d') AS xp_date,
            DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS today_str,
            room_game_xp_count
     FROM student_profiles
     WHERE user_id = ?
     LIMIT 1`,
    [userId]
  );

  if (rows.length === 0) {
    return { awarded: false, xp_added: 0, count_today: 0, max_per_day: MAX_PER_DAY };
  }

  const lastDate = rows[0].xp_date ? String(rows[0].xp_date) : null;
  const todayStr = String(rows[0].today_str || new Date().toISOString().slice(0, 10));
  const currentCount = lastDate === todayStr ? Number(rows[0].room_game_xp_count || 0) : 0;

  if (currentCount >= MAX_PER_DAY) {
    return {
      awarded: false,
      xp_added: 0,
      count_today: currentCount,
      max_per_day: MAX_PER_DAY,
    };
  }

  const nextCount = currentCount + 1;
  await executor.query(
    `UPDATE student_profiles
     SET room_game_xp_date = CURDATE(), room_game_xp_count = ?
     WHERE user_id = ?`,
    [nextCount, userId]
  );

  const stats = await awardStudentXpAndStreak(userId, safeXp, executor);
  return {
    awarded: true,
    xp_added: safeXp,
    count_today: nextCount,
    max_per_day: MAX_PER_DAY,
    xp_points: stats?.xp_points,
    streak_days: stats?.streak_days,
  };
}
