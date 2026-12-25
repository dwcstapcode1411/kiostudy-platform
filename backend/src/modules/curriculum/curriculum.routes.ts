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
import {
  awardStudentXpAndStreak,
  getUserEffectivePlan,
  isTierLocked,
} from '../../utils/studentStats';
import { advanceCoopQuests, recordBuddyStudyFromExam } from '../../utils/coopRewards';
import { aiTutorProvider } from '../ai-engine/aiProvider';
import { normalizeExamLatex } from '../../utils/latex';
import { sendNotification } from '../../utils/notify';

const router = Router();

// Bắt buộc đăng nhập cho toàn bộ phân hệ Kho học liệu & Luyện thi
router.use(authenticateJWT);

const examScanUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // Tối đa 10MB trên RAM
    files: 5,
  },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Chỉ hỗ trợ ảnh JPG/PNG/WEBP hoặc file PDF (tối đa 10MB).'));
    }
  },
});

const submitExamSchema = z.object({
  answers: z.record(z.string(), z.string()),
});

const createResourceSchema = z.object({
  subject_grade_id: z.coerce.number().int().positive(),
  title: z.string().trim().min(3).max(255),
  topic_tag: z.string().trim().max(100).optional().nullable(),
  resource_type: z.enum(['LECTURE', 'SUMMARY', 'VIDEO']).default('LECTURE'),
  content_markdown: z.string().min(10),
  min_plan_tier: z.enum(['FREE', 'PLUS', 'PRO']).default('FREE'),
  is_verified: z.boolean().optional().default(true),
});

const createExamSchema = z.object({
  subject_grade_id: z.coerce.number().int().positive(),
  title: z.string().trim().min(3).max(255),
  exam_category: z.enum(['MIDTERM', 'FINAL', 'GRADE10', 'THPTQG', 'HSG']),
  duration_minutes: z.coerce.number().int().min(5).max(180).default(45),
  min_plan_tier: z.enum(['FREE', 'PLUS', 'PRO']).default('FREE'),
  is_verified: z.boolean().optional().default(false),
  questions: z
    .array(
      z.object({
        question_type: z.enum(['MCQ', 'TRUE_FALSE', 'SHORT_ANSWER']),
        content: z.string().min(3),
        options_json: z.array(z.string()).nullable().optional(),
        correct_answer: z.string().min(1),
        explanation: z.string().optional().nullable(),
        skill_tag: z.string().max(100).optional().nullable(),
      })
    )
    .optional()
    .default([]),
});

const verifyExamSchema = z.object({
  is_verified: z.boolean().default(true),
});

