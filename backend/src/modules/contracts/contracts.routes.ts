import { Router, Request, Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import {
  authenticateJWT,
  requireRoles,
  writeAuditLog,
} from '../../middleware/auth';
import { gradeAndPersistReverseProof } from '../ai-engine/aiService';
import { sanitizeMaskedMessage } from './piiFilter';
import { emitContractChatMessage } from '../realtime/socket';
import { sendNotification } from '../../utils/notify';
import { assertChannelAccess } from './chatAttachments.routes';

const router = Router();

const ALLOWED_CHAT_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

const chatUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024 },
});

const trialSessionSchema = z.object({
  mentor_id: z.coerce.number().int().positive(),
  student_id: z.coerce.number().int().positive().optional(),
  diagnosis_id: z.coerce.number().int().positive().optional().nullable(),
  scheduled_at: z.string().min(8),
  location_mode: z.enum(['ONLINE_ROOM', 'SCHOOL_LIBRARY']).default('ONLINE_ROOM'),
  focus_gap_note: z.string().trim().max(1000).optional(),
});

const createContractSchema = z.object({
  student_id: z.coerce.number().int().positive(),
  parent_id: z.coerce.number().int().positive(),
  mentor_id: z.coerce.number().int().positive(),
  subject_grade_id: z.coerce.number().int().positive().optional().nullable(),
  mode: z.enum(['ONE_ON_ONE', 'CLUSTER_1_N']).default('ONE_ON_ONE'),
  session_count: z.coerce.number().int().min(1).max(12).default(4),
  price_per_session: z.coerce.number().min(50000).max(5000000),
  platform_fee_pct: z.coerce.number().min(5).max(15).optional().default(12),
  trial_session_id: z.coerce.number().int().positive().optional().nullable(),
});

const chatPostSchema = z.object({
  receiver_id: z.coerce.number().int().positive(),
  content: z.string().trim().min(1, 'Nội dung tin nhắn không được trống').max(2000),
});

const reverseProofSchema = z.object({
  explanation_text: z.string().trim().min(15, 'Giải thích Bằng chứng ngược tối thiểu 15 ký tự').max(5000),
  audio_transcript: z.string().trim().max(5000).optional().nullable(),
  ai_mastery_score: z.coerce.number().int().min(0).max(100).optional(),
});

const mentorConfirmSchema = z.object({
  mentor_feedback: z.string().trim().max(1500).optional(),
});

function generateCode(prefix: string): string {
  const rand = Math.floor(100000 + Math.random() * 900000);
  return `${prefix}-${new Date().getFullYear()}-${rand}`;
}

