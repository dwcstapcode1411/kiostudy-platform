import { RowDataPacket } from 'mysql2/promise';
import { pool } from '../config/db';
import { getMondayDateString, getTodayDateString } from '../config/socialMentorSchema';
import { sendNotification } from './notify';

export const BUDDY_STREAK_MILESTONES: Array<{ days: number; xp: number }> = [
  { days: 3, xp: 50 },
  { days: 7, xp: 100 },
  { days: 14, xp: 200 },
  { days: 30, xp: 300 },
];

export const MAX_COOP_BONUS_PER_DAY = 3;

export interface CoopBonusResult {
  awarded: boolean;
  bonus_xp: number;
  count_today: number;
  max_per_day: number;
}

export async function getAcceptedFriendIds(userId: number): Promise<number[]> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT CASE WHEN user_a_id = ? THEN user_b_id ELSE user_a_id END AS friend_id
     FROM friendships
     WHERE status = 'ACCEPTED' AND (user_a_id = ? OR user_b_id = ?)`,
    [userId, userId, userId]
  );
  return rows.map((r) => Number(r.friend_id));
}

export async function getActiveFocusModeState(
  userId: number
): Promise<{ focus_mode: boolean; focus_mode_until: string | null }> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT focus_mode, focus_mode_until,
            TIMESTAMPDIFF(SECOND, NOW(), focus_mode_until) AS focus_seconds_remaining
     FROM student_profiles
     WHERE user_id = ?
     LIMIT 1`,
    [userId]
  );
  if (rows.length === 0) {
    return { focus_mode: false, focus_mode_until: null };
  }
  const enabled = Boolean(rows[0].focus_mode);
  const hasUntil = Boolean(rows[0].focus_mode_until);
  const secRem =
    rows[0].focus_seconds_remaining !== null && rows[0].focus_seconds_remaining !== undefined
      ? Number(rows[0].focus_seconds_remaining)
      : null;
  if (enabled && hasUntil && secRem !== null && secRem <= 0) {
    await pool.query(
      `UPDATE student_profiles SET focus_mode = FALSE, focus_mode_until = NULL WHERE user_id = ?`,
      [userId]
    );
    return { focus_mode: false, focus_mode_until: null };
  }
  return {
    focus_mode: enabled,
    focus_mode_until:
      enabled && hasUntil && secRem !== null && secRem > 0
        ? new Date(Date.now() + secRem * 1000).toISOString()
        : null,
  };
}

export async function isFocusModeEnabled(userId: number): Promise<boolean> {
  const state = await getActiveFocusModeState(userId);
  return state.focus_mode;
}

