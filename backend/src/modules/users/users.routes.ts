import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import {
  authenticateJWT,
  requireRoles,
  writeAuditLog,
} from '../../middleware/auth';
import { getEffectiveUserPlan, getUserEffectivePlan, hasPlanAccess } from '../../utils/studentStats';
import { getArenaRankInfo } from '../../utils/arenaRank';
import { sendNotification } from '../../utils/notify';
import { fetchFullUserProfile } from '../../routes/auth';
import {
  parseAchievementsJson,
  parsePrivacySettings,
  sanitizePlainText,
} from '../../utils/privacy';

const router = Router();

const privacyLevelEnum = z.enum(['PUBLIC', 'SCHOOL_ONLY', 'PRIVATE']);

const profileSettingsSchema = z.object({
  enrollment_mode: z.enum(['SCHOOL', 'INDEPENDENT']).optional(),
  province_id: z.coerce.number().int().positive().optional().nullable(),
  district_id: z.coerce.number().int().positive().optional().nullable(),
  school_id: z.coerce.number().int().positive().optional().nullable(),
  school_join_code: z.string().trim().max(32).optional().nullable(),
  grade_level: z.coerce.number().int().min(6).max(12).optional(),
  class_name: z.string().trim().max(32).optional().nullable(),
  bio: z.string().trim().max(240).optional().nullable(),
  academic_rank_label: z.string().trim().max(60).optional().nullable(),
  achievements_json: z.array(z.string().max(100)).max(6).optional(),
  privacy_settings_json: z
    .object({
      identity: privacyLevelEnum,
      arena_stats: privacyLevelEnum,
      academic_scores: privacyLevelEnum,
      achievements: privacyLevelEnum,
    })
    .optional(),
  focus_mode: z.boolean().optional(),
  allow_friend_requests: z.boolean().optional(),
});

const joinSchoolByCodeSchema = z.object({
  join_code: z.string().trim().min(3, 'Vui lòng nhập Mã mời trường').max(32),
  class_name: z.string().trim().max(32).optional().nullable(),
});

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

      const [invRows] = await pool.query<RowDataPacket[]>(
        `SELECT avatar_item_id FROM student_avatar_inventory WHERE user_id = ?`,
        [req.user!.id]
      );
      const ownedSet = new Set<number>(invRows.map((r) => Number(r.avatar_item_id)));

      // Bổ sung các món đang mặc sẵn trong avatar_json vào danh sách sở hữu để đồng bộ tuyệt đối
      if (currentAvatar && typeof currentAvatar === 'object') {
        for (const val of Object.values(currentAvatar)) {
          const id = Number(val);
          if (Number.isInteger(id) && id > 0) ownedSet.add(id);
        }
      }

      const plan = await getEffectiveUserPlan(pool, req.user!.id, req.user!.role);
      const hasPlusAccess =
        hasPlanAccess(plan.effective_tier, 'PLUS') || req.user!.role === 'SUPER_ADMIN';

      const ownedItemIds: number[] = [];
      const enriched = items.map((item) => {
        const id = Number(item.id);
        const unlockXp = Number(item.unlock_xp || 0);
        const isPremium = Boolean(item.is_premium);
        const planUnlocked = !isPremium || hasPlusAccess;
        const owned = (unlockXp === 0 && planUnlocked) || ownedSet.has(id);
        if (owned) ownedItemIds.push(id);
        const canEquip = planUnlocked && (owned || unlockXp === 0 || userXp >= unlockXp);
        return {
          id,
          slot: String(item.slot),
          name: String(item.name),
          svg_code: String(item.svg_code),
          unlock_xp: unlockXp,
          is_premium: isPremium,
          requires_plus: isPremium,
          plan_unlocked: planUnlocked,
          owned,
          can_equip: canEquip,
          unlocked: canEquip,
        };
      });

      res.status(200).json({
        xp_points: userXp,
        current_xp: userXp,
        current_plan: plan.plan_code,
        effective_tier: plan.effective_tier,
        has_premium: hasPlusAccess,
        current_avatar: currentAvatar,
        owned_item_ids: ownedItemIds,
        items: enriched,
      });
    } catch (error) {
      console.error('[users/avatar-items] Error:', error);
      res.status(500).json({ error: 'Không thể tải danh sách vật phẩm Avatar.' });
    }
  }
);

