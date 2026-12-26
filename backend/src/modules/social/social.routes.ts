import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import { authenticateJWT, writeAuditLog } from '../../middleware/auth';
import { awardStudentXpAndStreak } from '../../utils/studentStats';
import {
  advanceCoopQuests,
  applyCoopBonusXp,
  getAcceptedFriendIds,
  isFocusModeEnabled,
  recordBuddyStudyFromPomodoro,
} from '../../utils/coopRewards';
import { canViewPrivacyLevel, parsePrivacySettings } from '../../utils/privacy';
import { sendNotification } from '../../utils/notify';
import {
  generateAnonymousAlias,
  generateSixCharRoomCode,
  RawRoomMemberRow,
  serializeRoomMemberForViewer,
} from '../../utils/studyRoomHelpers';
import { BUILTIN_FLASHCARD_DECKS } from '../realtime/roomGames';
import {
  closeStudyRoomRealtime,
  emitLobbyRoomsChanged,
  forceKickStudyRoomMember,
  getLiveRoomMemberCount,
  getLiveRoomUserIds,
  getLiveUnloggedPomodoroMinutes,
  migrateStudyRoomCodeRealtime,
  syncStudyRoomHost,
  syncStudyRoomSettings,
} from '../realtime/socket';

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
  visibility: z.enum(['PUBLIC', 'FRIENDS_SCHOOL', 'PRIVATE']).default('PUBLIC'),
  room_password: z.string().trim().max(64).optional().nullable(),
  max_members: z.coerce.number().int().min(2).max(12).default(8),
  max_media_slots: z.coerce.number().int().min(2).max(6).default(6),
  room_mode: z.enum(['STRICT_FOCUS', 'OPEN_DISCUSSION']).default('STRICT_FOCUS'),
  allow_camera: z.boolean().default(true),
  allow_mic: z.boolean().default(true),
  allow_anonymous: z.boolean().default(true),
  auto_mute_in_focus: z.boolean().default(true),
  allow_break_games: z.boolean().default(true),
  require_host_approval: z.boolean().optional().default(false),
});

const joinRoomSchema = z.object({
  room_password: z.string().trim().max(64).optional().nullable(),
  join_anonymous: z.boolean().optional().default(false),
  invite_token: z.string().trim().max(64).optional().nullable(),
});

const coerceBooleanField = z.preprocess((val) => {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val === 'string') {
    const low = val.trim().toLowerCase();
    if (low === 'true' || low === '1') return true;
    if (low === 'false' || low === '0') return false;
  }
  return val;
}, z.boolean());

const updateRoomSettingsSchema = z.object({
  is_locked: coerceBooleanField.optional(),
  isLocked: coerceBooleanField.optional(),
  require_host_approval: coerceBooleanField.optional(),
  requireHostApproval: coerceBooleanField.optional(),
  max_members: z.coerce.number().int().min(1).max(20).optional(),
  maxMembers: z.coerce.number().int().min(1).max(20).optional(),
  max_media_slots: z.coerce.number().int().min(2).max(6).optional(),
  maxMediaSlots: z.coerce.number().int().min(2).max(6).optional(),
  room_mode: z.enum(['STRICT_FOCUS', 'OPEN_DISCUSSION']).optional(),
  roomMode: z.enum(['STRICT_FOCUS', 'OPEN_DISCUSSION']).optional(),
  allow_camera: coerceBooleanField.optional(),
  allowCamera: coerceBooleanField.optional(),
  allow_mic: coerceBooleanField.optional(),
  allowMic: coerceBooleanField.optional(),
  allow_anonymous: coerceBooleanField.optional(),
  allowAnonymous: coerceBooleanField.optional(),
  auto_mute_in_focus: coerceBooleanField.optional(),
  autoMuteInFocus: coerceBooleanField.optional(),
  allow_break_games: coerceBooleanField.optional(),
  allowBreakGames: coerceBooleanField.optional(),
});

const inviteBuddySchema = z.object({
  invitee_id: z.coerce.number().int().positive(),
});

const kickMemberSchema = z.object({
  target_member_id: z.coerce.number().int().positive(),
  ban_from_room: z.boolean().optional().default(false),
  reason: z.string().trim().max(200).optional().default('Chủ phòng mời rời khỏi phòng học.'),
});

const transferHostSchema = z
  .object({
    target_member_id: z.coerce.number().int().positive().optional(),
    target_user_id: z.coerce.number().int().positive().optional(),
    targetMemberId: z.coerce.number().int().positive().optional(),
    targetUserId: z.coerce.number().int().positive().optional(),
  })
  .refine(
    (d) =>
      Boolean(d.target_member_id || d.target_user_id || d.targetMemberId || d.targetUserId),
    { message: 'Thiếu mã thành viên nhận quyền Chủ phòng.' }
  );

const reportMemberSchema = z.object({
  target_member_id: z.coerce.number().int().positive(),
  reason: z.string().trim().min(3).max(240),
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
  peer_verify_member_id: z.coerce.number().int().positive().optional(),
  focused_minutes_delta: z.coerce.number().int().min(0).max(180).optional().default(0),
});

async function generateUniqueRoomCode(): Promise<string> {
  for (let i = 0; i < 12; i += 1) {
    const candidate = generateSixCharRoomCode();
    const [existing] = await pool.query<RowDataPacket[]>(
      `SELECT id FROM study_rooms WHERE room_code = ? LIMIT 1`,
      [candidate]
    );
    if (existing.length === 0) return candidate;
  }
  return `${generateSixCharRoomCode()}${Math.floor(Math.random() * 9)}`;
}

