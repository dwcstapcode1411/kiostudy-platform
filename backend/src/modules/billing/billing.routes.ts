import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import { authenticateJWT, requireRoles, writeAuditLog } from '../../middleware/auth';
import {
  generateUniqueComboInviteCode,
  provisionComboGroupInTransaction,
} from '../../utils/comboHelper';
import { sendNotification } from '../../utils/notify';
import { getEffectiveUserPlan } from '../../utils/subscription';
import { getDailyAiQuotaStatus } from '../ai-engine/aiService';

const router = Router();

const subscribeSchema = z.object({
  plan_code: z.string().trim().min(2).max(50),
  months: z.coerce.number().int().min(1).max(12).optional(),
  billing_cycle: z.enum(['MONTHLY', 'SEMESTER']).optional().default('MONTHLY'),
  group_name: z.string().trim().max(120).optional().nullable(),
  target_student_id: z.coerce.number().int().positive().optional().nullable(),
});

const upgradeRequestSchema = z.object({
  plan_code: z.string().trim().min(2).max(50),
  billing_cycle: z.enum(['MONTHLY', 'SEMESTER']).optional().default('MONTHLY'),
  parent_id: z.coerce.number().int().positive().optional().nullable(),
  note: z.string().trim().max(300).optional().nullable(),
});

const respondUpgradeRequestSchema = z.object({
  action: z.enum(['APPROVE', 'DECLINE']),
});

const addMemberSchema = z.object({
  email: z.string().trim().email('Email học sinh không đúng định dạng.').max(191),
});

const joinComboSchema = z.object({
  invite_code: z.string().trim().min(4, 'Mã mời nhóm không hợp lệ.').max(24),
});

const updateComboGroupSchema = z.object({
  group_name: z.string().trim().min(2).max(120).optional(),
  regenerate_invite_code: z.boolean().optional(),
});

function parseAvatarJson(raw: unknown): Record<string, number> | null {
  if (!raw) return null;
  if (typeof raw === 'object') return raw as Record<string, number>;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as Record<string, number>;
    } catch {
      return null;
    }
  }
  return null;
}