function normalizeAnswer(val: string | undefined | null): string {
  return String(val ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

// GET /api/curriculum/subjects
router.get('/subjects', async (req: Request, res: Response): Promise<void> => {
  try {
    const grade = req.query.grade_level ? Number(req.query.grade_level) : null;
    const subjectCode = req.query.subject_code ? String(req.query.subject_code).trim() : null;

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (grade && grade >= 6 && grade <= 12) {
      conditions.push('grade_level = ?');
      params.push(grade);
    }
    if (subjectCode) {
      conditions.push('subject_code = ?');
      params.push(subjectCode);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, grade_level, subject_code, subject_name, curriculum_standard
       FROM subjects_grades
       ${whereClause}
       ORDER BY grade_level ASC, id ASC`,
      params
    );

    res.status(200).json({ subjects: rows });
  } catch (error) {
    console.error('[curriculum/subjects] Error:', error);
    res.status(500).json({ error: 'Không thể tải danh mục môn học GDPT 2018.' });
  }
});

// GET /api/curriculum/resources
router.get(
  '/resources',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const plan = await getUserEffectivePlan(req.user?.id, req.user?.role);

      const conditions: string[] = [];
      const params: unknown[] = [];

      if (req.user?.role !== 'SCHOOL_ADMIN' && req.user?.role !== 'SUPER_ADMIN') {
        conditions.push('lr.is_verified = TRUE');
      }
      if (req.query.grade_level) {
        conditions.push('sg.grade_level = ?');
        params.push(Number(req.query.grade_level));
      }
      if (req.query.subject_code) {
        conditions.push('sg.subject_code = ?');
        params.push(String(req.query.subject_code));
      }
      if (req.query.subject_grade_id) {
        conditions.push('lr.subject_grade_id = ?');
        params.push(Number(req.query.subject_grade_id));
      }
      if (req.query.resource_type) {
        conditions.push('lr.resource_type = ?');
        params.push(String(req.query.resource_type));
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT lr.id, lr.subject_grade_id, lr.title, lr.topic_tag, lr.resource_type,
                lr.content_markdown, lr.min_plan_tier, lr.is_verified, lr.created_at,
                sg.grade_level, sg.subject_code, sg.subject_name
         FROM learning_resources lr
         INNER JOIN subjects_grades sg ON sg.id = lr.subject_grade_id
         ${whereClause}
         ORDER BY sg.grade_level ASC, lr.id ASC`,
        params
      );

      const resources = rows.map((row) => {
        const locked = isTierLocked(String(row.min_plan_tier), plan.effective_tier);
        return {
          ...row,
          is_verified: Boolean(row.is_verified),
          locked,
          content_markdown: locked
            ? `${String(row.content_markdown).slice(0, 140)}...\n\n[Nâng cấp gói ${row.min_plan_tier} để mở khóa toàn bộ bài giảng]`
            : String(row.content_markdown),
        };
      });

      res.status(200).json({
        effective_tier: plan.effective_tier,
        trial_days_remaining: plan.trial_days_remaining,
        resources,
      });
    } catch (error) {
      console.error('[curriculum/resources] Error:', error);
      res.status(500).json({ error: 'Không thể tải kho học liệu.' });
    }
  }
);

// GET /api/curriculum/exams (hỗ trợ scope=mine cho học sinh/cố vấn xem bộ đề cá nhân tự tạo/quét AI)
router.get(
  '/exams',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const plan = await getUserEffectivePlan(req.user?.id, req.user?.role);
      const scope = String(req.query.scope || '').trim().toLowerCase();

      const conditions: string[] = [];
      const params: unknown[] = [];

      const isAdminOrSchool =
        req.user?.role === 'SCHOOL_ADMIN' || req.user?.role === 'SUPER_ADMIN';

      if (scope === 'mine') {
        if (!req.user) {
          res.status(200).json({
            effective_tier: plan.effective_tier,
            trial_days_remaining: plan.trial_days_remaining,
            exams: [],
          });
          return;
        }
        conditions.push('e.created_by = ?');
        params.push(req.user.id);
      } else if (!isAdminOrSchool) {
        if (req.user) {
          conditions.push('(e.is_verified = TRUE OR e.created_by = ?)');
          params.push(req.user.id);
        } else {
          conditions.push('e.is_verified = TRUE');
        }
      }

      if (req.query.verified === 'true') {
        conditions.push('e.is_verified = TRUE');
      } else if (req.query.verified === 'false') {
        conditions.push('e.is_verified = FALSE');
      }

      if (req.query.grade_level) {
        conditions.push('sg.grade_level = ?');
        params.push(Number(req.query.grade_level));
      }
      if (req.query.subject_code) {
        conditions.push('sg.subject_code = ?');
        params.push(String(req.query.subject_code));
      }
      if (req.query.exam_category) {
        conditions.push('e.exam_category = ?');
        params.push(String(req.query.exam_category));
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT e.id, e.subject_grade_id, e.title, e.exam_category, e.duration_minutes,
                e.min_plan_tier, e.is_verified, e.created_by, e.created_at,
                u.full_name AS creator_name,
                sg.grade_level, sg.subject_code, sg.subject_name,
                (SELECT COUNT(*) FROM questions q WHERE q.exam_id = e.id) AS question_count
         FROM exams e
         INNER JOIN subjects_grades sg ON sg.id = e.subject_grade_id
         LEFT JOIN users u ON u.id = e.created_by
         ${whereClause}
         ORDER BY e.id DESC`,
        params
      );

      const exams = rows.map((row) => {
        const isOwner = Boolean(req.user && row.created_by && Number(row.created_by) === req.user.id);
        return {
          ...row,
          is_verified: Boolean(row.is_verified),
          is_owner: isOwner,
          locked: isOwner ? false : isTierLocked(String(row.min_plan_tier), plan.effective_tier),
        };
      });

      res.status(200).json({
        effective_tier: plan.effective_tier,
        trial_days_remaining: plan.trial_days_remaining,
        exams,
      });
    } catch (error) {
      console.error('[curriculum/exams] Error:', error);
      res.status(500).json({ error: 'Không thể tải danh sách bộ đề luyện thi.' });
    }
  }
);

// POST /api/curriculum/exams/ai-scan — Quét đề thi từ Ảnh (1-5 ảnh) / PDF (<=10MB) / Văn bản thành JSON câu hỏi
router.post(
  '/exams/ai-scan',
  authenticateJWT,
  requireRoles('STUDENT', 'MENTOR', 'SCHOOL_ADMIN', 'SUPER_ADMIN'),
  (req: Request, res: Response, next) => {
    examScanUpload.array('files', 5)(req, res, (err) => {
      if (err) {
        res.status(400).json({ error: err.message || 'File tải lên không hợp lệ.' });
        return;
      }
      next();
    });
  },
  async (req: Request, res: Response): Promise<void> => {
    try {
      const files = (req.files as Express.Multer.File[] | undefined) || [];
      const rawText = typeof req.body?.raw_text === 'string' ? req.body.raw_text.trim() : '';
      const gradeLevel = req.body?.grade_level ? Number(req.body.grade_level) : undefined;
      const subjectCode =
        typeof req.body?.subject_code === 'string' && req.body.subject_code.trim()
          ? req.body.subject_code.trim().toUpperCase()
          : undefined;
      const examTitleHint =
        typeof req.body?.title === 'string' && req.body.title.trim()
          ? req.body.title.trim()
          : undefined;

      if (files.length === 0 && rawText.length < 15) {
        res.status(400).json({
          error: 'Vui lòng tải lên ít nhất 1 ảnh/PDF đề thi hoặc dán nội dung đề thi (tối thiểu 15 ký tự).',
        });
        return;
      }

      const attachments = files.map((f) => ({
        base64: f.buffer.toString('base64'),
        mimeType: f.mimetype,
      }));

      const scanRes = await aiTutorProvider.scanExamToStructuredJson({
        raw_text: rawText || undefined,
        attachments,
        grade_level: gradeLevel,
        subject_code: subjectCode,
        exam_title_hint: examTitleHint,
      });

      if (!scanRes.data.questions || scanRes.data.questions.length === 0) {
        res.status(422).json({
          error:
            'Không thể bóc tách câu hỏi rõ ràng từ tài liệu này (ảnh có thể quá mờ hoặc thiếu chữ). Vui lòng chụp rõ hơn hoặc dán văn bản đề.',
        });
        return;
      }

      // Khớp subject_grade_id tốt nhất trong bảng subjects_grades
      const [sgRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, grade_level, subject_code, subject_name
         FROM subjects_grades
         WHERE grade_level = ? AND UPPER(subject_code) = ?
         LIMIT 1`,
        [scanRes.data.suggested_grade, scanRes.data.suggested_subject_code]
      );
      let suggestedSubjectGradeId: number | null = sgRows[0] ? Number(sgRows[0].id) : null;

      if (!suggestedSubjectGradeId) {
        const [fallbackSg] = await pool.query<RowDataPacket[]>(
          `SELECT id FROM subjects_grades WHERE grade_level = ? ORDER BY id ASC LIMIT 1`,
          [scanRes.data.suggested_grade]
        );
        suggestedSubjectGradeId = fallbackSg[0] ? Number(fallbackSg[0].id) : 1;
      }

      res.status(200).json({
        message: `Đã tách thành công ${scanRes.data.questions.length} câu hỏi từ đề thi!`,
        draft: {
          ...scanRes.data,
          suggested_subject_grade_id: suggestedSubjectGradeId,
        },
      });
    } catch (error) {
      console.error('[curriculum/exams/ai-scan] Error:', error);
      res.status(500).json({ error: 'Không thể phân tích đề thi lúc này. Vui lòng thử lại.' });
    }
  }
);

