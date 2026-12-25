import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../config/db';
import { getJwtSecret, RoleCode, signAuthToken, writeAuditLog } from '../middleware/auth';
import {
  generateSecureOtp,
  hashOtp,
  isDisposableEmail,
  normalizeCanonicalEmail,
  verifyTurnstileIfConfigured,
} from '../utils/emailGuard';
import { sendOtpEmail } from '../utils/mailer';
import { sendNotification } from '../utils/notify';
import {
  DEFAULT_INDEPENDENT_PRIVACY,
  DEFAULT_SCHOOL_PRIVACY,
  sanitizePlainText,
} from '../utils/privacy';

export interface CreateUserProfileData {
  full_name: string;
  email: string;
  canonical_email: string;
  password_hash: string | null;
  role_code: 'STUDENT' | 'PARENT' | 'MENTOR';
  auth_provider: 'LOCAL' | 'GOOGLE' | 'BOTH';
  avatar_url?: string | null;
  phone_encrypted?: string | null;
  grade_level?: number;
  target_exam?: 'MIDTERM' | 'FINAL' | 'GRADE10' | 'THPTQG' | 'HSG';
  mentor_type?: 'HSG' | 'UNIVERSITY_STUDENT' | 'TEACHER';
  invite_code?: string | null;
  province_id?: number | null;
  district_id?: number | null;
  school_id?: number | null;
  school_name?: string | null;
  enrollment_mode?: 'SCHOOL' | 'INDEPENDENT';
  school_verify_status?: 'UNVERIFIED' | 'PENDING' | 'VERIFIED';
  class_name?: string | null;
}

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

function extractClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  const first = Array.isArray(xff) ? xff[0] : xff?.split(',')[0];
  return (first || req.ip || 'unknown').trim().slice(0, 64);
}

/**
 * Helper dùng chung để tạo tài khoản + hồ sơ theo vai trò trong 1 MySQL Transaction.
 * Chỉ cho phép vai trò công khai: STUDENT, PARENT, MENTOR.
 */
export async function createUserWithRoleProfile(
  conn: PoolConnection,
  data: CreateUserProfileData
): Promise<{ userId: number; roleCode: 'STUDENT' | 'PARENT' | 'MENTOR' }> {
  const allowedRoles: Array<'STUDENT' | 'PARENT' | 'MENTOR'> = ['STUDENT', 'PARENT', 'MENTOR'];
  if (!allowedRoles.includes(data.role_code)) {
    throw new Error('Vai trò đăng ký không được phép.');
  }

  const [roleRows] = await conn.query<RowDataPacket[]>(
    'SELECT id FROM roles WHERE code = ? LIMIT 1',
    [data.role_code]
  );
  if (roleRows.length === 0) {
    throw new Error('Vai trò không tồn tại trong hệ thống.');
  }
  const roleId = Number(roleRows[0].id);

  const enrollmentMode: 'SCHOOL' | 'INDEPENDENT' =
    data.enrollment_mode === 'SCHOOL' ? 'SCHOOL' : 'INDEPENDENT';
  const schoolVerifyStatus: 'UNVERIFIED' | 'PENDING' | 'VERIFIED' =
    data.school_verify_status || 'UNVERIFIED';

  const [insertUserRes] = await conn.query<ResultSetHeader>(
    `INSERT INTO users
       (role_id, full_name, email, canonical_email, email_verified, avatar_url, auth_provider,
        phone_encrypted, password_hash, school_name, province_id, district_id, school_id,
        enrollment_mode, school_verify_status, is_active)
     VALUES (?, ?, ?, ?, TRUE, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE)`,
    [
      roleId,
      data.full_name,
      data.email,
      data.canonical_email,
      data.avatar_url ?? null,
      data.auth_provider,
      data.phone_encrypted ?? null,
      data.password_hash,
      data.school_name ?? null,
      data.province_id ?? null,
      data.district_id ?? null,
      data.school_id ?? null,
      enrollmentMode,
      schoolVerifyStatus,
    ]
  );
  const newUserId = insertUserRes.insertId;

  if (data.role_code === 'STUDENT') {
    const initialPrivacy =
      enrollmentMode === 'SCHOOL' ? DEFAULT_SCHOOL_PRIVACY : DEFAULT_INDEPENDENT_PRIVACY;
    const gradeLevel = Math.min(12, Math.max(6, Number(data.grade_level || 10)));

    await conn.query(
      `INSERT INTO student_profiles
         (user_id, grade_level, target_exam, xp_points, streak_days, avatar_json,
          class_name, privacy_settings_json, focus_mode)
       VALUES (?, ?, ?, 50, 1, ?, ?, ?, FALSE)`,
      [
        newUserId,
        gradeLevel,
        data.target_exam || 'FINAL',
        JSON.stringify({ hair: 1, face: 3, outfit: 5, accessory: 7, frame: 10 }),
        data.class_name ?? null,
        JSON.stringify(initialPrivacy),
      ]
    );

    // Tự động cấp sẵn các vật phẩm Avatar miễn phí (unlock_xp = 0) vào kho đồ
    await conn.query(
      `INSERT IGNORE INTO student_avatar_inventory (user_id, avatar_item_id, xp_spent)
       SELECT ?, id, 0 FROM avatar_items WHERE unlock_xp = 0`,
      [newUserId]
    );

    const inviteCode = generateInviteCode('PH');
    await conn.query(
      `INSERT INTO parent_student_links (parent_id, student_id, invite_code, relationship, status)
       VALUES (NULL, ?, ?, 'Phụ huynh', 'PENDING')`,
      [newUserId, inviteCode]
    );
  } else if (data.role_code === 'MENTOR') {
    await conn.query(
      `INSERT INTO mentor_profiles
         (user_id, mentor_type, bio, subjects_json, hourly_rate, verification_step, verification_status, active_mentor_plan_code)
       VALUES (?, ?, ?, ?, 150000.00, 0, 'DRAFT', 'MENTOR_FREE')`,
      [
        newUserId,
        data.mentor_type || 'UNIVERSITY_STUDENT',
        'Cố vấn học tập mới trên nền tảng KIOSTUDY.',
        JSON.stringify(['TOAN']),
      ]
    );
  } else if (data.role_code === 'PARENT' && data.invite_code) {
    const normalizedCode = data.invite_code.trim().toUpperCase();
    await conn.query(
      `UPDATE parent_student_links
       SET parent_id = ?, status = 'LINKED', linked_at = NOW()
       WHERE invite_code = ? AND parent_id IS NULL`,
      [newUserId, normalizedCode]
    );
  }

  // Gán gói dùng thử FREE mặc định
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

  return { userId: newUserId, roleCode: data.role_code };
}

