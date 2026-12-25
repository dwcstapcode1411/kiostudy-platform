import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import { authenticateJWT, requireRoles } from '../../middleware/auth';
import { awardStudentXpAndStreak } from '../../utils/studentStats';
import { sendNotification } from '../../utils/notify';
import { advanceCoopQuests } from '../../utils/coopRewards';
import { aiTutorProvider } from '../ai-engine/aiProvider';

const router = Router();

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;

const MOOD_VALUES = ['EXCITED', 'CALM', 'TIRED', 'OVERWHELMED'] as const;
type JournalMood = (typeof MOOD_VALUES)[number];

const upsertEntrySchema = z.object({
  subject_name: z.string().trim().max(80).optional().nullable(),
  taught_topic: z.string().trim().min(2, 'Hãy ghi ít nhất một dòng phần bạn đã giảng lại nhé.').max(2000),
  learned_more: z.string().trim().max(2000).optional().nullable(),
  level_before: z.coerce.number().int().min(1).max(5).optional().nullable(),
  level_after: z.coerce.number().int().min(1).max(5).optional().nullable(),
  why_question: z.string().trim().max(1500).optional().nullable(),
  knowledge_gap: z.string().trim().max(1500).optional().nullable(),
  helped_nickname: z.string().trim().max(80).optional().nullable(),
  helped_detail: z.string().trim().max(255).optional().nullable(),
  self_started: z.boolean().optional().default(false),
  mood: z.enum(MOOD_VALUES).optional().default('CALM'),
  small_joy: z.string().trim().max(255).optional().nullable(),
});

const gapStatusSchema = z.object({
  gap_resolved: z.boolean(),
  gap_resolution_note: z.string().trim().max(1000).optional().nullable(),
});

const weeklyNoteSchema = z.object({
  week_start_date: z.string().regex(DATE_RE).optional(),
  proud_note: z.string().trim().max(2000).optional().nullable(),
  next_week_help_goal: z.string().trim().max(2000).optional().nullable(),
});

const shareParentSchema = z.object({
  week_start_date: z.string().regex(DATE_RE).optional(),
  summary_text: z.string().trim().min(10, 'Nội dung tóm tắt cần ít nhất 10 ký tự.').max(3000),
});

const parentReplySchema = z.object({
  parent_reaction: z.enum(['HEART', 'CLAP', 'PROUD']).optional().nullable(),
  parent_encouragement: z.string().trim().max(1000).optional().nullable(),
});

function getLocalTodayYmd(): string {
  // Múi giờ Việt Nam UTC+7
  const now = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return now.toISOString().slice(0, 10);
}