async function findRoomByCodeOrId(codeOrId: string): Promise<RowDataPacket | null> {
  const clean = codeOrId.trim();
  if (!clean) return null;
  const isNumeric = /^\d+$/.test(clean);
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT sr.*, u.full_name AS host_name,
            u.school_id AS host_school_id, u.enrollment_mode AS host_enrollment_mode,
            u.school_verify_status AS host_school_verify_status,
            sg.subject_name, sg.grade_level
     FROM study_rooms sr
     INNER JOIN users u ON u.id = sr.host_id
     LEFT JOIN subjects_grades sg ON sg.id = sr.subject_grade_id
     WHERE ${isNumeric ? 'sr.id = ?' : 'UPPER(sr.room_code) = UPPER(?)'}
     LIMIT 1`,
    [isNumeric ? Number(clean) : clean]
  );
  return rows[0] || null;
}

async function canAccessFriendsSchoolRoom(
  viewer: NonNullable<Request['user']>,
  room: RowDataPacket
): Promise<boolean> {
  const hostId = Number(room.host_id);
  if (viewer.id === hostId || viewer.role === 'SUPER_ADMIN') return true;

  // Bạn cùng trường đã xác thực
  const sameVerifiedSchool = Boolean(
    viewer.enrollment_mode === 'SCHOOL' &&
      viewer.school_verify_status === 'VERIFIED' &&
      viewer.school_id &&
      String(room.host_enrollment_mode) === 'SCHOOL' &&
      String(room.host_school_verify_status) === 'VERIFIED' &&
      room.host_school_id &&
      Number(viewer.school_id) === Number(room.host_school_id)
  );
  if (sameVerifiedSchool) return true;

  // Bạn học thân (ACCEPTED trong friendships)
  const friendIds = await getAcceptedFriendIds(viewer.id);
  return friendIds.includes(hostId);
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

// GET /api/social/rooms — Danh sách phòng ACTIVE (mặc định tàng hình PRIVATE; ?scope=my_private trả phòng riêng tư của chính user)
router.get('/rooms', authenticateJWT, async (req: Request, res: Response): Promise<void> => {
  try {
    const viewer = req.user!;
    const scope = String(req.query.scope || '').trim().toLowerCase();
    const friendIds = new Set(await getAcceptedFriendIds(viewer.id));

    let rooms: RowDataPacket[] = [];
    if (scope === 'my_private') {
      const [privRows] = await pool.query<RowDataPacket[]>(
        `SELECT sr.id, sr.host_id, sr.subject_grade_id, sr.room_code, sr.title, sr.room_type,
                sr.visibility, sr.room_password_hash, sr.pomodoro_work_min, sr.pomodoro_break_min,
                sr.max_members, sr.max_media_slots, sr.room_mode,
                sr.allow_camera, sr.allow_mic, sr.allow_anonymous,
                sr.auto_mute_in_focus, sr.allow_break_games, sr.is_locked,
                sr.require_host_approval, sr.invite_version,
                sr.status, sr.created_at,
                u.full_name AS host_name,
                u.school_id AS host_school_id,
                u.enrollment_mode AS host_enrollment_mode,
                u.school_verify_status AS host_school_verify_status,
                sg.subject_name, sg.grade_level,
                (SELECT COUNT(*) FROM study_room_members m
                 WHERE m.room_id = sr.id AND m.is_banned = FALSE AND m.kicked_at IS NULL) AS active_member_count
         FROM study_rooms sr
         INNER JOIN users u ON u.id = sr.host_id
         LEFT JOIN subjects_grades sg ON sg.id = sr.subject_grade_id
         WHERE sr.status = 'ACTIVE'
           AND sr.visibility = 'PRIVATE'
           AND (
             sr.host_id = ?
             OR EXISTS (
               SELECT 1 FROM study_room_members m2
               WHERE m2.room_id = sr.id AND m2.user_id = ? AND m2.is_banned = FALSE AND m2.kicked_at IS NULL
             )
             OR EXISTS (
               SELECT 1 FROM study_room_invites inv
               WHERE inv.room_id = sr.id AND inv.invitee_id = ? AND inv.status IN ('PENDING','ACCEPTED') AND inv.expires_at > NOW()
             )
           )
         ORDER BY sr.created_at DESC`,
        [viewer.id, viewer.id, viewer.id]
      );
      rooms = privRows;
    } else {
      const [pubRows] = await pool.query<RowDataPacket[]>(
        `SELECT sr.id, sr.host_id, sr.subject_grade_id, sr.room_code, sr.title, sr.room_type,
                sr.visibility, sr.room_password_hash, sr.pomodoro_work_min, sr.pomodoro_break_min,
                sr.max_members, sr.max_media_slots, sr.room_mode,
                sr.allow_camera, sr.allow_mic, sr.allow_anonymous,
                sr.auto_mute_in_focus, sr.allow_break_games, sr.is_locked,
                sr.require_host_approval, sr.invite_version,
                sr.status, sr.created_at,
                u.full_name AS host_name,
                u.school_id AS host_school_id,
                u.enrollment_mode AS host_enrollment_mode,
                u.school_verify_status AS host_school_verify_status,
                sg.subject_name, sg.grade_level,
                (SELECT COUNT(*) FROM study_room_members m
                 WHERE m.room_id = sr.id AND m.is_banned = FALSE AND m.kicked_at IS NULL) AS active_member_count
         FROM study_rooms sr
         INNER JOIN users u ON u.id = sr.host_id
         LEFT JOIN subjects_grades sg ON sg.id = sr.subject_grade_id
         WHERE sr.status = 'ACTIVE'
           AND COALESCE(sr.visibility, 'PUBLIC') <> 'PRIVATE'
         ORDER BY sr.created_at DESC`
      );
      rooms = pubRows;
    }

    const visibleRooms =
      scope === 'my_private'
        ? rooms
        : rooms.filter((r) => {
            const vis = String(r.visibility || 'PUBLIC');
            if (vis === 'PUBLIC') return true;
            if (vis === 'FRIENDS_SCHOOL') {
              const hostId = Number(r.host_id);
              if (viewer.id === hostId || viewer.role === 'SUPER_ADMIN') return true;
              if (friendIds.has(hostId)) return true;
              const sameSchool = Boolean(
                viewer.enrollment_mode === 'SCHOOL' &&
                  viewer.school_verify_status === 'VERIFIED' &&
                  viewer.school_id &&
                  String(r.host_enrollment_mode) === 'SCHOOL' &&
                  String(r.host_school_verify_status) === 'VERIFIED' &&
                  r.host_school_id &&
                  Number(viewer.school_id) === Number(r.host_school_id)
              );
              return sameSchool;
            }
            return false;
          });

    const roomIds = visibleRooms.map((r) => Number(r.id));
    const membersByRoom = new Map<number, ReturnType<typeof serializeRoomMemberForViewer>[]>();

    if (roomIds.length > 0) {
      const [memberRows] = await pool.query<RowDataPacket[]>(
        `SELECT m.id AS member_id, m.room_id, m.user_id, m.member_role,
                m.is_anonymous, m.anonymous_alias, m.checklist_json,
                m.peer_verified_count, m.focused_minutes,
                u.full_name, u.school_name, sch.name AS official_school_name,
                sp.class_name, sp.avatar_json
         FROM study_room_members m
         INNER JOIN users u ON u.id = m.user_id
         LEFT JOIN schools sch ON sch.id = u.school_id
         LEFT JOIN student_profiles sp ON sp.user_id = u.id
         WHERE m.room_id IN (?) AND m.is_banned = FALSE AND m.kicked_at IS NULL`,
        [roomIds]
      );

      const hostByRoom = new Map<number, number>();
      for (const r of visibleRooms) hostByRoom.set(Number(r.id), Number(r.host_id));

      for (const m of memberRows) {
        const rId = Number(m.room_id);
        if (!membersByRoom.has(rId)) membersByRoom.set(rId, []);
        membersByRoom
          .get(rId)!
          .push(serializeRoomMemberForViewer(m as unknown as RawRoomMemberRow, viewer.id, hostByRoom.get(rId)));
      }
    }

    const enriched = visibleRooms.map((r) => {
      const code = String(r.room_code);
      // Nguồn sự thật duy nhất (Single Source of Truth): đếm userId đang kết nối Socket.IO thật
      const liveCount = getLiveRoomMemberCount(code);
      const isRoomHost =
        Number(r.host_id) === viewer.id ||
        viewer.role === 'SUPER_ADMIN' ||
        viewer.role === 'SCHOOL_ADMIN';
      return {
        id: Number(r.id),
        host_id: Number(r.host_id),
        subject_grade_id: r.subject_grade_id ? Number(r.subject_grade_id) : null,
        room_code: code,
        title: String(r.title),
        room_type: String(r.room_type),
        visibility: String(r.visibility || 'PUBLIC'),
        has_password: Boolean(r.room_password_hash),
        pomodoro_work_min: Number(r.pomodoro_work_min || 25),
        pomodoro_break_min: Number(r.pomodoro_break_min || 5),
        max_members: Number(r.max_members || 8),
        max_media_slots: Number(r.max_media_slots || 6),
        room_mode: String(r.room_mode || 'STRICT_FOCUS'),
        allow_camera: Boolean(r.allow_camera ?? true),
        allow_mic: Boolean(r.allow_mic ?? true),
        allow_anonymous: Boolean(r.allow_anonymous ?? true),
        auto_mute_in_focus: Boolean(r.auto_mute_in_focus ?? true),
        allow_break_games: Boolean(r.allow_break_games ?? true),
        is_locked: Boolean(r.is_locked ?? false),
        require_host_approval: Boolean(r.require_host_approval ?? false),
        invite_version: Number(r.invite_version || 1),
        status: String(r.status || 'ACTIVE'),
        created_at: r.created_at,
        host_name: String(r.host_name || 'Chủ phòng'),
        subject_name: r.subject_name ? String(r.subject_name) : null,
        grade_level: r.grade_level ? Number(r.grade_level) : null,
        is_host: isRoomHost,
        online_count: liveCount,
        active_member_count: liveCount,
        member_count: liveCount,
        members: membersByRoom.get(Number(r.id)) || [],
      };
    });

    res.status(200).json({ rooms: enriched });
  } catch (error) {
    console.error('[social/rooms] GET Error:', error);
    res.status(500).json({ error: 'Không thể tải danh sách phòng học Pomodoro.' });
  }
});

// GET /api/social/rooms/flashcard-decks — Bộ thẻ Flashcard cá nhân (AI Studio) + 3 bộ thẻ mẫu cho FLASHCARD_RACE
router.get(
  '/rooms/flashcard-decks',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT id, title, cards_json, created_at
         FROM flashcard_decks
         WHERE student_id = ?
         ORDER BY created_at DESC
         LIMIT 20`,
        [req.user!.id]
      );

      const myDecks = rows
        .map((r) => {
          let count = 0;
          try {
            const parsed = typeof r.cards_json === 'string' ? JSON.parse(r.cards_json) : r.cards_json;
            if (Array.isArray(parsed)) count = parsed.length;
          } catch {
            count = 0;
          }
          return {
            id: Number(r.id),
            title: String(r.title || 'Bộ thẻ AI Studio'),
            card_count: count,
            created_at: r.created_at,
          };
        })
        .filter((d) => d.card_count >= 2);

      res.status(200).json({
        builtin_decks: BUILTIN_FLASHCARD_DECKS.map((d) => ({
          id: d.id,
          title: d.title,
          subject: d.subject,
          card_count: d.cards.length,
        })),
        my_decks: myDecks,
      });
    } catch (error) {
      console.error('[social/rooms/flashcard-decks] Error:', error);
      res.status(500).json({ error: 'Không thể tải danh sách bộ thẻ Flashcard.' });
    }
  }
);

