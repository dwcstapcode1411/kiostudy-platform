import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import { authenticateJWT, requireRoles } from '../../middleware/auth';
import { getMondayDateString } from '../../config/socialMentorSchema';
import { sendNotification } from '../../utils/notify';
import { parsePrivacySettings } from '../../utils/privacy';
import { isFocusModeEnabled } from '../../utils/coopRewards';

const router = Router();

const respondFriendSchema = z.object({
  action: z.enum(['ACCEPTED', 'DECLINED']),
});

const createCoopQuestSchema = z.object({
  title: z.string().trim().min(4, 'Tên nhiệm vụ tối thiểu 4 ký tự').max(160),
  quest_type: z.enum(['POMODORO_MINUTES', 'EXAMS_HIGH_SCORE', 'JOURNAL_GAPS_SOLVED']),
  target_value: z.coerce.number().int().min(1).max(1200),
  member_ids: z.array(z.coerce.number().int().positive()).min(1, 'Cần mời ít nhất 1 bạn học').max(3, 'Tổ đội tối đa 4 thành viên'),
});

const inviteActivitySchema = z.object({
  target_user_id: z.coerce.number().int().positive(),
  activity_type: z.enum(['POMODORO_ROOM', 'QUIZ_ARENA']),
  room_code: z.string().trim().min(2).max(40),
  title: z.string().trim().max(160).optional(),
});

async function isPairBlocked(u1: number, u2: number): Promise<{ blocked: boolean; blockerId: number | null }> {
  const userA = Math.min(u1, u2);
  const userB = Math.max(u1, u2);
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT requester_id, status FROM friendships WHERE user_a_id = ? AND user_b_id = ? LIMIT 1`,
    [userA, userB]
  );
  if (rows.length > 0 && rows[0].status === 'BLOCKED') {
    return { blocked: true, blockerId: Number(rows[0].requester_id) };
  }
  return { blocked: false, blockerId: null };
}

async function canFollowTarget(viewer: Express.Request['user'], targetId: number): Promise<{ ok: boolean; error?: string }> {
  if (!viewer) return { ok: false, error: 'Chưa đăng nhập.' };
  if (viewer.id === targetId) return { ok: false, error: 'Bạn không thể tự theo dõi chính mình.' };

  const blockState = await isPairBlocked(viewer.id, targetId);
  if (blockState.blocked) {
    return { ok: false, error: 'Không thể tương tác vì mối quan hệ đang bị chặn.' };
  }

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT u.id, u.is_active, u.school_id, u.enrollment_mode, u.school_verify_status,
            r.code AS role_code, sp.privacy_settings_json
     FROM users u
     INNER JOIN roles r ON r.id = u.role_id
     LEFT JOIN student_profiles sp ON sp.user_id = u.id
     WHERE u.id = ?
     LIMIT 1`,
    [targetId]
  );

  if (rows.length === 0 || !rows[0].is_active) {
    return { ok: false, error: 'Không tìm thấy tài khoản mục tiêu.' };
  }

  const target = rows[0];
  if (target.role_code !== 'STUDENT') {
    return { ok: false, error: 'Chỉ có thể theo dõi tài khoản học sinh.' };
  }

  const privacy = parsePrivacySettings(
    target.privacy_settings_json,
    target.enrollment_mode === 'SCHOOL' ? 'SCHOOL' : 'INDEPENDENT'
  );

  if (privacy.identity === 'PUBLIC') return { ok: true };
  if (privacy.identity === 'SCHOOL_ONLY') {
    const sameVerifiedSchool =
      viewer.school_id &&
      target.school_id &&
      Number(viewer.school_id) === Number(target.school_id) &&
      viewer.school_verify_status === 'VERIFIED' &&
      target.school_verify_status === 'VERIFIED';
    if (sameVerifiedSchool) return { ok: true };
    return { ok: false, error: 'Học sinh này chỉ mở theo dõi cho bạn cùng trường đã xác thực.' };
  }

  return { ok: false, error: 'Học sinh này đang để hồ sơ ở chế độ Riêng tư.' };
}