function getMondayOfDate(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay(); // 0=CN, 1=T2..6=T7
  const diff = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

function addDaysYmd(ymd: string, delta: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

function formatDateRow(raw: unknown): string {
  if (!raw) return '';
  if (typeof raw === 'string') return raw.slice(0, 10);
  if (raw instanceof Date) {
    const shifted = new Date(raw.getTime() + 7 * 60 * 60 * 1000);
    return shifted.toISOString().slice(0, 10);
  }
  return String(raw).slice(0, 10);
}

function serializeEntry(r: RowDataPacket) {
  return {
    id: Number(r.id),
    student_id: Number(r.student_id),
    entry_date: formatDateRow(r.entry_date),
    subject_name: r.subject_name ? String(r.subject_name) : null,
    taught_topic: String(r.taught_topic || ''),
    learned_more: r.learned_more ? String(r.learned_more) : null,
    level_before: r.level_before !== null && r.level_before !== undefined ? Number(r.level_before) : null,
    level_after: r.level_after !== null && r.level_after !== undefined ? Number(r.level_after) : null,
    why_question: r.why_question ? String(r.why_question) : null,
    knowledge_gap: r.knowledge_gap ? String(r.knowledge_gap) : null,
    gap_resolved: Boolean(r.gap_resolved),
    gap_resolution_note: r.gap_resolution_note ? String(r.gap_resolution_note) : null,
    gap_resolved_at: r.gap_resolved_at || null,
    helped_nickname: r.helped_nickname ? String(r.helped_nickname) : null,
    helped_detail: r.helped_detail ? String(r.helped_detail) : null,
    self_started: Boolean(r.self_started),
    mood: (r.mood || 'CALM') as JournalMood,
    small_joy: r.small_joy ? String(r.small_joy) : null,
    xp_awarded: Boolean(r.xp_awarded),
    gap_xp_awarded: Boolean(r.gap_xp_awarded),
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

function normalizeLegacyMood(raw: unknown): JournalMood {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'excited' || s.includes('hào hứng') || s.includes('vui') || s.includes('tốt')) {
    return 'EXCITED';
  }
  if (s === 'tired' || s.includes('mệt')) {
    return 'TIRED';
  }
  if (s === 'overwhelmed' || s.includes('quá tải') || s.includes('áp lực') || s.includes('căng')) {
    return 'OVERWHELMED';
  }
  return 'CALM';
}

function buildCleanParentSummary(params: {
  studentName: string;
  daysWritten: number;
  selfStartedDays: number;
  helpedCount: number;
  gapsResolvedCount: number;
  subjects: string[];
  proudNote?: string | null;
  nextWeekGoal?: string | null;
}): string {
  const lines: string[] = [];
  lines.push(`Thư tổng kết tuần học tập của ${params.studentName}:`);
  lines.push(
    `- Tuần này con đã tự ghi lại ${params.daysWritten}/7 tối học tập${
      params.selfStartedDays > 0
        ? `, trong đó có ${params.selfStartedDays} tối con tự ngồi vào bàn học không cần nhắc`
        : ''
    }.`
  );
  if (params.subjects.length > 0) {
    lines.push(`- Các môn con tập trung ôn và tự giảng lại: ${params.subjects.join(', ')}.`);
  }
  if (params.helpedCount > 0) {
    lines.push(
      `- Con đã có ${params.helpedCount} lần chia sẻ, giảng lại kiến thức để giúp bạn cùng học.`
    );
  }
  if (params.gapsResolvedCount > 0) {
    lines.push(`- Con đã tự phát hiện và gỡ xong ${params.gapsResolvedCount} chỗ còn hổng kiến thức.`);
  }
  if (params.proudNote && params.proudNote.trim()) {
    lines.push(`- Điều con thấy tự hào tuần này: ${params.proudNote.trim()}`);
  }
  if (params.nextWeekGoal && params.nextWeekGoal.trim()) {
    lines.push(`- Mục tiêu tuần tới của con: ${params.nextWeekGoal.trim()}`);
  }
  lines.push('Cảm ơn bố mẹ đã luôn tin tưởng và đồng hành cùng con!');
  return lines.join('\n');
}

async function computeConsecutiveOverwhelmed(studentId: number): Promise<number> {
  const [recent] = await pool.query<RowDataPacket[]>(
    `SELECT mood
     FROM growth_journal_entries
     WHERE student_id = ?
     ORDER BY entry_date DESC
     LIMIT 7`,
    [studentId]
  );
  let count = 0;
  for (const r of recent) {
    if (String(r.mood) === 'OVERWHELMED') count += 1;
    else break;
  }
  return count;
}

// ============================================================================
// STUDENT-ONLY ENDPOINTS (TUYỆT ĐỐI RIÊNG TƯ — CHỈ CHÍNH HỌC SINH TRUY CẬP)
// ============================================================================

// GET /api/journal/overview?month=YYYY-MM
router.get(
  '/overview',
  authenticateJWT,
  requireRoles('STUDENT'),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const studentId = req.user!.id;
      const todayYmd = getLocalTodayYmd();
      const rawMonth = req.query.month ? String(req.query.month).trim() : todayYmd.slice(0, 7);
      const month = MONTH_RE.test(rawMonth) ? rawMonth : todayYmd.slice(0, 7);
      const monthStart = `${month}-01`;
      const [yNum, mNum] = month.split('-').map(Number);
      const nextMonthDate = new Date(Date.UTC(yNum, mNum, 1));
      const nextMonthStart = nextMonthDate.toISOString().slice(0, 10);

      const [skyRows] = await pool.query<RowDataPacket[]>(
        `SELECT DATE_FORMAT(entry_date, '%Y-%m-%d') AS entry_date,
                subject_name, helped_nickname, mood, gap_resolved,
                (knowledge_gap IS NOT NULL AND TRIM(knowledge_gap) <> '') AS has_gap,
                level_before, level_after
         FROM growth_journal_entries
         WHERE student_id = ?
           AND entry_date >= ?
           AND entry_date < ?
         ORDER BY entry_date ASC`,
        [studentId, monthStart, nextMonthStart]
      );

      const [totalsRows] = await pool.query<RowDataPacket[]>(
        `SELECT
           COUNT(*) AS total_entries,
           SUM(CASE WHEN helped_nickname IS NOT NULL AND TRIM(helped_nickname) <> '' THEN 1 ELSE 0 END) AS total_helped,
           SUM(CASE WHEN knowledge_gap IS NOT NULL AND TRIM(knowledge_gap) <> '' AND gap_resolved = TRUE THEN 1 ELSE 0 END) AS total_gaps_resolved,
           SUM(CASE WHEN knowledge_gap IS NOT NULL AND TRIM(knowledge_gap) <> '' AND gap_resolved = FALSE THEN 1 ELSE 0 END) AS open_gaps_count,
           SUM(CASE WHEN entry_date = ? THEN 1 ELSE 0 END) AS today_written
         FROM growth_journal_entries
         WHERE student_id = ?`,
        [todayYmd, studentId]
      );

      const consecutiveOverwhelmed = await computeConsecutiveOverwhelmed(studentId);

      const [monthRows] = await pool.query<RowDataPacket[]>(
        `SELECT DISTINCT DATE_FORMAT(entry_date, '%Y-%m') AS ym
         FROM growth_journal_entries
         WHERE student_id = ?
         ORDER BY ym DESC`,
        [studentId]
      );

      // Hoạt động hôm nay từ exam_submissions, study_room_members, quiz_attempts để gợi ý nhẹ nhàng
      const [todayExamRows] = await pool.query<RowDataPacket[]>(
        `SELECT e.title, sg.subject_name, es.score
         FROM exam_submissions es
         INNER JOIN exams e ON e.id = es.exam_id
         LEFT JOIN subjects_grades sg ON sg.id = e.subject_grade_id
         WHERE es.student_id = ? AND DATE(es.submitted_at) = ?
         ORDER BY es.submitted_at DESC
         LIMIT 3`,
        [studentId, todayYmd]
      );

      const [todayRoomRows] = await pool.query<RowDataPacket[]>(
        `SELECT sr.title, srm.focused_minutes
         FROM study_room_members srm
         INNER JOIN study_rooms sr ON sr.id = srm.room_id
         WHERE srm.user_id = ? AND DATE(srm.joined_at) = ?
         ORDER BY srm.joined_at DESC
         LIMIT 3`,
        [studentId, todayYmd]
      );

      const [todayArenaRows] = await pool.query<RowDataPacket[]>(
        `SELECT qa.title, att.score, att.rank_position
         FROM quiz_attempts att
         INNER JOIN quiz_arenas qa ON qa.id = att.arena_id
         WHERE att.student_id = ? AND DATE(att.completed_at) = ?
         ORDER BY att.completed_at DESC
         LIMIT 3`,
        [studentId, todayYmd]
      );

      const availableMonths = Array.from(
        new Set([todayYmd.slice(0, 7), ...monthRows.map((m) => String(m.ym))])
      ).sort((a, b) => (a < b ? 1 : -1));

      const t = totalsRows[0] || {};
      res.status(200).json({
        month,
        today: todayYmd,
        sky_entries: skyRows.map((r) => ({
          entry_date: String(r.entry_date),
          subject_name: r.subject_name ? String(r.subject_name) : null,
          helped_nickname: r.helped_nickname ? String(r.helped_nickname) : null,
          mood: String(r.mood || 'CALM'),
          gap_resolved: Boolean(r.gap_resolved),
          has_gap: Boolean(r.has_gap),
          level_before: r.level_before !== null ? Number(r.level_before) : null,
          level_after: r.level_after !== null ? Number(r.level_after) : null,
        })),
        totals: {
          total_entries: Number(t.total_entries || 0),
          total_helped: Number(t.total_helped || 0),
          total_gaps_resolved: Number(t.total_gaps_resolved || 0),
          open_gaps_count: Number(t.open_gaps_count || 0),
          today_written: Number(t.today_written || 0) > 0,
          consecutive_overwhelmed_days: consecutiveOverwhelmed,
        },
        today_context: {
          exams: todayExamRows.map((e) => ({
            title: String(e.title),
            subject_name: e.subject_name ? String(e.subject_name) : null,
            score: Number(e.score || 0),
          })),
          study_rooms: todayRoomRows.map((r) => ({
            title: String(r.title),
            focused_minutes: Number(r.focused_minutes || 0),
          })),
          arenas: todayArenaRows.map((a) => ({
            title: String(a.title),
            score: Number(a.score || 0),
            rank_position: Number(a.rank_position || 0),
          })),
        },
        available_months: availableMonths,
      });
    } catch (error) {
      console.error('[journal/overview] Error:', error);
      res.status(500).json({ error: 'Không thể tải tổng quan Nhật ký trưởng thành.' });
    }
  }
);

// GET /api/journal/entries
router.get(
  '/entries',
  authenticateJWT,
  requireRoles('STUDENT'),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const studentId = req.user!.id;
      const subject = req.query.subject ? String(req.query.subject).trim() : '';
      const mood = req.query.mood ? String(req.query.mood).trim().toUpperCase() : '';
      const q = req.query.q ? String(req.query.q).trim() : '';
      const limit = Math.min(200, Math.max(1, Number(req.query.limit || 60)));

      const conditions: string[] = ['student_id = ?'];
      const params: unknown[] = [studentId];

      if (subject && subject !== 'ALL') {
        conditions.push('subject_name = ?');
        params.push(subject);
      }
      if (mood && MOOD_VALUES.includes(mood as JournalMood)) {
        conditions.push('mood = ?');
        params.push(mood);
      }
      if (q) {
        conditions.push(
          '(taught_topic LIKE ? OR learned_more LIKE ? OR why_question LIKE ? OR knowledge_gap LIKE ? OR helped_nickname LIKE ? OR small_joy LIKE ?)'
        );
        const like = `%${q}%`;
        params.push(like, like, like, like, like, like);
      }

      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT *
         FROM growth_journal_entries
         WHERE ${conditions.join(' AND ')}
         ORDER BY entry_date DESC
         LIMIT ?`,
        [...params, limit]
      );

      res.status(200).json({ entries: rows.map(serializeEntry) });
    } catch (error) {
      console.error('[journal/entries] GET Error:', error);
      res.status(500).json({ error: 'Không thể tải danh sách trang nhật ký.' });
    }
  }
);

// GET /api/journal/entries/:date
router.get(
  '/entries/:date',
  authenticateJWT,
  requireRoles('STUDENT'),
  async (req: Request, res: Response): Promise<void> => {
    const entryDate = String(req.params.date || '').trim();
    const todayYmd = getLocalTodayYmd();
    if (!DATE_RE.test(entryDate)) {
      res.status(400).json({ error: 'Định dạng ngày không hợp lệ (YYYY-MM-DD).' });
      return;
    }
    if (entryDate > todayYmd) {
      res.status(400).json({ error: 'Không thể mở trang nhật ký cho ngày ở tương lai.' });
      return;
    }

    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT * FROM growth_journal_entries WHERE student_id = ? AND entry_date = ? LIMIT 1`,
        [req.user!.id, entryDate]
      );
      res.status(200).json({
        entry: rows[0] ? serializeEntry(rows[0]) : null,
      });
    } catch (error) {
      console.error('[journal/entries/:date] GET Error:', error);
      res.status(500).json({ error: 'Không thể tải trang nhật ký.' });
    }
  }
);