async function fetchComboGroupMembers(groupIds: number[]) {
  if (groupIds.length === 0) return new Map<number, Array<Record<string, unknown>>>();
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT cgm.group_id, cgm.student_id, cgm.joined_at, cgm.added_by,
            u.full_name, u.email, u.school_name,
            sp.grade_level, sp.avatar_json,
            (SELECT COUNT(*)
               FROM parent_student_links psl
               WHERE psl.student_id = cgm.student_id AND psl.status = 'LINKED' AND psl.parent_id IS NOT NULL) AS linked_parents_count
     FROM combo_group_members cgm
     INNER JOIN users u ON u.id = cgm.student_id
     LEFT JOIN student_profiles sp ON sp.user_id = cgm.student_id
     WHERE cgm.group_id IN (?)
     ORDER BY cgm.joined_at ASC, cgm.id ASC`,
    [groupIds]
  );

  const map = new Map<number, Array<Record<string, unknown>>>();
  for (const r of rows) {
    const gId = Number(r.group_id);
    const list = map.get(gId) || [];
    list.push({
      student_id: Number(r.student_id),
      full_name: String(r.full_name),
      email: String(r.email),
      school_name: r.school_name ? String(r.school_name) : null,
      grade_level: Number(r.grade_level || 10),
      avatar_json: parseAvatarJson(r.avatar_json),
      linked_parents_count: Number(r.linked_parents_count || 0),
      joined_at: r.joined_at,
    });
    map.set(gId, list);
  }
  return map;
}

function serializePlanRow(p: RowDataPacket) {
  let features = p.features_json;
  if (typeof features === 'string') {
    try {
      features = JSON.parse(features);
    } catch {
      features = null;
    }
  }
  const monthlyPrice = Number(p.monthly_price || 0);
  const maxSeats = Math.max(1, Number(p.max_seats || 1));
  const pricePerSeat = Math.round(monthlyPrice / maxSeats);
  const semesterPrice = Math.round(monthlyPrice * 4 * 0.8);
  const semesterPricePerSeat = Math.round(semesterPrice / 4 / maxSeats);

  return {
    ...p,
    monthly_price: monthlyPrice,
    price_per_seat: pricePerSeat,
    semester_price: semesterPrice,
    semester_price_per_seat: semesterPricePerSeat,
    daily_ai_limit: Number(p.daily_ai_limit || 5),
    trial_days: Number(p.trial_days || 0),
    plan_group: String(p.plan_group || 'INDIVIDUAL'),
    effective_tier: String(p.effective_tier || 'FREE'),
    max_seats: maxSeats,
    badge_text: p.badge_text ? String(p.badge_text) : null,
    target_role: String(p.target_role || 'STUDENT'),
    max_attachments_per_grade: Number(p.max_attachments_per_grade || 2),
    max_file_mb: Number(p.max_file_mb || 2),
    platform_fee_discount_pct: Number(p.platform_fee_discount_pct || 0),
    features_json: features,
    is_active: Boolean(p.is_active),
  };
}

async function fetchComboOverviewForUser(userId: number) {
  const [ownedRows] = await pool.query<RowDataPacket[]>(
    `SELECT cg.id, cg.subscription_id, cg.owner_id, cg.group_name, cg.invite_code,
            cg.max_seats, cg.status, cg.expires_at, cg.created_at,
            sp.code AS plan_code, sp.name AS plan_name, sp.effective_tier,
            sp.daily_ai_limit, sp.monthly_price, sp.badge_text
     FROM combo_groups cg
     INNER JOIN subscription_plans sp ON sp.id = cg.plan_id
     WHERE cg.owner_id = ?
     ORDER BY FIELD(cg.status, 'ACTIVE', 'EXPIRED', 'CANCELLED'), cg.expires_at DESC, cg.id DESC`,
    [userId]
  );

  const ownedIds = ownedRows.map((r) => Number(r.id));
  const membersMap = await fetchComboGroupMembers(ownedIds);

  const ownedGroups = ownedRows.map((r) => {
    const members = membersMap.get(Number(r.id)) || [];
    return {
      id: Number(r.id),
      subscription_id: Number(r.subscription_id),
      owner_id: Number(r.owner_id),
      group_name: String(r.group_name),
      invite_code: String(r.invite_code),
      max_seats: Number(r.max_seats || 5),
      used_seats: members.length,
      status: String(r.status),
      expires_at: r.expires_at,
      created_at: r.created_at,
      plan_code: String(r.plan_code),
      plan_name: String(r.plan_name),
      effective_tier: String(r.effective_tier || 'PLUS'),
      daily_ai_limit: Number(r.daily_ai_limit || 50),
      monthly_price: Number(r.monthly_price || 0),
      badge_text: r.badge_text ? String(r.badge_text) : null,
      members,
    };
  });

  const [joinedRows] = await pool.query<RowDataPacket[]>(
    `SELECT cg.id, cg.owner_id, cg.group_name, cg.invite_code, cg.max_seats,
            cg.status, cg.expires_at, cgm.joined_at,
            owner_u.full_name AS owner_name, owner_u.email AS owner_email,
            sp.code AS plan_code, sp.name AS plan_name, sp.effective_tier, sp.daily_ai_limit,
            (SELECT COUNT(*) FROM combo_group_members x WHERE x.group_id = cg.id) AS used_seats
     FROM combo_group_members cgm
     INNER JOIN combo_groups cg ON cg.id = cgm.group_id
     INNER JOIN users owner_u ON owner_u.id = cg.owner_id
     INNER JOIN subscription_plans sp ON sp.id = cg.plan_id
     WHERE cgm.student_id = ?
       AND cg.status = 'ACTIVE'
       AND cg.expires_at > NOW()
     ORDER BY CASE sp.effective_tier WHEN 'PRO' THEN 3 WHEN 'PLUS' THEN 2 ELSE 1 END DESC, cg.expires_at DESC
     LIMIT 1`,
    [userId]
  );

  const joinedGroup = joinedRows[0]
    ? {
        id: Number(joinedRows[0].id),
        owner_id: Number(joinedRows[0].owner_id),
        owner_name: String(joinedRows[0].owner_name),
        owner_email: String(joinedRows[0].owner_email),
        group_name: String(joinedRows[0].group_name),
        max_seats: Number(joinedRows[0].max_seats || 5),
        used_seats: Number(joinedRows[0].used_seats || 1),
        status: String(joinedRows[0].status),
        expires_at: joinedRows[0].expires_at,
        joined_at: joinedRows[0].joined_at,
        plan_code: String(joinedRows[0].plan_code),
        plan_name: String(joinedRows[0].plan_name),
        effective_tier: String(joinedRows[0].effective_tier || 'PLUS'),
        daily_ai_limit: Number(joinedRows[0].daily_ai_limit || 50),
      }
    : null;

  return { owned_groups: ownedGroups, joined_group: joinedGroup };
}

// GET /api/billing/plans?target_role=STUDENT|MENTOR|ALL
router.get('/plans', async (req: Request, res: Response): Promise<void> => {
  const targetRoleParam = String(req.query.target_role || 'STUDENT').toUpperCase();
  try {
    const whereClause =
      targetRoleParam === 'ALL'
        ? ''
        : targetRoleParam === 'MENTOR'
          ? "WHERE target_role = 'MENTOR'"
          : "WHERE target_role = 'STUDENT'";

    const [plans] = await pool.query<RowDataPacket[]>(
      `SELECT id, code, name, monthly_price, daily_ai_limit, trial_days,
              plan_group, effective_tier, max_seats, badge_text,
              target_role, max_attachments_per_grade, max_file_mb, platform_fee_discount_pct,
              features_json, is_active
       FROM subscription_plans
       ${whereClause}
       ORDER BY id ASC`
    );
    res.status(200).json({
      plans: plans.map(serializePlanRow),
    });
  } catch (error) {
    console.error('[billing/plans] Error:', error);
    res.status(500).json({ error: 'Không thể tải danh sách gói cước KIOSTUDY.' });
  }
});

// GET /api/billing/overview — Endpoint thống nhất cho Trung tâm Gói cước & Combo (/billing)
router.get(
  '/overview',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const userId = req.user!.id;
      const role = req.user!.role;

      const [effectivePlan, quotaStatus, comboData] = await Promise.all([
        getEffectiveUserPlan(pool, userId, role),
        getDailyAiQuotaStatus(userId, role),
        fetchComboOverviewForUser(userId),
      ]);

      const planTargetRole = role === 'MENTOR' ? 'MENTOR' : 'STUDENT';
      const [planRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, code, name, monthly_price, daily_ai_limit, trial_days,
                plan_group, effective_tier, max_seats, badge_text,
                target_role, max_attachments_per_grade, max_file_mb, platform_fee_discount_pct,
                features_json, is_active
         FROM subscription_plans
         WHERE is_active = TRUE AND target_role = ?
         ORDER BY id ASC`,
        [planTargetRole]
      );
      const plans = planRows.map(serializePlanRow);

      let mentorPlan: Record<string, unknown> | null = null;
      if (role === 'MENTOR') {
        const [mpRows] = await pool.query<RowDataPacket[]>(
          `SELECT mp.active_mentor_plan_code,
                  sp.name AS plan_name, sp.monthly_price, sp.daily_ai_limit,
                  sp.max_attachments_per_grade, sp.max_file_mb, sp.platform_fee_discount_pct
           FROM mentor_profiles mp
           LEFT JOIN subscription_plans sp ON sp.code = mp.active_mentor_plan_code
           WHERE mp.user_id = ? LIMIT 1`,
          [userId]
        );
        if (mpRows.length > 0) {
          const mp = mpRows[0];
          mentorPlan = {
            plan_code: String(mp.active_mentor_plan_code || 'MENTOR_FREE'),
            plan_name: String(mp.plan_name || 'Mentor Cơ bản'),
            monthly_price: Number(mp.monthly_price || 0),
            daily_ai_limit: Number(mp.daily_ai_limit || 5),
            max_attachments_per_grade: Number(mp.max_attachments_per_grade || 2),
            max_file_mb: Number(mp.max_file_mb || 2),
            platform_fee_discount_pct: Number(mp.platform_fee_discount_pct || 0),
          };
        }
      }

      let linkedParents: Array<Record<string, unknown>> = [];
      let linkedStudents: Array<Record<string, unknown>> = [];
      let upgradeRequests: Array<Record<string, unknown>> = [];

      if (role === 'STUDENT') {
        const [pRows] = await pool.query<RowDataPacket[]>(
          `SELECT u.id, u.full_name, u.email, psl.relationship, psl.linked_at
           FROM parent_student_links psl
           INNER JOIN users u ON u.id = psl.parent_id
           WHERE psl.student_id = ? AND psl.status = 'LINKED' AND psl.parent_id IS NOT NULL
           ORDER BY psl.linked_at DESC`,
          [userId]
        );
        linkedParents = pRows.map((p) => ({
          id: Number(p.id),
          full_name: String(p.full_name),
          email: String(p.email),
          relationship: p.relationship ? String(p.relationship) : 'Phụ huynh',
        }));

        const [reqRows] = await pool.query<RowDataPacket[]>(
          `SELECT ur.id, ur.student_id, ur.parent_id, ur.plan_code, ur.billing_cycle,
                  ur.note, ur.status, ur.responded_at, ur.created_at,
                  u.full_name AS parent_name,
                  sp.name AS plan_name, sp.monthly_price, sp.max_seats
           FROM upgrade_requests ur
           INNER JOIN users u ON u.id = ur.parent_id
           LEFT JOIN subscription_plans sp ON sp.code = ur.plan_code
           WHERE ur.student_id = ?
           ORDER BY ur.created_at DESC
           LIMIT 20`,
          [userId]
        );
        upgradeRequests = reqRows.map((r) => ({
          id: Number(r.id),
          student_id: Number(r.student_id),
          parent_id: Number(r.parent_id),
          parent_name: String(r.parent_name),
          plan_code: String(r.plan_code),
          plan_name: String(r.plan_name || r.plan_code),
          monthly_price: Number(r.monthly_price || 0),
          max_seats: Number(r.max_seats || 1),
          billing_cycle: String(r.billing_cycle || 'MONTHLY'),
          note: r.note ? String(r.note) : null,
          status: String(r.status),
          responded_at: r.responded_at,
          created_at: r.created_at,
        }));
      } else if (role === 'PARENT') {
        const [cRows] = await pool.query<RowDataPacket[]>(
          `SELECT u.id, u.full_name, u.email, sp.grade_level, sp.avatar_json
           FROM parent_student_links psl
           INNER JOIN users u ON u.id = psl.student_id
           LEFT JOIN student_profiles sp ON sp.user_id = u.id
           WHERE psl.parent_id = ? AND psl.status = 'LINKED'
           ORDER BY psl.linked_at DESC`,
          [userId]
        );
        linkedStudents = await Promise.all(
          cRows.map(async (c) => {
            const cPlan = await getEffectiveUserPlan(pool, Number(c.id), 'STUDENT');
            return {
              id: Number(c.id),
              full_name: String(c.full_name),
              email: String(c.email),
              grade_level: Number(c.grade_level || 10),
              avatar_json: parseAvatarJson(c.avatar_json),
              current_plan: cPlan,
            };
          })
        );

        const [reqRows] = await pool.query<RowDataPacket[]>(
          `SELECT ur.id, ur.student_id, ur.parent_id, ur.plan_code, ur.billing_cycle,
                  ur.note, ur.status, ur.responded_at, ur.created_at,
                  u.full_name AS student_name, u.email AS student_email,
                  sp.name AS plan_name, sp.monthly_price, sp.max_seats, sp.plan_group
           FROM upgrade_requests ur
           INNER JOIN users u ON u.id = ur.student_id
           LEFT JOIN subscription_plans sp ON sp.code = ur.plan_code
           WHERE ur.parent_id = ?
           ORDER BY FIELD(ur.status, 'PENDING', 'APPROVED', 'DECLINED', 'CANCELLED'), ur.created_at DESC
           LIMIT 30`,
          [userId]
        );
        upgradeRequests = reqRows.map((r) => ({
          id: Number(r.id),
          student_id: Number(r.student_id),
          student_name: String(r.student_name),
          student_email: String(r.student_email),
          parent_id: Number(r.parent_id),
          plan_code: String(r.plan_code),
          plan_name: String(r.plan_name || r.plan_code),
          plan_group: String(r.plan_group || 'INDIVIDUAL'),
          monthly_price: Number(r.monthly_price || 0),
          max_seats: Number(r.max_seats || 1),
          billing_cycle: String(r.billing_cycle || 'MONTHLY'),
          note: r.note ? String(r.note) : null,
          status: String(r.status),
          responded_at: r.responded_at,
          created_at: r.created_at,
        }));
      }

      res.status(200).json({
        current_plan: {
          ...effectivePlan,
          used_ai_today: quotaStatus.used_today,
          remaining_ai_today: quotaStatus.remaining,
        },
        used_ai_today: quotaStatus.used_today,
        mentor_plan: mentorPlan,
        plans,
        owned_groups: comboData.owned_groups,
        joined_group: comboData.joined_group,
        linked_parents: linkedParents,
        linked_students: linkedStudents,
        upgrade_requests: upgradeRequests,
      });
    } catch (error) {
      console.error('[billing/overview] GET Error:', error);
      res.status(500).json({ error: 'Không thể tải tổng quan gói cước của bạn.' });
    }
  }
);