/**
 * Kiểm tra 3 tầng chống spam OTP trên bảng email_otps:
 * 1) Cooldown 60 giây cho cùng canonical_email
 * 2) Tối đa 5 lần / canonical_email / giờ
 * 3) Tối đa 15 lần / IP / giờ
 */
async function checkOtpRateLimits(
  canonicalEmail: string,
  ipAddress: string
): Promise<{ ok: true } | { ok: false; code: 'OTP_COOLDOWN' | 'OTP_RATE_LIMIT'; retryAfter?: number; error: string }> {
  const [lastRows] = await pool.query<RowDataPacket[]>(
    `SELECT TIMESTAMPDIFF(SECOND, created_at, NOW()) AS elapsed_sec
     FROM email_otps
     WHERE canonical_email = ?
     ORDER BY created_at DESC, id DESC
     LIMIT 1`,
    [canonicalEmail]
  );

  if (lastRows.length > 0) {
    const elapsed = Number(lastRows[0].elapsed_sec ?? 999);
    if (elapsed >= 0 && elapsed < 60) {
      const retryAfter = Math.max(1, 60 - elapsed);
      return {
        ok: false,
        code: 'OTP_COOLDOWN',
        retryAfter,
        error: `Vui lòng chờ ${retryAfter} giây trước khi yêu cầu gửi lại mã OTP.`,
      };
    }
  }

  const [emailHourRows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS cnt
     FROM email_otps
     WHERE canonical_email = ? AND created_at >= DATE_SUB(NOW(), INTERVAL 1 HOUR)`,
    [canonicalEmail]
  );
  if (Number(emailHourRows[0]?.cnt || 0) >= 5) {
    return {
      ok: false,
      code: 'OTP_RATE_LIMIT',
      error: 'Email này đã yêu cầu mã OTP quá 5 lần trong 1 giờ. Vui lòng thử lại sau.',
    };
  }

  if (ipAddress && ipAddress !== 'unknown') {
    const [ipHourRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt
       FROM email_otps
       WHERE ip_address = ? AND created_at >= DATE_SUB(NOW(), INTERVAL 1 HOUR)`,
      [ipAddress]
    );
    if (Number(ipHourRows[0]?.cnt || 0) >= 15) {
      return {
        ok: false,
        code: 'OTP_RATE_LIMIT',
        error: 'Địa chỉ mạng của bạn đã gửi quá nhiều yêu cầu OTP trong 1 giờ. Vui lòng thử lại sau.',
      };
    }
  }

  return { ok: true };
}

/**
 * Chuẩn hóa thông tin trường/tỉnh của Học sinh khi đăng ký (OTP hoặc Google Onboarding).
 */
async function resolveStudentLocationPayload(input: {
  role_code: 'STUDENT' | 'PARENT' | 'MENTOR';
  grade_level?: number;
  province_id?: number | null;
  district_id?: number | null;
  school_id?: number | null;
  school_join_code?: string | null;
  school_name?: string | null;
  class_name?: string | null;
  enrollment_mode?: 'SCHOOL' | 'INDEPENDENT';
}): Promise<
  | {
      ok: true;
      grade_level: number;
      province_id: number | null;
      district_id: number | null;
      school_id: number | null;
      school_name: string | null;
      enrollment_mode: 'SCHOOL' | 'INDEPENDENT';
      school_verify_status: 'UNVERIFIED' | 'PENDING' | 'VERIFIED';
      class_name: string | null;
    }
  | { ok: false; error: string }
> {
  if (input.role_code !== 'STUDENT') {
    return {
      ok: true,
      grade_level: 10,
      province_id: input.province_id ?? null,
      district_id: null,
      school_id: null,
      school_name: input.school_name ? sanitizePlainText(input.school_name, 200) : null,
      enrollment_mode: 'INDEPENDENT',
      school_verify_status: 'UNVERIFIED',
      class_name: null,
    };
  }

  const gradeLevel = input.grade_level ?? 10;
  if (gradeLevel < 6 || gradeLevel > 12) {
    return { ok: false, error: 'Học sinh vui lòng chọn khối lớp từ 6 đến 12.' };
  }

  const joinCodeUpper = input.school_join_code ? input.school_join_code.trim().toUpperCase() : '';
  const mode: 'SCHOOL' | 'INDEPENDENT' =
    input.enrollment_mode ?? (joinCodeUpper || input.school_id ? 'SCHOOL' : 'INDEPENDENT');

  if (mode === 'SCHOOL') {
    const className = sanitizePlainText(input.class_name, 32);
    if (joinCodeUpper) {
      const [schRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, province_id, district_id, name FROM schools WHERE UPPER(join_code) = ? LIMIT 1`,
        [joinCodeUpper]
      );
      if (schRows.length === 0) {
        return {
          ok: false,
          error: 'Mã mời trường không chính xác. Vui lòng kiểm tra lại hoặc chọn trường từ danh sách.',
        };
      }
      return {
        ok: true,
        grade_level: gradeLevel,
        province_id: Number(schRows[0].province_id),
        district_id: schRows[0].district_id !== null ? Number(schRows[0].district_id) : null,
        school_id: Number(schRows[0].id),
        school_name: String(schRows[0].name),
        enrollment_mode: 'SCHOOL',
        school_verify_status: 'VERIFIED',
        class_name: className,
      };
    }

    if (input.school_id) {
      const [schRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, province_id, district_id, name FROM schools WHERE id = ? LIMIT 1`,
        [input.school_id]
      );
      if (schRows.length === 0) {
        return { ok: false, error: 'Trường học đã chọn không tồn tại trong danh mục.' };
      }
      return {
        ok: true,
        grade_level: gradeLevel,
        province_id: Number(schRows[0].province_id),
        district_id: schRows[0].district_id !== null ? Number(schRows[0].district_id) : null,
        school_id: Number(schRows[0].id),
        school_name: String(schRows[0].name),
        enrollment_mode: 'SCHOOL',
        school_verify_status: 'PENDING',
        class_name: className,
      };
    }

    // Fallback: nếu không gửi trường khi chọn nhanh (VD onboarding đơn giản) -> tự động dùng INDEPENDENT theo tỉnh mặc định
  }

  let provinceId: number | null = input.province_id ?? null;
  if (provinceId) {
    const [provRows] = await pool.query<RowDataPacket[]>(
      `SELECT id FROM provinces WHERE id = ? LIMIT 1`,
      [provinceId]
    );
    if (provRows.length === 0) {
      return { ok: false, error: 'Tỉnh/Thành phố đã chọn không hợp lệ.' };
    }
  } else {
    const [defaultProv] = await pool.query<RowDataPacket[]>(
      `SELECT id FROM provinces ORDER BY FIELD(code, 'HN', 'HCM') DESC, id ASC LIMIT 1`
    );
    provinceId = defaultProv[0] ? Number(defaultProv[0].id) : null;
  }

  return {
    ok: true,
    grade_level: gradeLevel,
    province_id: provinceId,
    district_id: null,
    school_id: null,
    school_name: null,
    enrollment_mode: 'INDEPENDENT',
    school_verify_status: 'UNVERIFIED',
    class_name: null,
  };
}

