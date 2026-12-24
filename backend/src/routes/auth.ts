import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../config/db';
import {
  authenticateJWT,
  requireRoles,
  RoleCode,
  signAuthToken,
  writeAuditLog,
} from '../middleware/auth';
import { getEffectiveUserPlan } from '../utils/subscription';
import { getArenaRankInfo } from '../utils/arenaRank';

const router = Router();

const registerSchema = z.object({
  full_name: z.string().trim().min(2, 'Họ tên phải có ít nhất 2 ký tự').max(150),
  email: z.string().trim().email('Email không đúng định dạng').max(191),
  password: z.string().min(6, 'Mật khẩu tối thiểu 6 ký tự').max(100),
  role_code: z.enum(['STUDENT', 'PARENT', 'MENTOR']).default('STUDENT'),
  school_name: z.string().trim().max(200).optional().nullable(),
  phone: z.string().trim().max(30).optional().nullable(),
  grade_level: z.coerce.number().int().min(6).max(12).optional().default(10),
  target_exam: z
    .enum(['MIDTERM', 'FINAL', 'GRADE10', 'THPTQG', 'HSG'])
    .optional()
    .default('FINAL'),
  mentor_type: z
    .enum(['HSG', 'UNIVERSITY_STUDENT', 'TEACHER'])
    .optional()
    .default('UNIVERSITY_STUDENT'),
  invite_code: z.string().trim().max(32).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email('Email không hợp lệ'),
  password: z.string().min(1, 'Vui lòng nhập mật khẩu'),
});

const linkStudentSchema = z.object({
  invite_code: z.string().trim().min(4, 'Mã liên kết không hợp lệ').max(32),
  relationship: z.string().trim().min(2).max(60).optional().default('Phụ huynh'),
});

function generateInviteCode(prefix = 'PH'): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `${prefix}-${suffix}`;
}

function encodePhoneDemo(phone?: string | null): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  if (!trimmed) return null;
  return `enc_v1_${Buffer.from(trimmed, 'utf8').toString('base64')}`;
}

