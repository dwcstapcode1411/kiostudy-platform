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
import { aiTutorProvider, ScannedQuestionItem } from '../ai-engine/aiProvider';
import { getDailyAiQuotaStatus } from '../ai-engine/aiService';
import {
  buildExamScanBatches,
  ExamDocumentError,
  inspectExamInput,
  validatePageRange,
} from '../ai-engine/examDocumentParser';
import {
  fetchQuestionMediaMap,
  insertQuestionMediaAttachments,
  isSafeHttpsUrl,
  isValidQuestionMediaSlot,
  MAX_IMAGES_PER_SLOT,
  MAX_QUESTION_MEDIA_BYTES,
  QUESTION_MEDIA_SLOTS,
} from '../../utils/questionMedia';
import { normalizeExamLatex } from '../../utils/latex';
import { sendNotification } from '../../utils/notify';

const router = Router();

// GET /api/curriculum/media/:mediaId — Trả ảnh nhị phân minh họa câu hỏi (đặt trước authenticateJWT để thẻ <img> trình duyệt nạp mượt với Cache-Control)
router.get('/media/:mediaId', async (req: Request, res: Response): Promise<void> => {
  const mediaId = Number(req.params.mediaId);
  if (!Number.isInteger(mediaId) || mediaId <= 0) {
    res.status(400).json({ error: 'Mã hình ảnh không hợp lệ.' });
    return;
  }

  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, mime_type, file_data, external_url
       FROM question_media
       WHERE id = ?
       LIMIT 1`,
      [mediaId]
    );
    if (rows.length === 0) {
      res.status(404).json({ error: 'Không tìm thấy hình ảnh minh họa.' });
      return;
    }

    const row = rows[0];
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');

    if (row.file_data && Buffer.isBuffer(row.file_data)) {
      res.setHeader('Content-Type', String(row.mime_type || 'image/webp'));
      res.status(200).send(row.file_data);
      return;
    }
    if (row.external_url && isSafeHttpsUrl(String(row.external_url))) {
      res.redirect(302, String(row.external_url));
      return;
    }

    res.status(404).json({ error: 'Dữ liệu hình ảnh trống.' });
  } catch (error) {
    console.error('[curriculum/media/:mediaId] Error:', error);
    res.status(500).json({ error: 'Không thể tải hình ảnh minh họa.' });
  }
});

// Bắt buộc đăng nhập cho toàn bộ các endpoint Kho học liệu & Luyện thi còn lại
router.use(authenticateJWT);

const examScanUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024, // Tối đa 15MB/tệp trên RAM
    files: 12,
  },
  fileFilter: (_req, file, cb) => {
    const name = (file.originalname || '').toLowerCase();
    // Cho phép .doc đi qua multer để handler trả đúng mã lỗi 400 UNSUPPORTED_LEGACY_DOC
    const allowedMimes = [
      'image/jpeg',
      'image/png',
      'image/webp',
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/msword',
      'application/octet-stream',
    ];
    const allowedExt = /\.(jpe?g|png|webp|pdf|docx|doc)$/i.test(name);
    if (allowedMimes.includes(file.mimetype) || allowedExt) {
      cb(null, true);
    } else {
      cb(new Error('Chỉ hỗ trợ Ảnh (JPG/PNG/WebP), PDF (.pdf) hoặc Word (.docx).'));
    }
  },
});

const questionMediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_QUESTION_MEDIA_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/webp', 'image/png', 'image/jpeg', 'image/jpg'];
    if (allowed.includes(file.mimetype.toLowerCase())) {
      cb(null, true);
    } else {
      cb(new Error('Chỉ hỗ trợ ảnh WebP, PNG hoặc JPG (tối đa 350KB).'));
    }
  },
});

const mediaAttachmentSchema = z.object({
  slot: z.enum(QUESTION_MEDIA_SLOTS).optional().default('QUESTION'),
  image_base64: z.string().optional().nullable(),
  external_url: z.string().max(500).optional().nullable(),
  caption: z.string().max(200).optional().nullable(),
  alt_text: z.string().max(200).optional().nullable(),
  sort_order: z.coerce.number().int().min(0).max(20).optional(),
});

const proctorEventSchema = z.object({
  type: z.string().trim().min(1).max(60),
  timestamp: z.string().trim().min(1).max(64),
  detail: z.string().trim().max(240).optional(),
});

const submitExamSchema = z.object({
  answers: z.record(z.string(), z.string()),
  proctor_mode: z
    .enum(['STRICT_PROCTOR', 'PRACTICE_PROCTOR', 'STANDARD', 'OFF'])
    .optional()
    .default('STANDARD'),
  proctor_warnings_count: z.coerce.number().int().min(0).max(50).optional().default(0),
  tab_switch_count: z.coerce.number().int().min(0).max(50).optional().default(0),
  fullscreen_exit_count: z.coerce.number().int().min(0).max(50).optional().default(0),
  auto_submitted_by_proctor: z.boolean().optional().default(false),
  terminated_reason: z.string().trim().max(180).optional().nullable(),
  proctor_events_json: z.array(proctorEventSchema).max(50).optional().nullable(),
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
        media_attachments: z.array(mediaAttachmentSchema).max(12).optional().default([]),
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
                (SELECT COUNT(*) FROM questions q WHERE q.exam_id = e.id) AS question_count,
                (SELECT COUNT(*) FROM question_media qm INNER JOIN questions q2 ON q2.id = qm.question_id WHERE q2.exam_id = e.id) AS media_count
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

// POST /api/curriculum/exams/ai-scan/inspect — Phân tích nhanh số trang, số lượt tiêu thụ & bóc ảnh DOCX (0 lượt AI)
router.post(
  '/exams/ai-scan/inspect',
  authenticateJWT,
  requireRoles('STUDENT', 'MENTOR', 'SCHOOL_ADMIN', 'SUPER_ADMIN'),
  (req: Request, res: Response, next) => {
    examScanUpload.array('files', 12)(req, res, (err) => {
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
      const totalBytes = files.reduce((acc, f) => acc + f.size, 0);
      if (totalBytes > 15 * 1024 * 1024) {
        res.status(400).json({
          code: 'TOTAL_SIZE_EXCEEDED',
          error: 'Tổng dung lượng tệp tải lên vượt quá 15MB. Vui lòng nén nhỏ lại trước khi quét.',
        });
        return;
      }

      const rawText = typeof req.body?.raw_text === 'string' ? req.body.raw_text.trim() : '';
      const inspected = await inspectExamInput(files, rawText);
      const quota = await getDailyAiQuotaStatus(req.user!.id, req.user!.role);

      // Nếu client có gửi kèm page_from/page_to khi inspect để tính trước
      let creditsRequired = inspected.credits_required;
      let selectedRange = inspected.default_range;
      if (req.body?.page_from !== undefined || req.body?.page_to !== undefined) {
        const range = validatePageRange(inspected.total_pages, req.body?.page_from, req.body?.page_to);
        creditsRequired = range.creditsRequired;
        selectedRange = { from: range.pageFrom, to: range.pageTo };
      }

      res.status(200).json({
        source_format: inspected.source_format,
        total_pages: inspected.total_pages,
        default_range: selectedRange,
        max_pages_per_scan: inspected.max_pages_per_scan,
        pages_per_credit: inspected.pages_per_credit,
        credits_required: creditsRequired,
        remaining_credits_today: quota.remaining,
        used_today: quota.used_today,
        daily_limit: quota.daily_limit,
        plan_code: quota.plan_code,
        docx_image_count: inspected.docx_image_count,
        extracted_docx_images: inspected.extracted_docx_images,
      });
    } catch (error) {
      if (error instanceof ExamDocumentError) {
        res.status(error.status).json({
          code: error.code,
          error: error.message,
          ...(error.details ? { details: error.details } : {}),
        });
        return;
      }
      console.error('[curriculum/exams/ai-scan/inspect] Error:', error);
      res.status(500).json({ error: 'Không thể phân tích tài liệu lúc này.' });
    }
  }
);

// POST /api/curriculum/exams/ai-scan — Quét đề thi Ảnh/PDF/DOCX/Text theo lô 4 trang = 1 lượt (tối đa 12 trang = 3 lượt)
router.post(
  '/exams/ai-scan',
  authenticateJWT,
  requireRoles('STUDENT', 'MENTOR', 'SCHOOL_ADMIN', 'SUPER_ADMIN'),
  (req: Request, res: Response, next) => {
    examScanUpload.array('files', 12)(req, res, (err) => {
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
      const totalBytes = files.reduce((acc, f) => acc + f.size, 0);
      if (totalBytes > 15 * 1024 * 1024) {
        res.status(400).json({
          code: 'TOTAL_SIZE_EXCEEDED',
          error: 'Tổng dung lượng tệp tải lên vượt quá 15MB.',
        });
        return;
      }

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
      const requestedCategory =
        typeof req.body?.exam_category === 'string' &&
        ['MIDTERM', 'FINAL', 'GRADE10', 'THPTQG', 'HSG'].includes(req.body.exam_category.toUpperCase())
          ? (req.body.exam_category.toUpperCase() as 'MIDTERM' | 'FINAL' | 'GRADE10' | 'THPTQG' | 'HSG')
          : undefined;

      // 1. Phân tích định dạng & kiểm tra khoảng trang (tối đa 12 trang = 3 lượt)
      const inspected = await inspectExamInput(files, rawText);
      const { pageFrom, pageTo, selectedPages, creditsRequired } = validatePageRange(
        inspected.total_pages,
        req.body?.page_from,
        req.body?.page_to
      );

      // 2. Kiểm tra hạn mức Quota Guard trước khi gọi Gemini
      const quotaBefore = await getDailyAiQuotaStatus(req.user!.id, req.user!.role);
      if (quotaBefore.used_today + creditsRequired > quotaBefore.daily_limit) {
        res.status(403).json({
          code: 'QUOTA_EXCEEDED',
          error: `Quét ${selectedPages} trang cần ${creditsRequired} lượt AI, nhưng hôm nay bạn chỉ còn ${quotaBefore.remaining}/${quotaBefore.daily_limit} lượt. Hãy thu hẹp khoảng trang (1–4 trang chỉ tốn 1 lượt) hoặc nâng cấp gói.`,
          credits_required: creditsRequired,
          remaining_today: quotaBefore.remaining,
          daily_limit: quotaBefore.daily_limit,
          plan_code: quotaBefore.plan_code,
        });
        return;
      }

      // 3. Tách thành các lô tối đa 4 trang / lần gọi AI và chạy tuần tự bảo vệ RAM Render
      const batches = await buildExamScanBatches(files, rawText, inspected, pageFrom, pageTo);
      const mergedQuestions: ScannedQuestionItem[] = [];
      let batchesSucceeded = 0;
      let anyGeminiSuccess = false;
      let detectedTitle = examTitleHint || '';
      let detectedGrade = gradeLevel || 10;
      let detectedSubject = subjectCode || 'TOAN';
      let detectedCategory: 'MIDTERM' | 'FINAL' | 'GRADE10' | 'THPTQG' | 'HSG' =
        requestedCategory || 'MIDTERM';
      let detectedDuration = 45;

      for (const batch of batches) {
        const batchRes = await aiTutorProvider.scanExamToStructuredJson({
          raw_text: batch.raw_text,
          attachments: batch.attachments,
          grade_level: gradeLevel,
          subject_code: subjectCode,
          exam_title_hint: examTitleHint,
          batch_page_from: batch.page_from,
          batch_page_to: batch.page_to,
        });

        const batchQuestions = batchRes.data.questions || [];
        if (batchRes.ai_provider_mode === 'GEMINI' && batchQuestions.length > 0) {
          batchesSucceeded += 1;
          anyGeminiSuccess = true;
        }

        if (batch.batch_index === 0) {
          if (!detectedTitle) detectedTitle = batchRes.data.title;
          detectedGrade = batchRes.data.suggested_grade || detectedGrade;
          detectedSubject = batchRes.data.suggested_subject_code || detectedSubject;
          if (!requestedCategory) detectedCategory = batchRes.data.exam_category || detectedCategory;
          detectedDuration = batchRes.data.duration_minutes || detectedDuration;
        }

        for (const q of batchQuestions) {
          mergedQuestions.push(q);
        }
      }

      // 4. Nguyên tắc hoàn lượt công bằng: chỉ trừ đúng batches_succeeded (0 nếu toàn bộ Fallback / 0 câu)
      const creditsConsumed = anyGeminiSuccess && mergedQuestions.length > 0 ? batchesSucceeded : 0;
      const providerMode: 'GEMINI' | 'FALLBACK' = anyGeminiSuccess ? 'GEMINI' : 'FALLBACK';

      await pool.query(
        `INSERT INTO ai_scan_logs
           (user_id, source_format, total_pages, scanned_pages, batches_total, batches_succeeded, credits_consumed, questions_extracted, ai_provider_mode)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          req.user!.id,
          inspected.source_format,
          Math.min(127, inspected.total_pages),
          Math.min(127, selectedPages),
          batches.length,
          batchesSucceeded,
          creditsConsumed,
          mergedQuestions.length,
          providerMode,
        ]
      );

      const quotaAfter = await getDailyAiQuotaStatus(req.user!.id, req.user!.role);

      if (mergedQuestions.length === 0) {
        res.status(422).json({
          error:
            'Không thể bóc tách câu hỏi rõ ràng từ khoảng trang đã chọn (không trừ lượt AI). Vui lòng chụp rõ hơn hoặc chọn đúng trang có câu hỏi.',
          credits_consumed: 0,
          remaining_credits_today: quotaAfter.remaining,
        });
        return;
      }

      // Khớp subject_grade_id tốt nhất trong bảng subjects_grades
      const [sgRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, grade_level, subject_code, subject_name
         FROM subjects_grades
         WHERE grade_level = ? AND UPPER(subject_code) = ?
         LIMIT 1`,
        [detectedGrade, detectedSubject]
      );
      let suggestedSubjectGradeId: number | null = sgRows[0] ? Number(sgRows[0].id) : null;

      if (!suggestedSubjectGradeId) {
        const [fallbackSg] = await pool.query<RowDataPacket[]>(
          `SELECT id FROM subjects_grades WHERE grade_level = ? ORDER BY id ASC LIMIT 1`,
          [detectedGrade]
        );
        suggestedSubjectGradeId = fallbackSg[0] ? Number(fallbackSg[0].id) : 1;
      }

      res.status(200).json({
        message: `Đã tách thành công ${mergedQuestions.length} câu hỏi từ trang ${pageFrom}–${pageTo} (tiêu thụ ${creditsConsumed} lượt AI)!`,
        source_format: inspected.source_format,
        total_pages: inspected.total_pages,
        scanned_pages: selectedPages,
        page_range: { from: pageFrom, to: pageTo },
        batches_total: batches.length,
        batches_succeeded: batchesSucceeded,
        credits_consumed: creditsConsumed,
        remaining_credits_today: quotaAfter.remaining,
        daily_limit: quotaAfter.daily_limit,
        extracted_docx_images: inspected.extracted_docx_images,
        draft: {
          title: detectedTitle || `Đề luyện tập lớp ${detectedGrade}`,
          suggested_grade: detectedGrade,
          suggested_subject_code: detectedSubject,
          exam_category: detectedCategory,
          duration_minutes: detectedDuration,
          suggested_subject_grade_id: suggestedSubjectGradeId,
          questions: mergedQuestions,
        },
      });
    } catch (error) {
      if (error instanceof ExamDocumentError) {
        res.status(error.status).json({
          code: error.code,
          error: error.message,
          ...(error.details ? { details: error.details } : {}),
        });
        return;
      }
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

      let totalMediaSaved = 0;
      for (const q of d.questions) {
        const cleanOptions = Array.isArray(q.options_json)
          ? q.options_json.map((o) => normalizeExamLatex(o))
          : null;
        const [qIns] = await conn.query<ResultSetHeader>(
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
        if (q.media_attachments && q.media_attachments.length > 0) {
          const added = await insertQuestionMediaAttachments(
            conn,
            qIns.insertId,
            q.media_attachments,
            req.user!.id
          );
          totalMediaSaved += added.length;
        }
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
          media_count: totalMediaSaved,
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
        media_count: totalMediaSaved,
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

// GET /api/curriculum/exams/submissions/:submissionId — Xem chi tiết kết quả & biên bản giám sát bài thi
router.get(
  '/exams/submissions/:submissionId',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const submissionId = Number(req.params.submissionId);
    if (!Number.isInteger(submissionId) || submissionId <= 0) {
      res.status(400).json({ error: 'Mã bài nộp không hợp lệ.' });
      return;
    }

    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT es.id, es.exam_id, es.student_id, es.answers_json, es.score,
                es.total_correct, es.total_questions,
                es.proctor_mode, es.proctor_warnings_count, es.tab_switch_count,
                es.fullscreen_exit_count, es.auto_submitted_by_proctor,
                es.terminated_reason, es.proctor_events_json, es.submitted_at,
                e.title AS exam_title, e.exam_category, e.duration_minutes,
                sg.subject_name, sg.grade_level
         FROM exam_submissions es
         INNER JOIN exams e ON e.id = es.exam_id
         LEFT JOIN subjects_grades sg ON sg.id = e.subject_grade_id
         WHERE es.id = ?
         LIMIT 1`,
        [submissionId]
      );
      if (rows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy bài nộp.' });
        return;
      }

      const sub = rows[0];
      const studentId = Number(sub.student_id);
      const viewer = req.user!;
      let allowed =
        viewer.id === studentId ||
        viewer.role === 'SUPER_ADMIN' ||
        viewer.role === 'SCHOOL_ADMIN';

      if (!allowed && viewer.role === 'PARENT') {
        const [links] = await pool.query<RowDataPacket[]>(
          `SELECT id FROM parent_student_links
           WHERE parent_id = ? AND student_id = ? AND status = 'LINKED'
           LIMIT 1`,
          [viewer.id, studentId]
        );
        allowed = links.length > 0;
      }

      if (!allowed) {
        res.status(403).json({ error: 'Bạn không có quyền xem kết quả bài thi này.' });
        return;
      }

      let proctorEvents: unknown[] = [];
      if (Array.isArray(sub.proctor_events_json)) {
        proctorEvents = sub.proctor_events_json;
      } else if (typeof sub.proctor_events_json === 'string') {
        try {
          const p = JSON.parse(sub.proctor_events_json);
          if (Array.isArray(p)) proctorEvents = p;
        } catch {
          proctorEvents = [];
        }
      }

      const autoSub = Boolean(sub.auto_submitted_by_proctor);
      res.status(200).json({
        submission: {
          id: Number(sub.id),
          exam_id: Number(sub.exam_id),
          student_id: studentId,
          exam_title: String(sub.exam_title || ''),
          exam_category: String(sub.exam_category || ''),
          subject_name: sub.subject_name ? String(sub.subject_name) : null,
          grade_level: sub.grade_level ? Number(sub.grade_level) : null,
          score: Number(sub.score || 0),
          total_correct: Number(sub.total_correct || 0),
          total_questions: Number(sub.total_questions || 0),
          proctor_mode: String(sub.proctor_mode || 'STANDARD'),
          proctor_warnings_count: Number(sub.proctor_warnings_count || 0),
          tab_switch_count: Number(sub.tab_switch_count || 0),
          fullscreen_exit_count: Number(sub.fullscreen_exit_count || 0),
          auto_submitted_by_proctor: autoSub,
          terminated_reason: sub.terminated_reason ? String(sub.terminated_reason) : null,
          proctor_events_json: proctorEvents,
          status_label: autoSub
            ? 'Kết thúc tự động do thoát màn hình giám sát'
            : Number(sub.tab_switch_count || 0) === 0 && Number(sub.fullscreen_exit_count || 0) === 0
              ? 'Tập trung hoàn hảo (0 vi phạm)'
              : 'Hoàn thành (có cảnh cáo giám sát)',
          submitted_at: sub.submitted_at,
        },
      });
    } catch (error) {
      console.error('[curriculum/exams/submissions/:submissionId] Error:', error);
      res.status(500).json({ error: 'Không thể tải kết quả bài nộp.' });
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

      const mediaMap = await fetchQuestionMediaMap(questions.map((q) => Number(q.id)));
      const questionsWithMedia = questions.map((q) => ({
        ...q,
        media: mediaMap.get(Number(q.id)) || [],
      }));

      res.status(200).json({
        exam: { ...exam, is_verified: Boolean(exam.is_verified), locked: false },
        questions: questionsWithMedia,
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

      const mediaMap = await fetchQuestionMediaMap(questions.map((q) => Number(q.id)));

      let totalCorrect = 0;
      const wrongQuestions: Array<{
        question_id: number;
        question_type: string;
        content: string;
        your_answer: string;
        correct_answer: string;
        explanation: string | null;
        skill_tag: string | null;
        media: unknown[];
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
            media: mediaMap.get(Number(q.id)) || [],
          });
        }
      }

      const totalQuestions = questions.length;
      const score = Number(((totalCorrect / totalQuestions) * 10).toFixed(2));
      const proctorMode = parsed.data.proctor_mode || 'STANDARD';
      const proctorWarningsCount = Number(parsed.data.proctor_warnings_count || 0);
      const tabSwitchCount = Number(parsed.data.tab_switch_count || 0);
      const fullscreenExitCount = Number(parsed.data.fullscreen_exit_count || 0);
      const autoSubmittedByProctor = Boolean(parsed.data.auto_submitted_by_proctor);
      const terminatedReason = parsed.data.terminated_reason
        ? String(parsed.data.terminated_reason).slice(0, 180)
        : autoSubmittedByProctor
          ? 'Kết thúc tự động do thoát màn hình giám sát'
          : null;
      const proctorEvents = Array.isArray(parsed.data.proctor_events_json)
        ? parsed.data.proctor_events_json
        : [];

      // Nếu kết thúc tự động do vi phạm giám sát -> vẫn chấm đúng số câu đã làm, KHÔNG cộng thưởng XP hoàn hảo
      const xpEarned = autoSubmittedByProctor
        ? Math.max(0, totalCorrect * 5)
        : 20 + totalCorrect * 10 + (totalCorrect === totalQuestions ? 20 : 0);

      const [insertRes] = await pool.query<ResultSetHeader>(
        `INSERT INTO exam_submissions (
           exam_id, student_id, answers_json, score, total_correct, total_questions,
           proctor_mode, proctor_warnings_count, tab_switch_count, fullscreen_exit_count,
           auto_submitted_by_proctor, terminated_reason, proctor_events_json, submitted_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
        [
          examId,
          req.user!.id,
          JSON.stringify(parsed.data.answers),
          score,
          totalCorrect,
          totalQuestions,
          proctorMode,
          proctorWarningsCount,
          tabSwitchCount,
          fullscreenExitCount,
          autoSubmittedByProctor ? 1 : 0,
          terminatedReason,
          proctorEvents.length > 0 ? JSON.stringify(proctorEvents) : null,
        ]
      );

      const updatedStats = await awardStudentXpAndStreak(req.user!.id, xpEarned);

      // Cập nhật Chuỗi ngày cùng học (khi cả 2 bạn học đều nộp đề trong ngày) & Nhiệm vụ Tổ đội (đề >= 7.5đ và không vi phạm giám sát)
      void recordBuddyStudyFromExam(req.user!.id);
      if (score >= 7.5 && !autoSubmittedByProctor) {
        void advanceCoopQuests(req.user!.id, 'EXAMS_HIGH_SCORE', 1);
      }

      const proctorStatusLabel = autoSubmittedByProctor
        ? 'Kết thúc tự động do thoát màn hình giám sát'
        : tabSwitchCount === 0 && fullscreenExitCount === 0
          ? 'Tập trung hoàn hảo (0 vi phạm)'
          : 'Hoàn thành (có cảnh cáo giám sát)';

      res.status(201).json({
        message: autoSubmittedByProctor
          ? 'Bài thi đã kết thúc tự động do thoát màn hình giám sát.'
          : 'Đã chấm điểm bài luyện thi thành công!',
        submission_id: insertRes.insertId,
        exam_id: examId,
        score,
        total_correct: totalCorrect,
        total_questions: totalQuestions,
        xp_earned: xpEarned,
        xp_points: updatedStats?.xp_points ?? null,
        streak_days: updatedStats?.streak_days ?? null,
        proctor_mode: proctorMode,
        proctor_warnings_count: proctorWarningsCount,
        tab_switch_count: tabSwitchCount,
        fullscreen_exit_count: fullscreenExitCount,
        auto_submitted_by_proctor: autoSubmittedByProctor,
        terminated_reason: terminatedReason,
        proctor_events_json: proctorEvents,
        proctor_status_label: proctorStatusLabel,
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
  media_attachments: z.array(mediaAttachmentSchema).max(12).optional(),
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

      const mediaMap = await fetchQuestionMediaMap(questions.map((q) => Number(q.id)));
      const questionsWithMedia = questions.map((q) => ({
        ...q,
        media: mediaMap.get(Number(q.id)) || [],
      }));

      res.status(200).json({
        exam: { ...examRows[0], is_verified: Boolean(examRows[0].is_verified) },
        questions: questionsWithMedia,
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
        if (q.media_attachments && q.media_attachments.length > 0) {
          await insertQuestionMediaAttachments(pool, ins.insertId, q.media_attachments, req.user!.id);
        }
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

// POST /api/curriculum/questions/:questionId/media — Gắn ảnh minh họa cho câu hỏi (multipart file HOẶC image_base64 / external_url)
router.post(
  '/questions/:questionId/media',
  authenticateJWT,
  requireRoles('STUDENT', 'MENTOR', 'SCHOOL_ADMIN', 'SUPER_ADMIN'),
  (req: Request, res: Response, next) => {
    const ct = String(req.headers['content-type'] || '');
    if (ct.includes('multipart/form-data')) {
      questionMediaUpload.single('file')(req, res, (err) => {
        if (err) {
          res.status(400).json({ error: err.message || 'Ảnh tải lên không hợp lệ (tối đa 350KB).' });
          return;
        }
        next();
      });
    } else {
      next();
    }
  },
  async (req: Request, res: Response): Promise<void> => {
    const questionId = Number(req.params.questionId);
    if (!Number.isInteger(questionId) || questionId <= 0) {
      res.status(400).json({ error: 'Mã câu hỏi không hợp lệ.' });
      return;
    }

    try {
      const [qRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, exam_id FROM questions WHERE id = ? LIMIT 1`,
        [questionId]
      );
      if (qRows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy câu hỏi.' });
        return;
      }

      const check = await canManageExam(Number(qRows[0].exam_id), req.user!);
      if (!check.allowed) {
        res.status(403).json({ error: 'Bạn không có quyền gắn hình ảnh cho câu hỏi này.' });
        return;
      }

      const rawSlot = String(req.body?.slot || 'QUESTION').toUpperCase();
      const slot = isValidQuestionMediaSlot(rawSlot) ? rawSlot : 'QUESTION';
      const caption = req.body?.caption ? String(req.body.caption).trim().slice(0, 200) : null;
      const altText = req.body?.alt_text ? String(req.body.alt_text).trim().slice(0, 200) : caption;

      let imageBase64: string | null = null;
      if (req.file && req.file.buffer) {
        const mime = req.file.mimetype === 'image/jpg' ? 'image/jpeg' : req.file.mimetype;
        imageBase64 = `data:${mime};base64,${req.file.buffer.toString('base64')}`;
      } else if (typeof req.body?.image_base64 === 'string' && req.body.image_base64.trim()) {
        imageBase64 = req.body.image_base64.trim();
      }
      const externalUrl =
        !imageBase64 && typeof req.body?.external_url === 'string' && req.body.external_url.trim()
          ? req.body.external_url.trim()
          : null;

      if (!imageBase64 && !externalUrl) {
        res.status(400).json({
          error: `Vui lòng gửi tệp ảnh WebP/PNG/JPG (<= ${Math.round(MAX_QUESTION_MEDIA_BYTES / 1024)}KB) hoặc đường dẫn HTTPS hợp lệ.`,
        });
        return;
      }

      const [existingSlotRows] = await pool.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS cnt FROM question_media WHERE question_id = ? AND slot = ?`,
        [questionId, slot]
      );
      if (Number(existingSlotRows[0]?.cnt || 0) >= MAX_IMAGES_PER_SLOT) {
        res.status(400).json({
          error: `Vị trí ${slot} chỉ hỗ trợ tối đa ${MAX_IMAGES_PER_SLOT} hình ảnh minh họa.`,
        });
        return;
      }

      const inserted = await insertQuestionMediaAttachments(
        pool,
        questionId,
        [{ slot, image_base64: imageBase64, external_url: externalUrl, caption, alt_text: altText }],
        req.user!.id
      );

      await writeAuditLog({
        userId: req.user!.id,
        action: 'ADD_QUESTION_MEDIA',
        targetTable: 'question_media',
        targetId: inserted[0]?.id ?? questionId,
        newValue: { question_id: questionId, slot, file_size: inserted[0]?.file_size ?? 0 },
      });

      res.status(201).json({
        message: 'Đã gắn hình ảnh minh họa cho câu hỏi!',
        media: inserted[0],
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Không thể gắn hình ảnh minh họa.';
      res.status(400).json({ error: msg });
    }
  }
);

// DELETE /api/curriculum/media/:mediaId — Xóa hình ảnh minh họa của câu hỏi
router.delete(
  '/media/:mediaId',
  authenticateJWT,
  requireRoles('STUDENT', 'MENTOR', 'SCHOOL_ADMIN', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const mediaId = Number(req.params.mediaId);
    if (!Number.isInteger(mediaId) || mediaId <= 0) {
      res.status(400).json({ error: 'Mã hình ảnh không hợp lệ.' });
      return;
    }

    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT qm.id, qm.question_id, q.exam_id
         FROM question_media qm
         INNER JOIN questions q ON q.id = qm.question_id
         WHERE qm.id = ?
         LIMIT 1`,
        [mediaId]
      );
      if (rows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy hình ảnh minh họa.' });
        return;
      }

      const check = await canManageExam(Number(rows[0].exam_id), req.user!);
      if (!check.allowed) {
        res.status(403).json({ error: 'Bạn không có quyền xóa hình ảnh này.' });
        return;
      }

      await pool.query(`DELETE FROM question_media WHERE id = ?`, [mediaId]);

      await writeAuditLog({
        userId: req.user!.id,
        action: 'DELETE_QUESTION_MEDIA',
        targetTable: 'question_media',
        targetId: mediaId,
        oldValue: { question_id: Number(rows[0].question_id), exam_id: Number(rows[0].exam_id) },
      });

      res.status(200).json({ message: 'Đã xóa hình ảnh minh họa.' });
    } catch (error) {
      console.error('[curriculum/media/:mediaId] DELETE Error:', error);
      res.status(500).json({ error: 'Không thể xóa hình ảnh minh họa.' });
    }
  }
);

export default router;
