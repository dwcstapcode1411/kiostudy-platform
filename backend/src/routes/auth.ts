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
import {
  DEFAULT_INDEPENDENT_PRIVACY,
  DEFAULT_SCHOOL_PRIVACY,
  parseAchievementsJson,
  parsePrivacySettings,
  sanitizePlainText,
} from '../utils/privacy';

const router = Router();

const registerSchema = z.object({
  full_name: z.string().trim().min(2, 'Họ tên phải có ít nhất 2 ký tự').max(150),
  email: z.string().trim().email('Email không đúng định dạng').max(191),
  password: z.string().min(6, 'Mật khẩu tối thiểu 6 ký tự').max(100),
  role_code: z.enum(['STUDENT', 'PARENT', 'MENTOR']).default('STUDENT'),
  school_name: z.string().trim().max(200).optional().nullable(),
  phone: z.string().trim().max(30).optional().nullable(),
  grade_level: z.coerce.number().int().min(6, 'Khối lớp từ 6 đến 12').max(12, 'Khối lớp từ 6 đến 12').optional(),
  province_id: z.coerce.number().int().positive().optional().nullable(),
  district_id: z.coerce.number().int().positive().optional().nullable(),
  school_id: z.coerce.number().int().positive().optional().nullable(),
  school_join_code: z.string().trim().max(32).optional().nullable(),
  class_name: z.string().trim().max(32).optional().nullable(),
  enrollment_mode: z.enum(['SCHOOL', 'INDEPENDENT']).optional(),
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

export async function fetchFullUserProfile(userId: number) {
  const [userRows] = await pool.query<RowDataPacket[]>(
    `SELECT u.id, u.full_name, u.email, u.school_name, u.is_active, u.created_at,
            u.province_id, p.name AS province_name,
            u.district_id, d.name AS district_name,
            u.school_id, sch.name AS official_school_name, sch.school_level,
            u.enrollment_mode, u.school_verify_status,
            r.code AS role_code, r.name AS role_name
     FROM users u
     INNER JOIN roles r ON r.id = u.role_id
     LEFT JOIN provinces p ON p.id = u.province_id
     LEFT JOIN districts d ON d.id = u.district_id
     LEFT JOIN schools sch ON sch.id = u.school_id
     WHERE u.id = ?
     LIMIT 1`,
    [userId]
  );

  if (userRows.length === 0) return null;
  const baseUser = userRows[0];
  const roleCode = baseUser.role_code as RoleCode;
  const enrollmentMode: 'SCHOOL' | 'INDEPENDENT' =
    String(baseUser.enrollment_mode || 'INDEPENDENT') === 'SCHOOL' ? 'SCHOOL' : 'INDEPENDENT';
  const schoolVerifyStatus: 'UNVERIFIED' | 'PENDING' | 'VERIFIED' = (['UNVERIFIED', 'PENDING', 'VERIFIED'].includes(
    String(baseUser.school_verify_status)
  )
    ? String(baseUser.school_verify_status)
    : 'UNVERIFIED') as 'UNVERIFIED' | 'PENDING' | 'VERIFIED';

  const resolvedSchoolName =
    enrollmentMode === 'INDEPENDENT' && roleCode === 'STUDENT'
      ? null
      : baseUser.official_school_name
        ? String(baseUser.official_school_name)
        : baseUser.school_name
          ? String(baseUser.school_name)
          : null;

  let studentProfile: Record<string, unknown> | null = null;
  let mentorProfile: RowDataPacket | null = null;
  let parentLinks: RowDataPacket[] = [];
  let inviteCode: string | null = null;

  if (roleCode === 'STUDENT') {
    const [spRows] = await pool.query<RowDataPacket[]>(
      `SELECT user_id, grade_level, target_exam, xp_points, streak_days, last_study_date, avatar_json,
              arena_points, arena_wins, arena_matches,
              class_name, academic_rank_label, academic_rank_verified,
              achievements_json, bio, privacy_settings_json, focus_mode,
              allow_friend_requests,
              DATE_FORMAT(coop_bonus_date, '%Y-%m-%d') AS coop_bonus_date,
              coop_bonus_count
       FROM student_profiles
       WHERE user_id = ?
       LIMIT 1`,
      [userId]
    );
    if (spRows[0]) {
      const sp = spRows[0];
      const arenaPoints = Number(sp.arena_points || 0);
      const todayYmd = new Date().toISOString().slice(0, 10);
      studentProfile = {
        ...sp,
        arena_points: arenaPoints,
        arena_wins: Number(sp.arena_wins || 0),
        arena_matches: Number(sp.arena_matches || 0),
        arena_rank: getArenaRankInfo(arenaPoints),
        class_name: sp.class_name ? String(sp.class_name) : null,
        academic_rank_label: sp.academic_rank_label ? String(sp.academic_rank_label) : null,
        academic_rank_verified: Boolean(sp.academic_rank_verified),
        achievements_json: parseAchievementsJson(sp.achievements_json),
        bio: sp.bio ? String(sp.bio) : null,
        privacy_settings_json: parsePrivacySettings(sp.privacy_settings_json, enrollmentMode),
        focus_mode: Boolean(sp.focus_mode),
        allow_friend_requests: sp.allow_friend_requests !== 0 && sp.allow_friend_requests !== false,
        coop_bonus_count_today:
          sp.coop_bonus_date === todayYmd ? Number(sp.coop_bonus_count || 0) : 0,
      };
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
              verification_step, verification_status, rating_avg, wallet_balance, bonus_points,
              active_mentor_plan_code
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
    province_id: baseUser.province_id !== null ? Number(baseUser.province_id) : null,
    province_name: baseUser.province_name ? String(baseUser.province_name) : null,
    district_id: baseUser.district_id !== null ? Number(baseUser.district_id) : null,
    district_name: baseUser.district_name ? String(baseUser.district_name) : null,
    school_id: baseUser.school_id !== null ? Number(baseUser.school_id) : null,
    school_name: resolvedSchoolName,
    school_level: baseUser.school_level ? String(baseUser.school_level) : null,
    enrollment_mode: enrollmentMode,
    school_verify_status: schoolVerifyStatus,
    class_name: studentProfile ? (studentProfile.class_name as string | null) : null,
    academic_rank_label: studentProfile
      ? (studentProfile.academic_rank_label as string | null)
      : null,
    academic_rank_verified: studentProfile
      ? Boolean(studentProfile.academic_rank_verified)
      : false,
    achievements_json: studentProfile ? studentProfile.achievements_json : [],
    bio: studentProfile ? (studentProfile.bio as string | null) : null,
    privacy_settings_json: studentProfile ? studentProfile.privacy_settings_json : null,
    focus_mode: studentProfile ? Boolean(studentProfile.focus_mode) : false,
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

    // Xử lý đăng ký 2 nhánh cho vai trò STUDENT (SCHOOL vs INDEPENDENT)
    let resolvedProvinceId: number | null = data.province_id ?? null;
    let resolvedDistrictId: number | null = null;
    let resolvedSchoolId: number | null = null;
    let resolvedSchoolName: string | null = data.school_name ? sanitizePlainText(data.school_name, 200) : null;
    let resolvedEnrollmentMode: 'SCHOOL' | 'INDEPENDENT' = 'INDEPENDENT';
    let resolvedVerifyStatus: 'UNVERIFIED' | 'PENDING' | 'VERIFIED' = 'UNVERIFIED';
    let resolvedClassName: string | null = null;
    let resolvedGradeLevel = data.grade_level ?? 10;

    if (data.role_code === 'STUDENT') {
      if (!data.grade_level || data.grade_level < 6 || data.grade_level > 12) {
        res.status(400).json({ error: 'Học sinh vui lòng chọn khối lớp từ 6 đến 12.' });
        return;
      }
      resolvedGradeLevel = data.grade_level;

      const joinCodeUpper = data.school_join_code ? data.school_join_code.trim().toUpperCase() : '';
      const mode: 'SCHOOL' | 'INDEPENDENT' =
        data.enrollment_mode ??
        (joinCodeUpper || data.school_id ? 'SCHOOL' : 'INDEPENDENT');

      if (mode === 'SCHOOL') {
        resolvedEnrollmentMode = 'SCHOOL';
        resolvedClassName = sanitizePlainText(data.class_name, 32);

        if (joinCodeUpper) {
          const [schRows] = await pool.query<RowDataPacket[]>(
            `SELECT id, province_id, district_id, name
             FROM schools
             WHERE UPPER(join_code) = ?
             LIMIT 1`,
            [joinCodeUpper]
          );
          if (schRows.length === 0) {
            res.status(400).json({
              error: 'Mã mời trường không chính xác. Vui lòng kiểm tra lại hoặc chọn trường từ danh sách.',
            });
            return;
          }
          resolvedSchoolId = Number(schRows[0].id);
          resolvedProvinceId = Number(schRows[0].province_id);
          resolvedDistrictId =
            schRows[0].district_id !== null ? Number(schRows[0].district_id) : null;
          resolvedSchoolName = String(schRows[0].name);
          resolvedVerifyStatus = 'VERIFIED';
        } else if (data.school_id) {
          const [schRows] = await pool.query<RowDataPacket[]>(
            `SELECT id, province_id, district_id, name
             FROM schools
             WHERE id = ?
             LIMIT 1`,
            [data.school_id]
          );
          if (schRows.length === 0) {
            res.status(400).json({ error: 'Trường học đã chọn không tồn tại trong danh mục.' });
            return;
          }
          resolvedSchoolId = Number(schRows[0].id);
          resolvedProvinceId = Number(schRows[0].province_id);
          resolvedDistrictId =
            schRows[0].district_id !== null ? Number(schRows[0].district_id) : null;
          resolvedSchoolName = String(schRows[0].name);
          resolvedVerifyStatus = 'PENDING';
        } else {
          res.status(400).json({
            error: 'Vui lòng nhập Mã mời trường hoặc chọn trường học trong danh sách.',
          });
          return;
        }
      } else {
        // Nhánh INDEPENDENT (Học sinh tự do theo Thành phố)
        if (!resolvedProvinceId) {
          res.status(400).json({
            error: 'Vui lòng chọn Tỉnh/Thành phố nơi bạn đang sinh sống & học tập.',
          });
          return;
        }
        const [provRows] = await pool.query<RowDataPacket[]>(
          `SELECT id FROM provinces WHERE id = ? LIMIT 1`,
          [resolvedProvinceId]
        );
        if (provRows.length === 0) {
          res.status(400).json({ error: 'Tỉnh/Thành phố đã chọn không hợp lệ.' });
          return;
        }
        resolvedEnrollmentMode = 'INDEPENDENT';
        resolvedDistrictId = null;
        resolvedSchoolId = null;
        resolvedSchoolName = null;
        resolvedClassName = null;
        resolvedVerifyStatus = 'UNVERIFIED';
      }
    }

    const passwordHash = await bcrypt.hash(data.password, 10);

    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [insertUserRes] = await conn.query<ResultSetHeader>(
      `INSERT INTO users
         (role_id, full_name, email, phone_encrypted, password_hash, school_name,
          province_id, district_id, school_id, enrollment_mode, school_verify_status, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE)`,
      [
        roleId,
        data.full_name,
        emailLower,
        encodePhoneDemo(data.phone),
        passwordHash,
        resolvedSchoolName,
        resolvedProvinceId,
        resolvedDistrictId,
        resolvedSchoolId,
        resolvedEnrollmentMode,
        resolvedVerifyStatus,
      ]
    );
    const newUserId = insertUserRes.insertId;

    if (data.role_code === 'STUDENT') {
      const initialPrivacy =
        resolvedEnrollmentMode === 'SCHOOL'
          ? DEFAULT_SCHOOL_PRIVACY
          : DEFAULT_INDEPENDENT_PRIVACY;

      await conn.query(
        `INSERT INTO student_profiles
           (user_id, grade_level, target_exam, xp_points, streak_days, avatar_json,
            class_name, privacy_settings_json, focus_mode)
         VALUES (?, ?, ?, 50, 1, ?, ?, ?, FALSE)`,
        [
          newUserId,
          resolvedGradeLevel,
          data.target_exam,
          JSON.stringify({ hair: 1, face: 3, outfit: 5, accessory: 7, frame: 10 }),
          resolvedClassName,
          JSON.stringify(initialPrivacy),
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
