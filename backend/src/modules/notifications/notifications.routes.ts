import { Router, Request, Response } from 'express';
import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import { authenticateJWT } from '../../middleware/auth';

const router = Router();

// GET /api/notifications — Danh sách thông báo mới nhất + số chưa đọc
router.get(
  '/',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 30)));
    const unreadOnly = String(req.query.unread_only || '').toLowerCase() === 'true';

    try {
      const whereClause = unreadOnly
        ? 'WHERE user_id = ? AND is_read = FALSE'
        : 'WHERE user_id = ?';

      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT id, user_id, type, title, body, link_url, is_read, created_by, created_at
         FROM notifications
         ${whereClause}
         ORDER BY created_at DESC, id DESC
         LIMIT ?`,
        [req.user!.id, limit]
      );

      const [countRows] = await pool.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS unread_count
         FROM notifications
         WHERE user_id = ? AND is_read = FALSE`,
        [req.user!.id]
      );

      res.status(200).json({
        notifications: rows.map((r) => ({
          id: Number(r.id),
          user_id: Number(r.user_id),
          type: String(r.type),
          title: String(r.title),
          body: String(r.body),
          link_url: r.link_url ? String(r.link_url) : null,
          is_read: Boolean(r.is_read),
          created_by: r.created_by ? Number(r.created_by) : null,
          created_at: r.created_at,
        })),
        unread_count: Number(countRows[0]?.unread_count || 0),
      });
    } catch (error) {
      console.error('[notifications] GET Error:', error);
      res.status(500).json({ error: 'Không thể tải danh sách thông báo.' });
    }
  }
);

// PATCH /api/notifications/read-all — Đánh dấu toàn bộ thông báo đã đọc
router.patch(
  '/read-all',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    try {
      await pool.query(
        `UPDATE notifications SET is_read = TRUE WHERE user_id = ? AND is_read = FALSE`,
        [req.user!.id]
      );
      res.status(200).json({ message: 'Đã đánh dấu tất cả thông báo là đã đọc.', unread_count: 0 });
    } catch (error) {
      console.error('[notifications/read-all] Error:', error);
      res.status(500).json({ error: 'Không thể cập nhật trạng thái thông báo.' });
    }
  }
);

// PATCH /api/notifications/:id/read — Đánh dấu 1 thông báo đã đọc
router.patch(
  '/:id/read',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Mã thông báo không hợp lệ.' });
      return;
    }

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `UPDATE notifications SET is_read = TRUE WHERE id = ? AND user_id = ?`,
        [id, req.user!.id]
      );
      if (result.affectedRows === 0) {
        res.status(404).json({ error: 'Không tìm thấy thông báo.' });
        return;
      }

      const [countRows] = await pool.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS unread_count FROM notifications WHERE user_id = ? AND is_read = FALSE`,
        [req.user!.id]
      );

      res.status(200).json({
        message: 'Đã đánh dấu đã đọc.',
        unread_count: Number(countRows[0]?.unread_count || 0),
      });
    } catch (error) {
      console.error('[notifications/:id/read] Error:', error);
      res.status(500).json({ error: 'Không thể đánh dấu đã đọc.' });
    }
  }
);

// DELETE /api/notifications/:id — Xóa 1 thông báo của user
router.delete(
  '/:id',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Mã thông báo không hợp lệ.' });
      return;
    }

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `DELETE FROM notifications WHERE id = ? AND user_id = ?`,
        [id, req.user!.id]
      );
      if (result.affectedRows === 0) {
        res.status(404).json({ error: 'Không tìm thấy thông báo để xóa.' });
        return;
      }

      res.status(200).json({ message: 'Đã xóa thông báo.' });
    } catch (error) {
      console.error('[notifications/:id] DELETE Error:', error);
      res.status(500).json({ error: 'Không thể xóa thông báo.' });
    }
  }
);

export default router;
