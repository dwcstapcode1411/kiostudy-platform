import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import {
  authenticateJWT,
  requireRoles,
  writeAuditLog,
} from '../../middleware/auth';
import { sendNotification } from '../../utils/notify';

const router = Router();

const verifyStepSchema = z.object({
  step: z.coerce.number().int().min(1).max(2),
  doc_ref: z.string().trim().min(3, 'Vui lòng cung cấp đường dẫn/mã hồ sơ xác thực').max(255),
  bio: z.string().trim().max(2000).optional(),
  hourly_rate: z.coerce.number().min(50000).max(2000000).optional(),
  subjects: z.array(z.string().trim().min(1)).optional(),
});

const reviewMentorSchema = z.object({
  decision: z.enum(['VERIFIED_ACTIVE', 'REJECTED', 'SUSPENDED', 'STEP3_FINAL_APPROVAL']),
  note: z.string().trim().max(500).optional(),
});

// GET /api/mentors — Chỉ hiển thị công khai các Cố vấn đã xác thực bước 3 (VERIFIED_ACTIVE)
router.get('/', async (req: Request, res: Response): Promise<void> => {
  try {
    const mentorType = req.query.mentor_type ? String(req.query.mentor_type) : null;
    const subjectCode = req.query.subject ? String(req.query.subject).toUpperCase() : null;

    const conditions: string[] = ["mp.verification_status = 'VERIFIED_ACTIVE'", 'u.is_active = TRUE'];
    const params: unknown[] = [];

    if (mentorType && ['HSG', 'UNIVERSITY_STUDENT', 'TEACHER'].includes(mentorType)) {
      conditions.push('mp.mentor_type = ?');
      params.push(mentorType);
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT u.id AS user_id, u.full_name, u.school_name,
              mp.mentor_type, mp.bio, mp.subjects_json, mp.hourly_rate,
              mp.verification_step, mp.verification_status, mp.rating_avg, mp.bonus_points,
              COALESCE(mp.active_mentor_plan_code, 'MENTOR_FREE') AS active_mentor_plan_code,
              (SELECT COUNT(*) FROM tutoring_sessions ts WHERE ts.mentor_id = u.id AND ts.status = 'VERIFIED_DONE') AS verified_sessions_count,
              (SELECT COUNT(*) FROM reverse_proof_submissions rps
                 INNER JOIN tutoring_sessions ts2 ON ts2.id = rps.session_id
                 WHERE ts2.mentor_id = u.id) AS total_reverse_proofs,
              (SELECT COUNT(*) FROM reverse_proof_submissions rps
                 INNER JOIN tutoring_sessions ts3 ON ts3.id = rps.session_id
                 WHERE ts3.mentor_id = u.id AND rps.ai_mastery_score >= 70) AS passed_reverse_proofs
       FROM mentor_profiles mp
       INNER JOIN users u ON u.id = mp.user_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY FIELD(COALESCE(mp.active_mentor_plan_code, 'MENTOR_FREE'), 'MENTOR_MASTER', 'MENTOR_PRO', 'MENTOR_FREE') ASC, mp.rating_avg DESC, mp.bonus_points DESC`,
      params
    );

    const enriched = rows.map((r): Record<string, unknown> => {
      const totalRp = Number(r.total_reverse_proofs || 0);
      const passedRp = Number(r.passed_reverse_proofs || 0);
      return {
        ...r,
        verified_sessions_count: Number(r.verified_sessions_count || 0),
        reverse_proof_pass_rate: totalRp > 0 ? Math.round((passedRp / totalRp) * 100) : 100,
      };
    });

    const mentors = subjectCode
      ? enriched.filter((r) => {
          const list = Array.isArray(r.subjects_json) ? r.subjects_json : [];
          return list.map((s: unknown) => String(s).toUpperCase()).includes(subjectCode);
        })
      : enriched;

    res.status(200).json({ mentors });
  } catch (error) {
    console.error('[mentors] GET Error:', error);
    res.status(500).json({ error: 'Không thể tải danh sách Cố vấn đã xác thực.' });
  }
});

// GET /api/mentors/all — Dành cho SCHOOL_ADMIN & SUPER_ADMIN xem toàn bộ hồ sơ Cố vấn (chờ duyệt / đã duyệt / từ chối)
router.get(
  '/all',
  authenticateJWT,
  requireRoles('SCHOOL_ADMIN', 'SUPER_ADMIN'),
  async (_req: Request, res: Response): Promise<void> => {
    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT u.id AS user_id, u.full_name, u.email, u.school_name, u.is_active,
                mp.mentor_type, mp.bio, mp.subjects_json, mp.hourly_rate,
                mp.verification_step, mp.verification_status,
                mp.id_card_doc_ref, mp.credential_doc_ref,
                mp.rating_avg, mp.wallet_balance, mp.bonus_points
         FROM mentor_profiles mp
         INNER JOIN users u ON u.id = mp.user_id
         ORDER BY FIELD(mp.verification_status, 'STEP2_CREDENTIAL', 'STEP1_ID_REVIEW', 'STEP3_FINAL_APPROVAL', 'DRAFT', 'VERIFIED_ACTIVE', 'REJECTED', 'SUSPENDED'), u.id ASC`
      );
      res.status(200).json({ mentors: rows });
    } catch (error) {
      console.error('[mentors/all] Error:', error);
      res.status(500).json({ error: 'Không thể tải danh sách hồ sơ Cố vấn.' });
    }
  }
);