// GET /api/social/rooms/:code — Chi tiết phòng học (ẩn danh tuyệt đối khi is_anonymous = true)
router.get('/rooms/:code', authenticateJWT, async (req: Request, res: Response): Promise<void> => {
  const codeOrId = String(req.params.code || '').trim();
  if (!codeOrId) {
    res.status(400).json({ error: 'Mã phòng không hợp lệ.' });
    return;
  }

  try {
    const room = await findRoomByCodeOrId(codeOrId);
    if (!room) {
      res.status(404).json({ error: `Không tìm thấy phòng học "${codeOrId}".` });
      return;
    }

    const viewer = req.user!;
    const roomId = Number(room.id);
    const hostId = Number(room.host_id);

    const [myMembershipRows] = await pool.query<RowDataPacket[]>(
      `SELECT id, member_role, is_anonymous, anonymous_alias, is_banned, kicked_at
       FROM study_room_members
       WHERE room_id = ? AND user_id = ?
       LIMIT 1`,
      [roomId, viewer.id]
    );
    const myMem = myMembershipRows[0];

    if (myMem && Boolean(myMem.is_banned)) {
      res.status(403).json({
        code: 'ROOM_BANNED',
        error: 'Bạn đã bị Chủ phòng chặn vào lại phòng học này.',
      });
      return;
    }

    const isHost =
      viewer.id === hostId ||
      String(myMem?.member_role || '').toUpperCase() === 'HOST' ||
      viewer.role === 'SUPER_ADMIN' ||
      viewer.role === 'SCHOOL_ADMIN';
    const isActiveMember = Boolean(myMem && !myMem.is_banned && !myMem.kicked_at);

    const [inviteRows] = await pool.query<RowDataPacket[]>(
      `SELECT id, invite_token, status
       FROM study_room_invites
       WHERE room_id = ? AND invitee_id = ? AND status IN ('PENDING','ACCEPTED') AND expires_at > NOW()
       LIMIT 1`,
      [roomId, viewer.id]
    );
    const hasValidInvite = inviteRows.length > 0;

    const [memberRows] = await pool.query<RowDataPacket[]>(
      `SELECT m.id AS member_id, m.room_id, m.user_id, m.member_role,
              m.is_anonymous, m.anonymous_alias, m.checklist_json,
              m.peer_verified_count, m.focused_minutes,
              u.full_name, u.school_name, sch.name AS official_school_name,
              sp.class_name, sp.avatar_json
       FROM study_room_members m
       INNER JOIN users u ON u.id = m.user_id
       LEFT JOIN schools sch ON sch.id = u.school_id
       LEFT JOIN student_profiles sp ON sp.user_id = u.id
       WHERE m.room_id = ? AND m.is_banned = FALSE AND m.kicked_at IS NULL
       ORDER BY m.joined_at ASC`,
      [roomId]
    );

    const needsPasswordOrJoin =
      !isHost &&
      !isActiveMember &&
      !hasValidInvite &&
      (Boolean(room.room_password_hash) ||
        String(room.visibility) !== 'PUBLIC' ||
        Boolean(room.is_locked) ||
        Boolean(room.require_host_approval));

    const safeMembers = needsPasswordOrJoin
      ? []
      : memberRows.map((m) =>
          serializeRoomMemberForViewer(m as unknown as RawRoomMemberRow, viewer.id, hostId)
        );

    const liveCount = getLiveRoomMemberCount(String(room.room_code));

    res.status(200).json({
      room: {
        id: roomId,
        host_id: hostId,
        subject_grade_id: room.subject_grade_id ? Number(room.subject_grade_id) : null,
        room_code: String(room.room_code),
        title: String(room.title),
        room_type: String(room.room_type),
        visibility: String(room.visibility || 'PUBLIC'),
        has_password: Boolean(room.room_password_hash),
        pomodoro_work_min: Number(room.pomodoro_work_min || 25),
        pomodoro_break_min: Number(room.pomodoro_break_min || 5),
        max_members: Number(room.max_members || 8),
        max_media_slots: Number(room.max_media_slots || 6),
        room_mode: String(room.room_mode || 'STRICT_FOCUS'),
        allow_camera: Boolean(room.allow_camera ?? true),
        allow_mic: Boolean(room.allow_mic ?? true),
        allow_anonymous: Boolean(room.allow_anonymous ?? true),
        auto_mute_in_focus: Boolean(room.auto_mute_in_focus ?? true),
        allow_break_games: Boolean(room.allow_break_games ?? true),
        is_locked: Boolean(room.is_locked ?? false),
        require_host_approval: Boolean(room.require_host_approval ?? false),
        invite_version: Number(room.invite_version || 1),
        has_valid_invite: hasValidInvite,
        status: String(room.status || 'ACTIVE'),
        closed_at: room.closed_at || null,
        created_at: room.created_at,
        host_name: String(room.host_name || 'Chủ phòng'),
        subject_name: room.subject_name ? String(room.subject_name) : null,
        grade_level: room.grade_level ? Number(room.grade_level) : null,
        online_count: liveCount,
        active_member_count: liveCount,
        is_host: isHost,
        is_member: isActiveMember,
        requires_join: !isActiveMember,
        my_member_id: myMem ? Number(myMem.id) : null,
        my_is_anonymous: myMem ? Boolean(myMem.is_anonymous) : false,
        my_anonymous_alias: myMem?.anonymous_alias ? String(myMem.anonymous_alias) : null,
        members: safeMembers,
      },
    });
  } catch (error) {
    console.error('[social/rooms/:code] Error:', error);
    res.status(500).json({ error: 'Không thể tải thông tin phòng học.' });
  }
});

// POST /api/social/rooms — Tạo phòng học tương tác đa phương tiện (kèm chế độ Phòng Riêng tư & Gõ cửa chờ duyệt)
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
  const maxMembers = Math.max(
    2,
    Math.min(12, d.room_type === 'MATCH_1_1' ? Math.min(2, d.max_members) : d.max_members)
  );
  const maxMediaSlots = Math.max(2, Math.min(6, d.max_media_slots));
  const rawPassword = d.room_password ? d.room_password.trim() : '';
  const passwordHash = rawPassword ? await bcrypt.hash(rawPassword, 10) : null;

  try {
    const roomCode = await generateUniqueRoomCode();

    const [resRoom] = await pool.query<ResultSetHeader>(
      `INSERT INTO study_rooms
        (host_id, subject_grade_id, room_code, title, room_type, visibility, room_password_hash,
         pomodoro_work_min, pomodoro_break_min, max_members, max_media_slots, room_mode,
         allow_camera, allow_mic, allow_anonymous, auto_mute_in_focus, allow_break_games,
         is_locked, require_host_approval, invite_version, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, FALSE, ?, 1, 'ACTIVE')`,
      [
        req.user!.id,
        d.subject_grade_id ?? null,
        roomCode,
        d.title,
        d.room_type,
        d.visibility,
        passwordHash,
        d.pomodoro_work_min,
        d.pomodoro_break_min,
        maxMembers,
        maxMediaSlots,
        d.room_mode,
        d.allow_camera,
        d.allow_mic,
        d.allow_anonymous,
        d.auto_mute_in_focus,
        d.allow_break_games,
        d.require_host_approval,
      ]
    );

    const roomId = resRoom.insertId;
    const [resMember] = await pool.query<ResultSetHeader>(
      `INSERT INTO study_room_members
         (room_id, user_id, member_role, is_anonymous, checklist_json, peer_verified_count, focused_minutes)
       VALUES (?, ?, 'HOST', FALSE, ?, 0, 0)`,
      [
        roomId,
        req.user!.id,
        JSON.stringify([
          { task: `Hoàn thành 1 phiên Pomodoro ${d.pomodoro_work_min} phút`, done: false },
        ]),
      ]
    );

    if (d.visibility !== 'PRIVATE') {
      emitLobbyRoomsChanged(roomCode, 'ROOM_CREATED');
    }

    res.status(201).json({
      message: 'Đã tạo phòng học nhóm thành công!',
      room: {
        id: roomId,
        host_id: req.user!.id,
        host_member_id: resMember.insertId,
        room_code: roomCode,
        title: d.title,
        room_type: d.room_type,
        visibility: d.visibility,
        has_password: Boolean(passwordHash),
        pomodoro_work_min: d.pomodoro_work_min,
        pomodoro_break_min: d.pomodoro_break_min,
        max_members: maxMembers,
        max_media_slots: maxMediaSlots,
        room_mode: d.room_mode,
        allow_camera: d.allow_camera,
        allow_mic: d.allow_mic,
        allow_anonymous: d.allow_anonymous,
        auto_mute_in_focus: d.auto_mute_in_focus,
        allow_break_games: d.allow_break_games,
        is_locked: false,
        require_host_approval: d.require_host_approval,
        invite_version: 1,
        online_count: 0,
        active_member_count: 0,
        status: 'ACTIVE',
      },
    });
  } catch (error) {
    console.error('[social/rooms] POST Error:', error);
    res.status(500).json({ error: 'Không thể tạo phòng học Pomodoro.' });
  }
});