// POST /api/social/follow/:targetUserId
router.post('/follow/:targetUserId', authenticateJWT, async (req: Request, res: Response): Promise<void> => {
  const targetUserId = Number(req.params.targetUserId);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    res.status(400).json({ error: 'Mã tài khoản không hợp lệ.' });
    return;
  }

  try {
    const check = await canFollowTarget(req.user, targetUserId);
    if (!check.ok) {
      res.status(403).json({ error: check.error });
      return;
    }

    const [ins] = await pool.query<ResultSetHeader>(
      `INSERT IGNORE INTO user_follows (follower_id, following_id) VALUES (?, ?)`,
      [req.user!.id, targetUserId]
    );

    if (ins.affectedRows > 0) {
      const focused = await isFocusModeEnabled(targetUserId);
      await sendNotification({
        userId: targetUserId,
        type: 'SOCIAL',
        title: 'Bạn có người theo dõi mới',
        body: `${req.user!.full_name} vừa bắt đầu theo dõi hành trình học tập của bạn.`,
        linkUrl: `/community/students/${req.user!.id}`,
        createdBy: req.user!.id,
        silentInFocus: focused,
      });
    }

    const [cntRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM user_follows WHERE following_id = ?`,
      [targetUserId]
    );

    res.status(200).json({
      message: 'Đã theo dõi bạn học thành công.',
      is_following: true,
      follower_count: Number(cntRows[0]?.cnt || 0),
    });
  } catch (error) {
    console.error('[social/follow] POST Error:', error);
    res.status(500).json({ error: 'Không thể theo dõi tài khoản này.' });
  }
});

// DELETE /api/social/follow/:targetUserId
router.delete('/follow/:targetUserId', authenticateJWT, async (req: Request, res: Response): Promise<void> => {
  const targetUserId = Number(req.params.targetUserId);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    res.status(400).json({ error: 'Mã tài khoản không hợp lệ.' });
    return;
  }

  try {
    await pool.query(
      `DELETE FROM user_follows WHERE follower_id = ? AND following_id = ?`,
      [req.user!.id, targetUserId]
    );

    const [cntRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM user_follows WHERE following_id = ?`,
      [targetUserId]
    );

    res.status(200).json({
      message: 'Đã bỏ theo dõi.',
      is_following: false,
      follower_count: Number(cntRows[0]?.cnt || 0),
    });
  } catch (error) {
    console.error('[social/follow] DELETE Error:', error);
    res.status(500).json({ error: 'Không thể bỏ theo dõi.' });
  }
});