// GET /api/mentors/me — Cố vấn xem hồ sơ xác thực 3 bước, ví thù lao & điểm thưởng của mình
router.get(
  '/me',
  authenticateJWT,
  requireRoles('MENTOR', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT u.id AS user_id, u.full_name, u.email, u.school_name,
                mp.mentor_type, mp.bio, mp.subjects_json, mp.hourly_rate,
                mp.verification_step, mp.verification_status,
                mp.id_card_doc_ref, mp.credential_doc_ref,
                mp.rating_avg, mp.wallet_balance, mp.bonus_points,
                COALESCE(mp.active_mentor_plan_code, 'MENTOR_FREE') AS active_mentor_plan_code
         FROM mentor_profiles mp
         INNER JOIN users u ON u.id = mp.user_id
         WHERE mp.user_id = ?
         LIMIT 1`,
        [req.user!.id]
      );

      if (rows.length === 0) {
        res.status(200).json({ profile: null });
        return;
      }

      res.status(200).json({ profile: rows[0] });
    } catch (error) {
      console.error('[mentors/me] Error:', error);
      res.status(500).json({ error: 'Không thể tải hồ sơ Cố vấn.' });
    }
  }
);

// POST /api/mentors/verify-step — MENTOR nộp hồ sơ bước 1 (CCCD/Thẻ SV/HS) hoặc bước 2 (Chứng chỉ/Bảng điểm)
router.post(
  '/verify-step',
  authenticateJWT,
  requireRoles('MENTOR', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = verifyStepSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Hồ sơ xác thực Cố vấn không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const d = parsed.data;
    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT user_id, verification_step, verification_status, id_card_doc_ref, credential_doc_ref
         FROM mentor_profiles
         WHERE user_id = ?
         LIMIT 1`,
        [req.user!.id]
      );

      if (rows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy hồ sơ Cố vấn.' });
        return;
      }

      const current = rows[0];
      const nextStep = Math.max(Number(current.verification_step || 0), d.step);
      const nextStatus =
        d.step === 1 ? 'STEP1_ID_REVIEW' : 'STEP2_CREDENTIAL';

      const updates: string[] = ['verification_step = ?', 'verification_status = ?'];
      const params: unknown[] = [nextStep, nextStatus];

      if (d.step === 1) {
        updates.push('id_card_doc_ref = ?');
        params.push(d.doc_ref);
      } else {
        updates.push('credential_doc_ref = ?');
        params.push(d.doc_ref);
      }

      if (d.bio !== undefined) {
        updates.push('bio = ?');
        params.push(d.bio);
      }
      if (d.hourly_rate !== undefined) {
        updates.push('hourly_rate = ?');
        params.push(d.hourly_rate);
      }
      if (d.subjects !== undefined) {
        updates.push('subjects_json = ?');
        params.push(JSON.stringify(d.subjects));
      }

      params.push(req.user!.id);
      await pool.query(
        `UPDATE mentor_profiles SET ${updates.join(', ')} WHERE user_id = ?`,
        params
      );

      await writeAuditLog({
        userId: req.user!.id,
        action: `MENTOR_SUBMIT_VERIFY_STEP_${d.step}`,
        targetTable: 'mentor_profiles',
        targetId: req.user!.id,
        oldValue: {
          verification_step: current.verification_step,
          verification_status: current.verification_status,
        },
        newValue: {
          verification_step: nextStep,
          verification_status: nextStatus,
          doc_ref: d.doc_ref,
        },
      });

      res.status(200).json({
        message: `Đã nộp hồ sơ xác thực bước ${d.step} thành công! Chờ Ban chuyên môn/Quản trị xét duyệt.`,
        verification_step: nextStep,
        verification_status: nextStatus,
      });
    } catch (error) {
      console.error('[mentors/verify-step] Error:', error);
      res.status(500).json({ error: 'Không thể nộp hồ sơ xác thực Cố vấn.' });
    }
  }
);