// POST /api/curriculum/exams/from-scan — Lưu bản nháp sau khi rà soát thành bộ đề thật (Transaction)
router.post(
  '/exams/from-scan',
  authenticateJWT,
  requireRoles('STUDENT', 'MENTOR', 'SCHOOL_ADMIN', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = createExamSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Dữ liệu bộ đề không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const d = parsed.data;
    if (d.questions.length === 0) {
      res.status(400).json({ error: 'Bộ đề cần có ít nhất 1 câu hỏi trước khi lưu.' });
      return;
    }

    const isAdminOrSchool =
      req.user!.role === 'SCHOOL_ADMIN' || req.user!.role === 'SUPER_ADMIN';
    const verifiedFlag = isAdminOrSchool ? (req.body?.is_verified ?? true) : false;

    let conn: PoolConnection | null = null;
    try {
      conn = await pool.getConnection();
      await conn.beginTransaction();

      const [examRes] = await conn.query<ResultSetHeader>(
        `INSERT INTO exams (subject_grade_id, title, exam_category, duration_minutes, min_plan_tier, is_verified, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          d.subject_grade_id,
          d.title,
          d.exam_category,
          d.duration_minutes,
          isAdminOrSchool ? d.min_plan_tier : 'FREE',
          Boolean(verifiedFlag),
          req.user!.id,
        ]
      );
      const examId = examRes.insertId;

      for (const q of d.questions) {
        const cleanOptions = Array.isArray(q.options_json)
          ? q.options_json.map((o) => normalizeExamLatex(o))
          : null;
        await conn.query(
          `INSERT INTO questions (exam_id, question_type, content, options_json, correct_answer, explanation, skill_tag)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            examId,
            q.question_type,
            normalizeExamLatex(q.content),
            cleanOptions ? JSON.stringify(cleanOptions) : null,
            normalizeExamLatex(q.correct_answer),
            q.explanation ? normalizeExamLatex(q.explanation) : null,
            q.skill_tag ?? null,
          ]
        );
      }

      await conn.commit();
      conn.release();
      conn = null;

      await writeAuditLog({
        userId: req.user!.id,
        action: 'CREATE_EXAM_FROM_AI_SCAN',
        targetTable: 'exams',
        targetId: examId,
        newValue: {
          title: d.title,
          question_count: d.questions.length,
          is_verified: Boolean(verifiedFlag),
        },
      });

      res.status(201).json({
        message: verifiedFlag
          ? 'Đã xuất bản bộ đề mới lên kho đề chuẩn!'
          : 'Đã lưu bộ đề cá nhân thành công! Bạn có thể vào làm bài ngay.',
        exam_id: examId,
        is_verified: Boolean(verifiedFlag),
        question_count: d.questions.length,
      });
    } catch (error) {
      if (conn) {
        await conn.rollback();
        conn.release();
      }
      console.error('[curriculum/exams/from-scan] Error:', error);
      res.status(500).json({ error: 'Không thể lưu bộ đề vừa quét.' });
    }
  }
);

// GET /api/curriculum/exams/:id
router.get(
  '/exams/:id',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const examId = Number(req.params.id);
    if (!Number.isInteger(examId) || examId <= 0) {
      res.status(400).json({ error: 'Mã bộ đề không hợp lệ.' });
      return;
    }

    try {
      const plan = await getUserEffectivePlan(req.user?.id, req.user?.role);
      const [examRows] = await pool.query<RowDataPacket[]>(
        `SELECT e.id, e.subject_grade_id, e.title, e.exam_category, e.duration_minutes,
                e.min_plan_tier, e.is_verified, e.created_at,
                sg.grade_level, sg.subject_code, sg.subject_name
         FROM exams e
         INNER JOIN subjects_grades sg ON sg.id = e.subject_grade_id
         WHERE e.id = ?
         LIMIT 1`,
        [examId]
      );

      if (examRows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy bộ đề luyện thi.' });
        return;
      }

      const exam = examRows[0];
      const locked = isTierLocked(String(exam.min_plan_tier), plan.effective_tier);
      if (locked) {
        res.status(403).json({
          error: `Bộ đề này yêu cầu gói ${exam.min_plan_tier}. Vui lòng nâng cấp để làm bài.`,
          locked: true,
          exam: { ...exam, locked: true },
        });
        return;
      }

      const isAdmin =
        req.user?.role === 'SCHOOL_ADMIN' || req.user?.role === 'SUPER_ADMIN';
      const [questions] = await pool.query<RowDataPacket[]>(
        `SELECT id, exam_id, question_type, content, options_json, skill_tag
                ${isAdmin ? ', correct_answer, explanation' : ''}
         FROM questions
         WHERE exam_id = ?
         ORDER BY id ASC`,
        [examId]
      );

      res.status(200).json({
        exam: { ...exam, is_verified: Boolean(exam.is_verified), locked: false },
        questions,
      });
    } catch (error) {
      console.error('[curriculum/exams/:id] Error:', error);
      res.status(500).json({ error: 'Không thể tải chi tiết bộ đề.' });
    }
  }
);

