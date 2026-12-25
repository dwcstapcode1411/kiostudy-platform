import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import {
  authenticateJWT,
  optionalAuthenticateJWT,
  writeAuditLog,
} from '../../middleware/auth';
import { sanitizePlainText } from '../../utils/privacy';

const router = Router();

const proposeSchoolSchema = z.object({
  province_id: z.coerce.number().int().positive('Vui lòng chọn Tỉnh/Thành phố'),
  district_id: z.coerce.number().int().positive().optional().nullable(),
  school_level: z.enum(['THCS', 'THPT', 'INTERLEVEL']).default('THPT'),
  name: z.string().trim().min(4, 'Tên trường tối thiểu 4 ký tự').max(180),
});

function generateTempSchoolCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `SCH-${suffix}`;
}

// GET /api/locations/provinces (Công khai để phục vụ form Đăng ký 2 nhánh)
router.get('/provinces', async (_req: Request, res: Response): Promise<void> => {
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT p.id, p.code, p.name, p.region,
              (SELECT COUNT(*) FROM schools s WHERE s.province_id = p.id AND s.is_verified = TRUE) AS verified_schools_count
       FROM provinces p
       ORDER BY FIELD(p.code, 'HN', 'HCM', 'DN', 'HP', 'CT'), p.name ASC`
    );
    res.status(200).json({
      provinces: rows.map((r) => ({
        id: Number(r.id),
        code: String(r.code),
        name: String(r.name),
        region: String(r.region),
        verified_schools_count: Number(r.verified_schools_count || 0),
      })),
    });
  } catch (error) {
    console.error('[locations/provinces] Error:', error);
    res.status(500).json({ error: 'Không thể tải danh sách Tỉnh/Thành phố.' });
  }
});

// GET /api/locations/districts?province_id=
router.get('/districts', async (req: Request, res: Response): Promise<void> => {
  try {
    const provinceId = req.query.province_id ? Number(req.query.province_id) : null;
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (provinceId && Number.isInteger(provinceId) && provinceId > 0) {
      conditions.push('d.province_id = ?');
      params.push(provinceId);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT d.id, d.province_id, d.name
       FROM districts d
       ${whereClause}
       ORDER BY d.name ASC`,
      params
    );

    res.status(200).json({
      districts: rows.map((r) => ({
        id: Number(r.id),
        province_id: Number(r.province_id),
        name: String(r.name),
      })),
    });
  } catch (error) {
    console.error('[locations/districts] Error:', error);
    res.status(500).json({ error: 'Không thể tải danh sách Quận/Huyện.' });
  }
});