// POST /api/social/rooms/:code/join — Vào phòng học (hỗ trợ vé mời Bạn thân vào thẳng & Gõ cửa chờ duyệt)
router.post(
  '/rooms/:code/join',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const parsed = joinRoomSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Thông tin vào phòng không hợp lệ.' });
      return;
    }

    try {
      const room = await findRoomByCodeOrId(String(req.params.code || ''));
      if (!room || String(room.status) !== 'ACTIVE') {
        res.status(404).json({
          code: 'ROOM_CLOSED',
          error: 'Phòng học không tồn tại hoặc đã đóng.',
        });
        return;
      }

      const viewer = req.user!;
      const roomId = Number(room.id);
      const hostId = Number(room.host_id);
      const isHost =
        viewer.id === hostId ||
        viewer.role === 'SUPER_ADMIN' ||
        viewer.role === 'SCHOOL_ADMIN';

      const [existingRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, member_role, is_anonymous, anonymous_alias, is_banned, kicked_at
         FROM study_room_members
         WHERE room_id = ? AND user_id = ?
         LIMIT 1`,
        [roomId, viewer.id]
      );
      const existing = existingRows[0];

      // 1. Chặn cứng thành viên đã bị ban
      if (existing && Boolean(existing.is_banned)) {
        res.status(403).json({
          code: 'ROOM_BANNED',
          error: 'Bạn đã bị Chủ phòng chặn không cho vào lại phòng học này.',
        });
        return;
      }

      const isReturningActiveMember = Boolean(existing && !existing.kicked_at);

      // Kiểm tra vé mời 1 chạm từ study_room_invites (Bạn học thân được mời -> bỏ qua mật khẩu & chờ duyệt)
      let validInviteId: number | null = null;
      const suppliedInviteToken = parsed.data.invite_token ? parsed.data.invite_token.trim() : '';
      const [inviteRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, invitee_id
         FROM study_room_invites
         WHERE room_id = ?
           AND status IN ('PENDING','ACCEPTED')
           AND expires_at > NOW()
           AND (invitee_id = ? ${suppliedInviteToken ? 'OR invite_token = ?' : ''})
         LIMIT 1`,
        suppliedInviteToken ? [roomId, viewer.id, suppliedInviteToken] : [roomId, viewer.id]
      );
      if (inviteRows.length > 0 && Number(inviteRows[0].invitee_id) === viewer.id) {
        validInviteId = Number(inviteRows[0].id);
      }

      const wantAnonymous = Boolean(parsed.data.join_anonymous);
      if (wantAnonymous && !Boolean(room.allow_anonymous ?? true)) {
        res.status(400).json({
          code: 'ANONYMOUS_NOT_ALLOWED',
          error: 'Phòng học này không cho phép tham gia ở chế độ Ẩn danh.',
        });
        return;
      }

      if (!isHost && !isReturningActiveMember) {
        // 2. Kiểm tra phòng đang bị khóa (trừ trường hợp có vé mời trực tiếp từ Host)
        if (Boolean(room.is_locked) && !validInviteId) {
          res.status(403).json({
            code: 'ROOM_LOCKED',
            error: 'Chủ phòng hiện đang khóa phòng, không nhận thêm thành viên mới.',
          });
          return;
        }

        // 3. Kiểm tra phạm vi FRIENDS_SCHOOL (trừ khi đã có vé mời hợp lệ)
        if (String(room.visibility || 'PUBLIC') === 'FRIENDS_SCHOOL' && !validInviteId) {
          const allowed = await canAccessFriendsSchoolRoom(viewer, room);
          if (!allowed) {
            res.status(403).json({
              code: 'FRIENDS_SCHOOL_ONLY',
              error: 'Phòng học này chỉ dành cho Bạn học thân hoặc Bạn cùng trường đã xác thực.',
            });
            return;
          }
        }

        // 4. Kiểm tra mật khẩu phòng (nếu có đặt & KHÔNG có vé mời hợp lệ)
        if (room.room_password_hash && !validInviteId) {
          const suppliedPw = String(parsed.data.room_password || '');
          const pwOk = suppliedPw
            ? await bcrypt.compare(suppliedPw, String(room.room_password_hash))
            : false;
          if (!pwOk) {
            res.status(403).json({
              code: 'INVALID_ROOM_PASSWORD',
              error: 'Mật khẩu phòng học không chính xác.',
            });
            return;
          }
        }

        // 5. Chế độ Gõ cửa chờ Chủ phòng duyệt (Waiting Room) — bỏ qua nếu có vé mời Bạn học thân
        if (Boolean(room.require_host_approval) && !validInviteId) {
          // Kiểm tra sĩ số trước khi cho vào phòng chờ gõ cửa
          const liveUsersForKnock = getLiveRoomUserIds(String(room.room_code));
          const maxMembersForKnock = Math.max(2, Math.min(12, Number(room.max_members || 8)));
          if (!liveUsersForKnock.has(viewer.id) && liveUsersForKnock.size >= maxMembersForKnock) {
            res.status(409).json({
              code: 'ROOM_FULL',
              error: `Phòng học đã đủ sĩ số (${maxMembersForKnock}/${maxMembersForKnock} thành viên đang học).`,
            });
            return;
          }
          res.status(200).json({
            status: 'WAITING_APPROVAL',
            room_code: String(room.room_code),
            room_title: String(room.title),
            join_anonymous: wantAnonymous,
            message: 'Đã xác nhận mã phòng — hãy gõ cửa chờ Chủ phòng duyệt vào phòng!',
          });
          return;
        }
      }

      // Kiểm tra trần sĩ số max_members theo số người ĐANG ONLINE THẬT (áp dụng cả thành viên cũ quay lại)
      if (!isHost) {
        const liveUsers = getLiveRoomUserIds(String(room.room_code));
        const maxMembers = Math.max(2, Math.min(12, Number(room.max_members || 8)));
        if (!liveUsers.has(viewer.id) && liveUsers.size >= maxMembers) {
          res.status(409).json({
            code: 'ROOM_FULL',
            error: `Phòng học đã đủ sĩ số (${maxMembers}/${maxMembers} thành viên đang học).`,
          });
          return;
        }
      }

      let anonymousAlias: string | null = null;
      if (wantAnonymous) {
        if (existing?.anonymous_alias) {
          anonymousAlias = String(existing.anonymous_alias);
        } else {
          const [aliasRows] = await pool.query<RowDataPacket[]>(
            `SELECT anonymous_alias FROM study_room_members
             WHERE room_id = ? AND anonymous_alias IS NOT NULL`,
            [roomId]
          );
          const taken = new Set<string>(aliasRows.map((a) => String(a.anonymous_alias)));
          anonymousAlias = generateAnonymousAlias(taken);
        }
      }

      const nextRole = viewer.id === hostId ? 'HOST' : 'MEMBER';
      let memberId: number;

      if (existing) {
        memberId = Number(existing.id);
        await pool.query(
          `UPDATE study_room_members
           SET kicked_at = NULL,
               member_role = ?,
               is_anonymous = ?,
               anonymous_alias = ?
           WHERE id = ?`,
          [nextRole, wantAnonymous, anonymousAlias, memberId]
        );
      } else {
        const [ins] = await pool.query<ResultSetHeader>(
          `INSERT INTO study_room_members
             (room_id, user_id, member_role, is_anonymous, anonymous_alias, checklist_json, peer_verified_count, focused_minutes)
           VALUES (?, ?, ?, ?, ?, '[]', 0, 0)`,
          [roomId, viewer.id, nextRole, wantAnonymous, anonymousAlias]
        );
        memberId = ins.insertId;
      }

      if (validInviteId) {
        await pool.query(`UPDATE study_room_invites SET status = 'ACCEPTED' WHERE id = ?`, [
          validInviteId,
        ]);
      }
      await pool.query(
        `UPDATE study_rooms SET last_empty_at = NULL WHERE id = ? AND last_empty_at IS NOT NULL`,
        [roomId]
      );

      res.status(200).json({
        status: 'JOINED',
        bypassed_via_invite: Boolean(validInviteId),
        message: wantAnonymous
          ? `Bạn đã vào phòng ở chế độ Ẩn danh với tên "${anonymousAlias}".`
          : validInviteId
            ? 'Vào thẳng phòng riêng bằng lời mời Bạn học thân!'
            : 'Tham gia phòng học thành công!',
        room_code: String(room.room_code),
        member_id: memberId,
        member_role: nextRole,
        is_anonymous: wantAnonymous,
        anonymous_alias: anonymousAlias,
        display_name: wantAnonymous ? anonymousAlias : viewer.full_name,
      });
    } catch (error) {
      console.error('[social/rooms/:code/join] Error:', error);
      res.status(500).json({ error: 'Không thể tham gia phòng học lúc này.' });
    }
  }
);