async function fetchFullUserProfile(userId: number) {
  const [userRows] = await pool.query<RowDataPacket[]>(
    `SELECT u.id, u.full_name, u.email, u.school_name, u.is_active, u.created_at,
            r.code AS role_code, r.name AS role_name
     FROM users u
     INNER JOIN roles r ON r.id = u.role_id
     WHERE u.id = ?
     LIMIT 1`,
    [userId]
  );

  if (userRows.length === 0) return null;
  const baseUser = userRows[0];
  const roleCode = baseUser.role_code as RoleCode;

  let studentProfile: RowDataPacket | null = null;
  let mentorProfile: RowDataPacket | null = null;
  let parentLinks: RowDataPacket[] = [];
  let inviteCode: string | null = null;

  if (roleCode === 'STUDENT') {
    const [spRows] = await pool.query<RowDataPacket[]>(
      `SELECT user_id, grade_level, target_exam, xp_points, streak_days, last_study_date, avatar_json,
              arena_points, arena_wins, arena_matches
       FROM student_profiles
       WHERE user_id = ?
       LIMIT 1`,
      [userId]
    );
    if (spRows[0]) {
      const arenaPoints = Number(spRows[0].arena_points || 0);
      studentProfile = {
        ...spRows[0],
        arena_points: arenaPoints,
        arena_wins: Number(spRows[0].arena_wins || 0),
        arena_matches: Number(spRows[0].arena_matches || 0),
        arena_rank: getArenaRankInfo(arenaPoints),
      } as RowDataPacket;
    } else {
      studentProfile = null;
    }

    const [linkRows] = await pool.query<RowDataPacket[]>(
      `SELECT psl.id, psl.invite_code, psl.relationship, psl.status, psl.linked_at,
              p.id AS parent_id, p.full_name AS parent_name, p.email AS parent_email
       FROM parent_student_links psl
       LEFT JOIN users p ON p.id = psl.parent_id
       WHERE psl.student_id = ?
       ORDER BY psl.id DESC`,
      [userId]
    );
    parentLinks = linkRows;
    inviteCode = linkRows[0]?.invite_code ? String(linkRows[0].invite_code) : null;
  } else if (roleCode === 'PARENT') {
    const [linkRows] = await pool.query<RowDataPacket[]>(
      `SELECT psl.id, psl.invite_code, psl.relationship, psl.status, psl.linked_at,
              s.id AS student_id, s.full_name AS student_name, s.email AS student_email, s.school_name AS student_school,
              sp.grade_level, sp.target_exam, sp.xp_points, sp.streak_days
       FROM parent_student_links psl
       INNER JOIN users s ON s.id = psl.student_id
       LEFT JOIN student_profiles sp ON sp.user_id = s.id
       WHERE psl.parent_id = ?
       ORDER BY psl.id DESC`,
      [userId]
    );
    parentLinks = linkRows;
  } else if (roleCode === 'MENTOR') {
    const [mpRows] = await pool.query<RowDataPacket[]>(
      `SELECT user_id, mentor_type, bio, subjects_json, hourly_rate,
              verification_step, verification_status, rating_avg, wallet_balance, bonus_points
       FROM mentor_profiles
       WHERE user_id = ?
       LIMIT 1`,
      [userId]
    );
    mentorProfile = mpRows[0] || null;
  }

  const effectivePlan = await getEffectiveUserPlan(pool, userId, roleCode);

  return {
    id: Number(baseUser.id),
    full_name: String(baseUser.full_name),
    email: String(baseUser.email),
    school_name: baseUser.school_name ? String(baseUser.school_name) : null,
    is_active: Boolean(baseUser.is_active),
    role: roleCode,
    role_name: String(baseUser.role_name),
    created_at: baseUser.created_at,
    invite_code: inviteCode,
    student_profile: studentProfile,
    mentor_profile: mentorProfile,
    parent_student_links: parentLinks,
    plan_code: effectivePlan.plan_code,
    effective_tier: effectivePlan.effective_tier,
    subscription: {
      plan_code: effectivePlan.plan_code,
      plan_name: effectivePlan.plan_name,
      status: effectivePlan.status,
      daily_ai_limit: effectivePlan.daily_ai_limit,
      effective_tier: effectivePlan.effective_tier,
      expires_at: effectivePlan.expires_at,
      source: effectivePlan.source,
      combo_group_id: effectivePlan.combo_group_id,
      combo_group_name: effectivePlan.combo_group_name,
    },
  };
}

