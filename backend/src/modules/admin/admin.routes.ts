import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import {
  authenticateJWT,
  requireRoles,
  writeAuditLog,
} from '../../middleware/auth';
import { broadcastNotification, sendNotification } from '../../utils/notify';
import { getArenaRankInfo } from '../../utils/arenaRank';
import { provisionComboGroupInTransaction } from '../../utils/comboHelper';

const router = Router();

const createAdminUserSchema = z.object({
  full_name: z.string().trim().min(2).max(150),
  email: z.string().trim().email().max(191),
  password: z.string().min(6).max(100),
  role_code: z.enum(['STUDENT', 'PARENT', 'MENTOR', 'SCHOOL_ADMIN', 'SUPER_ADMIN']),
  school_name: z.string().trim().max(200).optional().nullable(),
  school_id: z.coerce.number().int().positive().optional().nullable(),
});

const updateAdminUserSchema = z.object({
  role_code: z.enum(['STUDENT', 'PARENT', 'MENTOR', 'SCHOOL_ADMIN', 'SUPER_ADMIN']).optional(),
  is_active: z.boolean().optional(),
  full_name: z.string().trim().min(2).max(150).optional(),
  school_name: z.string().trim().max(200).optional().nullable(),
  school_id: z.coerce.number().int().positive().optional().nullable(),
});

const adminSchoolSchema = z.object({
  province_id: z.coerce.number().int().positive(),
  district_id: z.coerce.number().int().positive().optional().nullable(),
  school_level: z.enum(['THCS', 'THPT', 'INTERLEVEL']).default('THPT'),
  name: z.string().trim().min(3).max(180),
  join_code: z.string().trim().min(4).max(24).optional(),
  is_verified: z.boolean().optional().default(true),
});

const updateFlagSchema = z.object({
  flag_key: z.string().trim().min(2).max(64).optional(),
  is_enabled: z.boolean(),
  description: z.string().trim().max(255).optional(),
});

const ALL_27_TABLES = [
  'roles',
  'users',
  'parent_student_links',
  'student_profiles',
  'avatar_items',
  'student_avatar_inventory',
  'subjects_grades',
  'learning_resources',
  'exams',
  'questions',
  'exam_submissions',
  'ai_diagnoses',
  'flashcard_decks',
  'study_rooms',
  'study_room_members',
  'quiz_arenas',
  'quiz_attempts',
  'mentor_profiles',
  'contracts_3party',
  'tutoring_sessions',
  'reverse_proof_submissions',
  'masked_messages',
  'subscription_plans',
  'subscriptions',
  'transactions',
  'parent_reports',
  'audit_logs',
  'system_feature_flags',
  'notifications',
] as const;