// GET /api/social/connections
router.get('/connections', authenticateJWT, async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.id;
  try {
    const [following] = await pool.query<RowDataPacket[]>(
      `SELECT u.id, u.full_name, u.enrollment_mode, u.school_verify_status,
              COALESCE(sch.name, u.school_name) AS school_name,
              p.name AS province_name,
              sp.grade_level, sp.class_name, sp.xp_points, sp.streak_days, sp.arena_points, sp.avatar_json,
              (sp.focus_mode = TRUE AND (sp.focus_mode_until IS NULL OR sp.focus_mode_until > NOW())) AS is_in_focus_mode,
              uf.created_at AS followed_at
       FROM user_follows uf
       INNER JOIN users u ON u.id = uf.following_id
       LEFT JOIN schools sch ON sch.id = u.school_id
       LEFT JOIN provinces p ON p.id = u.province_id
       LEFT JOIN student_profiles sp ON sp.user_id = u.id
       WHERE uf.follower_id = ? AND u.is_active = TRUE
       ORDER BY uf.created_at DESC`,
      [userId]
    );

    const [followers] = await pool.query<RowDataPacket[]>(
      `SELECT u.id, u.full_name, u.enrollment_mode, u.school_verify_status,
              COALESCE(sch.name, u.school_name) AS school_name,
              p.name AS province_name,
              sp.grade_level, sp.class_name, sp.xp_points, sp.streak_days, sp.arena_points, sp.avatar_json,
              (sp.focus_mode = TRUE AND (sp.focus_mode_until IS NULL OR sp.focus_mode_until > NOW())) AS is_in_focus_mode,
              uf.created_at AS followed_at
       FROM user_follows uf
       INNER JOIN users u ON u.id = uf.follower_id
       LEFT JOIN schools sch ON sch.id = u.school_id
       LEFT JOIN provinces p ON p.id = u.province_id
       LEFT JOIN student_profiles sp ON sp.user_id = u.id
       WHERE uf.following_id = ? AND u.is_active = TRUE
       ORDER BY uf.created_at DESC`,
      [userId]
    );

    const [friends] = await pool.query<RowDataPacket[]>(
      `SELECT f.id AS friendship_id, f.updated_at AS friends_since,
              u.id, u.full_name, u.enrollment_mode, u.school_verify_status,
              COALESCE(sch.name, u.school_name) AS school_name,
              p.name AS province_name,
              sp.grade_level, sp.class_name, sp.xp_points, sp.streak_days, sp.arena_points,
              sp.avatar_json,
              (sp.focus_mode = TRUE AND (sp.focus_mode_until IS NULL OR sp.focus_mode_until > NOW())) AS focus_mode,
              (sp.focus_mode = TRUE AND (sp.focus_mode_until IS NULL OR sp.focus_mode_until > NOW())) AS is_in_focus_mode,
              sp.focus_mode_until,
              COALESCE(sbs.current_streak, 0) AS buddy_streak,
              COALESCE(sbs.best_streak, 0) AS best_buddy_streak,
              DATE_FORMAT(sbs.last_active_date, '%Y-%m-%d') AS buddy_last_active_date
       FROM friendships f
       INNER JOIN users u ON u.id = CASE WHEN f.user_a_id = ? THEN f.user_b_id ELSE f.user_a_id END
       LEFT JOIN schools sch ON sch.id = u.school_id
       LEFT JOIN provinces p ON p.id = u.province_id
       LEFT JOIN student_profiles sp ON sp.user_id = u.id
       LEFT JOIN study_buddy_streaks sbs ON sbs.user_a_id = f.user_a_id AND sbs.user_b_id = f.user_b_id
       WHERE f.status = 'ACCEPTED'
         AND (f.user_a_id = ? OR f.user_b_id = ?)
         AND u.is_active = TRUE
       ORDER BY COALESCE(sbs.current_streak, 0) DESC, f.updated_at DESC`,
      [userId, userId, userId]
    );

    const [incomingRequests] = await pool.query<RowDataPacket[]>(
      `SELECT f.id AS friendship_id, f.created_at,
              u.id, u.full_name, u.enrollment_mode,
              COALESCE(sch.name, u.school_name) AS school_name,
              p.name AS province_name,
              sp.grade_level, sp.class_name, sp.xp_points, sp.streak_days, sp.avatar_json
       FROM friendships f
       INNER JOIN users u ON u.id = f.requester_id
       LEFT JOIN schools sch ON sch.id = u.school_id
       LEFT JOIN provinces p ON p.id = u.province_id
       LEFT JOIN student_profiles sp ON sp.user_id = u.id
       WHERE f.status = 'PENDING'
         AND (f.user_a_id = ? OR f.user_b_id = ?)
         AND f.requester_id <> ?
         AND u.is_active = TRUE
       ORDER BY f.created_at DESC`,
      [userId, userId, userId]
    );

    const [outgoingRequests] = await pool.query<RowDataPacket[]>(
      `SELECT f.id AS friendship_id, f.created_at,
              u.id, u.full_name, u.enrollment_mode,
              COALESCE(sch.name, u.school_name) AS school_name,
              p.name AS province_name,
              sp.grade_level, sp.class_name, sp.xp_points, sp.streak_days, sp.avatar_json
       FROM friendships f
       INNER JOIN users u ON u.id = CASE WHEN f.user_a_id = ? THEN f.user_b_id ELSE f.user_a_id END
       LEFT JOIN schools sch ON sch.id = u.school_id
       LEFT JOIN provinces p ON p.id = u.province_id
       LEFT JOIN student_profiles sp ON sp.user_id = u.id
       WHERE f.status = 'PENDING'
         AND f.requester_id = ?
         AND u.is_active = TRUE
       ORDER BY f.created_at DESC`,
      [userId, userId]
    );

    const [blockedUsers] = await pool.query<RowDataPacket[]>(
      `SELECT f.id AS friendship_id, f.updated_at AS blocked_at,
              u.id, u.full_name,
              COALESCE(sch.name, u.school_name) AS school_name,
              sp.grade_level, sp.avatar_json
       FROM friendships f
       INNER JOIN users u ON u.id = CASE WHEN f.user_a_id = ? THEN f.user_b_id ELSE f.user_a_id END
       LEFT JOIN schools sch ON sch.id = u.school_id
       LEFT JOIN student_profiles sp ON sp.user_id = u.id
       WHERE f.status = 'BLOCKED'
         AND f.requester_id = ?
       ORDER BY f.updated_at DESC`,
      [userId, userId]
    );

    const [meRows] = await pool.query<RowDataPacket[]>(
      `SELECT DATE_FORMAT(coop_bonus_date, '%Y-%m-%d') AS bonus_date, coop_bonus_count
       FROM student_profiles WHERE user_id = ? LIMIT 1`,
      [userId]
    );
    const todayStr = new Date().toISOString().slice(0, 10);
    const coopCountToday =
      meRows[0]?.bonus_date === todayStr ? Number(meRows[0]?.coop_bonus_count || 0) : 0;

    res.status(200).json({
      following,
      followers,
      friends,
      incoming_requests: incomingRequests,
      outgoing_requests: outgoingRequests,
      blocked_users: blockedUsers,
      coop_bonus_today: {
        used: coopCountToday,
        max: 3,
      },
    });
  } catch (error) {
    console.error('[social/connections] GET Error:', error);
    res.status(500).json({ error: 'Không thể tải danh sách kết nối bạn học.' });
  }
});

