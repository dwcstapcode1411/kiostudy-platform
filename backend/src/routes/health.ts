import { Router, Request, Response } from 'express';
import { RowDataPacket } from 'mysql2/promise';
import { checkDbConnection, pool } from '../config/db';

const router = Router();

router.get('/', async (_req: Request, res: Response): Promise<void> => {
  try {
    const dbStatus = await checkDbConnection();
    const [countsRows] = await pool.query<RowDataPacket[]>(`
      SELECT
        (SELECT COUNT(*) FROM roles) AS roles_count,
        (SELECT COUNT(*) FROM users) AS users_count,
        (SELECT COUNT(*) FROM subjects_grades) AS subjects_count,
        (SELECT COUNT(*) FROM learning_resources) AS resources_count,
        (SELECT COUNT(*) FROM exams) AS exams_count,
        (SELECT COUNT(*) FROM questions) AS questions_count,
        (SELECT COUNT(*) FROM contracts_3party) AS contracts_count
    `);

    res.status(200).json({
      status: 'ok',
      service: 'kiostudy-backend',
      message: 'Hệ thống KIOSTUDY hoạt động bình thường',
      database: dbStatus.connected ? 'connected' : 'disconnected',
      charset: dbStatus.charset,
      collation: dbStatus.collation,
      stats: countsRows[0] || {},
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[health] Database health check failed:', error);
    res.status(503).json({
      status: 'error',
      service: 'kiostudy-backend',
      message: 'Không thể kết nối cơ sở dữ liệu MySQL',
      database: 'disconnected',
      timestamp: new Date().toISOString(),
    });
  }
});

export default router;