// GET /api/admin/overview
router.get(
  '/overview',
  authenticateJWT,
  requireRoles('SUPER_ADMIN', 'SCHOOL_ADMIN'),
  async (_req: Request, res: Response): Promise<void> => {
    try {
      const [usersByRole] = await pool.query<RowDataPacket[]>(
        `SELECT r.code AS role_code, r.name AS role_name, COUNT(u.id) AS total
         FROM roles r
         LEFT JOIN users u ON u.role_id = r.id
         GROUP BY r.id, r.code, r.name
         ORDER BY r.id ASC`
      );

      const [metricsRows] = await pool.query<RowDataPacket[]>(
        `SELECT
           (SELECT COUNT(*) FROM users) AS total_users,
           (SELECT COUNT(*) FROM mentor_profiles WHERE verification_status = 'VERIFIED_ACTIVE') AS verified_mentors,
           (SELECT COUNT(*) FROM mentor_profiles WHERE verification_status IN ('STEP1_ID_REVIEW','STEP2_CREDENTIAL','STEP3_FINAL_APPROVAL')) AS pending_mentors,
           (SELECT COUNT(*) FROM contracts_3party WHERE status IN ('ESCROW_PAID','IN_PROGRESS')) AS active_contracts,
           (SELECT COALESCE(SUM(escrow_balance), 0) FROM contracts_3party WHERE status IN ('ESCROW_PAID','IN_PROGRESS')) AS total_escrow_balance,
           (SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE tx_type = 'PLATFORM_FEE') AS total_platform_fee_revenue,
           (SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE tx_type = 'SUBSCRIPTION') AS total_subscription_revenue,
           (SELECT COALESCE(SUM(bonus_points), 0) FROM mentor_profiles) AS total_mentor_bonus_points,
           (SELECT COUNT(*) FROM ai_diagnoses) AS total_ai_diagnoses,
           (SELECT COUNT(*) FROM masked_messages WHERE blocked_pii = TRUE) AS blocked_pii_messages,
           (SELECT COUNT(*) FROM exams WHERE is_verified = TRUE) AS verified_exams,
           (SELECT COUNT(*) FROM learning_resources WHERE is_verified = TRUE) AS verified_resources`
      );

      res.status(200).json({
        users_by_role: usersByRole,
        metrics: metricsRows[0] || {},
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      console.error('[admin/overview] Error:', error);
      res.status(500).json({ error: 'Không thể tải bảng điều khiển quản trị.' });
    }
  }
);

// GET /api/admin/users (kèm XP, Streak, Gói hiện tại & Ví Mentor)
router.get(
  '/users',
  authenticateJWT,
  requireRoles('SUPER_ADMIN', 'SCHOOL_ADMIN'),
  async (_req: Request, res: Response): Promise<void> => {
    try {
      const [users] = await pool.query<RowDataPacket[]>(
        `SELECT u.id, u.full_name, u.email, COALESCE(sch.name, u.school_name) AS school_name,
                u.school_id, u.province_id, p.name AS province_name,
                u.enrollment_mode, u.school_verify_status, u.is_active, u.created_at,
                r.code AS role_code, r.name AS role_name,
                sp.grade_level, sp.class_name, sp.xp_points, sp.streak_days,
                sp.arena_points, sp.arena_wins, sp.arena_matches,
                mp.hourly_rate, mp.wallet_balance, mp.bonus_points, mp.verification_status,
                (SELECT p.code
                   FROM subscriptions sub
                   INNER JOIN subscription_plans p ON p.id = sub.plan_id
                   WHERE sub.user_id = u.id AND sub.status IN ('ACTIVE', 'TRIAL')
                   ORDER BY sub.id DESC LIMIT 1) AS current_plan_code
         FROM users u
         INNER JOIN roles r ON r.id = u.role_id
         LEFT JOIN schools sch ON sch.id = u.school_id
         LEFT JOIN provinces p ON p.id = u.province_id
         LEFT JOIN student_profiles sp ON sp.user_id = u.id
         LEFT JOIN mentor_profiles mp ON mp.user_id = u.id
         ORDER BY u.id ASC`
      );

      res.status(200).json({
        users: users.map((u) => {
          const arenaPts = u.arena_points !== null ? Number(u.arena_points) : null;
          return {
            ...u,
            is_active: Boolean(u.is_active),
            xp_points: u.xp_points !== null ? Number(u.xp_points) : null,
            streak_days: u.streak_days !== null ? Number(u.streak_days) : null,
            arena_points: arenaPts,
            arena_wins: u.arena_wins !== null ? Number(u.arena_wins) : null,
            arena_matches: u.arena_matches !== null ? Number(u.arena_matches) : null,
            arena_tier: arenaPts !== null ? getArenaRankInfo(arenaPts).tier : null,
            wallet_balance: u.wallet_balance !== null ? Number(u.wallet_balance) : null,
            hourly_rate: u.hourly_rate !== null ? Number(u.hourly_rate) : null,
            bonus_points: u.bonus_points !== null ? Number(u.bonus_points) : null,
          };
        }),
      });
    } catch (error) {
      console.error('[admin/users] GET Error:', error);
      res.status(500).json({ error: 'Không thể tải danh sách người dùng.' });
    }
  }
);

// POST /api/admin/users — Tạo tài khoản mới theo vai trò
router.post(
  '/users',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = createAdminUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Thông tin tạo người dùng không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const d = parsed.data;
    const emailLower = d.email.toLowerCase();
    try {
      const [roleRows] = await pool.query<RowDataPacket[]>(
        `SELECT id FROM roles WHERE code = ? LIMIT 1`,
        [d.role_code]
      );
      if (roleRows.length === 0) {
        res.status(400).json({ error: 'Vai trò không hợp lệ.' });
        return;
      }

      const [exists] = await pool.query<RowDataPacket[]>(
        `SELECT id FROM users WHERE email = ? LIMIT 1`,
        [emailLower]
      );
      if (exists.length > 0) {
        res.status(409).json({ error: 'Email đã tồn tại trong hệ thống.' });
        return;
      }

      let schoolId: number | null = d.school_id ?? null;
      let provinceId: number | null = null;
      let districtId: number | null = null;
      let schoolName: string | null = d.school_name ?? null;
      let enrollmentMode = 'INDEPENDENT';
      let verifyStatus = 'UNVERIFIED';

      if (schoolId) {
        const [sRows] = await pool.query<RowDataPacket[]>(
          `SELECT id, province_id, district_id, name FROM schools WHERE id = ? LIMIT 1`,
          [schoolId]
        );
        if (sRows.length > 0) {
          provinceId = Number(sRows[0].province_id);
          districtId = sRows[0].district_id !== null ? Number(sRows[0].district_id) : null;
          schoolName = String(sRows[0].name);
          enrollmentMode = 'SCHOOL';
          verifyStatus = 'VERIFIED';
        } else {
          schoolId = null;
        }
      }

      const passwordHash = await bcrypt.hash(d.password, 10);
      const [resUser] = await pool.query<ResultSetHeader>(
        `INSERT INTO users
           (role_id, full_name, email, password_hash, school_name, province_id, district_id, school_id, enrollment_mode, school_verify_status, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE)`,
        [
          roleRows[0].id,
          d.full_name,
          emailLower,
          passwordHash,
          schoolName,
          provinceId,
          districtId,
          schoolId,
          enrollmentMode,
          verifyStatus,
        ]
      );

      await writeAuditLog({
        userId: req.user!.id,
        action: 'ADMIN_CREATE_USER',
        targetTable: 'users',
        targetId: resUser.insertId,
        newValue: { email: emailLower, role_code: d.role_code },
      });

      res.status(201).json({
        message: 'Đã tạo tài khoản người dùng thành công!',
        user_id: resUser.insertId,
      });
    } catch (error) {
      console.error('[admin/users] POST Error:', error);
      res.status(500).json({ error: 'Không thể tạo người dùng.' });
    }
  }
);

// PUT /api/admin/users/:id — Đổi vai trò / khóa hoặc mở khóa tài khoản
router.put(
  '/users/:id',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      res.status(400).json({ error: 'Mã người dùng không hợp lệ.' });
      return;
    }

    const parsed = updateAdminUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Dữ liệu cập nhật người dùng không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const d = parsed.data;
    try {
      const [oldRows] = await pool.query<RowDataPacket[]>(
        `SELECT u.id, u.full_name, u.is_active, u.school_name, r.code AS role_code
         FROM users u
         INNER JOIN roles r ON r.id = u.role_id
         WHERE u.id = ?
         LIMIT 1`,
        [targetId]
      );
      if (oldRows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy người dùng.' });
        return;
      }

      const updates: string[] = [];
      const params: unknown[] = [];

      if (d.role_code) {
        const [rRows] = await pool.query<RowDataPacket[]>(
          `SELECT id FROM roles WHERE code = ? LIMIT 1`,
          [d.role_code]
        );
        if (rRows.length === 0) {
          res.status(400).json({ error: 'Vai trò không tồn tại.' });
          return;
        }
        updates.push('role_id = ?');
        params.push(rRows[0].id);
      }
      if (typeof d.is_active === 'boolean') {
        updates.push('is_active = ?');
        params.push(d.is_active);
      }
      if (d.full_name !== undefined) {
        updates.push('full_name = ?');
        params.push(d.full_name);
      }
      if (d.school_id !== undefined) {
        if (d.school_id === null) {
          updates.push('school_id = NULL');
          updates.push("enrollment_mode = 'INDEPENDENT'");
          updates.push("school_verify_status = 'UNVERIFIED'");
        } else {
          const [sRows] = await pool.query<RowDataPacket[]>(
            `SELECT id, province_id, district_id, name FROM schools WHERE id = ? LIMIT 1`,
            [d.school_id]
          );
          if (sRows.length === 0) {
            res.status(404).json({ error: 'Trường học được gán không tồn tại.' });
            return;
          }
          updates.push('school_id = ?');
          params.push(Number(sRows[0].id));
          updates.push('province_id = ?');
          params.push(Number(sRows[0].province_id));
          updates.push('district_id = ?');
          params.push(sRows[0].district_id !== null ? Number(sRows[0].district_id) : null);
          updates.push('school_name = ?');
          params.push(String(sRows[0].name));
          updates.push("enrollment_mode = 'SCHOOL'");
          updates.push("school_verify_status = 'VERIFIED'");
        }
      } else if (d.school_name !== undefined) {
        updates.push('school_name = ?');
        params.push(d.school_name);
      }

      if (updates.length === 0) {
        res.status(400).json({ error: 'Không có trường nào cần cập nhật.' });
        return;
      }

      params.push(targetId);
      await pool.query(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`, params);

      await writeAuditLog({
        userId: req.user!.id,
        action: 'ADMIN_UPDATE_USER',
        targetTable: 'users',
        targetId,
        oldValue: oldRows[0],
        newValue: d,
      });

      res.status(200).json({
        message: 'Đã cập nhật thông tin tài khoản người dùng!',
        user_id: targetId,
      });
    } catch (error) {
      console.error('[admin/users/:id] PUT Error:', error);
      res.status(500).json({ error: 'Không thể cập nhật tài khoản người dùng.' });
    }
  }
);

// GET /api/admin/feature-flags
router.get(
  '/feature-flags',
  authenticateJWT,
  requireRoles('SUPER_ADMIN', 'SCHOOL_ADMIN'),
  async (_req: Request, res: Response): Promise<void> => {
    try {
      const [flags] = await pool.query<RowDataPacket[]>(
        `SELECT flag_key, is_enabled, description, updated_at
         FROM system_feature_flags
         ORDER BY flag_key ASC`
      );
      res.status(200).json({
        feature_flags: flags.map((f) => ({ ...f, is_enabled: Boolean(f.is_enabled) })),
      });
    } catch (error) {
      console.error('[admin/feature-flags] GET Error:', error);
      res.status(500).json({ error: 'Không thể tải danh sách cờ tính năng.' });
    }
  }
);

// PUT /api/admin/feature-flags & PUT /api/admin/feature-flags/:flagKey
async function handleUpdateFeatureFlag(req: Request, res: Response): Promise<void> {
  const parsed = updateFlagSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Dữ liệu cập nhật cờ tính năng không hợp lệ.',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  const flagKey = (req.params.flagKey || parsed.data.flag_key || '').trim();
  if (!flagKey) {
    res.status(400).json({ error: 'Thiếu flag_key cần cập nhật.' });
    return;
  }

  try {
    const [oldRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM system_feature_flags WHERE flag_key = ? LIMIT 1`,
      [flagKey]
    );

    await pool.query(
      `INSERT INTO system_feature_flags (flag_key, is_enabled, description)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE
         is_enabled = VALUES(is_enabled),
         description = COALESCE(VALUES(description), description)`,
      [flagKey, parsed.data.is_enabled, parsed.data.description ?? null]
    );

    await writeAuditLog({
      userId: req.user!.id,
      action: 'ADMIN_TOGGLE_FEATURE_FLAG',
      targetTable: 'system_feature_flags',
      targetId: flagKey,
      oldValue: oldRows[0] ?? null,
      newValue: { flag_key: flagKey, is_enabled: parsed.data.is_enabled },
    });

    res.status(200).json({
      message: `Đã cập nhật cờ ${flagKey} -> ${parsed.data.is_enabled ? 'BẬT' : 'TẮT'}.`,
      flag_key: flagKey,
      is_enabled: parsed.data.is_enabled,
    });
  } catch (error) {
    console.error('[admin/feature-flags] PUT Error:', error);
    res.status(500).json({ error: 'Không thể cập nhật cờ tính năng.' });
  }
}

router.put(
  '/feature-flags',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  handleUpdateFeatureFlag
);

router.put(
  '/feature-flags/:flagKey',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  handleUpdateFeatureFlag
);

