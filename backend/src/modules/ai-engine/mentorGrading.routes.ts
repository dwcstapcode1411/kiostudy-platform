import { Router, Request, Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import { authenticateJWT, requireRoles, writeAuditLog } from '../../middleware/auth';
import { aiTutorProvider, ScanExamAttachment } from './aiProvider';
import { assertChannelAccess } from '../contracts/chatAttachments.routes';
import { emitContractChatMessage } from '../realtime/socket';
import { awardStudentXpAndStreak } from '../../utils/studentStats';
import { sendNotification } from '../../utils/notify';

const router = Router();

const ALLOWED_GRADING_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const gradingUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024, files: 10 },
});

const publishSchema = z.object({
  final_score: z.coerce.number().min(0).max(10).optional(),
  mentor_edited_feedback: z.string().trim().min(2).max(4000).optional(),
  include_parent_snippet: z.boolean().optional().default(true),
});

export interface MentorActivePlanInfo {
  code: string;
  name: string;
  monthly_price: number;
  daily_ai_limit: number;
  max_attachments_per_grade: number;
  max_file_mb: number;
  platform_fee_discount_pct: number;
}

export async function getMentorActivePlan(mentorId: number): Promise<MentorActivePlanInfo> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT sp.code, sp.name, sp.monthly_price, sp.daily_ai_limit,
            sp.max_attachments_per_grade, sp.max_file_mb, sp.platform_fee_discount_pct
     FROM mentor_profiles mp
     LEFT JOIN subscription_plans sp ON sp.code = mp.active_mentor_plan_code AND sp.target_role = 'MENTOR'
     WHERE mp.user_id = ?
     LIMIT 1`,
    [mentorId]
  );

  if (rows.length > 0 && rows[0].code) {
    return {
      code: String(rows[0].code),
      name: String(rows[0].name),
      monthly_price: Number(rows[0].monthly_price || 0),
      daily_ai_limit: Number(rows[0].daily_ai_limit || 5),
      max_attachments_per_grade: Number(rows[0].max_attachments_per_grade || 2),
      max_file_mb: Number(rows[0].max_file_mb || 2),
      platform_fee_discount_pct: Number(rows[0].platform_fee_discount_pct || 0),
    };
  }

  const [freeRows] = await pool.query<RowDataPacket[]>(
    `SELECT code, name, monthly_price, daily_ai_limit,
            max_attachments_per_grade, max_file_mb, platform_fee_discount_pct
     FROM subscription_plans
     WHERE code = 'MENTOR_FREE' AND target_role = 'MENTOR'
     LIMIT 1`
  );
  if (freeRows.length > 0) {
    return {
      code: String(freeRows[0].code),
      name: String(freeRows[0].name),
      monthly_price: Number(freeRows[0].monthly_price || 0),
      daily_ai_limit: Number(freeRows[0].daily_ai_limit || 5),
      max_attachments_per_grade: Number(freeRows[0].max_attachments_per_grade || 2),
      max_file_mb: Number(freeRows[0].max_file_mb || 2),
      platform_fee_discount_pct: Number(freeRows[0].platform_fee_discount_pct || 0),
    };
  }

  return {
    code: 'MENTOR_FREE',
    name: 'Cố vấn Cơ bản',
    monthly_price: 0,
    daily_ai_limit: 5,
    max_attachments_per_grade: 2,
    max_file_mb: 2,
    platform_fee_discount_pct: 0,
  };
}

async function getMentorUsedToday(mentorId: number): Promise<number> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS cnt
     FROM mentor_ai_gradings
     WHERE mentor_id = ? AND DATE(created_at) = CURDATE()`,
    [mentorId]
  );
  return Number(rows[0]?.cnt || 0);
}

