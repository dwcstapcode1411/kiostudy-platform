import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import {
  authenticateJWT,
  optionalAuthenticateJWT,
  requireRoles,
  writeAuditLog,
} from '../../middleware/auth';
import {
  awardStudentXpAndStreak,
  getUserEffectivePlan,
  isTierLocked,
} from '../../utils/studentStats';

const router = Router();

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
  optionalAuthenticateJWT,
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

// GET /api/curriculum/exams
router.get(
  '/exams',
  optionalAuthenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const plan = await getUserEffectivePlan(req.user?.id, req.user?.role);

      const conditions: string[] = [];
      const params: unknown[] = [];

      if (req.user?.role !== 'SCHOOL_ADMIN' && req.user?.role !== 'SUPER_ADMIN') {
        conditions.push('e.is_verified = TRUE');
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
                e.min_plan_tier, e.is_verified, e.created_at,
                sg.grade_level, sg.subject_code, sg.subject_name,
                (SELECT COUNT(*) FROM questions q WHERE q.exam_id = e.id) AS question_count
         FROM exams e
         INNER JOIN subjects_grades sg ON sg.id = e.subject_grade_id
         ${whereClause}
         ORDER BY sg.grade_level ASC, e.id ASC`,
        params
      );

      const exams = rows.map((row) => ({
        ...row,
        is_verified: Boolean(row.is_verified),
        locked: isTierLocked(String(row.min_plan_tier), plan.effective_tier),
      }));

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

// GET /api/curriculum/exams/:id
router.get(
  '/exams/:id',
  optionalAuthenticateJWT,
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
        await conn.query(
          `INSERT INTO questions (exam_id, question_type, content, options_json, correct_answer, explanation, skill_tag)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            examId,
            q.question_type,
            q.content,
            q.options_json ? JSON.stringify(q.options_json) : null,
            q.correct_answer,
            q.explanation ?? null,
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
        `SELECT id, title, is_verified FROM exams WHERE id = ? LIMIT 1`,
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

export default router;