// GET /api/admin/audit-logs
router.get(
  '/audit-logs',
  authenticateJWT,
  requireRoles('SUPER_ADMIN', 'SCHOOL_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT al.id, al.user_id, u.full_name AS actor_name, u.email AS actor_email,
                al.action, al.target_table, al.target_id, al.old_value, al.new_value, al.created_at
         FROM audit_logs al
         LEFT JOIN users u ON u.id = al.user_id
         ORDER BY al.id DESC
         LIMIT ?`,
        [limit]
      );

      res.status(200).json({ audit_logs: rows });
    } catch (error) {
      console.error('[admin/audit-logs] Error:', error);
      res.status(500).json({ error: 'Không thể tải nhật ký kiểm toán hệ thống.' });
    }
  }
);

// GET /api/admin/backup — Xuất JSON toàn bộ 27 bảng
router.get(
  '/backup',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const tablesData: Record<string, RowDataPacket[]> = {};
      for (const table of ALL_27_TABLES) {
        const [rows] = await pool.query<RowDataPacket[]>(`SELECT * FROM \`${table}\``);
        tablesData[table] = rows;
      }

      await writeAuditLog({
        userId: req.user!.id,
        action: 'ADMIN_EXPORT_FULL_BACKUP',
        targetTable: 'database',
        targetId: 'kiostudy',
        newValue: { table_count: ALL_27_TABLES.length },
      });

      res.status(200).json({
        exported_at: new Date().toISOString(),
        table_count: ALL_27_TABLES.length,
        tables: tablesData,
      });
    } catch (error) {
      console.error('[admin/backup] Error:', error);
      res.status(500).json({ error: 'Không thể xuất bản sao lưu JSON toàn hệ thống.' });
    }
  }
);

// ============================================================================
// SUPER_ADMIN FULL CONTROL: ASSETS, PLANS, AVATAR ITEMS, SUBJECTS, RESOURCES, CONTRACTS, TRANSACTIONS
// ============================================================================

// PATCH /api/admin/users/:id/adjust-assets — Chỉnh XP/Streak, cấp gói cước, chỉnh ví Mentor hoặc đặt lại mật khẩu
router.patch(
  '/users/:id/adjust-assets',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      res.status(400).json({ error: 'Mã người dùng không hợp lệ.' });
      return;
    }

    const schema = z.object({
      xp_points: z.coerce.number().int().min(0).max(1_000_000).optional(),
      xp_delta: z.coerce.number().int().min(-100_000).max(100_000).optional(),
      streak_days: z.coerce.number().int().min(0).max(3650).optional(),
      arena_points: z.coerce.number().int().min(0).max(1_000_000).optional(),
      arena_points_delta: z.coerce.number().int().min(-100_000).max(100_000).optional(),
      plan_code: z.string().trim().min(2).max(50).optional(),
      plan_duration_days: z.coerce.number().int().min(1).max(3650).optional().default(30),
      hourly_rate: z.coerce.number().min(0).max(50_000_000).optional(),
      wallet_balance: z.coerce.number().min(0).max(500_000_000).optional(),
      bonus_points: z.coerce.number().int().min(0).max(1_000_000).optional(),
      verification_status: z
        .enum([
          'DRAFT',
          'STEP1_ID_REVIEW',
          'STEP2_CREDENTIAL',
          'STEP3_FINAL_APPROVAL',
          'VERIFIED_ACTIVE',
          'REJECTED',
          'SUSPENDED',
        ])
        .optional(),
      new_password: z.string().min(6).max(100).optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Dữ liệu điều chỉnh tài sản không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const d = parsed.data;
    try {
      const [uRows] = await pool.query<RowDataPacket[]>(
        `SELECT u.id, u.email, r.code AS role_code
         FROM users u INNER JOIN roles r ON r.id = u.role_id
         WHERE u.id = ? LIMIT 1`,
        [targetId]
      );
      if (uRows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy người dùng.' });
        return;
      }

      const actions: string[] = [];

      // 1. Điều chỉnh XP / Streak / Điểm Đấu trường học sinh
      if (
        d.xp_points !== undefined ||
        d.xp_delta !== undefined ||
        d.streak_days !== undefined ||
        d.arena_points !== undefined ||
        d.arena_points_delta !== undefined
      ) {
        const [spRows] = await pool.query<RowDataPacket[]>(
          `SELECT xp_points, streak_days, arena_points FROM student_profiles WHERE user_id = ? LIMIT 1`,
          [targetId]
        );
        if (spRows.length === 0) {
          const initArena = Math.max(0, d.arena_points ?? d.arena_points_delta ?? 0);
          await pool.query(
            `INSERT INTO student_profiles (user_id, grade_level, xp_points, streak_days, arena_points)
             VALUES (?, 10, ?, ?, ?)`,
            [targetId, Math.max(0, d.xp_points ?? d.xp_delta ?? 0), d.streak_days ?? 0, initArena]
          );
        } else {
          const curXp = Number(spRows[0].xp_points || 0);
          const nextXp =
            d.xp_points !== undefined
              ? d.xp_points
              : d.xp_delta !== undefined
                ? Math.max(0, curXp + d.xp_delta)
                : curXp;
          const nextStreak = d.streak_days !== undefined ? d.streak_days : Number(spRows[0].streak_days || 0);
          const curArena = Number(spRows[0].arena_points || 0);
          const nextArena =
            d.arena_points !== undefined
              ? d.arena_points
              : d.arena_points_delta !== undefined
                ? Math.max(0, curArena + d.arena_points_delta)
                : curArena;
          await pool.query(
            `UPDATE student_profiles SET xp_points = ?, streak_days = ?, arena_points = ? WHERE user_id = ?`,
            [nextXp, nextStreak, nextArena, targetId]
          );
          if (d.arena_points !== undefined || d.arena_points_delta !== undefined) {
            const nextTier = getArenaRankInfo(nextArena).tier;
            actions.push(`Cập nhật điểm Đấu trường (${nextArena.toLocaleString('vi-VN')} điểm — Hạng ${nextTier.name})`);
          }
        }
        if (d.xp_points !== undefined || d.xp_delta !== undefined || d.streak_days !== undefined) {
          actions.push('Cập nhật XP/Streak');
        }
      }

      // 2. Cấp / đổi gói cước (hỗ trợ cả gói cá nhân lẫn Combo 5 tài khoản)
      if (d.plan_code) {
        const planCodeUpper = d.plan_code.toUpperCase();
        const [pRows] = await pool.query<RowDataPacket[]>(
          `SELECT id, code, name, plan_group, max_seats FROM subscription_plans WHERE code = ? LIMIT 1`,
          [planCodeUpper]
        );
        if (pRows.length > 0) {
          const planRow = pRows[0];
          const isCombo =
            String(planRow.plan_group || '').toUpperCase() === 'COMBO' ||
            Number(planRow.max_seats || 1) > 1;

          const conn = await pool.getConnection();
          try {
            await conn.beginTransaction();
            if (!isCombo) {
              await conn.query(
                `UPDATE subscriptions SET status = 'EXPIRED' WHERE user_id = ? AND status IN ('ACTIVE', 'TRIAL')`,
                [targetId]
              );
            }
            const [subIns] = await conn.query<ResultSetHeader>(
              `INSERT INTO subscriptions (user_id, plan_id, status, started_at, expires_at)
               VALUES (?, ?, 'ACTIVE', NOW(), DATE_ADD(NOW(), INTERVAL ? DAY))`,
              [targetId, planRow.id, d.plan_duration_days]
            );

            if (isCombo) {
              const [targetNameRows] = await conn.query<RowDataPacket[]>(
                `SELECT full_name FROM users WHERE id = ? LIMIT 1`,
                [targetId]
              );
              const targetName = String(targetNameRows[0]?.full_name || 'Thành viên');
              await provisionComboGroupInTransaction(conn, {
                subscriptionId: subIns.insertId,
                ownerId: targetId,
                ownerRole: String(uRows[0].role_code),
                ownerName: targetName,
                planId: Number(planRow.id),
                planCode: planCodeUpper,
                planName: String(planRow.name),
                maxSeats: Math.max(1, Number(planRow.max_seats || 5)),
                durationDays: d.plan_duration_days,
              });
            }

            await conn.commit();
          } catch (subErr) {
            await conn.rollback();
            throw subErr;
          } finally {
            conn.release();
          }

          actions.push(`Cấp gói ${planRow.name} (${d.plan_duration_days} ngày)`);
        }
      }

      // 3. Điều chỉnh hồ sơ / ví Mentor
      if (
        d.hourly_rate !== undefined ||
        d.wallet_balance !== undefined ||
        d.bonus_points !== undefined ||
        d.verification_status !== undefined
      ) {
        const mUpdates: string[] = [];
        const mParams: unknown[] = [];
        if (d.hourly_rate !== undefined) {
          mUpdates.push('hourly_rate = ?');
          mParams.push(d.hourly_rate);
        }
        if (d.wallet_balance !== undefined) {
          mUpdates.push('wallet_balance = ?');
          mParams.push(d.wallet_balance);
        }
        if (d.bonus_points !== undefined) {
          mUpdates.push('bonus_points = ?');
          mParams.push(d.bonus_points);
        }
        if (d.verification_status !== undefined) {
          mUpdates.push('verification_status = ?');
          mParams.push(d.verification_status);
        }
        mParams.push(targetId);
        await pool.query(`UPDATE mentor_profiles SET ${mUpdates.join(', ')} WHERE user_id = ?`, mParams);
        actions.push('Cập nhật ví/hồ sơ Cố vấn');
      }

      // 4. Đặt lại mật khẩu
      if (d.new_password) {
        const hash = await bcrypt.hash(d.new_password, 10);
        await pool.query(`UPDATE users SET password_hash = ? WHERE id = ?`, [hash, targetId]);
        actions.push('Đặt lại mật khẩu');
      }

      await writeAuditLog({
        userId: req.user!.id,
        action: 'ADMIN_ADJUST_USER_ASSETS',
        targetTable: 'users',
        targetId,
        newValue: { ...d, new_password: d.new_password ? '***' : undefined },
      });

      if (actions.length > 0) {
        void sendNotification({
          userId: targetId,
          type:
            d.xp_points !== undefined ||
            d.xp_delta !== undefined ||
            d.arena_points !== undefined ||
            d.arena_points_delta !== undefined
              ? 'XP'
              : 'SYSTEM',
          title: 'Tài khoản của bạn vừa được cập nhật',
          body: `Quản trị viên KIOSTUDY đã thực hiện: ${actions.join(', ')}.`,
          linkUrl:
            d.arena_points !== undefined || d.arena_points_delta !== undefined
              ? '/arena?tab=leaderboard'
              : uRows[0].role_code === 'STUDENT'
                ? '/student'
                : '/mentor-portal',
          createdBy: req.user!.id,
        });
      }

      res.status(200).json({
        message: actions.length > 0 ? `Đã thực hiện: ${actions.join(', ')}.` : 'Không có thay đổi nào.',
        user_id: targetId,
      });
    } catch (error) {
      console.error('[admin/users/:id/adjust-assets] Error:', error);
      res.status(500).json({ error: 'Không thể điều chỉnh tài sản người dùng.' });
    }
  }
);

