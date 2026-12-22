import { Router, Request, Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import { authenticateJWT } from '../../middleware/auth';
import { awardStudentXpAndStreak } from '../../utils/studentStats';
import { aiTutorProvider } from './aiProvider';
import {
  getDailyAiQuotaStatus,
  gradeAndPersistReverseProof,
  sha256Hash,
  stripBase64DataUrl,
} from './aiService';

const router = Router();

// RAM-only upload: ảnh chỉ nằm trên Buffer RAM và được giải phóng ngay sau khi gọi AI
const uploadMemory = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 8 * 1024 * 1024, // 8MB max
  },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Chỉ hỗ trợ tệp hình ảnh (PNG, JPG, WEBP).'));
    }
  },
});

const reviewLectureSchema = z.object({
  title: z.string().trim().min(2).max(255).optional(),
  lecture_text: z.string().trim().min(20).optional(),
  resource_id: z.coerce.number().int().positive().optional(),
  subject_grade_id: z.coerce.number().int().positive().optional().nullable(),
  diagnosis_id: z.coerce.number().int().positive().optional().nullable(),
});

const gradeReverseProofSchema = z.object({
  session_id: z.coerce.number().int().positive(),
  topic_goal: z.string().trim().max(1000).optional().nullable(),
  explanation_text: z.string().trim().min(15, 'Bài giải thích tối thiểu 15 ký tự').max(6000),
  audio_transcript: z.string().trim().max(6000).optional().nullable(),
});

const hintSocraticSchema = z.object({
  question_text: z.string().trim().min(2, 'Vui lòng nhập câu hỏi cần gợi ý').max(3000),
  student_attempt: z.string().trim().max(3000).optional(),
  conversation_history: z
    .array(
      z.object({
        role: z.enum(['student', 'tutor']),
        content: z.string().trim().min(1).max(2000),
      })
    )
    .max(10)
    .optional(),
});

const flashcardProgressSchema = z.object({
  mastery_pct: z.coerce.number().int().min(0).max(100),
  xp_bonus: z.coerce.number().int().min(0).max(100).optional().default(0),
});

async function fetchRecommendedMentors(subjectCode?: string | null) {
  const [mentors] = await pool.query<RowDataPacket[]>(
    `SELECT u.id AS user_id, u.full_name, u.school_name,
            mp.mentor_type, mp.bio, mp.subjects_json, mp.hourly_rate,
            mp.verification_step, mp.verification_status, mp.rating_avg
     FROM mentor_profiles mp
     INNER JOIN users u ON u.id = mp.user_id
     WHERE mp.verification_status = 'VERIFIED_ACTIVE' AND u.is_active = TRUE
     ORDER BY mp.rating_avg DESC, mp.bonus_points DESC
     LIMIT 10`
  );

  if (subjectCode) {
    const codeUpper = subjectCode.toUpperCase();
    const matched = mentors.filter((m) => {
      const list = Array.isArray(m.subjects_json) ? m.subjects_json : [];
      return list.map((s: unknown) => String(s).toUpperCase()).includes(codeUpper);
    });
    if (matched.length > 0) return matched.slice(0, 3);
  }
  return mentors.slice(0, 3);
}

