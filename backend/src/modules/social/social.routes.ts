import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import { authenticateJWT } from '../../middleware/auth';
import { awardStudentXpAndStreak } from '../../utils/studentStats';
import {
  advanceCoopQuests,
  applyCoopBonusXp,
  getAcceptedFriendIds,
  recordBuddyStudyFromPomodoro,
} from '../../utils/coopRewards';
import { canViewPrivacyLevel, parsePrivacySettings } from '../../utils/privacy';

const router = Router();

const matchSchema = z.object({
  subject_grade_id: z.coerce.number().int().positive().optional(),
  grade_level: z.coerce.number().int().min(6).max(12).optional(),
  limit: z.coerce.number().int().min(1).max(20).optional().default(5),
});

const createRoomSchema = z.object({
  title: z.string().trim().min(3).max(200),
  room_type: z.enum(['MATCH_1_1', 'GROUP_FRIENDS', 'CLUSTER_1_N']).default('GROUP_FRIENDS'),
  subject_grade_id: z.coerce.number().int().positive().optional().nullable(),
  pomodoro_work_min: z.coerce.number().int().min(5).max(90).default(25),
  pomodoro_break_min: z.coerce.number().int().min(1).max(30).default(5),
  max_members: z.coerce.number().int().min(2).max(12).default(6),
});

const checklistSchema = z.object({
  checklist: z
    .array(
      z.object({
        task: z.string().trim().min(1).max(200),
        done: z.boolean(),
      })
    )
    .optional(),
  peer_verify_user_id: z.coerce.number().int().positive().optional(),
  focused_minutes_delta: z.coerce.number().int().min(0).max(180).optional().default(0),
});

function generateStudyRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i += 1) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `POMO-${suffix}`;
}