function toMySqlDatetime(isoOrSql: string): string {
  const d = new Date(isoOrSql);
  if (Number.isNaN(d.getTime())) {
    return isoOrSql;
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

// GET /api/contracts — Danh sách hợp đồng của người dùng hiện tại
router.get('/', authenticateJWT, async (req: Request, res: Response): Promise<void> => {
  try {
    const isAdmin = req.user!.role === 'SUPER_ADMIN' || req.user!.role === 'SCHOOL_ADMIN';
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT c.*,
              s.full_name AS student_name,
              p.full_name AS parent_name,
              m.full_name AS mentor_name,
              sg.subject_name, sg.grade_level
       FROM contracts_3party c
       INNER JOIN users s ON s.id = c.student_id
       INNER JOIN users p ON p.id = c.parent_id
       INNER JOIN users m ON m.id = c.mentor_id
       LEFT JOIN subjects_grades sg ON sg.id = c.subject_grade_id
       ${isAdmin ? '' : 'WHERE c.student_id = ? OR c.parent_id = ? OR c.mentor_id = ?'}
       ORDER BY c.created_at DESC`,
      isAdmin ? [] : [req.user!.id, req.user!.id, req.user!.id]
    );

    res.status(200).json({ contracts: rows });
  } catch (error) {
    console.error('[contracts] GET Error:', error);
    res.status(500).json({ error: 'Không thể tải danh sách Hợp đồng 3 bên.' });
  }
});

// GET /api/contracts/sessions — Danh sách các buổi học thử & buổi học hợp đồng kèm Bằng chứng ngược & 3 trục lỗi AI
router.get('/sessions', authenticateJWT, async (req: Request, res: Response): Promise<void> => {
  try {
    const role = req.user!.role;
    const isAdmin = role === 'SUPER_ADMIN' || role === 'SCHOOL_ADMIN';

    let whereSql = '';
    const params: unknown[] = [];

    if (!isAdmin) {
      if (role === 'PARENT') {
        whereSql = `WHERE ts.student_id IN (
          SELECT student_id FROM parent_student_links WHERE parent_id = ? AND status = 'LINKED'
        )`;
        params.push(req.user!.id);
      } else {
        whereSql = 'WHERE ts.student_id = ? OR ts.mentor_id = ?';
        params.push(req.user!.id, req.user!.id);
      }
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ts.*,
              s.full_name AS student_name, s.school_name AS student_school,
              m.full_name AS mentor_name,
              c.contract_code,
              rps.id AS reverse_proof_id, rps.explanation_text AS reverse_proof_text,
              rps.ai_mastery_score, rps.ai_feedback_json, rps.mentor_approved,
              (SELECT d.concept_gap_pct FROM ai_diagnoses d WHERE d.student_id = ts.student_id ORDER BY d.created_at DESC LIMIT 1) AS concept_gap_pct,
              (SELECT d.operation_gap_pct FROM ai_diagnoses d WHERE d.student_id = ts.student_id ORDER BY d.created_at DESC LIMIT 1) AS operation_gap_pct,
              (SELECT d.comprehension_gap_pct FROM ai_diagnoses d WHERE d.student_id = ts.student_id ORDER BY d.created_at DESC LIMIT 1) AS comprehension_gap_pct
       FROM tutoring_sessions ts
       INNER JOIN users s ON s.id = ts.student_id
       INNER JOIN users m ON m.id = ts.mentor_id
       LEFT JOIN contracts_3party c ON c.id = ts.contract_id
       LEFT JOIN reverse_proof_submissions rps ON rps.session_id = ts.id
       ${whereSql}
       ORDER BY ts.scheduled_at DESC, ts.id DESC`,
      params
    );

    res.status(200).json({
      sessions: rows.map((r) => ({
        ...r,
        mentor_approved: Boolean(r.mentor_approved),
      })),
    });
  } catch (error) {
    console.error('[contracts/sessions] GET Error:', error);
    res.status(500).json({ error: 'Không thể tải danh sách buổi học.' });
  }
});

// GET /api/contracts/:id — Chi tiết 1 Hợp đồng 3 bên kèm các buổi học & Bằng chứng ngược
router.get('/:id', authenticateJWT, async (req: Request, res: Response): Promise<void> => {
  const contractId = Number(req.params.id);
  if (!Number.isInteger(contractId) || contractId <= 0) {
    res.status(400).json({ error: 'Mã hợp đồng không hợp lệ.' });
    return;
  }

  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT c.*,
              s.full_name AS student_name, s.email AS student_email, s.school_name AS student_school,
              p.full_name AS parent_name, p.email AS parent_email,
              m.full_name AS mentor_name, m.email AS mentor_email,
              sg.subject_name, sg.grade_level
       FROM contracts_3party c
       INNER JOIN users s ON s.id = c.student_id
       INNER JOIN users p ON p.id = c.parent_id
       INNER JOIN users m ON m.id = c.mentor_id
       LEFT JOIN subjects_grades sg ON sg.id = c.subject_grade_id
       WHERE c.id = ?
       LIMIT 1`,
      [contractId]
    );

    if (rows.length === 0) {
      res.status(404).json({ error: 'Không tìm thấy hợp đồng.' });
      return;
    }

    const contract = rows[0];
    const isAllowed =
      req.user!.role === 'SUPER_ADMIN' ||
      req.user!.role === 'SCHOOL_ADMIN' ||
      [Number(contract.student_id), Number(contract.parent_id), Number(contract.mentor_id)].includes(
        req.user!.id
      );

    if (!isAllowed) {
      res.status(403).json({ error: 'Bạn không có quyền truy cập Hợp đồng 3 bên này.' });
      return;
    }

    const [sessions] = await pool.query<RowDataPacket[]>(
      `SELECT ts.*,
              rps.id AS reverse_proof_id, rps.explanation_text AS reverse_proof_text,
              rps.ai_mastery_score, rps.ai_feedback_json, rps.mentor_approved, rps.submitted_at AS reverse_proof_submitted_at
       FROM tutoring_sessions ts
       LEFT JOIN reverse_proof_submissions rps ON rps.session_id = ts.id
       WHERE ts.contract_id = ?
       ORDER BY ts.scheduled_at ASC, ts.id ASC`,
      [contractId]
    );

    res.status(200).json({
      contract,
      sessions: sessions.map((s) => ({
        ...s,
        mentor_approved: Boolean(s.mentor_approved),
      })),
    });
  } catch (error) {
    console.error('[contracts/:id] GET Error:', error);
    res.status(500).json({ error: 'Không thể tải chi tiết Hợp đồng 3 bên.' });
  }
});

// POST /api/contracts/trial-session — Đặt 01 buổi học thử (TRIAL)
router.post(
  '/trial-session',
  authenticateJWT,
  requireRoles('STUDENT', 'PARENT', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = trialSessionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Thông tin đặt buổi học thử không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const d = parsed.data;
    try {
      const [mentorRows] = await pool.query<RowDataPacket[]>(
        `SELECT mp.user_id, mp.verification_status, u.full_name
         FROM mentor_profiles mp
         INNER JOIN users u ON u.id = mp.user_id
         WHERE mp.user_id = ?
         LIMIT 1`,
        [d.mentor_id]
      );

      if (mentorRows.length === 0 || mentorRows[0].verification_status !== 'VERIFIED_ACTIVE') {
        res.status(400).json({
          error: 'Chỉ được đặt học thử với Cố vấn đã hoàn tất xác thực 3 bước (VERIFIED_ACTIVE).',
        });
        return;
      }

      let studentId = req.user!.role === 'STUDENT' ? req.user!.id : d.student_id || 0;
      if (req.user!.role === 'PARENT') {
        const [links] = await pool.query<RowDataPacket[]>(
          `SELECT student_id FROM parent_student_links
           WHERE parent_id = ? AND status = 'LINKED'
           ${studentId ? 'AND student_id = ?' : ''}
           LIMIT 1`,
          studentId ? [req.user!.id, studentId] : [req.user!.id]
        );
        if (links.length === 0) {
          res.status(403).json({ error: 'Phụ huynh chưa liên kết với học sinh này.' });
          return;
        }
        studentId = Number(links[0].student_id);
      }

      if (!studentId) {
        res.status(400).json({ error: 'Thiếu mã học sinh cho buổi học thử.' });
        return;
      }

      const [insertRes] = await pool.query<ResultSetHeader>(
        `INSERT INTO tutoring_sessions
          (contract_id, student_id, mentor_id, diagnosis_id, session_type, scheduled_at, location_mode, focus_gap_note, status)
         VALUES (NULL, ?, ?, ?, 'TRIAL', ?, ?, ?, 'SCHEDULED')`,
        [
          studentId,
          d.mentor_id,
          d.diagnosis_id ?? null,
          toMySqlDatetime(d.scheduled_at),
          d.location_mode,
          d.focus_gap_note ?? 'Buổi học thử đánh giá lỗ hổng kiến thức 3 trục cùng Cố vấn.',
        ]
      );

      await writeAuditLog({
        userId: req.user!.id,
        action: 'BOOK_TRIAL_SESSION',
        targetTable: 'tutoring_sessions',
        targetId: insertRes.insertId,
        newValue: {
          student_id: studentId,
          mentor_id: d.mentor_id,
          location_mode: d.location_mode,
        },
      });

      res.status(201).json({
        message: `Đã đặt buổi học thử thành công với Cố vấn ${mentorRows[0].full_name}!`,
        session: {
          id: insertRes.insertId,
          session_type: 'TRIAL',
          student_id: studentId,
          mentor_id: d.mentor_id,
          location_mode: d.location_mode,
          scheduled_at: d.scheduled_at,
          status: 'SCHEDULED',
        },
      });
    } catch (error) {
      console.error('[contracts/trial-session] Error:', error);
      res.status(500).json({ error: 'Không thể đặt buổi học thử.' });
    }
  }
);

// POST /api/contracts — Khởi tạo Hợp đồng cam kết 3 bên (PH – HS – GS)
router.post(
  '/',
  authenticateJWT,
  requireRoles('STUDENT', 'PARENT', 'MENTOR', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = createContractSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Thông tin Hợp đồng 3 bên không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const d = parsed.data;
    try {
      const [mentorRows] = await pool.query<RowDataPacket[]>(
        `SELECT verification_status FROM mentor_profiles WHERE user_id = ? LIMIT 1`,
        [d.mentor_id]
      );
      if (mentorRows.length === 0 || mentorRows[0].verification_status !== 'VERIFIED_ACTIVE') {
        res.status(400).json({
          error: 'Cố vấn phải đạt trạng thái VERIFIED_ACTIVE trước khi lập hợp đồng 3 bên.',
        });
        return;
      }

      const contractCode = generateCode('HD-KIO');
      const [mentorPlanRows] = await pool.query<RowDataPacket[]>(
        `SELECT COALESCE(sp.platform_fee_discount_pct, 0) AS discount_pct
         FROM mentor_profiles mp
         LEFT JOIN subscription_plans sp ON sp.code = mp.active_mentor_plan_code AND sp.target_role = 'MENTOR'
         WHERE mp.user_id = ?
         LIMIT 1`,
        [d.mentor_id]
      );
      const discountPct = Number(mentorPlanRows[0]?.discount_pct || 0);
      const effectiveFeePct = Math.max(5, Number((d.platform_fee_pct - discountPct).toFixed(2)));

      const [result] = await pool.query<ResultSetHeader>(
        `INSERT INTO contracts_3party
          (contract_code, student_id, parent_id, mentor_id, subject_grade_id, mode,
           session_count, price_per_session, platform_fee_pct, escrow_balance, trial_session_id, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0.00, ?, 'PENDING_SIGN')`,
        [
          contractCode,
          d.student_id,
          d.parent_id,
          d.mentor_id,
          d.subject_grade_id ?? null,
          d.mode,
          d.session_count,
          d.price_per_session,
          effectiveFeePct,
          d.trial_session_id ?? null,
        ]
      );

      await writeAuditLog({
        userId: req.user!.id,
        action: 'CREATE_3PARTY_CONTRACT',
        targetTable: 'contracts_3party',
        targetId: result.insertId,
        newValue: {
          contract_code: contractCode,
          student_id: d.student_id,
          parent_id: d.parent_id,
          mentor_id: d.mentor_id,
          session_count: d.session_count,
          price_per_session: d.price_per_session,
          platform_fee_pct: effectiveFeePct,
          mentor_fee_discount_pct: discountPct,
        },
      });

      res.status(201).json({
        message: 'Đã khởi tạo Hợp đồng cam kết 3 bên (chờ đủ 3 chữ ký điện tử)!',
        contract: {
          id: result.insertId,
          contract_code: contractCode,
          status: 'PENDING_SIGN',
          session_count: d.session_count,
          price_per_session: d.price_per_session,
          platform_fee_pct: effectiveFeePct,
          mentor_fee_discount_pct: discountPct,
          total_escrow_required: d.session_count * d.price_per_session,
        },
      });
    } catch (error) {
      console.error('[contracts] POST Error:', error);
      res.status(500).json({ error: 'Không thể khởi tạo Hợp đồng 3 bên.' });
    }
  }
);

// PATCH /api/contracts/:id/sign — Ký điện tử từng bên (PARENT, STUDENT, MENTOR)
router.patch(
  '/:id/sign',
  authenticateJWT,
  requireRoles('PARENT', 'STUDENT', 'MENTOR', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const contractId = Number(req.params.id);
    if (!Number.isInteger(contractId) || contractId <= 0) {
      res.status(400).json({ error: 'Mã hợp đồng không hợp lệ.' });
      return;
    }

    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT * FROM contracts_3party WHERE id = ? LIMIT 1`,
        [contractId]
      );
      if (rows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy hợp đồng.' });
        return;
      }

      const c = rows[0];
      let signColumn: 'parent_signed_at' | 'student_signed_at' | 'mentor_signed_at' | null = null;

      if (req.user!.role === 'PARENT' && Number(c.parent_id) === req.user!.id) {
        signColumn = 'parent_signed_at';
      } else if (req.user!.role === 'STUDENT' && Number(c.student_id) === req.user!.id) {
        signColumn = 'student_signed_at';
      } else if (req.user!.role === 'MENTOR' && Number(c.mentor_id) === req.user!.id) {
        signColumn = 'mentor_signed_at';
      } else if (req.user!.role === 'SUPER_ADMIN') {
        const party = String(req.body?.party || '').toUpperCase();
        if (party === 'PARENT') signColumn = 'parent_signed_at';
        else if (party === 'STUDENT') signColumn = 'student_signed_at';
        else if (party === 'MENTOR') signColumn = 'mentor_signed_at';
      }

      if (!signColumn) {
        res.status(403).json({
          error: 'Bạn không thuộc các bên tham gia ký Hợp đồng 3 bên này.',
        });
        return;
      }

      await pool.query(
        `UPDATE contracts_3party SET ${signColumn} = NOW(), status = IF(status = 'DRAFT', 'PENDING_SIGN', status) WHERE id = ?`,
        [contractId]
      );

      const [updatedRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, contract_code, status, parent_signed_at, student_signed_at, mentor_signed_at
         FROM contracts_3party WHERE id = ? LIMIT 1`,
        [contractId]
      );
      const updated = updatedRows[0];
      const allSigned = Boolean(
        updated.parent_signed_at && updated.student_signed_at && updated.mentor_signed_at
      );

      await writeAuditLog({
        userId: req.user!.id,
        action: 'SIGN_3PARTY_CONTRACT',
        targetTable: 'contracts_3party',
        targetId: contractId,
        newValue: { signed_column: signColumn, all_signed: allSigned },
      });

      const notifyParties = [Number(c.parent_id), Number(c.student_id), Number(c.mentor_id)].filter(
        (uid) => uid > 0 && uid !== req.user!.id
      );
      for (const uid of notifyParties) {
        void sendNotification({
          userId: uid,
          type: 'CONTRACT',
          title: allSigned
            ? `Hợp đồng ${updated.contract_code} đã đủ 3 chữ ký!`
            : `Hợp đồng ${updated.contract_code} có chữ ký mới`,
          body: allSigned
            ? 'Cả 3 bên (Phụ huynh – Học sinh – Cố vấn) đã hoàn tất ký điện tử. Phụ huynh có thể nạp ký quỹ để kích hoạt lộ trình học.'
            : `${req.user!.full_name} vừa ký xác nhận điện tử trên Hợp đồng ${updated.contract_code}.`,
          linkUrl: `/contracts/${contractId}`,
          createdBy: req.user!.id,
        });
      }

      res.status(200).json({
        message: allSigned
          ? 'Đủ cả 3 chữ ký điện tử (PH – HS – GS)! Phụ huynh có thể ký quỹ Escrow để kích hoạt.'
          : 'Đã ghi nhận chữ ký điện tử thành công!',
        contract: updated,
        all_signed: allSigned,
      });
    } catch (error) {
      console.error('[contracts/:id/sign] Error:', error);
      res.status(500).json({ error: 'Không thể ký điện tử hợp đồng.' });
    }
  }
);

// POST /api/contracts/:id/pay-escrow — Phụ huynh ký quỹ (MySQL Transaction + SELECT FOR UPDATE) & tự sinh các buổi học
router.post(
  '/:id/pay-escrow',
  authenticateJWT,
  requireRoles('PARENT', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const contractId = Number(req.params.id);
    if (!Number.isInteger(contractId) || contractId <= 0) {
      res.status(400).json({ error: 'Mã hợp đồng không hợp lệ.' });
      return;
    }

    let conn: PoolConnection | null = null;
    try {
      conn = await pool.getConnection();
      await conn.beginTransaction();

      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT * FROM contracts_3party WHERE id = ? FOR UPDATE`,
        [contractId]
      );

      if (rows.length === 0) {
        await conn.rollback();
        conn.release();
        res.status(404).json({ error: 'Không tìm thấy hợp đồng.' });
        return;
      }

      const c = rows[0];
      if (req.user!.role === 'PARENT' && Number(c.parent_id) !== req.user!.id) {
        await conn.rollback();
        conn.release();
        res.status(403).json({ error: 'Bạn không phải Phụ huynh đứng tên hợp đồng này.' });
        return;
      }

      if (!c.parent_signed_at || !c.student_signed_at || !c.mentor_signed_at) {
        await conn.rollback();
        conn.release();
        res.status(400).json({
          error: 'Hợp đồng cần đủ 3 chữ ký điện tử (Phụ huynh – Học sinh – Cố vấn) trước khi ký quỹ.',
        });
        return;
      }

      if (c.status === 'IN_PROGRESS' || c.status === 'ESCROW_PAID' || c.status === 'COMPLETED') {
        await conn.rollback();
        conn.release();
        res.status(409).json({ error: 'Hợp đồng này đã được ký quỹ trước đó.' });
        return;
      }

      const sessionCount = Number(c.session_count);
      const pricePerSession = Number(c.price_per_session);
      const totalEscrow = Number((sessionCount * pricePerSession).toFixed(2));
      const txCode = generateCode('TX-ESCROW');

      await conn.query(
        `UPDATE contracts_3party
         SET escrow_balance = ?, status = 'IN_PROGRESS'
         WHERE id = ?`,
        [totalEscrow, contractId]
      );

      await conn.query(
        `INSERT INTO transactions (tx_code, user_id, related_contract_id, tx_type, amount, description)
         VALUES (?, ?, ?, 'ESCROW_DEPOSIT', ?, ?)`,
        [
          txCode,
          req.user!.id,
          contractId,
          totalEscrow,
          `Ký quỹ Escrow ${sessionCount} buổi cho Hợp đồng ${c.contract_code} (${pricePerSession.toLocaleString('vi-VN')}đ/buổi)`,
        ]
      );

      // Tự sinh các buổi tutoring_sessions (cách nhau 3 ngày)
      const generatedSessionIds: number[] = [];
      const baseTime = Date.now();
      for (let i = 1; i <= sessionCount; i += 1) {
        const scheduledDate = new Date(baseTime + i * 3 * 24 * 60 * 60 * 1000);
        const [sRes] = await conn.query<ResultSetHeader>(
          `INSERT INTO tutoring_sessions
            (contract_id, student_id, mentor_id, session_type, scheduled_at, location_mode, focus_gap_note, status)
           VALUES (?, ?, ?, 'CONTRACT', ?, 'ONLINE_ROOM', ?, 'SCHEDULED')`,
          [
            contractId,
            c.student_id,
            c.mentor_id,
            toMySqlDatetime(scheduledDate.toISOString()),
            `Buổi ${i}/${sessionCount} – Hợp đồng ${c.contract_code}`,
          ]
        );
        generatedSessionIds.push(sRes.insertId);
      }

      await conn.commit();
      conn.release();
      conn = null;

      await writeAuditLog({
        userId: req.user!.id,
        action: 'PAY_CONTRACT_ESCROW',
        targetTable: 'contracts_3party',
        targetId: contractId,
        oldValue: { status: c.status, escrow_balance: Number(c.escrow_balance) },
        newValue: {
          status: 'IN_PROGRESS',
          escrow_balance: totalEscrow,
          tx_code: txCode,
          generated_sessions: generatedSessionIds,
        },
      });

      res.status(200).json({
        message: `Đã ký quỹ Escrow ${totalEscrow.toLocaleString('vi-VN')}đ và tự động sinh ${sessionCount} buổi học!`,
        contract_id: contractId,
        contract_code: c.contract_code,
        status: 'IN_PROGRESS',
        escrow_balance: totalEscrow,
        tx_code: txCode,
        session_ids: generatedSessionIds,
      });
    } catch (error) {
      if (conn) {
        await conn.rollback();
        conn.release();
      }
      console.error('[contracts/:id/pay-escrow] Error:', error);
      res.status(500).json({ error: 'Không thể thực hiện giao dịch ký quỹ Escrow.' });
    }
  }
);