// POST /api/users/avatar-items/:itemId/purchase — Mua lẻ 1 vật phẩm bằng XP (Transaction FOR UPDATE)
router.post(
  '/avatar-items/:itemId/purchase',
  authenticateJWT,
  requireRoles('STUDENT', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const itemId = Number(req.params.itemId);
    if (!Number.isInteger(itemId) || itemId <= 0) {
      res.status(400).json({ error: 'Mã vật phẩm không hợp lệ.' });
      return;
    }

    let conn: PoolConnection | null = null;
    try {
      conn = await pool.getConnection();
      await conn.beginTransaction();

      const [spRows] = await conn.query<RowDataPacket[]>(
        `SELECT xp_points, avatar_json FROM student_profiles WHERE user_id = ? FOR UPDATE`,
        [req.user!.id]
      );
      if (spRows.length === 0) {
        await conn.rollback();
        conn.release();
        res.status(404).json({ error: 'Không tìm thấy hồ sơ học sinh.' });
        return;
      }

      const [itemRows] = await conn.query<RowDataPacket[]>(
        `SELECT id, slot, name, svg_code, unlock_xp, is_premium FROM avatar_items WHERE id = ? LIMIT 1`,
        [itemId]
      );
      if (itemRows.length === 0) {
        await conn.rollback();
        conn.release();
        res.status(404).json({ error: `Không tìm thấy vật phẩm #${itemId}.` });
        return;
      }

      const item = itemRows[0];
      const unlockXp = Number(item.unlock_xp || 0);
      const isPremium = Boolean(item.is_premium);
      const currentXp = Number(spRows[0].xp_points || 0);

      const [invRows] = await conn.query<RowDataPacket[]>(
        `SELECT avatar_item_id FROM student_avatar_inventory WHERE user_id = ?`,
        [req.user!.id]
      );
      const ownedSet = new Set<number>(invRows.map((r) => Number(r.avatar_item_id)));

      if (unlockXp === 0 || ownedSet.has(itemId)) {
        await conn.query(
          `INSERT IGNORE INTO student_avatar_inventory (user_id, avatar_item_id, xp_spent) VALUES (?, ?, 0)`,
          [req.user!.id, itemId]
        );
        ownedSet.add(itemId);
        await conn.commit();
        conn.release();
        conn = null;
        res.status(200).json({
          message: `Bạn đã sở hữu "${item.name}" từ trước (không trừ thêm XP).`,
          already_owned: true,
          xp_points: currentXp,
          xp_spent: 0,
          owned_item_ids: Array.from(ownedSet),
          item: {
            id: Number(item.id),
            slot: String(item.slot),
            name: String(item.name),
            unlock_xp: unlockXp,
            is_premium: isPremium,
            owned: true,
          },
        });
        return;
      }

      const plan = await getEffectiveUserPlan(conn, req.user!.id, req.user!.role);
      const hasPremium =
        hasPlanAccess(plan.effective_tier, 'PLUS') || req.user!.role === 'SUPER_ADMIN';

      if (isPremium && !hasPremium) {
        await conn.rollback();
        conn.release();
        res.status(403).json({
          code: 'PREMIUM_REQUIRED',
          error: `Vật phẩm "${item.name}" yêu cầu gói Plus hoặc Pro để mở khóa.`,
        });
        return;
      }

      if (currentXp < unlockXp) {
        const missing = unlockXp - currentXp;
        await conn.rollback();
        conn.release();
        res.status(400).json({
          code: 'INSUFFICIENT_XP',
          error: `Bạn còn thiếu ${missing} XP để mua "${item.name}" (cần ${unlockXp} XP, hiện có ${currentXp} XP).`,
          required_xp: unlockXp,
          current_xp: currentXp,
          missing_xp: missing,
        });
        return;
      }

      const newXp = currentXp - unlockXp;
      await conn.query(
        `UPDATE student_profiles SET xp_points = ? WHERE user_id = ?`,
        [newXp, req.user!.id]
      );
      await conn.query(
        `INSERT INTO student_avatar_inventory (user_id, avatar_item_id, xp_spent) VALUES (?, ?, ?)`,
        [req.user!.id, itemId, unlockXp]
      );
      ownedSet.add(itemId);

      await conn.commit();
      conn.release();
      conn = null;

      await writeAuditLog({
        userId: req.user!.id,
        action: 'PURCHASE_AVATAR_ITEM',
        targetTable: 'student_avatar_inventory',
        targetId: itemId,
        oldValue: { xp_points: currentXp },
        newValue: { xp_points: newXp, avatar_item_id: itemId, xp_spent: unlockXp },
      });

      res.status(200).json({
        message: `Đã mua "${item.name}" thành công (-${unlockXp} XP)!`,
        xp_points: newXp,
        xp_spent: unlockXp,
        owned_item_ids: Array.from(ownedSet),
        item: {
          id: Number(item.id),
          slot: String(item.slot),
          name: String(item.name),
          unlock_xp: unlockXp,
          is_premium: isPremium,
          owned: true,
        },
      });
    } catch (error) {
      if (conn) {
        await conn.rollback();
        conn.release();
      }
      console.error('[users/avatar-items/purchase] Error:', error);
      res.status(500).json({ error: 'Không thể mua vật phẩm Avatar lúc này.' });
    }
  }
);

