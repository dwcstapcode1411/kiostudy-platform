import { Router, Request, Response } from 'express';
import { RowDataPacket } from 'mysql2/promise';
import { pool } from '../config/db';

const router = Router();

router.get('/overview', async (_req: Request, res: Response): Promise<void> => {
  try {
    const [plans] = await pool.query<RowDataPacket[]>(
      `SELECT id, code, name, monthly_price, daily_ai_limit, trial_days, features_json, is_active
       FROM subscription_plans
       ORDER BY id ASC`
    );

    const [resources] = await pool.query<RowDataPacket[]>(
      `SELECT lr.id, lr.title, lr.topic_tag, lr.resource_type, lr.min_plan_tier,
              sg.grade_level, sg.subject_code, sg.subject_name
       FROM learning_resources lr
       INNER JOIN subjects_grades sg ON sg.id = lr.subject_grade_id
       WHERE lr.is_verified = TRUE
       ORDER BY lr.id ASC`
    );

    const [exams] = await pool.query<RowDataPacket[]>(
      `SELECT e.id, e.title, e.exam_category, e.duration_minutes, e.min_plan_tier,
              sg.grade_level, sg.subject_name,
              (SELECT COUNT(*) FROM questions q WHERE q.exam_id = e.id) AS question_count
       FROM exams e
       INNER JOIN subjects_grades sg ON sg.id = e.subject_grade_id
       WHERE e.is_verified = TRUE
       ORDER BY e.id ASC`
    );

    const [mentors] = await pool.query<RowDataPacket[]>(
      `SELECT u.id, u.full_name, u.school_name,
              mp.mentor_type, mp.bio, mp.subjects_json, mp.hourly_rate,
              mp.verification_step, mp.verification_status, mp.rating_avg
       FROM mentor_profiles mp
       INNER JOIN users u ON u.id = mp.user_id
       WHERE mp.verification_status = 'VERIFIED_ACTIVE'
       ORDER BY mp.rating_avg DESC`
    );

    const [flags] = await pool.query<RowDataPacket[]>(
      `SELECT flag_key, is_enabled, description
       FROM system_feature_flags
       ORDER BY flag_key ASC`
    );

    const [avatarItems] = await pool.query<RowDataPacket[]>(
      `SELECT id, slot, name, svg_code, unlock_xp, is_premium
       FROM avatar_items
       ORDER BY id ASC`
    );

    res.status(200).json({
      plans,
      resources,
      exams,
      mentors,
      feature_flags: flags,
      avatar_items: avatarItems,
    });
  } catch (error) {
    console.error('[catalog/overview] Error:', error);
    res.status(500).json({ error: 'Không thể tải danh mục học liệu KIOSTUDY.' });
  }
});

export default router;