// GET /api/contracts/:id/document — Xuất dữ liệu chuẩn mẫu Hợp đồng cam kết 3 bên (PDF/In)
router.get(
  '/:id/document',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const contractId = Number(req.params.id);
    if (!Number.isInteger(contractId) || contractId <= 0) {
      res.status(400).json({ error: 'Mã hợp đồng không hợp lệ.' });
      return;
    }

    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT c.*,
                p.full_name AS parent_name, p.email AS parent_email,
                s.full_name AS student_name, s.email AS student_email, s.school_name AS student_school,
                sp.grade_level AS student_grade,
                m.full_name AS mentor_name, m.email AS mentor_email, m.school_name AS mentor_org,
                mp.mentor_type, mp.verification_status, mp.rating_avg,
                sg.subject_name
         FROM contracts_3party c
         INNER JOIN users p ON p.id = c.parent_id
         INNER JOIN users s ON s.id = c.student_id
         LEFT JOIN student_profiles sp ON sp.user_id = s.id
         INNER JOIN users m ON m.id = c.mentor_id
         LEFT JOIN mentor_profiles mp ON mp.user_id = m.id
         LEFT JOIN subjects_grades sg ON sg.id = c.subject_grade_id
         WHERE c.id = ?
         LIMIT 1`,
        [contractId]
      );

      if (rows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy Hợp đồng 3 bên.' });
        return;
      }

      const c = rows[0];
      const isParticipant =
        req.user!.role === 'SUPER_ADMIN' ||
        req.user!.role === 'SCHOOL_ADMIN' ||
        [Number(c.parent_id), Number(c.student_id), Number(c.mentor_id)].includes(req.user!.id);

      if (!isParticipant) {
        res.status(403).json({ error: 'Bạn không có quyền xem văn bản hợp đồng này.' });
        return;
      }

      const totalValue = Number(c.session_count) * Number(c.price_per_session);

      res.status(200).json({
        document_title: 'HỢP ĐỒNG CAM KẾT HỌC TẬP 3 BÊN (PHỤ HUYNH – HỌC SINH – CỐ VẤN)',
        platform: 'KIOSTUDY Platform – Hệ sinh thái Học tập Thông minh GDPT 2018',
        contract_code: c.contract_code,
        status: c.status,
        created_at: c.created_at,
        parties: {
          ben_a_parent: {
            id: Number(c.parent_id),
            full_name: c.parent_name,
            email: c.parent_email,
            signed_at: c.parent_signed_at,
          },
          ben_b_student: {
            id: Number(c.student_id),
            full_name: c.student_name,
            email: c.student_email,
            school_name: c.student_school,
            grade_level: c.student_grade,
            signed_at: c.student_signed_at,
          },
          ben_c_mentor: {
            id: Number(c.mentor_id),
            full_name: c.mentor_name,
            email: c.mentor_email,
            organization: c.mentor_org,
            mentor_type: c.mentor_type,
            verification_status: c.verification_status,
            signed_at: c.mentor_signed_at,
          },
        },
        financial_terms: {
          subject_name: c.subject_name || 'Ôn tập chuyên đề GDPT 2018',
          mode: c.mode,
          session_count: Number(c.session_count),
          price_per_session: Number(c.price_per_session),
          total_value: totalValue,
          platform_fee_pct: Number(c.platform_fee_pct),
          escrow_balance: Number(c.escrow_balance),
        },
        clauses: [
          'Điều 1 (Phương pháp sư phạm – Không làm hộ bài tập): Cố vấn cam kết hướng dẫn học sinh tự tư duy, củng cố lỗ hổng Khái niệm – Thao tác – Đọc hiểu theo chuẩn GDPT 2018; tuyệt đối không giải hộ hoặc làm bài tập thay cho học sinh.',
          'Điều 2 (Nghiệm thu bằng Bằng chứng ngược): Sau mỗi buổi học, Học sinh tự giải thích lại kiến thức vừa học (Bằng chứng ngược). Chỉ khi bài đạt chuẩn tối thiểu 70% và được Cố vấn xác nhận nghiệm thu, hệ thống mới giải ngân học phí buổi học đó từ quỹ ký quỹ Escrow.',
          `Điều 3 (Ký quỹ Escrow & Phí dịch vụ nền tảng): Tổng học phí chặng học được bảo vệ tại tài khoản ký quỹ KIOSTUDY. Khi mỗi buổi học hoàn tất nghiệm thu, hệ thống khấu trừ ${Number(c.platform_fee_pct)}% phí dịch vụ bảo vệ vận hành và giải ngân ${100 - Number(c.platform_fee_pct)}% trực tiếp vào ví Cố vấn.`,
          'Điều 4 (An toàn không gian học đường): Mọi trao đổi ngoài buổi học diễn ra trong kênh nhắn tin nội bộ KIOSTUDY có bảo vệ ẩn số điện thoại, tài khoản mạng xã hội và liên kết ngoài nhằm đảm bảo an toàn tuyệt đối cho học sinh.',
          'Điều 5 (Minh bạch tiến độ & Xử lý tranh chấp): Báo cáo chuyên cần, kết quả Bằng chứng ngược và biến động số dư ký quỹ được đồng bộ tự động tới tài khoản Phụ huynh. Trường hợp phát sinh gián đoạn hợp lý, số dư ký quỹ của các buổi chưa học được bảo lưu hoặc hoàn trả theo quy định.',
        ],
      });
    } catch (error) {
      console.error('[contracts/:id/document] Error:', error);
      res.status(500).json({ error: 'Không thể xuất dữ liệu Hợp đồng 3 bên.' });
    }
  }
);

// GET /api/contracts/chat/:channelKey
router.get(
  '/chat/:channelKey',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const channelKey = String(req.params.channelKey || '').trim();
    if (!channelKey || channelKey.length > 120) {
      res.status(400).json({ error: 'Mã kênh chat không hợp lệ.' });
      return;
    }

    const category = String(req.query.category || 'ALL').toUpperCase();

    try {
      const access = await assertChannelAccess(channelKey, req.user);
      if (!access.allowed && req.user!.role !== 'SCHOOL_ADMIN') {
        res.status(403).json({ error: 'Bạn không có quyền xem kênh trao đổi bài tập này.' });
        return;
      }

      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT mm.id, mm.channel_key, mm.sender_id, mm.receiver_id,
                mm.content_sanitized, mm.blocked_pii, mm.message_type, mm.metadata_json, mm.created_at,
                s.full_name AS sender_name, r.full_name AS receiver_name
         FROM masked_messages mm
         INNER JOIN users s ON s.id = mm.sender_id
         INNER JOIN users r ON r.id = mm.receiver_id
         WHERE mm.channel_key = ?
         ORDER BY mm.created_at ASC, mm.id ASC`,
        [channelKey]
      );

      // TUYỆT ĐỐI KHÔNG SELECT file_data khi tải danh sách tin nhắn
      const [attRows] = await pool.query<RowDataPacket[]>(
        `SELECT ca.id, ca.message_id, ca.channel_key, ca.uploader_id, ca.category,
                ca.file_name, ca.mime_type, ca.file_size, ca.external_url,
                ca.safety_flagged, ca.safety_note, ca.expires_at, ca.created_at,
                EXISTS (
                  SELECT 1 FROM mentor_ai_gradings mag
                  WHERE mag.attachment_id = ca.id AND mag.status = 'PUBLISHED'
                ) AS is_graded
         FROM chat_attachments ca
         WHERE ca.channel_key = ?
         ORDER BY ca.id ASC`,
        [channelKey]
      );

      const attByMsg = new Map<number, Record<string, unknown>[]>();
      for (const a of attRows) {
        const mid = Number(a.message_id);
        if (!attByMsg.has(mid)) attByMsg.set(mid, []);
        attByMsg.get(mid)!.push({
          id: Number(a.id),
          message_id: mid,
          category: String(a.category),
          file_name: String(a.file_name),
          mime_type: String(a.mime_type),
          file_size: Number(a.file_size || 0),
          safety_flagged: Boolean(a.safety_flagged),
          safety_note: a.safety_note ? String(a.safety_note) : null,
          is_graded: Boolean(a.is_graded),
          download_url: `/api/chat/attachments/${Number(a.id)}`,
          created_at: a.created_at,
        });
      }

      let messages = rows.map((m) => {
        let parsedMeta: Record<string, unknown> | null = null;
        if (m.metadata_json) {
          if (typeof m.metadata_json === 'object') {
            parsedMeta = m.metadata_json as Record<string, unknown>;
          } else if (typeof m.metadata_json === 'string') {
            try {
              parsedMeta = JSON.parse(m.metadata_json) as Record<string, unknown>;
            } catch {
              parsedMeta = null;
            }
          }
        }
        return {
          ...m,
          blocked_pii: Boolean(m.blocked_pii),
          message_type: String(m.message_type || 'TEXT'),
          metadata_json: parsedMeta,
          attachments: attByMsg.get(Number(m.id)) || [],
        };
      });

      if (category === 'GRADING') {
        messages = messages.filter((m) => m.message_type === 'AI_GRADING_CARD');
      } else if (['ASSIGNMENT', 'SUBMISSION', 'MATERIAL'].includes(category)) {
        messages = messages.filter((m) =>
          m.attachments.some((att) => att.category === category)
        );
      }

      res.status(200).json({
        channel_key: channelKey,
        category,
        messages,
      });
    } catch (error) {
      console.error('[contracts/chat] GET Error:', error);
      res.status(500).json({ error: 'Không thể tải lịch sử trò chuyện an toàn.' });
    }
  }
);