// POST /api/mentor/ai-grading/analyze
router.post(
  '/analyze',
  authenticateJWT,
  requireRoles('MENTOR', 'SUPER_ADMIN'),
  (req: Request, res: Response, next) => {
    gradingUpload.array('files', 10)(req, res, (err: unknown) => {
      if (err) {
        const msg =
          err instanceof Error && err.message.includes('File too large')
            ? 'Mỗi tệp tải lên không được vượt quá 4MB.'
            : 'Không thể đọc tệp tải lên để AI chấm bài.';
        res.status(400).json({ error: msg });
        return;
      }
      next();
    });
  },
  async (req: Request, res: Response): Promise<void> => {
    const mentorId = req.user!.id;

    try {
      const plan = await getMentorActivePlan(mentorId);
      const usedToday = await getMentorUsedToday(mentorId);

      if (usedToday >= plan.daily_ai_limit) {
        res.status(403).json({
          code: 'QUOTA_EXCEEDED',
          error: `Bạn đã dùng hết ${usedToday}/${plan.daily_ai_limit} lượt AI chấm bài hôm nay của gói ${plan.name}. Hãy nâng cấp lên Cố vấn AI Pro hoặc Master để tăng hạn mức!`,
          used_today: usedToday,
          daily_limit: plan.daily_ai_limit,
          plan,
        });
        return;
      }

      const attachmentId = req.body?.attachment_id ? Number(req.body.attachment_id) : null;
      let contractId = req.body?.contract_id ? Number(req.body.contract_id) : null;
      let studentId = req.body?.student_id ? Number(req.body.student_id) : null;
      let channelKey = req.body?.channel_key ? String(req.body.channel_key).trim() : null;
      const subjectName = req.body?.subject_name ? String(req.body.subject_name).trim().slice(0, 80) : null;
      const assignmentTitle = req.body?.assignment_title
        ? String(req.body.assignment_title).trim().slice(0, 180)
        : null;
      const answerKeyText = req.body?.answer_key_text ? String(req.body.answer_key_text).trim() : null;
      const rubricText = req.body?.rubric_text ? String(req.body.rubric_text).trim() : null;
      const submissionText = req.body?.submission_text ? String(req.body.submission_text).trim() : null;

      const aiAttachments: ScanExamAttachment[] = [];

      // Nguồn 1: Chấm trực tiếp từ attachment_id trong phòng chat hợp đồng
      if (attachmentId && Number.isInteger(attachmentId) && attachmentId > 0) {
        const [attRows] = await pool.query<RowDataPacket[]>(
          `SELECT id, channel_key, uploader_id, file_name, mime_type, file_size, file_data
           FROM chat_attachments
           WHERE id = ?
           LIMIT 1`,
          [attachmentId]
        );
        if (attRows.length === 0) {
          res.status(404).json({ error: 'Không tìm thấy tệp bài nộp cần chấm.' });
          return;
        }
        const att = attRows[0];
        const access = await assertChannelAccess(String(att.channel_key), req.user);
        if (!access.allowed) {
          res.status(403).json({ error: 'Bạn không có quyền truy cập bài nộp này.' });
          return;
        }
        if (!channelKey) channelKey = String(att.channel_key);
        if (access.contract) {
          if (!contractId) contractId = access.contract.id;
          if (!studentId) studentId = access.contract.student_id;
        }
        if (!studentId) studentId = Number(att.uploader_id);

        const mime = String(att.mime_type || '');
        const buf = att.file_data as Buffer | null;
        if (buf && buf.length > 0 && ALLOWED_GRADING_MIMES.has(mime)) {
          aiAttachments.push({
            base64: buf.toString('base64'),
            mimeType: mime,
          });
        }
      }

      // Nguồn 2: Ảnh / PDF Cố vấn tự tải lên trên RAM
      const uploadedFiles = (req.files as Express.Multer.File[] | undefined) || [];
      if (uploadedFiles.length > 0) {
        const totalFiles = aiAttachments.length + uploadedFiles.length;
        if (totalFiles > plan.max_attachments_per_grade) {
          res.status(403).json({
            code: 'ATTACHMENT_LIMIT_EXCEEDED',
            error: `Gói ${plan.name} cho phép tối đa ${plan.max_attachments_per_grade} tệp mỗi lần chấm. Hãy nâng cấp gói để chấm nhiều trang cùng lúc!`,
            max_attachments_per_grade: plan.max_attachments_per_grade,
            plan,
          });
          return;
        }
        const maxBytes = plan.max_file_mb * 1024 * 1024;
        for (const f of uploadedFiles) {
          if (f.size > maxBytes) {
            res.status(400).json({
              error: `Tệp "${f.originalname}" vượt quá mức ${plan.max_file_mb}MB của gói ${plan.name}.`,
            });
            return;
          }
          if (ALLOWED_GRADING_MIMES.has(f.mimetype)) {
            aiAttachments.push({
              base64: f.buffer.toString('base64'),
              mimeType: f.mimetype,
            });
          }
        }
      }

      if (aiAttachments.length === 0 && !submissionText) {
        res.status(400).json({
          error: 'Vui lòng chọn bài nộp từ phòng chat, tải lên ảnh/PDF bài làm hoặc dán nội dung bài làm của học sinh.',
        });
        return;
      }

      const includePractice = plan.code === 'MENTOR_PRO' || plan.code === 'MENTOR_MASTER';
      const includeLessonPlan = plan.code === 'MENTOR_MASTER';

      const aiRes = await aiTutorProvider.gradeStudentHomeworkForMentor({
        subject_name: subjectName,
        assignment_title: assignmentTitle,
        answer_key_text: answerKeyText,
        rubric_text: rubricText,
        submission_text: submissionText,
        attachments: aiAttachments.length > 0 ? aiAttachments : undefined,
        include_practice: includePractice,
        include_lesson_plan: includeLessonPlan,
      });

      const out = aiRes.data;

      // Nếu AI phát hiện PII trong ảnh bài làm -> gắn cờ an toàn trên chat_attachments
      if (out.contains_contact_pii && attachmentId) {
        await pool.query(
          `UPDATE chat_attachments
           SET safety_flagged = TRUE,
               safety_note = 'Hệ thống phát hiện dấu hiệu số điện thoại hoặc thông tin liên hệ ngoài trong bài nộp.'
           WHERE id = ?`,
          [attachmentId]
        );
      }

      const [ins] = await pool.query<ResultSetHeader>(
        `INSERT INTO mentor_ai_gradings
           (mentor_id, student_id, contract_id, channel_key, attachment_id,
            subject_name, assignment_title, suggested_score,
            concept_error_pct, operation_error_pct, reading_error_pct,
            ai_result_json, mentor_edited_feedback, final_score, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT')`,
        [
          mentorId,
          studentId,
          contractId,
          channelKey,
          attachmentId,
          subjectName,
          assignmentTitle || 'Bài tập về nhà',
          out.suggested_score,
          out.three_axis_errors.concept_pct,
          out.three_axis_errors.operation_pct,
          out.three_axis_errors.reading_pct,
          JSON.stringify(out),
          out.mentor_feedback_draft,
          out.suggested_score,
        ]
      );

      res.status(201).json({
        message: 'AI đã phân tích xong bài làm! Cố vấn có thể chỉnh sửa điểm/nhận xét trước khi gửi cho học sinh.',
        grading: {
          id: ins.insertId,
          mentor_id: mentorId,
          student_id: studentId,
          contract_id: contractId,
          channel_key: channelKey,
          attachment_id: attachmentId,
          subject_name: subjectName,
          assignment_title: assignmentTitle || 'Bài tập về nhà',
          suggested_score: out.suggested_score,
          final_score: out.suggested_score,
          mentor_edited_feedback: out.mentor_feedback_draft,
          status: 'DRAFT',
          ai_result: out,
          created_at: new Date().toISOString(),
        },
        quota: {
          used_today: usedToday + 1,
          daily_limit: plan.daily_ai_limit,
          remaining: Math.max(0, plan.daily_ai_limit - (usedToday + 1)),
          plan,
        },
      });
    } catch (error) {
      console.error('[mentor/ai-grading/analyze] Error:', error);
      res.status(500).json({ error: 'Không thể phân tích bài làm lúc này. Vui lòng thử lại.' });
    }
  }
);

