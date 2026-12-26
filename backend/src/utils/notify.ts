import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../config/db';
import { emitUserNotification } from '../modules/realtime/socket';

export type NotificationType =
  | 'SYSTEM'
  | 'ANNOUNCEMENT'
  | 'EXAM'
  | 'XP'
  | 'CONTRACT'
  | 'MENTOR'
  | 'AI'
  | 'SOCIAL';

export interface SendNotificationInput {
  userId: number;
  type?: NotificationType;
  title: string;
  body: string;
  linkUrl?: string | null;
  createdBy?: number | null;
  silentInFocus?: boolean;
}

export interface BroadcastNotificationInput {
  targetScope: 'ALL' | 'ROLE' | 'USER';
  targetRole?: 'STUDENT' | 'PARENT' | 'MENTOR' | 'SCHOOL_ADMIN' | 'SUPER_ADMIN';
  targetUserId?: number;
  type?: NotificationType;
  title: string;
  body: string;
  linkUrl?: string | null;
  createdBy?: number | null;
}

export async function sendNotification(input: SendNotificationInput): Promise<number | null> {
  try {
    const type = input.type || 'SYSTEM';
    const [res] = await pool.query<ResultSetHeader>(
      `INSERT INTO notifications (user_id, type, title, body, link_url, is_read, created_by)
       VALUES (?, ?, ?, ?, ?, FALSE, ?)`,
      [
        input.userId,
        type,
        input.title.slice(0, 255),
        input.body,
        input.linkUrl ? input.linkUrl.slice(0, 255) : null,
        input.createdBy ?? null,
      ]
    );

    const payload = {
      id: res.insertId,
      user_id: input.userId,
      type,
      title: input.title.slice(0, 255),
      body: input.body,
      link_url: input.linkUrl ? input.linkUrl.slice(0, 255) : null,
      is_read: false,
      created_by: input.createdBy ?? null,
      silent_in_focus: Boolean(input.silentInFocus),
      created_at: new Date().toISOString(),
    };

    emitUserNotification(input.userId, payload);
    return res.insertId;
  } catch (error) {
    console.error('[notify] sendNotification error:', error);
    return null;
  }
}

export async function broadcastNotification(
  input: BroadcastNotificationInput
): Promise<{ recipient_count: number; target_user_ids: number[] }> {
  let userIds: number[] = [];

  if (input.targetScope === 'USER' && input.targetUserId) {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id FROM users WHERE id = ? AND is_active = TRUE LIMIT 1`,
      [input.targetUserId]
    );
    userIds = rows.map((r) => Number(r.id));
  } else if (input.targetScope === 'ROLE' && input.targetRole) {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT u.id
       FROM users u
       INNER JOIN roles r ON r.id = u.role_id
       WHERE r.code = ? AND u.is_active = TRUE`,
      [input.targetRole]
    );
    userIds = rows.map((r) => Number(r.id));
  } else {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id FROM users WHERE is_active = TRUE`
    );
    userIds = rows.map((r) => Number(r.id));
  }

  if (userIds.length === 0) {
    return { recipient_count: 0, target_user_ids: [] };
  }

  const type = input.type || 'ANNOUNCEMENT';
  const title = input.title.slice(0, 255);
  const linkUrl = input.linkUrl ? input.linkUrl.slice(0, 255) : null;
  const createdBy = input.createdBy ?? null;
  const nowIso = new Date().toISOString();

  // Batch insert an toàn
  const placeholders = userIds.map(() => '(?, ?, ?, ?, ?, FALSE, ?)').join(', ');
  const values: unknown[] = [];
  for (const uid of userIds) {
    values.push(uid, type, title, input.body, linkUrl, createdBy);
  }

  const [insRes] = await pool.query<ResultSetHeader>(
    `INSERT INTO notifications (user_id, type, title, body, link_url, is_read, created_by)
     VALUES ${placeholders}`,
    values
  );

  const firstId = insRes.insertId || 0;
  userIds.forEach((uid, idx) => {
    emitUserNotification(uid, {
      id: firstId ? firstId + idx : Date.now() + idx,
      user_id: uid,
      type,
      title,
      body: input.body,
      link_url: linkUrl,
      is_read: false,
      created_by: createdBy,
      created_at: nowIso,
    });
  });

  return { recipient_count: userIds.length, target_user_ids: userIds };
}