router.post('/register', async (req: Request, res: Response): Promise<void> => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Dữ liệu đăng ký không hợp lệ.',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  const data = parsed.data;
  const emailLower = data.email.toLowerCase();

  let conn: PoolConnection | null = null;
  try {
    const [existing] = await pool.query<RowDataPacket[]>(
      'SELECT id FROM users WHERE email = ? LIMIT 1',
      [emailLower]
    );
    if (existing.length > 0) {
      res.status(409).json({ error: 'Email này đã được đăng ký tài khoản KIOSTUDY.' });
      return;
    }

    const [roleRows] = await pool.query<RowDataPacket[]>(
      'SELECT id, code FROM roles WHERE code = ? LIMIT 1',
      [data.role_code]
    );
    if (roleRows.length === 0) {
      res.status(400).json({ error: 'Vai trò không tồn tại trong hệ thống.' });
      return;
    }
    const roleId = Number(roleRows[0].id);
    const passwordHash = await bcrypt.hash(data.password, 10);

    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [insertUserRes] = await conn.query<ResultSetHeader>(
      `INSERT INTO users (role_id, full_name, email, phone_encrypted, password_hash, school_name, is_active)
       VALUES (?, ?, ?, ?, ?, ?, TRUE)`,
      [
        roleId,
        data.full_name,
        emailLower,
        encodePhoneDemo(data.phone),
        passwordHash,
        data.school_name || 'THPT Phan Huy Chú – Đống Đa',
      ]
    );
    const newUserId = insertUserRes.insertId;

    if (data.role_code === 'STUDENT') {
      await conn.query(
        `INSERT INTO student_profiles (user_id, grade_level, target_exam, xp_points, streak_days, avatar_json)
         VALUES (?, ?, ?, 50, 1, ?)`,
        [
          newUserId,
          data.grade_level,
          data.target_exam,
          JSON.stringify({ hair: 1, face: 3, outfit: 5, accessory: 7, frame: 10 }),
        ]
      );

      const inviteCode = generateInviteCode('PH');
      await conn.query(
        `INSERT INTO parent_student_links (parent_id, student_id, invite_code, relationship, status)
         VALUES (NULL, ?, ?, 'Phụ huynh', 'PENDING')`,
        [newUserId, inviteCode]
      );
    } else if (data.role_code === 'MENTOR') {
      await conn.query(
        `INSERT INTO mentor_profiles (user_id, mentor_type, bio, subjects_json, hourly_rate, verification_step, verification_status)
         VALUES (?, ?, ?, ?, 150000.00, 0, 'DRAFT')`,
        [
          newUserId,
          data.mentor_type,
          'Cố vấn học tập mới trên nền tảng KIOSTUDY.',
          JSON.stringify(['TOAN']),
        ]
      );
    } else if (data.role_code === 'PARENT' && data.invite_code) {
      const normalizedCode = data.invite_code.toUpperCase();
      await conn.query(
        `UPDATE parent_student_links
         SET parent_id = ?, status = 'LINKED', linked_at = NOW()
         WHERE invite_code = ? AND parent_id IS NULL`,
        [newUserId, normalizedCode]
      );
    }

    const [freePlanRows] = await conn.query<RowDataPacket[]>(
      "SELECT id, trial_days FROM subscription_plans WHERE code = 'FREE' LIMIT 1"
    );
    if (freePlanRows.length > 0) {
      const plan = freePlanRows[0];
      await conn.query(
        `INSERT INTO subscriptions (user_id, plan_id, status, started_at, expires_at)
         VALUES (?, ?, 'TRIAL', NOW(), DATE_ADD(NOW(), INTERVAL ? DAY))`,
        [newUserId, plan.id, Number(plan.trial_days || 14)]
      );
    }

    await conn.commit();
    conn.release();
    conn = null;

    await writeAuditLog({
      userId: newUserId,
      action: 'USER_REGISTER',
      targetTable: 'users',
      targetId: newUserId,
      newValue: { email: emailLower, role: data.role_code },
    });

    const userProfile = await fetchFullUserProfile(newUserId);
    const token = signAuthToken({
      sub: newUserId,
      email: emailLower,
      role: data.role_code,
    });

    res.status(201).json({
      message: 'Đăng ký tài khoản KIOSTUDY thành công!',
      token,
      user: userProfile,
    });
  } catch (error) {
    if (conn) {
      await conn.rollback();
      conn.release();
    }
    console.error('[auth/register] Error:', error);
    res.status(500).json({ error: 'Không thể đăng ký tài khoản lúc này.' });
  }
});