// DELETE /api/admin/users/:id — Xóa tài khoản an toàn (không cho tự xóa chính mình)
router.delete(
  '/users/:id',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      res.status(400).json({ error: 'Mã người dùng không hợp lệ.' });
      return;
    }
    if (targetId === req.user!.id) {
      res.status(400).json({ error: 'Không thể tự xóa tài khoản Quản trị đang đăng nhập.' });
      return;
    }

    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT id, email, full_name FROM users WHERE id = ? LIMIT 1`,
        [targetId]
      );
      if (rows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
        return;
      }

      await pool.query(`DELETE FROM users WHERE id = ?`, [targetId]);
      await writeAuditLog({
        userId: req.user!.id,
        action: 'ADMIN_DELETE_USER',
        targetTable: 'users',
        targetId,
        oldValue: rows[0],
      });

      res.status(200).json({ message: `Đã xóa tài khoản ${rows[0].email}.` });
    } catch (error) {
      console.error('[admin/users/:id] DELETE Error:', error);
      res.status(409).json({
        error: 'Tài khoản đang có hợp đồng hoặc giao dịch liên kết. Vui lòng dùng tính năng Khóa tài khoản thay vì xóa cứng.',
      });
    }
  }
);

// --- PLANS CRUD ---
const planPayloadSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(50)
    .regex(/^[A-Z0-9_]+$/, 'Mã gói chỉ gồm chữ in hoa, số và dấu gạch dưới.'),
  name: z.string().trim().min(2).max(120),
  monthly_price: z.coerce.number().min(0).max(50_000_000),
  daily_ai_limit: z.coerce.number().int().min(0).max(100_000),
  trial_days: z.coerce.number().int().min(0).max(365).default(0),
  plan_group: z.enum(['INDIVIDUAL', 'COMBO', 'ADDON']).optional().default('INDIVIDUAL'),
  effective_tier: z.enum(['FREE', 'PLUS', 'PRO']).optional().default('FREE'),
  max_seats: z.coerce.number().int().min(1).max(100).optional().default(1),
  badge_text: z.string().trim().max(120).optional().nullable(),
  target_role: z.enum(['STUDENT', 'MENTOR']).optional().default('STUDENT'),
  max_attachments_per_grade: z.coerce.number().int().min(1).max(20).optional().default(2),
  max_file_mb: z.coerce.number().int().min(1).max(10).optional().default(2),
  platform_fee_discount_pct: z.coerce.number().min(0).max(10).optional().default(0),
  features_json: z.record(z.string(), z.unknown()).or(z.array(z.string())).optional().nullable(),
  is_active: z.boolean().optional().default(true),
});

router.get(
  '/plans',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (_req: Request, res: Response): Promise<void> => {
    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT * FROM subscription_plans ORDER BY FIELD(target_role, 'STUDENT', 'MENTOR'), id ASC`
      );
      res.status(200).json({
        plans: rows.map((p) => ({
          ...p,
          monthly_price: Number(p.monthly_price),
          daily_ai_limit: Number(p.daily_ai_limit),
          trial_days: Number(p.trial_days),
          plan_group: String(p.plan_group || 'INDIVIDUAL'),
          effective_tier: String(p.effective_tier || 'FREE'),
          max_seats: Number(p.max_seats || 1),
          badge_text: p.badge_text ? String(p.badge_text) : null,
          target_role: String(p.target_role || 'STUDENT'),
          max_attachments_per_grade: Number(p.max_attachments_per_grade || 2),
          max_file_mb: Number(p.max_file_mb || 2),
          platform_fee_discount_pct: Number(p.platform_fee_discount_pct || 0),
          is_active: Boolean(p.is_active),
        })),
      });
    } catch (error) {
      console.error('[admin/plans] GET Error:', error);
      res.status(500).json({ error: 'Không thể tải danh sách gói cước.' });
    }
  }
);

