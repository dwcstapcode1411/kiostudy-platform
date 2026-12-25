import { Router, Request, Response } from 'express';
import { RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import { authenticateJWT, requireRoles } from '../../middleware/auth';

export interface ChannelAccessResult {
  allowed: boolean;
  contract: {
    id: number;
    contract_code: string;
    student_id: number;
    parent_id: number;
    mentor_id: number;
    status: string;
  } | null;
}

export async function assertChannelAccess(
  channelKey: string,
  user: Express.Request['user']
): Promise<ChannelAccessResult> {
  if (!user) return { allowed: false, contract: null };

  // Parse contract_123 or contract_KIO-...
  let contractRow: RowDataPacket | null = null;
  const numMatch = channelKey.match(/^contract_(\d+)$/i);
  if (numMatch) {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, contract_code, student_id, parent_id, mentor_id, status
       FROM contracts_3party WHERE id = ? LIMIT 1`,
      [Number(numMatch[1])]
    );
    contractRow = rows[0] || null;
  } else {
    const codePart = channelKey.replace(/^contract_/i, '');
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, contract_code, student_id, parent_id, mentor_id, status
       FROM contracts_3party WHERE UPPER(contract_code) = UPPER(?) LIMIT 1`,
      [codePart]
    );
    contractRow = rows[0] || null;
  }

  const contract = contractRow
    ? {
        id: Number(contractRow.id),
        contract_code: String(contractRow.contract_code),
        student_id: Number(contractRow.student_id),
        parent_id: Number(contractRow.parent_id),
        mentor_id: Number(contractRow.mentor_id),
        status: String(contractRow.status),
      }
    : null;

  if (user.role === 'SUPER_ADMIN') {
    return { allowed: true, contract };
  }

  if (contract) {
    if ([contract.student_id, contract.parent_id, contract.mentor_id].includes(user.id)) {
      return { allowed: true, contract };
    }
    // Kiểm tra phụ huynh đã liên kết với học sinh của hợp đồng
    if (user.role === 'PARENT') {
      const [links] = await pool.query<RowDataPacket[]>(
        `SELECT id FROM parent_student_links
         WHERE parent_id = ? AND student_id = ? AND status = 'LINKED' LIMIT 1`,
        [user.id, contract.student_id]
      );
      if (links.length > 0) {
        return { allowed: true, contract };
      }
    }
    return { allowed: false, contract };
  }

  // Fallback: nếu là kênh không gắn contract_3party, kiểm tra user có phải sender/receiver trong kênh không
  const [msgRows] = await pool.query<RowDataPacket[]>(
    `SELECT id FROM masked_messages
     WHERE channel_key = ? AND (sender_id = ? OR receiver_id = ?)
     LIMIT 1`,
    [channelKey, user.id, user.id]
  );
  return { allowed: msgRows.length > 0, contract: null };
}

export const chatAttachmentsRouter = Router();

// GET /api/chat/attachments/:attachmentId — Streaming nhị phân an toàn có kiểm quyền
chatAttachmentsRouter.get(
  '/attachments/:attachmentId',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const attachmentId = Number(req.params.attachmentId);
    if (!Number.isInteger(attachmentId) || attachmentId <= 0) {
      res.status(400).json({ error: 'Mã tệp đính kèm không hợp lệ.' });
      return;
    }

    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT id, channel_key, uploader_id, file_name, mime_type, file_size,
                file_data, external_url, expires_at
         FROM chat_attachments
         WHERE id = ?
         LIMIT 1`,
        [attachmentId]
      );

      if (rows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy tệp đính kèm.' });
        return;
      }

      const att = rows[0];
      const access = await assertChannelAccess(String(att.channel_key), req.user);
      if (!access.allowed && Number(att.uploader_id) !== req.user!.id) {
        res.status(403).json({ error: 'Bạn không có quyền truy cập tệp đính kèm này.' });
        return;
      }

      if (att.expires_at && new Date(att.expires_at).getTime() < Date.now()) {
        res.status(410).json({ error: 'Tệp đính kèm này đã quá thời hạn lưu trữ 60 ngày.' });
        return;
      }

      if (att.external_url) {
        res.redirect(302, String(att.external_url));
        return;
      }

      const buffer = att.file_data as Buffer | null;
      if (!buffer || buffer.length === 0) {
        res.status(404).json({ error: 'Dữ liệu tệp không còn khả dụng.' });
        return;
      }

      const safeFileName = String(att.file_name || 'attachment').replace(/[\r\n"]/g, '_');
      const encodedName = encodeURIComponent(safeFileName);

      res.setHeader('Content-Type', String(att.mime_type || 'application/octet-stream'));
      res.setHeader('Content-Length', String(buffer.length));
      res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodedName}`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.status(200).send(buffer);
    } catch (error) {
      console.error('[chat/attachments/:id] Error:', error);
      res.status(500).json({ error: 'Không thể tải tệp đính kèm.' });
    }
  }
);