// POST /api/social/match
router.post('/match', authenticateJWT, async (req: Request, res: Response): Promise<void> => {
  const parsed = matchSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Tham số ghép cặp bạn học không hợp lệ.' });
    return;
  }

  try {
    const userId = req.user!.id;

    // Lấy thông tin khối lớp & chẩn đoán 3 trục lỗi gần nhất của người dùng hiện tại
    const [myProfileRows] = await pool.query<RowDataPacket[]>(
      `SELECT grade_level, target_exam, xp_points FROM student_profiles WHERE user_id = ? LIMIT 1`,
      [userId]
    );
    const myGrade = parsed.data.grade_level ?? Number(myProfileRows[0]?.grade_level || 10);
    const myTargetExam = myProfileRows[0]?.target_exam ? String(myProfileRows[0].target_exam) : 'FINAL';

    const [myDiagRows] = await pool.query<RowDataPacket[]>(
      `SELECT concept_gap_pct, operation_gap_pct, comprehension_gap_pct, subject_grade_id
       FROM ai_diagnoses
       WHERE student_id = ?
       ORDER BY created_at DESC
       LIMIT 1`,
      [userId]
    );
    const myDiag = myDiagRows[0] || {
      concept_gap_pct: 33,
      operation_gap_pct: 34,
      comprehension_gap_pct: 33,
      subject_grade_id: parsed.data.subject_grade_id ?? null,
    };

    // Tìm các bạn học khác có hồ sơ student_profiles (kèm thông tin Trường / Tỉnh-Thành phố & Quyền riêng tư)
    const [candidates] = await pool.query<RowDataPacket[]>(
      `SELECT u.id, u.full_name, u.school_name, u.province_id, p.name AS province_name,
              u.school_id, sch.name AS official_school_name, u.enrollment_mode, u.school_verify_status,
              sp.grade_level, sp.target_exam, sp.xp_points, sp.streak_days, sp.avatar_json,
              sp.class_name, sp.privacy_settings_json,
              (SELECT d.concept_gap_pct FROM ai_diagnoses d WHERE d.student_id = u.id ORDER BY d.created_at DESC LIMIT 1) AS concept_gap_pct,
              (SELECT d.operation_gap_pct FROM ai_diagnoses d WHERE d.student_id = u.id ORDER BY d.created_at DESC LIMIT 1) AS operation_gap_pct,
              (SELECT d.comprehension_gap_pct FROM ai_diagnoses d WHERE d.student_id = u.id ORDER BY d.created_at DESC LIMIT 1) AS comprehension_gap_pct,
              (SELECT d.subject_grade_id FROM ai_diagnoses d WHERE d.student_id = u.id ORDER BY d.created_at DESC LIMIT 1) AS diag_subject_grade_id
       FROM users u
       INNER JOIN student_profiles sp ON sp.user_id = u.id
       LEFT JOIN provinces p ON p.id = u.province_id
       LEFT JOIN schools sch ON sch.id = u.school_id
       WHERE u.id <> ? AND u.is_active = TRUE`,
      [userId]
    );

    const myC = Number(myDiag.concept_gap_pct ?? 33);
    const myO = Number(myDiag.operation_gap_pct ?? 34);
    const myR = Number(myDiag.comprehension_gap_pct ?? 33);

    const viewerObj = {
      id: userId,
      role: req.user!.role,
      enrollment_mode: req.user!.enrollment_mode,
      school_id: req.user!.school_id,
      school_verify_status: req.user!.school_verify_status,
    };

    const visibleCandidates = candidates.filter((c) => {
      const mode = String(c.enrollment_mode || 'INDEPENDENT');
      const priv = parsePrivacySettings(c.privacy_settings_json, mode);
      return canViewPrivacyLevel(
        priv.identity,
        {
          id: Number(c.id),
          enrollment_mode: mode,
          school_id: c.school_id !== null ? Number(c.school_id) : null,
          school_verify_status: String(c.school_verify_status || 'UNVERIFIED'),
        },
        viewerObj
      );
    });

    const scored = visibleCandidates.map((c) => {
      const peerGrade = Number(c.grade_level || 10);
      const gradeDiff = Math.abs(peerGrade - myGrade);
      // Điểm khối lớp (tối đa 40 điểm)
      const gradeScore = gradeDiff === 0 ? 40 : gradeDiff === 1 ? 26 : Math.max(8, 26 - gradeDiff * 8);

      // Điểm môn học / mục tiêu thi (tối đa 25 điểm)
      let subjectGoalScore = 12;
      if (parsed.data.subject_grade_id && Number(c.diag_subject_grade_id) === parsed.data.subject_grade_id) {
        subjectGoalScore += 8;
      }
      if (String(c.target_exam) === myTargetExam) {
        subjectGoalScore += 5;
      }
      subjectGoalScore = Math.min(25, subjectGoalScore);

      // Điểm bù trừ 3 trục lỗ hổng (tối đa 35 điểm)
      const peerC = c.concept_gap_pct !== null ? Number(c.concept_gap_pct) : 25;
      const peerO = c.operation_gap_pct !== null ? Number(c.operation_gap_pct) : 45;
      const peerR = c.comprehension_gap_pct !== null ? Number(c.comprehension_gap_pct) : 30;

      const complementarityRaw =
        Math.abs(myC - peerC) + Math.abs(myO - peerO) + Math.abs(myR - peerR);
      const complementarityScore = Math.min(35, Math.round(18 + (complementarityRaw / 120) * 17));

      const sameSchool = Boolean(
        req.user!.enrollment_mode === 'SCHOOL' &&
          req.user!.school_id &&
          String(c.enrollment_mode) === 'SCHOOL' &&
          String(c.school_verify_status) === 'VERIFIED' &&
          c.school_id &&
          Number(c.school_id) === Number(req.user!.school_id)
      );
      const sameProvince = Boolean(
        req.user!.province_id &&
          c.province_id &&
          Number(c.province_id) === Number(req.user!.province_id)
      );

      const localityBonus = sameSchool ? 6 : sameProvince ? 3 : 0;
      const compatibilityPct = Math.min(
        99,
        gradeScore + subjectGoalScore + complementarityScore + localityBonus
      );

      const isVerifiedSchool =
        String(c.enrollment_mode) === 'SCHOOL' && String(c.school_verify_status) === 'VERIFIED';
      const displayAffiliation = isVerifiedSchool
        ? `${c.official_school_name || c.school_name || 'Trường học'}${c.class_name ? ` • Lớp ${c.class_name}` : ''}`
        : `Học sinh tự do${c.province_name ? ` • ${c.province_name}` : ''}`;

      const notePrefix = sameSchool
        ? 'Cùng trường với bạn · '
        : sameProvince
          ? `Cùng ${c.province_name || 'Thành phố'} · `
          : '';

      const note =
        gradeDiff === 0
          ? `${notePrefix}Cùng khối lớp ${peerGrade}, bù trừ tốt giữa 3 trục Khái niệm (${peerC}%) – Thao tác (${peerO}%) – Đọc hiểu (${peerR}%).`
          : `${notePrefix}Chênh ${gradeDiff} khối lớp, có thể hỗ trợ chéo phần bài tập nền tảng.`;

      return {
        user_id: Number(c.id),
        full_name: String(c.full_name),
        school_name: displayAffiliation,
        enrollment_mode: isVerifiedSchool ? 'SCHOOL' : 'INDEPENDENT',
        same_school: sameSchool,
        same_province: sameProvince,
        priority_tier: sameSchool ? 2 : sameProvince ? 1 : 0,
        grade_level: peerGrade,
        target_exam: String(c.target_exam),
        xp_points: Number(c.xp_points || 0),
        streak_days: Number(c.streak_days || 0),
        avatar_json: c.avatar_json || null,
        compatibility_pct: compatibilityPct,
        gap_profile: {
          concept_gap_pct: peerC,
          operation_gap_pct: peerO,
          comprehension_gap_pct: peerR,
        },
        complementarity_note: note,
      };
    });

    // Ưu tiên bạn cùng trường trước -> bạn cùng Thành phố & cùng khối -> độ tương hợp cao nhất
    scored.sort(
      (a, b) =>
        b.priority_tier - a.priority_tier ||
        b.compatibility_pct - a.compatibility_pct
    );

    res.status(200).json({
      my_grade_level: myGrade,
      my_gap_profile: {
        concept_gap_pct: myC,
        operation_gap_pct: myO,
        comprehension_gap_pct: myR,
      },
      matches: scored.slice(0, parsed.data.limit),
    });
  } catch (error) {
    console.error('[social/match] Error:', error);
    res.status(500).json({ error: 'Không thể chạy thuật toán ghép cặp bạn học.' });
  }
});