router.post(
  '/plans',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = planPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Thông tin gói cước không hợp lệ.', details: parsed.error.flatten().fieldErrors });
      return;
    }
    const d = parsed.data;
    try {
      const [ins] = await pool.query<ResultSetHeader>(
        `INSERT INTO subscription_plans
           (code, name, monthly_price, daily_ai_limit, trial_days, plan_group, effective_tier, max_seats,
            badge_text, target_role, max_attachments_per_grade, max_file_mb, platform_fee_discount_pct,
            features_json, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          d.code,
          d.name,
          d.monthly_price,
          d.daily_ai_limit,
          d.trial_days,
          d.plan_group,
          d.effective_tier,
          d.max_seats,
          d.badge_text ?? null,
          d.target_role,
          d.max_attachments_per_grade,
          d.max_file_mb,
          d.platform_fee_discount_pct,
          d.features_json ? JSON.stringify(d.features_json) : JSON.stringify({ highlights: [] }),
          d.is_active,
        ]
      );
      await writeAuditLog({
        userId: req.user!.id,
        action: 'ADMIN_CREATE_PLAN',
        targetTable: 'subscription_plans',
        targetId: ins.insertId,
        newValue: d,
      });
      res.status(201).json({ message: `Đã tạo gói ${d.name}!`, plan_id: ins.insertId });
    } catch (error) {
      console.error('[admin/plans] POST Error:', error);
      res.status(409).json({ error: 'Mã gói cước đã tồn tại hoặc không hợp lệ.' });
    }
  }
);

router.put(
  '/plans/:id',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const planId = Number(req.params.id);
    if (!Number.isInteger(planId) || planId <= 0) {
      res.status(400).json({ error: 'Mã gói không hợp lệ.' });
      return;
    }
    const parsed = planPayloadSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Dữ liệu cập nhật gói cước không hợp lệ.' });
      return;
    }
    try {
      const [oldRows] = await pool.query<RowDataPacket[]>(
        `SELECT * FROM subscription_plans WHERE id = ? LIMIT 1`,
        [planId]
      );
      if (oldRows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy gói cước.' });
        return;
      }

      const d = parsed.data;
      const updates: string[] = [];
      const params: unknown[] = [];
      if (d.name !== undefined) { updates.push('name = ?'); params.push(d.name); }
      if (d.monthly_price !== undefined) { updates.push('monthly_price = ?'); params.push(d.monthly_price); }
      if (d.daily_ai_limit !== undefined) { updates.push('daily_ai_limit = ?'); params.push(d.daily_ai_limit); }
      if (d.trial_days !== undefined) { updates.push('trial_days = ?'); params.push(d.trial_days); }
      if (d.plan_group !== undefined) { updates.push('plan_group = ?'); params.push(d.plan_group); }
      if (d.effective_tier !== undefined) { updates.push('effective_tier = ?'); params.push(d.effective_tier); }
      if (d.max_seats !== undefined) { updates.push('max_seats = ?'); params.push(d.max_seats); }
      if (d.badge_text !== undefined) { updates.push('badge_text = ?'); params.push(d.badge_text ?? null); }
      if (d.target_role !== undefined) { updates.push('target_role = ?'); params.push(d.target_role); }
      if (d.max_attachments_per_grade !== undefined) { updates.push('max_attachments_per_grade = ?'); params.push(d.max_attachments_per_grade); }
      if (d.max_file_mb !== undefined) { updates.push('max_file_mb = ?'); params.push(d.max_file_mb); }
      if (d.platform_fee_discount_pct !== undefined) { updates.push('platform_fee_discount_pct = ?'); params.push(d.platform_fee_discount_pct); }
      if (d.features_json !== undefined) {
        updates.push('features_json = ?');
        params.push(d.features_json ? JSON.stringify(d.features_json) : null);
      }
      if (d.is_active !== undefined) { updates.push('is_active = ?'); params.push(d.is_active); }

      if (updates.length === 0) {
        res.status(400).json({ error: 'Không có trường cần cập nhật.' });
        return;
      }
      params.push(planId);
      await pool.query(`UPDATE subscription_plans SET ${updates.join(', ')} WHERE id = ?`, params);

      await writeAuditLog({
        userId: req.user!.id,
        action: 'ADMIN_UPDATE_PLAN',
        targetTable: 'subscription_plans',
        targetId: planId,
        oldValue: oldRows[0],
        newValue: d,
      });

      res.status(200).json({ message: 'Đã cập nhật gói cước thành công!', plan_id: planId });
    } catch (error) {
      console.error('[admin/plans/:id] PUT Error:', error);
      res.status(500).json({ error: 'Không thể cập nhật gói cước.' });
    }
  }
);

router.delete(
  '/plans/:id',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const planId = Number(req.params.id);
    if (!Number.isInteger(planId) || planId <= 0) {
      res.status(400).json({ error: 'Mã gói không hợp lệ.' });
      return;
    }
    try {
      const [oldRows] = await pool.query<RowDataPacket[]>(
        `SELECT * FROM subscription_plans WHERE id = ? LIMIT 1`,
        [planId]
      );
      if (oldRows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy gói cước.' });
        return;
      }
      await pool.query(`DELETE FROM subscription_plans WHERE id = ?`, [planId]);
      await writeAuditLog({
        userId: req.user!.id,
        action: 'ADMIN_DELETE_PLAN',
        targetTable: 'subscription_plans',
        targetId: planId,
        oldValue: oldRows[0],
      });
      res.status(200).json({ message: `Đã xóa gói ${oldRows[0].name}.` });
    } catch (error) {
      console.error('[admin/plans/:id] DELETE Error:', error);
      res.status(409).json({ error: 'Gói đang có người dùng đăng ký. Hãy tắt trạng thái hiển thị thay vì xóa.' });
    }
  }
);

// --- AVATAR ITEMS CRUD ---
const avatarItemSchema = z.object({
  slot: z.enum(['HAIR', 'FACE', 'OUTFIT', 'ACCESSORY', 'FRAME']),
  name: z.string().trim().min(2).max(120),
  svg_code: z.string().min(5),
  unlock_xp: z.coerce.number().int().min(0).max(1_000_000).default(0),
  is_premium: z.boolean().default(false),
});

router.get(
  '/avatar-items',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (_req: Request, res: Response): Promise<void> => {
    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT * FROM avatar_items
         ORDER BY FIELD(slot, 'HAIR', 'FACE', 'OUTFIT', 'ACCESSORY', 'FRAME'), unlock_xp ASC, id ASC`
      );
      res.status(200).json({
        items: rows.map((r) => ({
          ...r,
          id: Number(r.id),
          unlock_xp: Number(r.unlock_xp),
          is_premium: Boolean(r.is_premium),
        })),
      });
    } catch (error) {
      console.error('[admin/avatar-items] GET Error:', error);
      res.status(500).json({ error: 'Không thể tải danh sách vật phẩm Avatar.' });
    }
  }
);

router.post(
  '/avatar-items',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = avatarItemSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Thông tin vật phẩm Avatar không hợp lệ.' });
      return;
    }
    const d = parsed.data;
    try {
      const [ins] = await pool.query<ResultSetHeader>(
        `INSERT INTO avatar_items (slot, name, svg_code, unlock_xp, is_premium)
         VALUES (?, ?, ?, ?, ?)`,
        [d.slot, d.name, d.svg_code, d.unlock_xp, d.is_premium]
      );
      await writeAuditLog({
        userId: req.user!.id,
        action: 'ADMIN_CREATE_AVATAR_ITEM',
        targetTable: 'avatar_items',
        targetId: ins.insertId,
        newValue: { slot: d.slot, name: d.name, unlock_xp: d.unlock_xp, is_premium: d.is_premium },
      });
      res.status(201).json({ message: `Đã thêm vật phẩm "${d.name}"!`, item_id: ins.insertId });
    } catch (error) {
      console.error('[admin/avatar-items] POST Error:', error);
      res.status(500).json({ error: 'Không thể thêm vật phẩm Avatar.' });
    }
  }
);

router.put(
  '/avatar-items/:id',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const itemId = Number(req.params.id);
    if (!Number.isInteger(itemId) || itemId <= 0) {
      res.status(400).json({ error: 'Mã vật phẩm không hợp lệ.' });
      return;
    }
    const parsed = avatarItemSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Dữ liệu cập nhật vật phẩm không hợp lệ.' });
      return;
    }
    try {
      const [oldRows] = await pool.query<RowDataPacket[]>(
        `SELECT * FROM avatar_items WHERE id = ? LIMIT 1`,
        [itemId]
      );
      if (oldRows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy vật phẩm.' });
        return;
      }

      const d = parsed.data;
      const updates: string[] = [];
      const params: unknown[] = [];
      if (d.slot !== undefined) { updates.push('slot = ?'); params.push(d.slot); }
      if (d.name !== undefined) { updates.push('name = ?'); params.push(d.name); }
      if (d.svg_code !== undefined) { updates.push('svg_code = ?'); params.push(d.svg_code); }
      if (d.unlock_xp !== undefined) { updates.push('unlock_xp = ?'); params.push(d.unlock_xp); }
      if (d.is_premium !== undefined) { updates.push('is_premium = ?'); params.push(d.is_premium); }

      if (updates.length === 0) {
        res.status(400).json({ error: 'Không có trường cần cập nhật.' });
        return;
      }
      params.push(itemId);
      await pool.query(`UPDATE avatar_items SET ${updates.join(', ')} WHERE id = ?`, params);

      await writeAuditLog({
        userId: req.user!.id,
        action: 'ADMIN_UPDATE_AVATAR_ITEM',
        targetTable: 'avatar_items',
        targetId: itemId,
        oldValue: { name: oldRows[0].name, unlock_xp: oldRows[0].unlock_xp, is_premium: Boolean(oldRows[0].is_premium) },
        newValue: d,
      });

      res.status(200).json({ message: 'Đã cập nhật vật phẩm Avatar!', item_id: itemId });
    } catch (error) {
      console.error('[admin/avatar-items/:id] PUT Error:', error);
      res.status(500).json({ error: 'Không thể cập nhật vật phẩm Avatar.' });
    }
  }
);

