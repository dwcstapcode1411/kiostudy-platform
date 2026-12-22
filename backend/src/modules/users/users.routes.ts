import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import {
  authenticateJWT,
  requireRoles,
  writeAuditLog,
} from '../../middleware/auth';
import { getUserEffectivePlan } from '../../utils/studentStats';

const router = Router();

const updateAvatarSchema = z.object({
  hair: z.coerce.number().int().positive().optional(),
  face: z.coerce.number().int().positive().optional(),
  outfit: z.coerce.number().int().positive().optional(),
  accessory: z.coerce.number().int().positive().optional(),
  frame: z.coerce.number().int().positive().optional(),
});

const parentLinkSchema = z.object({
  invite_code: z.string().trim().min(4, 'Mã liên kết không hợp lệ').max(32),
  relationship: z.string().trim().min(2).max(60).optional().default('Phụ huynh'),
});

// GET /api/users/avatar-items
router.get(
  '/avatar-items',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const [items] = await pool.query<RowDataPacket[]>(
        `SELECT id, slot, name, svg_code, unlock_xp, is_premium
         FROM avatar_items
         ORDER BY FIELD(slot, 'HAIR', 'FACE', 'OUTFIT', 'ACCESSORY', 'FRAME'), unlock_xp ASC, id ASC`
      );

      let userXp = 0;
      let currentAvatar: Record<string, number> | null = null;

      const [spRows] = await pool.query<RowDataPacket[]>(
        `SELECT xp_points, avatar_json FROM student_profiles WHERE user_id = ? LIMIT 1`,
        [req.user!.id]
      );
      if (spRows.length > 0) {
        userXp = Number(spRows[0].xp_points || 0);
        currentAvatar = spRows[0].avatar_json || null;
      }

      const plan = await getUserEffectivePlan(req.user!.id, req.user!.role);
      const hasPremium = plan.effective_tier === 'PRO' || plan.effective_tier === 'PLUS';

      const enriched = items.map((item) => {
        const unlockXp = Number(item.unlock_xp || 0);
        const isPremium = Boolean(item.is_premium);
        const unlocked =
          userXp >= unlockXp && (!isPremium || hasPremium || req.user!.role === 'SUPER_ADMIN');
        return {
          id: Number(item.id),
          slot: String(item.slot),
          name: String(item.name),
          svg_code: String(item.svg_code),
          unlock_xp: unlockXp,
          is_premium: isPremium,
          unlocked,
        };
      });

      res.status(200).json({
        xp_points: userXp,
        current_avatar: currentAvatar,
        items: enriched,
      });
    } catch (error) {
      console.error('[users/avatar-items] Error:', error);
      res.status(500).json({ error: 'Không thể tải danh sách vật phẩm Avatar Gen Z.' });
    }
  }
);