// POST /api/social/friends/request/:targetUserId
router.post('/friends/request/:targetUserId', authenticateJWT, async (req: Request, res: Response): Promise<void> => {
  const targetUserId = Number(req.params.targetUserId);
  const userId = req.user!.id;
  if (!Number.isInteger(targetUserId) || targetUserId <= 0 || targetUserId === userId) {
    res.status(400).json({ error: 'Tài khoản gửi lời mời không hợp lệ.' });
    return;
  }

  try {
    const [targetRows] = await pool.query<RowDataPacket[]>(
      `SELECT u.id, u.full_name, u.is_active, r.code AS role_code,
              sp.allow_friend_requests, sp.focus_mode
       FROM users u
       INNER JOIN roles r ON r.id = u.role_id
       LEFT JOIN student_profiles sp ON sp.user_id = u.id
       WHERE u.id = ?
       LIMIT 1`,
      [targetUserId]
    );

    if (targetRows.length === 0 || !targetRows[0].is_active || targetRows[0].role_code !== 'STUDENT') {
      res.status(404).json({ error: 'Không tìm thấy tài khoản học sinh mục tiêu.' });
      return;
    }

    if (targetRows[0].allow_friend_requests === 0 || targetRows[0].allow_friend_requests === false) {
      res.status(403).json({ error: 'Học sinh này hiện đang tắt nhận lời mời kết bạn học.' });
      return;
    }

    const userA = Math.min(userId, targetUserId);
    const userB = Math.max(userId, targetUserId);

    const [existing] = await pool.query<RowDataPacket[]>(
      `SELECT id, requester_id, status FROM friendships WHERE user_a_id = ? AND user_b_id = ? LIMIT 1`,
      [userA, userB]
    );

    if (existing.length > 0) {
      const row = existing[0];
      if (row.status === 'BLOCKED') {
        res.status(403).json({ error: 'Không thể gửi lời mời kết bạn do đang có trạng thái chặn.' });
        return;
      }
      if (row.status === 'ACCEPTED') {
        res.status(200).json({ message: 'Hai bạn đã là Bạn học thân rồi!', friendship_id: row.id, status: 'ACCEPTED' });
        return;
      }
      if (row.status === 'PENDING') {
        if (Number(row.requester_id) === targetUserId) {
          // Đối phương đã gửi trước -> tự động chấp nhận luôn
          await pool.query(
            `UPDATE friendships SET status = 'ACCEPTED', updated_at = NOW() WHERE id = ?`,
            [row.id]
          );
          await pool.query(
            `INSERT IGNORE INTO study_buddy_streaks (user_a_id, user_b_id, current_streak, best_streak)
             VALUES (?, ?, 0, 0)`,
            [userA, userB]
          );
          res.status(200).json({ message: 'Hai bạn đã trở thành Bạn học thân!', friendship_id: row.id, status: 'ACCEPTED' });
          return;
        }
        res.status(200).json({ message: 'Lời mời kết bạn đang chờ phản hồi.', friendship_id: row.id, status: 'PENDING' });
        return;
      }

      // DECLINED -> gửi lại
      await pool.query(
        `UPDATE friendships SET requester_id = ?, status = 'PENDING', updated_at = NOW() WHERE id = ?`,
        [userId, row.id]
      );

      const targetFocused = await isFocusModeEnabled(targetUserId);
      await sendNotification({
        userId: targetUserId,
        type: 'SOCIAL',
        title: 'Lời mời kết bạn học mới',
        body: `${req.user!.full_name} muốn kết bạn học để cùng duy trì chuỗi ngày học và làm nhiệm vụ Tổ đội.`,
        linkUrl: '/social',
        createdBy: userId,
        silentInFocus: targetFocused,
      });

      res.status(201).json({
        message: 'Đã gửi lời mời kết bạn học.',
        friendship_id: Number(row.id),
        status: 'PENDING',
        recipient_in_focus_mode: targetFocused,
      });
      return;
    }

    const [ins] = await pool.query<ResultSetHeader>(
      `INSERT INTO friendships (user_a_id, user_b_id, requester_id, status)
       VALUES (?, ?, ?, 'PENDING')`,
      [userA, userB, userId]
    );

    const targetFocused = await isFocusModeEnabled(targetUserId);
    await sendNotification({
      userId: targetUserId,
      type: 'SOCIAL',
      title: 'Lời mời kết bạn học mới',
      body: `${req.user!.full_name} muốn kết bạn học để cùng duy trì chuỗi ngày học và làm nhiệm vụ Tổ đội.`,
      linkUrl: '/social',
      createdBy: userId,
      silentInFocus: targetFocused,
    });

    res.status(201).json({
      message: 'Đã gửi lời mời kết bạn học!',
      friendship_id: ins.insertId,
      status: 'PENDING',
      recipient_in_focus_mode: targetFocused,
    });
  } catch (error) {
    console.error('[social/friends/request] Error:', error);
    res.status(500).json({ error: 'Không thể gửi lời mời kết bạn học.' });
  }
});