// POST /api/contracts/chat/:channelKey/upload — Gửi ảnh bài tập / PDF / DOCX (RAM-only -> MEDIUMBLOB <= 4MB)
router.post(
  '/chat/:channelKey/upload',
  authenticateJWT,
  (req: Request, res: Response, next) => {
    chatUpload.single('file')(req, res, (err: unknown) => {
      if (err) {
        const msg =
          err instanceof Error && err.message.includes('File too large')
            ? 'Tệp đính kèm vượt quá giới hạn 4MB. Vui lòng nén ảnh hoặc chọn tệp nhỏ hơn.'
            : 'Không thể đọc tệp đính kèm tải lên.';
        res.status(400).json({ error: msg });
        return;
      }
      next();
    });
  },
  async (req: Request, res: Response): Promise<void> => {
    const channelKey = String(req.params.channelKey || '').trim();
    if (!channelKey || channelKey.length > 120) {
      res.status(400).json({ error: 'Mã kênh chat không hợp lệ.' });
      return;
    }

    const file = req.file;
    if (!file || !file.buffer || file.buffer.length === 0) {
      res.status(400).json({ error: 'Vui lòng chọn một ảnh (JPG/PNG/WebP) hoặc tệp PDF/DOCX.' });
      return;
    }

    if (!ALLOWED_CHAT_MIMES.has(file.mimetype)) {
      res.status(400).json({
        error: 'Định dạng tệp không được hỗ trợ. Chỉ chấp nhận JPG, PNG, WebP, PDF hoặc DOCX.',
      });
      return;
    }

    if (file.size > 4 * 1024 * 1024) {
      res.status(400).json({ error: 'Kích thước tệp tối đa là 4MB.' });
      return;
    }

    const rawCategory = String(req.body?.category || 'SUBMISSION').toUpperCase();
    const category: 'ASSIGNMENT' | 'SUBMISSION' | 'MATERIAL' = ['ASSIGNMENT', 'SUBMISSION', 'MATERIAL'].includes(
      rawCategory
    )
      ? (rawCategory as 'ASSIGNMENT' | 'SUBMISSION' | 'MATERIAL')
      : 'SUBMISSION';

    try {
      const access = await assertChannelAccess(channelKey, req.user);
      if (!access.allowed) {
        res.status(403).json({ error: 'Bạn không có quyền gửi tệp trong kênh chat hợp đồng này.' });
        return;
      }

      let receiverId = Number(req.body?.receiver_id || 0);
      if ((!Number.isInteger(receiverId) || receiverId <= 0) && access.contract) {
        receiverId =
          req.user!.id === access.contract.mentor_id
            ? access.contract.student_id
            : access.contract.mentor_id;
      }
      if (!Number.isInteger(receiverId) || receiverId <= 0) {
        res.status(400).json({ error: 'Thiếu mã người nhận cho tệp đính kèm.' });
        return;
      }

      const rawCaption = String(req.body?.caption || '').trim();
      const defaultCaption =
        category === 'ASSIGNMENT'
          ? `Đã giao bài tập: ${file.originalname}`
          : category === 'MATERIAL'
            ? `Đã chia sẻ tài liệu: ${file.originalname}`
            : `Đã nộp bài làm: ${file.originalname}`;

      const { content_sanitized, blocked_pii } = sanitizeMaskedMessage(
        (rawCaption || defaultCaption).slice(0, 1500)
      );

      // Kiểm tra tên file có chứa SĐT / link ngoài không
      const fileNameCheck = sanitizeMaskedMessage(file.originalname);
      const safetyFlagged = fileNameCheck.blocked_pii;
      const safetyNote = safetyFlagged
        ? 'Tên tệp có dấu hiệu chứa số điện thoại hoặc liên kết ngoài.'
        : null;

      const conn = await pool.getConnection();
      let messageId = 0;
      let attachmentId = 0;
      try {
        await conn.beginTransaction();

        const [msgRes] = await conn.query<ResultSetHeader>(
          `INSERT INTO masked_messages
             (channel_key, sender_id, receiver_id, content_sanitized, blocked_pii, message_type, metadata_json)
           VALUES (?, ?, ?, ?, ?, 'ATTACHMENT', ?)`,
          [
            channelKey,
            req.user!.id,
            receiverId,
            content_sanitized,
            blocked_pii || safetyFlagged,
            JSON.stringify({ category, file_name: file.originalname, mime_type: file.mimetype }),
          ]
        );
        messageId = msgRes.insertId;

        const [attRes] = await conn.query<ResultSetHeader>(
          `INSERT INTO chat_attachments
             (message_id, channel_key, uploader_id, category, file_name, mime_type, file_size,
              file_data, safety_flagged, safety_note, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL 60 DAY))`,
          [
            messageId,
            channelKey,
            req.user!.id,
            category,
            file.originalname.slice(0, 200),
            file.mimetype,
            file.size,
            file.buffer,
            safetyFlagged,
            safetyNote,
          ]
        );
        attachmentId = attRes.insertId;

        await conn.commit();
      } catch (txErr) {
        await conn.rollback();
        throw txErr;
      } finally {
        conn.release();
      }

      const attachmentMeta = {
        id: attachmentId,
        message_id: messageId,
        category,
        file_name: file.originalname.slice(0, 200),
        mime_type: file.mimetype,
        file_size: file.size,
        safety_flagged: safetyFlagged,
        safety_note: safetyNote,
        is_graded: false,
        download_url: `/api/chat/attachments/${attachmentId}`,
        created_at: new Date().toISOString(),
      };

      const createdPayload = {
        id: messageId,
        channel_key: channelKey,
        sender_id: req.user!.id,
        sender_name: req.user!.full_name,
        receiver_id: receiverId,
        content_sanitized,
        blocked_pii: blocked_pii || safetyFlagged,
        message_type: 'ATTACHMENT',
        metadata_json: { category, file_name: attachmentMeta.file_name, mime_type: file.mimetype },
        attachments: [attachmentMeta],
        created_at: new Date().toISOString(),
      };

      emitContractChatMessage(channelKey, createdPayload);

      void sendNotification({
        userId: receiverId,
        type: 'CONTRACT',
        title:
          category === 'SUBMISSION'
            ? 'Học sinh vừa nộp bài làm mới'
            : category === 'ASSIGNMENT'
              ? 'Cố vấn vừa giao bài tập mới'
              : 'Có tài liệu học tập mới trong phòng chat',
        body: `${req.user!.full_name} vừa gửi tệp "${attachmentMeta.file_name}".`,
        linkUrl: access.contract ? `/contracts/${access.contract.id}` : '/contracts',
        createdBy: req.user!.id,
      });

      res.status(201).json({
        message: 'Đã gửi tệp đính kèm thành công!',
        data: createdPayload,
        attachment: attachmentMeta,
      });
    } catch (error) {
      console.error('[contracts/chat/upload] Error:', error);
      res.status(500).json({ error: 'Không thể tải tệp đính kèm lên lúc này.' });
    }
  }
);

