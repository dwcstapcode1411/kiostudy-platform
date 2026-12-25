import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import { authenticateJWT, requireRoles, writeAuditLog } from '../../middleware/auth';
import { parsePrivacySettings, sanitizePlainText } from '../../utils/privacy';
import { sendNotification } from '../../utils/notify';

const router = Router();

router.use(authenticateJWT, requireRoles('SCHOOL_ADMIN', 'SUPER_ADMIN'));

const verifyStudentSchema = z.object({
  action: z.enum(['APPROVE', 'VERIFY_RANK', 'UNVERIFY_RANK', 'REMOVE_FROM_SCHOOL']),
  academic_rank_label: z.string().trim().max(60).optional().nullable(),
  verify_rank: z.boolean().optional(),
  reason: z.string().trim().max(240).optional().nullable(),
});

function generateNewJoinCode(schoolName: string): string {
  const letters = schoolName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter((w) => w && !['THPT', 'THCS', 'TRUONG', 'CHUYEN'].includes(w))
    .slice(0, 3)
    .map((w) => w[0])
    .join('');

  const prefix = letters.length >= 2 ? letters : 'KIO';
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `${prefix}-${suffix}`;
}

/**
 * Khóa cứng phạm vi trường học cho SCHOOL_ADMIN:
 * - SCHOOL_ADMIN chỉ được thao tác trên đúng school_id được gán cho tài khoản của mình.
 * - SUPER_ADMIN có thể truyền ?school_id= để kiểm tra bất kỳ trường nào (hoặc mặc định trường đầu tiên).
 */
async function resolveManagedSchoolId(
  req: Request,
  res: Response
): Promise<number | null> {
  if (req.user!.role === 'SCHOOL_ADMIN') {
    const [uRows] = await pool.query<RowDataPacket[]>(
      `SELECT school_id FROM users WHERE id = ? LIMIT 1`,
      [req.user!.id]
    );
    const schoolId =
      uRows[0]?.school_id !== null && uRows[0]?.school_id !== undefined
        ? Number(uRows[0].school_id)
        : null;

    if (!schoolId) {
      res.status(403).json({
        error:
          'Tài khoản Ban chuyên môn của bạn chưa được gán vào đơn vị trường học nào. Vui lòng liên hệ Quản trị hệ thống.',
      });
      return null;
    }
    return schoolId;
  }

  // SUPER_ADMIN
  if (req.query.school_id) {
    const qId = Number(req.query.school_id);
    if (Number.isInteger(qId) && qId > 0) return qId;
  }
  if (req.user!.school_id) return req.user!.school_id;

  const [firstRows] = await pool.query<RowDataPacket[]>(
    `SELECT id FROM schools ORDER BY is_verified DESC, id ASC LIMIT 1`
  );
  if (firstRows.length === 0) {
    res.status(404).json({ error: 'Chưa có trường học nào trong danh mục.' });
    return null;
  }
  return Number(firstRows[0].id);
}