// PUT /api/journal/entries/:date
router.put(
  '/entries/:date',
  authenticateJWT,
  requireRoles('STUDENT'),
  async (req: Request, res: Response): Promise<void> => {
    const entryDate = String(req.params.date || '').trim();
    const todayYmd = getLocalTodayYmd();
    if (!DATE_RE.test(entryDate)) {
      res.status(400).json({ error: 'Định dạng ngày không hợp lệ (YYYY-MM-DD).' });
      return;
    }
    if (entryDate > todayYmd) {
      res.status(400).json({ error: 'Bạn chỉ có thể ghi nhật ký cho hôm nay hoặc các ngày đã qua.' });
      return;
    }

    const parsed = upsertEntrySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Nội dung nhật ký chưa hợp lệ. Hãy kiểm tra lại câu hỏi đầu tiên nhé.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const d = parsed.data;
    const studentId = req.user!.id;
    let conn: PoolConnection | null = null;

    try {
      conn = await pool.getConnection();
      await conn.beginTransaction();

      const [existingRows] = await conn.query<RowDataPacket[]>(
        `SELECT * FROM growth_journal_entries WHERE student_id = ? AND entry_date = ? FOR UPDATE`,
        [studentId, entryDate]
      );

      const existing = existingRows[0] || null;
      const isNewStar = !existing;
      let xpGained = 0;

      const cleanGap = d.knowledge_gap?.trim() || null;
      const oldGap = existing?.knowledge_gap ? String(existing.knowledge_gap).trim() : null;
      const gapChanged = cleanGap !== oldGap;

      const nextGapResolved = existing ? (gapChanged ? false : Boolean(existing.gap_resolved)) : false;
      const nextGapNote = existing ? (gapChanged ? null : existing.gap_resolution_note) : null;
      const nextGapResolvedAt = existing ? (gapChanged ? null : existing.gap_resolved_at) : null;

      if (!existing) {
        await conn.query<ResultSetHeader>(
          `INSERT INTO growth_journal_entries
             (student_id, entry_date, subject_name, taught_topic, learned_more,
              level_before, level_after, why_question, knowledge_gap,
              gap_resolved, gap_resolution_note, gap_resolved_at,
              helped_nickname, helped_detail, self_started, mood, small_joy,
              xp_awarded, gap_xp_awarded)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, FALSE, NULL, NULL, ?, ?, ?, ?, ?, TRUE, FALSE)`,
          [
            studentId,
            entryDate,
            d.subject_name?.trim() || null,
            d.taught_topic.trim(),
            d.learned_more?.trim() || null,
            d.level_before ?? null,
            d.level_after ?? null,
            d.why_question?.trim() || null,
            cleanGap,
            d.helped_nickname?.trim() || null,
            d.helped_detail?.trim() || null,
            d.self_started,
            d.mood,
            d.small_joy?.trim() || null,
          ]
        );
        xpGained = 15;
      } else {
        const shouldAwardFirstXp = !Boolean(existing.xp_awarded);
        await conn.query(
          `UPDATE growth_journal_entries
           SET subject_name = ?,
               taught_topic = ?,
               learned_more = ?,
               level_before = ?,
               level_after = ?,
               why_question = ?,
               knowledge_gap = ?,
               gap_resolved = ?,
               gap_resolution_note = ?,
               gap_resolved_at = ?,
               helped_nickname = ?,
               helped_detail = ?,
               self_started = ?,
               mood = ?,
               small_joy = ?,
               xp_awarded = TRUE
           WHERE id = ?`,
          [
            d.subject_name?.trim() || null,
            d.taught_topic.trim(),
            d.learned_more?.trim() || null,
            d.level_before ?? null,
            d.level_after ?? null,
            d.why_question?.trim() || null,
            cleanGap,
            nextGapResolved,
            nextGapNote,
            nextGapResolvedAt,
            d.helped_nickname?.trim() || null,
            d.helped_detail?.trim() || null,
            d.self_started,
            d.mood,
            d.small_joy?.trim() || null,
            existing.id,
          ]
        );
        if (shouldAwardFirstXp) {
          xpGained = 15;
        }
      }

      let xpPoints = 0;
      let streakDays = 0;

      if (xpGained > 0) {
        const stats = await awardStudentXpAndStreak(studentId, xpGained, conn);
        if (stats) {
          xpPoints = stats.xp_points;
          streakDays = stats.streak_days;
        }
      } else {
        const [spRows] = await conn.query<RowDataPacket[]>(
          `SELECT xp_points, streak_days FROM student_profiles WHERE user_id = ? LIMIT 1`,
          [studentId]
        );
        xpPoints = Number(spRows[0]?.xp_points || 0);
        streakDays = Number(spRows[0]?.streak_days || 0);
      }

      const [savedRows] = await conn.query<RowDataPacket[]>(
        `SELECT * FROM growth_journal_entries WHERE student_id = ? AND entry_date = ? LIMIT 1`,
        [studentId, entryDate]
      );

      await conn.commit();
      conn.release();
      conn = null;

      const consecutiveOverwhelmed = await computeConsecutiveOverwhelmed(studentId);
      const wellnessNudge = consecutiveOverwhelmed >= 3;

      res.status(200).json({
        message: isNewStar
          ? `Đã thắp sáng ngôi sao ngày ${entryDate} (+${xpGained} XP)!`
          : `Đã cập nhật trang nhật ký ngày ${entryDate}.`,
        entry: savedRows[0] ? serializeEntry(savedRows[0]) : null,
        xp_gained: xpGained,
        xp_points: xpPoints,
        streak_days: streakDays,
        is_new_star: isNewStar,
        wellness_nudge: wellnessNudge,
      });
    } catch (error) {
      if (conn) {
        await conn.rollback();
        conn.release();
      }
      console.error('[journal/entries/:date] PUT Error:', error);
      res.status(500).json({ error: 'Không thể lưu trang nhật ký lúc này.' });
    }
  }
);