// POST /api/contracts/chat/:channelKey — Chat nội bộ tích hợp Masked-Phone Proxy
router.post(
  '/chat/:channelKey',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const channelKey = String(req.params.channelKey || '').trim();
    if (!channelKey || channelKey.length > 64) {
      res.status(400).json({ error: 'Mã kênh chat không hợp lệ.' });
      return;
    }

    const parsed = chatPostSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Nội dung tin nhắn không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const { content_sanitized, blocked_pii } = sanitizeMaskedMessage(parsed.data.content);

    try {
      const [resMsg] = await pool.query<ResultSetHeader>(
        `INSERT INTO masked_messages (channel_key, sender_id, receiver_id, content_sanitized, blocked_pii)
         VALUES (?, ?, ?, ?, ?)`,
        [channelKey, req.user!.id, parsed.data.receiver_id, content_sanitized, blocked_pii]
      );

      if (blocked_pii) {
        await writeAuditLog({
          userId: req.user!.id,
          action: 'MASKED_PHONE_PII_BLOCKED',
          targetTable: 'masked_messages',
          targetId: resMsg.insertId,
          newValue: { channel_key: channelKey, blocked_pii: true },
        });
      }

      const createdPayload = {
        id: resMsg.insertId,
        channel_key: channelKey,
        sender_id: req.user!.id,
        sender_name: req.user!.full_name,
        receiver_id: parsed.data.receiver_id,
        content_sanitized,
        blocked_pii,
        created_at: new Date().toISOString(),
      };

      emitContractChatMessage(channelKey, createdPayload);

      res.status(201).json({
        message: blocked_pii
          ? 'Tin nhắn đã được gửi. Để đảm bảo an toàn học đường, số điện thoại/liên kết ngoài đã được hệ thống tự động ẩn.'
          : 'Đã gửi tin nhắn.',
        data: createdPayload,
      });
    } catch (error) {
      console.error('[contracts/chat] POST Error:', error);
      res.status(500).json({ error: 'Không thể gửi tin nhắn.' });
    }
  }
);

