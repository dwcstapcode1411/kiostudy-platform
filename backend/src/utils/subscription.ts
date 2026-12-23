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

const PLAN_RANK: Record<string, number> = {
  FREE: 0,
  PARENT_REPORT_ADDON: 0,
  B2B_CLASS: 1,
  PLUS: 1,
  PRO: 2,
};

export function hasPlanAccess(
  userPlanCode: string | null | undefined,
  requiredPlanCode: string | null | undefined
): boolean {
  const userKey = String(userPlanCode || 'FREE').trim().toUpperCase();
  const reqKey = String(requiredPlanCode || 'FREE').trim().toUpperCase();
  const userRank = PLAN_RANK[userKey] ?? 0;
  const reqRank = PLAN_RANK[reqKey] ?? 0;
  return userRank >= reqRank;
}

export function isTierLocked(
  requiredTier: string | null | undefined,
  effectiveTier: PlanTier | string
): boolean {
  return !hasPlanAccess(effectiveTier, requiredTier);
}

export async function getEffectiveUserPlan(
  executor: Pool | PoolConnection = pool,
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
      plan_name: 'Gói Miễn Phí',
      status: 'EXPIRED',
      daily_ai_limit: 5,
      trial_days_remaining: 0,
      is_trial_active: false,
      effective_tier: 'FREE',
      expires_at: null,
    };
  }

  // Luôn ưu tiên gói đang còn hiệu lực (ACTIVE/TRIAL và chưa hết hạn) theo bậc gói cao nhất: PRO > PLUS > FREE
  const [rows] = await executor.query<RowDataPacket[]>(
    `SELECT s.id, s.status, s.started_at, s.expires_at,
            sp.code AS plan_code, sp.name AS plan_name, sp.daily_ai_limit
     FROM subscriptions s
     INNER JOIN subscription_plans sp ON sp.id = s.plan_id
     WHERE s.user_id = ?
       AND s.status IN ('ACTIVE', 'TRIAL')
       AND (s.expires_at IS NULL OR s.expires_at > NOW())
     ORDER BY
       CASE sp.code
         WHEN 'PRO' THEN 3
         WHEN 'PLUS' THEN 2
         WHEN 'B2B_CLASS' THEN 2
         ELSE 1
       END DESC,
       s.id DESC
     LIMIT 1`,
    [userId]
  );

  if (rows.length === 0) {
    const [freeRows] = await executor.query<RowDataPacket[]>(
      `SELECT code, name, daily_ai_limit FROM subscription_plans WHERE code = 'FREE' LIMIT 1`
    );
    const freePlan = freeRows[0];
    return {
      plan_code: 'FREE',
      plan_name: freePlan ? String(freePlan.name) : 'Gói Miễn Phí',
      status: 'EXPIRED',
      daily_ai_limit: freePlan ? Number(freePlan.daily_ai_limit) : 5,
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

  const planCode = String(sub.plan_code).toUpperCase();
  const isTrialActive = sub.status === 'TRIAL' && daysRemaining > 0;
  const isPaidActive =
    sub.status === 'ACTIVE' && (expiresMs === null || expiresMs > now);

  let effectiveTier: PlanTier = 'FREE';
  if (isPaidActive && planCode === 'PRO') {
    effectiveTier = 'PRO';
  } else if (isPaidActive && (planCode === 'PLUS' || planCode === 'B2B_CLASS')) {
    effectiveTier = 'PLUS';
  } else if (isTrialActive) {
    effectiveTier = 'PLUS';
  }

  return {
    plan_code: planCode,
    plan_name: String(sub.plan_name),
    status: String(sub.status),
    daily_ai_limit: Number(sub.daily_ai_limit ?? (planCode === 'PRO' ? 100 : planCode === 'PLUS' ? 50 : 5)),
    trial_days_remaining: isTrialActive ? daysRemaining : 0,
    is_trial_active: isTrialActive,
    effective_tier: effectiveTier,
    expires_at: sub.expires_at ? new Date(sub.expires_at).toISOString() : null,
  };
}