// PATCH /api/mentors/:userId/review — SCHOOL_ADMIN & SUPER_ADMIN duyệt lên VERIFIED_ACTIVE hoặc REJECTED
router.patch(
  '/:userId/review',
  authenticateJWT,
  requireRoles('SCHOOL_ADMIN', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const targetUserId = Number(req.params.userId);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      res.status(400).json({ error: 'Mã Cố vấn không hợp lệ.' });
      return;
    }

    const parsed = reviewMentorSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Quyết định duyệt Cố vấn không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const { decision, note } = parsed.data;
    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT mp.user_id, mp.verification_step, mp.verification_status, u.full_name
         FROM mentor_profiles mp
         INNER JOIN users u ON u.id = mp.user_id
         WHERE mp.user_id = ?
         LIMIT 1`,
        [targetUserId]
      );

      if (rows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy hồ sơ Cố vấn cần duyệt.' });
        return;
      }

      const old = rows[0];
      const newStep =
        decision === 'VERIFIED_ACTIVE' || decision === 'STEP3_FINAL_APPROVAL'
          ? 3
          : Number(old.verification_step || 0);

      await pool.query(
        `UPDATE mentor_profiles
         SET verification_step = ?, verification_status = ?, verified_by = ?
         WHERE user_id = ?`,
        [newStep, decision, req.user!.id, targetUserId]
      );

      await writeAuditLog({
        userId: req.user!.id,
        action: 'REVIEW_MENTOR_VERIFICATION',
        targetTable: 'mentor_profiles',
        targetId: targetUserId,
        oldValue: {
          verification_step: old.verification_step,
          verification_status: old.verification_status,
        },
        newValue: {
          verification_step: newStep,
          verification_status: decision,
          verified_by: req.user!.id,
          note: note ?? null,
        },
      });

      void sendNotification({
        userId: targetUserId,
        type: 'MENTOR',
        title:
          decision === 'VERIFIED_ACTIVE'
            ? 'Hồ sơ Cố vấn 3 bước của bạn đã được phê duyệt!'
            : `Cập nhật trạng thái hồ sơ Cố vấn: ${decision}`,
        body:
          decision === 'VERIFIED_ACTIVE'
            ? 'Chúc mừng bạn đã đạt chứng nhận Cố vấn 3 bước trên KIOSTUDY và có thể nhận lịch học thử từ học sinh ngay hôm nay.'
            : `Ban chuyên môn đã cập nhật hồ sơ của bạn sang ${decision}${note ? ` (Ghi chú: ${note})` : ''}.`,
        linkUrl: '/mentor-portal',
        createdBy: req.user!.id,
      });

      res.status(200).json({
        message: `Đã cập nhật trạng thái Cố vấn ${old.full_name} sang ${decision}.`,
        user_id: targetUserId,
        verification_step: newStep,
        verification_status: decision,
      });
    } catch (error) {
      console.error('[mentors/:userId/review] Error:', error);
      res.status(500).json({ error: 'Không thể duyệt hồ sơ Cố vấn.' });
    }
  }
);

export default router;
