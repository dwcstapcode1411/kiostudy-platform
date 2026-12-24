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
          `SELECT user_id, grade_level, target_exam, xp_points, streak_days, last_study_date, avatar_json,
                  arena_points, arena_wins, arena_matches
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

export default router;