// POST /api/billing/subscribe — Đăng ký / nâng cấp gói cá nhân hoặc Combo 5 tài khoản (chống mua trùng/mua lùi + hỗ trợ PH mua cho con)
router.post(
  '/subscribe',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const parsed = subscribeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Thông tin đăng ký gói cước không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const planCode = parsed.data.plan_code.toUpperCase();
    const billingCycle = parsed.data.billing_cycle;
    const months = parsed.data.months ?? (billingCycle === 'SEMESTER' ? 4 : 1);
    const customGroupName = parsed.data.group_name;
    const requestedTargetStudentId = parsed.data.target_student_id ?? null;

    let conn: PoolConnection | null = null;
    try {
      conn = await pool.getConnection();
      await conn.beginTransaction();

      const [planRows] = await conn.query<RowDataPacket[]>(
        `SELECT * FROM subscription_plans WHERE code = ? LIMIT 1`,
        [planCode]
      );
      if (planRows.length === 0 || !planRows[0].is_active) {
        await conn.rollback();
        conn.release();
        res.status(404).json({ error: `Gói cước ${planCode} hiện chưa khả dụng.` });
        return;
      }

      const plan = planRows[0];
      const isMentorPlan = String(plan.target_role || 'STUDENT').toUpperCase() === 'MENTOR';
      if (isMentorPlan && !['MENTOR', 'SUPER_ADMIN'].includes(req.user!.role)) {
        await conn.rollback();
        conn.release();
        res.status(403).json({ error: 'Gói này chỉ dành cho tài khoản Cố vấn (Mentor).' });
        return;
      }

      const planGroup = String(plan.plan_group || 'INDIVIDUAL').toUpperCase();
      const isCombo = !isMentorPlan && (planGroup === 'COMBO' || Number(plan.max_seats || 1) > 1);
      const isIndividual = !isMentorPlan && !isCombo && planGroup === 'INDIVIDUAL';
      const maxSeats = Math.max(1, Number(plan.max_seats || 1));
      const isFree = planCode === 'FREE';
      const requestedTier = String(plan.effective_tier || 'FREE').toUpperCase();

      // Xác định người thụ hưởng (hỗ trợ Phụ huynh mua gói cá nhân cho con đã liên kết)
      let beneficiaryUserId = req.user!.id;
      let beneficiaryRole = req.user!.role;
      let beneficiaryName = req.user!.full_name;

      if (requestedTargetStudentId && requestedTargetStudentId !== req.user!.id) {
        if (!['PARENT', 'SUPER_ADMIN'].includes(req.user!.role)) {
          await conn.rollback();
          conn.release();
          res.status(403).json({ error: 'Chỉ Phụ huynh đã liên kết mới có thể mua gói hộ học sinh.' });
          return;
        }
        if (req.user!.role === 'PARENT') {
          const [linkRows] = await conn.query<RowDataPacket[]>(
            `SELECT psl.id, u.full_name
             FROM parent_student_links psl
             INNER JOIN users u ON u.id = psl.student_id
             WHERE psl.parent_id = ? AND psl.student_id = ? AND psl.status = 'LINKED'
             LIMIT 1`,
            [req.user!.id, requestedTargetStudentId]
          );
          if (linkRows.length === 0) {
            await conn.rollback();
            conn.release();
            res.status(403).json({ error: 'Tài khoản học sinh này chưa liên kết với tài khoản Phụ huynh của bạn.' });
            return;
          }
          beneficiaryName = String(linkRows[0].full_name);
        } else {
          const [uRows] = await conn.query<RowDataPacket[]>(
            `SELECT full_name FROM users WHERE id = ? LIMIT 1`,
            [requestedTargetStudentId]
          );
          if (uRows.length > 0) beneficiaryName = String(uRows[0].full_name);
        }
        beneficiaryUserId = requestedTargetStudentId;
        beneficiaryRole = 'STUDENT';
      }

      // Kiểm tra chống mua trùng / mua lùi gói cho gói Cá nhân (INDIVIDUAL)
      if (isIndividual && !isFree) {
        const eff = await getEffectiveUserPlan(conn, beneficiaryUserId, beneficiaryRole);
        const hasRealActiveRights =
          (eff.status === 'ACTIVE' && eff.plan_code !== 'FREE') || eff.source === 'COMBO';
        if (hasRealActiveRights) {
          const tierVal = (t: string) => (t === 'PRO' ? 3 : t === 'PLUS' ? 2 : 1);
          const curVal = tierVal(eff.effective_tier);
          const reqVal = tierVal(requestedTier);
          const sourceLabel =
            eff.source === 'COMBO'
              ? `Combo nhóm "${eff.combo_group_name || '5 tài khoản'}"`
              : `gói cá nhân ${eff.plan_name}`;

          if (curVal > reqVal) {
            await conn.rollback();
            conn.release();
            res.status(400).json({
              code: 'ALREADY_HIGHER_PLAN',
              error: `Tài khoản đang sử dụng quyền ${eff.effective_tier} cao hơn (${sourceLabel}), không thể mua lùi xuống ${plan.name}.`,
            });
            return;
          }
          if (curVal === reqVal) {
            await conn.rollback();
            conn.release();
            res.status(400).json({
              code: 'ALREADY_ACTIVE_PLAN',
              error: `Bạn đang có đầy đủ quyền ${eff.effective_tier} thông qua ${sourceLabel}, không cần mua trùng thêm.`,
            });
            return;
          }
        }
      }

      // Chặn mua lùi Combo (nếu đang sở hữu COMBO_PRO_5 còn hạn -> không mua lùi COMBO_PLUS_5)
      if (isCombo && requestedTier === 'PLUS') {
        const [ownedProCombo] = await conn.query<RowDataPacket[]>(
          `SELECT cg.id, cg.group_name
           FROM combo_groups cg
           INNER JOIN subscription_plans sp ON sp.id = cg.plan_id
           WHERE cg.owner_id = ?
             AND cg.status = 'ACTIVE'
             AND cg.expires_at > NOW()
             AND sp.effective_tier = 'PRO'
           LIMIT 1`,
          [req.user!.id]
        );
        if (ownedProCombo.length > 0) {
          await conn.rollback();
          conn.release();
          res.status(400).json({
            code: 'ALREADY_HIGHER_PLAN',
            error: `Bạn đang sở hữu nhóm "${ownedProCombo[0].group_name}" ở bậc Pro cao hơn, không thể mua lùi xuống Combo Plus.`,
          });
          return;
        }
      }

      // Khóa các subscription hiện tại của người thụ hưởng
      const subOwnerId = isCombo ? req.user!.id : beneficiaryUserId;
      const [oldSubs] = await conn.query<RowDataPacket[]>(
        `SELECT id, plan_id, status FROM subscriptions WHERE user_id = ? FOR UPDATE`,
        [subOwnerId]
      );

      if (!isCombo && oldSubs.length > 0) {
        await conn.query(
          `UPDATE subscriptions
           SET status = 'EXPIRED'
           WHERE user_id = ? AND status IN ('ACTIVE', 'TRIAL')`,
          [subOwnerId]
        );
      }

      const subStatus = isFree ? 'TRIAL' : 'ACTIVE';
      const durationDays = isFree
        ? Number(plan.trial_days || 14)
        : billingCycle === 'SEMESTER' && !parsed.data.months
          ? 180
          : months * 30;
      const discountFactor = billingCycle === 'SEMESTER' && !isFree ? 0.8 : 1;
      const totalAmount = Number(
        (Number(plan.monthly_price) * months * discountFactor).toFixed(2)
      );

      const [subRes] = await conn.query<ResultSetHeader>(
        `INSERT INTO subscriptions (user_id, plan_id, status, started_at, expires_at)
         VALUES (?, ?, ?, NOW(), DATE_ADD(NOW(), INTERVAL ? DAY))`,
        [subOwnerId, plan.id, subStatus, durationDays]
      );

      if (isMentorPlan) {
        await conn.query(
          `UPDATE mentor_profiles SET active_mentor_plan_code = ? WHERE user_id = ?`,
          [planCode, req.user!.id]
        );
      }

      const txCode = `TX-SUB-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;
      const beneficiarySuffix =
        !isCombo && subOwnerId !== req.user!.id ? ` cho em ${beneficiaryName}` : '';
      await conn.query(
        `INSERT INTO transactions (tx_code, user_id, related_contract_id, tx_type, amount, description)
         VALUES (?, ?, NULL, 'SUBSCRIPTION', ?, ?)`,
        [
          txCode,
          req.user!.id,
          totalAmount,
          `Đăng ký ${plan.name}${beneficiarySuffix} (${
            isFree
              ? `${durationDays} ngày dùng thử`
              : billingCycle === 'SEMESTER'
                ? `Học kỳ – tiết kiệm 20%`
                : `${months} tháng`
          })`,
        ]
      );

      let comboGroupPayload: Record<string, unknown> | null = null;
      let autoAddedIds: number[] = [];

      if (isCombo) {
        const provisioned = await provisionComboGroupInTransaction(conn, {
          subscriptionId: subRes.insertId,
          ownerId: req.user!.id,
          ownerRole: req.user!.role,
          ownerName: req.user!.full_name,
          planId: Number(plan.id),
          planCode,
          planName: String(plan.name),
          maxSeats,
          durationDays,
          customGroupName,
        });
        autoAddedIds = provisioned.auto_added_student_ids;
        comboGroupPayload = {
          id: provisioned.group_id,
          subscription_id: subRes.insertId,
          plan_code: planCode,
          plan_name: String(plan.name),
          effective_tier: String(plan.effective_tier || 'PLUS'),
          group_name: provisioned.group_name,
          invite_code: provisioned.invite_code,
          max_seats: provisioned.max_seats,
          status: 'ACTIVE',
          expires_at: provisioned.expires_at,
        };
      }

      await conn.commit();
      conn.release();
      conn = null;

      await writeAuditLog({
        userId: req.user!.id,
        action: isCombo ? 'SUBSCRIBE_COMBO_PLAN' : 'SUBSCRIBE_PLAN',
        targetTable: isCombo ? 'combo_groups' : 'subscriptions',
        targetId: comboGroupPayload ? Number(comboGroupPayload.id) : subRes.insertId,
        newValue: {
          plan_code: planCode,
          beneficiary_user_id: subOwnerId,
          status: subStatus,
          months,
          billing_cycle: billingCycle,
          amount: totalAmount,
          tx_code: txCode,
          ...(comboGroupPayload
            ? { invite_code: comboGroupPayload.invite_code, max_seats: maxSeats }
            : {}),
        },
      });

      if (comboGroupPayload) {
        void sendNotification({
          userId: req.user!.id,
          type: 'SYSTEM',
          title: `Kích hoạt thành công ${plan.name}!`,
          body: `Nhóm 5 tài khoản đã sẵn sàng. Mã mời nhóm của bạn là ${comboGroupPayload.invite_code}. Bấm để quản lý và thêm thành viên ngay!`,
          linkUrl: '/billing?tab=combo',
          createdBy: req.user!.id,
        });

        for (const sId of autoAddedIds) {
          if (sId !== req.user!.id) {
            void sendNotification({
              userId: sId,
              type: 'SYSTEM',
              title: `Bạn vừa được cấp quyền ${plan.name}!`,
              body: `${req.user!.full_name} đã kích hoạt ${plan.name} và tự động gán 1 suất thành viên cho tài khoản của bạn.`,
              linkUrl: '/billing?tab=combo',
              createdBy: req.user!.id,
            });
          }
        }
      } else if (subOwnerId !== req.user!.id) {
        void sendNotification({
          userId: subOwnerId,
          type: 'SYSTEM',
          title: `Phụ huynh đã kích hoạt ${plan.name} cho bạn!`,
          body: `${req.user!.full_name} vừa nâng cấp ${plan.name} cho tài khoản học tập của bạn. Khám phá ngay các đặc quyền mới nhé!`,
          linkUrl: '/billing',
          createdBy: req.user!.id,
        });
      }

      const membersMap = comboGroupPayload
        ? await fetchComboGroupMembers([Number(comboGroupPayload.id)])
        : new Map();
      const members = comboGroupPayload
        ? membersMap.get(Number(comboGroupPayload.id)) || []
        : [];

      res.status(201).json({
        message: `Đã kích hoạt ${plan.name}${beneficiarySuffix} thành công!`,
        subscription: {
          id: subRes.insertId,
          beneficiary_user_id: subOwnerId,
          plan_code: planCode,
          plan_name: String(plan.name),
          effective_tier: String(plan.effective_tier || 'FREE'),
          status: subStatus,
          duration_days: durationDays,
          amount_paid: totalAmount,
          tx_code: txCode,
        },
        ...(comboGroupPayload ? { combo_group: comboGroupPayload, members } : {}),
      });
    } catch (error) {
      if (conn) {
        await conn.rollback();
        conn.release();
      }
      console.error('[billing/subscribe] Error:', error);
      res.status(500).json({ error: 'Không thể nâng cấp gói cước lúc này.' });
    }
  }
);

// ============================================================================
// QUẢN LÝ NHÓM COMBO 5 TÀI KHOẢN (/api/billing/combo/*)
// ============================================================================

// GET /api/billing/combo/mine
router.get(
  '/combo/mine',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const userId = req.user!.id;

      const [ownedRows] = await pool.query<RowDataPacket[]>(
        `SELECT cg.id, cg.subscription_id, cg.owner_id, cg.group_name, cg.invite_code,
                cg.max_seats, cg.status, cg.expires_at, cg.created_at,
                sp.code AS plan_code, sp.name AS plan_name, sp.effective_tier,
                sp.daily_ai_limit, sp.monthly_price, sp.badge_text
         FROM combo_groups cg
         INNER JOIN subscription_plans sp ON sp.id = cg.plan_id
         WHERE cg.owner_id = ?
         ORDER BY FIELD(cg.status, 'ACTIVE', 'EXPIRED', 'CANCELLED'), cg.expires_at DESC, cg.id DESC`,
        [userId]
      );

      const ownedIds = ownedRows.map((r) => Number(r.id));
      const membersMap = await fetchComboGroupMembers(ownedIds);

      const ownedGroups = ownedRows.map((r) => {
        const members = membersMap.get(Number(r.id)) || [];
        return {
          id: Number(r.id),
          subscription_id: Number(r.subscription_id),
          owner_id: Number(r.owner_id),
          group_name: String(r.group_name),
          invite_code: String(r.invite_code),
          max_seats: Number(r.max_seats || 5),
          used_seats: members.length,
          status: String(r.status),
          expires_at: r.expires_at,
          created_at: r.created_at,
          plan_code: String(r.plan_code),
          plan_name: String(r.plan_name),
          effective_tier: String(r.effective_tier || 'PLUS'),
          daily_ai_limit: Number(r.daily_ai_limit || 50),
          monthly_price: Number(r.monthly_price || 0),
          badge_text: r.badge_text ? String(r.badge_text) : null,
          members,
        };
      });

      const [joinedRows] = await pool.query<RowDataPacket[]>(
        `SELECT cg.id, cg.owner_id, cg.group_name, cg.invite_code, cg.max_seats,
                cg.status, cg.expires_at, cgm.joined_at,
                owner_u.full_name AS owner_name, owner_u.email AS owner_email,
                sp.code AS plan_code, sp.name AS plan_name, sp.effective_tier, sp.daily_ai_limit,
                (SELECT COUNT(*) FROM combo_group_members x WHERE x.group_id = cg.id) AS used_seats
         FROM combo_group_members cgm
         INNER JOIN combo_groups cg ON cg.id = cgm.group_id
         INNER JOIN users owner_u ON owner_u.id = cg.owner_id
         INNER JOIN subscription_plans sp ON sp.id = cg.plan_id
         WHERE cgm.student_id = ?
           AND cg.status = 'ACTIVE'
           AND cg.expires_at > NOW()
         ORDER BY CASE sp.effective_tier WHEN 'PRO' THEN 3 WHEN 'PLUS' THEN 2 ELSE 1 END DESC, cg.expires_at DESC
         LIMIT 1`,
        [userId]
      );

      const joinedGroup = joinedRows[0]
        ? {
            id: Number(joinedRows[0].id),
            owner_id: Number(joinedRows[0].owner_id),
            owner_name: String(joinedRows[0].owner_name),
            owner_email: String(joinedRows[0].owner_email),
            group_name: String(joinedRows[0].group_name),
            max_seats: Number(joinedRows[0].max_seats || 5),
            used_seats: Number(joinedRows[0].used_seats || 1),
            status: String(joinedRows[0].status),
            expires_at: joinedRows[0].expires_at,
            joined_at: joinedRows[0].joined_at,
            plan_code: String(joinedRows[0].plan_code),
            plan_name: String(joinedRows[0].plan_name),
            effective_tier: String(joinedRows[0].effective_tier || 'PLUS'),
            daily_ai_limit: Number(joinedRows[0].daily_ai_limit || 50),
          }
        : null;

      res.status(200).json({
        owned_groups: ownedGroups,
        joined_group: joinedGroup,
      });
    } catch (error) {
      console.error('[billing/combo/mine] GET Error:', error);
      res.status(500).json({ error: 'Không thể tải thông tin Nhóm Combo.' });
    }
  }
);

// POST /api/billing/combo/:groupId/members — Chủ nhóm thêm học sinh bằng email (SELECT ... FOR UPDATE)
router.post(
  '/combo/:groupId/members',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const groupId = Number(req.params.groupId);
    if (!Number.isInteger(groupId) || groupId <= 0) {
      res.status(400).json({ error: 'Mã nhóm Combo không hợp lệ.' });
      return;
    }

    const parsed = addMemberSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Email học sinh không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const targetEmail = parsed.data.email.toLowerCase();
    let conn: PoolConnection | null = null;

    try {
      conn = await pool.getConnection();
      await conn.beginTransaction();

      const [grpRows] = await conn.query<RowDataPacket[]>(
        `SELECT cg.*, sp.name AS plan_name, sp.code AS plan_code, sp.effective_tier
         FROM combo_groups cg
         INNER JOIN subscription_plans sp ON sp.id = cg.plan_id
         WHERE cg.id = ?
         FOR UPDATE`,
        [groupId]
      );

      if (grpRows.length === 0) {
        await conn.rollback();
        conn.release();
        res.status(404).json({ error: 'Không tìm thấy nhóm Combo.' });
        return;
      }

      const grp = grpRows[0];
      if (Number(grp.owner_id) !== req.user!.id && req.user!.role !== 'SUPER_ADMIN') {
        await conn.rollback();
        conn.release();
        res.status(403).json({ error: 'Chỉ chủ nhóm mới có quyền thêm thành viên.' });
        return;
      }

      if (grp.status !== 'ACTIVE' || new Date(grp.expires_at).getTime() <= Date.now()) {
        await conn.rollback();
        conn.release();
        res.status(400).json({ error: 'Gói Combo này đã hết hạn hoặc bị hủy.' });
        return;
      }

      const [userRows] = await conn.query<RowDataPacket[]>(
        `SELECT u.id, u.full_name, u.email, u.is_active, r.code AS role_code
         FROM users u
         INNER JOIN roles r ON r.id = u.role_id
         WHERE LOWER(u.email) = ?
         LIMIT 1`,
        [targetEmail]
      );

      if (userRows.length === 0) {
        await conn.rollback();
        conn.release();
        res.status(404).json({ error: `Không tìm thấy tài khoản với email ${targetEmail}.` });
        return;
      }

      const targetUser = userRows[0];
      if (String(targetUser.role_code) !== 'STUDENT') {
        await conn.rollback();
        conn.release();
        res.status(400).json({ error: 'Suất thành viên Combo chỉ cấp cho tài khoản Học sinh (STUDENT).' });
        return;
      }

      if (!targetUser.is_active) {
        await conn.rollback();
        conn.release();
        res.status(400).json({ error: 'Tài khoản học sinh này hiện đang bị khóa.' });
        return;
      }

      const [existingMembers] = await conn.query<RowDataPacket[]>(
        `SELECT student_id FROM combo_group_members WHERE group_id = ?`,
        [groupId]
      );

      if (existingMembers.some((m) => Number(m.student_id) === Number(targetUser.id))) {
        await conn.rollback();
        conn.release();
        res.status(409).json({ error: `Học sinh ${targetUser.full_name} đã có trong nhóm này rồi.` });
        return;
      }

      const maxSeats = Number(grp.max_seats || 5);
      if (existingMembers.length >= maxSeats) {
        await conn.rollback();
        conn.release();
        res.status(400).json({
          code: 'COMBO_SEATS_FULL',
          error: `Nhóm đã sử dụng đủ ${maxSeats}/${maxSeats} suất thành viên. Hãy gỡ bớt 1 suất trống trước khi thêm mới.`,
        });
        return;
      }

      await conn.query(
        `INSERT INTO combo_group_members (group_id, student_id, added_by)
         VALUES (?, ?, ?)`,
        [groupId, targetUser.id, req.user!.id]
      );

      await conn.commit();
      conn.release();
      conn = null;

      await writeAuditLog({
        userId: req.user!.id,
        action: 'COMBO_ADD_MEMBER',
        targetTable: 'combo_group_members',
        targetId: `${groupId}:${targetUser.id}`,
        newValue: { group_id: groupId, student_id: targetUser.id, email: targetUser.email },
      });

      void sendNotification({
        userId: Number(targetUser.id),
        type: 'SYSTEM',
        title: `Bạn vừa được cấp quyền ${grp.plan_name}!`,
        body: `${req.user!.full_name} vừa thêm bạn vào nhóm "${grp.group_name}". Quyền lợi ${grp.effective_tier} đã được kích hoạt tự động cho tài khoản của bạn!`,
        linkUrl: '/billing/combo',
        createdBy: req.user!.id,
      });

      const membersMap = await fetchComboGroupMembers([groupId]);
      res.status(201).json({
        message: `Đã cấp quyền ${grp.plan_name} cho em ${targetUser.full_name}!`,
        members: membersMap.get(groupId) || [],
      });
    } catch (error) {
      if (conn) {
        await conn.rollback();
        conn.release();
      }
      console.error('[billing/combo/:groupId/members] POST Error:', error);
      res.status(500).json({ error: 'Không thể thêm thành viên vào nhóm Combo.' });
    }
  }
);

// POST /api/billing/combo/join — Học sinh tự tham gia nhóm bằng mã mời (SELECT ... FOR UPDATE)
router.post(
  '/combo/join',
  authenticateJWT,
  requireRoles('STUDENT'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = joinComboSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Mã mời nhóm không hợp lệ.' });
      return;
    }

    const inviteCode = parsed.data.invite_code.toUpperCase();
    let conn: PoolConnection | null = null;

    try {
      conn = await pool.getConnection();
      await conn.beginTransaction();

      const [grpRows] = await conn.query<RowDataPacket[]>(
        `SELECT cg.*, sp.name AS plan_name, sp.code AS plan_code, sp.effective_tier
         FROM combo_groups cg
         INNER JOIN subscription_plans sp ON sp.id = cg.plan_id
         WHERE UPPER(cg.invite_code) = ?
         FOR UPDATE`,
        [inviteCode]
      );

      if (grpRows.length === 0) {
        await conn.rollback();
        conn.release();
        res.status(404).json({ error: `Không tìm thấy nhóm Combo với mã mời "${inviteCode}".` });
        return;
      }

      const grp = grpRows[0];
      if (grp.status !== 'ACTIVE' || new Date(grp.expires_at).getTime() <= Date.now()) {
        await conn.rollback();
        conn.release();
        res.status(400).json({ error: 'Nhóm Combo này đã hết hạn sử dụng.' });
        return;
      }

      const [existingMembers] = await conn.query<RowDataPacket[]>(
        `SELECT student_id FROM combo_group_members WHERE group_id = ?`,
        [grp.id]
      );

      if (existingMembers.some((m) => Number(m.student_id) === req.user!.id)) {
        await conn.rollback();
        conn.release();
        res.status(409).json({ error: 'Bạn đã là thành viên của nhóm Combo này rồi.' });
        return;
      }

      const maxSeats = Number(grp.max_seats || 5);
      if (existingMembers.length >= maxSeats) {
        await conn.rollback();
        conn.release();
        res.status(400).json({
          code: 'COMBO_SEATS_FULL',
          error: `Nhóm "${grp.group_name}" đã kín đủ ${maxSeats}/${maxSeats} suất thành viên.`,
        });
        return;
      }

      await conn.query(
        `INSERT INTO combo_group_members (group_id, student_id, added_by)
         VALUES (?, ?, ?)`,
        [grp.id, req.user!.id, req.user!.id]
      );

      await conn.commit();
      conn.release();
      conn = null;

      await writeAuditLog({
        userId: req.user!.id,
        action: 'COMBO_JOIN_BY_CODE',
        targetTable: 'combo_group_members',
        targetId: `${grp.id}:${req.user!.id}`,
        newValue: { group_id: grp.id, invite_code: inviteCode },
      });

      void sendNotification({
        userId: req.user!.id,
        type: 'SYSTEM',
        title: `Bạn đã tham gia ${grp.plan_name}!`,
        body: `Quyền lợi ${grp.effective_tier} từ nhóm "${grp.group_name}" đã được kích hoạt tức thì cho tài khoản của bạn.`,
        linkUrl: '/billing/combo',
      });

      if (Number(grp.owner_id) !== req.user!.id) {
        void sendNotification({
          userId: Number(grp.owner_id),
          type: 'SOCIAL',
          title: `${req.user!.full_name} vừa tham gia nhóm ${grp.group_name}`,
          body: `Nhóm của bạn hiện đã dùng ${existingMembers.length + 1}/${maxSeats} suất thành viên.`,
          linkUrl: '/billing/combo',
          createdBy: req.user!.id,
        });
      }

      res.status(200).json({
        message: `Đã tham gia thành công nhóm "${grp.group_name}" (${grp.plan_name})!`,
        group: {
          id: Number(grp.id),
          group_name: String(grp.group_name),
          plan_code: String(grp.plan_code),
          plan_name: String(grp.plan_name),
          effective_tier: String(grp.effective_tier || 'PLUS'),
          expires_at: grp.expires_at,
        },
      });
    } catch (error) {
      if (conn) {
        await conn.rollback();
        conn.release();
      }
      console.error('[billing/combo/join] POST Error:', error);
      res.status(500).json({ error: 'Không thể tham gia nhóm Combo lúc này.' });
    }
  }
);

// DELETE /api/billing/combo/:groupId/members/:studentId — Gỡ thành viên hoặc tự rời nhóm
router.delete(
  '/combo/:groupId/members/:studentId',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const groupId = Number(req.params.groupId);
    const studentId = Number(req.params.studentId);
    if (!Number.isInteger(groupId) || groupId <= 0 || !Number.isInteger(studentId) || studentId <= 0) {
      res.status(400).json({ error: 'Tham số nhóm hoặc học sinh không hợp lệ.' });
      return;
    }

    try {
      const [grpRows] = await pool.query<RowDataPacket[]>(
        `SELECT cg.*, sp.name AS plan_name
         FROM combo_groups cg
         INNER JOIN subscription_plans sp ON sp.id = cg.plan_id
         WHERE cg.id = ? LIMIT 1`,
        [groupId]
      );
      if (grpRows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy nhóm Combo.' });
        return;
      }

      const grp = grpRows[0];
      const isOwner = Number(grp.owner_id) === req.user!.id;
      const isSelf = studentId === req.user!.id;
      if (!isOwner && !isSelf && req.user!.role !== 'SUPER_ADMIN') {
        res.status(403).json({ error: 'Bạn không có quyền gỡ thành viên này.' });
        return;
      }

      const [del] = await pool.query<ResultSetHeader>(
        `DELETE FROM combo_group_members WHERE group_id = ? AND student_id = ?`,
        [groupId, studentId]
      );
      if (del.affectedRows === 0) {
        res.status(404).json({ error: 'Thành viên không tồn tại trong nhóm này.' });
        return;
      }

      await writeAuditLog({
        userId: req.user!.id,
        action: isSelf ? 'COMBO_LEAVE_GROUP' : 'COMBO_REMOVE_MEMBER',
        targetTable: 'combo_group_members',
        targetId: `${groupId}:${studentId}`,
      });

      if (!isSelf) {
        void sendNotification({
          userId: studentId,
          type: 'SYSTEM',
          title: `Bạn đã được gỡ khỏi nhóm ${grp.group_name}`,
          body: `Chủ nhóm đã thu hồi suất ${grp.plan_name} để điều chỉnh thành viên. Tài khoản của bạn sẽ trở về gói cá nhân hiện có.`,
          linkUrl: '/billing/combo',
          createdBy: req.user!.id,
        });
      }

      res.status(200).json({
        message: isSelf ? 'Bạn đã rời khỏi nhóm Combo.' : 'Đã gỡ thành viên khỏi nhóm và giải phóng 1 suất trống.',
      });
    } catch (error) {
      console.error('[billing/combo/:groupId/members/:studentId] DELETE Error:', error);
      res.status(500).json({ error: 'Không thể cập nhật thành viên nhóm.' });
    }
  }
);

// PATCH /api/billing/combo/:groupId — Đổi tên nhóm hoặc tạo lại mã mời mới
router.patch(
  '/combo/:groupId',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const groupId = Number(req.params.groupId);
    if (!Number.isInteger(groupId) || groupId <= 0) {
      res.status(400).json({ error: 'Mã nhóm Combo không hợp lệ.' });
      return;
    }

    const parsed = updateComboGroupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Dữ liệu cập nhật nhóm không hợp lệ.' });
      return;
    }

    try {
      const [grpRows] = await pool.query<RowDataPacket[]>(
        `SELECT cg.*, sp.code AS plan_code
         FROM combo_groups cg
         INNER JOIN subscription_plans sp ON sp.id = cg.plan_id
         WHERE cg.id = ? LIMIT 1`,
        [groupId]
      );
      if (grpRows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy nhóm Combo.' });
        return;
      }
      const grp = grpRows[0];
      if (Number(grp.owner_id) !== req.user!.id && req.user!.role !== 'SUPER_ADMIN') {
        res.status(403).json({ error: 'Chỉ chủ nhóm mới có quyền chỉnh sửa nhóm.' });
        return;
      }

      const updates: string[] = [];
      const params: unknown[] = [];
      let nextInviteCode = String(grp.invite_code);

      if (parsed.data.group_name) {
        updates.push('group_name = ?');
        params.push(parsed.data.group_name);
      }
      if (parsed.data.regenerate_invite_code) {
        nextInviteCode = await generateUniqueComboInviteCode(pool, String(grp.plan_code));
        updates.push('invite_code = ?');
        params.push(nextInviteCode);
      }

      if (updates.length === 0) {
        res.status(400).json({ error: 'Không có thông tin cần cập nhật.' });
        return;
      }

      params.push(groupId);
      await pool.query(`UPDATE combo_groups SET ${updates.join(', ')} WHERE id = ?`, params);

      res.status(200).json({
        message: 'Đã cập nhật thông tin nhóm Combo!',
        group_name: parsed.data.group_name || String(grp.group_name),
        invite_code: nextInviteCode,
      });
    } catch (error) {
      console.error('[billing/combo/:groupId] PATCH Error:', error);
      res.status(500).json({ error: 'Không thể cập nhật thông tin nhóm Combo.' });
    }
  }
);

// GET /api/billing/my-transactions — Lịch sử giao dịch & biên lai điện tử của tài khoản đang đăng nhập
router.get(
  '/my-transactions',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT t.id, t.tx_code, t.related_contract_id, t.tx_type, t.amount, t.description, t.created_at,
                c.contract_code
         FROM transactions t
         LEFT JOIN contracts_3party c ON c.id = t.related_contract_id
         WHERE t.user_id = ?
         ORDER BY t.created_at DESC
         LIMIT 100`,
        [req.user!.id]
      );

      const transactions = rows.map((r) => ({
        id: Number(r.id),
        tx_code: String(r.tx_code),
        related_contract_id: r.related_contract_id ? Number(r.related_contract_id) : null,
        contract_code: r.contract_code ? String(r.contract_code) : null,
        tx_type: String(r.tx_type),
        amount: Number(r.amount),
        description: String(r.description || ''),
        created_at: r.created_at,
      }));

      const totalSubscription = transactions
        .filter((t) => t.tx_type === 'SUBSCRIPTION')
        .reduce((acc, t) => acc + t.amount, 0);
      const totalEscrow = transactions
        .filter((t) => t.tx_type === 'ESCROW_DEPOSIT')
        .reduce((acc, t) => acc + t.amount, 0);

      res.status(200).json({
        transactions,
        summary: {
          total_count: transactions.length,
          total_subscription: totalSubscription,
          total_escrow: totalEscrow,
        },
      });
    } catch (error) {
      console.error('[billing/my-transactions] Error:', error);
      res.status(500).json({ error: 'Không thể tải lịch sử giao dịch.' });
    }
  }
);