export const mentorInboxRouter = Router();

// GET /api/mentor/inbox — Danh sách toàn bộ Học sinh / Hợp đồng đang kèm kèm tin nhắn cuối & số bài nộp chưa chấm
mentorInboxRouter.get(
  '/inbox',
  authenticateJWT,
  requireRoles('MENTOR', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const isSuperAdmin = req.user!.role === 'SUPER_ADMIN';
      const [contracts] = await pool.query<RowDataPacket[]>(
        `SELECT c.id AS contract_id, c.contract_code, c.status, c.student_id, c.parent_id, c.mentor_id,
                c.session_count, c.price_per_session, c.platform_fee_pct,
                s.full_name AS student_name, s.email AS student_email,
                COALESCE(sch.name, s.school_name) AS student_school,
                sp.grade_level, sp.avatar_json,
                p.full_name AS parent_name,
                sg.subject_name
         FROM contracts_3party c
         INNER JOIN users s ON s.id = c.student_id
         INNER JOIN users p ON p.id = c.parent_id
         LEFT JOIN schools sch ON sch.id = s.school_id
         LEFT JOIN student_profiles sp ON sp.user_id = s.id
         LEFT JOIN subjects_grades sg ON sg.id = c.subject_grade_id
         ${isSuperAdmin ? '' : 'WHERE c.mentor_id = ?'}
         ORDER BY c.created_at DESC`,
        isSuperAdmin ? [] : [req.user!.id]
      );

      const items = [];
      for (const c of contracts) {
        const channelKey = `contract_${Number(c.contract_id)}`;
        const [lastMsgs] = await pool.query<RowDataPacket[]>(
          `SELECT mm.id, mm.sender_id, mm.content_sanitized, mm.message_type, mm.created_at,
                  u.full_name AS sender_name
           FROM masked_messages mm
           INNER JOIN users u ON u.id = mm.sender_id
           WHERE mm.channel_key = ?
           ORDER BY mm.created_at DESC, mm.id DESC
           LIMIT 1`,
          [channelKey]
        );

        // Đếm số bài nộp (SUBMISSION) chưa có bản chấm PUBLISHED trong mentor_ai_gradings
        const [ungradedRows] = await pool.query<RowDataPacket[]>(
          `SELECT COUNT(*) AS cnt
           FROM chat_attachments ca
           WHERE ca.channel_key = ?
             AND ca.category = 'SUBMISSION'
             AND NOT EXISTS (
               SELECT 1 FROM mentor_ai_gradings mag
               WHERE mag.attachment_id = ca.id AND mag.status = 'PUBLISHED'
             )`,
          [channelKey]
        );

        const [recentSubs] = await pool.query<RowDataPacket[]>(
          `SELECT ca.id, ca.file_name, ca.mime_type, ca.file_size, ca.category, ca.safety_flagged, ca.created_at,
                  EXISTS (
                    SELECT 1 FROM mentor_ai_gradings mag
                    WHERE mag.attachment_id = ca.id AND mag.status = 'PUBLISHED'
                  ) AS is_graded
           FROM chat_attachments ca
           WHERE ca.channel_key = ? AND ca.category = 'SUBMISSION'
           ORDER BY ca.created_at DESC
           LIMIT 5`,
          [channelKey]
        );

        items.push({
          contract_id: Number(c.contract_id),
          contract_code: String(c.contract_code),
          channel_key: channelKey,
          status: String(c.status),
          student_id: Number(c.student_id),
          student_name: String(c.student_name),
          student_school: c.student_school ? String(c.student_school) : null,
          grade_level: c.grade_level ? Number(c.grade_level) : null,
          avatar_json: c.avatar_json || null,
          parent_name: String(c.parent_name),
          subject_name: c.subject_name ? String(c.subject_name) : null,
          ungraded_submissions_count: Number(ungradedRows[0]?.cnt || 0),
          latest_message: lastMsgs[0] || null,
          recent_submissions: recentSubs.map((s) => ({
            ...s,
            safety_flagged: Boolean(s.safety_flagged),
            is_graded: Boolean(s.is_graded),
          })),
        });
      }

      res.status(200).json({ conversations: items });
    } catch (error) {
      console.error('[mentor/inbox] Error:', error);
      res.status(500).json({ error: 'Không thể tải Hộp thư Bài tập của Cố vấn.' });
    }
  }
);