// PATCH /api/mentor/ai-grading/:id/publish
router.patch(
  '/:id/publish',
  authenticateJWT,
  requireRoles('MENTOR', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const gradingId = Number(req.params.id);
    if (!Number.isInteger(gradingId) || gradingId <= 0) {
      res.status(400).json({ error: 'Mã bản chấm không hợp lệ.' });
      return;
    }

    const parsed = publishSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Điểm số hoặc nhận xét không hợp lệ.' });
      return;
    }

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT * FROM mentor_ai_gradings WHERE id = ? FOR UPDATE`,
        [gradingId]
      );
      if (rows.length === 0) {
        await conn.rollback();
        res.status(404).json({ error: 'Không tìm thấy bản chấm AI này.' });
        return;
      }

      const g = rows[0];
      if (req.user!.role !== 'SUPER_ADMIN' && Number(g.mentor_id) !== req.user!.id) {
        await conn.rollback();
        res.status(403).json({ error: 'Bạn không có quyền gửi kết quả chấm của Cố vấn khác.' });
        return;
      }

      const aiResult =
        typeof g.ai_result_json === 'string'
          ? (JSON.parse(g.ai_result_json) as Record<string, unknown>)
          : ((g.ai_result_json || {}) as Record<string, unknown>);

      const finalScore =
        parsed.data.final_score !== undefined
          ? Number(parsed.data.final_score.toFixed(2))
          : Number(g.final_score ?? g.suggested_score ?? 8);
      const finalFeedback =
        parsed.data.mentor_edited_feedback ??
        String(g.mentor_edited_feedback || aiResult.mentor_feedback_draft || 'Cố vấn đã chấm xong bài làm của em.');

      let publishedMessageId: number | null = g.published_message_id ? Number(g.published_message_id) : null;
      const channelKey = g.channel_key ? String(g.channel_key) : null;
      const studentId = g.student_id ? Number(g.student_id) : null;

      const cardMetadata = {
        grading_id: gradingId,
        assignment_title: g.assignment_title || 'Bài tập về nhà',
        subject_name: g.subject_name || null,
        final_score: finalScore,
        suggested_score: Number(g.suggested_score || finalScore),
        three_axis_errors: {
          concept_pct: Number(g.concept_error_pct || 0),
          operation_pct: Number(g.operation_error_pct || 0),
          reading_pct: Number(g.reading_error_pct || 0),
        },
        specific_mistakes: Array.isArray(aiResult.specific_mistakes) ? aiResult.specific_mistakes : [],
        praise_points: Array.isArray(aiResult.praise_points) ? aiResult.praise_points : [],
        parent_report_snippet: parsed.data.include_parent_snippet
          ? aiResult.parent_report_snippet || null
          : null,
        targeted_practice: Array.isArray(aiResult.targeted_practice) ? aiResult.targeted_practice : [],
      };

      if (channelKey && studentId && !publishedMessageId) {
        const [msgRes] = await conn.query<ResultSetHeader>(
          `INSERT INTO masked_messages
             (channel_key, sender_id, receiver_id, content_sanitized, blocked_pii, message_type, metadata_json)
           VALUES (?, ?, ?, ?, FALSE, 'AI_GRADING_CARD', ?)`,
          [channelKey, req.user!.id, studentId, finalFeedback, JSON.stringify(cardMetadata)]
        );
        publishedMessageId = msgRes.insertId;
      }

      await conn.query(
        `UPDATE mentor_ai_gradings
         SET final_score = ?,
             mentor_edited_feedback = ?,
             status = 'PUBLISHED',
             published_message_id = ?,
             published_at = NOW()
         WHERE id = ?`,
        [finalScore, finalFeedback, publishedMessageId, gradingId]
      );

      // Ghi nhận vào bản đồ 3 trục ai_diagnoses + cộng +20 XP khi chưa publish trước đó
      const wasDraft = g.status !== 'PUBLISHED';
      if (studentId && wasDraft) {
        const summaryText = `Kết quả chấm bài "${g.assignment_title || 'Bài tập'}" (${finalScore}/10): ${finalFeedback}`;
        const rootCause =
          Array.isArray(aiResult.specific_mistakes) && aiResult.specific_mistakes[0]
            ? String((aiResult.specific_mistakes[0] as Record<string, unknown>).issue || '')
            : 'Đã được Cố vấn rà soát và phản hồi chi tiết.';
        const recTopics = JSON.stringify([g.subject_name || 'Ôn tập chuyên đề']);

        await conn.query(
          `INSERT INTO ai_diagnoses
             (student_id, source_type, input_hash, summary_text, concept_gap_pct, operation_gap_pct, comprehension_gap_pct, root_cause, recommended_topics_json, ai_provider_mode)
           VALUES (?, 'EXAM_ATTEMPT', ?, ?, ?, ?, ?, ?, ?, 'GEMINI')`,
          [
            studentId,
            `mentor_grade_${gradingId}`,
            summaryText,
            Number(g.concept_error_pct || 0),
            Number(g.operation_error_pct || 0),
            Number(g.reading_error_pct || 0),
            rootCause,
            recTopics,
          ]
        );
      }

      await conn.commit();

      // Sau commit: cộng +20 XP, phát Socket.IO và gửi thông báo cho Học sinh + Phụ huynh
      if (channelKey && publishedMessageId) {
        emitContractChatMessage(channelKey, {
          id: publishedMessageId,
          channel_key: channelKey,
          sender_id: req.user!.id,
          sender_name: req.user!.full_name,
          receiver_id: studentId,
          content_sanitized: finalFeedback,
          blocked_pii: false,
          message_type: 'AI_GRADING_CARD',
          metadata_json: cardMetadata,
          attachments: [],
          created_at: new Date().toISOString(),
        });
      }

      if (studentId && wasDraft) {
        await awardStudentXpAndStreak(studentId, 20);
        const contractLink = g.contract_id ? `/contracts/${Number(g.contract_id)}` : '/contracts';

        void sendNotification({
          userId: studentId,
          type: 'MENTOR',
          title: `Cố vấn đã chấm bài "${g.assignment_title || 'Bài tập'}" (${finalScore}/10)`,
          body: `${req.user!.full_name} vừa gửi nhận xét chi tiết và cộng thưởng +20 XP cho bạn.`,
          linkUrl: contractLink,
          createdBy: req.user!.id,
        });

        const [parentLinks] = await pool.query<RowDataPacket[]>(
          `SELECT parent_id FROM parent_student_links
           WHERE student_id = ? AND status = 'LINKED' AND parent_id IS NOT NULL`,
          [studentId]
        );
        for (const pl of parentLinks) {
          void sendNotification({
            userId: Number(pl.parent_id),
            type: 'MENTOR',
            title: `Cố vấn đã chấm bài tập của con (${finalScore}/10)`,
            body: String(aiResult.parent_report_snippet || finalFeedback).slice(0, 300),
            linkUrl: contractLink,
            createdBy: req.user!.id,
          });
        }
      }

      await writeAuditLog({
        userId: req.user!.id,
        action: 'MENTOR_PUBLISH_AI_GRADING',
        targetTable: 'mentor_ai_gradings',
        targetId: gradingId,
        newValue: { final_score: finalScore, student_id: studentId, channel_key: channelKey },
      });

      res.status(200).json({
        message: 'Đã gửi kết quả chấm bài tới Học sinh & Phụ huynh thành công!',
        grading_id: gradingId,
        final_score: finalScore,
        status: 'PUBLISHED',
        published_message_id: publishedMessageId,
        student_xp_awarded: studentId && wasDraft ? 20 : 0,
      });
    } catch (error) {
      await conn.rollback();
      console.error('[mentor/ai-grading/publish] Error:', error);
      res.status(500).json({ error: 'Không thể gửi kết quả chấm bài lúc này.' });
    } finally {
      conn.release();
    }
  }
);

// GET /api/mentor/ai-grading/history
router.get(
  '/history',
  authenticateJWT,
  requireRoles('MENTOR', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const mentorId = req.user!.id;
    try {
      const plan = await getMentorActivePlan(mentorId);
      const usedToday = await getMentorUsedToday(mentorId);

      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT mag.id, mag.mentor_id, mag.student_id, mag.contract_id, mag.channel_key,
                mag.attachment_id, mag.subject_name, mag.assignment_title,
                mag.suggested_score, mag.final_score,
                mag.concept_error_pct, mag.operation_error_pct, mag.reading_error_pct,
                mag.ai_result_json, mag.mentor_edited_feedback, mag.status,
                mag.published_message_id, mag.created_at, mag.published_at,
                u.full_name AS student_name
         FROM mentor_ai_gradings mag
         LEFT JOIN users u ON u.id = mag.student_id
         WHERE mag.mentor_id = ?
         ORDER BY mag.created_at DESC
         LIMIT 50`,
        [mentorId]
      );

      const gradings = rows.map((r) => {
        let aiResult: Record<string, unknown> = {};
        if (r.ai_result_json) {
          if (typeof r.ai_result_json === 'object') {
            aiResult = r.ai_result_json as Record<string, unknown>;
          } else if (typeof r.ai_result_json === 'string') {
            try {
              aiResult = JSON.parse(r.ai_result_json) as Record<string, unknown>;
            } catch {
              aiResult = {};
            }
          }
        }
        return {
          ...r,
          suggested_score: r.suggested_score !== null ? Number(r.suggested_score) : null,
          final_score: r.final_score !== null ? Number(r.final_score) : null,
          ai_result: aiResult,
        };
      });

      res.status(200).json({
        gradings,
        quota: {
          used_today: usedToday,
          daily_limit: plan.daily_ai_limit,
          remaining: Math.max(0, plan.daily_ai_limit - usedToday),
          plan,
        },
      });
    } catch (error) {
      console.error('[mentor/ai-grading/history] Error:', error);
      res.status(500).json({ error: 'Không thể tải lịch sử chấm bài AI.' });
    }
  }
);

export default router;