// POST /api/curriculum/exams/:id/submit
router.post(
  '/exams/:id/submit',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const examId = Number(req.params.id);
    if (!Number.isInteger(examId) || examId <= 0) {
      res.status(400).json({ error: 'Mã bộ đề không hợp lệ.' });
      return;
    }

    const parsed = submitExamSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Dữ liệu bài nộp không hợp lệ (cần trường answers dạng object).',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    try {
      const [examRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, title, min_plan_tier FROM exams WHERE id = ? LIMIT 1`,
        [examId]
      );
      if (examRows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy bộ đề.' });
        return;
      }

      const plan = await getUserEffectivePlan(req.user!.id, req.user!.role);
      if (isTierLocked(String(examRows[0].min_plan_tier), plan.effective_tier)) {
        res.status(403).json({
          error: `Bộ đề yêu cầu gói ${examRows[0].min_plan_tier}.`,
          locked: true,
        });
        return;
      }

      const [questions] = await pool.query<RowDataPacket[]>(
        `SELECT id, question_type, content, correct_answer, explanation, skill_tag
         FROM questions
         WHERE exam_id = ?
         ORDER BY id ASC`,
        [examId]
      );

      if (questions.length === 0) {
        res.status(400).json({ error: 'Bộ đề chưa có câu hỏi nào.' });
        return;
      }

      let totalCorrect = 0;
      const wrongQuestions: Array<{
        question_id: number;
        question_type: string;
        content: string;
        your_answer: string;
        correct_answer: string;
        explanation: string | null;
        skill_tag: string | null;
      }> = [];

      for (const q of questions) {
        const qId = String(q.id);
        const studentAns = parsed.data.answers[qId] ?? '';
        const isCorrect =
          normalizeAnswer(studentAns) === normalizeAnswer(String(q.correct_answer));

        if (isCorrect) {
          totalCorrect += 1;
        } else {
          wrongQuestions.push({
            question_id: Number(q.id),
            question_type: String(q.question_type),
            content: String(q.content),
            your_answer: studentAns,
            correct_answer: String(q.correct_answer),
            explanation: q.explanation ? String(q.explanation) : null,
            skill_tag: q.skill_tag ? String(q.skill_tag) : null,
          });
        }
      }

      const totalQuestions = questions.length;
      const score = Number(((totalCorrect / totalQuestions) * 10).toFixed(2));
      const xpEarned = 20 + totalCorrect * 10;

      const [insertRes] = await pool.query<ResultSetHeader>(
        `INSERT INTO exam_submissions (exam_id, student_id, answers_json, score, total_correct, total_questions, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?, NOW())`,
        [
          examId,
          req.user!.id,
          JSON.stringify(parsed.data.answers),
          score,
          totalCorrect,
          totalQuestions,
        ]
      );

      const updatedStats = await awardStudentXpAndStreak(req.user!.id, xpEarned);

      // Cập nhật Chuỗi ngày cùng học (khi cả 2 bạn học đều nộp đề trong ngày) & Nhiệm vụ Tổ đội (đề >= 7.5đ)
      void recordBuddyStudyFromExam(req.user!.id);
      if (score >= 7.5) {
        void advanceCoopQuests(req.user!.id, 'EXAMS_HIGH_SCORE', 1);
      }

      res.status(201).json({
        message: 'Đã chấm điểm bài luyện thi thành công!',
        submission_id: insertRes.insertId,
        exam_id: examId,
        score,
        total_correct: totalCorrect,
        total_questions: totalQuestions,
        xp_earned: xpEarned,
        xp_points: updatedStats?.xp_points ?? null,
        streak_days: updatedStats?.streak_days ?? null,
        wrong_questions: wrongQuestions,
      });
    } catch (error) {
      console.error('[curriculum/exams/:id/submit] Error:', error);
      res.status(500).json({ error: 'Không thể chấm bài luyện thi lúc này.' });
    }
  }
);

// POST /api/curriculum/school/resources
router.post(
  '/school/resources',
  authenticateJWT,
  requireRoles('SCHOOL_ADMIN', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = createResourceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Dữ liệu học liệu không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const d = parsed.data;
    try {
      const [result] = await pool.query<ResultSetHeader>(
        `INSERT INTO learning_resources
          (subject_grade_id, title, topic_tag, resource_type, content_markdown, min_plan_tier, is_verified, approved_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          d.subject_grade_id,
          d.title,
          d.topic_tag ?? null,
          d.resource_type,
          d.content_markdown,
          d.min_plan_tier,
          d.is_verified,
          req.user!.id,
        ]
      );

      await writeAuditLog({
        userId: req.user!.id,
        action: 'SCHOOL_CREATE_RESOURCE',
        targetTable: 'learning_resources',
        targetId: result.insertId,
        newValue: { title: d.title, subject_grade_id: d.subject_grade_id, min_plan_tier: d.min_plan_tier },
      });

      res.status(201).json({
        message: 'Đã thêm học liệu mới vào kho GDPT 2018!',
        resource_id: result.insertId,
      });
    } catch (error) {
      console.error('[curriculum/school/resources] Error:', error);
      res.status(500).json({ error: 'Không thể tạo học liệu mới.' });
    }
  }
);

