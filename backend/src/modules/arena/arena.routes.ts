import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import { authenticateJWT, optionalAuthenticateJWT } from '../../middleware/auth';

const router = Router();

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
  optionalAuthenticateJWT,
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