// POST /api/social/rooms/:code/invite-buddy — Mời Bạn học thân 1 chạm vào thẳng Phòng Riêng tư
router.post(
  '/rooms/:code/invite-buddy',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const parsed = inviteBuddySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Vui lòng chọn Bạn học thân hợp lệ để mời.' });
      return;
    }

    try {
      const room = await findRoomByCodeOrId(String(req.params.code || ''));
      if (!room || String(room.status) !== 'ACTIVE') {
        res.status(404).json({ error: 'Phòng học không tồn tại hoặc đã đóng.' });
        return;
      }

      const viewer = req.user!;
      const roomId = Number(room.id);
      const inviteeId = parsed.data.invitee_id;

      if (inviteeId === viewer.id) {
        res.status(400).json({ error: 'Bạn không thể tự mời chính mình.' });
        return;
      }

      // Kiểm tra người mời là Host hoặc thành viên đang hoạt động trong phòng
      const isHost = Number(room.host_id) === viewer.id || viewer.role === 'SUPER_ADMIN';
      if (!isHost) {
        const [memRows] = await pool.query<RowDataPacket[]>(
          `SELECT id FROM study_room_members
           WHERE room_id = ? AND user_id = ? AND is_banned = FALSE AND kicked_at IS NULL
           LIMIT 1`,
          [roomId, viewer.id]
        );
        if (memRows.length === 0) {
          res.status(403).json({ error: 'Chỉ Chủ phòng hoặc thành viên trong phòng mới có thể gửi lời mời.' });
          return;
        }
      }

      // Bắt buộc người được mời là Bạn học thân (ACCEPTED trong friendships)
      const friendIds = await getAcceptedFriendIds(viewer.id);
      if (!friendIds.includes(inviteeId)) {
        res.status(403).json({
          code: 'NOT_ACCEPTED_FRIEND',
          error: 'Chỉ có thể mời trực tiếp các tài khoản đã kết nối Bạn học thân với bạn.',
        });
        return;
      }

      const [inviteeRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, full_name FROM users WHERE id = ? AND is_active = TRUE LIMIT 1`,
        [inviteeId]
      );
      if (inviteeRows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy tài khoản bạn học được mời.' });
        return;
      }

      const inviteToken = crypto.randomBytes(16).toString('hex');
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

      await pool.query(
        `INSERT INTO study_room_invites (room_id, inviter_id, invitee_id, invite_token, status, expires_at)
         VALUES (?, ?, ?, ?, 'PENDING', ?)
         ON DUPLICATE KEY UPDATE
           inviter_id = VALUES(inviter_id),
           invite_token = VALUES(invite_token),
           status = 'PENDING',
           expires_at = VALUES(expires_at)`,
        [roomId, viewer.id, inviteeId, inviteToken, expiresAt]
      );

      // Gửi thông báo realtime (tôn trọng focus_mode — lưu im lặng không bắn popup làm phiền)
      const focused = await isFocusModeEnabled(inviteeId);
      await sendNotification({
        userId: inviteeId,
        type: 'SOCIAL',
        title: `${viewer.full_name} mời bạn vào phòng học riêng!`,
        body: `Bấm để vào thẳng phòng "${String(room.title)}" (Mã ${String(room.room_code)}) — không cần mật khẩu hay chờ duyệt.`,
        linkUrl: `/social/room/${String(room.room_code)}?invite=${inviteToken}`,
        createdBy: viewer.id,
        silentInFocus: focused,
      });

      res.status(201).json({
        message: focused
          ? `Đã tạo vé mời vào thẳng cho ${String(inviteeRows[0].full_name)} (bạn đang bật Chế độ Tập trung nên thông báo được lưu im lặng).`
          : `Đã gửi lời mời vào thẳng phòng cho ${String(inviteeRows[0].full_name)}!`,
        invite_token: inviteToken,
        room_code: String(room.room_code),
        expires_at: expiresAt.toISOString(),
        direct_url: `/social/room/${String(room.room_code)}?invite=${inviteToken}`,
        recipient_in_focus_mode: focused,
        silent_in_focus: focused,
      });
    } catch (error) {
      console.error('[social/rooms/:code/invite-buddy] Error:', error);
      res.status(500).json({ error: 'Không thể gửi lời mời lúc này.' });
    }
  }
);

// POST /api/social/rooms/:code/regenerate-code — Host đổi mã mời mới tức thì (vô hiệu hóa mã cũ)
router.post(
  '/rooms/:code/regenerate-code',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const room = await findRoomByCodeOrId(String(req.params.code || ''));
      if (!room || String(room.status) !== 'ACTIVE') {
        res.status(404).json({ error: 'Phòng học không tồn tại hoặc đã đóng.' });
        return;
      }

      if (
        Number(room.host_id) !== req.user!.id &&
        req.user!.role !== 'SUPER_ADMIN' &&
        req.user!.role !== 'SCHOOL_ADMIN'
      ) {
        res.status(403).json({ error: 'Chỉ Chủ phòng mới có quyền đổi mã mời mới.' });
        return;
      }

      const oldCode = String(room.room_code);
      const newCode = await generateUniqueRoomCode();
      const nextVersion = Number(room.invite_version || 1) + 1;

      await pool.query(
        `UPDATE study_rooms SET room_code = ?, invite_version = ? WHERE id = ?`,
        [newCode, nextVersion, Number(room.id)]
      );
      // Vô hiệu hóa các vé mời PENDING theo mã cũ
      await pool.query(
        `UPDATE study_room_invites SET status = 'REVOKED' WHERE room_id = ? AND status = 'PENDING'`,
        [Number(room.id)]
      );

      migrateStudyRoomCodeRealtime(oldCode, newCode, nextVersion);

      await writeAuditLog({
        userId: req.user!.id,
        action: 'STUDY_ROOM_REGENERATE_CODE',
        targetTable: 'study_rooms',
        targetId: Number(room.id),
        oldValue: { room_code: oldCode, invite_version: Number(room.invite_version || 1) },
        newValue: { room_code: newCode, invite_version: nextVersion },
      });

      res.status(200).json({
        message: `Đã đổi mã phòng sang ${newCode}. Mã cũ (${oldCode}) đã hết hiệu lực!`,
        old_code: oldCode,
        new_code: newCode,
        invite_version: nextVersion,
      });
    } catch (error) {
      console.error('[social/rooms/:code/regenerate-code] Error:', error);
      res.status(500).json({ error: 'Không thể đổi mã phòng mới lúc này.' });
    }
  }
);

// PATCH /api/social/rooms/:code/settings — Host cập nhật cài đặt phòng realtime (hỗ trợ cả snake_case & camelCase)
router.patch(
  '/rooms/:code/settings',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const parsed = updateRoomSettingsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'Thông số cài đặt phòng không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    try {
      const room = await findRoomByCodeOrId(String(req.params.code || ''));
      if (!room || String(room.status) !== 'ACTIVE') {
        res.status(404).json({ error: 'Phòng học không tồn tại hoặc đã đóng.' });
        return;
      }

      const [myMemRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, member_role
         FROM study_room_members
         WHERE room_id = ? AND user_id = ? AND is_banned = FALSE AND kicked_at IS NULL
         LIMIT 1`,
        [Number(room.id), req.user!.id]
      );
      const isMemberHost = String(myMemRows[0]?.member_role || '').toUpperCase() === 'HOST';

      if (
        Number(room.host_id) !== Number(req.user!.id) &&
        !isMemberHost &&
        req.user!.role !== 'SUPER_ADMIN' &&
        req.user!.role !== 'SCHOOL_ADMIN'
      ) {
        res.status(403).json({ error: 'Chỉ Chủ phòng mới có quyền thay đổi cài đặt phòng.' });
        return;
      }

      const d = parsed.data;
      const roomCodeUpper = String(room.room_code).toUpperCase();
      const liveOnlineCount = getLiveRoomMemberCount(roomCodeUpper);

      const isLockedVal = d.is_locked ?? d.isLocked;
      const requireApprovalVal = d.require_host_approval ?? d.requireHostApproval;
      const rawMaxMembers = d.max_members ?? d.maxMembers;
      const maxMembersVal =
        rawMaxMembers !== undefined
          ? Math.max(Math.max(2, liveOnlineCount), Math.min(12, Number(rawMaxMembers)))
          : undefined;
      const rawMaxMedia = d.max_media_slots ?? d.maxMediaSlots;
      const maxMediaVal =
        rawMaxMedia !== undefined ? Math.max(2, Math.min(6, Number(rawMaxMedia))) : undefined;
      const roomModeVal = d.room_mode ?? d.roomMode;
      const allowCameraVal = d.allow_camera ?? d.allowCamera;
      const allowMicVal = d.allow_mic ?? d.allowMic;
      const allowAnonymousVal = d.allow_anonymous ?? d.allowAnonymous;
      const autoMuteVal = d.auto_mute_in_focus ?? d.autoMuteInFocus;
      const allowGamesVal = d.allow_break_games ?? d.allowBreakGames;

      const normalizedChanges: Record<string, unknown> = {};
      const updates: string[] = [];
      const params: unknown[] = [];

      const pushBool = (col: string, val: boolean | undefined) => {
        if (val !== undefined) {
          updates.push(`${col} = ?`);
          params.push(val ? 1 : 0);
          normalizedChanges[col] = Boolean(val);
        }
      };

      pushBool('is_locked', isLockedVal);
      pushBool('require_host_approval', requireApprovalVal);
      if (maxMembersVal !== undefined) {
        updates.push('max_members = ?');
        params.push(maxMembersVal);
        normalizedChanges.max_members = maxMembersVal;
      }
      if (maxMediaVal !== undefined) {
        updates.push('max_media_slots = ?');
        params.push(maxMediaVal);
        normalizedChanges.max_media_slots = maxMediaVal;
      }
      if (roomModeVal !== undefined) {
        updates.push('room_mode = ?');
        params.push(roomModeVal);
        normalizedChanges.room_mode = roomModeVal;
      }
      pushBool('allow_camera', allowCameraVal);
      pushBool('allow_mic', allowMicVal);
      pushBool('allow_anonymous', allowAnonymousVal);
      pushBool('auto_mute_in_focus', autoMuteVal);
      pushBool('allow_break_games', allowGamesVal);

      if (updates.length > 0) {
        params.push(Number(room.id));
        await pool.query(`UPDATE study_rooms SET ${updates.join(', ')} WHERE id = ?`, params);
      }

      const freshRoom = (await findRoomByCodeOrId(String(room.id))) || room;

      const nextSettings = {
        isLocked: Boolean(freshRoom.is_locked),
        requireHostApproval: Boolean(freshRoom.require_host_approval),
        maxMembers: Number(freshRoom.max_members || 8),
        maxMediaSlots: Math.max(2, Math.min(6, Number(freshRoom.max_media_slots || 6))),
        roomMode: (String(freshRoom.room_mode || 'STRICT_FOCUS') === 'OPEN_DISCUSSION'
          ? 'OPEN_DISCUSSION'
          : 'STRICT_FOCUS') as 'STRICT_FOCUS' | 'OPEN_DISCUSSION',
        allowCamera: Boolean(freshRoom.allow_camera ?? true),
        allowMic: Boolean(freshRoom.allow_mic ?? true),
        allowAnonymous: Boolean(freshRoom.allow_anonymous ?? true),
        autoMuteInFocus: Boolean(freshRoom.auto_mute_in_focus ?? true),
        allowBreakGames: Boolean(freshRoom.allow_break_games ?? true),
      };

      const settingsPayload = {
        is_locked: nextSettings.isLocked,
        require_host_approval: nextSettings.requireHostApproval,
        max_members: nextSettings.maxMembers,
        max_media_slots: nextSettings.maxMediaSlots,
        room_mode: nextSettings.roomMode,
        allow_camera: nextSettings.allowCamera,
        allow_mic: nextSettings.allowMic,
        allow_anonymous: nextSettings.allowAnonymous,
        auto_mute_in_focus: nextSettings.autoMuteInFocus,
        allow_break_games: nextSettings.allowBreakGames,
      };

      const updatedRoomPayload = {
        id: Number(freshRoom.id),
        room_code: String(freshRoom.room_code),
        title: String(freshRoom.title),
        host_id: Number(freshRoom.host_id),
        visibility: String(freshRoom.visibility || 'PUBLIC'),
        status: String(freshRoom.status || 'ACTIVE'),
        pomodoro_work_min: Number(freshRoom.pomodoro_work_min || 25),
        pomodoro_break_min: Number(freshRoom.pomodoro_break_min || 5),
        online_count: liveOnlineCount,
        active_member_count: liveOnlineCount,
        ...settingsPayload,
      };

      syncStudyRoomSettings(String(freshRoom.room_code), nextSettings, updatedRoomPayload);

      await writeAuditLog({
        userId: req.user!.id,
        action: 'STUDY_ROOM_SETTINGS_UPDATED',
        targetTable: 'study_rooms',
        targetId: Number(room.id),
        newValue: normalizedChanges,
      });

      res.status(200).json({
        message: 'Đã cập nhật cài đặt phòng học!',
        room_code: String(freshRoom.room_code),
        settings: settingsPayload,
        room: updatedRoomPayload,
      });
    } catch (error) {
      console.error('[social/rooms/:code/settings] Error:', error);
      res.status(500).json({ error: 'Không thể cập nhật cài đặt phòng học.' });
    }
  }
);