// ============================================================================
// ĐỀ XUẤT NÂNG CẤP GÓI NHỜ PHỤ HUYNH DUYỆT 1 CHẠM (/api/billing/upgrade-requests)
// ============================================================================

// POST /api/billing/upgrade-requests — Học sinh gửi đề xuất nâng cấp gói cá nhân / Combo cho Phụ huynh
router.post(
  '/upgrade-requests',
  authenticateJWT,
  requireRoles('STUDENT'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = upgradeRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'Thông tin đề xuất nâng cấp không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const planCode = parsed.data.plan_code.toUpperCase();
    const billingCycle = parsed.data.billing_cycle;
    const note = parsed.data.note?.trim() || null;

    const ALLOWED_REQUEST_PLANS = new Set(['PLUS', 'PRO', 'COMBO_PLUS_5', 'COMBO_PRO_5']);
    if (!ALLOWED_REQUEST_PLANS.has(planCode)) {
      res.status(400).json({
        error: 'Chỉ có thể gửi đề xuất cho các gói PLUS, PRO, COMBO_PLUS_5 hoặc COMBO_PRO_5.',
      });
      return;
    }

    try {
      const [planRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, code, name, monthly_price, max_seats, is_active
         FROM subscription_plans
         WHERE code = ? AND is_active = TRUE
         LIMIT 1`,
        [planCode]
      );
      if (planRows.length === 0) {
        res.status(404).json({ error: `Gói cước ${planCode} hiện chưa khả dụng.` });
        return;
      }
      const plan = planRows[0];

      // Tìm Phụ huynh đã LINKED của học sinh
      const [parentLinks] = await pool.query<RowDataPacket[]>(
        `SELECT psl.parent_id, u.full_name AS parent_name
         FROM parent_student_links psl
         INNER JOIN users u ON u.id = psl.parent_id
         WHERE psl.student_id = ? AND psl.status = 'LINKED' AND psl.parent_id IS NOT NULL
         ORDER BY psl.linked_at DESC`,
        [req.user!.id]
      );
      if (parentLinks.length === 0) {
        res.status(400).json({
          code: 'NO_LINKED_PARENT',
          error:
            'Tài khoản của bạn chưa liên kết Phụ huynh. Hãy chia sẻ mã liên kết cho bố mẹ tại trang Học sinh để gửi đề xuất nhé!',
        });
        return;
      }

      let chosenParent = parentLinks[0];
      if (parsed.data.parent_id) {
        const matched = parentLinks.find((p) => Number(p.parent_id) === parsed.data.parent_id);
        if (!matched) {
          res.status(403).json({ error: 'Phụ huynh được chọn chưa liên kết với tài khoản của bạn.' });
          return;
        }
        chosenParent = matched;
      }
      const parentId = Number(chosenParent.parent_id);

      // Chống spam: tối đa 1 yêu cầu PENDING cho cùng 1 plan_code
      const [dupRows] = await pool.query<RowDataPacket[]>(
        `SELECT id FROM upgrade_requests
         WHERE student_id = ? AND parent_id = ? AND plan_code = ? AND status = 'PENDING'
         LIMIT 1`,
        [req.user!.id, parentId, planCode]
      );
      if (dupRows.length > 0) {
        res.status(409).json({
          code: 'DUPLICATE_PENDING_REQUEST',
          error: `Bạn đã gửi đề xuất ${plan.name} và đang chờ ${chosenParent.parent_name} duyệt rồi.`,
        });
        return;
      }

      const [ins] = await pool.query<ResultSetHeader>(
        `INSERT INTO upgrade_requests (student_id, parent_id, plan_code, billing_cycle, note, status)
         VALUES (?, ?, ?, ?, ?, 'PENDING')`,
        [req.user!.id, parentId, planCode, billingCycle, note]
      );

      void sendNotification({
        userId: parentId,
        type: 'SYSTEM',
        title: `Con ${req.user!.full_name} gửi đề xuất nâng cấp ${plan.name}`,
        body: note
          ? `Lời nhắn của con: "${note}". Bấm vào Cổng Phụ huynh để xem quyền lợi & duyệt nhanh 1 chạm.`
          : `Con muốn mở khóa thêm lượt AI học tập & kho đề chuẩn (${plan.name}). Bấm để xem chi tiết & duyệt nhanh!`,
        linkUrl: '/parent',
        createdBy: req.user!.id,
      });

      res.status(201).json({
        message: `Đã gửi đề xuất ${plan.name} tới ${chosenParent.parent_name}! Bạn sẽ nhận thông báo ngay khi Phụ huynh duyệt.`,
        request: {
          id: ins.insertId,
          student_id: req.user!.id,
          parent_id: parentId,
          parent_name: String(chosenParent.parent_name),
          plan_code: planCode,
          plan_name: String(plan.name),
          billing_cycle: billingCycle,
          note,
          status: 'PENDING',
        },
      });
    } catch (error) {
      console.error('[billing/upgrade-requests] POST Error:', error);
      res.status(500).json({ error: 'Không thể gửi đề xuất tới Phụ huynh lúc này.' });
    }
  }
);

// PATCH /api/billing/upgrade-requests/:id/respond — Phụ huynh Duyệt & Kích hoạt 1 chạm hoặc Để sau
router.patch(
  '/upgrade-requests/:id/respond',
  authenticateJWT,
  requireRoles('PARENT', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const requestId = Number(req.params.id);
    if (!Number.isInteger(requestId) || requestId <= 0) {
      res.status(400).json({ error: 'Mã đề xuất không hợp lệ.' });
      return;
    }

    const parsed = respondUpgradeRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Hành động phản hồi không hợp lệ (APPROVE | DECLINE).' });
      return;
    }

    let conn: PoolConnection | null = null;
    try {
      conn = await pool.getConnection();
      await conn.beginTransaction();

      const [reqRows] = await conn.query<RowDataPacket[]>(
        `SELECT ur.*, u_s.full_name AS student_name, u_p.full_name AS parent_name
         FROM upgrade_requests ur
         INNER JOIN users u_s ON u_s.id = ur.student_id
         INNER JOIN users u_p ON u_p.id = ur.parent_id
         WHERE ur.id = ?
         FOR UPDATE`,
        [requestId]
      );
      if (reqRows.length === 0) {
        await conn.rollback();
        conn.release();
        res.status(404).json({ error: 'Không tìm thấy đề xuất nâng cấp này.' });
        return;
      }

      const ur = reqRows[0];
      if (Number(ur.parent_id) !== req.user!.id && req.user!.role !== 'SUPER_ADMIN') {
        await conn.rollback();
        conn.release();
        res.status(403).json({ error: 'Bạn không có quyền phản hồi đề xuất này.' });
        return;
      }

      if (String(ur.status) !== 'PENDING') {
        await conn.rollback();
        conn.release();
        res.status(400).json({ error: `Đề xuất này đã được xử lý (${ur.status}).` });
        return;
      }

      const studentId = Number(ur.student_id);
      const parentId = Number(ur.parent_id);
      const planCode = String(ur.plan_code).toUpperCase();
      const billingCycle = String(ur.billing_cycle || 'MONTHLY').toUpperCase() === 'SEMESTER'
        ? 'SEMESTER'
        : 'MONTHLY';

      if (parsed.data.action === 'DECLINE') {
        await conn.query(
          `UPDATE upgrade_requests SET status = 'DECLINED', responded_at = NOW() WHERE id = ?`,
          [requestId]
        );
        await conn.commit();
        conn.release();
        conn = null;

        void sendNotification({
          userId: studentId,
          type: 'SYSTEM',
          title: 'Phụ huynh đã phản hồi đề xuất nâng cấp gói',
          body: `${ur.parent_name} chọn để nâng cấp gói ${planCode} vào dịp sau. Bạn vẫn có thể tiếp tục học với gói hiện tại nhé!`,
          linkUrl: '/billing',
          createdBy: req.user!.id,
        });

        res.status(200).json({
          message: 'Đã ghi nhận phản hồi để dịp sau.',
          status: 'DECLINED',
        });
        return;
      }

      // APPROVE: kích hoạt gói thật trong cùng MySQL Transaction
      const [planRows] = await conn.query<RowDataPacket[]>(
        `SELECT * FROM subscription_plans WHERE code = ? AND is_active = TRUE LIMIT 1`,
        [planCode]
      );
      if (planRows.length === 0) {
        await conn.rollback();
        conn.release();
        res.status(404).json({ error: `Gói cước ${planCode} hiện không còn khả dụng.` });
        return;
      }

      const plan = planRows[0];
      const isCombo =
        String(plan.plan_group || '').toUpperCase() === 'COMBO' || Number(plan.max_seats || 1) > 1;
      const maxSeats = Math.max(1, Number(plan.max_seats || 1));
      const months = billingCycle === 'SEMESTER' ? 4 : 1;
      const durationDays = billingCycle === 'SEMESTER' ? 180 : 30;
      const discountFactor = billingCycle === 'SEMESTER' ? 0.8 : 1;
      const totalAmount = Number((Number(plan.monthly_price) * months * discountFactor).toFixed(2));

      const subUserId = isCombo ? parentId : studentId;
      if (!isCombo) {
        await conn.query(
          `UPDATE subscriptions SET status = 'EXPIRED' WHERE user_id = ? AND status IN ('ACTIVE', 'TRIAL')`,
          [studentId]
        );
      }

      const [subRes] = await conn.query<ResultSetHeader>(
        `INSERT INTO subscriptions (user_id, plan_id, status, started_at, expires_at)
         VALUES (?, ?, 'ACTIVE', NOW(), DATE_ADD(NOW(), INTERVAL ? DAY))`,
        [subUserId, plan.id, durationDays]
      );

      const txCode = `TX-SUB-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;
      await conn.query(
        `INSERT INTO transactions (tx_code, user_id, related_contract_id, tx_type, amount, description)
         VALUES (?, ?, NULL, 'SUBSCRIPTION', ?, ?)`,
        [
          txCode,
          parentId,
          totalAmount,
          `Phụ huynh duyệt & kích hoạt ${plan.name} cho em ${ur.student_name} (${
            billingCycle === 'SEMESTER' ? 'Học kỳ – tiết kiệm 20%' : '1 tháng'
          })`,
        ]
      );

      let comboGroupPayload: Record<string, unknown> | null = null;
      if (isCombo) {
        const provisioned = await provisionComboGroupInTransaction(conn, {
          subscriptionId: subRes.insertId,
          ownerId: parentId,
          ownerRole: 'PARENT',
          ownerName: String(ur.parent_name),
          planId: Number(plan.id),
          planCode,
          planName: String(plan.name),
          maxSeats,
          durationDays,
        });
        // Đảm bảo học sinh gửi yêu cầu chắc chắn có mặt trong nhóm Combo
        await conn.query(
          `INSERT IGNORE INTO combo_group_members (group_id, student_id, added_by)
           VALUES (?, ?, ?)`,
          [provisioned.group_id, studentId, parentId]
        );
        comboGroupPayload = {
          id: provisioned.group_id,
          group_name: provisioned.group_name,
          invite_code: provisioned.invite_code,
          max_seats: provisioned.max_seats,
        };
      }

      await conn.query(
        `UPDATE upgrade_requests SET status = 'APPROVED', responded_at = NOW() WHERE id = ?`,
        [requestId]
      );

      await conn.commit();
      conn.release();
      conn = null;

      await writeAuditLog({
        userId: req.user!.id,
        action: 'PARENT_APPROVE_UPGRADE_REQUEST',
        targetTable: 'upgrade_requests',
        targetId: requestId,
        newValue: {
          student_id: studentId,
          plan_code: planCode,
          billing_cycle: billingCycle,
          amount: totalAmount,
          tx_code: txCode,
        },
      });

      void sendNotification({
        userId: studentId,
        type: 'SYSTEM',
        title: `🎉 Phụ huynh đã duyệt & kích hoạt ${plan.name}!`,
        body: `${ur.parent_name} vừa kích hoạt thành công ${plan.name} cho tài khoản của bạn. Chúc bạn học tập thật hiệu quả nhé!`,
        linkUrl: '/billing',
        createdBy: req.user!.id,
      });

      res.status(200).json({
        message: `Đã duyệt & kích hoạt ${plan.name} cho em ${ur.student_name} thành công!`,
        status: 'APPROVED',
        tx_code: txCode,
        amount_paid: totalAmount,
        ...(comboGroupPayload ? { combo_group: comboGroupPayload } : {}),
      });
    } catch (error) {
      if (conn) {
        await conn.rollback();
        conn.release();
      }
      console.error('[billing/upgrade-requests/:id/respond] Error:', error);
      res.status(500).json({ error: 'Không thể duyệt đề xuất nâng cấp lúc này.' });
    }
  }
);

export default router;