router.delete(
  '/avatar-items/:id',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const itemId = Number(req.params.id);
    if (!Number.isInteger(itemId) || itemId <= 0) {
      res.status(400).json({ error: 'Mã vật phẩm không hợp lệ.' });
      return;
    }
    try {
      const [oldRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, name, slot FROM avatar_items WHERE id = ? LIMIT 1`,
        [itemId]
      );
      if (oldRows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy vật phẩm.' });
        return;
      }
      await pool.query(`DELETE FROM avatar_items WHERE id = ?`, [itemId]);
      await writeAuditLog({
        userId: req.user!.id,
        action: 'ADMIN_DELETE_AVATAR_ITEM',
        targetTable: 'avatar_items',
        targetId: itemId,
        oldValue: oldRows[0],
      });
      res.status(200).json({ message: `Đã xóa vật phẩm "${oldRows[0].name}".` });
    } catch (error) {
      console.error('[admin/avatar-items/:id] DELETE Error:', error);
      res.status(500).json({ error: 'Không thể xóa vật phẩm Avatar.' });
    }
  }
);

// --- SUBJECTS CRUD ---
const subjectSchema = z.object({
  grade_level: z.coerce.number().int().min(6).max(12),
  subject_code: z.string().trim().min(2).max(30),
  subject_name: z.string().trim().min(2).max(100),
  curriculum_standard: z.string().trim().max(30).optional().default('GDPT_2018'),
});

router.post(
  '/subjects',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = subjectSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Dữ liệu môn học không hợp lệ.' });
      return;
    }
    const d = parsed.data;
    try {
      const [ins] = await pool.query<ResultSetHeader>(
        `INSERT INTO subjects_grades (grade_level, subject_code, subject_name, curriculum_standard)
         VALUES (?, ?, ?, ?)`,
        [d.grade_level, d.subject_code.toUpperCase(), d.subject_name, d.curriculum_standard]
      );
      await writeAuditLog({
        userId: req.user!.id,
        action: 'ADMIN_CREATE_SUBJECT',
        targetTable: 'subjects_grades',
        targetId: ins.insertId,
        newValue: d,
      });
      res.status(201).json({ message: `Đã thêm môn ${d.subject_name}!`, subject_id: ins.insertId });
    } catch (error) {
      console.error('[admin/subjects] POST Error:', error);
      res.status(409).json({ error: 'Môn học đã tồn tại cho khối lớp này.' });
    }
  }
);

router.put(
  '/subjects/:id',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const id = Number(req.params.id);
    const parsed = subjectSchema.partial().safeParse(req.body);
    if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
      res.status(400).json({ error: 'Dữ liệu cập nhật môn học không hợp lệ.' });
      return;
    }
    const d = parsed.data;
    const updates: string[] = [];
    const params: unknown[] = [];
    if (d.grade_level !== undefined) { updates.push('grade_level = ?'); params.push(d.grade_level); }
    if (d.subject_code !== undefined) { updates.push('subject_code = ?'); params.push(d.subject_code.toUpperCase()); }
    if (d.subject_name !== undefined) { updates.push('subject_name = ?'); params.push(d.subject_name); }
    if (updates.length === 0) {
      res.status(400).json({ error: 'Không có trường cần cập nhật.' });
      return;
    }
    params.push(id);
    try {
      await pool.query(`UPDATE subjects_grades SET ${updates.join(', ')} WHERE id = ?`, params);
      await writeAuditLog({
        userId: req.user!.id,
        action: 'ADMIN_UPDATE_SUBJECT',
        targetTable: 'subjects_grades',
        targetId: id,
        newValue: d,
      });
      res.status(200).json({ message: 'Đã cập nhật môn học!' });
    } catch (error) {
      console.error('[admin/subjects/:id] PUT Error:', error);
      res.status(500).json({ error: 'Không thể cập nhật môn học.' });
    }
  }
);

router.delete(
  '/subjects/:id',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Mã môn học không hợp lệ.' });
      return;
    }
    try {
      await pool.query(`DELETE FROM subjects_grades WHERE id = ?`, [id]);
      await writeAuditLog({
        userId: req.user!.id,
        action: 'ADMIN_DELETE_SUBJECT',
        targetTable: 'subjects_grades',
        targetId: id,
      });
      res.status(200).json({ message: 'Đã xóa môn học.' });
    } catch (error) {
      console.error('[admin/subjects/:id] DELETE Error:', error);
      res.status(409).json({ error: 'Môn học đang có bài giảng hoặc đề thi liên kết, không thể xóa.' });
    }
  }
);

// --- LEARNING RESOURCES CRUD ---
const resourceAdminSchema = z.object({
  subject_grade_id: z.coerce.number().int().positive(),
  title: z.string().trim().min(3).max(255),
  topic_tag: z.string().trim().max(100).optional().nullable(),
  resource_type: z.enum(['LECTURE', 'SUMMARY', 'VIDEO']).default('LECTURE'),
  content_markdown: z.string().min(10),
  min_plan_tier: z.enum(['FREE', 'PLUS', 'PRO']).default('FREE'),
  is_verified: z.boolean().default(true),
});

router.get(
  '/resources',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (_req: Request, res: Response): Promise<void> => {
    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT lr.*, sg.grade_level, sg.subject_code, sg.subject_name
         FROM learning_resources lr
         INNER JOIN subjects_grades sg ON sg.id = lr.subject_grade_id
         ORDER BY lr.id DESC`
      );
      res.status(200).json({
        resources: rows.map((r) => ({ ...r, is_verified: Boolean(r.is_verified) })),
      });
    } catch (error) {
      console.error('[admin/resources] GET Error:', error);
      res.status(500).json({ error: 'Không thể tải danh sách học liệu.' });
    }
  }
);

router.post(
  '/resources',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = resourceAdminSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Dữ liệu học liệu không hợp lệ.' });
      return;
    }
    const d = parsed.data;
    try {
      const [ins] = await pool.query<ResultSetHeader>(
        `INSERT INTO learning_resources (subject_grade_id, title, topic_tag, resource_type, content_markdown, min_plan_tier, is_verified, approved_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [d.subject_grade_id, d.title, d.topic_tag ?? null, d.resource_type, d.content_markdown, d.min_plan_tier, d.is_verified, req.user!.id]
      );
      await writeAuditLog({
        userId: req.user!.id,
        action: 'ADMIN_CREATE_RESOURCE',
        targetTable: 'learning_resources',
        targetId: ins.insertId,
        newValue: { title: d.title, min_plan_tier: d.min_plan_tier },
      });
      res.status(201).json({ message: 'Đã thêm bài giảng mới!', resource_id: ins.insertId });
    } catch (error) {
      console.error('[admin/resources] POST Error:', error);
      res.status(500).json({ error: 'Không thể thêm bài giảng.' });
    }
  }
);

router.put(
  '/resources/:id',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const id = Number(req.params.id);
    const parsed = resourceAdminSchema.partial().safeParse(req.body);
    if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
      res.status(400).json({ error: 'Dữ liệu cập nhật bài giảng không hợp lệ.' });
      return;
    }
    const d = parsed.data;
    const updates: string[] = [];
    const params: unknown[] = [];
    if (d.subject_grade_id !== undefined) { updates.push('subject_grade_id = ?'); params.push(d.subject_grade_id); }
    if (d.title !== undefined) { updates.push('title = ?'); params.push(d.title); }
    if (d.topic_tag !== undefined) { updates.push('topic_tag = ?'); params.push(d.topic_tag); }
    if (d.resource_type !== undefined) { updates.push('resource_type = ?'); params.push(d.resource_type); }
    if (d.content_markdown !== undefined) { updates.push('content_markdown = ?'); params.push(d.content_markdown); }
    if (d.min_plan_tier !== undefined) { updates.push('min_plan_tier = ?'); params.push(d.min_plan_tier); }
    if (d.is_verified !== undefined) { updates.push('is_verified = ?'); params.push(d.is_verified); }

    if (updates.length === 0) {
      res.status(400).json({ error: 'Không có trường cần cập nhật.' });
      return;
    }
    params.push(id);
    try {
      await pool.query(`UPDATE learning_resources SET ${updates.join(', ')} WHERE id = ?`, params);
      await writeAuditLog({
        userId: req.user!.id,
        action: 'ADMIN_UPDATE_RESOURCE',
        targetTable: 'learning_resources',
        targetId: id,
        newValue: { title: d.title, min_plan_tier: d.min_plan_tier, is_verified: d.is_verified },
      });
      res.status(200).json({ message: 'Đã cập nhật bài giảng!' });
    } catch (error) {
      console.error('[admin/resources/:id] PUT Error:', error);
      res.status(500).json({ error: 'Không thể cập nhật bài giảng.' });
    }
  }
);

router.delete(
  '/resources/:id',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Mã bài giảng không hợp lệ.' });
      return;
    }
    try {
      await pool.query(`DELETE FROM learning_resources WHERE id = ?`, [id]);
      await writeAuditLog({
        userId: req.user!.id,
        action: 'ADMIN_DELETE_RESOURCE',
        targetTable: 'learning_resources',
        targetId: id,
      });
      res.status(200).json({ message: 'Đã xóa bài giảng.' });
    } catch (error) {
      console.error('[admin/resources/:id] DELETE Error:', error);
      res.status(500).json({ error: 'Không thể xóa bài giảng.' });
    }
  }
);

// --- CONTRACTS & TRANSACTIONS ---
router.get(
  '/contracts',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (_req: Request, res: Response): Promise<void> => {
    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT c.*,
                s.full_name AS student_name,
                p.full_name AS parent_name,
                m.full_name AS mentor_name,
                sg.subject_name
         FROM contracts_3party c
         INNER JOIN users s ON s.id = c.student_id
         INNER JOIN users p ON p.id = c.parent_id
         INNER JOIN users m ON m.id = c.mentor_id
         LEFT JOIN subjects_grades sg ON sg.id = c.subject_grade_id
         ORDER BY c.id DESC`
      );
      res.status(200).json({
        contracts: rows.map((c) => ({
          ...c,
          price_per_session: Number(c.price_per_session),
          platform_fee_pct: Number(c.platform_fee_pct),
          escrow_balance: Number(c.escrow_balance),
        })),
      });
    } catch (error) {
      console.error('[admin/contracts] GET Error:', error);
      res.status(500).json({ error: 'Không thể tải danh sách hợp đồng 3 bên.' });
    }
  }
);