// GET /api/social/rooms
router.get('/rooms', authenticateJWT, async (_req: Request, res: Response): Promise<void> => {
  try {
    const [rooms] = await pool.query<RowDataPacket[]>(
      `SELECT sr.id, sr.host_id, sr.subject_grade_id, sr.room_code, sr.title, sr.room_type,
              sr.pomodoro_work_min, sr.pomodoro_break_min, sr.max_members, sr.status, sr.created_at,
              u.full_name AS host_name,
              sg.subject_name, sg.grade_level,
              (SELECT COUNT(*) FROM study_room_members m WHERE m.room_id = sr.id) AS member_count
       FROM study_rooms sr
       INNER JOIN users u ON u.id = sr.host_id
       LEFT JOIN subjects_grades sg ON sg.id = sr.subject_grade_id
       WHERE sr.status = 'ACTIVE'
       ORDER BY sr.created_at DESC`
    );

    const [members] = await pool.query<RowDataPacket[]>(
      `SELECT m.room_id, m.user_id, m.checklist_json, m.peer_verified_count, m.focused_minutes,
              u.full_name, sp.avatar_json
       FROM study_room_members m
       INNER JOIN users u ON u.id = m.user_id
       LEFT JOIN student_profiles sp ON sp.user_id = u.id`
    );

    const membersByRoom = new Map<number, RowDataPacket[]>();
    for (const m of members) {
      const rId = Number(m.room_id);
      if (!membersByRoom.has(rId)) membersByRoom.set(rId, []);
      membersByRoom.get(rId)!.push(m);
    }

    const enriched = rooms.map((r) => ({
      ...r,
      members: membersByRoom.get(Number(r.id)) || [],
    }));

    res.status(200).json({ rooms: enriched });
  } catch (error) {
    console.error('[social/rooms] GET Error:', error);
    res.status(500).json({ error: 'Không thể tải danh sách phòng học Pomodoro.' });
  }
});