// POST /api/curriculum/school/exams
router.post(
  '/school/exams',
  authenticateJWT,
  requireRoles('SCHOOL_ADMIN', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = createExamSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Dữ liệu bộ đề không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const d = parsed.data;
    let conn: PoolConnection | null = null;
    try {
      conn = await pool.getConnection();
      await conn.beginTransaction();

      const [examRes] = await conn.query<ResultSetHeader>(
        `INSERT INTO exams
          (subject_grade_id, title, exam_category, duration_minutes, min_plan_tier, is_verified, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          d.subject_grade_id,
          d.title,
          d.exam_category,
          d.duration_minutes,
          d.min_plan_tier,
          d.is_verified,
          req.user!.id,
        ]
      );

      const examId = examRes.insertId;
      for (const q of d.questions) {
        const cleanOptions = Array.isArray(q.options_json)
          ? q.options_json.map((o) => normalizeExamLatex(o))
          : null;
        await conn.query(
          `INSERT INTO questions (exam_id, question_type, content, options_json, correct_answer, explanation, skill_tag)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            examId,
            q.question_type,
            normalizeExamLatex(q.content),
            cleanOptions ? JSON.stringify(cleanOptions) : null,
            normalizeExamLatex(q.correct_answer),
            q.explanation ? normalizeExamLatex(q.explanation) : null,
            q.skill_tag ?? null,
          ]
        );
      }

      await conn.commit();
      conn.release();
      conn = null;

      await writeAuditLog({
        userId: req.user!.id,
        action: 'SCHOOL_CREATE_EXAM',
        targetTable: 'exams',
        targetId: examId,
        newValue: { title: d.title, question_count: d.questions.length, is_verified: d.is_verified },
      });

      res.status(201).json({
        message: 'Đã tạo bộ đề chuẩn trường thành công!',
        exam_id: examId,
        question_count: d.questions.length,
      });
    } catch (error) {
      if (conn) {
        await conn.rollback();
        conn.release();
      }
      console.error('[curriculum/school/exams] Error:', error);
      res.status(500).json({ error: 'Không thể tạo bộ đề mới.' });
    }
  }
);

// PATCH /api/curriculum/school/exams/:id/verify
router.patch(
  '/school/exams/:id/verify',
  authenticateJWT,
  requireRoles('SCHOOL_ADMIN', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const examId = Number(req.params.id);
    if (!Number.isInteger(examId) || examId <= 0) {
      res.status(400).json({ error: 'Mã bộ đề không hợp lệ.' });
      return;
    }

    const parsed = verifyExamSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Trạng thái duyệt không hợp lệ.' });
      return;
    }

    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT id, title, is_verified, created_by FROM exams WHERE id = ? LIMIT 1`,
        [examId]
      );
      if (rows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy bộ đề.' });
        return;
      }

      await pool.query(`UPDATE exams SET is_verified = ? WHERE id = ?`, [
        parsed.data.is_verified,
        examId,
      ]);

      await writeAuditLog({
        userId: req.user!.id,
        action: 'SCHOOL_VERIFY_EXAM',
        targetTable: 'exams',
        targetId: examId,
        oldValue: { is_verified: Boolean(rows[0].is_verified) },
        newValue: { is_verified: parsed.data.is_verified },
      });

      if (parsed.data.is_verified && rows[0].created_by) {
        void sendNotification({
          userId: Number(rows[0].created_by),
          type: 'EXAM',
          title: 'Bộ đề của bạn đã được duyệt công khai!',
          body: `Bộ đề "${rows[0].title}" đã được phê duyệt lên kho đề chuẩn GDPT 2018 của KIOSTUDY.`,
          linkUrl: `/curriculum/exams/${examId}`,
          createdBy: req.user!.id,
        });
      }

      res.status(200).json({
        message: parsed.data.is_verified
          ? `Đã duyệt bộ đề "${rows[0].title}" vào ngân hàng chuẩn!`
          : `Đã ẩn bộ đề "${rows[0].title}".`,
        exam_id: examId,
        is_verified: parsed.data.is_verified,
      });
    } catch (error) {
      console.error('[curriculum/school/exams/:id/verify] Error:', error);
      res.status(500).json({ error: 'Không thể cập nhật trạng thái duyệt bộ đề.' });
    }
  }
);

const updateExamSchema = z.object({
  subject_grade_id: z.coerce.number().int().positive().optional(),
  title: z.string().trim().min(3).max(255).optional(),
  exam_category: z.enum(['MIDTERM', 'FINAL', 'GRADE10', 'THPTQG', 'HSG']).optional(),
  duration_minutes: z.coerce.number().int().min(5).max(180).optional(),
  min_plan_tier: z.enum(['FREE', 'PLUS', 'PRO']).optional(),
  is_verified: z.boolean().optional(),
});

const questionPayloadSchema = z.object({
  question_type: z.enum(['MCQ', 'TRUE_FALSE', 'SHORT_ANSWER']),
  content: z.string().trim().min(3),
  options_json: z.array(z.string()).nullable().optional(),
  correct_answer: z.string().trim().min(1),
  explanation: z.string().optional().nullable(),
  skill_tag: z.string().max(100).optional().nullable(),
});

async function canManageExam(
  examId: number,
  user: { id: number; role: string }
): Promise<{ allowed: boolean; exam?: RowDataPacket; reason?: string }> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM exams WHERE id = ? LIMIT 1`,
    [examId]
  );
  if (rows.length === 0) {
    return { allowed: false, reason: 'NOT_FOUND' };
  }
  const exam = rows[0];
  if (user.role === 'SUPER_ADMIN' || user.role === 'SCHOOL_ADMIN') {
    return { allowed: true, exam };
  }
  if (Number(exam.created_by) === user.id && !Boolean(exam.is_verified)) {
    return { allowed: true, exam };
  }
  return { allowed: false, reason: 'FORBIDDEN', exam };
}

