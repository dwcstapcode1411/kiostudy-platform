import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { RowDataPacket } from 'mysql2/promise';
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
  parseAchievementsJson,
  parsePrivacySettings,
} from '../utils/privacy';
import { normalizeCanonicalEmail } from '../utils/emailGuard';
import { attachOtpAndGoogleAuthRoutes } from './authOAuth';

const router = Router();

const loginSchema = z.object({
  email: z.string().trim().email('Email không hợp lệ'),
  password: z.string().min(1, 'Vui lòng nhập mật khẩu'),
});

const linkStudentSchema = z.object({
  invite_code: z.string().trim().min(4, 'Mã liên kết không hợp lệ').max(32),
  relationship: z.string().trim().min(2).max(60).optional().default('Phụ huynh'),
});

export async function fetchFullUserProfile(userId: number) {
  const [userRows] = await pool.query<RowDataPacket[]>(
    `SELECT u.id, u.full_name, u.email, u.school_name, u.is_active, u.created_at,
            u.email_verified, u.avatar_url, u.auth_provider,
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
              achievements_json, bio, privacy_settings_json, focus_mode, focus_mode_until,
              TIMESTAMPDIFF(SECOND, NOW(), focus_mode_until) AS focus_seconds_remaining,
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
      let focusModeActive = Boolean(sp.focus_mode);
      let focusModeUntilIso: string | null = null;
      if (focusModeActive && sp.focus_mode_until) {
        const secRem =
          sp.focus_seconds_remaining !== null && sp.focus_seconds_remaining !== undefined
            ? Number(sp.focus_seconds_remaining)
            : null;
        if (secRem !== null && secRem <= 0) {
          focusModeActive = false;
          focusModeUntilIso = null;
          void pool.query(
            `UPDATE student_profiles SET focus_mode = FALSE, focus_mode_until = NULL WHERE user_id = ?`,
            [userId]
          );
        } else if (secRem !== null && secRem > 0) {
          focusModeUntilIso = new Date(Date.now() + secRem * 1000).toISOString();
        }
      }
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
        focus_mode: focusModeActive,
        focus_mode_until: focusModeUntilIso,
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
    focus_mode_until: studentProfile ? (studentProfile.focus_mode_until as string | null) : null,
    email_verified: baseUser.email_verified !== 0 && baseUser.email_verified !== false,
    avatar_url: baseUser.avatar_url ? String(baseUser.avatar_url) : null,
    auth_provider: String(baseUser.auth_provider || 'LOCAL'),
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

// Khóa đường tắt endpoint đăng ký cũ để buộc đi qua xác thực Email OTP 2 bước
router.post('/register', (_req: Request, res: Response): void => {
  res.status(400).json({
    code: 'EMAIL_VERIFICATION_REQUIRED',
    error: 'Hệ thống yêu cầu xác thực mã OTP qua email trước khi tạo tài khoản.',
  });
});

// Gắn toàn bộ route Đăng ký OTP 2 bước, Quên mật khẩu OTP & Google OAuth 2.0
attachOtpAndGoogleAuthRoutes(router, fetchFullUserProfile);

router.post('/login', async (req: Request, res: Response): Promise<void> => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Thông tin đăng nhập không hợp lệ.',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  const emailLower = parsed.data.email.trim().toLowerCase();
  const canonicalEmail = normalizeCanonicalEmail(emailLower);

  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT u.id, u.email, u.password_hash, u.is_active, u.auth_provider, r.code AS role_code
       FROM users u
       INNER JOIN roles r ON r.id = u.role_id
       WHERE u.canonical_email = ? OR u.email = ?
       LIMIT 1`,
      [canonicalEmail, emailLower]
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

    if (!userRecord.password_hash || !String(userRecord.password_hash).trim()) {
      res.status(400).json({
        code: 'GOOGLE_ONLY_ACCOUNT',
        error:
          "Tài khoản này được tạo bằng Google. Vui lòng bấm 'Tiếp tục với Google' hoặc dùng 'Quên mật khẩu' để thiết lập mật khẩu.",
      });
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