// DELETE /api/journal/entries/:date
router.delete(
  '/entries/:date',
  authenticateJWT,
  requireRoles('STUDENT'),
  async (req: Request, res: Response): Promise<void> => {
    const entryDate = String(req.params.date || '').trim();
    if (!DATE_RE.test(entryDate)) {
      res.status(400).json({ error: 'Định dạng ngày không hợp lệ.' });
      return;
    }

    try {
      const [del] = await pool.query<ResultSetHeader>(
        `DELETE FROM growth_journal_entries WHERE student_id = ? AND entry_date = ?`,
        [req.user!.id, entryDate]
      );
      if (del.affectedRows === 0) {
        res.status(404).json({ error: 'Không tìm thấy trang nhật ký của ngày này.' });
        return;
      }
      res.status(200).json({ message: `Đã xóa trang nhật ký ngày ${entryDate}.` });
    } catch (error) {
      console.error('[journal/entries/:date] DELETE Error:', error);
      res.status(500).json({ error: 'Không thể xóa trang nhật ký.' });
    }
  }
);

// GET /api/journal/gaps
router.get(
  '/gaps',
  authenticateJWT,
  requireRoles('STUDENT'),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const studentId = req.user!.id;
      const status = String(req.query.status || 'ALL').toUpperCase();
      const subject = req.query.subject ? String(req.query.subject).trim() : '';

      const conditions: string[] = [
        'student_id = ?',
        'knowledge_gap IS NOT NULL',
        "TRIM(knowledge_gap) <> ''",
      ];
      const params: unknown[] = [studentId];

      if (status === 'OPEN') {
        conditions.push('gap_resolved = FALSE');
      } else if (status === 'RESOLVED') {
        conditions.push('gap_resolved = TRUE');
      }

      if (subject && subject !== 'ALL') {
        conditions.push('subject_name = ?');
        params.push(subject);
      }

      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT *
         FROM growth_journal_entries
         WHERE ${conditions.join(' AND ')}
         ORDER BY gap_resolved ASC, entry_date DESC`,
        params
      );

      res.status(200).json({ gaps: rows.map(serializeEntry) });
    } catch (error) {
      console.error('[journal/gaps] GET Error:', error);
      res.status(500).json({ error: 'Không thể tải danh sách chỗ còn hổng.' });
    }
  }
);

// PATCH /api/journal/entries/:date/gap-status
router.patch(
  '/entries/:date/gap-status',
  authenticateJWT,
  requireRoles('STUDENT'),
  async (req: Request, res: Response): Promise<void> => {
    const entryDate = String(req.params.date || '').trim();
    if (!DATE_RE.test(entryDate)) {
      res.status(400).json({ error: 'Định dạng ngày không hợp lệ.' });
      return;
    }

    const parsed = gapStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Dữ liệu cập nhật chỗ hổng không hợp lệ.' });
      return;
    }

    const studentId = req.user!.id;
    let conn: PoolConnection | null = null;

    try {
      conn = await pool.getConnection();
      await conn.beginTransaction();

      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT * FROM growth_journal_entries WHERE student_id = ? AND entry_date = ? FOR UPDATE`,
        [studentId, entryDate]
      );
      if (rows.length === 0) {
        await conn.rollback();
        conn.release();
        res.status(404).json({ error: 'Không tìm thấy trang nhật ký của ngày này.' });
        return;
      }

      const row = rows[0];
      if (!row.knowledge_gap || !String(row.knowledge_gap).trim()) {
        await conn.rollback();
        conn.release();
        res.status(400).json({ error: 'Trang nhật ký này chưa ghi nhận chỗ hổng nào.' });
        return;
      }

      const resolved = parsed.data.gap_resolved;
      const note =
        parsed.data.gap_resolution_note !== undefined
          ? parsed.data.gap_resolution_note?.trim() || null
          : row.gap_resolution_note;

      let xpGained = 0;
      const alreadyRewarded = Boolean(row.gap_xp_awarded);
      const nextGapXpAwarded = alreadyRewarded || resolved;

      if (resolved && !alreadyRewarded) {
        xpGained = 10;
      }

      await conn.query(
        `UPDATE growth_journal_entries
         SET gap_resolved = ?,
             gap_resolution_note = ?,
             gap_resolved_at = ?,
             gap_xp_awarded = ?
         WHERE id = ?`,
        [resolved, note, resolved ? new Date() : null, nextGapXpAwarded, row.id]
      );

      let xpPoints = 0;
      let streakDays = 0;
      if (xpGained > 0) {
        const stats = await awardStudentXpAndStreak(studentId, xpGained, conn);
        if (stats) {
          xpPoints = stats.xp_points;
          streakDays = stats.streak_days;
        }
      } else {
        const [spRows] = await conn.query<RowDataPacket[]>(
          `SELECT xp_points, streak_days FROM student_profiles WHERE user_id = ? LIMIT 1`,
          [studentId]
        );
        xpPoints = Number(spRows[0]?.xp_points || 0);
        streakDays = Number(spRows[0]?.streak_days || 0);
      }

      const [updatedRows] = await conn.query<RowDataPacket[]>(
        `SELECT * FROM growth_journal_entries WHERE id = ? LIMIT 1`,
        [row.id]
      );

      await conn.commit();
      conn.release();
      conn = null;

      if (resolved && xpGained > 0) {
        void advanceCoopQuests(studentId, 'JOURNAL_GAPS_SOLVED', 1);
      }

      res.status(200).json({
        message: resolved
          ? xpGained > 0
            ? `Chúc mừng bạn đã gỡ xong chỗ hổng (+${xpGained} XP)!`
            : 'Đã đánh dấu chỗ hổng là đã gỡ.'
          : 'Đã mở lại chỗ hổng để tiếp tục ôn.',
        entry: updatedRows[0] ? serializeEntry(updatedRows[0]) : null,
        xp_gained: xpGained,
        xp_points: xpPoints,
        streak_days: streakDays,
      });
    } catch (error) {
      if (conn) {
        await conn.rollback();
        conn.release();
      }
      console.error('[journal/gap-status] PATCH Error:', error);
      res.status(500).json({ error: 'Không thể cập nhật trạng thái chỗ hổng.' });
    }
  }
);

