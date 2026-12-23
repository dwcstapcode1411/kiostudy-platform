import { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { pool } from '../config/db';
import {
  EffectivePlanInfo,
  getEffectiveUserPlan,
  hasPlanAccess,
  isTierLocked,
  PlanTier,
} from './subscription';

export { EffectivePlanInfo, getEffectiveUserPlan, hasPlanAccess, isTierLocked, PlanTier };

export async function getUserEffectivePlan(
  userId?: number | null,
  role?: string | null,
  executor: Pool | PoolConnection = pool
): Promise<EffectivePlanInfo> {
  return getEffectiveUserPlan(executor, userId, role);
}

export async function awardStudentXpAndStreak(
  userId: number,
  xpToAdd: number,
  executor: Pool | PoolConnection = pool
): Promise<{ xp_points: number; streak_days: number } | null> {
  const [rows] = await executor.query<RowDataPacket[]>(
    `SELECT xp_points, streak_days, DATE_FORMAT(last_study_date, '%Y-%m-%d') AS last_date
     FROM student_profiles
     WHERE user_id = ?
     LIMIT 1`,
    [userId]
  );

  if (rows.length === 0) return null;

  const currentXp = Number(rows[0].xp_points || 0);
  let streak = Number(rows[0].streak_days || 0);
  const lastDateStr = rows[0].last_date ? String(rows[0].last_date) : null;

  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const yesterdayStr = yesterday.toISOString().slice(0, 10);

  if (!lastDateStr) {
    streak = 1;
  } else if (lastDateStr === todayStr) {
    streak = Math.max(streak, 1);
  } else if (lastDateStr === yesterdayStr) {
    streak += 1;
  } else {
    streak = 1;
  }

  const newXp = currentXp + Math.max(0, Math.round(xpToAdd));

  await executor.query(
    `UPDATE student_profiles
     SET xp_points = ?, streak_days = ?, last_study_date = CURDATE()
     WHERE user_id = ?`,
    [newXp, streak, userId]
  );

  return { xp_points: newXp, streak_days: streak };
}
