import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import { authenticateJWT } from '../../middleware/auth';
import { ARENA_TIERS, ArenaTierCode, getArenaRankInfo } from '../../utils/arenaRank';

const router = Router();

// Bắt buộc đăng nhập cho toàn bộ phân hệ Đấu trường & Bảng xếp hạng
router.use(authenticateJWT);

const VALID_TIERS: ArenaTierCode[] = ['BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'DIAMOND'];

function parseAvatarJson(raw: unknown): Record<string, number> | null {
  if (!raw) return null;
  if (typeof raw === 'object') return raw as Record<string, number>;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as Record<string, number>;
    } catch {
      return null;
    }
  }
  return null;
}

// GET /api/arena/tiers — Cấu hình 5 cấp bậc Đấu trường
router.get('/tiers', (_req: Request, res: Response): void => {
  res.status(200).json({ tiers: ARENA_TIERS });
});

// GET /api/arena/leaderboard — Bảng xếp hạng Đấu trường (Top 1-2-3 + 5 cấp bậc)
router.get(
  '/leaderboard',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const tierParam = String(req.query.tier || 'ALL').toUpperCase();
      const tierFilter: ArenaTierCode | 'ALL' = VALID_TIERS.includes(tierParam as ArenaTierCode)
        ? (tierParam as ArenaTierCode)
        : 'ALL';

      const periodParam = String(req.query.period || 'ALL').toUpperCase();
      const period: 'ALL' | 'WEEK' | 'MONTH' =
        periodParam === 'WEEK' || periodParam === 'MONTH' ? periodParam : 'ALL';

      const gradeRaw = req.query.grade ? String(req.query.grade).toUpperCase() : 'ALL';
      const gradeNum = gradeRaw !== 'ALL' ? Number(gradeRaw) : null;
      const validGrade =
        gradeNum !== null && Number.isInteger(gradeNum) && gradeNum >= 6 && gradeNum <= 12
          ? gradeNum
          : null;

      const limit = Math.min(100, Math.max(3, Number(req.query.limit || 50)));

      const baseConditions: string[] = ['u.is_active = TRUE'];
      const baseParams: unknown[] = [];

      if (validGrade !== null) {
        baseConditions.push('sp.grade_level = ?');
        baseParams.push(validGrade);
      }

      // Đếm số lượng học sinh theo 5 hạng (theo bộ lọc grade nếu có)
      const [allForCounts] = await pool.query<RowDataPacket[]>(
        `SELECT sp.arena_points
         FROM student_profiles sp
         INNER JOIN users u ON u.id = sp.user_id
         WHERE ${baseConditions.join(' AND ')}`,
        baseParams
      );

      const tierCountMap: Record<ArenaTierCode, number> = {
        BRONZE: 0,
        SILVER: 0,
        GOLD: 0,
        PLATINUM: 0,
        DIAMOND: 0,
      };
      for (const row of allForCounts) {
        const info = getArenaRankInfo(Number(row.arena_points || 0));
        tierCountMap[info.tier.code] += 1;
      }

      const tiersWithCounts = ARENA_TIERS.map((t) => ({
        ...t,
        student_count: tierCountMap[t.code],
      }));

      // Lấy danh sách ứng viên bảng xếp hạng
      let rows: RowDataPacket[] = [];
      if (period === 'ALL') {
        const [allRows] = await pool.query<RowDataPacket[]>(
          `SELECT sp.user_id, u.full_name, u.school_name,
                  sp.grade_level, sp.avatar_json,
                  sp.arena_points, sp.arena_wins, sp.arena_matches,
                  sp.xp_points, sp.streak_days,
                  sp.arena_points AS period_points
           FROM student_profiles sp
           INNER JOIN users u ON u.id = sp.user_id
           WHERE ${baseConditions.join(' AND ')}
           ORDER BY sp.arena_points DESC, sp.arena_wins DESC, sp.xp_points DESC, sp.user_id ASC`,
          baseParams
        );
        rows = allRows;
      } else {
        const days = period === 'WEEK' ? 7 : 30;
        const [periodRows] = await pool.query<RowDataPacket[]>(
          `SELECT sp.user_id, u.full_name, u.school_name,
                  sp.grade_level, sp.avatar_json,
                  sp.arena_points, sp.arena_wins, sp.arena_matches,
                  sp.xp_points, sp.streak_days,
                  COALESCE(pa.period_score, 0) AS period_points,
                  COALESCE(pa.period_wins, 0) AS period_wins,
                  COALESCE(pa.period_matches, 0) AS period_matches
           FROM student_profiles sp
           INNER JOIN users u ON u.id = sp.user_id
           LEFT JOIN (
             SELECT student_id,
                    SUM(score) AS period_score,
                    COUNT(*) AS period_matches,
                    SUM(CASE WHEN rank_position = 1 THEN 1 ELSE 0 END) AS period_wins
             FROM quiz_attempts
             WHERE completed_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
             GROUP BY student_id
           ) pa ON pa.student_id = sp.user_id
           WHERE ${baseConditions.join(' AND ')}
           ORDER BY period_points DESC, sp.arena_points DESC, sp.arena_wins DESC, sp.xp_points DESC, sp.user_id ASC`,
          [days, ...baseParams]
        );
        rows = periodRows;
      }

      const enriched = rows
        .map((r) => {
          const arenaPoints = Number(r.arena_points || 0);
          const periodPoints = Number(r.period_points || 0);
          const rankInfo = getArenaRankInfo(arenaPoints);
          return {
            user_id: Number(r.user_id),
            full_name: String(r.full_name),
            school_name: r.school_name ? String(r.school_name) : null,
            grade_level: Number(r.grade_level || 10),
            avatar_json: parseAvatarJson(r.avatar_json),
            arena_points: arenaPoints,
            period_points: periodPoints,
            arena_wins: Number(r.arena_wins || 0),
            arena_matches: Number(r.arena_matches || 0),
            xp_points: Number(r.xp_points || 0),
            streak_days: Number(r.streak_days || 0),
            tier: rankInfo.tier,
            rank_info: rankInfo,
          };
        })
        .filter((item) => (tierFilter === 'ALL' ? true : item.tier.code === tierFilter));

      const rankedAll = enriched.map((item, idx) => ({
        rank: idx + 1,
        ...item,
      }));

      const entries = rankedAll.slice(0, limit);
      const top3 = entries.slice(0, 3);

      // Xác định thứ hạng hiện tại của user đang đăng nhập
      let myRank: {
        rank: number | null;
        total_players: number;
        arena_points: number;
        period_points: number;
        arena_wins: number;
        arena_matches: number;
        tier: ReturnType<typeof getArenaRankInfo>['tier'];
        next_tier: ReturnType<typeof getArenaRankInfo>['next_tier'];
        points_to_next_tier: number;
        progress_pct: number;
      } | null = null;

      if (req.user?.id) {
        const foundInFiltered = rankedAll.find((e) => e.user_id === req.user!.id);
        if (foundInFiltered) {
          myRank = {
            rank: foundInFiltered.rank,
            total_players: rankedAll.length,
            arena_points: foundInFiltered.arena_points,
            period_points: foundInFiltered.period_points,
            arena_wins: foundInFiltered.arena_wins,
            arena_matches: foundInFiltered.arena_matches,
            tier: foundInFiltered.rank_info.tier,
            next_tier: foundInFiltered.rank_info.next_tier,
            points_to_next_tier: foundInFiltered.rank_info.points_to_next_tier,
            progress_pct: foundInFiltered.rank_info.progress_pct,
          };
        } else {
          const [mySpRows] = await pool.query<RowDataPacket[]>(
            `SELECT arena_points, arena_wins, arena_matches
             FROM student_profiles
             WHERE user_id = ? LIMIT 1`,
            [req.user.id]
          );
          if (mySpRows.length > 0) {
            const pts = Number(mySpRows[0].arena_points || 0);
            const info = getArenaRankInfo(pts);
            myRank = {
              rank: null,
              total_players: rankedAll.length,
              arena_points: pts,
              period_points: 0,
              arena_wins: Number(mySpRows[0].arena_wins || 0),
              arena_matches: Number(mySpRows[0].arena_matches || 0),
              tier: info.tier,
              next_tier: info.next_tier,
              points_to_next_tier: info.points_to_next_tier,
              progress_pct: info.progress_pct,
            };
          }
        }
      }

      res.status(200).json({
        filters: {
          tier: tierFilter,
          grade: validGrade ?? 'ALL',
          period,
          limit,
        },
        top3,
        entries,
        my_rank: myRank,
        tiers: tiersWithCounts,
      });
    } catch (error) {
      console.error('[arena/leaderboard] GET Error:', error);
      res.status(500).json({ error: 'Không thể tải Bảng xếp hạng Đấu trường.' });
    }
  }
);