// PUT /api/users/avatar
router.put(
  '/avatar',
  authenticateJWT,
  requireRoles('STUDENT', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = updateAvatarSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Dữ liệu tùy biến Avatar không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const slotMap: Record<keyof z.infer<typeof updateAvatarSchema>, string> = {
      hair: 'HAIR',
      face: 'FACE',
      outfit: 'OUTFIT',
      accessory: 'ACCESSORY',
      frame: 'FRAME',
    };

    const chosenEntries = Object.entries(parsed.data).filter(
      ([, v]) => typeof v === 'number'
    ) as Array<[keyof typeof slotMap, number]>;

    if (chosenEntries.length === 0) {
      res.status(400).json({ error: 'Vui lòng chọn ít nhất một lớp Avatar để cập nhật.' });
      return;
    }

    try {
      const [spRows] = await pool.query<RowDataPacket[]>(
        `SELECT xp_points, avatar_json FROM student_profiles WHERE user_id = ? LIMIT 1`,
        [req.user!.id]
      );
      if (spRows.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy hồ sơ học sinh.' });
        return;
      }

      const userXp = Number(spRows[0].xp_points || 0);
      const existingAvatar: Record<string, number> =
        (spRows[0].avatar_json && typeof spRows[0].avatar_json === 'object'
          ? spRows[0].avatar_json
          : {}) as Record<string, number>;

      const itemIds = chosenEntries.map(([, id]) => id);
      const [itemRows] = await pool.query<RowDataPacket[]>(
        `SELECT id, slot, name, unlock_xp, is_premium
         FROM avatar_items
         WHERE id IN (?)`,
        [itemIds]
      );

      const itemById = new Map<number, RowDataPacket>();
      for (const r of itemRows) {
        itemById.set(Number(r.id), r);
      }

      const plan = await getUserEffectivePlan(req.user!.id, req.user!.role);
      const hasPremium = plan.effective_tier === 'PRO' || plan.effective_tier === 'PLUS';

      const updatedAvatar: Record<string, number> = { ...existingAvatar };
      for (const [key, itemId] of chosenEntries) {
        const item = itemById.get(itemId);
        if (!item) {
          res.status(404).json({ error: `Không tìm thấy vật phẩm Avatar #${itemId}.` });
          return;
        }
        if (String(item.slot) !== slotMap[key]) {
          res.status(400).json({
            error: `Vật phẩm "${item.name}" thuộc slot ${item.slot}, không khớp với ${key}.`,
          });
          return;
        }
        const requiredXp = Number(item.unlock_xp || 0);
        if (userXp < requiredXp) {
          res.status(403).json({
            error: `Bạn cần tối thiểu ${requiredXp} XP để mở khóa "${item.name}" (hiện có ${userXp} XP).`,
          });
          return;
        }
        if (Boolean(item.is_premium) && !hasPremium && req.user!.role !== 'SUPER_ADMIN') {
          res.status(403).json({
            error: `Vật phẩm "${item.name}" yêu cầu gói Plus/Pro hoặc đang trong thời gian dùng thử.`,
          });
          return;
        }
        updatedAvatar[key] = itemId;
      }

      await pool.query(
        `UPDATE student_profiles SET avatar_json = ? WHERE user_id = ?`,
        [JSON.stringify(updatedAvatar), req.user!.id]
      );

      await writeAuditLog({
        userId: req.user!.id,
        action: 'UPDATE_AVATAR',
        targetTable: 'student_profiles',
        targetId: req.user!.id,
        oldValue: existingAvatar,
        newValue: updatedAvatar,
      });

      res.status(200).json({
        message: 'Đã cập nhật Avatar Gen Z thành công!',
        avatar_json: updatedAvatar,
        xp_points: userXp,
      });
    } catch (error) {
      console.error('[users/avatar] Error:', error);
      res.status(500).json({ error: 'Không thể cập nhật Avatar Gen Z.' });
    }
  }
);

// POST /api/users/parent/link
router.post(
  '/parent/link',
  authenticateJWT,
  requireRoles('PARENT', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = parentLinkSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Mã liên kết học sinh không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const inviteCode = parsed.data.invite_code.toUpperCase();
    const relationship = parsed.data.relationship;

    try {
      const [links] = await pool.query<RowDataPacket[]>(
        `SELECT psl.id, psl.parent_id, psl.student_id, psl.status,
                s.full_name AS student_name, s.email AS student_email, s.school_name AS student_school
         FROM parent_student_links psl
         INNER JOIN users s ON s.id = psl.student_id
         WHERE psl.invite_code = ?
         LIMIT 1`,
        [inviteCode]
      );

      if (links.length === 0) {
        res.status(404).json({ error: 'Không tìm thấy mã liên kết này trong hệ thống.' });
        return;
      }

      const row = links[0];
      if (row.status === 'LINKED' && row.parent_id && Number(row.parent_id) !== req.user!.id) {
        res.status(409).json({
          error: 'Mã liên kết này đã thuộc về một tài khoản phụ huynh khác.',
        });
        return;
      }

      await pool.query(
        `UPDATE parent_student_links
         SET parent_id = ?, relationship = ?, status = 'LINKED', linked_at = NOW()
         WHERE id = ?`,
        [req.user!.id, relationship, row.id]
      );

      await writeAuditLog({
        userId: req.user!.id,
        action: 'PARENT_LINK_STUDENT',
        targetTable: 'parent_student_links',
        targetId: row.id,
        oldValue: { status: row.status, parent_id: row.parent_id },
        newValue: { status: 'LINKED', parent_id: req.user!.id, invite_code: inviteCode },
      });

      res.status(200).json({
        message: `Đã liên kết thành công với học sinh ${row.student_name}!`,
        link: {
          id: Number(row.id),
          invite_code: inviteCode,
          relationship,
          status: 'LINKED',
          student_id: Number(row.student_id),
          student_name: String(row.student_name),
          student_email: String(row.student_email),
          student_school: row.student_school ? String(row.student_school) : null,
        },
      });
    } catch (error) {
      console.error('[users/parent/link] Error:', error);
      res.status(500).json({ error: 'Không thể liên kết tài khoản Phụ huynh – Học sinh.' });
    }
  }
);

