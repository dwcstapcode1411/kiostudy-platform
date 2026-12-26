import crypto from 'crypto';
import { RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import { getUserEffectivePlan } from '../../utils/studentStats';
import {
  aiTutorProvider,
  AiProviderMode,
  GradeReverseProofOutput,
} from './aiProvider';

export interface DailyAiQuotaStatus {
  used_today: number;
  daily_limit: number;
  remaining: number;
  exceeded: boolean;
  plan_code: string;
  plan_name: string;
}

export function sha256Hash(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export function stripBase64DataUrl(raw: string): {
  base64: string;
  mimeType: string;
} {
  const trimmed = raw.trim();
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(trimmed);
  if (match) {
    return {
      mimeType: match[1],
      base64: match[2].replace(/\s+/g, ''),
    };
  }
  return {
    mimeType: 'image/png',
    base64: trimmed.replace(/\s+/g, ''),
  };
}

export async function getDailyAiQuotaStatus(
  userId: number,
  role: string
): Promise<DailyAiQuotaStatus> {
  const plan = await getUserEffectivePlan(userId, role);
  const dailyLimit =
    role === 'SUPER_ADMIN' || role === 'SCHOOL_ADMIN'
      ? 999
      : Math.max(0, Number(plan.daily_ai_limit || 5));

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT
       (SELECT COUNT(*) FROM ai_diagnoses WHERE student_id = ? AND DATE(created_at) = CURDATE()) +
       (SELECT COUNT(*) FROM flashcard_decks WHERE student_id = ? AND DATE(created_at) = CURDATE()) +
       (SELECT COUNT(*) FROM reverse_proof_submissions WHERE student_id = ? AND DATE(submitted_at) = CURDATE()) +
       COALESCE((SELECT SUM(credits_consumed) FROM ai_scan_logs WHERE user_id = ? AND DATE(created_at) = CURDATE()), 0) AS used_today`,
    [userId, userId, userId, userId]
  );

  const usedToday = Number(rows[0]?.used_today || 0);
  const remaining = Math.max(0, dailyLimit - usedToday);

  return {
    used_today: usedToday,
    daily_limit: dailyLimit,
    remaining,
    exceeded: usedToday >= dailyLimit,
    plan_code: plan.plan_code,
    plan_name: plan.plan_name,
  };
}

export interface GradeAndPersistInput {
  sessionId: number;
  actorUserId: number;
  actorRole: string;
  topicGoal?: string | null;
  explanationText: string;
  audioTranscript?: string | null;
}

export interface GradeAndPersistResult {
  session_id: number;
  student_id: number;
  topic_goal: string;
  ai_mastery_score: number;
  passed: boolean;
  ai_feedback: GradeReverseProofOutput;
  ai_provider_mode: AiProviderMode;
  model_used: string;
}

export async function gradeAndPersistReverseProof(
  params: GradeAndPersistInput
): Promise<
  | { ok: true; result: GradeAndPersistResult }
  | { ok: false; status: number; error: string }
> {
  const [sRows] = await pool.query<RowDataPacket[]>(
    `SELECT id, student_id, focus_gap_note, status
     FROM tutoring_sessions
     WHERE id = ?
     LIMIT 1`,
    [params.sessionId]
  );

  if (sRows.length === 0) {
    return { ok: false, status: 404, error: 'Không tìm thấy buổi học cần nộp Bằng chứng ngược.' };
  }

  const session = sRows[0];
  if (params.actorRole === 'STUDENT' && Number(session.student_id) !== params.actorUserId) {
    return { ok: false, status: 403, error: 'Bạn không phải học sinh của buổi học này.' };
  }

  const topicGoal =
    (params.topicGoal && params.topicGoal.trim()) ||
    (session.focus_gap_note && String(session.focus_gap_note).trim()) ||
    'Kiến thức trọng tâm buổi học kèm 1-1 trên KIOSTUDY';

  const aiRes = await aiTutorProvider.gradeReverseProof({
    topic_goal: topicGoal,
    explanation_text: params.explanationText,
    audio_transcript: params.audioTranscript ?? null,
  });

  const grading = aiRes.data;

  await pool.query(
    `INSERT INTO reverse_proof_submissions
      (session_id, student_id, explanation_text, audio_transcript, ai_mastery_score, ai_feedback_json, mentor_approved)
     VALUES (?, ?, ?, ?, ?, ?, FALSE)
     ON DUPLICATE KEY UPDATE
      explanation_text = VALUES(explanation_text),
      audio_transcript = VALUES(audio_transcript),
      ai_mastery_score = VALUES(ai_mastery_score),
      ai_feedback_json = VALUES(ai_feedback_json),
      submitted_at = NOW()`,
    [
      params.sessionId,
      Number(session.student_id),
      params.explanationText,
      params.audioTranscript ?? null,
      grading.mastery_score,
      JSON.stringify({
        ...grading,
        ai_provider_mode: aiRes.ai_provider_mode,
        model_used: aiRes.model_used,
      }),
    ]
  );

  await pool.query(
    `UPDATE tutoring_sessions SET status = 'WAITING_REVERSE_PROOF' WHERE id = ?`,
    [params.sessionId]
  );

  return {
    ok: true,
    result: {
      session_id: params.sessionId,
      student_id: Number(session.student_id),
      topic_goal: topicGoal,
      ai_mastery_score: grading.mastery_score,
      passed: grading.passed,
      ai_feedback: grading,
      ai_provider_mode: aiRes.ai_provider_mode,
      model_used: aiRes.model_used,
    },
  };
}