// GET /api/locations/schools?province_id=&district_id=&level=&q=
// Lưu ý bảo mật: Tuyệt đối KHÔNG trả join_code ra danh mục công khai
router.get(
  '/schools',
  optionalAuthenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const provinceId = req.query.province_id ? Number(req.query.province_id) : null;
      const districtId = req.query.district_id ? Number(req.query.district_id) : null;
      const level = req.query.level ? String(req.query.level).toUpperCase().trim() : null;
      const q = req.query.q ? String(req.query.q).trim() : null;

      const conditions: string[] = [];
      const params: unknown[] = [];

      if (req.user?.id) {
        conditions.push('(s.is_verified = TRUE OR s.created_by = ?)');
        params.push(req.user.id);
      } else {
        conditions.push('s.is_verified = TRUE');
      }

      if (provinceId && Number.isInteger(provinceId) && provinceId > 0) {
        conditions.push('s.province_id = ?');
        params.push(provinceId);
      }
      if (districtId && Number.isInteger(districtId) && districtId > 0) {
        conditions.push('s.district_id = ?');
        params.push(districtId);
      }
      if (level && ['THCS', 'THPT', 'INTERLEVEL'].includes(level)) {
        conditions.push('(s.school_level = ? OR s.school_level = "INTERLEVEL")');
        params.push(level);
      }
      if (q) {
        conditions.push('s.name LIKE ?');
        params.push(`%${q}%`);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT s.id, s.province_id, p.name AS province_name,
                s.district_id, d.name AS district_name,
                s.school_level, s.name, s.is_verified,
                (SELECT COUNT(*)
                   FROM users u
                  WHERE u.school_id = s.id
                    AND u.enrollment_mode = 'SCHOOL'
                    AND u.school_verify_status = 'VERIFIED'
                    AND u.is_active = TRUE) AS verified_students_count
         FROM schools s
         INNER JOIN provinces p ON p.id = s.province_id
         LEFT JOIN districts d ON d.id = s.district_id
         ${whereClause}
         ORDER BY s.is_verified DESC, s.name ASC
         LIMIT 150`,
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
          is_verified: Boolean(r.is_verified),
          verified_students_count: Number(r.verified_students_count || 0),
        })),
      });
    } catch (error) {
      console.error('[locations/schools] Error:', error);
      res.status(500).json({ error: 'Không thể tải danh mục trường học.' });
    }
  }
);

// POST /api/locations/schools/propose (Yêu cầu đăng nhập)
router.post(
  '/schools/propose',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const parsed = proposeSchoolSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Thông tin đề xuất trường học không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const d = parsed.data;
    const cleanName = sanitizePlainText(d.name, 180);
    if (!cleanName || cleanName.length < 4) {
      res.status(400).json({ error: 'Tên trường không hợp lệ.' });
      return;
    }

    try {
      const [provRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, name FROM provinces WHERE id = ? LIMIT 1`,
        [d.province_id]
      );
      if (provRows.length === 0) {
        res.status(404).json({ error: 'Tỉnh/Thành phố không tồn tại.' });
        return;
      }

      if (d.district_id) {
        const [distRows] = await pool.query<RowDataPacket[]>(
          `SELECT id FROM districts WHERE id = ? AND province_id = ? LIMIT 1`,
          [d.district_id, d.province_id]
        );
        if (distRows.length === 0) {
          res.status(400).json({ error: 'Quận/Huyện không thuộc Tỉnh/Thành phố đã chọn.' });
          return;
        }
      }

      const [dupRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, name, is_verified FROM schools WHERE province_id = ? AND LOWER(name) = LOWER(?) LIMIT 1`,
        [d.province_id, cleanName]
      );
      if (dupRows.length > 0) {
        res.status(409).json({
          error: 'Trường học này đã có sẵn trong danh mục của Tỉnh/Thành phố.',
          school: {
            id: Number(dupRows[0].id),
            name: String(dupRows[0].name),
            is_verified: Boolean(dupRows[0].is_verified),
          },
        });
        return;
      }

      let joinCode = generateTempSchoolCode();
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const [codeExists] = await pool.query<RowDataPacket[]>(
          `SELECT id FROM schools WHERE join_code = ? LIMIT 1`,
          [joinCode]
        );
        if (codeExists.length === 0) break;
        joinCode = generateTempSchoolCode();
      }

      const [insertRes] = await pool.query<ResultSetHeader>(
        `INSERT INTO schools (province_id, district_id, school_level, name, join_code, is_verified, created_by)
         VALUES (?, ?, ?, ?, ?, FALSE, ?)`,
        [
          d.province_id,
          d.district_id ?? null,
          d.school_level,
          cleanName,
          joinCode,
          req.user!.id,
        ]
      );

      await writeAuditLog({
        userId: req.user!.id,
        action: 'PROPOSE_NEW_SCHOOL',
        targetTable: 'schools',
        targetId: insertRes.insertId,
        newValue: {
          province_id: d.province_id,
          district_id: d.district_id ?? null,
          school_level: d.school_level,
          name: cleanName,
          is_verified: false,
        },
      });

      res.status(201).json({
        message: 'Đã gửi đề xuất trường học mới thành công! Quản trị viên hệ thống sẽ sớm phê duyệt.',
        school: {
          id: insertRes.insertId,
          province_id: d.province_id,
          province_name: String(provRows[0].name),
          district_id: d.district_id ?? null,
          school_level: d.school_level,
          name: cleanName,
          is_verified: false,
        },
      });
    } catch (error) {
      console.error('[locations/schools/propose] Error:', error);
      res.status(500).json({ error: 'Không thể gửi đề xuất trường học lúc này.' });
    }
  }
);

export default router;