// Helper tổng hợp dữ liệu 7 ngày
async function buildWeeklyPayload(studentId: number, studentName: string, requestedWeekStart?: string) {
  const todayYmd = getLocalTodayYmd();
  const weekStart =
    requestedWeekStart && DATE_RE.test(requestedWeekStart)
      ? getMondayOfDate(requestedWeekStart)
      : getMondayOfDate(todayYmd);

  // Nếu không truyền weekStart cụ thể, lấy 7 ngày gần nhất tính đến hôm nay để thống kê luôn sống động
  const rangeStart = requestedWeekStart ? weekStart : addDaysYmd(todayYmd, -6);
  const rangeEnd = requestedWeekStart ? addDaysYmd(weekStart, 6) : todayYmd;

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT *
     FROM growth_journal_entries
     WHERE student_id = ?
       AND entry_date >= ?
       AND entry_date <= ?
     ORDER BY entry_date ASC`,
    [studentId, rangeStart, rangeEnd]
  );

  const entries = rows.map(serializeEntry);

  const daysWritten = entries.length;
  const selfStartedDays = entries.filter((e) => e.self_started).length;
  const helpedCount = entries.filter((e) => e.helped_nickname && e.helped_nickname.trim()).length;
  const illusionCount = entries.filter(
    (e) => e.level_before !== null && e.level_after !== null && e.level_after < e.level_before
  ).length;
  const gapsResolvedCount = entries.filter((e) => e.knowledge_gap && e.gap_resolved).length;

  const calibrationSeries = entries
    .filter((e) => e.level_before !== null || e.level_after !== null)
    .map((e) => ({
      entry_date: e.entry_date,
      subject_name: e.subject_name || 'Chung',
      level_before: e.level_before ?? 0,
      level_after: e.level_after ?? 0,
    }));

  const gapSubjectMap = new Map<string, { subject: string; open: number; resolved: number }>();
  const moodCount: Record<JournalMood, number> = {
    EXCITED: 0,
    CALM: 0,
    TIRED: 0,
    OVERWHELMED: 0,
  };
  const subjectsSet = new Set<string>();

  for (const e of entries) {
    moodCount[e.mood] = (moodCount[e.mood] || 0) + 1;
    if (e.subject_name) subjectsSet.add(e.subject_name);
    if (e.knowledge_gap) {
      const subj = e.subject_name || 'Môn khác';
      const cur = gapSubjectMap.get(subj) || { subject: subj, open: 0, resolved: 0 };
      if (e.gap_resolved) cur.resolved += 1;
      else cur.open += 1;
      gapSubjectMap.set(subj, cur);
    }
  }

  const [weeklyRows] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM growth_journal_weekly WHERE student_id = ? AND week_start_date = ? LIMIT 1`,
    [studentId, weekStart]
  );
  const weeklyNote = weeklyRows[0]
    ? {
        id: Number(weeklyRows[0].id),
        week_start_date: formatDateRow(weeklyRows[0].week_start_date),
        proud_note: weeklyRows[0].proud_note ? String(weeklyRows[0].proud_note) : '',
        next_week_help_goal: weeklyRows[0].next_week_help_goal
          ? String(weeklyRows[0].next_week_help_goal)
          : '',
        ai_companion_note: weeklyRows[0].ai_companion_note
          ? String(weeklyRows[0].ai_companion_note)
          : null,
        updated_at: weeklyRows[0].updated_at,
      }
    : {
        id: null,
        week_start_date: weekStart,
        proud_note: '',
        next_week_help_goal: '',
        ai_companion_note: null,
        updated_at: null,
      };

  const [digestRows] = await pool.query<RowDataPacket[]>(
    `SELECT d.*, p.full_name AS parent_name
     FROM growth_journal_parent_digests d
     LEFT JOIN users p ON p.id = d.parent_id
     WHERE d.student_id = ? AND d.week_start_date = ?
     ORDER BY d.shared_at DESC
     LIMIT 1`,
    [studentId, weekStart]
  );

  const latestSharedDigest = digestRows[0]
    ? {
        id: Number(digestRows[0].id),
        week_start_date: formatDateRow(digestRows[0].week_start_date),
        summary_text: String(digestRows[0].summary_text),
        parent_name: digestRows[0].parent_name ? String(digestRows[0].parent_name) : null,
        parent_reaction: digestRows[0].parent_reaction ? String(digestRows[0].parent_reaction) : null,
        parent_encouragement: digestRows[0].parent_encouragement
          ? String(digestRows[0].parent_encouragement)
          : null,
        parent_replied_at: digestRows[0].parent_replied_at || null,
        shared_at: digestRows[0].shared_at,
      }
    : null;

  const [linkedParentRows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS cnt FROM parent_student_links WHERE student_id = ? AND status = 'LINKED' AND parent_id IS NOT NULL`,
    [studentId]
  );

  const autoParentSummary = buildCleanParentSummary({
    studentName,
    daysWritten,
    selfStartedDays,
    helpedCount,
    gapsResolvedCount,
    subjects: Array.from(subjectsSet),
    proudNote: weeklyNote.proud_note,
    nextWeekGoal: weeklyNote.next_week_help_goal,
  });

  return {
    week_start_date: weekStart,
    range_start: rangeStart,
    range_end: rangeEnd,
    stats: {
      days_written: daysWritten,
      self_started_days: selfStartedDays,
      helped_count: helpedCount,
      illusion_count: illusionCount,
      gaps_resolved_count: gapsResolvedCount,
    },
    calibration_series: calibrationSeries,
    gaps_by_subject: Array.from(gapSubjectMap.values()),
    mood_distribution: moodCount,
    weekly_note: weeklyNote,
    auto_parent_summary: autoParentSummary,
    latest_shared_digest: latestSharedDigest,
    linked_parents_count: Number(linkedParentRows[0]?.cnt || 0),
    entries_in_range: entries,
  };
}

// GET /api/journal/weekly?weekStart=YYYY-MM-DD
router.get(
  '/weekly',
  authenticateJWT,
  requireRoles('STUDENT'),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const requested = req.query.weekStart ? String(req.query.weekStart).trim() : undefined;
      const payload = await buildWeeklyPayload(req.user!.id, req.user!.full_name, requested);
      res.status(200).json({
        week_start_date: payload.week_start_date,
        range_start: payload.range_start,
        range_end: payload.range_end,
        stats: payload.stats,
        calibration_series: payload.calibration_series,
        gaps_by_subject: payload.gaps_by_subject,
        mood_distribution: payload.mood_distribution,
        weekly_note: payload.weekly_note,
        auto_parent_summary: payload.auto_parent_summary,
        latest_shared_digest: payload.latest_shared_digest,
        linked_parents_count: payload.linked_parents_count,
      });
    } catch (error) {
      console.error('[journal/weekly] GET Error:', error);
      res.status(500).json({ error: 'Không thể tải báo cáo nhìn lại tuần.' });
    }
  }
);

// PUT /api/journal/weekly
router.put(
  '/weekly',
  authenticateJWT,
  requireRoles('STUDENT'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = weeklyNoteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Nội dung nhìn lại tuần chưa hợp lệ.' });
      return;
    }

    const weekStart = parsed.data.week_start_date
      ? getMondayOfDate(parsed.data.week_start_date)
      : getMondayOfDate(getLocalTodayYmd());

    try {
      await pool.query(
        `INSERT INTO growth_journal_weekly (student_id, week_start_date, proud_note, next_week_help_goal)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           proud_note = VALUES(proud_note),
           next_week_help_goal = VALUES(next_week_help_goal)`,
        [
          req.user!.id,
          weekStart,
          parsed.data.proud_note?.trim() || null,
          parsed.data.next_week_help_goal?.trim() || null,
        ]
      );

      res.status(200).json({
        message: 'Đã lưu ghi chú nhìn lại tuần này!',
        week_start_date: weekStart,
      });
    } catch (error) {
      console.error('[journal/weekly] PUT Error:', error);
      res.status(500).json({ error: 'Không thể lưu ghi chú tuần.' });
    }
  }
);

// POST /api/journal/weekly/ai-reflection
router.post(
  '/weekly/ai-reflection',
  authenticateJWT,
  requireRoles('STUDENT'),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const requested = req.body?.week_start_date ? String(req.body.week_start_date).trim() : undefined;
      const payload = await buildWeeklyPayload(req.user!.id, req.user!.full_name, requested);

      const openGaps = payload.entries_in_range
        .filter((e) => e.knowledge_gap && !e.gap_resolved)
        .map((e) => ({ subject_name: e.subject_name, knowledge_gap: e.knowledge_gap! }));

      const taughtHighlights = payload.entries_in_range.map((e) => ({
        subject_name: e.subject_name,
        taught_topic: e.taught_topic,
      }));

      const moods = payload.entries_in_range.map((e) => e.mood);

      const aiRes = await aiTutorProvider.generateJournalWeeklyReflection({
        student_name: req.user!.full_name,
        days_written: payload.stats.days_written,
        self_started_days: payload.stats.self_started_days,
        helped_count: payload.stats.helped_count,
        illusion_count: payload.stats.illusion_count,
        gaps_resolved_count: payload.stats.gaps_resolved_count,
        open_gaps: openGaps,
        taught_highlights: taughtHighlights,
        proud_note: payload.weekly_note.proud_note,
        moods,
      });

      await pool.query(
        `INSERT INTO growth_journal_weekly (student_id, week_start_date, ai_companion_note)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE
           ai_companion_note = VALUES(ai_companion_note)`,
        [req.user!.id, payload.week_start_date, aiRes.data.formatted_note]
      );

      res.status(200).json({
        ai_companion_note: aiRes.data.formatted_note,
        reflection: aiRes.data,
        ai_provider_mode: aiRes.ai_provider_mode,
      });
    } catch (error) {
      console.error('[journal/weekly/ai-reflection] Error:', error);
      res.status(500).json({ error: 'Không thể tạo lời nhắn đồng hành lúc này.' });
    }
  }
);

// POST /api/journal/weekly/share-parent
router.post(
  '/weekly/share-parent',
  authenticateJWT,
  requireRoles('STUDENT'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = shareParentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Nội dung bản tóm tắt gửi cha mẹ không hợp lệ.' });
      return;
    }

    const studentId = req.user!.id;
    const weekStart = parsed.data.week_start_date
      ? getMondayOfDate(parsed.data.week_start_date)
      : getMondayOfDate(getLocalTodayYmd());

    try {
      const payload = await buildWeeklyPayload(studentId, req.user!.full_name, parsed.data.week_start_date);
      const statsJson = {
        days_written: payload.stats.days_written,
        self_started_days: payload.stats.self_started_days,
        helped_count: payload.stats.helped_count,
        gaps_resolved_count: payload.stats.gaps_resolved_count,
      };

      const [parentLinks] = await pool.query<RowDataPacket[]>(
        `SELECT DISTINCT parent_id
         FROM parent_student_links
         WHERE student_id = ? AND status = 'LINKED' AND parent_id IS NOT NULL`,
        [studentId]
      );

      const createdIds: number[] = [];

      if (parentLinks.length === 0) {
        const [ins] = await pool.query<ResultSetHeader>(
          `INSERT INTO growth_journal_parent_digests
             (student_id, parent_id, week_start_date, summary_text, stats_json)
           VALUES (?, NULL, ?, ?, ?)`,
          [studentId, weekStart, parsed.data.summary_text.trim(), JSON.stringify(statsJson)]
        );
        createdIds.push(ins.insertId);
      } else {
        for (const link of parentLinks) {
          const parentId = Number(link.parent_id);
          const [ins] = await pool.query<ResultSetHeader>(
            `INSERT INTO growth_journal_parent_digests
               (student_id, parent_id, week_start_date, summary_text, stats_json)
             VALUES (?, ?, ?, ?, ?)`,
            [studentId, parentId, weekStart, parsed.data.summary_text.trim(), JSON.stringify(statsJson)]
          );
          createdIds.push(ins.insertId);

          void sendNotification({
            userId: parentId,
            type: 'SOCIAL',
            title: `${req.user!.full_name} vừa chia sẻ bản tóm tắt Nhật ký trưởng thành tuần này với bạn`,
            body: `Con đã chủ động gửi thư tổng kết tuần (${statsJson.days_written} tối tự ghi, ${statsJson.self_started_days} tối tự ngồi vào học). Bấm để đọc và gửi lời động viên cho con nhé!`,
            linkUrl: '/parent',
            createdBy: studentId,
          });
        }
      }

      res.status(201).json({
        message:
          parentLinks.length > 0
            ? 'Đã gửi bản tóm tắt tuần sang Cổng Phụ huynh thành công!'
            : 'Đã lưu bản tóm tắt tuần. Khi bố/mẹ liên kết tài khoản, thư sẽ hiển thị ngay tại Cổng Phụ huynh.',
        digest_ids: createdIds,
        notified_parents: parentLinks.length,
      });
    } catch (error) {
      console.error('[journal/weekly/share-parent] Error:', error);
      res.status(500).json({ error: 'Không thể gửi bản tóm tắt sang Cổng Phụ huynh.' });
    }
  }
);

// GET /api/journal/export
router.get(
  '/export',
  authenticateJWT,
  requireRoles('STUDENT'),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const studentId = req.user!.id;
      const [entries] = await pool.query<RowDataPacket[]>(
        `SELECT * FROM growth_journal_entries WHERE student_id = ? ORDER BY entry_date DESC`,
        [studentId]
      );
      const [weekly] = await pool.query<RowDataPacket[]>(
        `SELECT * FROM growth_journal_weekly WHERE student_id = ? ORDER BY week_start_date DESC`,
        [studentId]
      );

      res.status(200).json({
        format: 'kiostudy-nhat-ky-v2',
        exported_at: new Date().toISOString(),
        entries: entries.map(serializeEntry),
        weekly: weekly.map((w) => ({
          week_start_date: formatDateRow(w.week_start_date),
          proud_note: w.proud_note ? String(w.proud_note) : null,
          next_week_help_goal: w.next_week_help_goal ? String(w.next_week_help_goal) : null,
          ai_companion_note: w.ai_companion_note ? String(w.ai_companion_note) : null,
        })),
      });
    } catch (error) {
      console.error('[journal/export] Error:', error);
      res.status(500).json({ error: 'Không thể xuất bản sao lưu Nhật ký.' });
    }
  }
);

// POST /api/journal/import (hỗ trợ cả kiostudy-nhat-ky-v2 và bản HTML cũ kiostudy-nhat-ky-v1)
router.post(
  '/import',
  authenticateJWT,
  requireRoles('STUDENT'),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const studentId = req.user!.id;
      const todayYmd = getLocalTodayYmd();
      const body = req.body as Record<string, unknown>;

      if (!body || typeof body !== 'object') {
        res.status(400).json({ error: 'Dữ liệu khôi phục không đúng định dạng JSON.' });
        return;
      }

      interface NormalizedImportEntry {
        entry_date: string;
        subject_name: string | null;
        taught_topic: string;
        learned_more: string | null;
        level_before: number | null;
        level_after: number | null;
        why_question: string | null;
        knowledge_gap: string | null;
        gap_resolved: boolean;
        gap_resolution_note: string | null;
        helped_nickname: string | null;
        helped_detail: string | null;
        self_started: boolean;
        mood: JournalMood;
        small_joy: string | null;
      }

      const itemsToImport: NormalizedImportEntry[] = [];

      const mapRawRecord = (rawDate: string | undefined, rec: Record<string, unknown>) => {
        const entryDate = String(rec.entry_date || rec.date || rec.ngay || rawDate || '').trim().slice(0, 10);
        if (!DATE_RE.test(entryDate) || entryDate > todayYmd) return;

        const taughtTopic = String(
          rec.taught_topic || rec.giang || rec.q1 || rec.taught || ''
        ).trim();
        if (!taughtTopic) return;

        const clampLevel = (v: unknown): number | null => {
          const n = Number(v);
          return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
        };

        itemsToImport.push({
          entry_date: entryDate,
          subject_name: String(rec.subject_name || rec.mon || rec.subject || '').trim().slice(0, 80) || null,
          taught_topic: taughtTopic.slice(0, 2000),
          learned_more: String(rec.learned_more || rec.hieuThem || rec.hieu_them || rec.q2 || '').trim().slice(0, 2000) || null,
          level_before: clampLevel(rec.level_before ?? rec.truoc ?? rec.before),
          level_after: clampLevel(rec.level_after ?? rec.sau ?? rec.after),
          why_question: String(rec.why_question || rec.viSao || rec.vi_sao || rec.q3 || '').trim().slice(0, 1500) || null,
          knowledge_gap: String(rec.knowledge_gap || rec.hong || rec.choHong || rec.q4 || '').trim().slice(0, 1500) || null,
          gap_resolved: Boolean(rec.gap_resolved ?? rec.daGo ?? rec.resolved ?? false),
          gap_resolution_note: String(rec.gap_resolution_note || rec.ghiChuGo || rec.noteGo || '').trim().slice(0, 1000) || null,
          helped_nickname: String(rec.helped_nickname || rec.giupAi || rec.bietDanh || rec.q5 || '').trim().slice(0, 80) || null,
          helped_detail: String(rec.helped_detail || rec.giupGi || rec.giup_gi || '').trim().slice(0, 255) || null,
          self_started: Boolean(rec.self_started ?? rec.tuHoc ?? rec.tu_hoc ?? false),
          mood: normalizeLegacyMood(rec.mood ?? rec.camXuc ?? rec.cam_xuc),
          small_joy: String(rec.small_joy || rec.niemVui || rec.vui || '').trim().slice(0, 255) || null,
        });
      };

      const rawEntries = body.entries ?? body.days ?? body.records ?? body.nhatKy;
      if (Array.isArray(rawEntries)) {
        for (const item of rawEntries) {
          if (item && typeof item === 'object') {
            mapRawRecord(undefined, item as Record<string, unknown>);
          }
        }
      } else if (rawEntries && typeof rawEntries === 'object') {
        for (const [dateKey, val] of Object.entries(rawEntries as Record<string, unknown>)) {
          if (val && typeof val === 'object') {
            mapRawRecord(dateKey, val as Record<string, unknown>);
          }
        }
      }

      if (itemsToImport.length === 0) {
        res.status(400).json({
          error: 'Không tìm thấy trang nhật ký hợp lệ nào trong tệp sao lưu.',
        });
        return;
      }

      let importedCount = 0;
      for (const item of itemsToImport) {
        await pool.query(
          `INSERT INTO growth_journal_entries
             (student_id, entry_date, subject_name, taught_topic, learned_more,
              level_before, level_after, why_question, knowledge_gap,
              gap_resolved, gap_resolution_note, gap_resolved_at,
              helped_nickname, helped_detail, self_started, mood, small_joy,
              xp_awarded, gap_xp_awarded)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE, ?)
           ON DUPLICATE KEY UPDATE
             subject_name = VALUES(subject_name),
             taught_topic = VALUES(taught_topic),
             learned_more = VALUES(learned_more),
             level_before = VALUES(level_before),
             level_after = VALUES(level_after),
             why_question = VALUES(why_question),
             knowledge_gap = VALUES(knowledge_gap),
             gap_resolved = VALUES(gap_resolved),
             gap_resolution_note = VALUES(gap_resolution_note),
             gap_resolved_at = VALUES(gap_resolved_at),
             helped_nickname = VALUES(helped_nickname),
             helped_detail = VALUES(helped_detail),
             self_started = VALUES(self_started),
             mood = VALUES(mood),
             small_joy = VALUES(small_joy)`,
          [
            studentId,
            item.entry_date,
            item.subject_name,
            item.taught_topic,
            item.learned_more,
            item.level_before,
            item.level_after,
            item.why_question,
            item.knowledge_gap,
            item.gap_resolved,
            item.gap_resolution_note,
            item.gap_resolved ? new Date() : null,
            item.helped_nickname,
            item.helped_detail,
            item.self_started,
            item.mood,
            item.small_joy,
            item.gap_resolved,
          ]
        );
        importedCount += 1;
      }

      // Khôi phục ghi chú tuần nếu có
      const rawWeekly = body.weekly ?? body.weeks;
      let weeklyImported = 0;
      if (Array.isArray(rawWeekly)) {
        for (const w of rawWeekly) {
          if (!w || typeof w !== 'object') continue;
          const wr = w as Record<string, unknown>;
          const ws = String(wr.week_start_date || wr.weekStart || '').slice(0, 10);
          if (!DATE_RE.test(ws)) continue;
          await pool.query(
            `INSERT INTO growth_journal_weekly (student_id, week_start_date, proud_note, next_week_help_goal)
             VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               proud_note = VALUES(proud_note),
               next_week_help_goal = VALUES(next_week_help_goal)`,
            [
              studentId,
              getMondayOfDate(ws),
              String(wr.proud_note || wr.tuHao || '').trim() || null,
              String(wr.next_week_help_goal || wr.tuanSau || '').trim() || null,
            ]
          );
          weeklyImported += 1;
        }
      } else if (rawWeekly && typeof rawWeekly === 'object') {
        for (const [wkKey, val] of Object.entries(rawWeekly as Record<string, unknown>)) {
          if (!val || typeof val !== 'object') continue;
          const wr = val as Record<string, unknown>;
          const ws = DATE_RE.test(wkKey.slice(0, 10)) ? wkKey.slice(0, 10) : getMondayOfDate(todayYmd);
          await pool.query(
            `INSERT INTO growth_journal_weekly (student_id, week_start_date, proud_note, next_week_help_goal)
             VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               proud_note = VALUES(proud_note),
               next_week_help_goal = VALUES(next_week_help_goal)`,
            [
              studentId,
              getMondayOfDate(ws),
              String(wr.proud_note || wr.tuHao || '').trim() || null,
              String(wr.next_week_help_goal || wr.tuanSau || '').trim() || null,
            ]
          );
          weeklyImported += 1;
        }
      }

      res.status(200).json({
        message: `Đã khôi phục thành công ${importedCount} trang nhật ký${weeklyImported > 0 ? ` và ${weeklyImported} ghi chú tuần` : ''}!`,
        imported_entries: importedCount,
        imported_weekly: weeklyImported,
      });
    } catch (error) {
      console.error('[journal/import] Error:', error);
      res.status(500).json({ error: 'Không thể khôi phục bản sao lưu Nhật ký.' });
    }
  }
);

// ============================================================================
// PARENT ENDPOINTS (CHỈ ĐỌC BẢN TÓM TẮT CON CHỦ ĐỘNG CHIA SẺ)
// ============================================================================

// GET /api/journal/parent/digests
router.get(
  '/parent/digests',
  authenticateJWT,
  requireRoles('PARENT'),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const parentId = req.user!.id;
      const studentIdFilter = req.query.studentId ? Number(req.query.studentId) : null;

      const [linkedRows] = await pool.query<RowDataPacket[]>(
        `SELECT student_id FROM parent_student_links WHERE parent_id = ? AND status = 'LINKED'`,
        [parentId]
      );
      const linkedIds = linkedRows.map((r) => Number(r.student_id));
      if (linkedIds.length === 0) {
        res.status(200).json({ digests: [] });
        return;
      }

      const targetIds =
        studentIdFilter && linkedIds.includes(studentIdFilter) ? [studentIdFilter] : linkedIds;

      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT d.id, d.student_id, u.full_name AS student_name,
                d.week_start_date, d.summary_text, d.stats_json,
                d.parent_reaction, d.parent_encouragement, d.parent_replied_at, d.shared_at
         FROM growth_journal_parent_digests d
         INNER JOIN users u ON u.id = d.student_id
         WHERE d.student_id IN (?)
           AND (d.parent_id = ? OR d.parent_id IS NULL)
         ORDER BY d.shared_at DESC
         LIMIT 30`,
        [targetIds, parentId]
      );

      res.status(200).json({
        digests: rows.map((r) => {
          let stats = null;
          if (r.stats_json && typeof r.stats_json === 'object') {
            stats = r.stats_json;
          } else if (typeof r.stats_json === 'string') {
            try {
              stats = JSON.parse(r.stats_json);
            } catch {
              stats = null;
            }
          }
          return {
            id: Number(r.id),
            student_id: Number(r.student_id),
            student_name: String(r.student_name),
            week_start_date: formatDateRow(r.week_start_date),
            summary_text: String(r.summary_text),
            stats,
            parent_reaction: r.parent_reaction ? String(r.parent_reaction) : null,
            parent_encouragement: r.parent_encouragement ? String(r.parent_encouragement) : null,
            parent_replied_at: r.parent_replied_at || null,
            shared_at: r.shared_at,
          };
        }),
      });
    } catch (error) {
      console.error('[journal/parent/digests] GET Error:', error);
      res.status(500).json({ error: 'Không thể tải thư tuần từ Nhật ký của con.' });
    }
  }
);