// POST /api/social/rooms/:code/kick — Host kick / chặn thành viên
router.post(
  '/rooms/:code/kick',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const parsed = kickMemberSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Thông tin mời rời phòng không hợp lệ.' });
      return;
    }

    try {
      const room = await findRoomByCodeOrId(String(req.params.code || ''));
      if (!room || String(room.status) !== 'ACTIVE') {
        res.status(404).json({ error: 'Phòng học không tồn tại hoặc đã đóng.' });
        return;
      }

      if (
        Number(room.host_id) !== req.user!.id &&
        req.user!.role !== 'SUPER_ADMIN' &&
        req.user!.role !== 'SCHOOL_ADMIN'
      ) {
        res.status(403).json({ error: 'Chỉ Chủ phòng mới có quyền mời thành viên ra khỏi phòng.' });
        return;
      }

      const [targetRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, user_id, is_anonymous, anonymous_alias
         FROM study_room_members
         WHERE id = ? AND room_id = ?
         LIMIT 1`,
        [parsed.data.target_member_id, Number(room.id)]
      );
      if (targetRows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy thành viên trong phòng.' });
        return;
      }
      const target = targetRows[0];
      if (Number(target.user_id) === Number(room.host_id)) {
        res.status(400).json({ error: 'Không thể tự mời Chủ phòng rời khỏi phòng.' });
        return;
      }

      const banFromRoom = Boolean(parsed.data.ban_from_room);
      const reason = parsed.data.reason || 'Chủ phòng đã mời bạn rời khỏi phòng học.';

      await pool.query(
        `UPDATE study_room_members
         SET kicked_at = NOW(),
             kicked_by = ?,
             is_banned = ?,
             ban_reason = ?
         WHERE id = ?`,
        [req.user!.id, banFromRoom, banFromRoom ? reason : null, Number(target.id)]
      );

      forceKickStudyRoomMember(
        String(room.room_code),
        Number(target.user_id),
        Number(target.id),
        reason,
        banFromRoom
      );

      await writeAuditLog({
        userId: req.user!.id,
        action: banFromRoom ? 'STUDY_ROOM_BAN_MEMBER' : 'STUDY_ROOM_KICK_MEMBER',
        targetTable: 'study_room_members',
        targetId: Number(target.id),
        newValue: {
          room_id: Number(room.id),
          target_user_id: Number(target.user_id),
          ban_from_room: banFromRoom,
          reason,
        },
      });

      res.status(200).json({
        message: banFromRoom
          ? 'Đã mời thành viên rời phòng và chặn không cho vào lại.'
          : 'Đã mời thành viên rời khỏi phòng học.',
        target_member_id: Number(target.id),
        is_banned: banFromRoom,
      });
    } catch (error) {
      console.error('[social/rooms/:code/kick] Error:', error);
      res.status(500).json({ error: 'Không thể thực hiện thao tác mời rời phòng.' });
    }
  }
);

// POST /api/social/rooms/:code/transfer-host — Chuyển quyền Chủ phòng
router.post(
  '/rooms/:code/transfer-host',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const parsed = transferHostSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Thiếu thông tin thành viên nhận quyền Chủ phòng.' });
      return;
    }

    try {
      const room = await findRoomByCodeOrId(String(req.params.code || ''));
      if (!room || String(room.status) !== 'ACTIVE') {
        res.status(404).json({ error: 'Phòng học không tồn tại hoặc đã đóng.' });
        return;
      }

      const [myMemRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, member_role
         FROM study_room_members
         WHERE room_id = ? AND user_id = ? AND is_banned = FALSE AND kicked_at IS NULL
         LIMIT 1`,
        [Number(room.id), req.user!.id]
      );
      const isMemberHost = String(myMemRows[0]?.member_role || '').toUpperCase() === 'HOST';

      if (
        Number(room.host_id) !== Number(req.user!.id) &&
        !isMemberHost &&
        req.user!.role !== 'SUPER_ADMIN' &&
        req.user!.role !== 'SCHOOL_ADMIN'
      ) {
        res.status(403).json({ error: 'Chỉ Chủ phòng mới có quyền chuyển giao quyền Chủ phòng.' });
        return;
      }

      const targetMemberId = parsed.data.target_member_id ?? parsed.data.targetMemberId;
      const targetUserId = parsed.data.target_user_id ?? parsed.data.targetUserId;

      const [targetRows] = await pool.query<RowDataPacket[]>(
        `SELECT m.id, m.user_id, m.is_anonymous, m.anonymous_alias, u.full_name
         FROM study_room_members m
         INNER JOIN users u ON u.id = m.user_id
         WHERE ${targetMemberId ? 'm.id = ?' : 'm.user_id = ?'}
           AND m.room_id = ?
           AND m.is_banned = FALSE
           AND m.kicked_at IS NULL
         LIMIT 1`,
        [targetMemberId ?? targetUserId, Number(room.id)]
      );

      if (targetRows.length === 0) {
        res.status(404).json({ error: 'Thành viên được chọn không còn hoạt động trong phòng.' });
        return;
      }

      const target = targetRows[0];
      if (Number(target.user_id) === Number(room.host_id)) {
        res.status(400).json({ error: 'Thành viên này hiện đã là Chủ phòng.' });
        return;
      }
      const newHostUserId = Number(target.user_id);
      const newHostMemberId = Number(target.id);
      const newHostDisplayName = Boolean(target.is_anonymous)
        ? String(target.anonymous_alias || 'Bạn Học Ẩn Danh')
        : String(target.full_name || 'Chủ phòng mới');

      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        await conn.query(`UPDATE study_rooms SET host_id = ? WHERE id = ?`, [
          newHostUserId,
          Number(room.id),
        ]);
        await conn.query(
          `UPDATE study_room_members SET member_role = 'MEMBER' WHERE room_id = ?`,
          [Number(room.id)]
        );
        await conn.query(
          `UPDATE study_room_members SET member_role = 'HOST' WHERE id = ?`,
          [newHostMemberId]
        );
        await conn.commit();
      } catch (txErr) {
        await conn.rollback();
        throw txErr;
      } finally {
        conn.release();
      }

      syncStudyRoomHost(
        String(room.room_code),
        newHostUserId,
        newHostMemberId,
        newHostDisplayName,
        'MANUAL_TRANSFER'
      );

      await writeAuditLog({
        userId: req.user!.id,
        action: 'STUDY_ROOM_TRANSFER_HOST',
        targetTable: 'study_rooms',
        targetId: Number(room.id),
        oldValue: { host_id: Number(room.host_id) },
        newValue: { host_id: newHostUserId, host_member_id: newHostMemberId },
      });

      res.status(200).json({
        message: `Đã chuyển quyền Chủ phòng cho ${newHostDisplayName}.`,
        new_host_member_id: newHostMemberId,
        new_host_display_name: newHostDisplayName,
      });
    } catch (error) {
      console.error('[social/rooms/:code/transfer-host] Error:', error);
      res.status(500).json({ error: 'Không thể chuyển quyền Chủ phòng.' });
    }
  }
);