function getAllowedFrontendOrigins(): string[] {
  const set = new Set<string>([
    'https://kiostudy.vercel.app',
    'http://localhost:3001',
    'http://localhost:3000',
  ]);
  const envFrontend = process.env.FRONTEND_URL?.trim();
  if (envFrontend) set.add(envFrontend.replace(/\/+$/, ''));
  const corsRaw = process.env.CORS_ORIGIN?.trim();
  if (corsRaw) {
    for (const part of corsRaw.split(',')) {
      const cleaned = part.trim().replace(/\/+$/, '');
      if (cleaned.startsWith('http://') || cleaned.startsWith('https://')) {
        set.add(cleaned);
      }
    }
  }
  return Array.from(set);
}

function resolveSafeRedirectPath(raw?: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/auth')) {
    return null;
  }
  return trimmed.slice(0, 200);
}

const requestRegisterOtpSchema = z.object({
  full_name: z.string().trim().min(2, 'Họ tên phải có ít nhất 2 ký tự').max(150),
  email: z.string().trim().email('Email không đúng định dạng').max(191),
  password: z.string().min(8, 'Mật khẩu cần tối thiểu 8 ký tự').max(100),
  role: z.enum(['STUDENT', 'PARENT', 'MENTOR']).optional(),
  role_code: z.enum(['STUDENT', 'PARENT', 'MENTOR']).optional(),
  grade_level: z.coerce.number().int().min(6).max(12).optional(),
  school_name: z.string().trim().max(200).optional().nullable(),
  phone: z.string().trim().max(30).optional().nullable(),
  province_id: z.coerce.number().int().positive().optional().nullable(),
  district_id: z.coerce.number().int().positive().optional().nullable(),
  school_id: z.coerce.number().int().positive().optional().nullable(),
  school_join_code: z.string().trim().max(32).optional().nullable(),
  class_name: z.string().trim().max(32).optional().nullable(),
  enrollment_mode: z.enum(['SCHOOL', 'INDEPENDENT']).optional(),
  target_exam: z.enum(['MIDTERM', 'FINAL', 'GRADE10', 'THPTQG', 'HSG']).optional().default('FINAL'),
  mentor_type: z
    .enum(['HSG', 'UNIVERSITY_STUDENT', 'TEACHER'])
    .optional()
    .default('UNIVERSITY_STUDENT'),
  invite_code: z.string().trim().max(32).optional().nullable(),
  website_hp: z.string().optional().nullable(),
  turnstile_token: z.string().optional().nullable(),
});

const verifyRegisterOtpSchema = z.object({
  email: z.string().trim().email('Email không hợp lệ').max(191),
  otp: z.string().trim().regex(/^\d{6}$/, 'Mã OTP phải gồm đúng 6 chữ số.'),
});

const forgotRequestSchema = z.object({
  email: z.string().trim().email('Email không đúng định dạng').max(191),
  website_hp: z.string().optional().nullable(),
  turnstile_token: z.string().optional().nullable(),
});

const forgotVerifyResetSchema = z.object({
  email: z.string().trim().email('Email không đúng định dạng').max(191),
  otp: z.string().trim().regex(/^\d{6}$/, 'Mã OTP phải gồm đúng 6 chữ số.'),
  new_password: z.string().min(8, 'Mật khẩu mới cần tối thiểu 8 ký tự').max(100),
});

const googleCallbackSchema = z.object({
  code: z.string().trim().min(5, 'Thiếu mã xác thực Google'),
  state: z.string().trim().min(10, 'Thiếu mã phiên bảo mật state'),
});

const googleOnboardingSchema = z.object({
  onboarding_token: z.string().trim().min(10),
  full_name: z.string().trim().min(2, 'Họ tên phải có ít nhất 2 ký tự').max(150),
  role: z.enum(['STUDENT', 'PARENT', 'MENTOR']).optional(),
  role_code: z.enum(['STUDENT', 'PARENT', 'MENTOR']).optional(),
  grade_level: z.coerce.number().int().min(6).max(12).optional(),
  province_id: z.coerce.number().int().positive().optional().nullable(),
  district_id: z.coerce.number().int().positive().optional().nullable(),
  school_id: z.coerce.number().int().positive().optional().nullable(),
  school_join_code: z.string().trim().max(32).optional().nullable(),
  class_name: z.string().trim().max(32).optional().nullable(),
  enrollment_mode: z.enum(['SCHOOL', 'INDEPENDENT']).optional(),
});