// POST /api/ai/diagnose — AI Chẩn đoán 3 dạng đứt gãy nhận thức (Ảnh RAM-only hoặc Văn bản + SHA-256 Cache)
router.post(
  '/diagnose',
  authenticateJWT,
  uploadMemory.single('file'),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const contentText =
        typeof req.body?.content_text === 'string' ? req.body.content_text.trim() : '';
      const rawImageBase64 =
        typeof req.body?.image_base64 === 'string' ? req.body.image_base64.trim() : '';
      const subjectGradeId = req.body?.subject_grade_id
        ? Number(req.body.subject_grade_id)
        : null;

      let imageBase64: string | undefined;
      let imageMimeType: string | undefined;

      if (req.file && req.file.buffer) {
        imageBase64 = req.file.buffer.toString('base64');
        imageMimeType = req.file.mimetype || 'image/png';
      } else if (rawImageBase64) {
        const cleaned = stripBase64DataUrl(rawImageBase64);
        imageBase64 = cleaned.base64;
        imageMimeType = cleaned.mimeType;
      }

      if (!contentText && !imageBase64) {
        res.status(400).json({
          error: 'Vui lòng gửi nội dung văn bản (content_text) hoặc hình ảnh bài làm (file / image_base64).',
        });
        return;
      }

      // Tra cứu thông tin môn học nếu có subject_grade_id
      let subjectName: string | undefined;
      let subjectCode: string | null = null;
      let gradeLevel: number | undefined;
      if (subjectGradeId && Number.isInteger(subjectGradeId) && subjectGradeId > 0) {
        const [sgRows] = await pool.query<RowDataPacket[]>(
          `SELECT grade_level, subject_code, subject_name FROM subjects_grades WHERE id = ? LIMIT 1`,
          [subjectGradeId]
        );
        if (sgRows.length > 0) {
          subjectName = String(sgRows[0].subject_name);
          subjectCode = String(sgRows[0].subject_code);
          gradeLevel = Number(sgRows[0].grade_level);
        }
      }

      const sourceType: 'IMAGE' | 'TEXT' = imageBase64 ? 'IMAGE' : 'TEXT';
      const inputHash = sha256Hash(
        sourceType === 'TEXT'
          ? `TEXT:${subjectGradeId || 0}:${contentText}`
          : `IMAGE:${subjectGradeId || 0}:${imageBase64!.slice(0, 2048)}:${contentText}`
      );

      // Hash Caching (SHA-256) cho input văn bản: trả ngay nếu đã có trong ai_diagnoses
      if (sourceType === 'TEXT') {
        const [cachedRows] = await pool.query<RowDataPacket[]>(
          `SELECT * FROM ai_diagnoses WHERE input_hash = ? ORDER BY id DESC LIMIT 1`,
          [inputHash]
        );
        if (cachedRows.length > 0) {
          const cached = cachedRows[0];
          const recommendedMentors = await fetchRecommendedMentors(subjectCode);
          res.status(200).json({
            cached: true,
            diagnosis_id: Number(cached.id),
            ai_provider_mode: String(cached.ai_provider_mode),
            diagnosis: {
              summary_text: String(cached.summary_text),
              concept_gap_pct: Number(cached.concept_gap_pct),
              operation_gap_pct: Number(cached.operation_gap_pct),
              comprehension_gap_pct: Number(cached.comprehension_gap_pct),
              root_cause: String(cached.root_cause || ''),
              recommended_topics: Array.isArray(cached.recommended_topics_json)
                ? cached.recommended_topics_json
                : [],
              study_advice: 'Tiếp tục luyện tập theo lộ trình chuyên đề được AI gợi ý.',
            },
            recommended_mentors: recommendedMentors,
          });
          return;
        }
      }

      // Kiểm tra Quota theo gói cước
      const quota = await getDailyAiQuotaStatus(req.user!.id, req.user!.role);
      if (quota.exceeded) {
        res.status(403).json({
          code: 'QUOTA_EXCEEDED',
          error: `Bạn đã dùng hết ${quota.used_today}/${quota.daily_limit} lượt AI hôm nay của gói ${quota.plan_name}. Nâng cấp lên KIOSTUDY Plus (99.000đ/tháng) để có 30 lượt/ngày!`,
          quota,
        });
        return;
      }

      const aiRes = await aiTutorProvider.diagnose({
        content_text: contentText || undefined,
        image_base64: imageBase64,
        image_mime_type: imageMimeType,
        subject_name: subjectName,
        grade_level: gradeLevel,
      });

      // Xóa tham chiếu Buffer ảnh ngay sau khi gọi AI (RAM-only Privacy)
      if (req.file) {
        req.file.buffer = Buffer.alloc(0);
      }
      imageBase64 = undefined;

      const d = aiRes.data;
      const [insertRes] = await pool.query<ResultSetHeader>(
        `INSERT INTO ai_diagnoses
          (student_id, subject_grade_id, source_type, input_hash, summary_text,
           concept_gap_pct, operation_gap_pct, comprehension_gap_pct,
           root_cause, recommended_topics_json, ai_provider_mode)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          req.user!.id,
          subjectGradeId && subjectGradeId > 0 ? subjectGradeId : null,
          sourceType,
          inputHash,
          d.summary_text,
          d.concept_gap_pct,
          d.operation_gap_pct,
          d.comprehension_gap_pct,
          d.root_cause,
          JSON.stringify(d.recommended_topics),
          aiRes.ai_provider_mode,
        ]
      );

      const recommendedMentors = await fetchRecommendedMentors(subjectCode);

      res.status(201).json({
        cached: false,
        diagnosis_id: insertRes.insertId,
        ai_provider_mode: aiRes.ai_provider_mode,
        model_used: aiRes.model_used,
        diagnosis: d,
        recommended_mentors: recommendedMentors,
      });
    } catch (error) {
      console.error('[ai/diagnose] Error:', error);
      res.status(500).json({ error: 'Không thể thực hiện AI chẩn đoán lúc này.' });
    }
  }
);

// POST /api/ai/review-lecture — AI Review bài giảng & Sinh Flashcard (8-10 thẻ) + Minigame (5 câu)
router.post(
  '/review-lecture',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const parsed = reviewLectureSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Dữ liệu review bài giảng không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const quota = await getDailyAiQuotaStatus(req.user!.id, req.user!.role);
    if (quota.exceeded) {
      res.status(403).json({
        code: 'QUOTA_EXCEEDED',
        error: `Bạn đã dùng hết ${quota.used_today}/${quota.daily_limit} lượt AI hôm nay. Nâng cấp gói KIOSTUDY Plus để mở khóa 30 lượt/ngày!`,
        quota,
      });
      return;
    }

    try {
      let title = parsed.data.title || '';
      let lectureText = parsed.data.lecture_text || '';
      let subjectGradeId = parsed.data.subject_grade_id ?? null;
      let subjectName: string | undefined;
      let gradeLevel: number | undefined;

      if (parsed.data.resource_id) {
        const [rRows] = await pool.query<RowDataPacket[]>(
          `SELECT lr.title, lr.content_markdown, lr.subject_grade_id, sg.subject_name, sg.grade_level
           FROM learning_resources lr
           INNER JOIN subjects_grades sg ON sg.id = lr.subject_grade_id
           WHERE lr.id = ?
           LIMIT 1`,
          [parsed.data.resource_id]
        );
        if (rRows.length === 0) {
          res.status(404).json({ error: 'Không tìm thấy bài giảng trong kho học liệu.' });
          return;
        }
        title = title || String(rRows[0].title);
        lectureText = lectureText || String(rRows[0].content_markdown);
        subjectGradeId = subjectGradeId ?? Number(rRows[0].subject_grade_id);
        subjectName = String(rRows[0].subject_name);
        gradeLevel = Number(rRows[0].grade_level);
      } else if (subjectGradeId) {
        const [sgRows] = await pool.query<RowDataPacket[]>(
          `SELECT subject_name, grade_level FROM subjects_grades WHERE id = ? LIMIT 1`,
          [subjectGradeId]
        );
        if (sgRows.length > 0) {
          subjectName = String(sgRows[0].subject_name);
          gradeLevel = Number(sgRows[0].grade_level);
        }
      }

      if (!lectureText || lectureText.length < 20) {
        res.status(400).json({
          error: 'Vui lòng cung cấp lecture_text (tối thiểu 20 ký tự) hoặc resource_id hợp lệ.',
        });
        return;
      }
      if (!title) title = 'Bài giảng ôn tập GDPT 2018';

      const aiRes = await aiTutorProvider.reviewLecture({
        title,
        lecture_text: lectureText,
        subject_grade_id: subjectGradeId,
        subject_name: subjectName,
        grade_level: gradeLevel,
      });

      const deckData = aiRes.data;
      const [insertRes] = await pool.query<ResultSetHeader>(
        `INSERT INTO flashcard_decks
          (student_id, diagnosis_id, title, cards_json, minigame_json, mastery_pct)
         VALUES (?, ?, ?, ?, ?, 0)`,
        [
          req.user!.id,
          parsed.data.diagnosis_id ?? null,
          deckData.title,
          JSON.stringify(deckData.flashcards),
          JSON.stringify({
            bullet_summary: deckData.bullet_summary,
            key_concepts: deckData.key_concepts,
            minigame_mcqs: deckData.minigame_mcqs,
          }),
        ]
      );

      res.status(201).json({
        deck_id: insertRes.insertId,
        ai_provider_mode: aiRes.ai_provider_mode,
        model_used: aiRes.model_used,
        ...deckData,
      });
    } catch (error) {
      console.error('[ai/review-lecture] Error:', error);
      res.status(500).json({ error: 'Không thể tạo bộ Flashcard & Minigame từ bài giảng.' });
    }
  }
);

// POST /api/ai/grade-reverse-proof — AI Chấm nghiệm thu Bằng chứng ngược
router.post(
  '/grade-reverse-proof',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const parsed = gradeReverseProofSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Dữ liệu chấm Bằng chứng ngược không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const quota = await getDailyAiQuotaStatus(req.user!.id, req.user!.role);
    if (quota.exceeded) {
      res.status(403).json({
        code: 'QUOTA_EXCEEDED',
        error: `Bạn đã dùng hết ${quota.used_today}/${quota.daily_limit} lượt AI hôm nay. Nâng cấp gói KIOSTUDY Plus để tiếp tục!`,
        quota,
      });
      return;
    }

    try {
      const outcome = await gradeAndPersistReverseProof({
        sessionId: parsed.data.session_id,
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        topicGoal: parsed.data.topic_goal,
        explanationText: parsed.data.explanation_text,
        audioTranscript: parsed.data.audio_transcript,
      });

      if (!outcome.ok) {
        res.status(outcome.status).json({ error: outcome.error });
        return;
      }

      const r = outcome.result;
      res.status(200).json({
        message: r.passed
          ? `Chúc mừng! Bằng chứng ngược đạt ${r.ai_mastery_score}/100 (ĐẠT chuẩn >= 70%). Đã gửi Cố vấn xác nhận nghiệm thu.`
          : `Bằng chứng ngược đạt ${r.ai_mastery_score}/100 (chưa đạt ngưỡng 70%). Hãy bổ sung các khái niệm còn thiếu và nộp lại nhé!`,
        session_id: r.session_id,
        topic_goal: r.topic_goal,
        ai_provider_mode: r.ai_provider_mode,
        model_used: r.model_used,
        ...r.ai_feedback,
      });
    } catch (error) {
      console.error('[ai/grade-reverse-proof] Error:', error);
      res.status(500).json({ error: 'Không thể chấm Bằng chứng ngược lúc này.' });
    }
  }
);

// POST /api/ai/hint-socratic — Trợ lý gợi mở Socratic (Không giải hộ)
router.post(
  '/hint-socratic',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const parsed = hintSocraticSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Dữ liệu câu hỏi gợi mở không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const quota = await getDailyAiQuotaStatus(req.user!.id, req.user!.role);
    if (quota.exceeded) {
      res.status(403).json({
        code: 'QUOTA_EXCEEDED',
        error: `Bạn đã dùng hết ${quota.used_today}/${quota.daily_limit} lượt AI hôm nay. Nâng cấp gói KIOSTUDY Plus để tiếp tục!`,
        quota,
      });
      return;
    }

    try {
      const aiRes = await aiTutorProvider.hintSocratic({
        question_text: parsed.data.question_text,
        student_attempt: parsed.data.student_attempt,
        conversation_history: parsed.data.conversation_history,
      });

      res.status(200).json({
        ai_provider_mode: aiRes.ai_provider_mode,
        model_used: aiRes.model_used,
        ...aiRes.data,
      });
    } catch (error) {
      console.error('[ai/hint-socratic] Error:', error);
      res.status(500).json({ error: 'Không thể tạo gợi mở Socratic lúc này.' });
    }
  }
);

// PATCH /api/ai/flashcards/:id/progress — Lưu tiến độ thuộc thẻ (mastery_pct) & cộng XP Minigame
router.patch(
  '/flashcards/:id/progress',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const deckId = Number(req.params.id);
    if (!Number.isInteger(deckId) || deckId <= 0) {
      res.status(400).json({ error: 'Mã bộ thẻ Flashcard không hợp lệ.' });
      return;
    }

    const parsed = flashcardProgressSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Dữ liệu tiến độ Flashcard không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT id, student_id, mastery_pct FROM flashcard_decks WHERE id = ? LIMIT 1`,
        [deckId]
      );
      if (rows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy bộ thẻ Flashcard.' });
        return;
      }

      if (req.user!.role !== 'SUPER_ADMIN' && Number(rows[0].student_id) !== req.user!.id) {
        res.status(403).json({ error: 'Bạn không có quyền cập nhật bộ thẻ này.' });
        return;
      }

      await pool.query(`UPDATE flashcard_decks SET mastery_pct = ? WHERE id = ?`, [
        parsed.data.mastery_pct,
        deckId,
      ]);

      let xpStats: { xp_points: number; streak_days: number } | null = null;
      if (parsed.data.xp_bonus > 0) {
        xpStats = await awardStudentXpAndStreak(req.user!.id, parsed.data.xp_bonus);
      }

      res.status(200).json({
        message: 'Đã lưu tiến độ học Flashcard!',
        deck_id: deckId,
        mastery_pct: parsed.data.mastery_pct,
        xp_bonus_added: parsed.data.xp_bonus,
        xp_points: xpStats?.xp_points ?? null,
        streak_days: xpStats?.streak_days ?? null,
      });
    } catch (error) {
      console.error('[ai/flashcards/:id/progress] Error:', error);
      res.status(500).json({ error: 'Không thể lưu tiến độ Flashcard.' });
    }
  }
);