// PATCH /api/social/friends/:friendshipId/respond
router.patch('/friends/:friendshipId/respond', authenticateJWT, async (req: Request, res: Response): Promise<void> => {
  const friendshipId = Number(req.params.friendshipId);
  if (!Number.isInteger(friendshipId) || friendshipId <= 0) {
    res.status(400).json({ error: 'Mã lời mời không hợp lệ.' });
    return;
  }

  const parsed = respondFriendSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Hành động không hợp lệ.' });
    return;
  }

  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, user_a_id, user_b_id, requester_id, status FROM friendships WHERE id = ? LIMIT 1`,
      [friendshipId]
    );
    if (rows.length === 0) {
      res.status(404).json({ error: 'Không tìm thấy lời mời kết bạn.' });
      return;
    }

    const fr = rows[0];
    const userId = req.user!.id;
    const isParticipant = Number(fr.user_a_id) === userId || Number(fr.user_b_id) === userId;
    if (!isParticipant || Number(fr.requester_id) === userId) {
      res.status(403).json({ error: 'Bạn không có quyền phản hồi lời mời này.' });
      return;
    }
    if (fr.status !== 'PENDING') {
      res.status(400).json({ error: 'Lời mời này đã được xử lý trước đó.' });
      return;
    }

    await pool.query(
      `UPDATE friendships SET status = ?, updated_at = NOW() WHERE id = ?`,
      [parsed.data.action, friendshipId]
    );

    if (parsed.data.action === 'ACCEPTED') {
      await pool.query(
        `INSERT IGNORE INTO study_buddy_streaks (user_a_id, user_b_id, current_streak, best_streak)
         VALUES (?, ?, 0, 0)`,
        [Number(fr.user_a_id), Number(fr.user_b_id)]
      );

      // Tự động follow 2 chiều nhẹ nhàng để dễ thấy nhau
      await pool.query(
        `INSERT IGNORE INTO user_follows (follower_id, following_id) VALUES (?, ?), (?, ?)`,
        [Number(fr.user_a_id), Number(fr.user_b_id), Number(fr.user_b_id), Number(fr.user_a_id)]
      );

      const requesterId = Number(fr.requester_id);
      const focused = await isFocusModeEnabled(requesterId);
      if (!focused) {
        await sendNotification({
          userId: requesterId,
          type: 'SOCIAL',
          title: 'Lời mời kết bạn học đã được chấp nhận!',
          body: `${req.user!.full_name} đã trở thành Bạn học thân của bạn. Hãy cùng học Pomodoro hoặc lập Tổ đội Tuần ngay nhé!`,
          linkUrl: '/social',
          createdBy: userId,
        });
      }
    }

    res.status(200).json({
      message:
        parsed.data.action === 'ACCEPTED'
          ? 'Đã chấp nhận kết bạn học!'
          : 'Đã từ chối lời mời kết bạn.',
      status: parsed.data.action,
    });
  } catch (error) {
    console.error('[social/friends/respond] Error:', error);
    res.status(500).json({ error: 'Không thể xử lý lời mời kết bạn.' });
  }
});

// DELETE /api/social/friends/:targetUserId
router.delete('/friends/:targetUserId', authenticateJWT, async (req: Request, res: Response): Promise<void> => {
  const targetUserId = Number(req.params.targetUserId);
  const userId = req.user!.id;
  if (!Number.isInteger(targetUserId) || targetUserId <= 0 || targetUserId === userId) {
    res.status(400).json({ error: 'Mã tài khoản không hợp lệ.' });
    return;
  }

  try {
    const userA = Math.min(userId, targetUserId);
    const userB = Math.max(userId, targetUserId);
    await pool.query(
      `DELETE FROM friendships WHERE user_a_id = ? AND user_b_id = ? AND status <> 'BLOCKED'`,
      [userA, userB]
    );
    res.status(200).json({ message: 'Đã hủy kết bạn học.' });
  } catch (error) {
    console.error('[social/friends] DELETE Error:', error);
    res.status(500).json({ error: 'Không thể hủy kết bạn học.' });
  }
});

// POST /api/social/users/:targetUserId/block
router.post('/users/:targetUserId/block', authenticateJWT, async (req: Request, res: Response): Promise<void> => {
  const targetUserId = Number(req.params.targetUserId);
  const userId = req.user!.id;
  if (!Number.isInteger(targetUserId) || targetUserId <= 0 || targetUserId === userId) {
    res.status(400).json({ error: 'Mã tài khoản không hợp lệ.' });
    return;
  }

  try {
    const userA = Math.min(userId, targetUserId);
    const userB = Math.max(userId, targetUserId);

    await pool.query(
      `INSERT INTO friendships (user_a_id, user_b_id, requester_id, status)
       VALUES (?, ?, ?, 'BLOCKED')
       ON DUPLICATE KEY UPDATE requester_id = VALUES(requester_id), status = 'BLOCKED', updated_at = NOW()`,
      [userA, userB, userId]
    );

    // Tự động xóa follow 2 chiều
    await pool.query(
      `DELETE FROM user_follows
       WHERE (follower_id = ? AND following_id = ?) OR (follower_id = ? AND following_id = ?)`,
      [userId, targetUserId, targetUserId, userId]
    );

    res.status(200).json({ message: 'Đã chặn người dùng này.' });
  } catch (error) {
    console.error('[social/block] POST Error:', error);
    res.status(500).json({ error: 'Không thể chặn người dùng.' });
  }
});

// DELETE /api/social/users/:targetUserId/block
router.delete('/users/:targetUserId/block', authenticateJWT, async (req: Request, res: Response): Promise<void> => {
  const targetUserId = Number(req.params.targetUserId);
  const userId = req.user!.id;
  if (!Number.isInteger(targetUserId) || targetUserId <= 0 || targetUserId === userId) {
    res.status(400).json({ error: 'Mã tài khoản không hợp lệ.' });
    return;
  }

  try {
    const userA = Math.min(userId, targetUserId);
    const userB = Math.max(userId, targetUserId);
    await pool.query(
      `DELETE FROM friendships WHERE user_a_id = ? AND user_b_id = ? AND status = 'BLOCKED' AND requester_id = ?`,
      [userA, userB, userId]
    );
    res.status(200).json({ message: 'Đã bỏ chặn người dùng.' });
  } catch (error) {
    console.error('[social/block] DELETE Error:', error);
    res.status(500).json({ error: 'Không thể bỏ chặn người dùng.' });
  }
});

// GET /api/social/coop-quests
router.get('/coop-quests', authenticateJWT, async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.id;
  try {
    const [quests] = await pool.query<RowDataPacket[]>(
      `SELECT q.id, q.creator_id, q.title, q.quest_type, q.target_value, q.current_value,
              q.reward_xp, DATE_FORMAT(q.week_start_date, '%Y-%m-%d') AS week_start_date,
              q.status, q.created_at,
              my_m.contributed_value AS my_contributed_value,
              my_m.reward_claimed AS my_reward_claimed
       FROM coop_study_quests q
       INNER JOIN coop_quest_members my_m ON my_m.quest_id = q.id AND my_m.student_id = ?
       ORDER BY FIELD(q.status, 'ACTIVE', 'COMPLETED', 'EXPIRED'), q.created_at DESC
       LIMIT 20`,
      [userId]
    );

    const questIds = quests.map((q) => Number(q.id));
    const membersByQuest = new Map<number, RowDataPacket[]>();
    if (questIds.length > 0) {
      const [memberRows] = await pool.query<RowDataPacket[]>(
        `SELECT m.quest_id, m.student_id, m.contributed_value, m.reward_claimed,
                u.full_name, sp.avatar_json, sp.grade_level
         FROM coop_quest_members m
         INNER JOIN users u ON u.id = m.student_id
         LEFT JOIN student_profiles sp ON sp.user_id = u.id
         WHERE m.quest_id IN (?)
         ORDER BY m.contributed_value DESC, m.joined_at ASC`,
        [questIds]
      );
      for (const m of memberRows) {
        const qid = Number(m.quest_id);
        if (!membersByQuest.has(qid)) membersByQuest.set(qid, []);
        membersByQuest.get(qid)!.push(m);
      }
    }

    const enriched = quests.map((q) => ({
      ...q,
      my_reward_claimed: Boolean(q.my_reward_claimed),
      progress_pct: Math.min(100, Math.round((Number(q.current_value || 0) / Math.max(1, Number(q.target_value || 1))) * 100)),
      members: membersByQuest.get(Number(q.id)) || [],
    }));

    res.status(200).json({
      week_start_date: getMondayDateString(),
      quests: enriched,
    });
  } catch (error) {
    console.error('[social/coop-quests] GET Error:', error);
    res.status(500).json({ error: 'Không thể tải danh sách Nhiệm vụ Tổ đội.' });
  }
});

// POST /api/social/coop-quests
router.post(
  '/coop-quests',
  authenticateJWT,
  requireRoles('STUDENT', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = createCoopQuestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Dữ liệu nhiệm vụ không hợp lệ.', details: parsed.error.flatten() });
      return;
    }

    const userId = req.user!.id;
    const uniqueInvitees = Array.from(new Set(parsed.data.member_ids.filter((id) => id !== userId)));
    if (uniqueInvitees.length === 0 || uniqueInvitees.length > 3) {
      res.status(400).json({ error: 'Tổ đội cần từ 1 đến 3 bạn học thân khác (tổng 2–4 thành viên).' });
      return;
    }

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      // Kiểm tra mọi thành viên được mời đều là bạn học ACCEPTED
      for (const peerId of uniqueInvitees) {
        const uA = Math.min(userId, peerId);
        const uB = Math.max(userId, peerId);
        const [fRows] = await conn.query<RowDataPacket[]>(
          `SELECT id FROM friendships WHERE user_a_id = ? AND user_b_id = ? AND status = 'ACCEPTED' LIMIT 1`,
          [uA, uB]
        );
        if (fRows.length === 0) {
          await conn.rollback();
          res.status(403).json({
            error: 'Chỉ có thể mời những người đã là Bạn học thân (ACCEPTED) vào Nhiệm vụ Tổ đội.',
          });
          return;
        }
      }

      const weekStart = getMondayDateString();
      const rewardXp =
        parsed.data.quest_type === 'POMODORO_MINUTES'
          ? 150
          : parsed.data.quest_type === 'EXAMS_HIGH_SCORE'
            ? 200
            : 160;

      const [qRes] = await conn.query<ResultSetHeader>(
        `INSERT INTO coop_study_quests
           (creator_id, title, quest_type, target_value, current_value, reward_xp, week_start_date, status)
         VALUES (?, ?, ?, ?, 0, ?, ?, 'ACTIVE')`,
        [userId, parsed.data.title, parsed.data.quest_type, parsed.data.target_value, rewardXp, weekStart]
      );
      const questId = qRes.insertId;

      const allMembers = [userId, ...uniqueInvitees];
      for (const sid of allMembers) {
        await conn.query(
          `INSERT INTO coop_quest_members (quest_id, student_id, contributed_value, reward_claimed)
           VALUES (?, ?, 0, FALSE)`,
          [questId, sid]
        );
      }

      await conn.commit();

      for (const peerId of uniqueInvitees) {
        const focused = await isFocusModeEnabled(peerId);
        if (!focused) {
          await sendNotification({
            userId: peerId,
            type: 'SOCIAL',
            title: 'Bạn được mời vào Nhiệm vụ Tổ đội Tuần!',
            body: `${req.user!.full_name} vừa tạo nhiệm vụ "${parsed.data.title}" (Thưởng +${rewardXp} XP mỗi bạn).`,
            linkUrl: '/social',
            createdBy: userId,
          });
        }
      }

      res.status(201).json({
        message: 'Đã tạo Nhiệm vụ Tổ đội Tuần thành công!',
        quest_id: questId,
        reward_xp: rewardXp,
      });
    } catch (error) {
      await conn.rollback();
      console.error('[social/coop-quests] POST Error:', error);
      res.status(500).json({ error: 'Không thể tạo Nhiệm vụ Tổ đội.' });
    } finally {
      conn.release();
    }
  }
);

// POST /api/social/coop-quests/:id/claim
router.post('/coop-quests/:id/claim', authenticateJWT, async (req: Request, res: Response): Promise<void> => {
  const questId = Number(req.params.id);
  const userId = req.user!.id;
  if (!Number.isInteger(questId) || questId <= 0) {
    res.status(400).json({ error: 'Mã nhiệm vụ không hợp lệ.' });
    return;
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT q.id, q.title, q.status, q.reward_xp, m.id AS member_row_id, m.reward_claimed
       FROM coop_study_quests q
       INNER JOIN coop_quest_members m ON m.quest_id = q.id AND m.student_id = ?
       WHERE q.id = ?
       FOR UPDATE`,
      [userId, questId]
    );

    if (rows.length === 0) {
      await conn.rollback();
      res.status(404).json({ error: 'Bạn không thuộc Nhiệm vụ Tổ đội này.' });
      return;
    }

    const row = rows[0];
    if (row.status !== 'COMPLETED') {
      await conn.rollback();
      res.status(400).json({ error: 'Nhiệm vụ Tổ đội chưa hoàn thành mục tiêu để nhận thưởng.' });
      return;
    }
    if (row.reward_claimed) {
      await conn.rollback();
      res.status(400).json({ error: 'Bạn đã nhận thưởng nhiệm vụ này rồi.' });
      return;
    }

    const rewardXp = Number(row.reward_xp || 150);
    await conn.query(
      `UPDATE coop_quest_members SET reward_claimed = TRUE WHERE id = ?`,
      [Number(row.member_row_id)]
    );
    await conn.query(
      `UPDATE student_profiles SET xp_points = xp_points + ? WHERE user_id = ?`,
      [rewardXp, userId]
    );

    await conn.commit();

    res.status(200).json({
      message: `Chúc mừng! Bạn đã nhận thưởng +${rewardXp} XP từ Nhiệm vụ Tổ đội.`,
      reward_xp: rewardXp,
    });
  } catch (error) {
    await conn.rollback();
    console.error('[social/coop-quests/claim] Error:', error);
    res.status(500).json({ error: 'Không thể nhận thưởng nhiệm vụ.' });
  } finally {
    conn.release();
  }
});

