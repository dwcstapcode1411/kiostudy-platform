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

const router = Router();

const createAdminUserSchema = z.object({
  full_name: z.string().trim().min(2).max(150),
  email: z.string().trim().email().max(191),
  password: z.string().min(6).max(100),
  role_code: z.enum(['STUDENT', 'PARENT', 'MENTOR', 'SCHOOL_ADMIN', 'SUPER_ADMIN']),
  school_name: z.string().trim().max(200).optional().nullable(),
});

const updateAdminUserSchema = z.object({
  role_code: z.enum(['STUDENT', 'PARENT', 'MENTOR', 'SCHOOL_ADMIN', 'SUPER_ADMIN']).optional(),
  is_active: z.boolean().optional(),
  full_name: z.string().trim().min(2).max(150).optional(),
  school_name: z.string().trim().max(200).optional().nullable(),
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

// GET /api/admin/users
router.get(
  '/users',
  authenticateJWT,
  requireRoles('SUPER_ADMIN', 'SCHOOL_ADMIN'),
  async (_req: Request, res: Response): Promise<void> => {
    try {
      const [users] = await pool.query<RowDataPacket[]>(
        `SELECT u.id, u.full_name, u.email, u.school_name, u.is_active, u.created_at,
                r.code AS role_code, r.name AS role_name
         FROM users u
         INNER JOIN roles r ON r.id = u.role_id
         ORDER BY u.id ASC`
      );

      res.status(200).json({
        users: users.map((u) => ({ ...u, is_active: Boolean(u.is_active) })),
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

      const passwordHash = await bcrypt.hash(d.password, 10);
      const [resUser] = await pool.query<ResultSetHeader>(
        `INSERT INTO users (role_id, full_name, email, password_hash, school_name, is_active)
         VALUES (?, ?, ?, ?, ?, TRUE)`,
        [roleRows[0].id, d.full_name, emailLower, passwordHash, d.school_name ?? null]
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
      if (d.school_name !== undefined) {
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

export default router;