async function advanceSingleBuddyPair(userId1: number, userId2: number): Promise<{
  current_streak: number;
  milestone_xp: number;
}> {
  const userA = Math.min(userId1, userId2);
  const userB = Math.max(userId1, userId2);
  const todayStr = getTodayDateString();

  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayStr = getTodayDateString(yesterday);

  await pool.query(
    `INSERT IGNORE INTO study_buddy_streaks
       (user_a_id, user_b_id, current_streak, best_streak, last_active_date, last_milestone_claimed)
     VALUES (?, ?, 0, 0, NULL, 0)`,
    [userA, userB]
  );

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT current_streak, best_streak,
            DATE_FORMAT(last_active_date, '%Y-%m-%d') AS last_active_str,
            last_milestone_claimed
     FROM study_buddy_streaks
     WHERE user_a_id = ? AND user_b_id = ?
     LIMIT 1`,
    [userA, userB]
  );
  if (rows.length === 0) return { current_streak: 0, milestone_xp: 0 };

  const row = rows[0];
  const lastActiveStr = row.last_active_str ? String(row.last_active_str) : null;
  if (lastActiveStr === todayStr) {
    return { current_streak: Number(row.current_streak || 0), milestone_xp: 0 };
  }

  const nextStreak = lastActiveStr === yesterdayStr ? Number(row.current_streak || 0) + 1 : 1;
  const bestStreak = Math.max(Number(row.best_streak || 0), nextStreak);
  let lastClaimed = Number(row.last_milestone_claimed || 0);
  let milestoneXp = 0;
  let reachedDays = 0;

  for (const m of BUDDY_STREAK_MILESTONES) {
    if (nextStreak >= m.days && lastClaimed < m.days) {
      milestoneXp += m.xp;
      lastClaimed = m.days;
      reachedDays = m.days;
    }
  }

  await pool.query(
    `UPDATE study_buddy_streaks
     SET current_streak = ?, best_streak = ?, last_active_date = ?, last_milestone_claimed = ?
     WHERE user_a_id = ? AND user_b_id = ?`,
    [nextStreak, bestStreak, todayStr, lastClaimed, userA, userB]
  );

  if (milestoneXp > 0) {
    await pool.query(
      `UPDATE student_profiles SET xp_points = xp_points + ? WHERE user_id IN (?, ?)`,
      [milestoneXp, userA, userB]
    );

    const [nameRows] = await pool.query<RowDataPacket[]>(
      `SELECT id, full_name FROM users WHERE id IN (?, ?)`,
      [userA, userB]
    );
    const nameMap = new Map<number, string>();
    for (const r of nameRows) nameMap.set(Number(r.id), String(r.full_name));

    for (const [recipient, peer] of [
      [userA, userB],
      [userB, userA],
    ]) {
      const focused = await isFocusModeEnabled(recipient);
      if (!focused) {
        await sendNotification({
          userId: recipient,
          type: 'XP',
          title: `Đạt mốc chuỗi ${reachedDays} ngày cùng học!`,
          body: `Bạn và ${nameMap.get(peer) || 'bạn học'} đã duy trì chuỗi ${nextStreak} ngày cùng học và nhận thưởng +${milestoneXp} XP.`,
          linkUrl: '/social',
        });
      }
    }
  }

  return { current_streak: nextStreak, milestone_xp: milestoneXp };
}

export async function recordBuddyStudyFromPomodoro(
  userId: number,
  roomMemberIds: number[],
  focusedMinutesDelta: number
): Promise<{ updated_pairs: number; milestone_xp: number }> {
  if (focusedMinutesDelta < 25) return { updated_pairs: 0, milestone_xp: 0 };
  // Chống farm XP 1 mình (đặc biệt trong phòng Riêng tư): bắt buộc có ít nhất 1 bạn khác trong phòng
  const otherDistinctIds = Array.from(new Set(roomMemberIds.filter((id) => id !== userId)));
  if (otherDistinctIds.length === 0) return { updated_pairs: 0, milestone_xp: 0 };

  const friendIds = await getAcceptedFriendIds(userId);
  if (friendIds.length === 0) return { updated_pairs: 0, milestone_xp: 0 };

  const friendSet = new Set(friendIds);
  const peersInRoom = otherDistinctIds.filter((id) => friendSet.has(id));
  if (peersInRoom.length === 0) return { updated_pairs: 0, milestone_xp: 0 };
  let updatedPairs = 0;
  let totalMilestoneXp = 0;

  for (const peerId of peersInRoom) {
    const res = await advanceSingleBuddyPair(userId, peerId);
    updatedPairs += 1;
    totalMilestoneXp += res.milestone_xp;
  }

  return { updated_pairs: updatedPairs, milestone_xp: totalMilestoneXp };
}

export async function recordBuddyStudyFromExam(
  userId: number
): Promise<{ updated_pairs: number; milestone_xp: number }> {
  const friendIds = await getAcceptedFriendIds(userId);
  if (friendIds.length === 0) return { updated_pairs: 0, milestone_xp: 0 };

  const [todayPeers] = await pool.query<RowDataPacket[]>(
    `SELECT DISTINCT student_id
     FROM exam_submissions
     WHERE student_id IN (?) AND DATE(submitted_at) = CURDATE()`,
    [friendIds]
  );

  let updatedPairs = 0;
  let totalMilestoneXp = 0;
  for (const row of todayPeers) {
    const peerId = Number(row.student_id);
    const res = await advanceSingleBuddyPair(userId, peerId);
    updatedPairs += 1;
    totalMilestoneXp += res.milestone_xp;
  }

  return { updated_pairs: updatedPairs, milestone_xp: totalMilestoneXp };
}

export async function applyCoopBonusXp(
  userId: number,
  baseXp: number
): Promise<CoopBonusResult> {
  if (baseXp <= 0) {
    return { awarded: false, bonus_xp: 0, count_today: 0, max_per_day: MAX_COOP_BONUS_PER_DAY };
  }

  const todayStr = getTodayDateString();
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT DATE_FORMAT(coop_bonus_date, '%Y-%m-%d') AS bonus_date, coop_bonus_count
     FROM student_profiles
     WHERE user_id = ?
     LIMIT 1`,
    [userId]
  );
  if (rows.length === 0) {
    return { awarded: false, bonus_xp: 0, count_today: 0, max_per_day: MAX_COOP_BONUS_PER_DAY };
  }

  const currentDate = rows[0].bonus_date ? String(rows[0].bonus_date) : null;
  const currentCount = currentDate === todayStr ? Number(rows[0].coop_bonus_count || 0) : 0;

  if (currentCount >= MAX_COOP_BONUS_PER_DAY) {
    return {
      awarded: false,
      bonus_xp: 0,
      count_today: MAX_COOP_BONUS_PER_DAY,
      max_per_day: MAX_COOP_BONUS_PER_DAY,
    };
  }

  const bonusXp = Math.max(5, Math.round(baseXp * 0.25));
  const nextCount = currentCount + 1;

  await pool.query(
    `UPDATE student_profiles
     SET xp_points = xp_points + ?,
         coop_bonus_date = ?,
         coop_bonus_count = ?
     WHERE user_id = ?`,
    [bonusXp, todayStr, nextCount, userId]
  );

  return {
    awarded: true,
    bonus_xp: bonusXp,
    count_today: nextCount,
    max_per_day: MAX_COOP_BONUS_PER_DAY,
  };
}