// POST /api/social/invite-activity
router.post('/invite-activity', authenticateJWT, async (req: Request, res: Response): Promise<void> => {
  const parsed = inviteActivitySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Thông tin lời mời không hợp lệ.' });
    return;
  }

  const userId = req.user!.id;
  const { target_user_id, activity_type, room_code, title } = parsed.data;
  if (target_user_id === userId) {
    res.status(400).json({ error: 'Không thể tự mời chính mình.' });
    return;
  }

  try {
    const blockState = await isPairBlocked(userId, target_user_id);
    if (blockState.blocked) {
      res.status(403).json({ error: 'Không thể gửi lời mời cho tài khoản này.' });
      return;
    }

    const focused = await isFocusModeEnabled(target_user_id);

    const isPomodoro = activity_type === 'POMODORO_ROOM';
    const linkUrl = isPomodoro
      ? `/social/room/${encodeURIComponent(room_code)}`
      : `/arena/${encodeURIComponent(room_code)}`;

    await sendNotification({
      userId: target_user_id,
      type: 'SOCIAL',
      title: isPomodoro ? 'Lời mời vào Phòng Pomodoro' : 'Lời mời vào Đấu trường Quiz',
      body: `${req.user!.full_name} rủ bạn tham gia ${title ? `"${title}"` : isPomodoro ? `phòng Pomodoro ${room_code}` : `Đấu trường ${room_code}`} để cùng nhận +25% Bonus XP Đồng đội!`,
      linkUrl,
      createdBy: userId,
      silentInFocus: focused,
    });

    res.status(200).json({
      sent: true,
      focus_mode: focused,
      recipient_in_focus_mode: focused,
      silent_in_focus: focused,
      message: focused
        ? 'Bạn học đang bật Chế độ Tập trung — lời mời đã được lưu im lặng trong hộp thư thông báo để bạn ấy xem sau.'
        : 'Đã gửi lời mời học chung thành công!',
    });
  } catch (error) {
    console.error('[social/invite-activity] Error:', error);
    res.status(500).json({ error: 'Không thể gửi lời mời.' });
  }
});

export default router;