// GET /api/ai/history — Lịch sử chẩn đoán AI, Flashcard decks & Quota hôm nay
router.get(
  '/history',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const userId = req.user!.id;
      const quota = await getDailyAiQuotaStatus(userId, req.user!.role);

      const [diagnoses] = await pool.query<RowDataPacket[]>(
        `SELECT d.id, d.subject_grade_id, d.source_type, d.summary_text,
                d.concept_gap_pct, d.operation_gap_pct, d.comprehension_gap_pct,
                d.root_cause, d.recommended_topics_json, d.ai_provider_mode, d.created_at,
                sg.subject_name, sg.grade_level
         FROM ai_diagnoses d
         LEFT JOIN subjects_grades sg ON sg.id = d.subject_grade_id
         WHERE d.student_id = ?
         ORDER BY d.created_at DESC, d.id DESC
         LIMIT 20`,
        [userId]
      );

      const [flashcardDecks] = await pool.query<RowDataPacket[]>(
        `SELECT id, diagnosis_id, title, cards_json, minigame_json, mastery_pct, created_at
         FROM flashcard_decks
         WHERE student_id = ?
         ORDER BY created_at DESC, id DESC
         LIMIT 20`,
        [userId]
      );

      res.status(200).json({
        quota,
        diagnoses,
        flashcard_decks: flashcardDecks,
      });
    } catch (error) {
      console.error('[ai/history] Error:', error);
      res.status(500).json({ error: 'Không thể tải lịch sử học tập AI.' });
    }
  }
);

export default router;