// PUT /api/users/avatar — Mua các món chưa sở hữu (trừ XP) & Lưu cấu hình Avatar trong 1 Transaction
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

    let conn: PoolConnection | null = null;
    try {
      conn = await pool.getConnection();
      await conn.beginTransaction();

      const [spRows] = await conn.query<RowDataPacket[]>(
        `SELECT xp_points, avatar_json FROM student_profiles WHERE user_id = ? FOR UPDATE`,
        [req.user!.id]
      );
      if (spRows.length === 0) {
        await conn.rollback();
        conn.release();
        res.status(404).json({ error: 'Không tìm thấy hồ sơ học sinh.' });
        return;
      }

      const currentXp = Number(spRows[0].xp_points || 0);
      const existingAvatar: Record<string, number> =
        (spRows[0].avatar_json && typeof spRows[0].avatar_json === 'object'
          ? spRows[0].avatar_json
          : {}) as Record<string, number>;

      const itemIds = Array.from(new Set(chosenEntries.map(([, id]) => id)));
      const [itemRows] = await conn.query<RowDataPacket[]>(
        `SELECT id, slot, name, unlock_xp, is_premium
         FROM avatar_items
         WHERE id IN (?)`,
        [itemIds]
      );

      const itemById = new Map<number, RowDataPacket>();
      for (const r of itemRows) {
        itemById.set(Number(r.id), r);
      }

      const [invRows] = await conn.query<RowDataPacket[]>(
        `SELECT avatar_item_id FROM student_avatar_inventory WHERE user_id = ?`,
        [req.user!.id]
      );
      const ownedSet = new Set<number>(invRows.map((r) => Number(r.avatar_item_id)));

      const plan = await getEffectiveUserPlan(conn, req.user!.id, req.user!.role);
      const hasPremium =
        hasPlanAccess(plan.effective_tier, 'PLUS') || req.user!.role === 'SUPER_ADMIN';

      const updatedAvatar: Record<string, number> = { ...existingAvatar };
      const itemsToPurchase: Array<{ id: number; name: string; cost: number }> = [];
      const seenToBuy = new Set<number>();

      for (const [key, itemId] of chosenEntries) {
        const item = itemById.get(itemId);
        if (!item) {
          await conn.rollback();
          conn.release();
          res.status(404).json({ error: `Không tìm thấy vật phẩm Avatar #${itemId}.` });
          return;
        }
        if (String(item.slot) !== slotMap[key]) {
          await conn.rollback();
          conn.release();
          res.status(400).json({
            error: `Vật phẩm "${item.name}" thuộc mục ${item.slot}, không khớp với ${key}.`,
          });
          return;
        }

        const unlockXp = Number(item.unlock_xp || 0);
        const isPremium = Boolean(item.is_premium);
        if (isPremium && !hasPremium) {
          await conn.rollback();
          conn.release();
          res.status(403).json({
            code: 'PREMIUM_REQUIRED',
            error: `Vật phẩm "${item.name}" yêu cầu gói Plus hoặc Pro để mở khóa.`,
          });
          return;
        }

        const alreadyOwned = unlockXp === 0 || ownedSet.has(itemId);
        if (!alreadyOwned) {
          if (!seenToBuy.has(itemId)) {
            seenToBuy.add(itemId);
            itemsToPurchase.push({ id: itemId, name: String(item.name), cost: unlockXp });
          }
        }

        updatedAvatar[key] = itemId;
      }

      const totalXpCost = itemsToPurchase.reduce((acc, it) => acc + it.cost, 0);
      if (currentXp < totalXpCost) {
        const missing = totalXpCost - currentXp;
        await conn.rollback();
        conn.release();
        res.status(400).json({
          code: 'INSUFFICIENT_XP',
          error: `Bạn cần ${totalXpCost} XP để mua các vật phẩm mới chọn (hiện có ${currentXp} XP, còn thiếu ${missing} XP).`,
          required_xp: totalXpCost,
          current_xp: currentXp,
          missing_xp: missing,
        });
        return;
      }

      const newXp = currentXp - totalXpCost;

      await conn.query(
        `UPDATE student_profiles SET xp_points = ?, avatar_json = ? WHERE user_id = ?`,
        [newXp, JSON.stringify(updatedAvatar), req.user!.id]
      );

      for (const purchased of itemsToPurchase) {
        await conn.query(
          `INSERT IGNORE INTO student_avatar_inventory (user_id, avatar_item_id, xp_spent)
           VALUES (?, ?, ?)`,
          [req.user!.id, purchased.id, purchased.cost]
        );
        ownedSet.add(purchased.id);
      }

      await conn.commit();
      conn.release();
      conn = null;

      await writeAuditLog({
        userId: req.user!.id,
        action: totalXpCost > 0 ? 'PURCHASE_AND_UPDATE_AVATAR' : 'UPDATE_AVATAR',
        targetTable: 'student_profiles',
        targetId: req.user!.id,
        oldValue: { xp_points: currentXp, avatar_json: existingAvatar },
        newValue: {
          xp_points: newXp,
          xp_spent: totalXpCost,
          newly_purchased_ids: itemsToPurchase.map((i) => i.id),
          avatar_json: updatedAvatar,
        },
      });

      if (totalXpCost > 0) {
        void sendNotification({
          userId: req.user!.id,
          type: 'XP',
          title: `Mua trang phục Avatar thành công (-${totalXpCost} XP)`,
          body: `Bạn đã sở hữu vĩnh viễn: ${itemsToPurchase.map((i) => i.name).join(', ')}. Số XP còn lại: ${newXp} XP.`,
          linkUrl: '/student/avatar',
        });
      }

      res.status(200).json({
        message:
          totalXpCost > 0
            ? `Đã mua ${itemsToPurchase.length} vật phẩm (-${totalXpCost} XP) và lưu Avatar thành công!`
            : 'Đã lưu Avatar vào hồ sơ thành công!',
        avatar_json: updatedAvatar,
        xp_points: newXp,
        xp_spent: totalXpCost,
        newly_purchased_ids: itemsToPurchase.map((i) => i.id),
        owned_item_ids: Array.from(ownedSet),
      });
    } catch (error) {
      if (conn) {
        await conn.rollback();
        conn.release();
      }
      console.error('[users/avatar] Error:', error);
      res.status(500).json({ error: 'Không thể cập nhật Avatar lúc này.' });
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

      void sendNotification({
        userId: Number(row.student_id),
        type: 'SOCIAL',
        title: 'Phụ huynh đã liên kết tài khoản với bạn',
        body: `${req.user!.full_name} (${relationship}) đã kết nối theo dõi tiến độ học tập của bạn qua mã ${inviteCode}.`,
        linkUrl: '/student',
        createdBy: req.user!.id,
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
          `SELECT sp.user_id, sp.grade_level, sp.target_exam, sp.xp_points, sp.streak_days, sp.last_study_date, sp.avatar_json,
                  sp.arena_points, sp.arena_wins, sp.arena_matches,
                  sp.class_name, sp.academic_rank_label, sp.academic_rank_verified,
                  sp.achievements_json, sp.bio, sp.privacy_settings_json, sp.focus_mode, sp.focus_mode_until,
                  TIMESTAMPDIFF(SECOND, NOW(), sp.focus_mode_until) AS focus_seconds_remaining,
                  u.province_id, p.name AS province_name,
                  u.district_id, d.name AS district_name,
                  u.school_id, COALESCE(sch.name, u.school_name) AS resolved_school_name,
                  u.enrollment_mode, u.school_verify_status
           FROM student_profiles sp
           INNER JOIN users u ON u.id = sp.user_id
           LEFT JOIN provinces p ON p.id = u.province_id
           LEFT JOIN districts d ON d.id = u.district_id
           LEFT JOIN schools sch ON sch.id = u.school_id
           WHERE sp.user_id = ?
           LIMIT 1`,
          [targetStudentId]
        );
        studentProfile = spRows[0] || null;
        if (studentProfile && Boolean(studentProfile.focus_mode) && studentProfile.focus_mode_until) {
          const secRem =
            studentProfile.focus_seconds_remaining !== null &&
            studentProfile.focus_seconds_remaining !== undefined
              ? Number(studentProfile.focus_seconds_remaining)
              : null;
          if (secRem !== null && secRem <= 0) {
            studentProfile.focus_mode = false;
            studentProfile.focus_mode_until = null;
            void pool.query(
              `UPDATE student_profiles SET focus_mode = FALSE, focus_mode_until = NULL WHERE user_id = ?`,
              [targetStudentId]
            );
          } else if (secRem !== null && secRem > 0) {
            studentProfile.focus_mode_until = new Date(Date.now() + secRem * 1000).toISOString();
          }
        }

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

      const arenaPoints = studentProfile ? Number(studentProfile.arena_points || 0) : 0;
      const arenaWins = studentProfile ? Number(studentProfile.arena_wins || 0) : 0;
      const arenaMatches = studentProfile ? Number(studentProfile.arena_matches || 0) : 0;
      const arenaRank = getArenaRankInfo(arenaPoints);

      // Tóm tắt số lượng Nhật ký trưởng thành (chỉ trả cho chính học sinh, tuyệt đối không trả nội dung thô)
      let journalSummary: {
        today_written: boolean;
        open_gaps_count: number;
        total_entries: number;
      } | null = null;

      if (role === 'STUDENT' && targetStudentId) {
        const todayYmd = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
        const [jRows] = await pool.query<RowDataPacket[]>(
          `SELECT
             COUNT(*) AS total_entries,
             SUM(CASE WHEN entry_date = ? THEN 1 ELSE 0 END) AS today_written,
             SUM(CASE WHEN knowledge_gap IS NOT NULL AND TRIM(knowledge_gap) <> '' AND gap_resolved = FALSE THEN 1 ELSE 0 END) AS open_gaps_count
           FROM growth_journal_entries
           WHERE student_id = ?`,
          [todayYmd, targetStudentId]
        );
        journalSummary = {
          today_written: Number(jRows[0]?.today_written || 0) > 0,
          open_gaps_count: Number(jRows[0]?.open_gaps_count || 0),
          total_entries: Number(jRows[0]?.total_entries || 0),
        };
      }

      res.status(200).json({
        user: req.user,
        xp_points: studentProfile ? Number(studentProfile.xp_points || 0) : 0,
        streak_days: studentProfile ? Number(studentProfile.streak_days || 0) : 0,
        arena_points: arenaPoints,
        arena_wins: arenaWins,
        arena_matches: arenaMatches,
        arena_rank: arenaRank,
        journal_summary: journalSummary,
        student_profile: studentProfile
          ? {
              ...studentProfile,
              arena_points: arenaPoints,
              arena_wins: arenaWins,
              arena_matches: arenaMatches,
              arena_rank: arenaRank,
              focus_mode: Boolean(studentProfile.focus_mode),
              focus_mode_until:
                Boolean(studentProfile.focus_mode) && studentProfile.focus_mode_until
                  ? new Date(studentProfile.focus_mode_until).toISOString()
                  : null,
              academic_rank_verified: Boolean(studentProfile.academic_rank_verified),
              achievements_json: parseAchievementsJson(studentProfile.achievements_json),
              privacy_settings_json: parsePrivacySettings(
                studentProfile.privacy_settings_json,
                String(studentProfile.enrollment_mode || 'INDEPENDENT')
              ),
              school_name:
                String(studentProfile.enrollment_mode) === 'INDEPENDENT'
                  ? null
                  : studentProfile.resolved_school_name || null,
            }
          : null,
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

// PATCH /api/users/focus-mode — Bật/tắt nhanh Chế độ Tập trung 1 chạm (hỗ trợ hẹn giờ tắt tự động)
const quickFocusModeSchema = z.object({
  enabled: z.boolean(),
  duration_minutes: z.coerce.number().int().min(1).max(480).optional().nullable(),
});

router.patch(
  '/focus-mode',
  authenticateJWT,
  requireRoles('STUDENT', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = quickFocusModeSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'Thông số Chế độ Tập trung không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    try {
      const userId = req.user!.id;
      const enabled = parsed.data.enabled;
      const durationMinutes =
        enabled && parsed.data.duration_minutes ? Number(parsed.data.duration_minutes) : null;

      let focusModeUntil: Date | null = null;
      if (enabled && durationMinutes) {
        focusModeUntil = new Date(Date.now() + durationMinutes * 60 * 1000);
        await pool.query(
          `UPDATE student_profiles
           SET focus_mode = TRUE,
               focus_mode_until = DATE_ADD(NOW(), INTERVAL ? MINUTE)
           WHERE user_id = ?`,
          [durationMinutes, userId]
        );
      } else {
        await pool.query(
          `UPDATE student_profiles
           SET focus_mode = ?,
               focus_mode_until = NULL
           WHERE user_id = ?`,
          [enabled ? 1 : 0, userId]
        );
      }

      const [freshRows] = await pool.query<RowDataPacket[]>(
        `SELECT focus_mode,
                TIMESTAMPDIFF(SECOND, NOW(), focus_mode_until) AS focus_seconds_remaining
         FROM student_profiles
         WHERE user_id = ?
         LIMIT 1`,
        [userId]
      );
      const freshRow = freshRows[0];
      const finalEnabled = Boolean(freshRow?.focus_mode ?? enabled);
      const secRem =
        freshRow?.focus_seconds_remaining !== null && freshRow?.focus_seconds_remaining !== undefined
          ? Number(freshRow.focus_seconds_remaining)
          : null;
      const finalUntilIso =
        finalEnabled && secRem !== null && secRem > 0
          ? new Date(Date.now() + secRem * 1000).toISOString()
          : finalEnabled && focusModeUntil
            ? focusModeUntil.toISOString()
            : null;

      res.status(200).json({
        message: finalEnabled
          ? durationMinutes
            ? `Đã bật Chế độ Tập trung trong ${durationMinutes} phút!`
            : 'Đã bật Chế độ Tập trung toàn hệ thống!'
          : 'Đã tắt Chế độ Tập trung.',
        focus_mode: finalEnabled,
        focus_mode_until: finalUntilIso,
      });
    } catch (error) {
      console.error('[users/focus-mode] PATCH Error:', error);
      res.status(500).json({ error: 'Không thể cập nhật Chế độ Tập trung lúc này.' });
    }
  }
);

// PUT /api/users/profile-settings — Cập nhật Chế độ Học tập (Trường vs Tự do), Quyền riêng tư 3 nấc & Focus Mode
router.put(
  '/profile-settings',
  authenticateJWT,
  requireRoles('STUDENT', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = profileSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Dữ liệu cài đặt hồ sơ không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const d = parsed.data;
    const userId = req.user!.id;

    let conn: PoolConnection | null = null;
    try {
      conn = await pool.getConnection();
      await conn.beginTransaction();

      const [curRows] = await conn.query<RowDataPacket[]>(
        `SELECT u.province_id, u.district_id, u.school_id, u.school_name,
                u.enrollment_mode, u.school_verify_status,
                sp.grade_level, sp.class_name, sp.bio,
                sp.academic_rank_label, sp.academic_rank_verified,
                sp.achievements_json, sp.privacy_settings_json, sp.focus_mode,
                sp.allow_friend_requests
         FROM users u
         INNER JOIN student_profiles sp ON sp.user_id = u.id
         WHERE u.id = ?
         FOR UPDATE`,
        [userId]
      );

      if (curRows.length === 0) {
        await conn.rollback();
        conn.release();
        res.status(404).json({ error: 'Không tìm thấy hồ sơ học sinh.' });
        return;
      }

      const cur = curRows[0];
      const oldMode: 'SCHOOL' | 'INDEPENDENT' =
        String(cur.enrollment_mode || 'INDEPENDENT') === 'SCHOOL' ? 'SCHOOL' : 'INDEPENDENT';
      const nextMode: 'SCHOOL' | 'INDEPENDENT' = d.enrollment_mode ?? oldMode;

      let nextProvinceId: number | null =
        d.province_id !== undefined
          ? d.province_id
          : cur.province_id !== null
            ? Number(cur.province_id)
            : null;
      let nextDistrictId: number | null =
        d.district_id !== undefined
          ? d.district_id
          : cur.district_id !== null
            ? Number(cur.district_id)
            : null;
      let nextSchoolId: number | null =
        d.school_id !== undefined
          ? d.school_id
          : cur.school_id !== null
            ? Number(cur.school_id)
            : null;
      let nextSchoolName: string | null = cur.school_name ? String(cur.school_name) : null;
      let nextVerifyStatus: 'UNVERIFIED' | 'PENDING' | 'VERIFIED' = (['UNVERIFIED', 'PENDING', 'VERIFIED'].includes(
        String(cur.school_verify_status)
      )
        ? String(cur.school_verify_status)
        : 'UNVERIFIED') as 'UNVERIFIED' | 'PENDING' | 'VERIFIED';
      let nextClassName: string | null =
        d.class_name !== undefined
          ? sanitizePlainText(d.class_name, 32)
          : cur.class_name
            ? String(cur.class_name)
            : null;
      let nextRankVerified = Boolean(cur.academic_rank_verified);

      if (nextMode === 'INDEPENDENT') {
        if (!nextProvinceId) {
          await conn.rollback();
          conn.release();
          res.status(400).json({ error: 'Vui lòng chọn Tỉnh/Thành phố cho chế độ Học tự do.' });
          return;
        }
        const [provRows] = await conn.query<RowDataPacket[]>(
          `SELECT id FROM provinces WHERE id = ? LIMIT 1`,
          [nextProvinceId]
        );
        if (provRows.length === 0) {
          await conn.rollback();
          conn.release();
          res.status(400).json({ error: 'Tỉnh/Thành phố không tồn tại.' });
          return;
        }
        nextDistrictId = null;
        nextSchoolId = null;
        nextSchoolName = null;
        nextClassName = null;
        nextVerifyStatus = 'UNVERIFIED';
        nextRankVerified = false;
      } else {
        // nextMode === 'SCHOOL'
        const joinCodeUpper = d.school_join_code ? d.school_join_code.trim().toUpperCase() : '';
        if (joinCodeUpper) {
          const [schRows] = await conn.query<RowDataPacket[]>(
            `SELECT id, province_id, district_id, name FROM schools WHERE UPPER(join_code) = ? LIMIT 1`,
            [joinCodeUpper]
          );
          if (schRows.length === 0) {
            await conn.rollback();
            conn.release();
            res.status(400).json({ error: 'Mã mời trường không chính xác.' });
            return;
          }
          const newSchId = Number(schRows[0].id);
          if (cur.school_id === null || Number(cur.school_id) !== newSchId) {
            nextRankVerified = false;
          }
          nextSchoolId = newSchId;
          nextProvinceId = Number(schRows[0].province_id);
          nextDistrictId = schRows[0].district_id !== null ? Number(schRows[0].district_id) : null;
          nextSchoolName = String(schRows[0].name);
          nextVerifyStatus = 'VERIFIED';
        } else if (nextSchoolId) {
          const [schRows] = await conn.query<RowDataPacket[]>(
            `SELECT id, province_id, district_id, name FROM schools WHERE id = ? LIMIT 1`,
            [nextSchoolId]
          );
          if (schRows.length === 0) {
            await conn.rollback();
            conn.release();
            res.status(400).json({ error: 'Trường học đã chọn không tồn tại.' });
            return;
          }
          nextProvinceId = Number(schRows[0].province_id);
          nextDistrictId = schRows[0].district_id !== null ? Number(schRows[0].district_id) : null;
          nextSchoolName = String(schRows[0].name);

          const schoolChanged =
            oldMode !== 'SCHOOL' ||
            cur.school_id === null ||
            Number(cur.school_id) !== Number(nextSchoolId);
          if (schoolChanged) {
            nextVerifyStatus = 'PENDING';
            nextRankVerified = false;
          }
        } else {
          await conn.rollback();
          conn.release();
          res.status(400).json({
            error: 'Vui lòng chọn trường học hoặc nhập Mã mời trường để bật chế độ Kết nối Trường & Lớp.',
          });
          return;
        }
      }

      const nextGrade = d.grade_level ?? Number(cur.grade_level || 10);
      const nextBio =
        d.bio !== undefined ? sanitizePlainText(d.bio, 240) : cur.bio ? String(cur.bio) : null;

      let nextRankLabel: string | null = cur.academic_rank_label
        ? String(cur.academic_rank_label)
        : null;
      if (d.academic_rank_label !== undefined) {
        const cleanedRank = sanitizePlainText(d.academic_rank_label, 60);
        if (cleanedRank !== nextRankLabel) {
          nextRankVerified = false;
        }
        nextRankLabel = cleanedRank;
      }

      const nextAchievements =
        d.achievements_json !== undefined
          ? parseAchievementsJson(d.achievements_json, 6)
          : parseAchievementsJson(cur.achievements_json, 6);

      const nextPrivacy = parsePrivacySettings(
        d.privacy_settings_json ?? cur.privacy_settings_json,
        nextMode
      );

      const nextFocusMode =
        d.focus_mode !== undefined ? Boolean(d.focus_mode) : Boolean(cur.focus_mode);
      const nextAllowFriendRequests =
        d.allow_friend_requests !== undefined
          ? Boolean(d.allow_friend_requests)
          : cur.allow_friend_requests !== 0 && cur.allow_friend_requests !== false;

      await conn.query(
        `UPDATE users
         SET province_id = ?,
             district_id = ?,
             school_id = ?,
             school_name = ?,
             enrollment_mode = ?,
             school_verify_status = ?
         WHERE id = ?`,
        [
          nextProvinceId,
          nextDistrictId,
          nextSchoolId,
          nextSchoolName,
          nextMode,
          nextVerifyStatus,
          userId,
        ]
      );

      await conn.query(
        `UPDATE student_profiles
         SET grade_level = ?,
             class_name = ?,
             bio = ?,
             academic_rank_label = ?,
             academic_rank_verified = ?,
             achievements_json = ?,
             privacy_settings_json = ?,
             focus_mode = ?,
             allow_friend_requests = ?
         WHERE user_id = ?`,
        [
          nextGrade,
          nextClassName,
          nextBio,
          nextRankLabel,
          nextRankVerified,
          JSON.stringify(nextAchievements),
          JSON.stringify(nextPrivacy),
          nextFocusMode,
          nextAllowFriendRequests,
          userId,
        ]
      );

      await conn.commit();
      conn.release();
      conn = null;

      await writeAuditLog({
        userId,
        action: 'UPDATE_STUDENT_PROFILE_SETTINGS',
        targetTable: 'student_profiles',
        targetId: userId,
        oldValue: {
          enrollment_mode: oldMode,
          school_id: cur.school_id,
          school_verify_status: cur.school_verify_status,
          focus_mode: Boolean(cur.focus_mode),
        },
        newValue: {
          enrollment_mode: nextMode,
          province_id: nextProvinceId,
          school_id: nextSchoolId,
          school_verify_status: nextVerifyStatus,
          class_name: nextClassName,
          privacy_settings_json: nextPrivacy,
          focus_mode: nextFocusMode,
        },
      });

      const updatedUser = await fetchFullUserProfile(userId);
      res.status(200).json({
        message: 'Đã lưu cài đặt hồ sơ & quyền riêng tư thành công!',
        user: updatedUser,
      });
    } catch (error) {
      if (conn) {
        await conn.rollback();
        conn.release();
      }
      console.error('[users/profile-settings] Error:', error);
      res.status(500).json({ error: 'Không thể lưu cài đặt hồ sơ lúc này.' });
    }
  }
);

// POST /api/users/school/join-by-code — Xác thực trường tức thì bằng Mã mời trường (join_code)
router.post(
  '/school/join-by-code',
  authenticateJWT,
  requireRoles('STUDENT', 'SUPER_ADMIN'),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = joinSchoolByCodeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Mã mời trường không hợp lệ.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const joinCode = parsed.data.join_code.trim().toUpperCase();
    const className = sanitizePlainText(parsed.data.class_name, 32);
    const userId = req.user!.id;

    try {
      const [schRows] = await pool.query<RowDataPacket[]>(
        `SELECT s.id, s.province_id, s.district_id, s.name, p.name AS province_name
         FROM schools s
         INNER JOIN provinces p ON p.id = s.province_id
         WHERE UPPER(s.join_code) = ?
         LIMIT 1`,
        [joinCode]
      );

      if (schRows.length === 0) {
        res.status(404).json({
          error: 'Không tìm thấy trường học khớp với mã mời này. Vui lòng kiểm tra lại với thầy cô hoặc Ban chuyên môn trường.',
        });
        return;
      }

      const sch = schRows[0];
      const [oldUserRows] = await pool.query<RowDataPacket[]>(
        `SELECT school_id, enrollment_mode, school_verify_status FROM users WHERE id = ? LIMIT 1`,
        [userId]
      );
      const oldSchoolId = oldUserRows[0]?.school_id ? Number(oldUserRows[0].school_id) : null;

      await pool.query(
        `UPDATE users
         SET province_id = ?,
             district_id = ?,
             school_id = ?,
             school_name = ?,
             enrollment_mode = 'SCHOOL',
             school_verify_status = 'VERIFIED'
         WHERE id = ?`,
        [
          Number(sch.province_id),
          sch.district_id !== null ? Number(sch.district_id) : null,
          Number(sch.id),
          String(sch.name),
          userId,
        ]
      );

      await pool.query(
        `UPDATE student_profiles
         SET class_name = COALESCE(?, class_name),
             academic_rank_verified = CASE WHEN ? = ? THEN academic_rank_verified ELSE FALSE END
         WHERE user_id = ?`,
        [className, oldSchoolId ?? -1, Number(sch.id), userId]
      );

      await writeAuditLog({
        userId,
        action: 'JOIN_SCHOOL_BY_CODE',
        targetTable: 'users',
        targetId: userId,
        oldValue: oldUserRows[0] || null,
        newValue: {
          school_id: Number(sch.id),
          school_name: String(sch.name),
          class_name: className,
          school_verify_status: 'VERIFIED',
        },
      });

      void sendNotification({
        userId,
        type: 'ANNOUNCEMENT',
        title: `Đã xác thực thành công tại ${sch.name}`,
        body: `Hồ sơ học sinh của bạn đã được gắn huy hiệu xác thực chính thức tại ${sch.name}${className ? ` (Lớp ${className})` : ''}.`,
        linkUrl: '/community',
        createdBy: userId,
      });

      const updatedUser = await fetchFullUserProfile(userId);
      res.status(200).json({
        message: `Đã xác thực thành công tại ${sch.name}!`,
        user: updatedUser,
      });
    } catch (error) {
      console.error('[users/school/join-by-code] Error:', error);
      res.status(500).json({ error: 'Không thể kết nối trường bằng mã mời lúc này.' });
    }
  }
);

export default router;
