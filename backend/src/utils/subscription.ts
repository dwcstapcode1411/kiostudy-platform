import { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { pool } from '../config/db';

export type PlanTier = 'FREE' | 'PLUS' | 'PRO';
export type PlanSource = 'PERSONAL' | 'COMBO';

export interface EffectivePlanInfo {
  plan_code: string;
  plan_name: string;
  status: string;
  daily_ai_limit: number;
  trial_days_remaining: number;
  is_trial_active: boolean;
  effective_tier: PlanTier;
  expires_at: string | null;
  source: PlanSource;
  combo_group_id: number | null;
  combo_group_name: string | null;
}

const PLAN_RANK: Record<string, number> = {
  FREE: 0,
  PARENT_REPORT_ADDON: 0,
  B2B_CLASS: 1,
  PLUS: 1,
  COMBO_PLUS_5: 1,
  PRO: 2,
  COMBO_PRO_5: 2,
};

function tierScore(tier: string | null | undefined): number {
  const key = String(tier || 'FREE').trim().toUpperCase();
  if (key === 'PRO' || key === 'COMBO_PRO_5') return 3;
  if (key === 'PLUS' || key === 'COMBO_PLUS_5' || key === 'B2B_CLASS') return 2;
  return 1;
}

function normalizeTier(raw: string | null | undefined, fallbackCode?: string): PlanTier {
  const v = String(raw || '').trim().toUpperCase();
  if (v === 'PRO') return 'PRO';
  if (v === 'PLUS') return 'PLUS';
  if (v === 'FREE') return 'FREE';
  const code = String(fallbackCode || '').trim().toUpperCase();
  if (code === 'PRO' || code === 'COMBO_PRO_5') return 'PRO';
  if (code === 'PLUS' || code === 'COMBO_PLUS_5' || code === 'B2B_CLASS') return 'PLUS';
  return 'FREE';
}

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

interface PlanCandidate extends EffectivePlanInfo {
  _rank: number;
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
      source: 'PERSONAL',
      combo_group_id: null,
      combo_group_name: null,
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
      source: 'PERSONAL',
      combo_group_id: null,
      combo_group_name: null,
    };
  }

  const now = Date.now();
  const candidates: PlanCandidate[] = [];

  // Nguồn (a): Gói cá nhân đang còn hiệu lực trong subscriptions
  const [personalRows] = await executor.query<RowDataPacket[]>(
    `SELECT s.id, s.status, s.started_at, s.expires_at,
            sp.code AS plan_code, sp.name AS plan_name, sp.daily_ai_limit,
            sp.effective_tier AS plan_effective_tier, sp.plan_group
     FROM subscriptions s
     INNER JOIN subscription_plans sp ON sp.id = s.plan_id
     WHERE s.user_id = ?
       AND s.status IN ('ACTIVE', 'TRIAL')
       AND (s.expires_at IS NULL OR s.expires_at > NOW())
     ORDER BY s.id DESC`,
    [userId]
  );

  for (const sub of personalRows) {
    const expiresMs = sub.expires_at ? new Date(sub.expires_at).getTime() : null;
    const daysRemaining =
      expiresMs && expiresMs > now
        ? Math.ceil((expiresMs - now) / (1000 * 60 * 60 * 24))
        : 0;
    const planCode = String(sub.plan_code).toUpperCase();
    const isTrialActive = sub.status === 'TRIAL' && daysRemaining > 0;
    const isPaidActive = sub.status === 'ACTIVE' && (expiresMs === null || expiresMs > now);

    let effectiveTier: PlanTier = 'FREE';
    if (isPaidActive) {
      effectiveTier = normalizeTier(sub.plan_effective_tier, planCode);
    } else if (isTrialActive) {
      effectiveTier = 'PLUS';
    }

    const dailyLimit = Number(
      sub.daily_ai_limit ?? (effectiveTier === 'PRO' ? 100 : effectiveTier === 'PLUS' ? 50 : 5)
    );

    candidates.push({
      plan_code: planCode,
      plan_name: String(sub.plan_name),
      status: String(sub.status),
      daily_ai_limit: dailyLimit,
      trial_days_remaining: isTrialActive ? daysRemaining : 0,
      is_trial_active: isTrialActive,
      effective_tier: effectiveTier,
      expires_at: sub.expires_at ? new Date(sub.expires_at).toISOString() : null,
      source: 'PERSONAL',
      combo_group_id: null,
      combo_group_name: null,
      _rank: tierScore(effectiveTier),
    });
  }

  // Nguồn (b): Thừa hưởng từ Nhóm Combo 5 tài khoản (combo_group_members JOIN combo_groups)
  const [comboRows] = await executor.query<RowDataPacket[]>(
    `SELECT cg.id AS group_id, cg.group_name, cg.expires_at, cg.status AS group_status,
            sp.code AS plan_code, sp.name AS plan_name, sp.daily_ai_limit,
            sp.effective_tier AS plan_effective_tier
     FROM combo_group_members cgm
     INNER JOIN combo_groups cg ON cg.id = cgm.group_id
     INNER JOIN subscription_plans sp ON sp.id = cg.plan_id
     WHERE cgm.student_id = ?
       AND cg.status = 'ACTIVE'
       AND cg.expires_at > NOW()
     ORDER BY cg.expires_at DESC, cg.id DESC`,
    [userId]
  );

  for (const row of comboRows) {
    const planCode = String(row.plan_code).toUpperCase();
    const effectiveTier = normalizeTier(row.plan_effective_tier, planCode);
    const dailyLimit = Number(
      row.daily_ai_limit ?? (effectiveTier === 'PRO' ? 100 : effectiveTier === 'PLUS' ? 50 : 5)
    );

    candidates.push({
      plan_code: planCode,
      plan_name: String(row.plan_name),
      status: 'ACTIVE',
      daily_ai_limit: dailyLimit,
      trial_days_remaining: 0,
      is_trial_active: false,
      effective_tier: effectiveTier,
      expires_at: row.expires_at ? new Date(row.expires_at).toISOString() : null,
      source: 'COMBO',
      combo_group_id: Number(row.group_id),
      combo_group_name: String(row.group_name),
      _rank: tierScore(effectiveTier),
    });
  }

  if (candidates.length === 0) {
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
      source: 'PERSONAL',
      combo_group_id: null,
      combo_group_name: null,
    };
  }

  // Luôn chọn nguồn có bậc quyền cao nhất (PRO > PLUS > FREE), cùng bậc ưu tiên daily_ai_limit cao nhất
  candidates.sort((a, b) => {
    if (b._rank !== a._rank) return b._rank - a._rank;
    if (b.daily_ai_limit !== a.daily_ai_limit) return b.daily_ai_limit - a.daily_ai_limit;
    // Nếu 1 gói là PAID còn 1 gói là FREE TRIAL, ưu tiên PAID/COMBO
    const aPaid = a.status === 'ACTIVE' ? 1 : 0;
    const bPaid = b.status === 'ACTIVE' ? 1 : 0;
    if (bPaid !== aPaid) return bPaid - aPaid;
    return 0;
  });

  const best = candidates[0];
  return {
    plan_code: best.plan_code,
    plan_name: best.plan_name,
    status: best.status,
    daily_ai_limit: best.daily_ai_limit,
    trial_days_remaining: best.trial_days_remaining,
    is_trial_active: best.is_trial_active,
    effective_tier: best.effective_tier,
    expires_at: best.expires_at,
    source: best.source,
    combo_group_id: best.combo_group_id,
    combo_group_name: best.combo_group_name,
  };
}