// POST /api/curriculum/exams — Tạo bộ đề mới (kèm mảng câu hỏi tùy chọn)
router.post(
  '/exams',
  authenticateJWT,
  requireRoles('STUDENT', 'MENTOR', 'SCHOOL_ADMIN', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = createExamSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Dữ liệu tạo bộ đề không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const d = parsed.data;
    const isAdminOrSchool =
      req.user!.role === 'SCHOOL_ADMIN' || req.user!.role === 'SUPER_ADMIN';
    const isVerified = isAdminOrSchool ? Boolean(req.body?.is_verified ?? true) : false;

    let conn: PoolConnection | null = null;
    try {
      conn = await pool.getConnection();
      await conn.beginTransaction();

      const [examRes] = await conn.query<ResultSetHeader>(
        `INSERT INTO exams (subject_grade_id, title, exam_category, duration_minutes, min_plan_tier, is_verified, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          d.subject_grade_id,
          d.title,
          d.exam_category,
          d.duration_minutes,
          isAdminOrSchool ? d.min_plan_tier : 'FREE',
          isVerified,
          req.user!.id,
        ]
      );
      const examId = examRes.insertId;

      for (const q of d.questions) {
        const cleanOptions = Array.isArray(q.options_json)
          ? q.options_json.map((o) => normalizeExamLatex(o))
          : null;
        await conn.query(
          `INSERT INTO questions (exam_id, question_type, content, options_json, correct_answer, explanation, skill_tag)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            examId,
            q.question_type,
            normalizeExamLatex(q.content),
            cleanOptions ? JSON.stringify(cleanOptions) : null,
            normalizeExamLatex(q.correct_answer),
            q.explanation ? normalizeExamLatex(q.explanation) : null,
            q.skill_tag ?? null,
          ]
        );
      }

      await conn.commit();
      conn.release();
      conn = null;

      await writeAuditLog({
        userId: req.user!.id,
        action: 'CREATE_EXAM',
        targetTable: 'exams',
        targetId: examId,
        newValue: { title: d.title, question_count: d.questions.length, is_verified: isVerified },
      });

      res.status(201).json({
        message: 'Đã tạo bộ đề thành công!',
        exam_id: examId,
        is_verified: isVerified,
        question_count: d.questions.length,
      });
    } catch (error) {
      if (conn) {
        await conn.rollback();
        conn.release();
      }
      console.error('[curriculum/exams] POST Error:', error);
      res.status(500).json({ error: 'Không thể tạo bộ đề mới.' });
    }
  }
);

// GET /api/curriculum/exams/:id/manage — Xem đầy đủ đề + câu hỏi + đáp án chuẩn để biên tập
router.get(
  '/exams/:id/manage',
  authenticateJWT,
  requireRoles('STUDENT', 'MENTOR', 'SCHOOL_ADMIN', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const examId = Number(req.params.id);
    if (!Number.isInteger(examId) || examId <= 0) {
      res.status(400).json({ error: 'Mã bộ đề không hợp lệ.' });
      return;
    }

    try {
      const check = await canManageExam(examId, req.user!);
      if (!check.allowed) {
        res.status(check.reason === 'NOT_FOUND' ? 404 : 403).json({
          error:
            check.reason === 'NOT_FOUND'
              ? 'Không tìm thấy bộ đề.'
              : 'Bạn không có quyền biên tập bộ đề này.',
        });
        return;
      }

      const [examRows] = await pool.query<RowDataPacket[]>(
        `SELECT e.*, sg.grade_level, sg.subject_code, sg.subject_name
         FROM exams e
         INNER JOIN subjects_grades sg ON sg.id = e.subject_grade_id
         WHERE e.id = ? LIMIT 1`,
        [examId]
      );

      const [questions] = await pool.query<RowDataPacket[]>(
        `SELECT id, exam_id, question_type, content, options_json, correct_answer, explanation, skill_tag
         FROM questions
         WHERE exam_id = ?
         ORDER BY id ASC`,
        [examId]
      );

      res.status(200).json({
        exam: { ...examRows[0], is_verified: Boolean(examRows[0].is_verified) },
        questions,
      });
    } catch (error) {
      console.error('[curriculum/exams/:id/manage] Error:', error);
      res.status(500).json({ error: 'Không thể tải dữ liệu biên tập đề thi.' });
    }
  }
);

