import { Router, Request, Response } from 'express';
import { RowDataPacket } from 'mysql2/promise';
import { pool } from '../config/db';

const router = Router();

router.get('/overview', async (_req: Request, res: Response): Promise<void> => {
  try {
    const [
      [subjectCountRows],
      [resourceCountRows],
      [examCountRows],
      [mentorCountRows],
      [avatarItems],
    ] = await Promise.all([
      pool.query<RowDataPacket[]>(`SELECT COUNT(*) AS total FROM subjects_grades`),
      pool.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS total FROM learning_resources WHERE is_verified = TRUE`
      ),
      pool.query<RowDataPacket[]>(`SELECT COUNT(*) AS total FROM exams WHERE is_verified = TRUE`),
      pool.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS total FROM mentor_profiles WHERE verification_status = 'VERIFIED_ACTIVE'`
      ),
      pool.query<RowDataPacket[]>(
        `SELECT id, slot, name, svg_code, unlock_xp, is_premium
         FROM avatar_items
         ORDER BY id ASC`
      ),
    ]);

    res.status(200).json({
      stats: {
        subjects_count: Number(subjectCountRows[0]?.total || 0),
        resources_count: Number(resourceCountRows[0]?.total || 0),
        exams_count: Number(examCountRows[0]?.total || 0),
        verified_mentors_count: Number(mentorCountRows[0]?.total || 0),
      },
      avatar_items: avatarItems,
    });
  } catch (error) {
    console.error('[catalog/overview] Error:', error);
    res.status(500).json({ error: 'Không thể tải thống kê tổng quan KIOSTUDY.' });
  }
});

export default router;