// DELETE /api/social/rooms/:code — Xóa / Giải tán phòng an toàn (Transaction bảo toàn phút học & Streak)
router.delete(
  '/rooms/:code',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const room = await findRoomByCodeOrId(String(req.params.code || ''));
      if (!room) {
        res.status(404).json({ error: 'Không tìm thấy phòng học.' });
        return;
      }

      const isAdminRole = req.user!.role === 'SUPER_ADMIN' || req.user!.role === 'SCHOOL_ADMIN';
      let isMemberHost = false;
      if (Number(room.host_id) !== req.user!.id && !isAdminRole) {
        const [hostMemRows] = await pool.query<RowDataPacket[]>(
          `SELECT id FROM study_room_members
           WHERE room_id = ? AND user_id = ? AND member_role = 'HOST' AND is_banned = FALSE AND kicked_at IS NULL
           LIMIT 1`,
          [Number(room.id), req.user!.id]
        );
        isMemberHost = hostMemRows.length > 0;
      }

      if (Number(room.host_id) !== req.user!.id && !isMemberHost && !isAdminRole) {
        res.status(403).json({ error: 'Chỉ Chủ phòng mới có quyền xóa hoặc giải tán phòng.' });
        return;
      }

      if (String(room.status) === 'CLOSED') {
        res.status(200).json({
          deleted: true,
          room_code: String(room.room_code),
          message: 'Phòng học đã được đóng trước đó.',
          status: 'CLOSED',
        });
        return;
      }

      const roomId = Number(room.id);
      const roomCode = String(room.room_code);
      const unloggedLiveMinutes = getLiveUnloggedPomodoroMinutes(roomCode);

      const conn = await pool.getConnection();
      let totalRoomMinutes = 0;
      let activeMemberCount = 0;

      try {
        await conn.beginTransaction();

        const [members] = await conn.query<RowDataPacket[]>(
          `SELECT id, user_id, focused_minutes
           FROM study_room_members
           WHERE room_id = ? AND is_banned = FALSE AND kicked_at IS NULL
           FOR UPDATE`,
          [roomId]
        );
        activeMemberCount = members.length;

        if (unloggedLiveMinutes >= 5 && members.length > 0) {
          const xpBonus = Math.min(60, Math.max(10, Math.round(unloggedLiveMinutes * 1.2)));
          await conn.query(
            `UPDATE study_room_members
             SET focused_minutes = focused_minutes + ?
             WHERE room_id = ? AND is_banned = FALSE AND kicked_at IS NULL`,
            [unloggedLiveMinutes, roomId]
          );
          for (const m of members) {
            await awardStudentXpAndStreak(Number(m.user_id), xpBonus, conn);
            totalRoomMinutes += Number(m.focused_minutes || 0) + unloggedLiveMinutes;
          }
        } else {
          for (const m of members) {
            totalRoomMinutes += Number(m.focused_minutes || 0);
          }
        }

        await conn.query(
          `UPDATE study_rooms SET status = 'CLOSED', closed_at = NOW() WHERE id = ?`,
          [roomId]
        );

        await conn.commit();
      } catch (txErr) {
        await conn.rollback();
        throw txErr;
      } finally {
        conn.release();
      }

      await writeAuditLog({
        userId: req.user!.id,
        action: 'STUDY_ROOM_CLOSED',
        targetTable: 'study_rooms',
        targetId: roomId,
        newValue: {
          room_code: roomCode,
          unlogged_minutes_preserved: unloggedLiveMinutes,
          total_room_focused_minutes: totalRoomMinutes,
        },
      });

      const summary = {
        room_code: roomCode,
        title: String(room.title),
        status: 'CLOSED',
        unlogged_minutes_preserved: unloggedLiveMinutes,
        total_room_focused_minutes: totalRoomMinutes,
        member_count: activeMemberCount,
      };

      closeStudyRoomRealtime(roomCode, {
        closedBy: req.user!.full_name,
        minutesSaved: unloggedLiveMinutes,
        summary,
      });

      res.status(200).json({
        deleted: true,
        message:
          unloggedLiveMinutes >= 5
            ? `Đã giải tán phòng học và tự động bảo toàn +${unloggedLiveMinutes} phút Pomodoro đang học cho các thành viên.`
            : 'Đã giải tán phòng học an toàn. Toàn bộ phút tập trung trước đó đã được bảo toàn.',
        ...summary,
      });
    } catch (error) {
      console.error('[social/rooms/:code] DELETE Error:', error);
      res.status(500).json({ error: 'Không thể giải tán phòng học lúc này.' });
    }
  }
);