export function attachOtpAndGoogleAuthRoutes(
  router: Router,
  fetchFullUserProfile: (userId: number) => Promise<Record<string, unknown> | null>
): void {
  // =========================================================================
  // 1. ĐĂNG KÝ TÀI KHOẢN 2 BƯỚC XÁC THỰC EMAIL OTP (BREVO HTTP API)
  // =========================================================================
  router.post('/register/request-otp', async (req: Request, res: Response): Promise<void> => {
    const parsed = requestRegisterOtpSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Thông tin đăng ký chưa hợp lệ. Vui lòng kiểm tra lại.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const d = parsed.data;
    const ip = extractClientIp(req);

    // Lớp bảo vệ 1: Honeypot
    if (d.website_hp && d.website_hp.trim().length > 0) {
      res.status(400).json({
        code: 'BOT_DETECTED',
        error: 'Yêu cầu không hợp lệ.',
      });
      return;
    }

    // Lớp bảo vệ 2: Cloudflare Turnstile (tùy chọn khi có key)
    const turnstileCheck = await verifyTurnstileIfConfigured(d.turnstile_token, ip);
    if (!turnstileCheck.ok) {
      res.status(400).json({ code: 'TURNSTILE_FAILED', error: turnstileCheck.error });
      return;
    }

    const emailLower = d.email.trim().toLowerCase();
    const canonicalEmail = normalizeCanonicalEmail(emailLower);

    // Lớp bảo vệ 3: Chặn email dùng 1 lần / email rác
    if (isDisposableEmail(emailLower)) {
      res.status(400).json({
        code: 'DISPOSABLE_EMAIL',
        error: 'KIOSTUDY không hỗ trợ email tạm thời/email dùng 1 lần. Vui lòng dùng Gmail hoặc email cá nhân thật.',
      });
      return;
    }

    try {
      // Kiểm tra trùng canonical_email (khóa cứng 1 Gmail = 1 tài khoản)
      const [existing] = await pool.query<RowDataPacket[]>(
        `SELECT id FROM users WHERE canonical_email = ? OR email = ? LIMIT 1`,
        [canonicalEmail, emailLower]
      );
      if (existing.length > 0) {
        res.status(409).json({
          code: 'EMAIL_EXISTS',
          error: 'Email này đã được đăng ký tài khoản KIOSTUDY. Vui lòng đăng nhập hoặc dùng Quên mật khẩu.',
        });
        return;
      }

      // Lớp bảo vệ 4: Giới hạn chống spam OTP (60s cooldown, 5/email/h, 15/IP/h)
      const rateCheck = await checkOtpRateLimits(canonicalEmail, ip);
      if (!rateCheck.ok) {
        res.status(429).json({
          code: rateCheck.code,
          retry_after_seconds: rateCheck.retryAfter,
          error: rateCheck.error,
        });
        return;
      }

      const roleCode = d.role || d.role_code || 'STUDENT';
      const locRes = await resolveStudentLocationPayload({
        role_code: roleCode,
        grade_level: d.grade_level,
        province_id: d.province_id,
        district_id: d.district_id,
        school_id: d.school_id,
        school_join_code: d.school_join_code,
        school_name: d.school_name,
        class_name: d.class_name,
        enrollment_mode: d.enrollment_mode,
      });
      if (!locRes.ok) {
        res.status(400).json({ error: locRes.error });
        return;
      }

      const passwordHash = await bcrypt.hash(d.password, 10);
      const otp = generateSecureOtp();
      const otpHash = hashOtp(otp, canonicalEmail, 'REGISTER');

      const pendingPayload = {
        full_name: d.full_name,
        password_hash: passwordHash,
        role_code: roleCode,
        phone_encrypted: encodePhoneDemo(d.phone),
        grade_level: locRes.grade_level,
        target_exam: d.target_exam,
        mentor_type: d.mentor_type,
        invite_code: d.invite_code ?? null,
        province_id: locRes.province_id,
        district_id: locRes.district_id,
        school_id: locRes.school_id,
        school_name: locRes.school_name,
        enrollment_mode: locRes.enrollment_mode,
        school_verify_status: locRes.school_verify_status,
        class_name: locRes.class_name,
      };

      // Vô hiệu hóa mã REGISTER cũ chưa dùng
      await pool.query(
        `UPDATE email_otps
         SET used_at = NOW()
         WHERE canonical_email = ? AND purpose = 'REGISTER' AND used_at IS NULL`,
        [canonicalEmail]
      );

      const [otpIns] = await pool.query<ResultSetHeader>(
        `INSERT INTO email_otps
           (email, canonical_email, purpose, otp_hash, payload_json, attempts, ip_address, expires_at)
         VALUES (?, ?, 'REGISTER', ?, ?, 0, ?, DATE_ADD(NOW(), INTERVAL 10 MINUTE))`,
        [emailLower, canonicalEmail, otpHash, JSON.stringify(pendingPayload), ip]
      );

      try {
        await sendOtpEmail({
          toEmail: emailLower,
          toName: d.full_name,
          otp,
          purpose: 'REGISTER',
        });
      } catch (mailErr) {
        // Nếu gửi mail lỗi -> xóa dòng OTP để người dùng không bị kẹt cooldown 60s
        await pool.query(`DELETE FROM email_otps WHERE id = ?`, [otpIns.insertId]);
        throw mailErr;
      }

      res.status(200).json({
        message: `Mã xác thực 6 số đã được gửi tới ${emailLower}. Mã có hiệu lực trong 10 phút.`,
        email: emailLower,
        expires_in_seconds: 600,
        cooldown_seconds: 60,
        ...(process.env.MAIL_DRY_RUN === 'true' && process.env.NODE_ENV !== 'production'
          ? { debug_otp: otp }
          : {}),
      });
    } catch (error) {
      console.error('[auth/register/request-otp] Error:', error);
      res.status(500).json({
        error:
          error instanceof Error && error.message.includes('Brevo')
            ? 'Không thể gửi email xác thực lúc này. Vui lòng thử lại sau ít phút.'
            : 'Không thể khởi tạo mã xác thực đăng ký lúc này.',
      });
    }
  });

  router.post('/register/verify-otp', async (req: Request, res: Response): Promise<void> => {
    const parsed = verifyRegisterOtpSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Vui lòng nhập đầy đủ Email và mã OTP gồm 6 chữ số.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const emailLower = parsed.data.email.trim().toLowerCase();
    const canonicalEmail = normalizeCanonicalEmail(emailLower);
    const submittedHash = hashOtp(parsed.data.otp, canonicalEmail, 'REGISTER');

    let conn: PoolConnection | null = null;
    try {
      const [otpRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, email, otp_hash, payload_json, attempts
         FROM email_otps
         WHERE canonical_email = ?
           AND purpose = 'REGISTER'
           AND used_at IS NULL
           AND expires_at > NOW()
         ORDER BY id DESC
         LIMIT 1`,
        [canonicalEmail]
      );

      if (otpRows.length === 0) {
        res.status(400).json({
          code: 'OTP_EXPIRED',
          error: 'Mã OTP không tồn tại hoặc đã hết hạn 10 phút. Vui lòng bấm gửi lại mã mới.',
        });
        return;
      }

      const otpRow = otpRows[0];
      if (String(otpRow.otp_hash) !== submittedHash) {
        const nextAttempts = Number(otpRow.attempts || 0) + 1;
        if (nextAttempts >= 5) {
          await pool.query(
            `UPDATE email_otps SET attempts = ?, used_at = NOW() WHERE id = ?`,
            [nextAttempts, Number(otpRow.id)]
          );
          res.status(400).json({
            code: 'OTP_LOCKED',
            remaining_attempts: 0,
            error: 'Bạn đã nhập sai mã OTP 5 lần. Mã hiện tại đã bị hủy — vui lòng yêu cầu gửi mã mới.',
          });
          return;
        }
        await pool.query(`UPDATE email_otps SET attempts = ? WHERE id = ?`, [
          nextAttempts,
          Number(otpRow.id),
        ]);
        res.status(400).json({
          code: 'INVALID_OTP',
          remaining_attempts: 5 - nextAttempts,
          error: `Mã OTP chưa chính xác. Bạn còn ${5 - nextAttempts} lượt thử.`,
        });
        return;
      }

      const payload =
        typeof otpRow.payload_json === 'string'
          ? (JSON.parse(otpRow.payload_json) as Record<string, unknown>)
          : ((otpRow.payload_json || {}) as Record<string, unknown>);

      conn = await pool.getConnection();
      await conn.beginTransaction();

      // Khóa dòng OTP để chống double-submit đồng thời
      const [lockedOtp] = await conn.query<RowDataPacket[]>(
        `SELECT id, used_at FROM email_otps WHERE id = ? FOR UPDATE`,
        [Number(otpRow.id)]
      );
      if (lockedOtp.length === 0 || lockedOtp[0].used_at !== null) {
        await conn.rollback();
        res.status(400).json({ code: 'OTP_USED', error: 'Mã OTP này đã được sử dụng.' });
        return;
      }

      const [dupUsers] = await conn.query<RowDataPacket[]>(
        `SELECT id FROM users WHERE canonical_email = ? OR email = ? LIMIT 1 FOR UPDATE`,
        [canonicalEmail, emailLower]
      );
      if (dupUsers.length > 0) {
        await conn.rollback();
        res.status(409).json({
          code: 'EMAIL_EXISTS',
          error: 'Email này đã được đăng ký tài khoản KIOSTUDY.',
        });
        return;
      }

      await conn.query(`UPDATE email_otps SET used_at = NOW() WHERE id = ?`, [Number(otpRow.id)]);

      const roleCode = (['STUDENT', 'PARENT', 'MENTOR'].includes(String(payload.role_code))
        ? String(payload.role_code)
        : 'STUDENT') as 'STUDENT' | 'PARENT' | 'MENTOR';

      const created = await createUserWithRoleProfile(conn, {
        full_name: String(payload.full_name || 'Thành viên KIOSTUDY'),
        email: String(otpRow.email || emailLower),
        canonical_email: canonicalEmail,
        password_hash: payload.password_hash ? String(payload.password_hash) : null,
        role_code: roleCode,
        auth_provider: 'LOCAL',
        phone_encrypted: payload.phone_encrypted ? String(payload.phone_encrypted) : null,
        grade_level: payload.grade_level ? Number(payload.grade_level) : 10,
        target_exam: (payload.target_exam as CreateUserProfileData['target_exam']) || 'FINAL',
        mentor_type: (payload.mentor_type as CreateUserProfileData['mentor_type']) || 'UNIVERSITY_STUDENT',
        invite_code: payload.invite_code ? String(payload.invite_code) : null,
        province_id: payload.province_id !== undefined && payload.province_id !== null ? Number(payload.province_id) : null,
        district_id: payload.district_id !== undefined && payload.district_id !== null ? Number(payload.district_id) : null,
        school_id: payload.school_id !== undefined && payload.school_id !== null ? Number(payload.school_id) : null,
        school_name: payload.school_name ? String(payload.school_name) : null,
        enrollment_mode: payload.enrollment_mode === 'SCHOOL' ? 'SCHOOL' : 'INDEPENDENT',
        school_verify_status: (['UNVERIFIED', 'PENDING', 'VERIFIED'].includes(
          String(payload.school_verify_status)
        )
          ? String(payload.school_verify_status)
          : 'UNVERIFIED') as 'UNVERIFIED' | 'PENDING' | 'VERIFIED',
        class_name: payload.class_name ? String(payload.class_name) : null,
      });

      await conn.commit();
      conn.release();
      conn = null;

      await writeAuditLog({
        userId: created.userId,
        action: 'USER_REGISTER_EMAIL_OTP',
        targetTable: 'users',
        targetId: created.userId,
        newValue: { email: emailLower, canonical_email: canonicalEmail, role: created.roleCode },
      });

      void sendNotification({
        userId: created.userId,
        type: 'SYSTEM',
        title: 'Chào mừng bạn đến với KIOSTUDY!',
        body: 'Email của bạn đã được xác thực thành công. Chúc bạn có những giờ học tập thật hiệu quả!',
        linkUrl: created.roleCode === 'STUDENT' ? '/student' : created.roleCode === 'MENTOR' ? '/mentor-portal' : '/parent',
      });

      const userProfile = await fetchFullUserProfile(created.userId);
      const token = signAuthToken({
        sub: created.userId,
        email: emailLower,
        role: created.roleCode,
      });

      res.status(201).json({
        message: 'Xác thực email và tạo tài khoản KIOSTUDY thành công!',
        token,
        user: userProfile,
      });
    } catch (error) {
      if (conn) {
        await conn.rollback();
        conn.release();
      }
      console.error('[auth/register/verify-otp] Error:', error);
      res.status(500).json({ error: 'Không thể hoàn tất xác thực tài khoản lúc này.' });
    }
  });

  // =========================================================================
  // 2. KHÔI PHỤC MẬT KHẨU BẰNG MÃ OTP EMAIL (ANTI-ENUMERATION)
  // =========================================================================
  router.post('/forgot-password/request-otp', async (req: Request, res: Response): Promise<void> => {
    const parsed = forgotRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Vui lòng nhập địa chỉ email hợp lệ.' });
      return;
    }

    const d = parsed.data;
    const ip = extractClientIp(req);

    if (d.website_hp && d.website_hp.trim().length > 0) {
      res.status(400).json({ code: 'BOT_DETECTED', error: 'Yêu cầu không hợp lệ.' });
      return;
    }

    const turnstileCheck = await verifyTurnstileIfConfigured(d.turnstile_token, ip);
    if (!turnstileCheck.ok) {
      res.status(400).json({ code: 'TURNSTILE_FAILED', error: turnstileCheck.error });
      return;
    }

    const emailLower = d.email.trim().toLowerCase();
    const canonicalEmail = normalizeCanonicalEmail(emailLower);

    try {
      const rateCheck = await checkOtpRateLimits(canonicalEmail, ip);
      if (!rateCheck.ok) {
        res.status(429).json({
          code: rateCheck.code,
          retry_after_seconds: rateCheck.retryAfter,
          error: rateCheck.error,
        });
        return;
      }

      const [userRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, full_name, email, is_active
         FROM users
         WHERE canonical_email = ? OR email = ?
         LIMIT 1`,
        [canonicalEmail, emailLower]
      );

      let debugOtp: string | undefined;

      if (userRows.length > 0 && Boolean(userRows[0].is_active)) {
        const userRow = userRows[0];
        const otp = generateSecureOtp();
        const otpHash = hashOtp(otp, canonicalEmail, 'RESET_PASSWORD');

        await pool.query(
          `UPDATE email_otps
           SET used_at = NOW()
           WHERE canonical_email = ? AND purpose = 'RESET_PASSWORD' AND used_at IS NULL`,
          [canonicalEmail]
        );

        const [otpIns] = await pool.query<ResultSetHeader>(
          `INSERT INTO email_otps
             (email, canonical_email, purpose, otp_hash, payload_json, attempts, ip_address, expires_at)
           VALUES (?, ?, 'RESET_PASSWORD', ?, NULL, 0, ?, DATE_ADD(NOW(), INTERVAL 10 MINUTE))`,
          [String(userRow.email), canonicalEmail, otpHash, ip]
        );

        try {
          await sendOtpEmail({
            toEmail: String(userRow.email),
            toName: String(userRow.full_name || 'bạn'),
            otp,
            purpose: 'RESET_PASSWORD',
          });
          if (process.env.MAIL_DRY_RUN === 'true' && process.env.NODE_ENV !== 'production') {
            debugOtp = otp;
          }
        } catch (mailErr) {
          await pool.query(`DELETE FROM email_otps WHERE id = ?`, [otpIns.insertId]);
          throw mailErr;
        }
      }

      // Chống dò tài khoản (Anti-enumeration): luôn trả 200 với thông báo chung
      res.status(200).json({
        message:
          'Nếu email đã đăng ký trên KIOSTUDY, mã xác thực 6 số đã được gửi tới hộp thư của bạn.',
        cooldown_seconds: 60,
        ...(debugOtp ? { debug_otp: debugOtp } : {}),
      });
    } catch (error) {
      console.error('[auth/forgot-password/request-otp] Error:', error);
      res.status(500).json({ error: 'Không thể gửi mã khôi phục mật khẩu lúc này.' });
    }
  });

  router.post('/forgot-password/verify-reset', async (req: Request, res: Response): Promise<void> => {
    const parsed = forgotVerifyResetSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Thông tin đặt lại mật khẩu không hợp lệ (mật khẩu mới cần tối thiểu 8 ký tự).',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const emailLower = parsed.data.email.trim().toLowerCase();
    const canonicalEmail = normalizeCanonicalEmail(emailLower);
    const submittedHash = hashOtp(parsed.data.otp, canonicalEmail, 'RESET_PASSWORD');

    let conn: PoolConnection | null = null;
    try {
      const [otpRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, otp_hash, attempts
         FROM email_otps
         WHERE canonical_email = ?
           AND purpose = 'RESET_PASSWORD'
           AND used_at IS NULL
           AND expires_at > NOW()
         ORDER BY id DESC
         LIMIT 1`,
        [canonicalEmail]
      );

      if (otpRows.length === 0) {
        res.status(400).json({
          code: 'OTP_EXPIRED',
          error: 'Mã xác thực không hợp lệ hoặc đã hết hạn. Vui lòng yêu cầu mã mới.',
        });
        return;
      }

      const otpRow = otpRows[0];
      if (String(otpRow.otp_hash) !== submittedHash) {
        const nextAttempts = Number(otpRow.attempts || 0) + 1;
        if (nextAttempts >= 5) {
          await pool.query(
            `UPDATE email_otps SET attempts = ?, used_at = NOW() WHERE id = ?`,
            [nextAttempts, Number(otpRow.id)]
          );
          res.status(400).json({
            code: 'OTP_LOCKED',
            remaining_attempts: 0,
            error: 'Bạn đã nhập sai mã OTP 5 lần. Mã đã bị hủy, vui lòng yêu cầu mã mới.',
          });
          return;
        }
        await pool.query(`UPDATE email_otps SET attempts = ? WHERE id = ?`, [
          nextAttempts,
          Number(otpRow.id),
        ]);
        res.status(400).json({
          code: 'INVALID_OTP',
          remaining_attempts: 5 - nextAttempts,
          error: `Mã OTP chưa chính xác. Bạn còn ${5 - nextAttempts} lượt thử.`,
        });
        return;
      }

      const newPasswordHash = await bcrypt.hash(parsed.data.new_password, 10);

      conn = await pool.getConnection();
      await conn.beginTransaction();

      const [userRows] = await conn.query<RowDataPacket[]>(
        `SELECT id, auth_provider FROM users WHERE canonical_email = ? OR email = ? LIMIT 1 FOR UPDATE`,
        [canonicalEmail, emailLower]
      );
      if (userRows.length === 0) {
        await conn.rollback();
        res.status(404).json({ error: 'Không tìm thấy tài khoản tương ứng.' });
        return;
      }

      const targetUserId = Number(userRows[0].id);
      const nextProvider =
        String(userRows[0].auth_provider || 'LOCAL') === 'GOOGLE' ? 'BOTH' : String(userRows[0].auth_provider || 'LOCAL');

      await conn.query(
        `UPDATE users SET password_hash = ?, auth_provider = ?, email_verified = TRUE WHERE id = ?`,
        [newPasswordHash, nextProvider, targetUserId]
      );
      await conn.query(`UPDATE email_otps SET used_at = NOW() WHERE id = ?`, [Number(otpRow.id)]);

      await conn.commit();
      conn.release();
      conn = null;

      await writeAuditLog({
        userId: targetUserId,
        action: 'USER_RESET_PASSWORD_OTP',
        targetTable: 'users',
        targetId: targetUserId,
        newValue: { auth_provider: nextProvider },
      });

      res.status(200).json({
        message: 'Đặt lại mật khẩu thành công! Bạn có thể đăng nhập bằng mật khẩu mới ngay bây giờ.',
      });
    } catch (error) {
      if (conn) {
        await conn.rollback();
        conn.release();
      }
      console.error('[auth/forgot-password/verify-reset] Error:', error);
      res.status(500).json({ error: 'Không thể đặt lại mật khẩu lúc này.' });
    }
  });

  // =========================================================================
  // 3. ĐĂNG NHẬP / ĐĂNG KÝ BẰNG GOOGLE OAUTH 2.0 (AUTHORIZATION CODE FLOW)
  // =========================================================================
  router.get('/google/url', (req: Request, res: Response): void => {
    const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
    if (!clientId) {
      res.status(503).json({
        error: 'Đăng nhập bằng Google hiện chưa được cấu hình trên máy chủ.',
      });
      return;
    }

    const allowedOrigins = getAllowedFrontendOrigins();
    const rawOrigin = typeof req.query.origin === 'string' ? req.query.origin.trim().replace(/\/+$/, '') : '';
    const defaultOrigin = (process.env.FRONTEND_URL?.trim() || 'http://localhost:3001').replace(/\/+$/, '');
    const selectedOrigin = allowedOrigins.includes(rawOrigin) ? rawOrigin : defaultOrigin;
    const redirectUri = `${selectedOrigin}/auth/callback/google`;
    const safeRedirect = resolveSafeRedirectPath(req.query.redirect);

    const stateToken = jwt.sign(
      {
        typ: 'google_oauth_state',
        redirect_uri: redirectUri,
        redirect: safeRedirect,
      },
      getJwtSecret(),
      { expiresIn: '10m' }
    );

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      access_type: 'online',
      prompt: 'select_account',
      state: stateToken,
    });

    res.status(200).json({
      url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      redirect_uri: redirectUri,
    });
  });

  router.post('/google/callback', async (req: Request, res: Response): Promise<void> => {
    const parsed = googleCallbackSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Thiếu thông tin xác thực từ Google.' });
      return;
    }

    const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
      res.status(503).json({ error: 'Google OAuth chưa được cấu hình đầy đủ trên máy chủ.' });
      return;
    }

    let statePayload: { typ?: string; redirect_uri?: string; redirect?: string | null };
    try {
      statePayload = jwt.verify(parsed.data.state, getJwtSecret()) as typeof statePayload;
      if (statePayload.typ !== 'google_oauth_state' || !statePayload.redirect_uri) {
        throw new Error('Invalid state');
      }
    } catch {
      res.status(400).json({
        code: 'INVALID_STATE',
        error: 'Phiên đăng nhập Google đã hết hạn hoặc không hợp lệ. Vui lòng thử lại.',
      });
      return;
    }

    try {
      // Đổi code lấy access_token tại Google
      const tokenBody = new URLSearchParams({
        code: parsed.data.code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: statePayload.redirect_uri,
        grant_type: 'authorization_code',
      });

      const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: tokenBody.toString(),
      });

      if (!tokenResp.ok) {
        const errBody = await tokenResp.text().catch(() => '');
        console.error('[auth/google/callback] Token exchange failed:', tokenResp.status, errBody);
        res.status(400).json({
          code: 'GOOGLE_CODE_INVALID',
          error: 'Mã xác thực Google không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.',
        });
        return;
      }

      const tokenJson = (await tokenResp.json()) as { access_token?: string };
      if (!tokenJson.access_token) {
        res.status(400).json({ error: 'Không nhận được access_token từ Google.' });
        return;
      }

      const userInfoResp = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      });
      if (!userInfoResp.ok) {
        res.status(400).json({ error: 'Không thể lấy thông tin hồ sơ từ Google.' });
        return;
      }

      const profile = (await userInfoResp.json()) as {
        sub?: string;
        email?: string;
        email_verified?: boolean;
        name?: string;
        picture?: string;
      };

      if (!profile.sub || !profile.email || profile.email_verified !== true) {
        res.status(400).json({
          code: 'GOOGLE_EMAIL_UNVERIFIED',
          error: 'Tài khoản Google này chưa xác thực địa chỉ email.',
        });
        return;
      }

      const googleSub = String(profile.sub);
      const emailLower = String(profile.email).trim().toLowerCase();
      const canonicalEmail = normalizeCanonicalEmail(emailLower);
      const fullName = String(profile.name || emailLower.split('@')[0]).slice(0, 150);
      const avatarUrl = profile.picture ? String(profile.picture).slice(0, 500) : null;

      // Trường hợp 1: Đã liên kết trong user_oauth_accounts
      const [oauthRows] = await pool.query<RowDataPacket[]>(
        `SELECT u.id, u.email, u.is_active, r.code AS role_code
         FROM user_oauth_accounts uoa
         INNER JOIN users u ON u.id = uoa.user_id
         INNER JOIN roles r ON r.id = u.role_id
         WHERE uoa.provider = 'GOOGLE' AND uoa.provider_user_id = ?
         LIMIT 1`,
        [googleSub]
      );

      if (oauthRows.length > 0) {
        const u = oauthRows[0];
        if (!u.is_active) {
          res.status(403).json({ error: 'Tài khoản KIOSTUDY này đang bị tạm khóa.' });
          return;
        }
        const userId = Number(u.id);
        const roleCode = u.role_code as RoleCode;
        const token = signAuthToken({ sub: userId, email: String(u.email), role: roleCode });
        const userProfile = await fetchFullUserProfile(userId);

        await writeAuditLog({
          userId,
          action: 'USER_LOGIN_GOOGLE',
          targetTable: 'users',
          targetId: userId,
          newValue: { email: u.email, role: roleCode },
        });

        res.status(200).json({
          status: 'LOGGED_IN',
          token,
          user: userProfile,
          redirect: statePayload.redirect || null,
        });
        return;
      }

      // Trường hợp 2: Email đã tồn tại trong bảng users -> tự động liên kết Google
      const [existingUsers] = await pool.query<RowDataPacket[]>(
        `SELECT u.id, u.email, u.is_active, u.auth_provider, u.avatar_url, r.code AS role_code
         FROM users u
         INNER JOIN roles r ON r.id = u.role_id
         WHERE u.canonical_email = ? OR u.email = ?
         LIMIT 1`,
        [canonicalEmail, emailLower]
      );

      if (existingUsers.length > 0) {
        const u = existingUsers[0];
        if (!u.is_active) {
          res.status(403).json({ error: 'Tài khoản KIOSTUDY này đang bị tạm khóa.' });
          return;
        }
        const userId = Number(u.id);
        const roleCode = u.role_code as RoleCode;
        const nextProvider =
          String(u.auth_provider || 'LOCAL') === 'LOCAL' ? 'BOTH' : String(u.auth_provider);

        await pool.query(
          `INSERT IGNORE INTO user_oauth_accounts (user_id, provider, provider_user_id, provider_email)
           VALUES (?, 'GOOGLE', ?, ?)`,
          [userId, googleSub, emailLower]
        );
        await pool.query(
          `UPDATE users
           SET auth_provider = ?,
               email_verified = TRUE,
               avatar_url = COALESCE(avatar_url, ?)
           WHERE id = ?`,
          [nextProvider, avatarUrl, userId]
        );

        const token = signAuthToken({ sub: userId, email: String(u.email), role: roleCode });
        const userProfile = await fetchFullUserProfile(userId);

        await writeAuditLog({
          userId,
          action: 'USER_LINK_GOOGLE_OAUTH',
          targetTable: 'users',
          targetId: userId,
          newValue: { provider_email: emailLower, auth_provider: nextProvider },
        });

        res.status(200).json({
          status: 'LOGGED_IN',
          token,
          user: userProfile,
          redirect: statePayload.redirect || null,
        });
        return;
      }

      // Trường hợp 3: Người dùng mới hoàn toàn -> trả onboarding_token hạn 15 phút
      const onboardingToken = jwt.sign(
        {
          typ: 'google_onboarding',
          sub: googleSub,
          email: emailLower,
          canonical_email: canonicalEmail,
          full_name: fullName,
          avatar_url: avatarUrl,
        },
        getJwtSecret(),
        { expiresIn: '15m' }
      );

      res.status(200).json({
        status: 'NEEDS_ONBOARDING',
        onboarding_token: onboardingToken,
        profile: {
          email: emailLower,
          full_name: fullName,
          avatar_url: avatarUrl,
        },
        redirect: statePayload.redirect || null,
      });
    } catch (error) {
      console.error('[auth/google/callback] Error:', error);
      res.status(500).json({ error: 'Không thể xử lý đăng nhập Google lúc này.' });
    }
  });

  router.post('/google/complete-onboarding', async (req: Request, res: Response): Promise<void> => {
    const parsed = googleOnboardingSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Thông tin hoàn tất hồ sơ chưa hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const d = parsed.data;
    let onboardPayload: {
      typ?: string;
      sub?: string;
      email?: string;
      canonical_email?: string;
      full_name?: string;
      avatar_url?: string | null;
    };

    try {
      onboardPayload = jwt.verify(d.onboarding_token, getJwtSecret()) as typeof onboardPayload;
      if (
        onboardPayload.typ !== 'google_onboarding' ||
        !onboardPayload.sub ||
        !onboardPayload.email ||
        !onboardPayload.canonical_email
      ) {
        throw new Error('Invalid onboarding token');
      }
    } catch {
      res.status(400).json({
        code: 'ONBOARDING_EXPIRED',
        error: 'Phiên hoàn tất hồ sơ Google đã hết hạn (15 phút). Vui lòng bấm Tiếp tục với Google lại.',
      });
      return;
    }

    const roleCode = d.role || d.role_code || 'STUDENT';
    const locRes = await resolveStudentLocationPayload({
      role_code: roleCode,
      grade_level: d.grade_level,
      province_id: d.province_id,
      district_id: d.district_id,
      school_id: d.school_id,
      school_join_code: d.school_join_code,
      class_name: d.class_name,
      enrollment_mode: d.enrollment_mode,
    });
    if (!locRes.ok) {
      res.status(400).json({ error: locRes.error });
      return;
    }

    let conn: PoolConnection | null = null;
    try {
      conn = await pool.getConnection();
      await conn.beginTransaction();

      const [dup] = await conn.query<RowDataPacket[]>(
        `SELECT id FROM users WHERE canonical_email = ? OR email = ? LIMIT 1 FOR UPDATE`,
        [onboardPayload.canonical_email, onboardPayload.email]
      );
      if (dup.length > 0) {
        await conn.rollback();
        res.status(409).json({
          code: 'EMAIL_EXISTS',
          error: 'Email này đã có tài khoản KIOSTUDY. Vui lòng đăng nhập lại bằng Google.',
        });
        return;
      }

      const created = await createUserWithRoleProfile(conn, {
        full_name: d.full_name,
        email: onboardPayload.email,
        canonical_email: onboardPayload.canonical_email,
        password_hash: null,
        role_code: roleCode,
        auth_provider: 'GOOGLE',
        avatar_url: onboardPayload.avatar_url ?? null,
        grade_level: locRes.grade_level,
        province_id: locRes.province_id,
        district_id: locRes.district_id,
        school_id: locRes.school_id,
        school_name: locRes.school_name,
        enrollment_mode: locRes.enrollment_mode,
        school_verify_status: locRes.school_verify_status,
        class_name: locRes.class_name,
      });

      await conn.query(
        `INSERT INTO user_oauth_accounts (user_id, provider, provider_user_id, provider_email)
         VALUES (?, 'GOOGLE', ?, ?)`,
        [created.userId, onboardPayload.sub, onboardPayload.email]
      );

      await conn.commit();
      conn.release();
      conn = null;

      await writeAuditLog({
        userId: created.userId,
        action: 'USER_REGISTER_GOOGLE_OAUTH',
        targetTable: 'users',
        targetId: created.userId,
        newValue: { email: onboardPayload.email, role: created.roleCode },
      });

      void sendNotification({
        userId: created.userId,
        type: 'SYSTEM',
        title: 'Chào mừng bạn đến với KIOSTUDY!',
        body: 'Hồ sơ Google của bạn đã được kích hoạt thành công. Hãy bắt đầu hành trình học tập ngay nhé!',
        linkUrl: created.roleCode === 'STUDENT' ? '/student' : created.roleCode === 'MENTOR' ? '/mentor-portal' : '/parent',
      });

      const userProfile = await fetchFullUserProfile(created.userId);
      const token = signAuthToken({
        sub: created.userId,
        email: onboardPayload.email,
        role: created.roleCode,
      });

      res.status(201).json({
        message: 'Hoàn tất hồ sơ KIOSTUDY thành công!',
        token,
        user: userProfile,
      });
    } catch (error) {
      if (conn) {
        await conn.rollback();
        conn.release();
      }
      console.error('[auth/google/complete-onboarding] Error:', error);
      res.status(500).json({ error: 'Không thể hoàn tất tạo tài khoản Google lúc này.' });
    }
  });
}