// PUT /api/curriculum/exams/:id — Cập nhật thông tin bộ đề
router.put(
  '/exams/:id',
  authenticateJWT,
  requireRoles('STUDENT', 'MENTOR', 'SCHOOL_ADMIN', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const examId = Number(req.params.id);
    if (!Number.isInteger(examId) || examId <= 0) {
      res.status(400).json({ error: 'Mã bộ đề không hợp lệ.' });
      return;
    }

    const parsed = updateExamSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Thông tin cập nhật bộ đề không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    try {
      const check = await canManageExam(examId, req.user!);
      if (!check.allowed || !check.exam) {
        res.status(check.reason === 'NOT_FOUND' ? 404 : 403).json({
          error:
            check.reason === 'NOT_FOUND'
              ? 'Không tìm thấy bộ đề.'
              : 'Bạn không có quyền sửa bộ đề này.',
        });
        return;
      }

      const isAdminOrSchool =
        req.user!.role === 'SCHOOL_ADMIN' || req.user!.role === 'SUPER_ADMIN';
      const d = parsed.data;
      const updates: string[] = [];
      const params: unknown[] = [];

      if (d.subject_grade_id !== undefined) {
        updates.push('subject_grade_id = ?');
        params.push(d.subject_grade_id);
      }
      if (d.title !== undefined) {
        updates.push('title = ?');
        params.push(d.title);
      }
      if (d.exam_category !== undefined) {
        updates.push('exam_category = ?');
        params.push(d.exam_category);
      }
      if (d.duration_minutes !== undefined) {
        updates.push('duration_minutes = ?');
        params.push(d.duration_minutes);
      }
      if (d.min_plan_tier !== undefined && isAdminOrSchool) {
        updates.push('min_plan_tier = ?');
        params.push(d.min_plan_tier);
      }
      if (d.is_verified !== undefined && isAdminOrSchool) {
        updates.push('is_verified = ?');
        params.push(d.is_verified);
      }

      if (updates.length === 0) {
        res.status(400).json({ error: 'Không có trường nào cần cập nhật.' });
        return;
      }

      params.push(examId);
      await pool.query(`UPDATE exams SET ${updates.join(', ')} WHERE id = ?`, params);

      await writeAuditLog({
        userId: req.user!.id,
        action: 'UPDATE_EXAM',
        targetTable: 'exams',
        targetId: examId,
        oldValue: { title: check.exam.title, is_verified: Boolean(check.exam.is_verified) },
        newValue: d,
      });

      res.status(200).json({ message: 'Đã cập nhật thông tin bộ đề thành công!', exam_id: examId });
    } catch (error) {
      console.error('[curriculum/exams/:id] PUT Error:', error);
      res.status(500).json({ error: 'Không thể cập nhật bộ đề.' });
    }
  }
);

// DELETE /api/curriculum/exams/:id — Xóa bộ đề & câu hỏi liên quan an toàn
router.delete(
  '/exams/:id',
  authenticateJWT,
  requireRoles('STUDENT', 'MENTOR', 'SCHOOL_ADMIN', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const examId = Number(req.params.id);
    if (!Number.isInteger(examId) || examId <= 0) {
      res.status(400).json({ error: 'Mã bộ đề không hợp lệ.' });
      return;
    }

    try {
      const check = await canManageExam(examId, req.user!);
      if (!check.allowed || !check.exam) {
        res.status(check.reason === 'NOT_FOUND' ? 404 : 403).json({
          error:
            check.reason === 'NOT_FOUND'
              ? 'Không tìm thấy bộ đề.'
              : 'Bạn không có quyền xóa bộ đề này.',
        });
        return;
      }

      await pool.query(`DELETE FROM questions WHERE exam_id = ?`, [examId]);
      await pool.query(`DELETE FROM exams WHERE id = ?`, [examId]);

      await writeAuditLog({
        userId: req.user!.id,
        action: 'DELETE_EXAM',
        targetTable: 'exams',
        targetId: examId,
        oldValue: { title: check.exam.title },
      });

      res.status(200).json({ message: `Đã xóa bộ đề "${check.exam.title}" thành công.` });
    } catch (error) {
      console.error('[curriculum/exams/:id] DELETE Error:', error);
      res.status(500).json({ error: 'Không thể xóa bộ đề (có thể đang được dùng trong Đấu trường Quiz).' });
    }
  }
);