export async function advanceCoopQuests(
  userId: number,
  questType: 'POMODORO_MINUTES' | 'EXAMS_HIGH_SCORE' | 'JOURNAL_GAPS_SOLVED',
  delta: number
): Promise<void> {
  if (delta <= 0) return;
  const weekStart = getMondayDateString();

  const [quests] = await pool.query<RowDataPacket[]>(
    `SELECT q.id, q.title, q.target_value, q.current_value, q.reward_xp
     FROM coop_study_quests q
     INNER JOIN coop_quest_members m ON m.quest_id = q.id
     WHERE m.student_id = ?
       AND q.quest_type = ?
       AND q.status = 'ACTIVE'
       AND q.week_start_date = ?`,
    [userId, questType, weekStart]
  );

  for (const q of quests) {
    const questId = Number(q.id);
    const nextVal = Number(q.current_value || 0) + delta;
    const targetVal = Number(q.target_value || 1);
    const isNowCompleted = nextVal >= targetVal;

    await pool.query(
      `UPDATE coop_quest_members
       SET contributed_value = contributed_value + ?
       WHERE quest_id = ? AND student_id = ?`,
      [delta, questId, userId]
    );

    await pool.query(
      `UPDATE coop_study_quests
       SET current_value = ?,
           status = CASE WHEN ? >= target_value THEN 'COMPLETED' ELSE status END
       WHERE id = ?`,
      [nextVal, nextVal, questId]
    );

    if (isNowCompleted) {
      const [memberRows] = await pool.query<RowDataPacket[]>(
        `SELECT student_id FROM coop_quest_members WHERE quest_id = ?`,
        [questId]
      );
      for (const m of memberRows) {
        const sid = Number(m.student_id);
        const focused = await isFocusModeEnabled(sid);
        if (!focused) {
          await sendNotification({
            userId: sid,
            type: 'XP',
            title: 'Hoàn thành Nhiệm vụ Tổ đội Tuần!',
            body: `Tổ đội đã hoàn thành "${String(q.title)}". Hãy vào mục Học nhóm để nhận thưởng +${Number(q.reward_xp)} XP!`,
            linkUrl: '/social',
          });
        }
      }
    }
  }
}
