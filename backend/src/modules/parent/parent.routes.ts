import { Router, Request, Response } from 'express';
import { RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import { authenticateJWT, requireRoles } from '../../middleware/auth';

const router = Router();

// GET /api/parent/reports — Phụ huynh xem báo cáo chuyên cần, 3 trục lỗi nhận thức, lịch sử Bằng chứng ngược & hợp đồng của con
router.get(
  '/reports',
  authenticateJWT,
  requireRoles('PARENT', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const isSuperAdmin = req.user!.role === 'SUPER_ADMIN';
      const studentFilter = req.query.student_id ? Number(req.query.student_id) : null;

      const [linkedStudents] = await pool.query<RowDataPacket[]>(
        `SELECT psl.id AS link_id, psl.invite_code, psl.relationship, psl.linked_at,
                s.id AS student_id, s.full_name, s.email, s.school_name,
                sp.grade_level, sp.target_exam, sp.xp_points, sp.streak_days, sp.last_study_date
         FROM parent_student_links psl
         INNER JOIN users s ON s.id = psl.student_id
         LEFT JOIN student_profiles sp ON sp.user_id = s.id
         WHERE psl.status = 'LINKED'
         ${isSuperAdmin ? '' : 'AND psl.parent_id = ?'}
         ${studentFilter ? 'AND s.id = ?' : ''}`,
        [
          ...(isSuperAdmin ? [] : [req.user!.id]),
          ...(studentFilter ? [studentFilter] : []),
        ]
      );

      if (linkedStudents.length === 0) {
        res.status(200).json({
          message: 'Chưa có học sinh nào được liên kết với tài khoản phụ huynh này.',
          children: [],
        });
        return;
      }

      const studentIds = linkedStudents.map((s) => Number(s.student_id));

      const [reports] = await pool.query<RowDataPacket[]>(
        `SELECT * FROM parent_reports
         WHERE student_id IN (?)
         ORDER BY created_at DESC, id DESC`,
        [studentIds]
      );

      const [diagnoses] = await pool.query<RowDataPacket[]>(
        `SELECT d.id, d.student_id, d.source_type, d.summary_text,
                d.concept_gap_pct, d.operation_gap_pct, d.comprehension_gap_pct,
                d.root_cause, d.created_at, sg.subject_name
         FROM ai_diagnoses d
         LEFT JOIN subjects_grades sg ON sg.id = d.subject_grade_id
         WHERE d.student_id IN (?)
         ORDER BY d.created_at DESC`,
        [studentIds]
      );

      const [reverseProofs] = await pool.query<RowDataPacket[]>(
        `SELECT rps.id, rps.session_id, rps.student_id, rps.explanation_text,
                rps.ai_mastery_score, rps.ai_feedback_json, rps.mentor_approved, rps.submitted_at,
                ts.session_type, ts.status AS session_status, m.full_name AS mentor_name
         FROM reverse_proof_submissions rps
         INNER JOIN tutoring_sessions ts ON ts.id = rps.session_id
         INNER JOIN users m ON m.id = ts.mentor_id
         WHERE rps.student_id IN (?)
         ORDER BY rps.submitted_at DESC`,
        [studentIds]
      );

      const [contracts] = await pool.query<RowDataPacket[]>(
        `SELECT c.id, c.contract_code, c.student_id, c.mentor_id, c.mode,
                c.session_count, c.price_per_session, c.platform_fee_pct, c.escrow_balance, c.status,
                c.parent_signed_at, c.student_signed_at, c.mentor_signed_at,
                m.full_name AS mentor_name, sg.subject_name
         FROM contracts_3party c
         INNER JOIN users m ON m.id = c.mentor_id
         LEFT JOIN subjects_grades sg ON sg.id = c.subject_grade_id
         WHERE c.student_id IN (?)
         ORDER BY c.created_at DESC`,
        [studentIds]
      );

      const [subs] = await pool.query<RowDataPacket[]>(
        `SELECT s.user_id, s.status, sp.code AS plan_code, sp.name AS plan_name
         FROM subscriptions s
         INNER JOIN subscription_plans sp ON sp.id = s.plan_id
         WHERE s.user_id IN (?)
         ORDER BY FIELD(s.status, 'ACTIVE', 'TRIAL', 'EXPIRED', 'CANCELLED'), s.id DESC`,
        [studentIds]
      );

      const [doneSessions] = await pool.query<RowDataPacket[]>(
        `SELECT student_id, COUNT(*) AS completed_sessions
         FROM tutoring_sessions
         WHERE student_id IN (?) AND status = 'VERIFIED_DONE'
         GROUP BY student_id`,
        [studentIds]
      );

      const children = linkedStudents.map((st) => {
        const sId = Number(st.student_id);
        const childSub = subs.find((sub) => Number(sub.user_id) === sId) || null;
        const doneRow = doneSessions.find((d) => Number(d.student_id) === sId);
        return {
          student: st,
          subscription: childSub,
          completed_sessions_count: Number(doneRow?.completed_sessions || 0),
          reports: reports.filter((r) => Number(r.student_id) === sId),
          diagnoses: diagnoses.filter((d) => Number(d.student_id) === sId),
          reverse_proofs: reverseProofs
            .filter((rp) => Number(rp.student_id) === sId)
            .map((rp) => ({ ...rp, mentor_approved: Boolean(rp.mentor_approved) })),
          contracts: contracts.filter((c) => Number(c.student_id) === sId),
        };
      });

      res.status(200).json({ children });
    } catch (error) {
      console.error('[parent/reports] Error:', error);
      res.status(500).json({ error: 'Không thể tải báo cáo Phụ huynh.' });
    }
  }
);

export default router;