// GET /api/users/dashboard-summary
router.get(
  '/dashboard-summary',
  authenticateJWT,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const userId = req.user!.id;
      const role = req.user!.role;
      const subscription = await getUserEffectivePlan(userId, role);

      let targetStudentId: number | null = role === 'STUDENT' ? userId : null;
      let linkedStudents: RowDataPacket[] = [];

      if (role === 'PARENT') {
        const [links] = await pool.query<RowDataPacket[]>(
          `SELECT s.id, s.full_name, s.school_name, psl.invite_code, psl.status,
                  sp.grade_level, sp.xp_points, sp.streak_days
           FROM parent_student_links psl
           INNER JOIN users s ON s.id = psl.student_id
           LEFT JOIN student_profiles sp ON sp.user_id = s.id
           WHERE psl.parent_id = ? AND psl.status = 'LINKED'`,
          [userId]
        );
        linkedStudents = links;
        if (links.length > 0) {
          targetStudentId = Number(links[0].id);
        }
      }

      let studentProfile: RowDataPacket | null = null;
      let recentDiagnoses: RowDataPacket[] = [];
      let studyStats = {
        exams_completed: 0,
        avg_exam_score: 0,
        focused_minutes: 0,
        quiz_arenas_played: 0,
        active_contracts: 0,
      };

      if (targetStudentId) {
        const [spRows] = await pool.query<RowDataPacket[]>(
          `SELECT user_id, grade_level, target_exam, xp_points, streak_days, last_study_date, avatar_json
           FROM student_profiles
           WHERE user_id = ?
           LIMIT 1`,
          [targetStudentId]
        );
        studentProfile = spRows[0] || null;

        const [diagRows] = await pool.query<RowDataPacket[]>(
          `SELECT d.id, d.source_type, d.summary_text,
                  d.concept_gap_pct, d.operation_gap_pct, d.comprehension_gap_pct,
                  d.root_cause, d.recommended_topics_json, d.ai_provider_mode, d.created_at,
                  sg.subject_name, sg.grade_level
           FROM ai_diagnoses d
           LEFT JOIN subjects_grades sg ON sg.id = d.subject_grade_id
           WHERE d.student_id = ?
           ORDER BY d.created_at DESC
           LIMIT 5`,
          [targetStudentId]
        );
        recentDiagnoses = diagRows;

        const [statsRows] = await pool.query<RowDataPacket[]>(
          `SELECT
             (SELECT COUNT(*) FROM exam_submissions WHERE student_id = ?) AS exams_completed,
             (SELECT COALESCE(ROUND(AVG(score), 2), 0) FROM exam_submissions WHERE student_id = ?) AS avg_exam_score,
             (SELECT COALESCE(SUM(focused_minutes), 0) FROM study_room_members WHERE user_id = ?) AS focused_minutes,
             (SELECT COUNT(*) FROM quiz_attempts WHERE student_id = ?) AS quiz_arenas_played,
             (SELECT COUNT(*) FROM contracts_3party WHERE student_id = ? AND status IN ('ESCROW_PAID','IN_PROGRESS')) AS active_contracts`,
          [targetStudentId, targetStudentId, targetStudentId, targetStudentId, targetStudentId]
        );
        if (statsRows[0]) {
          studyStats = {
            exams_completed: Number(statsRows[0].exams_completed || 0),
            avg_exam_score: Number(statsRows[0].avg_exam_score || 0),
            focused_minutes: Number(statsRows[0].focused_minutes || 0),
            quiz_arenas_played: Number(statsRows[0].quiz_arenas_played || 0),
            active_contracts: Number(statsRows[0].active_contracts || 0),
          };
        }
      }

      res.status(200).json({
        user: req.user,
        xp_points: studentProfile ? Number(studentProfile.xp_points || 0) : 0,
        streak_days: studentProfile ? Number(studentProfile.streak_days || 0) : 0,
        student_profile: studentProfile,
        linked_students: linkedStudents,
        subscription,
        recent_diagnoses: recentDiagnoses,
        study_stats: studyStats,
      });
    } catch (error) {
      console.error('[users/dashboard-summary] Error:', error);
      res.status(500).json({ error: 'Không thể tải bảng tổng quan học tập.' });
    }
  }
);

export default router;