// POST /api/contracts/sessions/:id/reverse-proof — Đồng bộ 100% với AI Engine gradeAndPersistReverseProof
router.post(
  '/sessions/:id/reverse-proof',
  authenticateJWT,
  requireRoles('STUDENT', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const sessionId = Number(req.params.id);
    if (!Number.isInteger(sessionId) || sessionId <= 0) {
      res.status(400).json({ error: 'Mã buổi học không hợp lệ.' });
      return;
    }

    const parsed = reverseProofSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Nội dung Bằng chứng ngược không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    try {
      const outcome = await gradeAndPersistReverseProof({
        sessionId,
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        topicGoal: typeof req.body?.topic_goal === 'string' ? req.body.topic_goal : null,
        explanationText: parsed.data.explanation_text,
        audioTranscript: parsed.data.audio_transcript ?? null,
      });

      if (!outcome.ok) {
        res.status(outcome.status).json({ error: outcome.error });
        return;
      }

      const r = outcome.result;
      res.status(201).json({
        message: 'Đã nộp và chấm Bằng chứng ngược thành công! Chờ Cố vấn xác nhận nghiệm thu.',
        session_id: r.session_id,
        ai_mastery_score: r.ai_mastery_score,
        passed: r.passed,
        ai_provider_mode: r.ai_provider_mode,
        model_used: r.model_used,
        ai_feedback: r.ai_feedback,
      });
    } catch (error) {
      console.error('[contracts/sessions/:id/reverse-proof] Error:', error);
      res.status(500).json({ error: 'Không thể nộp Bằng chứng ngược.' });
    }
  }
);

