import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import { authenticateJWT, requireRoles, writeAuditLog } from '../../middleware/auth';
import { getArenaRankInfo } from '../../utils/arenaRank';
import {
  canViewPrivacyLevel,
  parseAchievementsJson,
  parsePrivacySettings,
  PrivacyViewer,
} from '../../utils/privacy';
import { sendNotification } from '../../utils/notify';

const router = Router();

// Bắt buộc đăng nhập cho toàn bộ phân hệ Cộng đồng Học thuật
router.use(authenticateJWT);

export const KUDOS_LABELS_VI: Record<
  'INSPIRING' | 'CONSISTENT' | 'EXAM_MASTER' | 'HELPFUL_PEER',
  string
> = {
  INSPIRING: 'Truyền cảm hứng',
  CONSISTENT: 'Bền bỉ mỗi ngày',
  EXAM_MASTER: 'Cao thủ giải đề',
  HELPFUL_PEER: 'Bạn học nhiệt tình',
};

const sendKudosSchema = z.object({
  kudos_type: z.enum(['INSPIRING', 'CONSISTENT', 'EXAM_MASTER', 'HELPFUL_PEER']),
});

function parseAvatarSafe(raw: unknown): Record<string, number> | null {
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

function getVietnamTodayYmd(): string {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

async function buildPrivacyViewer(req: Request): Promise<PrivacyViewer> {
  const u = req.user!;
  let linkedStudentIds: number[] = [];
  if (u.role === 'PARENT') {
    const [links] = await pool.query<RowDataPacket[]>(
      `SELECT student_id FROM parent_student_links WHERE parent_id = ? AND status = 'LINKED'`,
      [u.id]
    );
    linkedStudentIds = links.map((r) => Number(r.student_id));
  }
  return {
    id: u.id,
    role: u.role,
    enrollment_mode: u.enrollment_mode,
    school_id: u.school_id,
    school_verify_status: u.school_verify_status,
    linked_student_ids: linkedStudentIds,
  };
}

// GET /api/community/school-mates — Danh sách bạn cùng trường (chỉ học sinh đã VERIFIED cùng trường)
router.get('/school-mates', async (req: Request, res: Response): Promise<void> => {
  try {
    const viewer = await buildPrivacyViewer(req);
    const requestedSchoolId =
      req.user!.role === 'SUPER_ADMIN' && req.query.school_id
        ? Number(req.query.school_id)
        : req.user!.school_id;

    if (
      req.user!.role === 'STUDENT' &&
      req.user!.enrollment_mode !== 'SCHOOL'
    ) {
      res.status(200).json({
        mode_status: 'INDEPENDENT',
        school: null,
        available_classes: [],
        mates: [],
        message:
          'Bạn đang ở chế độ Học tự do theo Thành phố. Bạn có thể kết nối trường bất kỳ lúc nào tại Cài đặt Hồ sơ hoặc khám phá tab Học sinh Tiêu biểu Thành phố.',
      });
      return;
    }

    if (
      !requestedSchoolId ||
      (req.user!.role === 'STUDENT' && req.user!.school_verify_status !== 'VERIFIED')
    ) {
      let pendingSchool: Record<string, unknown> | null = null;
      if (requestedSchoolId) {
        const [sRows] = await pool.query<RowDataPacket[]>(
          `SELECT s.id, s.name, s.school_level, p.name AS province_name, d.name AS district_name
           FROM schools s
           INNER JOIN provinces p ON p.id = s.province_id
           LEFT JOIN districts d ON d.id = s.district_id
           WHERE s.id = ? LIMIT 1`,
          [requestedSchoolId]
        );
        pendingSchool = sRows[0] || null;
      }

      res.status(200).json({
        mode_status: req.user!.school_verify_status || 'PENDING',
        school: pendingSchool,
        available_classes: [],
        mates: [],
        message:
          'Hồ sơ trường học của bạn đang chờ Ban chuyên môn trường duyệt xác thực. Nhập Mã mời trường trong Cài đặt Hồ sơ để được xác thực tức thì!',
      });
      return;
    }

    const [schoolRows] = await pool.query<RowDataPacket[]>(
      `SELECT s.id, s.name, s.school_level, p.id AS province_id, p.name AS province_name, d.name AS district_name
       FROM schools s
       INNER JOIN provinces p ON p.id = s.province_id
       LEFT JOIN districts d ON d.id = s.district_id
       WHERE s.id = ?
       LIMIT 1`,
      [requestedSchoolId]
    );

    if (schoolRows.length === 0) {
      res.status(404).json({ error: 'Không tìm thấy thông tin trường học.' });
      return;
    }

    const gradeFilter = req.query.grade_level ? Number(req.query.grade_level) : null;
    const classFilter = req.query.class_name ? String(req.query.class_name).trim() : null;
    const q = req.query.q ? String(req.query.q).trim().toLowerCase() : null;

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT u.id, u.full_name, u.enrollment_mode, u.school_id, u.school_verify_status,
              sp.grade_level, sp.class_name, sp.avatar_json,
              sp.xp_points, sp.streak_days, sp.arena_points,
              sp.academic_rank_label, sp.academic_rank_verified,
              sp.bio, sp.privacy_settings_json
       FROM users u
       INNER JOIN roles r ON r.id = u.role_id
       INNER JOIN student_profiles sp ON sp.user_id = u.id
       WHERE u.school_id = ?
         AND u.enrollment_mode = 'SCHOOL'
         AND u.school_verify_status = 'VERIFIED'
         AND r.code = 'STUDENT'
         AND u.is_active = TRUE
       ORDER BY sp.grade_level ASC, sp.class_name ASC, sp.xp_points DESC`,
      [requestedSchoolId]
    );

    const classSet = new Set<string>();
    const mates: Array<Record<string, unknown>> = [];

    for (const r of rows) {
      const targetId = Number(r.id);
      const privacy = parsePrivacySettings(r.privacy_settings_json, 'SCHOOL');

      // Loại bỏ những bạn đặt identity = 'PRIVATE' khỏi danh sách bạn cùng trường
      if (privacy.identity === 'PRIVATE' && targetId !== viewer.id) {
        continue;
      }

      if (r.class_name && String(r.class_name).trim()) {
        classSet.add(String(r.class_name).trim());
      }

      const grade = Number(r.grade_level || 10);
      const cls = r.class_name ? String(r.class_name).trim() : null;
      const fullName = String(r.full_name);

      if (gradeFilter && grade >= 6 && grade <= 12 && grade !== gradeFilter) continue;
      if (classFilter && classFilter !== 'ALL' && cls !== classFilter) continue;
      if (
        q &&
        !fullName.toLowerCase().includes(q) &&
        !(cls || '').toLowerCase().includes(q)
      ) {
        continue;
      }

      const targetObj = {
        id: targetId,
        enrollment_mode: 'SCHOOL' as const,
        school_id: requestedSchoolId,
        school_verify_status: 'VERIFIED' as const,
      };
      const canSeeArena = canViewPrivacyLevel(privacy.arena_stats, targetObj, viewer);
      const arenaPts = Number(r.arena_points || 0);

      mates.push({
        user_id: targetId,
        is_me: targetId === viewer.id,
        full_name: fullName,
        grade_level: grade,
        class_name: cls,
        avatar_json: parseAvatarSafe(r.avatar_json),
        bio: r.bio ? String(r.bio) : null,
        school_id: requestedSchoolId,
        school_name: String(schoolRows[0].name),
        school_verify_status: 'VERIFIED',
        enrollment_mode: 'SCHOOL',
        arena_stats_visible: canSeeArena,
        xp_points: canSeeArena ? Number(r.xp_points || 0) : null,
        streak_days: canSeeArena ? Number(r.streak_days || 0) : null,
        arena_points: canSeeArena ? arenaPts : null,
        arena_tier: canSeeArena ? getArenaRankInfo(arenaPts).tier : null,
      });
    }

    res.status(200).json({
      mode_status: 'VERIFIED',
      school: schoolRows[0],
      available_classes: Array.from(classSet).sort(),
      mates,
    });
  } catch (error) {
    console.error('[community/school-mates] Error:', error);
    res.status(500).json({ error: 'Không thể tải danh sách bạn cùng trường.' });
  }
});

// GET /api/community/exemplary — Gương mặt Học sinh Tiêu biểu (Thành phố / Quận-Huyện / Trường)
router.get('/exemplary', async (req: Request, res: Response): Promise<void> => {
  try {
    const scopeRaw = String(req.query.scope || 'CITY').toUpperCase();
    const scope: 'CITY' | 'DISTRICT' | 'SCHOOL' =
      scopeRaw === 'DISTRICT' || scopeRaw === 'SCHOOL' ? scopeRaw : 'CITY';

    const catRaw = String(req.query.category || 'ARENA').toUpperCase();
    const category: 'ARENA' | 'DISCIPLINE' | 'BREAKTHROUGH' | 'ACADEMIC' =
      catRaw === 'DISCIPLINE' || catRaw === 'BREAKTHROUGH' || catRaw === 'ACADEMIC'
        ? catRaw
        : 'ARENA';

    const gradeFilter = req.query.grade_level ? Number(req.query.grade_level) : null;
    const validGrade =
      gradeFilter && Number.isInteger(gradeFilter) && gradeFilter >= 6 && gradeFilter <= 12
        ? gradeFilter
        : null;

    // Xác định province_id mặc định theo tỉnh của user hoặc Hà Nội
    let provinceId = req.query.province_id
      ? Number(req.query.province_id)
      : req.user!.province_id;

    if (!provinceId || !Number.isInteger(provinceId) || provinceId <= 0) {
      const [hnRows] = await pool.query<RowDataPacket[]>(
        `SELECT id FROM provinces WHERE code = 'HN' LIMIT 1`
      );
      provinceId = hnRows[0] ? Number(hnRows[0].id) : 1;
    }

    const districtId = req.query.district_id
      ? Number(req.query.district_id)
      : req.user!.district_id;

    if (scope === 'SCHOOL') {
      const targetSchoolId =
        req.user!.role === 'SUPER_ADMIN' && req.query.school_id
          ? Number(req.query.school_id)
          : req.user!.school_id;

      const canAccessSchoolScope =
        Boolean(targetSchoolId) &&
        (req.user!.role === 'SUPER_ADMIN' ||
          req.user!.role === 'SCHOOL_ADMIN' ||
          (req.user!.enrollment_mode === 'SCHOOL' &&
            req.user!.school_verify_status === 'VERIFIED'));

      if (!canAccessSchoolScope) {
        res.status(200).json({
          scope,
          category,
          province_id: provinceId,
          scope_locked: true,
          scope_locked_reason:
            'Phạm vi "Trong trường" chỉ dành cho học sinh đã xác thực trường. Bạn hãy chọn phạm vi "Toàn Thành phố" để xem bảng vinh danh chung!',
          entries: [],
        });
        return;
      }
    }

    const conditions: string[] = ["r.code = 'STUDENT'", 'u.is_active = TRUE'];
    const params: unknown[] = [];

    if (scope === 'SCHOOL') {
      const targetSchoolId =
        req.user!.role === 'SUPER_ADMIN' && req.query.school_id
          ? Number(req.query.school_id)
          : req.user!.school_id;
      conditions.push('u.school_id = ?');
      conditions.push("u.enrollment_mode = 'SCHOOL'");
      conditions.push("u.school_verify_status = 'VERIFIED'");
      params.push(targetSchoolId);
    } else {
      conditions.push('u.province_id = ?');
      params.push(provinceId);
      // Bao gồm bình đẳng cả Học sinh gắn trường đã VERIFIED và Học sinh tự do
      conditions.push(
        "((u.enrollment_mode = 'SCHOOL' AND u.school_verify_status = 'VERIFIED') OR u.enrollment_mode = 'INDEPENDENT')"
      );
      if (scope === 'DISTRICT' && districtId && Number.isInteger(districtId) && districtId > 0) {
        conditions.push('u.district_id = ?');
        params.push(districtId);
      }
    }

    if (validGrade !== null) {
      conditions.push('sp.grade_level = ?');
      params.push(validGrade);
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT u.id, u.full_name, u.province_id, p.name AS province_name,
              u.district_id, d.name AS district_name,
              u.school_id, sch.name AS official_school_name,
              u.enrollment_mode, u.school_verify_status,
              sp.grade_level, sp.class_name, sp.avatar_json,
              sp.xp_points, sp.streak_days, sp.arena_points, sp.arena_wins, sp.arena_matches,
              sp.academic_rank_label, sp.academic_rank_verified, sp.privacy_settings_json,
              COALESCE(pomo.focused_minutes, 0) AS focused_minutes,
              COALESCE(ex_all.exams_count, 0) AS exams_count,
              COALESCE(ex_all.avg_exam_score, 0) AS avg_exam_score,
              COALESCE(ex_30.recent_exams_count, 0) AS recent_exams_count,
              COALESCE(ex_30.max_recent_score, 0) AS max_recent_score,
              COALESCE(ex_30.min_recent_score, 0) AS min_recent_score,
              COALESCE(rp_30.avg_mastery, 0) AS recent_mastery_avg,
              (SELECT COUNT(*) FROM student_kudos sk WHERE sk.receiver_id = u.id) AS total_kudos
       FROM users u
       INNER JOIN roles r ON r.id = u.role_id
       INNER JOIN student_profiles sp ON sp.user_id = u.id
       LEFT JOIN provinces p ON p.id = u.province_id
       LEFT JOIN districts d ON d.id = u.district_id
       LEFT JOIN schools sch ON sch.id = u.school_id
       LEFT JOIN (
         SELECT user_id, SUM(focused_minutes) AS focused_minutes
         FROM study_room_members
         GROUP BY user_id
       ) pomo ON pomo.user_id = u.id
       LEFT JOIN (
         SELECT student_id, COUNT(*) AS exams_count, ROUND(AVG(score), 2) AS avg_exam_score
         FROM exam_submissions
         GROUP BY student_id
       ) ex_all ON ex_all.student_id = u.id
       LEFT JOIN (
         SELECT student_id,
                COUNT(*) AS recent_exams_count,
                MAX(score) AS max_recent_score,
                MIN(score) AS min_recent_score
         FROM exam_submissions
         WHERE submitted_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
         GROUP BY student_id
       ) ex_30 ON ex_30.student_id = u.id
       LEFT JOIN (
         SELECT student_id, ROUND(AVG(ai_mastery_score), 1) AS avg_mastery
         FROM reverse_proof_submissions
         WHERE submitted_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
         GROUP BY student_id
       ) rp_30 ON rp_30.student_id = u.id
       WHERE ${conditions.join(' AND ')}`,
      params
    );

    const metricKey: 'arena_stats' | 'academic_scores' =
      category === 'ARENA' || category === 'DISCIPLINE' ? 'arena_stats' : 'academic_scores';

    const eligible = rows.filter((r) => {
      const mode = String(r.enrollment_mode || 'INDEPENDENT');
      const priv = parsePrivacySettings(r.privacy_settings_json, mode);
      if (scope === 'SCHOOL') {
        return (
          (priv.identity === 'PUBLIC' || priv.identity === 'SCHOOL_ONLY') &&
          (priv[metricKey] === 'PUBLIC' || priv[metricKey] === 'SCHOOL_ONLY')
        );
      }
      // CITY hoặc DISTRICT: bắt buộc cả identity lẫn nhóm chỉ số đều đặt PUBLIC
      return priv.identity === 'PUBLIC' && priv[metricKey] === 'PUBLIC';
    });

    const scored = eligible.map((r) => {
      const arenaPoints = Number(r.arena_points || 0);
      const arenaWins = Number(r.arena_wins || 0);
      const arenaMatches = Number(r.arena_matches || 0);
      const streakDays = Number(r.streak_days || 0);
      const xpPoints = Number(r.xp_points || 0);
      const focusedMinutes = Number(r.focused_minutes || 0);
      const examsCount = Number(r.exams_count || 0);
      const avgExamScore = Number(r.avg_exam_score || 0);
      const recentExamsCount = Number(r.recent_exams_count || 0);
      const scoreGain =
        recentExamsCount >= 2
          ? Math.max(0, Number(r.max_recent_score || 0) - Number(r.min_recent_score || 0))
          : 0;
      const masteryAvg = Number(r.recent_mastery_avg || 0);

      let sortMetric = 0;
      let primaryBadge = '';
      let secondaryBadge = '';

      if (category === 'ARENA') {
        sortMetric = arenaPoints * 100 + arenaWins * 10 + arenaMatches;
        primaryBadge = `${arenaPoints.toLocaleString('vi-VN')} điểm Đấu trường`;
        secondaryBadge = `${arenaWins} trận Top 1 · ${arenaMatches} trận`;
      } else if (category === 'DISCIPLINE') {
        sortMetric = streakDays * 100 + focusedMinutes * 2 + xpPoints * 0.1;
        primaryBadge = `Streak ${streakDays} ngày liên tiếp`;
        secondaryBadge = `${xpPoints.toLocaleString('vi-VN')} XP · ${focusedMinutes} phút Pomodoro`;
      } else if (category === 'BREAKTHROUGH') {
        const breakthroughIndex = Number(
          (scoreGain * 12 + masteryAvg * 0.6 + recentExamsCount * 4 + avgExamScore * 2).toFixed(1)
        );
        sortMetric = breakthroughIndex;
        primaryBadge =
          scoreGain > 0
            ? `Tăng +${scoreGain.toFixed(2)} điểm đề (30 ngày)`
            : masteryAvg > 0
              ? `Kiểm tra thử ${masteryAvg}/100`
              : `Hoàn thành ${recentExamsCount || examsCount} đề luyện`;
        secondaryBadge = `Điểm TB ${avgExamScore.toFixed(2)}/10 · ${recentExamsCount || examsCount} đề gần đây`;
      } else {
        // ACADEMIC
        sortMetric = examsCount > 0 ? avgExamScore * 100 + Math.min(50, examsCount) : 0;
        primaryBadge =
          examsCount > 0 ? `Điểm TB ${avgExamScore.toFixed(2)} / 10` : 'Đang tích lũy bài thi';
        secondaryBadge = `${examsCount} đề chuẩn GDPT 2018 đã hoàn thành`;
      }

      const isSchoolMode =
        String(r.enrollment_mode) === 'SCHOOL' && String(r.school_verify_status) === 'VERIFIED';

      return {
        user_id: Number(r.id),
        full_name: String(r.full_name),
        grade_level: Number(r.grade_level || 10),
        class_name: isSchoolMode && r.class_name ? String(r.class_name) : null,
        enrollment_mode: isSchoolMode ? 'SCHOOL' : 'INDEPENDENT',
        school_id: isSchoolMode && r.school_id !== null ? Number(r.school_id) : null,
        school_name: isSchoolMode && r.official_school_name ? String(r.official_school_name) : null,
        school_verify_status: isSchoolMode ? 'VERIFIED' : 'UNVERIFIED',
        province_id: r.province_id !== null ? Number(r.province_id) : null,
        province_name: r.province_name ? String(r.province_name) : null,
        district_name: isSchoolMode && r.district_name ? String(r.district_name) : null,
        affiliation_label: isSchoolMode
          ? `${r.official_school_name}${r.class_name ? ` • Lớp ${r.class_name}` : ''}`
          : `Học sinh tự do • ${r.province_name || 'Việt Nam'}`,
        avatar_json: parseAvatarSafe(r.avatar_json),
        arena_points: arenaPoints,
        arena_tier: getArenaRankInfo(arenaPoints).tier,
        xp_points: xpPoints,
        streak_days: streakDays,
        focused_minutes: focusedMinutes,
        avg_exam_score: avgExamScore,
        exams_count: examsCount,
        total_kudos: Number(r.total_kudos || 0),
        primary_badge: primaryBadge,
        secondary_badge: secondaryBadge,
        sort_metric: sortMetric,
      };
    });

    scored.sort((a, b) => b.sort_metric - a.sort_metric || b.xp_points - a.xp_points);

    const entries = scored.slice(0, 50).map((item, idx) => ({
      rank: idx + 1,
      ...item,
    }));

    res.status(200).json({
      scope,
      category,
      province_id: provinceId,
      district_id: scope === 'DISTRICT' ? districtId : null,
      grade_level: validGrade,
      scope_locked: false,
      entries,
    });
  } catch (error) {
    console.error('[community/exemplary] Error:', error);
    res.status(500).json({ error: 'Không thể tải bảng Gương mặt Học sinh Tiêu biểu.' });
  }
});

// GET /api/community/inter-school-ranking?province_id=
// Xếp hạng công bằng theo điểm hoạt động bình quân / học sinh đã xác thực (Học sinh tự do KHÔNG cộng vào trường nào)
router.get('/inter-school-ranking', async (req: Request, res: Response): Promise<void> => {
  try {
    let provinceId = req.query.province_id
      ? Number(req.query.province_id)
      : req.user!.province_id;

    if (!provinceId || !Number.isInteger(provinceId) || provinceId <= 0) {
      const [hnRows] = await pool.query<RowDataPacket[]>(
        `SELECT id FROM provinces WHERE code = 'HN' LIMIT 1`
      );
      provinceId = hnRows[0] ? Number(hnRows[0].id) : 1;
    }

    const [provRows] = await pool.query<RowDataPacket[]>(
      `SELECT id, code, name FROM provinces WHERE id = ? LIMIT 1`,
      [provinceId]
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT s.id, s.name, s.school_level,
              p.name AS province_name, d.name AS district_name,
              COUNT(stu.id) AS verified_students_count,
              COALESCE(ROUND(AVG(sp.xp_points), 1), 0) AS avg_xp,
              COALESCE(ROUND(AVG(sp.arena_points), 1), 0) AS avg_arena_points,
              COALESCE(ROUND(AVG(sp.streak_days), 1), 0) AS avg_streak_days,
              COALESCE(SUM(pomo.focused_minutes), 0) AS total_pomodoro_minutes
       FROM schools s
       INNER JOIN provinces p ON p.id = s.province_id
       LEFT JOIN districts d ON d.id = s.district_id
       LEFT JOIN users stu
         ON stu.school_id = s.id
        AND stu.enrollment_mode = 'SCHOOL'
        AND stu.school_verify_status = 'VERIFIED'
        AND stu.is_active = TRUE
       LEFT JOIN roles r ON r.id = stu.role_id AND r.code = 'STUDENT'
       LEFT JOIN student_profiles sp ON sp.user_id = stu.id AND r.id IS NOT NULL
       LEFT JOIN (
         SELECT user_id, SUM(focused_minutes) AS focused_minutes
         FROM study_room_members
         GROUP BY user_id
       ) pomo ON pomo.user_id = sp.user_id
       WHERE s.province_id = ? AND s.is_verified = TRUE
       GROUP BY s.id, s.name, s.school_level, p.name, d.name`,
      [provinceId]
    );

    const ranked = rows
      .map((r) => {
        const count = Number(r.verified_students_count || 0);
        const avgXp = count > 0 ? Number(r.avg_xp || 0) : 0;
        const avgArena = count > 0 ? Number(r.avg_arena_points || 0) : 0;
        const avgStreak = count > 0 ? Number(r.avg_streak_days || 0) : 0;
        const totalPomo = count > 0 ? Number(r.total_pomodoro_minutes || 0) : 0;
        const avgPomo = count > 0 ? totalPomo / count : 0;

        // Công thức điểm bình quân trên mỗi học sinh xác thực (trường ít HS vẫn đua sòng phẳng với trường đông HS)
        const compositeScore =
          count > 0
            ? Number((avgXp * 0.35 + avgArena * 0.25 + avgPomo * 2.5 + avgStreak * 25).toFixed(1))
            : 0;

        return {
          school_id: Number(r.id),
          school_name: String(r.name),
          school_level: String(r.school_level),
          province_name: String(r.province_name),
          district_name: r.district_name ? String(r.district_name) : null,
          verified_students_count: count,
          avg_xp: avgXp,
          avg_arena_points: avgArena,
          avg_streak_days: avgStreak,
          total_pomodoro_minutes: totalPomo,
          composite_score: compositeScore,
        };
      })
      .sort(
        (a, b) =>
          Number(b.verified_students_count > 0) - Number(a.verified_students_count > 0) ||
          b.composite_score - a.composite_score ||
          b.verified_students_count - a.verified_students_count
      )
      .map((item, idx) => ({
        rank: idx + 1,
        ...item,
      }));

    res.status(200).json({
      province: provRows[0] || { id: provinceId, name: 'Thành phố Hà Nội' },
      schools: ranked,
    });
  } catch (error) {
    console.error('[community/inter-school-ranking] Error:', error);
    res.status(500).json({ error: 'Không thể tải Bảng xếp hạng Liên trường.' });
  }
});

// GET /api/community/students/:id — Hồ sơ Học sinh chi tiết (áp dụng Quyền riêng tư 3 nấc & khóa cứng PII/Nhật ký/AI gốc)
router.get('/students/:id', async (req: Request, res: Response): Promise<void> => {
  const targetId = Number(req.params.id);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    res.status(400).json({ error: 'Mã học sinh không hợp lệ.' });
    return;
  }

  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT u.id, u.full_name, u.province_id, p.name AS province_name,
              u.district_id, d.name AS district_name,
              u.school_id, sch.name AS official_school_name,
              u.enrollment_mode, u.school_verify_status,
              sp.grade_level, sp.target_exam, sp.class_name, sp.avatar_json,
              sp.xp_points, sp.streak_days, sp.arena_points, sp.arena_wins, sp.arena_matches,
              sp.academic_rank_label, sp.academic_rank_verified,
              sp.achievements_json, sp.bio, sp.privacy_settings_json
       FROM users u
       INNER JOIN roles r ON r.id = u.role_id
       INNER JOIN student_profiles sp ON sp.user_id = u.id
       LEFT JOIN provinces p ON p.id = u.province_id
       LEFT JOIN districts d ON d.id = u.district_id
       LEFT JOIN schools sch ON sch.id = u.school_id
       WHERE u.id = ? AND r.code = 'STUDENT' AND u.is_active = TRUE
       LIMIT 1`,
      [targetId]
    );

    if (rows.length === 0) {
      res.status(404).json({ error: 'Không tìm thấy hồ sơ học sinh.' });
      return;
    }

    const row = rows[0];
    const mode: 'SCHOOL' | 'INDEPENDENT' =
      String(row.enrollment_mode || 'INDEPENDENT') === 'SCHOOL' ? 'SCHOOL' : 'INDEPENDENT';
    const verifyStatus = String(row.school_verify_status || 'UNVERIFIED') as
      | 'UNVERIFIED'
      | 'PENDING'
      | 'VERIFIED';

    const privacy = parsePrivacySettings(row.privacy_settings_json, mode);
    const viewer = await buildPrivacyViewer(req);
    const targetObj = {
      id: targetId,
      enrollment_mode: mode,
      school_id: row.school_id !== null ? Number(row.school_id) : null,
      school_verify_status: verifyStatus,
    };

    const canIdentity = canViewPrivacyLevel(privacy.identity, targetObj, viewer);
    const canArena = canIdentity && canViewPrivacyLevel(privacy.arena_stats, targetObj, viewer);
    const canAcademic =
      canIdentity && canViewPrivacyLevel(privacy.academic_scores, targetObj, viewer);
    const canAchievements =
      canIdentity && canViewPrivacyLevel(privacy.achievements, targetObj, viewer);

    const privacyLocks = {
      identity: !canIdentity,
      arena_stats: !canArena,
      academic_scores: !canAcademic,
      achievements: !canAchievements,
    };

    // Thống kê lời cổ vũ (Kudos)
    const [kudosRows] = await pool.query<RowDataPacket[]>(
      `SELECT kudos_type, COUNT(*) AS cnt
       FROM student_kudos
       WHERE receiver_id = ?
       GROUP BY kudos_type`,
      [targetId]
    );
    const kudosCounts: Record<'INSPIRING' | 'CONSISTENT' | 'EXAM_MASTER' | 'HELPFUL_PEER', number> =
      {
        INSPIRING: 0,
        CONSISTENT: 0,
        EXAM_MASTER: 0,
        HELPFUL_PEER: 0,
      };
    for (const kr of kudosRows) {
      const kType = String(kr.kudos_type) as keyof typeof kudosCounts;
      if (kType in kudosCounts) {
        kudosCounts[kType] = Number(kr.cnt || 0);
      }
    }
    const totalKudos =
      kudosCounts.INSPIRING +
      kudosCounts.CONSISTENT +
      kudosCounts.EXAM_MASTER +
      kudosCounts.HELPFUL_PEER;

    const todayYmd = getVietnamTodayYmd();
    const [todayRows] = await pool.query<RowDataPacket[]>(
      `SELECT kudos_type FROM student_kudos
       WHERE sender_id = ? AND receiver_id = ? AND kudos_date = ?
       LIMIT 1`,
      [viewer.id, targetId, todayYmd]
    );

    if (!canIdentity) {
      res.status(200).json({
        student_id: targetId,
        is_self: viewer.id === targetId,
        privacy_locks: privacyLocks,
        identity: null,
        arena_stats: null,
        academic_scores: null,
        achievements: null,
        kudos_summary: {
          total: totalKudos,
          counts: kudosCounts,
        },
        already_kudosed_today: todayRows.length > 0,
        today_kudos_type: todayRows[0]?.kudos_type || null,
        match_compatibility: null,
      });
      return;
    }

    const isVerifiedSchool = mode === 'SCHOOL' && verifyStatus === 'VERIFIED';

    const identityPayload = {
      user_id: targetId,
      full_name: String(row.full_name),
      avatar_json: parseAvatarSafe(row.avatar_json),
      grade_level: Number(row.grade_level || 10),
      enrollment_mode: mode,
      school_id: mode === 'SCHOOL' && row.school_id !== null ? Number(row.school_id) : null,
      school_name:
        mode === 'SCHOOL' && row.official_school_name ? String(row.official_school_name) : null,
      school_verify_status: mode === 'SCHOOL' ? verifyStatus : 'UNVERIFIED',
      class_name: mode === 'SCHOOL' && row.class_name ? String(row.class_name) : null,
      province_id: row.province_id !== null ? Number(row.province_id) : null,
      province_name: row.province_name ? String(row.province_name) : null,
      district_name: isVerifiedSchool && row.district_name ? String(row.district_name) : null,
      affiliation_badge: isVerifiedSchool
        ? `${row.official_school_name}${row.class_name ? ` • Lớp ${row.class_name}` : ''}`
        : mode === 'SCHOOL'
          ? `${row.official_school_name || 'Trường học'} (Đang chờ duyệt)`
          : `Học sinh tự do • ${row.province_name || 'Việt Nam'}`,
      bio: row.bio ? String(row.bio) : null,
    };

    let arenaStatsPayload: Record<string, unknown> | null = null;
    if (canArena) {
      const [pomoRows] = await pool.query<RowDataPacket[]>(
        `SELECT COALESCE(SUM(focused_minutes), 0) AS focused_minutes
         FROM study_room_members
         WHERE user_id = ?`,
        [targetId]
      );
      const arenaPts = Number(row.arena_points || 0);
      arenaStatsPayload = {
        arena_rank: getArenaRankInfo(arenaPts),
        arena_points: arenaPts,
        arena_wins: Number(row.arena_wins || 0),
        arena_matches: Number(row.arena_matches || 0),
        xp_points: Number(row.xp_points || 0),
        streak_days: Number(row.streak_days || 0),
        focused_minutes: Number(pomoRows[0]?.focused_minutes || 0),
      };
    }

    let academicScoresPayload: Record<string, unknown> | null = null;
    if (canAcademic) {
      const [overallRows] = await pool.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS exams_completed, COALESCE(ROUND(AVG(score), 2), 0) AS avg_exam_score
         FROM exam_submissions
         WHERE student_id = ?`,
        [targetId]
      );
      const [subjectRows] = await pool.query<RowDataPacket[]>(
        `SELECT sg.subject_code,
                MAX(sg.subject_name) AS subject_name,
                COUNT(es.id) AS attempts,
                ROUND(AVG(es.score), 2) AS avg_score
         FROM exam_submissions es
         INNER JOIN exams e ON e.id = es.exam_id
         INNER JOIN subjects_grades sg ON sg.id = e.subject_grade_id
         WHERE es.student_id = ?
         GROUP BY sg.subject_code
         ORDER BY avg_score DESC, attempts DESC
         LIMIT 5`,
        [targetId]
      );

      academicScoresPayload = {
        exams_completed: Number(overallRows[0]?.exams_completed || 0),
        avg_exam_score: Number(overallRows[0]?.avg_exam_score || 0),
        subject_strengths: subjectRows.map((s) => ({
          subject_code: String(s.subject_code),
          subject_name: String(s.subject_name).replace(/\s+\d+$/, ''),
          attempts: Number(s.attempts || 0),
          avg_score: Number(s.avg_score || 0),
        })),
      };
    }

    let achievementsPayload: Record<string, unknown> | null = null;
    if (canAchievements) {
      achievementsPayload = {
        academic_rank_label: row.academic_rank_label ? String(row.academic_rank_label) : null,
        academic_rank_verified: Boolean(row.academic_rank_verified) && isVerifiedSchool,
        verification_badge_label:
          Boolean(row.academic_rank_verified) && isVerifiedSchool
            ? 'Trường xác nhận'
            : 'Tự khai',
        achievements_list: parseAchievementsJson(row.achievements_json, 6),
      };
    }

    // Tính độ tương hợp học tập an toàn (KHÔNG lộ bất kỳ con số hay nội dung ai_diagnoses gốc)
    let matchCompatibility: { compatibility_pct: number; hint: string } | null = null;
    if (viewer.role === 'STUDENT' && viewer.id !== targetId) {
      const [mySpRows] = await pool.query<RowDataPacket[]>(
        `SELECT grade_level, target_exam FROM student_profiles WHERE user_id = ? LIMIT 1`,
        [viewer.id]
      );
      if (mySpRows.length > 0) {
        const myGrade = Number(mySpRows[0].grade_level || 10);
        const targetGrade = Number(row.grade_level || 10);
        const diff = Math.abs(myGrade - targetGrade);
        let pct = diff === 0 ? 84 : diff === 1 ? 72 : 60;
        if (String(mySpRows[0].target_exam) === String(row.target_exam)) pct += 7;
        if (
          viewer.school_id &&
          row.school_id &&
          Number(viewer.school_id) === Number(row.school_id)
        ) {
          pct += 5;
        }
        pct = Math.min(98, pct);
        matchCompatibility = {
          compatibility_pct: pct,
          hint:
            diff === 0
              ? `Cùng khối lớp ${targetGrade} — rất phù hợp học nhóm Pomodoro & thi đấu Quiz`
              : 'Phù hợp trao đổi phương pháp ôn tập & thi đấu Đấu trường Quiz',
        };
      }
    }

    // Trạng thái kết nối Bạn học & Theo dõi giữa người xem và mục tiêu
    const [followerCntRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM user_follows WHERE following_id = ?`,
      [targetId]
    );
    const followerCount = Number(followerCntRows[0]?.cnt || 0);
    let isFollowing = false;
    let friendshipStatus: 'NONE' | 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'BLOCKED' = 'NONE';
    let friendshipId: number | null = null;
    let isRequester = false;
    let buddyStreak = 0;
    let isBlocked = false;
    let blockedByMe = false;

    if (viewer.id !== targetId) {
      const [fFollow] = await pool.query<RowDataPacket[]>(
        `SELECT id FROM user_follows WHERE follower_id = ? AND following_id = ? LIMIT 1`,
        [viewer.id, targetId]
      );
      isFollowing = fFollow.length > 0;

      const uA = Math.min(viewer.id, targetId);
      const uB = Math.max(viewer.id, targetId);
      const [frRows] = await pool.query<RowDataPacket[]>(
        `SELECT f.id, f.requester_id, f.status, COALESCE(sbs.current_streak, 0) AS buddy_streak
         FROM friendships f
         LEFT JOIN study_buddy_streaks sbs ON sbs.user_a_id = f.user_a_id AND sbs.user_b_id = f.user_b_id
         WHERE f.user_a_id = ? AND f.user_b_id = ?
         LIMIT 1`,
        [uA, uB]
      );
      if (frRows.length > 0) {
        const rawStatus = String(frRows[0].status || 'NONE');
        friendshipId = Number(frRows[0].id);
        friendshipStatus = rawStatus as 'NONE' | 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'BLOCKED';
        isRequester = Number(frRows[0].requester_id) === viewer.id;
        buddyStreak = Number(frRows[0].buddy_streak || 0);
        if (rawStatus === 'BLOCKED') {
          isBlocked = true;
          blockedByMe = isRequester;
        }
      }
    }

    const [allowRows] = await pool.query<RowDataPacket[]>(
      `SELECT allow_friend_requests,
              (focus_mode = TRUE AND (focus_mode_until IS NULL OR focus_mode_until > NOW())) AS is_focus_active
       FROM student_profiles
       WHERE user_id = ?
       LIMIT 1`,
      [targetId]
    );
    const allowFriendRequests =
      allowRows[0]?.allow_friend_requests !== 0 && allowRows[0]?.allow_friend_requests !== false;
    const isTargetFocusActive = Boolean(allowRows[0]?.is_focus_active);

    res.status(200).json({
      student_id: targetId,
      is_self: viewer.id === targetId,
      is_in_focus_mode: isTargetFocusActive,
      privacy_locks: privacyLocks,
      identity: identityPayload,
      arena_stats: arenaStatsPayload,
      academic_scores: academicScoresPayload,
      achievements: achievementsPayload,
      kudos_summary: {
        total: totalKudos,
        counts: kudosCounts,
      },
      already_kudosed_today: todayRows.length > 0,
      today_kudos_type: todayRows[0]?.kudos_type || null,
      match_compatibility: matchCompatibility,
      relationship_state: {
        is_following: isFollowing,
        follower_count: followerCount,
        friendship_status: friendshipStatus,
        friendship_id: friendshipId,
        is_requester: isRequester,
        buddy_streak: buddyStreak,
        can_request_friend:
          viewer.id !== targetId &&
          viewer.role === 'STUDENT' &&
          allowFriendRequests &&
          !isBlocked &&
          (friendshipStatus === 'NONE' || friendshipStatus === 'DECLINED'),
        allow_friend_requests: allowFriendRequests,
        is_blocked: isBlocked,
        blocked_by_me: blockedByMe,
      },
    });
  } catch (error) {
    console.error('[community/students/:id] Error:', error);
    res.status(500).json({ error: 'Không thể tải hồ sơ học sinh.' });
  }
});

// POST /api/community/students/:id/kudos — Gửi lời cổ vũ 1 chạm (chỉ STUDENT, tối đa 1 lượt/người/ngày, không bình luận tự do)
router.post(
  '/students/:id/kudos',
  requireRoles('STUDENT'),
  async (req: Request, res: Response): Promise<void> => {
    const receiverId = Number(req.params.id);
    if (!Number.isInteger(receiverId) || receiverId <= 0) {
      res.status(400).json({ error: 'Mã học sinh nhận cổ vũ không hợp lệ.' });
      return;
    }

    const senderId = req.user!.id;
    if (senderId === receiverId) {
      res.status(400).json({ error: 'Bạn không thể tự gửi lời cổ vũ cho chính mình.' });
      return;
    }

    const parsed = sendKudosSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Nhãn cổ vũ không hợp lệ (chỉ chấp nhận 4 nhãn tích cực chuẩn).',
      });
      return;
    }

    const kudosType = parsed.data.kudos_type;
    const todayYmd = getVietnamTodayYmd();

    try {
      const [targetRows] = await pool.query<RowDataPacket[]>(
        `SELECT u.id, u.full_name
         FROM users u
         INNER JOIN roles r ON r.id = u.role_id
         WHERE u.id = ? AND r.code = 'STUDENT' AND u.is_active = TRUE
         LIMIT 1`,
        [receiverId]
      );
      if (targetRows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy học sinh nhận cổ vũ.' });
        return;
      }

      const [existing] = await pool.query<RowDataPacket[]>(
        `SELECT id, kudos_type
         FROM student_kudos
         WHERE sender_id = ? AND receiver_id = ? AND kudos_date = ?
         LIMIT 1`,
        [senderId, receiverId, todayYmd]
      );
      if (existing.length > 0) {
        res.status(409).json({
          code: 'ALREADY_KUDOSED_TODAY',
          error: 'Hôm nay bạn đã gửi lời cổ vũ cho bạn học này rồi. Hẹn ngày mai tiếp tục cổ vũ nhau nhé!',
        });
        return;
      }

      try {
        await pool.query(
          `INSERT INTO student_kudos (sender_id, receiver_id, kudos_type, kudos_date)
           VALUES (?, ?, ?, ?)`,
          [senderId, receiverId, kudosType, todayYmd]
        );
      } catch (dbErr: unknown) {
        if (
          dbErr &&
          typeof dbErr === 'object' &&
          'code' in dbErr &&
          (dbErr as { code?: string }).code === 'ER_DUP_ENTRY'
        ) {
          res.status(409).json({
            code: 'ALREADY_KUDOSED_TODAY',
            error: 'Hôm nay bạn đã gửi lời cổ vũ cho bạn học này rồi.',
          });
          return;
        }
        throw dbErr;
      }

      await writeAuditLog({
        userId: senderId,
        action: 'SEND_STUDENT_KUDOS',
        targetTable: 'student_kudos',
        targetId: receiverId,
        newValue: { kudos_type: kudosType, kudos_date: todayYmd },
      });

      const labelVi = KUDOS_LABELS_VI[kudosType];
      const [recFocusRows] = await pool.query<RowDataPacket[]>(
        `SELECT (focus_mode = TRUE AND (focus_mode_until IS NULL OR focus_mode_until > NOW())) AS is_focus_active
         FROM student_profiles
         WHERE user_id = ?
         LIMIT 1`,
        [receiverId]
      );
      const receiverInFocus = Boolean(recFocusRows[0]?.is_focus_active);
      void sendNotification({
        userId: receiverId,
        type: 'SOCIAL',
        title: `${req.user!.full_name} vừa gửi lời cổ vũ "${labelVi}" cho bạn!`,
        body: `Một người bạn trên KIOSTUDY rất ấn tượng với nỗ lực học tập của bạn. Tiếp tục giữ vững phong độ nhé!`,
        linkUrl: `/community/students/${receiverId}`,
        createdBy: senderId,
        silentInFocus: receiverInFocus,
      });

      const [kudosRows] = await pool.query<RowDataPacket[]>(
        `SELECT kudos_type, COUNT(*) AS cnt
         FROM student_kudos
         WHERE receiver_id = ?
         GROUP BY kudos_type`,
        [receiverId]
      );
      const counts: Record<'INSPIRING' | 'CONSISTENT' | 'EXAM_MASTER' | 'HELPFUL_PEER', number> = {
        INSPIRING: 0,
        CONSISTENT: 0,
        EXAM_MASTER: 0,
        HELPFUL_PEER: 0,
      };
      for (const kr of kudosRows) {
        const kt = String(kr.kudos_type) as keyof typeof counts;
        if (kt in counts) counts[kt] = Number(kr.cnt || 0);
      }

      res.status(201).json({
        message: `Đã gửi lời cổ vũ "${labelVi}" tới ${targetRows[0].full_name}!`,
        already_kudosed_today: true,
        today_kudos_type: kudosType,
        kudos_summary: {
          total: counts.INSPIRING + counts.CONSISTENT + counts.EXAM_MASTER + counts.HELPFUL_PEER,
          counts,
        },
      });
    } catch (error) {
      console.error('[community/kudos] Error:', error);
      res.status(500).json({ error: 'Không thể gửi lời cổ vũ lúc này.' });
    }
  }
);

export default router;