const createArenaSchema = z.object({
  exam_id: z.coerce.number().int().positive(),
  title: z.string().trim().min(3).max(200),
  mode: z.enum(['QUIZIZZ_CLASSIC', 'BLOOKET_RACE']).default('QUIZIZZ_CLASSIC'),
  is_public: z.boolean().optional().default(true),
});

function generateArenaRoomCode(): string {
  const num = Math.floor(100 + Math.random() * 900);
  return `KIO-${num}`;
}

// GET /api/arena/rooms
router.get(
  '/rooms',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const status = req.query.status ? String(req.query.status) : null;
      const conditions: string[] = ['qa.is_public = TRUE'];
      const params: unknown[] = [];

      if (status && ['WAITING', 'LIVE', 'FINISHED'].includes(status)) {
        conditions.push('qa.status = ?');
        params.push(status);
      }

      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT qa.id, qa.exam_id, qa.host_id, qa.room_code, qa.title, qa.mode,
                qa.is_public, qa.status, qa.started_at, qa.created_at,
                u.full_name AS host_name,
                e.title AS exam_title,
                (SELECT COUNT(*) FROM questions q WHERE q.exam_id = qa.exam_id) AS question_count,
                (SELECT COUNT(*) FROM quiz_attempts a WHERE a.arena_id = qa.id) AS attempt_count
         FROM quiz_arenas qa
         INNER JOIN users u ON u.id = qa.host_id
         INNER JOIN exams e ON e.id = qa.exam_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY qa.created_at DESC`,
        params
      );

      res.status(200).json({ arenas: rows });
    } catch (error) {
      console.error('[arena/rooms] GET Error:', error);
      res.status(500).json({ error: 'Không thể tải danh sách Đấu trường Public Quiz.' });
    }
  }
);

// POST /api/arena/rooms
router.post(
  '/rooms',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const parsed = createArenaSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Thông tin tạo Đấu trường Quiz không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const d = parsed.data;
    try {
      const [examRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, title FROM exams WHERE id = ? LIMIT 1`,
        [d.exam_id]
      );
      if (examRows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy bộ đề để mở Đấu trường.' });
        return;
      }

      // Sinh mã phòng dạng KIO-529 đảm bảo không trùng
      let roomCode = generateArenaRoomCode();
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const [exists] = await pool.query<RowDataPacket[]>(
          `SELECT id FROM quiz_arenas WHERE room_code = ? LIMIT 1`,
          [roomCode]
        );
        if (exists.length === 0) break;
        roomCode = generateArenaRoomCode();
      }

      const [resArena] = await pool.query<ResultSetHeader>(
        `INSERT INTO quiz_arenas (exam_id, host_id, room_code, title, mode, is_public, status)
         VALUES (?, ?, ?, ?, ?, ?, 'WAITING')`,
        [d.exam_id, req.user!.id, roomCode, d.title, d.mode, d.is_public]
      );

      res.status(201).json({
        message: `Đã mở Đấu trường Public Quiz thành công! Mã phòng: ${roomCode}`,
        arena: {
          id: resArena.insertId,
          exam_id: d.exam_id,
          exam_title: String(examRows[0].title),
          room_code: roomCode,
          title: d.title,
          mode: d.mode,
          is_public: d.is_public,
          status: 'WAITING',
        },
      });
    } catch (error) {
      console.error('[arena/rooms] POST Error:', error);
      res.status(500).json({ error: 'Không thể tạo Đấu trường Quiz.' });
    }
  }
);

export default router;
