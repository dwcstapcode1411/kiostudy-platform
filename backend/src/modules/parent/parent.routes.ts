import { Router, Request, Response } from 'express';
import { RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import { authenticateJWT, requireRoles } from '../../middleware/auth';
import { getEffectiveUserPlan } from '../../utils/subscription';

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

      // Kiểm tra xem bản thân Phụ huynh có gói PRO / COMBO_PRO_5 / PARENT_REPORT_ADDON đang còn hiệu lực không
      const [parentActiveSubs] = await pool.query<RowDataPacket[]>(
        `SELECT sp.code, sp.name, sp.effective_tier
         FROM subscriptions s
         INNER JOIN subscription_plans sp ON sp.id = s.plan_id
         WHERE s.user_id = ?
           AND s.status IN ('ACTIVE', 'TRIAL')
           AND (s.expires_at IS NULL OR s.expires_at > NOW())
         ORDER BY s.id DESC`,
        [req.user!.id]
      );
      const parentHasProOrAddon =
        isSuperAdmin ||
        parentActiveSubs.some((ps) => {
          const c = String(ps.code).toUpperCase();
          const et = String(ps.effective_tier || '').toUpperCase();
          return c === 'PRO' || c === 'COMBO_PRO_5' || c === 'PARENT_REPORT_ADDON' || et === 'PRO';
        });
      const parentSourcePlanName =
        parentActiveSubs.find((ps) => {
          const c = String(ps.code).toUpperCase();
          const et = String(ps.effective_tier || '').toUpperCase();
          return c === 'COMBO_PRO_5' || c === 'PRO' || c === 'PARENT_REPORT_ADDON' || et === 'PRO';
        })?.name || null;

      const [doneSessions] = await pool.query<RowDataPacket[]>(
        `SELECT student_id, COUNT(*) AS completed_sessions
         FROM tutoring_sessions
         WHERE student_id IN (?) AND status = 'VERIFIED_DONE'
         GROUP BY student_id`,
        [studentIds]
      );

      const [examSubmissions] = await pool.query<RowDataPacket[]>(
        `SELECT es.id, es.exam_id, es.student_id, es.score, es.total_correct, es.total_questions,
                es.proctor_mode, es.proctor_warnings_count, es.tab_switch_count,
                es.fullscreen_exit_count, es.auto_submitted_by_proctor,
                es.terminated_reason, es.proctor_events_json, es.submitted_at,
                e.title AS exam_title, e.exam_category, sg.subject_name
         FROM exam_submissions es
         INNER JOIN exams e ON e.id = es.exam_id
         LEFT JOIN subjects_grades sg ON sg.id = e.subject_grade_id
         WHERE es.student_id IN (?)
         ORDER BY es.submitted_at DESC, es.id DESC
         LIMIT 60`,
        [studentIds]
      );

      const children = await Promise.all(
        linkedStudents.map(async (st) => {
          const sId = Number(st.student_id);
          const childEffectivePlan = await getEffectiveUserPlan(pool, sId, 'STUDENT');
          const doneRow = doneSessions.find((d) => Number(d.student_id) === sId);

          const unlockedByChildPro = childEffectivePlan.effective_tier === 'PRO';
          const advancedUnlocked = unlockedByChildPro || parentHasProOrAddon;

          let advancedSource: string | null = null;
          if (unlockedByChildPro) {
            advancedSource =
              childEffectivePlan.source === 'COMBO'
                ? `Đã mở khóa qua ${childEffectivePlan.plan_name}`
                : `Đã mở khóa qua ${childEffectivePlan.plan_name}`;
          } else if (parentHasProOrAddon) {
            advancedSource = parentSourcePlanName
              ? `Đã mở khóa qua ${String(parentSourcePlanName)}`
              : 'Đã mở khóa quyền Quản trị';
          }

          return {
            student: st,
            subscription: {
              plan_code: childEffectivePlan.plan_code,
              plan_name: childEffectivePlan.plan_name,
              effective_tier: childEffectivePlan.effective_tier,
              status: childEffectivePlan.status,
              daily_ai_limit: childEffectivePlan.daily_ai_limit,
              source: childEffectivePlan.source,
              combo_group_id: childEffectivePlan.combo_group_id,
              combo_group_name: childEffectivePlan.combo_group_name,
            },
            advanced_reports_unlocked: advancedUnlocked,
            advanced_reports_source: advancedSource,
            completed_sessions_count: Number(doneRow?.completed_sessions || 0),
            reports: reports.filter((r) => Number(r.student_id) === sId),
            diagnoses: diagnoses.filter((d) => Number(d.student_id) === sId),
            reverse_proofs: reverseProofs
              .filter((rp) => Number(rp.student_id) === sId)
              .map((rp) => ({ ...rp, mentor_approved: Boolean(rp.mentor_approved) })),
            contracts: contracts.filter((c) => Number(c.student_id) === sId),
            exam_submissions: examSubmissions
              .filter((es) => Number(es.student_id) === sId)
              .map((es) => {
                let events: unknown[] = [];
                if (Array.isArray(es.proctor_events_json)) {
                  events = es.proctor_events_json;
                } else if (typeof es.proctor_events_json === 'string') {
                  try {
                    const parsed = JSON.parse(es.proctor_events_json);
                    if (Array.isArray(parsed)) events = parsed;
                  } catch {
                    events = [];
                  }
                }
                return {
                  id: Number(es.id),
                  exam_id: Number(es.exam_id),
                  exam_title: String(es.exam_title || ''),
                  exam_category: String(es.exam_category || ''),
                  subject_name: es.subject_name ? String(es.subject_name) : null,
                  score: Number(es.score || 0),
                  total_correct: Number(es.total_correct || 0),
                  total_questions: Number(es.total_questions || 0),
                  proctor_mode: String(es.proctor_mode || 'STANDARD'),
                  proctor_warnings_count: Number(es.proctor_warnings_count || 0),
                  tab_switch_count: Number(es.tab_switch_count || 0),
                  fullscreen_exit_count: Number(es.fullscreen_exit_count || 0),
                  auto_submitted_by_proctor: Boolean(es.auto_submitted_by_proctor),
                  terminated_reason: es.terminated_reason ? String(es.terminated_reason) : null,
                  proctor_events_json: events,
                  submitted_at: es.submitted_at,
                };
              }),
          };
        })
      );

      res.status(200).json({ children });
    } catch (error) {
      console.error('[parent/reports] Error:', error);
      res.status(500).json({ error: 'Không thể tải báo cáo Phụ huynh.' });
    }
  }
);

export default router;