// POST /api/social/rooms/:code/report — Báo cáo vi phạm (ánh xạ member_id -> user_id thật kể cả khi Ẩn danh)
router.post(
  '/rooms/:code/report',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    const parsed = reportMemberSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Vui lòng nhập lý do báo cáo rõ ràng (3–240 ký tự).' });
      return;
    }

    try {
      const room = await findRoomByCodeOrId(String(req.params.code || ''));
      if (!room) {
        res.status(404).json({ error: 'Phòng học không tồn tại.' });
        return;
      }
      const roomId = Number(room.id);

      // Xác nhận người báo cáo là thành viên của phòng (hoặc SUPER_ADMIN)
      const [reporterRows] = await pool.query<RowDataPacket[]>(
        `SELECT id FROM study_room_members WHERE room_id = ? AND user_id = ? LIMIT 1`,
        [roomId, req.user!.id]
      );
      if (reporterRows.length === 0 && req.user!.role !== 'SUPER_ADMIN') {
        res.status(403).json({ error: 'Chỉ thành viên trong phòng mới có thể gửi báo cáo vi phạm.' });
        return;
      }

      const [targetRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, user_id, is_anonymous
         FROM study_room_members
         WHERE id = ? AND room_id = ?
         LIMIT 1`,
        [parsed.data.target_member_id, roomId]
      );
      if (targetRows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy thành viên cần báo cáo trong phòng.' });
        return;
      }

      const target = targetRows[0];
      if (Number(target.user_id) === req.user!.id) {
        res.status(400).json({ error: 'Bạn không thể tự báo cáo chính mình.' });
        return;
      }

      const wasAnonymous = Boolean(target.is_anonymous);
      const [ins] = await pool.query<ResultSetHeader>(
        `INSERT INTO study_room_reports (room_id, reporter_id, reported_user_id, reason, was_anonymous, status)
         VALUES (?, ?, ?, ?, ?, 'OPEN')`,
        [roomId, req.user!.id, Number(target.user_id), parsed.data.reason, wasAnonymous]
      );

      await writeAuditLog({
        userId: req.user!.id,
        action: 'STUDY_ROOM_REPORT_CREATED',
        targetTable: 'study_room_reports',
        targetId: ins.insertId,
        newValue: {
          room_id: roomId,
          reported_member_id: Number(target.id),
          reported_user_id: Number(target.user_id),
          was_anonymous: wasAnonymous,
          reason: parsed.data.reason,
        },
      });

      // Tuyệt đối không lộ user_id thật trong phản hồi trả về client
      res.status(201).json({
        message: 'Đã ghi nhận báo cáo vi phạm. Đội ngũ kiểm duyệt sẽ xử lý kịp thời.',
        report_id: ins.insertId,
        status: 'OPEN',
      });
    } catch (error) {
      console.error('[social/rooms/:code/report] Error:', error);
      res.status(500).json({ error: 'Không thể gửi báo cáo vi phạm lúc này.' });
    }
  }
);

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
        `SELECT id, host_id, max_members, status FROM study_rooms WHERE id = ? LIMIT 1`,
        [roomId]
      );
      if (roomRows.length === 0 || String(roomRows[0].status) !== 'ACTIVE') {
        res.status(404).json({ error: 'Phòng học không tồn tại hoặc đã đóng.' });
        return;
      }

      const [myMemRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, is_banned FROM study_room_members WHERE room_id = ? AND user_id = ? LIMIT 1`,
        [roomId, req.user!.id]
      );
      if (myMemRows.length > 0 && Boolean(myMemRows[0].is_banned)) {
        res.status(403).json({ code: 'ROOM_BANNED', error: 'Bạn đã bị chặn khỏi phòng học này.' });
        return;
      }

      if (myMemRows.length === 0) {
        await pool.query(
          `INSERT IGNORE INTO study_room_members (room_id, user_id, member_role, checklist_json, peer_verified_count, focused_minutes)
           VALUES (?, ?, 'MEMBER', '[]', 0, 0)`,
          [roomId, req.user!.id]
        );
      }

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

      let peerVerifiedMemberId: number | null = null;
      if (parsed.data.peer_verify_member_id) {
        const [targetRows] = await pool.query<RowDataPacket[]>(
          `SELECT id, user_id FROM study_room_members
           WHERE id = ? AND room_id = ? AND is_banned = FALSE AND kicked_at IS NULL
           LIMIT 1`,
          [parsed.data.peer_verify_member_id, roomId]
        );
        if (targetRows.length > 0 && Number(targetRows[0].user_id) !== req.user!.id) {
          await pool.query(
            `UPDATE study_room_members SET peer_verified_count = peer_verified_count + 1 WHERE id = ?`,
            [Number(targetRows[0].id)]
          );
          peerVerifiedMemberId = Number(targetRows[0].id);
          await awardStudentXpAndStreak(Number(targetRows[0].user_id), 15);
        }
      } else if (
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
          await awardStudentXpAndStreak(parsed.data.peer_verify_user_id, 15);
        }
      }

      const [updatedRows] = await pool.query<RowDataPacket[]>(
        `SELECT m.id AS member_id, m.room_id, m.user_id, m.member_role,
                m.is_anonymous, m.anonymous_alias, m.checklist_json,
                m.peer_verified_count, m.focused_minutes,
                u.full_name, u.school_name, sp.class_name, sp.avatar_json
         FROM study_room_members m
         INNER JOIN users u ON u.id = m.user_id
         LEFT JOIN student_profiles sp ON sp.user_id = u.id
         WHERE m.room_id = ? AND m.is_banned = FALSE AND m.kicked_at IS NULL`,
        [roomId]
      );

      const safeMembers = updatedRows.map((m) =>
        serializeRoomMemberForViewer(
          m as unknown as RawRoomMemberRow,
          req.user!.id,
          Number(roomRows[0].host_id)
        )
      );

      res.status(200).json({
        message: 'Đã cập nhật checklist và xác nhận chéo trong phòng học!',
        room_id: roomId,
        peer_verified_member_id: peerVerifiedMemberId,
        members: safeMembers,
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
        `SELECT id, room_code, visibility FROM study_rooms WHERE ${isNumeric ? 'id = ?' : 'UPPER(room_code) = UPPER(?)'} LIMIT 1`,
        [isNumeric ? Number(roomIdOrCode) : roomIdOrCode]
      );

      let totalFocusedMinutes = minutes;
      let roomMemberIds: number[] = [];
      let myPeerVerifiedCount = 0;

      if (roomRows.length > 0) {
        const roomId = Number(roomRows[0].id);
        const roomCode = String(roomRows[0].room_code);
        await pool.query(
          `INSERT INTO study_room_members (room_id, user_id, member_role, checklist_json, peer_verified_count, focused_minutes)
           VALUES (?, ?, 'MEMBER', '[]', 0, ?)
           ON DUPLICATE KEY UPDATE focused_minutes = focused_minutes + VALUES(focused_minutes)`,
          [roomId, req.user!.id, minutes]
        );
        const [mRows] = await pool.query<RowDataPacket[]>(
          `SELECT user_id, focused_minutes, peer_verified_count
           FROM study_room_members
           WHERE room_id = ? AND is_banned = FALSE AND kicked_at IS NULL`,
          [roomId]
        );
        const liveUserIds = getLiveRoomUserIds(roomCode);
        roomMemberIds =
          liveUserIds.size > 0
            ? Array.from(liveUserIds)
            : mRows.map((m) => Number(m.user_id));
        const mine = mRows.find((m) => Number(m.user_id) === req.user!.id);
        totalFocusedMinutes = Number(mine?.focused_minutes || minutes);
        myPeerVerifiedCount = Number(mine?.peer_verified_count || 0);
      }

      const xpEarned = Math.min(60, Math.max(10, Math.round(minutes * 1.2)));
      const stats = await awardStudentXpAndStreak(req.user!.id, xpEarned);

      // Chống farm XP 1 mình (kể cả trong phòng Riêng tư): bắt buộc có ít nhất 1 bạn khác (khác user_id) trong phòng
      const otherMemberIds = Array.from(new Set(roomMemberIds.filter((id) => id !== req.user!.id)));
      let coopBonus: { awarded: boolean; bonus_xp: number; count_today: number; max_per_day: number } | null = null;
      if (minutes >= 25 && myPeerVerifiedCount >= 1 && otherMemberIds.length >= 1) {
        const friendIds = new Set(await getAcceptedFriendIds(req.user!.id));
        const hasAcceptedFriend = otherMemberIds.some((id) => friendIds.has(id));
        if (hasAcceptedFriend) {
          coopBonus = await applyCoopBonusXp(req.user!.id, xpEarned);
        }
      }

      const buddyStreak =
        otherMemberIds.length >= 1
          ? await recordBuddyStudyFromPomodoro(req.user!.id, roomMemberIds, minutes)
          : { updated_pairs: 0, milestone_xp: 0 };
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
