import { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { pool } from '../config/db';

export type PlanTier = 'FREE' | 'PLUS' | 'PRO';

export interface EffectivePlanInfo {
  plan_code: string;
  plan_name: string;
  status: string;
  daily_ai_limit: number;
  trial_days_remaining: number;
  is_trial_active: boolean;
  effective_tier: PlanTier;
  expires_at: string | null;
}

const TIER_RANK: Record<PlanTier, number> = {
  FREE: 0,
  PLUS: 1,
  PRO: 2,
};

export function isTierLocked(
  requiredTier: string,
  effectiveTier: PlanTier
): boolean {
  const reqTier = (requiredTier || 'FREE').toUpperCase() as PlanTier;
  const reqRank = TIER_RANK[reqTier] ?? 0;
  const userRank = TIER_RANK[effectiveTier] ?? 0;
  return userRank < reqRank;
}

export async function getUserEffectivePlan(
  userId?: number | null,
  role?: string | null
): Promise<EffectivePlanInfo> {
  if (role === 'SUPER_ADMIN' || role === 'SCHOOL_ADMIN') {
    return {
      plan_code: 'PRO',
      plan_name: 'Quyền Quản trị / Ban chuyên môn',
      status: 'ACTIVE',
      daily_ai_limit: 999,
      trial_days_remaining: 0,
      is_trial_active: false,
      effective_tier: 'PRO',
      expires_at: null,
    };
  }

  if (!userId) {
    return {
      plan_code: 'FREE',
      plan_name: 'Khách (Miễn phí)',
      status: 'EXPIRED',
      daily_ai_limit: 5,
      trial_days_remaining: 0,
      is_trial_active: false,
      effective_tier: 'FREE',
      expires_at: null,
    };
  }

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT s.status, s.started_at, s.expires_at,
            sp.code AS plan_code, sp.name AS plan_name, sp.daily_ai_limit
     FROM subscriptions s
     INNER JOIN subscription_plans sp ON sp.id = s.plan_id
     WHERE s.user_id = ?
     ORDER BY FIELD(s.status, 'ACTIVE', 'TRIAL', 'EXPIRED', 'CANCELLED'), s.id DESC
     LIMIT 1`,
    [userId]
  );

  if (rows.length === 0) {
    return {
      plan_code: 'FREE',
      plan_name: 'Gói Miễn Phí',
      status: 'EXPIRED',
      daily_ai_limit: 5,
      trial_days_remaining: 0,
      is_trial_active: false,
      effective_tier: 'FREE',
      expires_at: null,
    };
  }

  const sub = rows[0];
  const now = Date.now();
  const expiresMs = sub.expires_at ? new Date(sub.expires_at).getTime() : null;
  const daysRemaining =
    expiresMs && expiresMs > now
      ? Math.ceil((expiresMs - now) / (1000 * 60 * 60 * 24))
      : 0;

  const isTrialActive = sub.status === 'TRIAL' && daysRemaining > 0;
  const isPaidActive =
    sub.status === 'ACTIVE' && (expiresMs === null || expiresMs > now);

  let effectiveTier: PlanTier = 'FREE';
  if (isPaidActive && sub.plan_code === 'PRO') {
    effectiveTier = 'PRO';
  } else if (isPaidActive && sub.plan_code === 'PLUS') {
    effectiveTier = 'PLUS';
  } else if (isTrialActive) {
    // Trong thời gian dùng thử 7-14 ngày mở rộng quyền PLUS
    effectiveTier = 'PLUS';
  }

  return {
    plan_code: String(sub.plan_code),
    plan_name: String(sub.plan_name),
    status: String(sub.status),
    daily_ai_limit: Number(sub.daily_ai_limit || 5),
    trial_days_remaining: isTrialActive ? daysRemaining : 0,
    is_trial_active: isTrialActive,
    effective_tier: effectiveTier,
    expires_at: sub.expires_at ? new Date(sub.expires_at).toISOString() : null,
  };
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