// GET /api/social/rooms/:code — Lấy chi tiết phòng học theo room_code hoặc id
router.get('/rooms/:code', authenticateJWT, async (req: Request, res: Response): Promise<void> => {
  const codeOrId = String(req.params.code || '').trim();
  if (!codeOrId) {
    res.status(400).json({ error: 'Mã phòng không hợp lệ.' });
    return;
  }

  try {
    const isNumeric = /^\d+$/.test(codeOrId);
    const [rooms] = await pool.query<RowDataPacket[]>(
      `SELECT sr.id, sr.host_id, sr.subject_grade_id, sr.room_code, sr.title, sr.room_type,
              sr.pomodoro_work_min, sr.pomodoro_break_min, sr.max_members, sr.status, sr.created_at,
              u.full_name AS host_name, sg.subject_name, sg.grade_level
       FROM study_rooms sr
       INNER JOIN users u ON u.id = sr.host_id
       LEFT JOIN subjects_grades sg ON sg.id = sr.subject_grade_id
       WHERE ${isNumeric ? 'sr.id = ?' : 'UPPER(sr.room_code) = UPPER(?)'}
       LIMIT 1`,
      [isNumeric ? Number(codeOrId) : codeOrId]
    );

    if (rooms.length === 0) {
      res.status(404).json({ error: `Không tìm thấy phòng học "${codeOrId}".` });
      return;
    }

    const room = rooms[0];
    const [members] = await pool.query<RowDataPacket[]>(
      `SELECT m.room_id, m.user_id, m.checklist_json, m.peer_verified_count, m.focused_minutes,
              u.full_name, sp.avatar_json
       FROM study_room_members m
       INNER JOIN users u ON u.id = m.user_id
       LEFT JOIN student_profiles sp ON sp.user_id = u.id
       WHERE m.room_id = ?`,
      [room.id]
    );

    res.status(200).json({ room: { ...room, members } });
  } catch (error) {
    console.error('[social/rooms/:code] Error:', error);
    res.status(500).json({ error: 'Không thể tải thông tin phòng học.' });
  }
});

// POST /api/social/rooms
router.post('/rooms', authenticateJWT, async (req: Request, res: Response): Promise<void> => {
  const parsed = createRoomSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Thông tin tạo phòng học không hợp lệ.',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  const d = parsed.data;
  const maxMembers = d.room_type === 'MATCH_1_1' ? 2 : d.max_members;
  const roomCode = generateStudyRoomCode();

  try {
    const [resRoom] = await pool.query<ResultSetHeader>(
      `INSERT INTO study_rooms
        (host_id, subject_grade_id, room_code, title, room_type, pomodoro_work_min, pomodoro_break_min, max_members, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`,
      [
        req.user!.id,
        d.subject_grade_id ?? null,
        roomCode,
        d.title,
        d.room_type,
        d.pomodoro_work_min,
        d.pomodoro_break_min,
        maxMembers,
      ]
    );

    const roomId = resRoom.insertId;
    await pool.query(
      `INSERT INTO study_room_members (room_id, user_id, checklist_json, peer_verified_count, focused_minutes)
       VALUES (?, ?, ?, 0, 0)`,
      [roomId, req.user!.id, JSON.stringify([{ task: 'Hoàn thành 1 phiên Pomodoro 25 phút', done: false }])]
    );

    res.status(201).json({
      message: 'Đã tạo phòng học Pomodoro thành công!',
      room: {
        id: roomId,
        room_code: roomCode,
        title: d.title,
        room_type: d.room_type,
        pomodoro_work_min: d.pomodoro_work_min,
        pomodoro_break_min: d.pomodoro_break_min,
        max_members: maxMembers,
        status: 'ACTIVE',
      },
    });
  } catch (error) {
    console.error('[social/rooms] POST Error:', error);
    res.status(500).json({ error: 'Không thể tạo phòng học Pomodoro.' });
  }
});