// PATCH /api/contracts/sessions/:id/mentor-confirm
// Nghiệm thu buổi học + MySQL Transaction (SELECT FOR UPDATE) trích phí 10–15%, giải ngân 85–90% ví Mentor, thưởng bonus_points >= 80% và tự cập nhật parent_reports
router.patch(
  '/sessions/:id/mentor-confirm',
  authenticateJWT,
  requireRoles('MENTOR', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const sessionId = Number(req.params.id);
    if (!Number.isInteger(sessionId) || sessionId <= 0) {
      res.status(400).json({ error: 'Mã buổi học không hợp lệ.' });
      return;
    }

    const parsed = mentorConfirmSchema.safeParse(req.body ?? {});
    const mentorFeedback = parsed.success ? parsed.data.mentor_feedback : undefined;

    let conn: PoolConnection | null = null;
    try {
      conn = await pool.getConnection();
      await conn.beginTransaction();

      const [sessionRows] = await conn.query<RowDataPacket[]>(
        `SELECT * FROM tutoring_sessions WHERE id = ? FOR UPDATE`,
        [sessionId]
      );
      if (sessionRows.length === 0) {
        await conn.rollback();
        conn.release();
        res.status(404).json({ error: 'Không tìm thấy buổi học.' });
        return;
      }

      const session = sessionRows[0];
      if (req.user!.role === 'MENTOR' && Number(session.mentor_id) !== req.user!.id) {
        await conn.rollback();
        conn.release();
        res.status(403).json({ error: 'Bạn không phải Cố vấn phụ trách buổi học này.' });
        return;
      }

      if (session.status === 'VERIFIED_DONE') {
        await conn.rollback();
        conn.release();
        res.status(409).json({ error: 'Buổi học này đã được nghiệm thu và giải ngân trước đó.' });
        return;
      }

      // Kiểm tra Bằng chứng ngược đạt >= 70%
      const [rpRows] = await conn.query<RowDataPacket[]>(
        `SELECT id, ai_mastery_score FROM reverse_proof_submissions WHERE session_id = ? FOR UPDATE`,
        [sessionId]
      );
      if (rpRows.length === 0) {
        await conn.rollback();
        conn.release();
        res.status(400).json({
          error: 'Học sinh chưa nộp Bằng chứng ngược (Reverse Proof) cho buổi học này.',
        });
        return;
      }

      const masteryScore = Number(rpRows[0].ai_mastery_score || 0);
      if (masteryScore < 70) {
        await conn.rollback();
        conn.release();
        res.status(400).json({
          error: `Điểm Bằng chứng ngược hiện tại là ${masteryScore}% (< 70%). Cần học sinh giải thích lại đạt tối thiểu 70% trước khi nghiệm thu.`,
        });
        return;
      }

      // Khóa ví Mentor bằng SELECT ... FOR UPDATE
      const [mentorRows] = await conn.query<RowDataPacket[]>(
        `SELECT user_id, wallet_balance, bonus_points FROM mentor_profiles WHERE user_id = ? FOR UPDATE`,
        [session.mentor_id]
      );
      if (mentorRows.length === 0) {
        await conn.rollback();
        conn.release();
        res.status(404).json({ error: 'Không tìm thấy hồ sơ ví của Cố vấn.' });
        return;
      }

      const oldWallet = Number(mentorRows[0].wallet_balance || 0);
      const oldBonus = Number(mentorRows[0].bonus_points || 0);
      const bonusDelta = masteryScore >= 80 ? 20 : 0;

      let platformFee = 0;
      let mentorPayout = 0;
      let remainingEscrow = 0;
      let contractStatusAfter: string | null = null;

      if (session.contract_id) {
        const [contractRows] = await conn.query<RowDataPacket[]>(
          `SELECT * FROM contracts_3party WHERE id = ? FOR UPDATE`,
          [session.contract_id]
        );
        if (contractRows.length === 0) {
          await conn.rollback();
          conn.release();
          res.status(404).json({ error: 'Không tìm thấy Hợp đồng 3 bên liên kết.' });
          return;
        }

        const contract = contractRows[0];
        const pricePerSession = Number(contract.price_per_session);
        const currentEscrow = Number(contract.escrow_balance);
        const feePct = Math.min(15, Math.max(5, Number(contract.platform_fee_pct || 12)));

        if (currentEscrow < pricePerSession) {
          await conn.rollback();
          conn.release();
          res.status(400).json({
            error: `Số dư ký quỹ Escrow (${currentEscrow.toLocaleString('vi-VN')}đ) không đủ để giải ngân buổi học (${pricePerSession.toLocaleString('vi-VN')}đ).`,
          });
          return;
        }

        platformFee = Number(((pricePerSession * feePct) / 100).toFixed(2));
        mentorPayout = Number((pricePerSession - platformFee).toFixed(2));
        remainingEscrow = Number((currentEscrow - pricePerSession).toFixed(2));

        contractStatusAfter = remainingEscrow <= 0 ? 'COMPLETED' : 'IN_PROGRESS';

        await conn.query(
          `UPDATE contracts_3party
           SET escrow_balance = ?, status = ?
           WHERE id = ?`,
          [remainingEscrow, contractStatusAfter, contract.id]
        );

        await conn.query(
          `INSERT INTO transactions (tx_code, user_id, related_contract_id, tx_type, amount, description)
           VALUES (?, ?, ?, 'PLATFORM_FEE', ?, ?)`,
          [
            generateCode('TX-FEE'),
            session.mentor_id,
            contract.id,
            platformFee,
            `Phí nền tảng ${feePct}% cho buổi học #${sessionId} (${contract.contract_code})`,
          ]
        );

        await conn.query(
          `INSERT INTO transactions (tx_code, user_id, related_contract_id, tx_type, amount, description)
           VALUES (?, ?, ?, 'MENTOR_PAYOUT', ?, ?)`,
          [
            generateCode('TX-PAY'),
            session.mentor_id,
            contract.id,
            mentorPayout,
            `Giải ngân ${100 - feePct}% học phí buổi #${sessionId} (${contract.contract_code}) vào ví Cố vấn`,
          ]
        );
      }

      const newWallet = Number((oldWallet + mentorPayout).toFixed(2));
      const newBonus = oldBonus + bonusDelta;

      await conn.query(
        `UPDATE mentor_profiles
         SET wallet_balance = ?, bonus_points = ?
         WHERE user_id = ?`,
        [newWallet, newBonus, session.mentor_id]
      );

      await conn.query(
        `UPDATE reverse_proof_submissions SET mentor_approved = TRUE WHERE id = ?`,
        [rpRows[0].id]
      );

      await conn.query(
        `UPDATE tutoring_sessions
         SET status = 'VERIFIED_DONE', mentor_feedback = COALESCE(?, mentor_feedback)
         WHERE id = ?`,
        [mentorFeedback ?? 'Đã nghiệm thu Bằng chứng ngược đạt chuẩn.', sessionId]
      );

      // Tự động cập nhật parent_reports cho Phụ huynh đã liên kết với học sinh
      const [parentLinkRows] = await conn.query<RowDataPacket[]>(
        `SELECT parent_id FROM parent_student_links
         WHERE student_id = ? AND status = 'LINKED' AND parent_id IS NOT NULL
         LIMIT 1`,
        [session.student_id]
      );

      if (parentLinkRows.length > 0) {
        const parentId = Number(parentLinkRows[0].parent_id);
        const [avgRows] = await conn.query<RowDataPacket[]>(
          `SELECT
             COALESCE(ROUND(AVG(concept_gap_pct)), 0) AS c_avg,
             COALESCE(ROUND(AVG(operation_gap_pct)), 0) AS o_avg,
             COALESCE(ROUND(AVG(comprehension_gap_pct)), 0) AS r_avg
           FROM ai_diagnoses WHERE student_id = ?`,
          [session.student_id]
        );
        const [rpAvgRows] = await conn.query<RowDataPacket[]>(
          `SELECT COALESCE(ROUND(AVG(ai_mastery_score)), ?) AS rp_avg
           FROM reverse_proof_submissions WHERE student_id = ?`,
          [masteryScore, session.student_id]
        );

        const now = new Date();
        const periodLabel = `Cập nhật ${now.getDate()}/${now.getMonth() + 1}/${now.getFullYear()}`;
        await conn.query(
          `INSERT INTO parent_reports
            (parent_id, student_id, period_label, study_minutes, avg_concept_gap, avg_operation_gap, avg_comprehension_gap, reverse_proof_avg, summary_note)
           VALUES (?, ?, ?, 60, ?, ?, ?, ?, ?)`,
          [
            parentId,
            session.student_id,
            periodLabel,
            Number(avgRows[0]?.c_avg || 0),
            Number(avgRows[0]?.o_avg || 0),
            Number(avgRows[0]?.r_avg || 0),
            Number(rpAvgRows[0]?.rp_avg || masteryScore),
            `Nghiệm thu buổi học #${sessionId}: Điểm Bằng chứng ngược đạt ${masteryScore}/100. ${mentorFeedback || 'Học sinh nắm chắc kiến thức sau buổi kèm.'}`,
          ]
        );
      }

      await conn.commit();
      conn.release();
      conn = null;

      await writeAuditLog({
        userId: req.user!.id,
        action: 'MENTOR_CONFIRM_AND_RELEASE_ESCROW',
        targetTable: 'tutoring_sessions',
        targetId: sessionId,
        oldValue: { status: session.status, wallet_balance: oldWallet, bonus_points: oldBonus },
        newValue: {
          status: 'VERIFIED_DONE',
          mastery_score: masteryScore,
          platform_fee: platformFee,
          mentor_payout: mentorPayout,
          wallet_balance: newWallet,
          bonus_points: newBonus,
          remaining_escrow: remainingEscrow,
        },
      });

      res.status(200).json({
        message: 'Đã nghiệm thu buổi học và giải ngân tự động từ Escrow thành công!',
        session_id: sessionId,
        status: 'VERIFIED_DONE',
        reverse_proof_score: masteryScore,
        settlement: {
          platform_fee: platformFee,
          mentor_payout: mentorPayout,
          remaining_escrow: remainingEscrow,
          contract_status: contractStatusAfter,
          mentor_wallet_before: oldWallet,
          mentor_wallet_after: newWallet,
          bonus_points_added: bonusDelta,
          mentor_bonus_points: newBonus,
        },
      });
    } catch (error) {
      if (conn) {
        await conn.rollback();
        conn.release();
      }
      console.error('[contracts/sessions/:id/mentor-confirm] Error:', error);
      res.status(500).json({ error: 'Không thể nghiệm thu buổi học lúc này.' });
    }
  }
);

export default router;