// GET /api/school/my-school — Thông tin trường của SCHOOL_ADMIN kèm join_code & KPI tổng quan
router.get('/my-school', async (req: Request, res: Response): Promise<void> => {
  try {
    const schoolId = await resolveManagedSchoolId(req, res);
    if (!schoolId) return;

    const [schRows] = await pool.query<RowDataPacket[]>(
      `SELECT s.id, s.name, s.school_level, s.join_code, s.is_verified,
              s.province_id, p.name AS province_name,
              s.district_id, d.name AS district_name
       FROM schools s
       INNER JOIN provinces p ON p.id = s.province_id
       LEFT JOIN districts d ON d.id = s.district_id
       WHERE s.id = ?
       LIMIT 1`,
      [schoolId]
    );

    if (schRows.length === 0) {
      res.status(404).json({ error: 'Không tìm thấy đơn vị trường học.' });
      return;
    }

    const [kpiRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         COUNT(u.id) AS total_students,
         SUM(CASE WHEN u.school_verify_status = 'VERIFIED' THEN 1 ELSE 0 END) AS verified_students,
         SUM(CASE WHEN u.school_verify_status = 'PENDING' THEN 1 ELSE 0 END) AS pending_students,
         COALESCE(SUM(pomo.focused_minutes), 0) AS total_pomodoro_minutes,
         COALESCE(ROUND(AVG(ex.avg_score), 2), 0) AS avg_exam_score
       FROM users u
       INNER JOIN roles r ON r.id = u.role_id
       LEFT JOIN (
         SELECT user_id, SUM(focused_minutes) AS focused_minutes
         FROM study_room_members
         GROUP BY user_id
       ) pomo ON pomo.user_id = u.id
       LEFT JOIN (
         SELECT student_id, AVG(score) AS avg_score
         FROM exam_submissions
         GROUP BY student_id
       ) ex ON ex.student_id = u.id
       WHERE u.school_id = ?
         AND u.enrollment_mode = 'SCHOOL'
         AND r.code = 'STUDENT'`,
      [schoolId]
    );

    // Nếu là SUPER_ADMIN, gửi kèm danh sách các trường để chuyển đổi nhanh trên giao diện
    let allSchools: RowDataPacket[] = [];
    if (req.user!.role === 'SUPER_ADMIN') {
      const [sList] = await pool.query<RowDataPacket[]>(
        `SELECT s.id, s.name, p.name AS province_name
         FROM schools s
         INNER JOIN provinces p ON p.id = s.province_id
         ORDER BY s.is_verified DESC, s.name ASC`
      );
      allSchools = sList;
    }

    const kpi = kpiRows[0] || {};
    res.status(200).json({
      school: {
        ...schRows[0],
        is_verified: Boolean(schRows[0].is_verified),
      },
      summary: {
        total_students: Number(kpi.total_students || 0),
        verified_students: Number(kpi.verified_students || 0),
        pending_students: Number(kpi.pending_students || 0),
        total_pomodoro_minutes: Number(kpi.total_pomodoro_minutes || 0),
        avg_exam_score: Number(kpi.avg_exam_score || 0),
      },
      available_schools: allSchools,
    });
  } catch (error) {
    console.error('[school/my-school] Error:', error);
    res.status(500).json({ error: 'Không thể tải thông tin trường học.' });
  }
});

// POST /api/school/join-code/regenerate — Tạo lại mã mời trường mới để bảo mật
router.post('/join-code/regenerate', async (req: Request, res: Response): Promise<void> => {
  try {
    const schoolId = await resolveManagedSchoolId(req, res);
    if (!schoolId) return;

    const [schRows] = await pool.query<RowDataPacket[]>(
      `SELECT id, name, join_code FROM schools WHERE id = ? LIMIT 1`,
      [schoolId]
    );
    if (schRows.length === 0) {
      res.status(404).json({ error: 'Không tìm thấy trường học.' });
      return;
    }

    const oldCode = String(schRows[0].join_code);
    let newCode = generateNewJoinCode(String(schRows[0].name));
    for (let i = 0; i < 5; i += 1) {
      const [dup] = await pool.query<RowDataPacket[]>(
        `SELECT id FROM schools WHERE join_code = ? LIMIT 1`,
        [newCode]
      );
      if (dup.length === 0) break;
      newCode = generateNewJoinCode(String(schRows[0].name));
    }

    await pool.query(`UPDATE schools SET join_code = ? WHERE id = ?`, [newCode, schoolId]);

    await writeAuditLog({
      userId: req.user!.id,
      action: 'REGENERATE_SCHOOL_JOIN_CODE',
      targetTable: 'schools',
      targetId: schoolId,
      oldValue: { join_code: oldCode },
      newValue: { join_code: newCode },
    });

    res.status(200).json({
      message: 'Đã tạo Mã mời trường mới thành công! Mã cũ không còn hiệu lực cho lượt đăng ký mới.',
      join_code: newCode,
    });
  } catch (error) {
    console.error('[school/join-code/regenerate] Error:', error);
    res.status(500).json({ error: 'Không thể tạo lại mã mời trường.' });
  }
});

// GET /api/school/students — Danh sách học sinh thuộc đúng trường (KHÓA CỨNG u.school_id & enrollment_mode = 'SCHOOL')
router.get('/students', async (req: Request, res: Response): Promise<void> => {
  try {
    const schoolId = await resolveManagedSchoolId(req, res);
    if (!schoolId) return;

    const gradeFilter = req.query.grade_level ? Number(req.query.grade_level) : null;
    const classFilter = req.query.class_name ? String(req.query.class_name).trim() : null;
    const verifyStatus = req.query.verify_status
      ? String(req.query.verify_status).toUpperCase().trim()
      : 'ALL';
    const q = req.query.q ? String(req.query.q).trim() : null;

    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(5, Number(req.query.limit || 15)));
    const offset = (page - 1) * limit;

    // KHÓA CỨNG PHẠM VI TRƯỜNG: Tuyệt đối không lộ học sinh trường khác hay học sinh tự do
    const conditions: string[] = [
      'u.school_id = ?',
      "u.enrollment_mode = 'SCHOOL'",
      "r.code = 'STUDENT'",
    ];
    const params: unknown[] = [schoolId];

    if (gradeFilter && gradeFilter >= 6 && gradeFilter <= 12) {
      conditions.push('sp.grade_level = ?');
      params.push(gradeFilter);
    }
    if (classFilter && classFilter !== 'ALL') {
      conditions.push('sp.class_name = ?');
      params.push(classFilter);
    }
    if (['PENDING', 'VERIFIED', 'UNVERIFIED'].includes(verifyStatus)) {
      conditions.push('u.school_verify_status = ?');
      params.push(verifyStatus);
    }
    if (q) {
      conditions.push('(u.full_name LIKE ? OR sp.class_name LIKE ?)');
      params.push(`%${q}%`, `%${q}%`);
    }

    const whereClause = `WHERE ${conditions.join(' AND ')}`;

    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM users u
       INNER JOIN roles r ON r.id = u.role_id
       INNER JOIN student_profiles sp ON sp.user_id = u.id
       ${whereClause}`,
      params
    );
    const total = Number(countRows[0]?.total || 0);

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT u.id, u.full_name, u.school_verify_status, u.is_active, u.created_at,
              sp.grade_level, sp.class_name, sp.avatar_json,
              sp.xp_points, sp.streak_days, sp.arena_points,
              sp.academic_rank_label, sp.academic_rank_verified,
              COALESCE(ex.exams_count, 0) AS exams_count,
              COALESCE(ex.avg_exam_score, 0) AS avg_exam_score,
              COALESCE(pomo.focused_minutes, 0) AS focused_minutes
       FROM users u
       INNER JOIN roles r ON r.id = u.role_id
       INNER JOIN student_profiles sp ON sp.user_id = u.id
       LEFT JOIN (
         SELECT student_id, COUNT(*) AS exams_count, ROUND(AVG(score), 2) AS avg_exam_score
         FROM exam_submissions
         GROUP BY student_id
       ) ex ON ex.student_id = u.id
       LEFT JOIN (
         SELECT user_id, SUM(focused_minutes) AS focused_minutes
         FROM study_room_members
         GROUP BY user_id
       ) pomo ON pomo.user_id = u.id
       ${whereClause}
       ORDER BY FIELD(u.school_verify_status, 'PENDING', 'VERIFIED', 'UNVERIFIED'),
                sp.grade_level ASC, sp.class_name ASC, u.full_name ASC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    const [classRows] = await pool.query<RowDataPacket[]>(
      `SELECT DISTINCT sp.class_name
       FROM users u
       INNER JOIN roles r ON r.id = u.role_id
       INNER JOIN student_profiles sp ON sp.user_id = u.id
       WHERE u.school_id = ?
         AND u.enrollment_mode = 'SCHOOL'
         AND r.code = 'STUDENT'
         AND sp.class_name IS NOT NULL
         AND TRIM(sp.class_name) <> ''
       ORDER BY sp.class_name ASC`,
      [schoolId]
    );

    res.status(200).json({
      total,
      page,
      limit,
      total_pages: Math.max(1, Math.ceil(total / limit)),
      available_classes: classRows.map((c) => String(c.class_name)),
      students: rows.map((r) => ({
        id: Number(r.id),
        full_name: String(r.full_name),
        school_verify_status: String(r.school_verify_status),
        is_active: Boolean(r.is_active),
        created_at: r.created_at,
        grade_level: Number(r.grade_level || 10),
        class_name: r.class_name ? String(r.class_name) : null,
        avatar_json: r.avatar_json || null,
        xp_points: Number(r.xp_points || 0),
        streak_days: Number(r.streak_days || 0),
        arena_points: Number(r.arena_points || 0),
        exams_count: Number(r.exams_count || 0),
        avg_exam_score: Number(r.avg_exam_score || 0),
        focused_minutes: Number(r.focused_minutes || 0),
        academic_rank_label: r.academic_rank_label ? String(r.academic_rank_label) : null,
        academic_rank_verified: Boolean(r.academic_rank_verified),
      })),
    });
  } catch (error) {
    console.error('[school/students] Error:', error);
    res.status(500).json({ error: 'Không thể tải danh sách học sinh trường.' });
  }
});