router.patch(
  '/contracts/:id',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const contractId = Number(req.params.id);
    if (!Number.isInteger(contractId) || contractId <= 0) {
      res.status(400).json({ error: 'Mã hợp đồng không hợp lệ.' });
      return;
    }
    const schema = z.object({
      platform_fee_pct: z.coerce.number().min(0).max(50).optional(),
      status: z
        .enum(['DRAFT', 'PENDING_SIGN', 'ESCROW_PAID', 'IN_PROGRESS', 'COMPLETED', 'DISPUTED', 'CANCELLED'])
        .optional(),
      note: z.string().max(300).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Dữ liệu điều chỉnh hợp đồng không hợp lệ.' });
      return;
    }
    try {
      const [oldRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, contract_code, platform_fee_pct, status FROM contracts_3party WHERE id = ? LIMIT 1`,
        [contractId]
      );
      if (oldRows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy hợp đồng.' });
        return;
      }

      const d = parsed.data;
      const updates: string[] = [];
      const params: unknown[] = [];
      if (d.platform_fee_pct !== undefined) {
        updates.push('platform_fee_pct = ?');
        params.push(d.platform_fee_pct);
      }
      if (d.status !== undefined) {
        updates.push('status = ?');
        params.push(d.status);
      }
      if (updates.length === 0) {
        res.status(400).json({ error: 'Không có trường cần cập nhật.' });
        return;
      }
      params.push(contractId);
      await pool.query(`UPDATE contracts_3party SET ${updates.join(', ')} WHERE id = ?`, params);

      await writeAuditLog({
        userId: req.user!.id,
        action: 'ADMIN_UPDATE_CONTRACT',
        targetTable: 'contracts_3party',
        targetId: contractId,
        oldValue: oldRows[0],
        newValue: d,
      });

      res.status(200).json({ message: `Đã cập nhật hợp đồng ${oldRows[0].contract_code}!` });
    } catch (error) {
      console.error('[admin/contracts/:id] PATCH Error:', error);
      res.status(500).json({ error: 'Không thể cập nhật hợp đồng.' });
    }
  }
);

router.get(
  '/transactions',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const txType = typeof req.query.tx_type === 'string' && req.query.tx_type.trim() ? req.query.tx_type.trim() : null;
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 100)));
    try {
      const where = txType ? 'WHERE t.tx_type = ?' : '';
      const params: unknown[] = txType ? [txType, limit] : [limit];

      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT t.*, u.full_name AS user_name, u.email AS user_email, c.contract_code
         FROM transactions t
         INNER JOIN users u ON u.id = t.user_id
         LEFT JOIN contracts_3party c ON c.id = t.related_contract_id
         ${where}
         ORDER BY t.id DESC
         LIMIT ?`,
        params
      );

      const transactions = rows.map((r) => ({
        ...r,
        id: Number(r.id),
        amount: Number(r.amount),
      }));

      res.status(200).json({ transactions });
    } catch (error) {
      console.error('[admin/transactions] GET Error:', error);
      res.status(500).json({ error: 'Không thể tải danh sách giao dịch.' });
    }
  }
);

// --- ADMIN NOTIFICATIONS BROADCAST & HISTORY ---
const broadcastSchema = z.object({
  target_scope: z.enum(['ALL', 'ROLE', 'USER']).default('ALL'),
  target_role: z.enum(['STUDENT', 'PARENT', 'MENTOR', 'SCHOOL_ADMIN', 'SUPER_ADMIN']).optional(),
  target_user_id: z.coerce.number().int().positive().optional(),
  type: z
    .enum(['SYSTEM', 'ANNOUNCEMENT', 'EXAM', 'XP', 'CONTRACT', 'MENTOR', 'AI', 'SOCIAL'])
    .default('ANNOUNCEMENT'),
  title: z.string().trim().min(2).max(255),
  body: z.string().trim().min(2).max(2000),
  link_url: z.string().trim().max(255).optional().nullable(),
});

router.post(
  '/notifications/broadcast',
  authenticateJWT,
  requireRoles('SUPER_ADMIN', 'SCHOOL_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = broadcastSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Nội dung thông báo không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const d = parsed.data;
    if (d.target_scope === 'ROLE' && !d.target_role) {
      res.status(400).json({ error: 'Vui lòng chọn vai trò nhận thông báo.' });
      return;
    }
    if (d.target_scope === 'USER' && !d.target_user_id) {
      res.status(400).json({ error: 'Vui lòng chọn người dùng nhận thông báo.' });
      return;
    }

    try {
      const result = await broadcastNotification({
        targetScope: d.target_scope,
        targetRole: d.target_role,
        targetUserId: d.target_user_id,
        type: d.type,
        title: d.title,
        body: d.body,
        linkUrl: d.link_url || null,
        createdBy: req.user!.id,
      });

      await writeAuditLog({
        userId: req.user!.id,
        action: 'ADMIN_BROADCAST_NOTIFICATION',
        targetTable: 'notifications',
        targetId: d.target_scope === 'ROLE' ? String(d.target_role) : d.target_scope,
        newValue: {
          title: d.title,
          type: d.type,
          target_scope: d.target_scope,
          target_role: d.target_role ?? null,
          target_user_id: d.target_user_id ?? null,
          recipient_count: result.recipient_count,
        },
      });

      res.status(201).json({
        message: `Đã phát thông báo tới ${result.recipient_count} người dùng thành công!`,
        recipient_count: result.recipient_count,
      });
    } catch (error) {
      console.error('[admin/notifications/broadcast] Error:', error);
      res.status(500).json({ error: 'Không thể phát thông báo hệ thống.' });
    }
  }
);