// PATCH /api/journal/parent/digests/:id/reply
router.patch(
  '/parent/digests/:id/reply',
  authenticateJWT,
  requireRoles('PARENT'),
  async (req: Request, res: Response): Promise<void> => {
    const digestId = Number(req.params.id);
    if (!Number.isInteger(digestId) || digestId <= 0) {
      res.status(400).json({ error: 'Mã thư tuần không hợp lệ.' });
      return;
    }

    const parsed = parentReplySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Nội dung phản hồi động viên không hợp lệ.' });
      return;
    }

    const parentId = req.user!.id;
    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT d.id, d.student_id
         FROM growth_journal_parent_digests d
         INNER JOIN parent_student_links psl
           ON psl.student_id = d.student_id
          AND psl.parent_id = ?
          AND psl.status = 'LINKED'
         WHERE d.id = ?
         LIMIT 1`,
        [parentId, digestId]
      );

      if (rows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy thư tuần hoặc bạn chưa liên kết với học sinh này.' });
        return;
      }

      const studentId = Number(rows[0].student_id);
      const reaction = parsed.data.parent_reaction ?? null;
      const encouragement = parsed.data.parent_encouragement?.trim() || null;

      await pool.query(
        `UPDATE growth_journal_parent_digests
         SET parent_id = COALESCE(parent_id, ?),
             parent_reaction = ?,
             parent_encouragement = ?,
             parent_replied_at = NOW()
         WHERE id = ?`,
        [parentId, reaction, encouragement, digestId]
      );

      const reactionLabel =
        reaction === 'HEART'
          ? 'đã thả tim yêu thương'
          : reaction === 'PROUD'
            ? 'rất tự hào về bạn'
            : reaction === 'CLAP'
              ? 'đã vỗ tay khen ngợi'
              : 'đã gửi lời động viên';

      void sendNotification({
        userId: studentId,
        type: 'SOCIAL',
        title: `${req.user!.full_name} ${reactionLabel} cho Nhật ký tuần của bạn`,
        body: encouragement || 'Bố/mẹ đã đọc thư tổng kết tuần và gửi lời khích lệ tới bạn. Mở Nhật ký để xem nhé!',
        linkUrl: '/student/journal?tab=weekly',
        createdBy: parentId,
      });

      res.status(200).json({
        message: 'Đã gửi lời động viên ấm áp tới con!',
        digest_id: digestId,
        parent_reaction: reaction,
        parent_encouragement: encouragement,
      });
    } catch (error) {
      console.error('[journal/parent/digests/:id/reply] PATCH Error:', error);
      res.status(500).json({ error: 'Không thể gửi phản hồi lúc này.' });
    }
  }
);

export default router;