// PATCH /api/school/students/:studentId/verify — Duyệt 1 chạm, xác nhận học lực hoặc gỡ khỏi trường
router.patch('/students/:studentId/verify', async (req: Request, res: Response): Promise<void> => {
  const studentId = Number(req.params.studentId);
  if (!Number.isInteger(studentId) || studentId <= 0) {
    res.status(400).json({ error: 'Mã học sinh không hợp lệ.' });
    return;
  }

  const parsed = verifyStudentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Thao tác duyệt học sinh không hợp lệ.',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  try {
    const schoolId = await resolveManagedSchoolId(req, res);
    if (!schoolId) return;

    // Kiểm tra học sinh BẮT BUỘC đang thuộc đúng trường của SCHOOL_ADMIN
    const [stuRows] = await pool.query<RowDataPacket[]>(
      `SELECT u.id, u.full_name, u.school_id, u.enrollment_mode, u.school_verify_status,
              sp.class_name, sp.academic_rank_label, sp.academic_rank_verified, sp.privacy_settings_json,
              sch.name AS school_name
       FROM users u
       INNER JOIN roles r ON r.id = u.role_id
       INNER JOIN student_profiles sp ON sp.user_id = u.id
       INNER JOIN schools sch ON sch.id = u.school_id
       WHERE u.id = ?
         AND u.school_id = ?
         AND u.enrollment_mode = 'SCHOOL'
         AND r.code = 'STUDENT'
       LIMIT 1`,
      [studentId, schoolId]
    );

    if (stuRows.length === 0) {
      res.status(404).json({
        error: 'Học sinh không thuộc danh sách trường học của bạn.',
      });
      return;
    }

    const stu = stuRows[0];
    const d = parsed.data;
    const schoolName = String(stu.school_name);

    if (d.action === 'APPROVE') {
      await pool.query(
        `UPDATE users SET school_verify_status = 'VERIFIED' WHERE id = ? AND school_id = ?`,
        [studentId, schoolId]
      );
      if (d.verify_rank) {
        await pool.query(
          `UPDATE student_profiles SET academic_rank_verified = TRUE WHERE user_id = ?`,
          [studentId]
        );
      }

      await writeAuditLog({
        userId: req.user!.id,
        action: 'SCHOOL_VERIFY_STUDENT',
        targetTable: 'users',
        targetId: studentId,
        oldValue: { school_verify_status: stu.school_verify_status },
        newValue: { school_verify_status: 'VERIFIED', school_id: schoolId },
      });

      void sendNotification({
        userId: studentId,
        type: 'ANNOUNCEMENT',
        title: `${schoolName} đã xác thực hồ sơ học sinh của bạn!`,
        body: `Chúc mừng ${stu.full_name}! Bạn đã nhận huy hiệu xác thực chính thức tại ${schoolName} và có thể kết nối bạn cùng trường.`,
        linkUrl: '/community',
        createdBy: req.user!.id,
      });

      res.status(200).json({
        message: `Đã duyệt xác thực học sinh ${stu.full_name} thành công!`,
      });
      return;
    }

    if (d.action === 'VERIFY_RANK' || d.action === 'UNVERIFY_RANK') {
      const nextVerified = d.action === 'VERIFY_RANK';
      const nextLabel =
        d.academic_rank_label !== undefined
          ? sanitizePlainText(d.academic_rank_label, 60)
          : stu.academic_rank_label
            ? String(stu.academic_rank_label)
            : 'Giỏi';

      await pool.query(
        `UPDATE student_profiles
         SET academic_rank_label = ?, academic_rank_verified = ?
         WHERE user_id = ?`,
        [nextLabel, nextVerified, studentId]
      );

      await writeAuditLog({
        userId: req.user!.id,
        action: nextVerified ? 'SCHOOL_VERIFY_ACADEMIC_RANK' : 'SCHOOL_UNVERIFY_ACADEMIC_RANK',
        targetTable: 'student_profiles',
        targetId: studentId,
        oldValue: {
          academic_rank_label: stu.academic_rank_label,
          academic_rank_verified: Boolean(stu.academic_rank_verified),
        },
        newValue: {
          academic_rank_label: nextLabel,
          academic_rank_verified: nextVerified,
        },
      });

      if (nextVerified) {
        void sendNotification({
          userId: studentId,
          type: 'ANNOUNCEMENT',
          title: `Nhà trường đã xác nhận danh hiệu học lực "${nextLabel}"`,
          body: `Ban chuyên môn ${schoolName} đã đóng dấu xác thực danh hiệu học lực trên hồ sơ học tập của bạn.`,
          linkUrl: '/student/settings',
          createdBy: req.user!.id,
        });
      }

      res.status(200).json({
        message: nextVerified
          ? `Đã xác nhận học lực "${nextLabel}" cho ${stu.full_name}!`
          : `Đã gỡ xác nhận học lực của ${stu.full_name}.`,
      });
      return;
    }

    // REMOVE_FROM_SCHOOL: chuyển học sinh về chế độ INDEPENDENT an toàn, giữ nguyên 100% lịch sử học tập & XP
    const safeIndependentPrivacy = parsePrivacySettings(
      stu.privacy_settings_json,
      'INDEPENDENT'
    );

    await pool.query(
      `UPDATE users
       SET school_id = NULL,
           district_id = NULL,
           school_name = NULL,
           enrollment_mode = 'INDEPENDENT',
           school_verify_status = 'UNVERIFIED'
       WHERE id = ? AND school_id = ?`,
      [studentId, schoolId]
    );

    await pool.query(
      `UPDATE student_profiles
       SET class_name = NULL,
           academic_rank_verified = FALSE,
           privacy_settings_json = ?
       WHERE user_id = ?`,
      [JSON.stringify(safeIndependentPrivacy), studentId]
    );

    await writeAuditLog({
      userId: req.user!.id,
      action: 'SCHOOL_REMOVE_STUDENT',
      targetTable: 'users',
      targetId: studentId,
      oldValue: {
        school_id: schoolId,
        enrollment_mode: 'SCHOOL',
        school_verify_status: stu.school_verify_status,
      },
      newValue: {
        school_id: null,
        enrollment_mode: 'INDEPENDENT',
        reason: d.reason || null,
      },
    });

    void sendNotification({
      userId: studentId,
      type: 'SYSTEM',
      title: 'Cập nhật trạng thái kết nối trường học',
      body: `Tài khoản của bạn đã được chuyển sang chế độ Học tự do theo Thành phố${d.reason ? ` (${d.reason})` : ''}. Toàn bộ điểm XP, Streak và dữ liệu học tập của bạn được giữ nguyên 100%.`,
      linkUrl: '/student/settings',
      createdBy: req.user!.id,
    });

    res.status(200).json({
      message: `Đã gỡ ${stu.full_name} khỏi danh sách trường và chuyển về chế độ Học tự do.`,
    });
  } catch (error) {
    console.error('[school/students/:id/verify] Error:', error);
    res.status(500).json({ error: 'Không thể cập nhật trạng thái xác thực học sinh.' });
  }
});