router.post('/login', async (req: Request, res: Response): Promise<void> => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Thông tin đăng nhập không hợp lệ.',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  const emailLower = parsed.data.email.toLowerCase();

  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT u.id, u.email, u.password_hash, u.is_active, r.code AS role_code
       FROM users u
       INNER JOIN roles r ON r.id = u.role_id
       WHERE u.email = ?
       LIMIT 1`,
      [emailLower]
    );

    if (rows.length === 0) {
      res.status(401).json({ error: 'Email hoặc mật khẩu không chính xác.' });
      return;
    }

    const userRecord = rows[0];
    if (!userRecord.is_active) {
      res.status(403).json({ error: 'Tài khoản đang bị tạm khóa.' });
      return;
    }

    const isMatch = await bcrypt.compare(
      parsed.data.password,
      String(userRecord.password_hash)
    );
    if (!isMatch) {
      res.status(401).json({ error: 'Email hoặc mật khẩu không chính xác.' });
      return;
    }

    const userId = Number(userRecord.id);
    const roleCode = userRecord.role_code as RoleCode;

    const token = signAuthToken({
      sub: userId,
      email: String(userRecord.email),
      role: roleCode,
    });

    const userProfile = await fetchFullUserProfile(userId);

    await writeAuditLog({
      userId,
      action: 'USER_LOGIN',
      targetTable: 'users',
      targetId: userId,
      newValue: { email: userRecord.email, role: roleCode },
    });

    res.status(200).json({
      message: 'Đăng nhập thành công!',
      token,
      user: userProfile,
    });
  } catch (error) {
    console.error('[auth/login] Error:', error);
    res.status(500).json({ error: 'Lỗi máy chủ khi đăng nhập.' });
  }
});

router.get('/me', authenticateJWT, async (req: Request, res: Response): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ error: 'Chưa đăng nhập.' });
      return;
    }

    const userProfile = await fetchFullUserProfile(req.user.id);
    if (!userProfile) {
      res.status(404).json({ error: 'Không tìm thấy thông tin tài khoản.' });
      return;
    }

    res.status(200).json({ user: userProfile });
  } catch (error) {
    console.error('[auth/me] Error:', error);
    res.status(500).json({ error: 'Không thể tải thông tin người dùng.' });
  }
});

router.post(
  '/link-student',
  authenticateJWT,
  requireRoles('PARENT', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = linkStudentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Mã liên kết không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const inviteCode = parsed.data.invite_code.toUpperCase();
    const relationship = parsed.data.relationship;

    try {
      const [links] = await pool.query<RowDataPacket[]>(
        `SELECT psl.id, psl.parent_id, psl.student_id, psl.status,
                s.full_name AS student_name, s.email AS student_email, s.school_name AS student_school
         FROM parent_student_links psl
         INNER JOIN users s ON s.id = psl.student_id
         WHERE psl.invite_code = ?
         LIMIT 1`,
        [inviteCode]
      );

      if (links.length === 0) {
        res.status(404).json({
          error: 'Không tìm thấy mã liên kết học sinh này.',
        });
        return;
      }

      const linkRow = links[0];
      if (linkRow.status === 'LINKED' && linkRow.parent_id && Number(linkRow.parent_id) !== req.user!.id) {
        res.status(409).json({
          error: 'Mã liên kết này đã được gắn với một tài khoản phụ huynh khác.',
        });
        return;
      }

      await pool.query(
        `UPDATE parent_student_links
         SET parent_id = ?, relationship = ?, status = 'LINKED', linked_at = NOW()
         WHERE id = ?`,
        [req.user!.id, relationship, linkRow.id]
      );

      await writeAuditLog({
        userId: req.user!.id,
        action: 'LINK_PARENT_STUDENT',
        targetTable: 'parent_student_links',
        targetId: linkRow.id,
        oldValue: { status: linkRow.status, parent_id: linkRow.parent_id },
        newValue: { status: 'LINKED', parent_id: req.user!.id, invite_code: inviteCode },
      });

      res.status(200).json({
        message: `Đã liên kết thành công với học sinh ${linkRow.student_name}!`,
        link: {
          id: Number(linkRow.id),
          invite_code: inviteCode,
          relationship,
          status: 'LINKED',
          student_id: Number(linkRow.student_id),
          student_name: String(linkRow.student_name),
          student_email: String(linkRow.student_email),
          student_school: linkRow.student_school ? String(linkRow.student_school) : null,
        },
      });
    } catch (error) {
      console.error('[auth/link-student] Error:', error);
      res.status(500).json({ error: 'Không thể liên kết tài khoản học sinh.' });
    }
  }
);

export default router;