// PATCH /api/social/rooms/:id/checklist
router.patch(
  '/rooms/:id/checklist',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const roomId = Number(req.params.id);
    if (!Number.isInteger(roomId) || roomId <= 0) {
      res.status(400).json({ error: 'Mã phòng học không hợp lệ.' });
      return;
    }

    const parsed = checklistSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Dữ liệu checklist không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    try {
      const [roomRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, max_members, status FROM study_rooms WHERE id = ? LIMIT 1`,
        [roomId]
      );
      if (roomRows.length === 0 || roomRows[0].status !== 'ACTIVE') {
        res.status(404).json({ error: 'Phòng học không tồn tại hoặc đã đóng.' });
        return;
      }

      // Đảm bảo người dùng đã là thành viên trong phòng
      await pool.query(
        `INSERT IGNORE INTO study_room_members (room_id, user_id, checklist_json, peer_verified_count, focused_minutes)
         VALUES (?, ?, '[]', 0, 0)`,
        [roomId, req.user!.id]
      );

      if (parsed.data.checklist) {
        await pool.query(
          `UPDATE study_room_members
           SET checklist_json = ?, focused_minutes = focused_minutes + ?
           WHERE room_id = ? AND user_id = ?`,
          [
            JSON.stringify(parsed.data.checklist),
            parsed.data.focused_minutes_delta,
            roomId,
            req.user!.id,
          ]
        );
      } else if (parsed.data.focused_minutes_delta > 0) {
        await pool.query(
          `UPDATE study_room_members
           SET focused_minutes = focused_minutes + ?
           WHERE room_id = ? AND user_id = ?`,
          [parsed.data.focused_minutes_delta, roomId, req.user!.id]
        );
      }

      let peerVerifiedUserId: number | null = null;
      if (
        parsed.data.peer_verify_user_id &&
        parsed.data.peer_verify_user_id !== req.user!.id
      ) {
        const [peerRes] = await pool.query<ResultSetHeader>(
          `UPDATE study_room_members
           SET peer_verified_count = peer_verified_count + 1
           WHERE room_id = ? AND user_id = ?`,
          [roomId, parsed.data.peer_verify_user_id]
        );
        if (peerRes.affectedRows > 0) {
          peerVerifiedUserId = parsed.data.peer_verify_user_id;
          await awardStudentXpAndStreak(peerVerifiedUserId, 15);
        }
      }

      const [updatedMembers] = await pool.query<RowDataPacket[]>(
        `SELECT m.user_id, u.full_name, m.checklist_json, m.peer_verified_count, m.focused_minutes
         FROM study_room_members m
         INNER JOIN users u ON u.id = m.user_id
         WHERE m.room_id = ?`,
        [roomId]
      );

      res.status(200).json({
        message: 'Đã cập nhật checklist và xác nhận chéo trong phòng học!',
        room_id: roomId,
        peer_verified_user_id: peerVerifiedUserId,
        members: updatedMembers,
      });
    } catch (error) {
      console.error('[social/rooms/:id/checklist] Error:', error);
      res.status(500).json({ error: 'Không thể cập nhật checklist phòng học.' });
    }
  }
);

// POST /api/social/rooms/:id/focus-log — Ghi nhận phút tập trung Pomodoro thật & cập nhật Streak/XP
router.post(
  '/rooms/:id/focus-log',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const roomIdOrCode = String(req.params.id || '').trim();
    const minutes = Math.min(180, Math.max(1, Math.round(Number(req.body?.minutes || 0))));
    if (!roomIdOrCode || minutes <= 0) {
      res.status(400).json({ error: 'Số phút tập trung không hợp lệ.' });
      return;
    }

    try {
      const isNumeric = /^\d+$/.test(roomIdOrCode);
      const [roomRows] = await pool.query<RowDataPacket[]>(
        `SELECT id FROM study_rooms WHERE ${isNumeric ? 'id = ?' : 'UPPER(room_code) = UPPER(?)'} LIMIT 1`,
        [isNumeric ? Number(roomIdOrCode) : roomIdOrCode]
      );

      let totalFocusedMinutes = minutes;
      let roomMemberIds: number[] = [];
      let myPeerVerifiedCount = 0;

      if (roomRows.length > 0) {
        const roomId = Number(roomRows[0].id);
        await pool.query(
          `INSERT INTO study_room_members (room_id, user_id, checklist_json, peer_verified_count, focused_minutes)
           VALUES (?, ?, '[]', 0, ?)
           ON DUPLICATE KEY UPDATE focused_minutes = focused_minutes + VALUES(focused_minutes)`,
          [roomId, req.user!.id, minutes]
        );
        const [mRows] = await pool.query<RowDataPacket[]>(
          `SELECT user_id, focused_minutes, peer_verified_count FROM study_room_members WHERE room_id = ?`,
          [roomId]
        );
        roomMemberIds = mRows.map((m) => Number(m.user_id));
        const mine = mRows.find((m) => Number(m.user_id) === req.user!.id);
        totalFocusedMinutes = Number(mine?.focused_minutes || minutes);
        myPeerVerifiedCount = Number(mine?.peer_verified_count || 0);
      }

      const xpEarned = Math.min(60, Math.max(10, Math.round(minutes * 1.2)));
      const stats = await awardStudentXpAndStreak(req.user!.id, xpEarned);

      // Engine Đồng đội & Chống cày ảo:
      // 1) Bonus +25% XP Đồng đội (tối đa 3 lần/ngày) khi hoàn thành >= 25 phút cùng >= 1 bạn học thân (tổng >= 2 bạn) & có tick xác nhận chéo
      let coopBonus: { awarded: boolean; bonus_xp: number; count_today: number; max_per_day: number } | null = null;
      if (minutes >= 25 && myPeerVerifiedCount >= 1 && roomMemberIds.length >= 2) {
        const friendIds = new Set(await getAcceptedFriendIds(req.user!.id));
        const hasAcceptedFriend = roomMemberIds.some((id) => id !== req.user!.id && friendIds.has(id));
        if (hasAcceptedFriend) {
          coopBonus = await applyCoopBonusXp(req.user!.id, xpEarned);
        }
      }

      // 2) Chuỗi ngày cùng học thực chất (Buddy Streak) & Nhiệm vụ Tổ đội Tuần
      const buddyStreak = await recordBuddyStudyFromPomodoro(req.user!.id, roomMemberIds, minutes);
      await advanceCoopQuests(req.user!.id, 'POMODORO_MINUTES', minutes);

      const finalXpEarned = xpEarned + (coopBonus?.awarded ? coopBonus.bonus_xp : 0);

      res.status(200).json({
        message: coopBonus?.awarded
          ? `Đã lưu ${minutes} phút tập trung Pomodoro (+${xpEarned} XP & +${coopBonus.bonus_xp} Bonus XP Đồng đội)!`
          : `Đã lưu ${minutes} phút tập trung Pomodoro (+${xpEarned} XP)!`,
        minutes_added: minutes,
        total_focused_minutes: totalFocusedMinutes,
        xp_earned: finalXpEarned,
        xp_points: stats?.xp_points !== undefined ? stats.xp_points + (coopBonus?.awarded ? coopBonus.bonus_xp : 0) : null,
        streak_days: stats?.streak_days ?? null,
        coop_bonus: coopBonus,
        buddy_streak: buddyStreak,
      });
    } catch (error) {
      console.error('[social/rooms/:id/focus-log] Error:', error);
      res.status(500).json({ error: 'Không thể lưu phút tập trung lúc này.' });
    }
  }
);

export default router;