// POST /api/curriculum/exams/:id/questions — Thêm 1 hoặc nhiều câu hỏi vào đề thi
router.post(
  '/exams/:id/questions',
  authenticateJWT,
  requireRoles('STUDENT', 'MENTOR', 'SCHOOL_ADMIN', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const examId = Number(req.params.id);
    if (!Number.isInteger(examId) || examId <= 0) {
      res.status(400).json({ error: 'Mã bộ đề không hợp lệ.' });
      return;
    }

    const rawList = Array.isArray(req.body?.questions) ? req.body.questions : [req.body];
    const listSchema = z.array(questionPayloadSchema).min(1).max(50);
    const parsed = listSchema.safeParse(rawList);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Dữ liệu câu hỏi không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    try {
      const check = await canManageExam(examId, req.user!);
      if (!check.allowed) {
        res.status(check.reason === 'NOT_FOUND' ? 404 : 403).json({
          error:
            check.reason === 'NOT_FOUND'
              ? 'Không tìm thấy bộ đề.'
              : 'Bạn không có quyền thêm câu hỏi vào bộ đề này.',
        });
        return;
      }

      const insertedIds: number[] = [];
      for (const q of parsed.data) {
        const cleanOptions = Array.isArray(q.options_json)
          ? q.options_json.map((o) => normalizeExamLatex(o))
          : null;
        const [ins] = await pool.query<ResultSetHeader>(
          `INSERT INTO questions (exam_id, question_type, content, options_json, correct_answer, explanation, skill_tag)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            examId,
            q.question_type,
            normalizeExamLatex(q.content),
            cleanOptions ? JSON.stringify(cleanOptions) : null,
            normalizeExamLatex(q.correct_answer),
            q.explanation ? normalizeExamLatex(q.explanation) : null,
            q.skill_tag ?? null,
          ]
        );
        insertedIds.push(ins.insertId);
      }

      await writeAuditLog({
        userId: req.user!.id,
        action: 'ADD_EXAM_QUESTIONS',
        targetTable: 'questions',
        targetId: examId,
        newValue: { exam_id: examId, added_count: insertedIds.length, question_ids: insertedIds },
      });

      res.status(201).json({
        message: `Đã thêm ${insertedIds.length} câu hỏi vào bộ đề!`,
        question_ids: insertedIds,
      });
    } catch (error) {
      console.error('[curriculum/exams/:id/questions] POST Error:', error);
      res.status(500).json({ error: 'Không thể thêm câu hỏi mới.' });
    }
  }
);

// PUT /api/curriculum/questions/:questionId — Sửa chi tiết câu hỏi
router.put(
  '/questions/:questionId',
  authenticateJWT,
  requireRoles('STUDENT', 'MENTOR', 'SCHOOL_ADMIN', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const questionId = Number(req.params.questionId);
    if (!Number.isInteger(questionId) || questionId <= 0) {
      res.status(400).json({ error: 'Mã câu hỏi không hợp lệ.' });
      return;
    }

    const parsed = questionPayloadSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Dữ liệu cập nhật câu hỏi không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    try {
      const [qRows] = await pool.query<RowDataPacket[]>(
        `SELECT * FROM questions WHERE id = ? LIMIT 1`,
        [questionId]
      );
      if (qRows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy câu hỏi.' });
        return;
      }

      const check = await canManageExam(Number(qRows[0].exam_id), req.user!);
      if (!check.allowed) {
        res.status(403).json({ error: 'Bạn không có quyền sửa câu hỏi này.' });
        return;
      }

      const d = parsed.data;
      const updates: string[] = [];
      const params: unknown[] = [];

      if (d.question_type !== undefined) {
        updates.push('question_type = ?');
        params.push(d.question_type);
      }
      if (d.content !== undefined) {
        updates.push('content = ?');
        params.push(normalizeExamLatex(d.content));
      }
      if (d.options_json !== undefined) {
        const cleanOptions = Array.isArray(d.options_json)
          ? d.options_json.map((o) => normalizeExamLatex(o))
          : null;
        updates.push('options_json = ?');
        params.push(cleanOptions ? JSON.stringify(cleanOptions) : null);
      }
      if (d.correct_answer !== undefined) {
        updates.push('correct_answer = ?');
        params.push(normalizeExamLatex(d.correct_answer));
      }
      if (d.explanation !== undefined) {
        updates.push('explanation = ?');
        params.push(d.explanation ? normalizeExamLatex(d.explanation) : null);
      }
      if (d.skill_tag !== undefined) {
        updates.push('skill_tag = ?');
        params.push(d.skill_tag);
      }

      if (updates.length === 0) {
        res.status(400).json({ error: 'Không có thay đổi nào cho câu hỏi.' });
        return;
      }

      params.push(questionId);
      await pool.query(`UPDATE questions SET ${updates.join(', ')} WHERE id = ?`, params);

      await writeAuditLog({
        userId: req.user!.id,
        action: 'UPDATE_QUESTION',
        targetTable: 'questions',
        targetId: questionId,
        oldValue: { content: qRows[0].content, correct_answer: qRows[0].correct_answer },
        newValue: d,
      });

      res.status(200).json({ message: 'Đã cập nhật câu hỏi thành công!', question_id: questionId });
    } catch (error) {
      console.error('[curriculum/questions/:questionId] PUT Error:', error);
      res.status(500).json({ error: 'Không thể cập nhật câu hỏi.' });
    }
  }
);

// DELETE /api/curriculum/questions/:questionId — Xóa câu hỏi khỏi bộ đề
router.delete(
  '/questions/:questionId',
  authenticateJWT,
  requireRoles('STUDENT', 'MENTOR', 'SCHOOL_ADMIN', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const questionId = Number(req.params.questionId);
    if (!Number.isInteger(questionId) || questionId <= 0) {
      res.status(400).json({ error: 'Mã câu hỏi không hợp lệ.' });
      return;
    }

    try {
      const [qRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, exam_id, content FROM questions WHERE id = ? LIMIT 1`,
        [questionId]
      );
      if (qRows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy câu hỏi.' });
        return;
      }

      const check = await canManageExam(Number(qRows[0].exam_id), req.user!);
      if (!check.allowed) {
        res.status(403).json({ error: 'Bạn không có quyền xóa câu hỏi này.' });
        return;
      }

      await pool.query(`DELETE FROM questions WHERE id = ?`, [questionId]);

      await writeAuditLog({
        userId: req.user!.id,
        action: 'DELETE_QUESTION',
        targetTable: 'questions',
        targetId: questionId,
        oldValue: { exam_id: qRows[0].exam_id, content: qRows[0].content },
      });

      res.status(200).json({ message: 'Đã xóa câu hỏi khỏi bộ đề.' });
    } catch (error) {
      console.error('[curriculum/questions/:questionId] DELETE Error:', error);
      res.status(500).json({ error: 'Không thể xóa câu hỏi.' });
    }
  }
);

export default router;