router.get(
  '/notifications/history',
  authenticateJWT,
  requireRoles('SUPER_ADMIN', 'SCHOOL_ADMIN'),
  async (_req: Request, res: Response): Promise<void> => {
    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT MIN(n.id) AS batch_id,
                n.title,
                n.body,
                n.type,
                n.link_url,
                DATE_FORMAT(n.created_at, '%Y-%m-%d %H:%i') AS sent_minute,
                MAX(n.created_at) AS sent_at,
                COUNT(*) AS recipient_count,
                SUM(CASE WHEN n.is_read = TRUE THEN 1 ELSE 0 END) AS read_count,
                MAX(u.full_name) AS sender_name
         FROM notifications n
         LEFT JOIN users u ON u.id = n.created_by
         WHERE n.created_by IS NOT NULL
         GROUP BY n.title, n.body, n.type, n.link_url, DATE_FORMAT(n.created_at, '%Y-%m-%d %H:%i'), n.created_by
         ORDER BY MAX(n.created_at) DESC
         LIMIT 50`
      );

      res.status(200).json({
        history: rows.map((r) => ({
          batch_id: Number(r.batch_id),
          title: String(r.title),
          body: String(r.body),
          type: String(r.type),
          link_url: r.link_url ? String(r.link_url) : null,
          sent_at: r.sent_at,
          recipient_count: Number(r.recipient_count || 0),
          read_count: Number(r.read_count || 0),
          sender_name: r.sender_name ? String(r.sender_name) : 'Hệ thống',
        })),
      });
    } catch (error) {
      console.error('[admin/notifications/history] Error:', error);
      res.status(500).json({ error: 'Không thể tải lịch sử phát thông báo.' });
    }
  }
);

// ============================================================================
// QUẢN LÝ DANH MỤC TRƯỜNG HỌC & KHU VỰC (/api/admin/schools — SUPER_ADMIN)
// ============================================================================

function generateAdminJoinCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `KIO-${suffix}`;
}

// GET /api/admin/schools
router.get(
  '/schools',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const provinceId = req.query.province_id ? Number(req.query.province_id) : null;
      const verifyFilter = req.query.verified ? String(req.query.verified).toUpperCase() : 'ALL';
      const q = req.query.q ? String(req.query.q).trim() : null;

      const conditions: string[] = [];
      const params: unknown[] = [];

      if (provinceId && Number.isInteger(provinceId) && provinceId > 0) {
        conditions.push('s.province_id = ?');
        params.push(provinceId);
      }
      if (verifyFilter === 'TRUE' || verifyFilter === 'VERIFIED') {
        conditions.push('s.is_verified = TRUE');
      } else if (verifyFilter === 'FALSE' || verifyFilter === 'PENDING') {
        conditions.push('s.is_verified = FALSE');
      }
      if (q) {
        conditions.push('(s.name LIKE ? OR s.join_code LIKE ?)');
        params.push(`%${q}%`, `%${q}%`);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT s.id, s.province_id, p.name AS province_name,
                s.district_id, d.name AS district_name,
                s.school_level, s.name, s.join_code, s.is_verified, s.created_at,
                creator.full_name AS proposed_by_name,
                (SELECT COUNT(*) FROM users u
                   INNER JOIN roles r ON r.id = u.role_id
                  WHERE u.school_id = s.id AND u.enrollment_mode = 'SCHOOL' AND r.code = 'STUDENT' AND u.school_verify_status = 'VERIFIED') AS verified_students_count,
                (SELECT COUNT(*) FROM users u
                   INNER JOIN roles r ON r.id = u.role_id
                  WHERE u.school_id = s.id AND u.enrollment_mode = 'SCHOOL' AND r.code = 'STUDENT' AND u.school_verify_status = 'PENDING') AS pending_students_count,
                (SELECT COUNT(*) FROM users u
                   INNER JOIN roles r ON r.id = u.role_id
                  WHERE u.school_id = s.id AND r.code = 'SCHOOL_ADMIN') AS school_admins_count
         FROM schools s
         INNER JOIN provinces p ON p.id = s.province_id
         LEFT JOIN districts d ON d.id = s.district_id
         LEFT JOIN users creator ON creator.id = s.created_by
         ${whereClause}
         ORDER BY s.is_verified ASC, p.name ASC, s.name ASC`,
        params
      );

      res.status(200).json({
        schools: rows.map((r) => ({
          id: Number(r.id),
          province_id: Number(r.province_id),
          province_name: String(r.province_name),
          district_id: r.district_id !== null ? Number(r.district_id) : null,
          district_name: r.district_name ? String(r.district_name) : null,
          school_level: String(r.school_level),
          name: String(r.name),
          join_code: String(r.join_code),
          is_verified: Boolean(r.is_verified),
          proposed_by_name: r.proposed_by_name ? String(r.proposed_by_name) : null,
          verified_students_count: Number(r.verified_students_count || 0),
          pending_students_count: Number(r.pending_students_count || 0),
          school_admins_count: Number(r.school_admins_count || 0),
          created_at: r.created_at,
        })),
      });
    } catch (error) {
      console.error('[admin/schools] GET Error:', error);
      res.status(500).json({ error: 'Không thể tải danh mục trường học.' });
    }
  }
);

// POST /api/admin/schools
router.post(
  '/schools',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = adminSchoolSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Thông tin trường học không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const d = parsed.data;
    const joinCode = (d.join_code ? d.join_code.toUpperCase() : generateAdminJoinCode()).trim();

    try {
      const [dupCode] = await pool.query<RowDataPacket[]>(
        `SELECT id FROM schools WHERE UPPER(join_code) = ? LIMIT 1`,
        [joinCode]
      );
      if (dupCode.length > 0) {
        res.status(409).json({ error: `Mã mời trường "${joinCode}" đã được sử dụng.` });
        return;
      }

      const [ins] = await pool.query<ResultSetHeader>(
        `INSERT INTO schools (province_id, district_id, school_level, name, join_code, is_verified, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          d.province_id,
          d.district_id ?? null,
          d.school_level,
          d.name,
          joinCode,
          d.is_verified,
          req.user!.id,
        ]
      );

      await writeAuditLog({
        userId: req.user!.id,
        action: 'ADMIN_CREATE_SCHOOL',
        targetTable: 'schools',
        targetId: ins.insertId,
        newValue: { ...d, join_code: joinCode },
      });

      res.status(201).json({
        message: `Đã thêm trường "${d.name}" thành công!`,
        school_id: ins.insertId,
        join_code: joinCode,
      });
    } catch (error) {
      console.error('[admin/schools] POST Error:', error);
      res.status(500).json({ error: 'Không thể tạo trường học mới.' });
    }
  }
);

// PUT /api/admin/schools/:id
router.put(
  '/schools/:id',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const schoolId = Number(req.params.id);
    if (!Number.isInteger(schoolId) || schoolId <= 0) {
      res.status(400).json({ error: 'Mã trường không hợp lệ.' });
      return;
    }

    const updateSchema = adminSchoolSchema.partial();
    const parsed = updateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Dữ liệu cập nhật trường không hợp lệ.' });
      return;
    }

    const d = parsed.data;
    try {
      const [oldRows] = await pool.query<RowDataPacket[]>(
        `SELECT * FROM schools WHERE id = ? LIMIT 1`,
        [schoolId]
      );
      if (oldRows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy trường học.' });
        return;
      }

      const updates: string[] = [];
      const params: unknown[] = [];

      if (d.province_id !== undefined) {
        updates.push('province_id = ?');
        params.push(d.province_id);
      }
      if (d.district_id !== undefined) {
        updates.push('district_id = ?');
        params.push(d.district_id);
      }
      if (d.school_level !== undefined) {
        updates.push('school_level = ?');
        params.push(d.school_level);
      }
      if (d.name !== undefined) {
        updates.push('name = ?');
        params.push(d.name);
      }
      if (d.join_code !== undefined) {
        const cleanCode = d.join_code.toUpperCase().trim();
        const [dup] = await pool.query<RowDataPacket[]>(
          `SELECT id FROM schools WHERE UPPER(join_code) = ? AND id <> ? LIMIT 1`,
          [cleanCode, schoolId]
        );
        if (dup.length > 0) {
          res.status(409).json({ error: `Mã mời trường "${cleanCode}" đã thuộc về trường khác.` });
          return;
        }
        updates.push('join_code = ?');
        params.push(cleanCode);
      }
      if (d.is_verified !== undefined) {
        updates.push('is_verified = ?');
        params.push(d.is_verified);
      }

      if (updates.length === 0) {
        res.status(400).json({ error: 'Không có thay đổi nào cần lưu.' });
        return;
      }

      params.push(schoolId);
      await pool.query(`UPDATE schools SET ${updates.join(', ')} WHERE id = ?`, params);

      if (d.name !== undefined) {
        await pool.query(`UPDATE users SET school_name = ? WHERE school_id = ?`, [
          d.name,
          schoolId,
        ]);
      }

      await writeAuditLog({
        userId: req.user!.id,
        action: 'ADMIN_UPDATE_SCHOOL',
        targetTable: 'schools',
        targetId: schoolId,
        oldValue: oldRows[0],
        newValue: d,
      });

      res.status(200).json({
        message: 'Đã cập nhật thông tin trường học thành công!',
      });
    } catch (error) {
      console.error('[admin/schools/:id] PUT Error:', error);
      res.status(500).json({ error: 'Không thể cập nhật trường học.' });
    }
  }
);

// DELETE /api/admin/schools/:id
router.delete(
  '/schools/:id',
  authenticateJWT,
  requireRoles('SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const schoolId = Number(req.params.id);
    if (!Number.isInteger(schoolId) || schoolId <= 0) {
      res.status(400).json({ error: 'Mã trường không hợp lệ.' });
      return;
    }

    try {
      const [oldRows] = await pool.query<RowDataPacket[]>(
        `SELECT * FROM schools WHERE id = ? LIMIT 1`,
        [schoolId]
      );
      if (oldRows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy trường học.' });
        return;
      }

      await pool.query(
        `UPDATE users
         SET school_id = NULL,
             school_name = NULL,
             enrollment_mode = 'INDEPENDENT',
             school_verify_status = 'UNVERIFIED'
         WHERE school_id = ?`,
        [schoolId]
      );

      await pool.query(`DELETE FROM schools WHERE id = ?`, [schoolId]);

      await writeAuditLog({
        userId: req.user!.id,
        action: 'ADMIN_DELETE_SCHOOL',
        targetTable: 'schools',
        targetId: schoolId,
        oldValue: oldRows[0],
      });

      res.status(200).json({
        message: `Đã xóa trường "${oldRows[0].name}" khỏi danh mục.`,
      });
    } catch (error) {
      console.error('[admin/schools/:id] DELETE Error:', error);
      res.status(500).json({ error: 'Không thể xóa trường học.' });
    }
  }
);

export default router;
