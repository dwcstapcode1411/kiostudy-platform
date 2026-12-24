import { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';

export async function generateUniqueComboInviteCode(
  executor: Pool | PoolConnection,
  planCode: string
): Promise<string> {
  const prefix = planCode.toUpperCase().includes('PRO') ? 'KIO-PRO' : 'KIO-5P';
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  for (let attempt = 0; attempt < 10; attempt += 1) {
    let suffix = '';
    for (let i = 0; i < 4; i += 1) {
      suffix += chars[Math.floor(Math.random() * chars.length)];
    }
    const candidate = `${prefix}-${suffix}`;
    const [exists] = await executor.query<RowDataPacket[]>(
      `SELECT id FROM combo_groups WHERE invite_code = ? LIMIT 1`,
      [candidate]
    );
    if (exists.length === 0) return candidate;
  }

  return `${prefix}-${Date.now().toString().slice(-4)}`;
}

export interface ProvisionedComboResult {
  group_id: number;
  group_name: string;
  invite_code: string;
  max_seats: number;
  expires_at: string;
  auto_added_student_ids: number[];
}

export async function provisionComboGroupInTransaction(
  conn: PoolConnection,
  params: {
    subscriptionId: number;
    ownerId: number;
    ownerRole: string;
    ownerName: string;
    planId: number;
    planCode: string;
    planName: string;
    maxSeats: number;
    durationDays: number;
    customGroupName?: string | null;
  }
): Promise<ProvisionedComboResult> {
  const inviteCode = await generateUniqueComboInviteCode(conn, params.planCode);
  const groupName =
    params.customGroupName?.trim() ||
    `Nhóm ${params.planName} – ${params.ownerName}`.slice(0, 120);

  const [grpIns] = await conn.query<ResultSetHeader>(
    `INSERT INTO combo_groups
       (subscription_id, owner_id, plan_id, group_name, invite_code, max_seats, status, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', DATE_ADD(NOW(), INTERVAL ? DAY))`,
    [
      params.subscriptionId,
      params.ownerId,
      params.planId,
      groupName,
      inviteCode,
      params.maxSeats,
      params.durationDays,
    ]
  );

  const groupId = grpIns.insertId;
  const autoAdded: number[] = [];

  if (params.ownerRole === 'STUDENT') {
    await conn.query(
      `INSERT IGNORE INTO combo_group_members (group_id, student_id, added_by)
       VALUES (?, ?, ?)`,
      [groupId, params.ownerId, params.ownerId]
    );
    autoAdded.push(params.ownerId);
  } else if (params.ownerRole === 'PARENT') {
    const [linkedChildren] = await conn.query<RowDataPacket[]>(
      `SELECT DISTINCT student_id
       FROM parent_student_links
       WHERE parent_id = ? AND status = 'LINKED'
       ORDER BY id ASC
       LIMIT ?`,
      [params.ownerId, params.maxSeats]
    );
    for (const child of linkedChildren) {
      const sId = Number(child.student_id);
      await conn.query(
        `INSERT IGNORE INTO combo_group_members (group_id, student_id, added_by)
         VALUES (?, ?, ?)`,
        [groupId, sId, params.ownerId]
      );
      autoAdded.push(sId);
    }
  }

  const [grpRow] = await conn.query<RowDataPacket[]>(
    `SELECT expires_at FROM combo_groups WHERE id = ? LIMIT 1`,
    [groupId]
  );

  return {
    group_id: groupId,
    group_name: groupName,
    invite_code: inviteCode,
    max_seats: params.maxSeats,
    expires_at: grpRow[0]?.expires_at
      ? new Date(grpRow[0].expires_at).toISOString()
      : new Date(Date.now() + params.durationDays * 86400000).toISOString(),
    auto_added_student_ids: autoAdded,
  };
}