// GET /api/school/students/export-csv — Xuất danh sách học sinh trường chuẩn UTF-8 BOM mở trên Excel
router.get('/students/export-csv', async (req: Request, res: Response): Promise<void> => {
  try {
    const schoolId = await resolveManagedSchoolId(req, res);
    if (!schoolId) return;

    const [schRows] = await pool.query<RowDataPacket[]>(
      `SELECT name FROM schools WHERE id = ? LIMIT 1`,
      [schoolId]
    );
    const schoolName = schRows[0]?.name ? String(schRows[0].name) : 'Truong';

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT u.id, u.full_name, u.school_verify_status,
              sp.grade_level, sp.class_name, sp.xp_points, sp.streak_days, sp.arena_points,
              sp.academic_rank_label, sp.academic_rank_verified,
              COALESCE(ex.exams_count, 0) AS exams_count,
              COALESCE(ex.avg_exam_score, 0) AS avg_exam_score,
              COALESCE(pomo.focused_minutes, 0) AS focused_minutes
       FROM users u
       INNER JOIN roles r ON r.id = u.role_id
       INNER JOIN student_profiles sp ON sp.user_id = u.id
       LEFT JOIN (
         SELECT student_id, COUNT(*) AS exams_count, ROUND(AVG(score), 2) AS avg_exam_score
         FROM exam_submissions
         GROUP BY student_id
       ) ex ON ex.student_id = u.id
       LEFT JOIN (
         SELECT user_id, SUM(focused_minutes) AS focused_minutes
         FROM study_room_members
         GROUP BY user_id
       ) pomo ON pomo.user_id = u.id
       WHERE u.school_id = ?
         AND u.enrollment_mode = 'SCHOOL'
         AND r.code = 'STUDENT'
       ORDER BY sp.grade_level ASC, sp.class_name ASC, u.full_name ASC`,
      [schoolId]
    );

    const escapeCsv = (val: unknown): string => {
      const s = String(val ?? '');
      if (s.includes('"') || s.includes(',') || s.includes('\n')) {
        return `"${s.replace(/"/g, '""')}"`;
      }
      return s;
    };

    const headers = [
      'Mã HS',
      'Họ và tên',
      'Trường học',
      'Khối',
      'Lớp',
      'Trạng thái xác thực',
      'Điểm XP',
      'Chuỗi Streak (ngày)',
      'Điểm Đấu trường',
      'Phút tự học Pomodoro',
      'Số đề đã làm',
      'Điểm luyện đề TB',
      'Học lực',
      'Xác nhận học lực',
    ];

    const lines = [headers.map(escapeCsv).join(',')];
    for (const r of rows) {
      const statusVi =
        String(r.school_verify_status) === 'VERIFIED'
          ? 'Đã xác thực'
          : String(r.school_verify_status) === 'PENDING'
            ? 'Chờ duyệt'
            : 'Chưa xác thực';

      lines.push(
        [
          r.id,
          r.full_name,
          schoolName,
          r.grade_level,
          r.class_name || '',
          statusVi,
          r.xp_points || 0,
          r.streak_days || 0,
          r.arena_points || 0,
          r.focused_minutes || 0,
          r.exams_count || 0,
          r.avg_exam_score || 0,
          r.academic_rank_label || '',
          r.academic_rank_verified ? 'Trường xác nhận' : 'Tự khai',
        ]
          .map(escapeCsv)
          .join(',')
      );
    }

    const csvWithBom = `\uFEFF${lines.join('\r\n')}`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="danh-sach-hoc-sinh-school-${schoolId}.csv"`
    );
    res.status(200).send(csvWithBom);
  } catch (error) {
    console.error('[school/students/export-csv] Error:', error);
    res.status(500).json({ error: 'Không thể xuất file CSV danh sách học sinh.' });
  }
});

// GET /api/school/analytics — Thống kê học thuật tổng hợp ẩn danh của toàn trường
router.get('/analytics', async (req: Request, res: Response): Promise<void> => {
  try {
    const schoolId = await resolveManagedSchoolId(req, res);
    if (!schoolId) return;

    const [byGrade] = await pool.query<RowDataPacket[]>(
      `SELECT sp.grade_level,
              COUNT(u.id) AS student_count,
              ROUND(AVG(sp.xp_points), 0) AS avg_xp,
              ROUND(AVG(sp.streak_days), 1) AS avg_streak
       FROM users u
       INNER JOIN roles r ON r.id = u.role_id
       INNER JOIN student_profiles sp ON sp.user_id = u.id
       WHERE u.school_id = ?
         AND u.enrollment_mode = 'SCHOOL'
         AND r.code = 'STUDENT'
       GROUP BY sp.grade_level
       ORDER BY sp.grade_level ASC`,
      [schoolId]
    );

    const [bySubject] = await pool.query<RowDataPacket[]>(
      `SELECT sg.subject_code,
              MAX(sg.subject_name) AS subject_name,
              COUNT(es.id) AS total_submissions,
              ROUND(AVG(es.score), 2) AS avg_score
       FROM exam_submissions es
       INNER JOIN users u ON u.id = es.student_id
       INNER JOIN roles r ON r.id = u.role_id
       INNER JOIN exams e ON e.id = es.exam_id
       INNER JOIN subjects_grades sg ON sg.id = e.subject_grade_id
       WHERE u.school_id = ?
         AND u.enrollment_mode = 'SCHOOL'
         AND r.code = 'STUDENT'
       GROUP BY sg.subject_code
       ORDER BY total_submissions DESC, avg_score DESC`,
      [schoolId]
    );

    // Tổng hợp ẩn danh 3 trục lỗ hổng trung bình & các chuyên đề học sinh toàn trường thường gặp khó khăn
    const [gapSummaryRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(d.id) AS total_diagnoses,
              COALESCE(ROUND(AVG(d.concept_gap_pct), 1), 0) AS avg_concept_gap,
              COALESCE(ROUND(AVG(d.operation_gap_pct), 1), 0) AS avg_operation_gap,
              COALESCE(ROUND(AVG(d.comprehension_gap_pct), 1), 0) AS avg_comprehension_gap
       FROM ai_diagnoses d
       INNER JOIN users u ON u.id = d.student_id
       INNER JOIN roles r ON r.id = u.role_id
       WHERE u.school_id = ?
         AND u.enrollment_mode = 'SCHOOL'
         AND r.code = 'STUDENT'`,
      [schoolId]
    );

    const [topicRows] = await pool.query<RowDataPacket[]>(
      `SELECT d.recommended_topics_json
       FROM ai_diagnoses d
       INNER JOIN users u ON u.id = d.student_id
       INNER JOIN roles r ON r.id = u.role_id
       WHERE u.school_id = ?
         AND u.enrollment_mode = 'SCHOOL'
         AND r.code = 'STUDENT'
         AND d.recommended_topics_json IS NOT NULL
       ORDER BY d.created_at DESC
       LIMIT 100`,
      [schoolId]
    );

    const topicCounter = new Map<string, number>();
    for (const tr of topicRows) {
      let topics: unknown[] = [];
      if (Array.isArray(tr.recommended_topics_json)) {
        topics = tr.recommended_topics_json;
      } else if (typeof tr.recommended_topics_json === 'string') {
        try {
          const p = JSON.parse(tr.recommended_topics_json);
          if (Array.isArray(p)) topics = p;
        } catch {
          topics = [];
        }
      }
      for (const t of topics) {
        const label = String(t || '').trim();
        if (!label) continue;
        topicCounter.set(label, (topicCounter.get(label) || 0) + 1);
      }
    }

    const weakTopics = Array.from(topicCounter.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([topic, occurrences]) => ({ topic, occurrences }));

    res.status(200).json({
      students_by_grade: byGrade.map((g) => ({
        grade_level: Number(g.grade_level),
        student_count: Number(g.student_count || 0),
        avg_xp: Number(g.avg_xp || 0),
        avg_streak: Number(g.avg_streak || 0),
      })),
      scores_by_subject: bySubject.map((s) => ({
        subject_code: String(s.subject_code),
        subject_name: String(s.subject_name).replace(/\s+\d+$/, ''),
        total_submissions: Number(s.total_submissions || 0),
        avg_score: Number(s.avg_score || 0),
      })),
      anonymous_gap_averages: {
        total_diagnoses: Number(gapSummaryRows[0]?.total_diagnoses || 0),
        avg_concept_gap: Number(gapSummaryRows[0]?.avg_concept_gap || 0),
        avg_operation_gap: Number(gapSummaryRows[0]?.avg_operation_gap || 0),
        avg_comprehension_gap: Number(gapSummaryRows[0]?.avg_comprehension_gap || 0),
      },
      weak_topics: weakTopics,
    });
  } catch (error) {
    console.error('[school/analytics] Error:', error);
    res.status(500).json({ error: 'Không thể tải thống kê học thuật trường.' });
  }
});

export default router;
