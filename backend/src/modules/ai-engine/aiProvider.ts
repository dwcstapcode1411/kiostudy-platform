import { GoogleGenAI } from '@google/genai';
import { RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import { normalizeExamLatex, normalizeLatexText } from '../../utils/latex';

export type AiProviderMode = 'GEMINI' | 'FALLBACK';

export interface AiCallResult<T> {
  data: T;
  ai_provider_mode: AiProviderMode;
  model_used: string;
}

export interface DiagnoseInput {
  content_text?: string;
  image_base64?: string;
  image_mime_type?: string;
  subject_name?: string;
  grade_level?: number;
}

export interface DiagnoseOutput {
  summary_text: string;
  concept_gap_pct: number;
  operation_gap_pct: number;
  comprehension_gap_pct: number;
  root_cause: string;
  recommended_topics: string[];
  study_advice: string;
}

export interface ReviewLectureInput {
  title: string;
  lecture_text: string;
  subject_grade_id?: number | null;
  subject_name?: string;
  grade_level?: number;
}

export interface FlashcardItem {
  front: string;
  back: string;
  tip: string;
}

export interface MinigameMcqItem {
  question: string;
  options: string[];
  correct_answer: string;
  explanation: string;
}

export interface ReviewLectureOutput {
  title: string;
  bullet_summary: string[];
  key_concepts: string[];
  flashcards: FlashcardItem[];
  minigame_mcqs: MinigameMcqItem[];
}

export interface GradeReverseProofInput {
  topic_goal: string;
  explanation_text: string;
  audio_transcript?: string | null;
}

export interface GradeReverseProofOutput {
  mastery_score: number;
  passed: boolean;
  strengths: string[];
  missing_concepts: string[];
  follow_up_question: string;
}

export interface SocraticHistoryTurn {
  role: 'student' | 'tutor';
  content: string;
}

export interface HintSocraticInput {
  question_text: string;
  student_attempt?: string;
  conversation_history?: SocraticHistoryTurn[];
}

export interface HintSocraticOutput {
  guiding_hint: string;
  concept_reminder: string;
  warmup_question: string;
}

export interface ScanExamAttachment {
  base64: string;
  mimeType: string;
}

export interface ScanExamInput {
  raw_text?: string;
  attachments?: ScanExamAttachment[];
  grade_level?: number;
  subject_code?: string;
  exam_title_hint?: string;
  batch_page_from?: number;
  batch_page_to?: number;
}

export interface ScannedQuestionItem {
  question_type: 'MCQ' | 'TRUE_FALSE' | 'SHORT_ANSWER';
  content: string;
  options: string[];
  correct_answer: string;
  explanation: string;
  skill_tag: string;
  ai_solved?: boolean;
  needs_image?: boolean;
  image_hint?: string | null;
  source_page_number?: number;
}

export interface ScanExamOutput {
  title: string;
  suggested_grade: number;
  suggested_subject_code: string;
  exam_category: 'MIDTERM' | 'FINAL' | 'GRADE10' | 'THPTQG' | 'HSG';
  duration_minutes: number;
  questions: ScannedQuestionItem[];
}

export interface JournalWeeklyReflectionInput {
  student_name?: string;
  days_written: number;
  self_started_days: number;
  helped_count: number;
  illusion_count: number;
  gaps_resolved_count: number;
  open_gaps: Array<{ subject_name: string | null; knowledge_gap: string }>;
  taught_highlights: Array<{ subject_name: string | null; taught_topic: string }>;
  proud_note?: string | null;
  moods: string[];
}

export interface JournalWeeklyReflectionOutput {
  progress_highlight: string;
  recurring_blindspot: string;
  next_small_step: string;
  formatted_note: string;
}

export interface MentorHomeworkGradingInput {
  subject_name?: string | null;
  assignment_title?: string | null;
  answer_key_text?: string | null;
  rubric_text?: string | null;
  submission_text?: string | null;
  attachments?: ScanExamAttachment[];
  include_practice?: boolean;
  include_lesson_plan?: boolean;
}

export interface MentorHomeworkGradingOutput {
  extracted_work_summary: string;
  suggested_score: number;
  score_breakdown: Array<{ item: string; score: number; max_score: number; comment: string }>;
  three_axis_errors: {
    concept_pct: number;
    operation_pct: number;
    reading_pct: number;
  };
  specific_mistakes: Array<{ step: string; issue: string; fix_hint: string }>;
  praise_points: string[];
  mentor_feedback_draft: string;
  parent_report_snippet: string;
  targeted_practice: Array<{ question: string; hint: string; answer: string }>;
  lesson_plan_30m: string | null;
  contains_contact_pii: boolean;
}

export interface IAiTutorProvider {
  diagnose(input: DiagnoseInput): Promise<AiCallResult<DiagnoseOutput>>;
  reviewLecture(input: ReviewLectureInput): Promise<AiCallResult<ReviewLectureOutput>>;
  gradeReverseProof(input: GradeReverseProofInput): Promise<AiCallResult<GradeReverseProofOutput>>;
  hintSocratic(input: HintSocraticInput): Promise<AiCallResult<HintSocraticOutput>>;
  scanExamToStructuredJson(input: ScanExamInput): Promise<AiCallResult<ScanExamOutput>>;
  generateJournalWeeklyReflection(
    input: JournalWeeklyReflectionInput
  ): Promise<AiCallResult<JournalWeeklyReflectionOutput>>;
  gradeStudentHomeworkForMentor(
    input: MentorHomeworkGradingInput
  ): Promise<AiCallResult<MentorHomeworkGradingOutput>>;
}

const SYSTEM_GUARDRAIL_PROMPT = `
Bạn là Trợ lý Học tập AI của nền tảng KIOSTUDY dành cho học sinh Việt Nam lớp 6–12 theo chương trình GDPT 2018.
QUY TẮC BẮT BUỘC:
1. Ngôn ngữ: Tiếng Việt chuẩn mực, đầy đủ dấu, gần gũi, khích lệ học sinh.
2. Tuyệt đối KHÔNG làm hộ bài tập hay đưa lời giải chép sẵn hoàn chỉnh khi học sinh chỉ gửi đề xin đáp án. Luôn tập trung chẩn đoán lỗ hổng nhận thức (Khái niệm – Thao tác – Đọc hiểu) và gợi mở tư duy từng bước theo phương pháp Socratic.
3. An toàn học đường: Không phát sinh nội dung độc hại, không yêu cầu hay lưu thông tin cá nhân nhạy cảm.
4. Luôn trả về đúng định dạng JSON hợp lệ theo schema được yêu cầu, không kèm markdown thừa.
`.trim();

export function normalizeThreeAxisGaps(
  rawConcept: unknown,
  rawOperation: unknown,
  rawComprehension: unknown
): {
  concept_gap_pct: number;
  operation_gap_pct: number;
  comprehension_gap_pct: number;
} {
  let c = Math.max(0, Math.round(Number(rawConcept) || 0));
  let o = Math.max(0, Math.round(Number(rawOperation) || 0));
  let r = Math.max(0, Math.round(Number(rawComprehension) || 0));

  const sum = c + o + r;
  if (sum <= 0) {
    return { concept_gap_pct: 40, operation_gap_pct: 35, comprehension_gap_pct: 25 };
  }
  if (sum === 100) {
    return { concept_gap_pct: c, operation_gap_pct: o, comprehension_gap_pct: r };
  }

  c = Math.round((c / sum) * 100);
  o = Math.round((o / sum) * 100);
  r = 100 - c - o;
  if (r < 0) {
    o += r;
    r = 0;
  }
  return { concept_gap_pct: c, operation_gap_pct: o, comprehension_gap_pct: r };
}

function parseJsonResponse<T>(rawText: string | undefined): T {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned) as T;
}

interface GeminiAttemptConfig {
  label: string;
  vertexai: boolean;
  model: string;
}

class GeminiHybridTutorProvider implements IAiTutorProvider {
  private workingConfig: GeminiAttemptConfig | null = null;

  private getAttemptList(apiKey: string): GeminiAttemptConfig[] {
    if (this.workingConfig) {
      return [this.workingConfig];
    }

    const preferredModel = process.env.GEMINI_MODEL?.trim();
    const isAqKey = apiKey.startsWith('AQ.');

    const list: GeminiAttemptConfig[] = [];
    if (preferredModel) {
      list.push({ label: `ai-studio:${preferredModel}`, vertexai: false, model: preferredModel });
      if (isAqKey) {
        list.push({ label: `vertex:${preferredModel}`, vertexai: true, model: preferredModel });
      }
    }

    // Ưu tiên cấu hình đã kiểm chứng hoạt động với key hiện tại + chuỗi fallback model
    list.push(
      { label: 'ai-studio:gemini-3.5-flash-lite', vertexai: false, model: 'gemini-3.5-flash-lite' },
      { label: 'ai-studio:gemini-3.8-flash', vertexai: false, model: 'gemini-3.8-flash' }
    );

    if (isAqKey) {
      list.push(
        { label: 'vertex:gemini-2.5-flash', vertexai: true, model: 'gemini-2.5-flash' },
        { label: 'vertex:gemini-2.0-flash', vertexai: true, model: 'gemini-2.0-flash' }
      );
    }

    list.push(
      { label: 'ai-studio:gemini-2.5-flash', vertexai: false, model: 'gemini-2.5-flash' },
      { label: 'ai-studio:gemini-2.0-flash', vertexai: false, model: 'gemini-2.0-flash' }
    );

    return list;
  }

  private async callGeminiJson<T>(
    prompt: string,
    media?: { base64: string; mimeType: string } | Array<{ base64: string; mimeType: string }>,
    customSystemInstruction?: string
  ): Promise<{ parsed: T; model: string } | null> {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) return null;

    const attachments = Array.isArray(media) ? media : media ? [media] : [];
    const attempts = this.getAttemptList(apiKey);

    for (const cfg of attempts) {
      try {
        const client = cfg.vertexai
          ? new GoogleGenAI({ vertexai: true, apiKey })
          : new GoogleGenAI({ apiKey });

        const contents: unknown =
          attachments.length > 0
            ? [
                {
                  role: 'user',
                  parts: [
                    { text: prompt },
                    ...attachments.map((att) => ({
                      inlineData: {
                        mimeType: att.mimeType || 'image/png',
                        data: att.base64,
                      },
                    })),
                  ],
                },
              ]
            : prompt;

        const response = await client.models.generateContent({
          model: cfg.model,
          contents: contents as never,
          config: {
            systemInstruction: customSystemInstruction || SYSTEM_GUARDRAIL_PROMPT,
            responseMimeType: 'application/json',
            temperature: 0.25,
          },
        });

        const parsed = parseJsonResponse<T>(response.text);
        this.workingConfig = cfg;
        return { parsed, model: cfg.model };
      } catch (err) {
        console.warn(
          `[aiProvider] Attempt ${cfg.label} failed:`,
          err instanceof Error ? err.message.slice(0, 180) : String(err)
        );
        if (this.workingConfig && this.workingConfig.label === cfg.label) {
          this.workingConfig = null;
        }
      }
    }

    return null;
  }

  async diagnose(input: DiagnoseInput): Promise<AiCallResult<DiagnoseOutput>> {
    const subjectContext = input.subject_name
      ? `Môn học: ${input.subject_name}${input.grade_level ? ` (Lớp ${input.grade_level})` : ''}.`
      : 'Chương trình GDPT 2018 lớp 6–12.';

    const prompt = `
${subjectContext}
Hãy đóng vai giáo viên chấm bài chi tiết, phân tích bài làm / câu hỏi sau của học sinh và chẩn đoán chính xác 3 dạng đứt gãy nhận thức:
- concept_gap_pct: % lỗi hổng khái niệm/định lý
- operation_gap_pct: % lỗi thao tác biến đổi/tính toán
- comprehension_gap_pct: % lỗi đọc hiểu đề/bỏ sót điều kiện
(BẮT BUỘC tổng 3 số nguyên = 100).

Yêu cầu chất lượng:
- Chỉ đích danh bước làm bị sai cụ thể trong bài của học sinh (trích dẫn phép biến đổi/ý sai nếu có), súc tích, tránh nhận xét chung chung.
- Dùng ký hiệu LaTeX $...$ gọn gàng nếu có công thức toán/lý/hóa.
- Tuyệt đối không đưa bài giải hoàn chỉnh chép sẵn.

Nội dung học sinh gửi:
"""
${input.content_text || 'Học sinh gửi hình ảnh bài làm/đề bài đính kèm.'}
"""

Trả về JSON đúng cấu trúc:
{
  "summary_text": "Tóm tắt chẩn đoán ngắn gọn, chỉ rõ điểm mạnh và bước sai cốt lõi",
  "concept_gap_pct": 40,
  "operation_gap_pct": 35,
  "comprehension_gap_pct": 25,
  "root_cause": "Chỉ chính xác bước sai và nguyên nhân gốc rễ (không giải hộ bài)",
  "recommended_topics": ["Chuyên đề 1", "Chuyên đề 2", "Chuyên đề 3"],
  "study_advice": "Lời khuyên hành động cụ thể từng bước để tự sửa bài"
}
`.trim();

    const imagePart = input.image_base64
      ? { base64: input.image_base64, mimeType: input.image_mime_type || 'image/png' }
      : undefined;

    const geminiRes = await this.callGeminiJson<DiagnoseOutput>(prompt, imagePart);
    if (geminiRes?.parsed) {
      const p = geminiRes.parsed;
      const gaps = normalizeThreeAxisGaps(
        p.concept_gap_pct,
        p.operation_gap_pct,
        p.comprehension_gap_pct
      );
      return {
        ai_provider_mode: 'GEMINI',
        model_used: geminiRes.model,
        data: {
          summary_text: normalizeLatexText(
            String(p.summary_text || 'Đã hoàn tất chẩn đoán 3 dạng lỗi nhận thức.')
          ),
          ...gaps,
          root_cause: normalizeLatexText(
            String(p.root_cause || 'Cần củng cố điều kiện xác định và kiểm tra lại bước biến đổi.')
          ),
          recommended_topics: Array.isArray(p.recommended_topics)
            ? p.recommended_topics.map((t) => normalizeLatexText(String(t))).slice(0, 6)
            : ['Ôn tập khái niệm trọng tâm'],
          study_advice: normalizeLatexText(
            String(p.study_advice || 'Hãy làm lại từng bước theo gợi ý và tự kiểm tra bằng Flashcard.')
          ),
        },
      };
    }

    // Rule-based Fallback
    const textLower = (input.content_text || '').toLowerCase();
    let c = 40;
    let o = 35;
    let r = 25;
    const topics: string[] = [];

    if (/parabol|hàm số|đỉnh|đồng biến|nghịch biến/.test(textLower)) {
      c = 45;
      o = 35;
      r = 20;
      topics.push('Hàm số bậc hai & Tọa độ đỉnh Parabol', 'Tính đơn điệu hàm số', 'Biến đổi bình phương hoàn chỉnh');
    } else if (/tích phân|đạo hàm|cực trị|tiệm cận/.test(textLower)) {
      c = 35;
      o = 45;
      r = 20;
      topics.push('Bảng đạo hàm & Quy tắc tính', 'Xét dấu đạo hàm tìm cực trị', 'Đường tiệm cận đồ thị');
    } else if (/present|tense|grammar|tiếng anh|unit/.test(textLower)) {
      c = 30;
      o = 25;
      r = 45;
      topics.push('Phân biệt thì Hiện tại đơn & Hiện tại tiếp diễn', 'Động từ trạng thái (Stative Verbs)', 'Đọc hiểu dấu hiệu nhận biết thì');
    } else if (/nghị luận|tu từ|văn|thơ|đọc hiểu/.test(textLower)) {
      c = 35;
      o = 15;
      r = 50;
      topics.push('Xác định luận đề & hệ thống luận điểm', 'Phân tích hiệu quả biện pháp tu từ', 'Kỹ năng đọc hiểu văn bản GDPT 2018');
    } else {
      topics.push(
        input.subject_name ? `Kiến thức trọng tâm ${input.subject_name}` : 'Ôn tập khái niệm nền tảng',
        'Rèn thao tác trình bày từng bước',
        'Đọc kỹ giả thiết và điều kiện bài toán'
      );
    }

    return {
      ai_provider_mode: 'FALLBACK',
      model_used: 'rule-based-fallback-v1',
      data: {
        summary_text: `Chẩn đoán dự phòng (${input.subject_name || 'GDPT 2018'}): Hệ thống phát hiện trọng tâm cần khắc phục nằm ở khái niệm (${c}%), thao tác biến đổi (${o}%) và đọc hiểu đề (${r}%).`,
        concept_gap_pct: c,
        operation_gap_pct: o,
        comprehension_gap_pct: r,
        root_cause:
          'Thường nhầm lẫn điều kiện áp dụng định lý/công thức hoặc vội vàng ở bước biến đổi trung gian mà chưa đối chiếu lại yêu cầu đề bài.',
        recommended_topics: topics,
        study_advice:
          'Em hãy tóm tắt lại 3 công thức cốt lõi bằng Flashcard, sau đó tự làm lại một bài tương tự và thử giải thích miệng theo phương pháp Bằng chứng ngược.',
      },
    };
  }

  async reviewLecture(input: ReviewLectureInput): Promise<AiCallResult<ReviewLectureOutput>> {
    const prompt = `
Hãy đóng vai chuyên gia sư phạm GDPT 2018, review bài giảng sau và tạo bộ thẻ ghi nhớ Flashcard + Minigame trắc nghiệm:
Tiêu đề: "${input.title}"
Môn học: ${input.subject_name || 'GDPT 2018'}
Nội dung bài giảng:
"""
${input.lecture_text.slice(0, 6000)}
"""

Trả về JSON đúng cấu trúc:
{
  "title": "Tiêu đề bộ thẻ ôn tập",
  "bullet_summary": ["Ý tóm tắt 1", "Ý tóm tắt 2", "Ý tóm tắt 3", "Ý tóm tắt 4"],
  "key_concepts": ["Khái niệm cốt lõi 1", "Khái niệm cốt lõi 2", "Khái niệm cốt lõi 3"],
  "flashcards": [
    { "front": "Câu hỏi ngắn mặt trước", "back": "Kiến thức chuẩn mặt sau", "tip": "Mẹo ghi nhớ nhanh" }
  ],
  "minigame_mcqs": [
    {
      "question": "Câu hỏi trắc nghiệm kiểm tra hiểu bài",
      "options": ["Đáp án A", "Đáp án B", "Đáp án C", "Đáp án D"],
      "correct_answer": "Đáp án A",
      "explanation": "Giải thích ngắn gọn"
    }
  ]
}
Yêu cầu: flashcards có đúng 8 đến 10 thẻ; minigame_mcqs có đúng 5 câu.
`.trim();

    const geminiRes = await this.callGeminiJson<ReviewLectureOutput>(prompt);
    if (geminiRes?.parsed && Array.isArray(geminiRes.parsed.flashcards)) {
      const p = geminiRes.parsed;
      return {
        ai_provider_mode: 'GEMINI',
        model_used: geminiRes.model,
        data: {
          title: String(p.title || input.title),
          bullet_summary: Array.isArray(p.bullet_summary) ? p.bullet_summary.map(String) : [],
          key_concepts: Array.isArray(p.key_concepts) ? p.key_concepts.map(String) : [],
          flashcards: p.flashcards.slice(0, 10).map((fc) => ({
            front: String(fc.front || ''),
            back: String(fc.back || ''),
            tip: String(fc.tip || 'Ghi nhớ từ khóa trọng tâm'),
          })),
          minigame_mcqs: Array.isArray(p.minigame_mcqs)
            ? p.minigame_mcqs.slice(0, 5).map((m) => ({
                question: String(m.question || ''),
                options: Array.isArray(m.options) ? m.options.map(String) : [],
                correct_answer: String(m.correct_answer || ''),
                explanation: String(m.explanation || ''),
              }))
            : [],
        },
      };
    }

    // Rule-based Fallback: lấy câu hỏi thực tế cùng môn/chuyên đề từ bảng questions
    let dbMcqs: MinigameMcqItem[] = [];
    try {
      const [qRows] = await pool.query<RowDataPacket[]>(
        `SELECT q.content, q.options_json, q.correct_answer, q.explanation
         FROM questions q
         INNER JOIN exams e ON e.id = q.exam_id
         WHERE q.question_type IN ('MCQ', 'TRUE_FALSE')
         ${input.subject_grade_id ? 'AND e.subject_grade_id = ?' : ''}
         ORDER BY q.id ASC
         LIMIT 5`,
        input.subject_grade_id ? [input.subject_grade_id] : []
      );
      dbMcqs = qRows.map((q) => ({
        question: String(q.content),
        options: Array.isArray(q.options_json) ? q.options_json.map(String) : ['ĐÚNG', 'SAI'],
        correct_answer: String(q.correct_answer),
        explanation: String(q.explanation || 'Đối chiếu với kiến thức chuẩn trong bài giảng.'),
      }));
    } catch {
      // ignore fallback DB query errors
    }

    const lines = input.lecture_text
      .split(/\r?\n/)
      .map((l) => l.replace(/^[#*\-\d.\s]+/, '').trim())
      .filter((l) => l.length >= 12);

    const summary = lines.slice(0, 4);
    if (summary.length === 0) {
      summary.push(`Tóm tắt kiến thức trọng tâm bài: ${input.title}`);
    }

    const flashcards: FlashcardItem[] = [];
    for (let i = 0; i < 8; i += 1) {
      const snippet = lines[i % Math.max(1, lines.length)] || input.title;
      flashcards.push({
        front: `Ý trọng tâm #${i + 1} của bài "${input.title}" là gì?`,
        back: snippet,
        tip: 'Tự diễn đạt lại bằng lời của em không nhìn vở.',
      });
    }

    while (dbMcqs.length < 5) {
      const idx = dbMcqs.length + 1;
      dbMcqs.push({
        question: `Câu ôn tập nhanh #${idx} cho bài "${input.title}": Bước nào quan trọng nhất khi vận dụng kiến thức?`,
        options: [
          'Kiểm tra điều kiện áp dụng trước khi tính toán',
          'Bỏ qua giả thiết đề bài',
          'Học thuộc đáp án mà không hiểu bản chất',
          'Không cần kiểm tra lại kết quả',
        ],
        correct_answer: 'Kiểm tra điều kiện áp dụng trước khi tính toán',
        explanation: 'Luôn kiểm tra điều kiện xác định và đối chiếu giả thiết theo chuẩn GDPT 2018.',
      });
    }

    return {
      ai_provider_mode: 'FALLBACK',
      model_used: 'rule-based-fallback-v1',
      data: {
        title: `Bộ thẻ ôn tập: ${input.title}`,
        bullet_summary: summary,
        key_concepts: summary.slice(0, 3),
        flashcards,
        minigame_mcqs: dbMcqs.slice(0, 5),
      },
    };
  }

  async gradeReverseProof(
    input: GradeReverseProofInput
  ): Promise<AiCallResult<GradeReverseProofOutput>> {
    const prompt = `
Bạn là giám khảo chấm bài "Bằng chứng ngược" (Reverse Proof) trên KIOSTUDY nhằm kiểm tra học sinh có THỰC HIỂU kiến thức hay chỉ học vẹt.
Mục tiêu kiến thức của buổi học:
"""
${input.topic_goal}
"""
Bài giải thích lại của học sinh:
"""
${input.explanation_text}
"""
${input.audio_transcript ? `Bản ghi âm chuyển thành văn bản:\n"""\n${input.audio_transcript}\n"""` : ''}

Hãy chấm điểm khách quan từ 0 đến 100 (passed = true nếu mastery_score >= 70).
Trả về JSON đúng cấu trúc:
{
  "mastery_score": 85,
  "passed": true,
  "strengths": ["Điểm mạnh 1", "Điểm mạnh 2"],
  "missing_concepts": ["Ý còn thiếu hoặc cần làm rõ hơn"],
  "follow_up_question": "1 câu hỏi đào sâu để kiểm tra độ vững kiến thức"
}
`.trim();

    const geminiRes = await this.callGeminiJson<GradeReverseProofOutput>(prompt);
    if (geminiRes?.parsed) {
      const p = geminiRes.parsed;
      const score = Math.min(100, Math.max(0, Math.round(Number(p.mastery_score) || 0)));
      return {
        ai_provider_mode: 'GEMINI',
        model_used: geminiRes.model,
        data: {
          mastery_score: score,
          passed: score >= 70,
          strengths: Array.isArray(p.strengths) ? p.strengths.map(String) : ['Đã trình bày được ý chính.'],
          missing_concepts: Array.isArray(p.missing_concepts) ? p.missing_concepts.map(String) : [],
          follow_up_question: String(
            p.follow_up_question || 'Nếu đề bài thay đổi điều kiện ban đầu, em sẽ điều chỉnh cách làm thế nào?'
          ),
        },
      };
    }

    // Rule-based Fallback
    const words = input.explanation_text.trim().split(/\s+/).filter(Boolean);
    const goalTokens = input.topic_goal
      .toLowerCase()
      .split(/[\s,.;:!?()\-]+/)
      .filter((w) => w.length >= 3);
    const explanationLower = input.explanation_text.toLowerCase();
    const matchedKeywords = goalTokens.filter((t) => explanationLower.includes(t));
    const keywordBonus = Math.min(20, matchedKeywords.length * 4);
    const lengthScore = Math.min(72, 48 + Math.floor(words.length * 1.1));
    const score = Math.min(95, Math.max(55, lengthScore + keywordBonus));

    return {
      ai_provider_mode: 'FALLBACK',
      model_used: 'rule-based-fallback-v1',
      data: {
        mastery_score: score,
        passed: score >= 70,
        strengths: [
          'Học sinh đã chủ động diễn đạt lại kiến thức bằng ngôn ngữ của mình.',
          matchedKeywords.length > 0
            ? `Đề cập trúng các từ khóa mục tiêu (${matchedKeywords.slice(0, 3).join(', ')}).`
            : 'Bố cục trình bày rõ ràng.',
        ],
        missing_concepts:
          score >= 80
            ? ['Có thể bổ sung thêm 1 ví dụ tự đặt để minh họa rõ hơn.']
            : ['Cần giải thích kỹ hơn điều kiện áp dụng công thức và lý do từng bước biến đổi.'],
        follow_up_question:
          'Nếu gặp một bài toán có tham số hoặc dấu âm ở hệ số, bước nào em cần lưu ý kiểm tra đầu tiên?',
      },
    };
  }

  async hintSocratic(input: HintSocraticInput): Promise<AiCallResult<HintSocraticOutput>> {
    const historyTurns = (input.conversation_history || []).slice(-6);
    const historyBlock =
      historyTurns.length > 0
        ? `\nLịch sử hội thoại gần nhất giữa học sinh và trợ lý:\n${historyTurns
            .map(
              (t, idx) =>
                `${idx + 1}. ${t.role === 'student' ? 'Học sinh' : 'Trợ lý'}: ${t.content}`
            )
            .join('\n')}\n`
        : '';

    const prompt = `
Học sinh đang trao đổi để tự giải bài tập sau (TUYỆT ĐỐI KHÔNG giải hộ hoàn chỉnh, KHÔNG đưa đáp án cuối cùng; dùng LaTeX $...$ cho công thức nếu cần):
Bài tập gốc / Câu hỏi hiện tại:
"""
${input.question_text}
"""
${input.student_attempt ? `Phản hồi / bước làm mới nhất của học sinh:\n"""\n${input.student_attempt}\n"""` : ''}
${historyBlock}
Dựa vào bước suy luận hiện tại của học sinh, hãy phản hồi ngắn gọn, khích lệ và dẫn dắt sang bước tiếp theo hợp lý nhất.
Trả về JSON đúng cấu trúc:
{
  "guiding_hint": "Nhận xét nhanh bước học sinh vừa làm và gợi ý bước tiếp theo theo phương pháp Socratic",
  "concept_reminder": "Nhắc lại 1 định nghĩa/định lý/công thức liên quan trực tiếp",
  "warmup_question": "1 câu hỏi nhỏ tiếp theo để học sinh tự trả lời ngay"
}
`.trim();

    const geminiRes = await this.callGeminiJson<HintSocraticOutput>(prompt);
    if (geminiRes?.parsed) {
      const p = geminiRes.parsed;
      return {
        ai_provider_mode: 'GEMINI',
        model_used: geminiRes.model,
        data: {
          guiding_hint: normalizeLatexText(
            String(p.guiding_hint || 'Hãy gạch chân các dữ kiện đã cho và xác định ẩn số cần tìm.')
          ),
          concept_reminder: normalizeLatexText(
            String(p.concept_reminder || 'Xem lại định nghĩa và điều kiện xác định của dạng bài này.')
          ),
          warmup_question: normalizeLatexText(
            String(p.warmup_question || 'Từ đề bài trên, điều kiện đầu tiên của ẩn là gì?')
          ),
        },
      };
    }

    return {
      ai_provider_mode: 'FALLBACK',
      model_used: 'rule-based-fallback-v1',
      data: {
        guiding_hint:
          'Em hãy đọc lại đề, liệt kê rõ giả thiết đã cho và xác định xem bài toán yêu cầu chứng minh hay tìm giá trị gì trước khi đặt phép tính.',
        concept_reminder:
          'Luôn kiểm tra điều kiện xác định (mẫu khác 0, biểu thức trong căn không âm, hoặc dấu hệ số a) trước khi biến đổi tương đương.',
        warmup_question:
          'Theo em, công thức hoặc định lý nào trong chương học hiện tại liên kết trực tiếp các đại lượng xuất hiện trong đề?',
      },
    };
  }

  async scanExamToStructuredJson(input: ScanExamInput): Promise<AiCallResult<ScanExamOutput>> {
    const examScannerSystemPrompt = `
Bạn là chuyên gia số hóa và biên tập đề thi chuẩn Chương trình GDPT 2018 (Lớp 6–12) của KIOSTUDY.
NHIỆM VỤ: Đọc ảnh chụp, file PDF hoặc văn bản đề thi do người dùng tải lên, bóc tách CHÍNH XÁC từng câu hỏi thành JSON chuẩn hóa để nhập vào hệ thống thi trực tuyến.
QUY TẮC BẮT BUỘC VỀ CÔNG THỨC TOÁN / LÝ / HÓA (KATEX):
1. Mọi công thức Toán / Vật Lý / Hóa Học (đặc biệt vectơ lực, vận tốc, gia tốc, tọa độ) BẮT BUỘC viết bằng LaTeX chuẩn KaTeX bọc trong $...$:
   - Vectơ 1 chữ cái: dùng $\\vec{F}_1$, $\\vec{F}_2$, $\\vec{F}_{hl}$, $\\vec{v}_0$, $\\vec{a}$.
   - Vectơ 2 chữ cái: dùng $\\overrightarrow{AB}$, $\\overrightarrow{OM}$.
   - Phân số, căn thức, chỉ số: dùng $\\frac{a}{b}$, $\\sqrt{x}$, $x^2$, $H_2SO_4$.
2. TUYỆT ĐỐI KHÔNG dùng ký tự mũi tên Unicode ghép vỡ (như F1→, →F1, F⃗₁), KHÔNG dùng delimiter \\(...\\) hoặc \\[...\\], KHÔNG để khoảng trắng ngay sau dấu $ mở hoặc ngay trước dấu $ đóng (viết "$\\vec{F}_1$", KHÔNG viết "$ \\vec{F}_1 $").
3. Escape chuẩn dấu \\\\ trong chuỗi JSON (ví dụ: "\\\\vec{F}_1", "\\\\frac{1}{2}", "\\\\overrightarrow{AB}").
4. Giữ nguyên nội dung câu hỏi tiếng Việt chuẩn dấu; phân loại chính xác 3 dạng: MCQ (trắc nghiệm 4 phương án), TRUE_FALSE (đúng/sai), SHORT_ANSWER (trả lời ngắn).
5. Với MCQ, mảng "options" chứa nội dung từng phương án (không lặp tiền tố "A.", "B." nếu không cần thiết), và "correct_answer" PHẢI khớp chính xác 100% với 1 phần tử trong "options".
6. Nếu đề gốc chưa ghi đáp án, hãy tự giải chính xác để điền "correct_answer", viết "explanation" ngắn gọn từng bước và đặt "ai_solved": true.
7. Chỉ trả về JSON hợp lệ theo schema, không thêm markdown thừa.
`.trim();

    const batchPageFrom = Math.max(1, Number(input.batch_page_from || 1));
    const batchPageTo = Math.max(batchPageFrom, Number(input.batch_page_to || batchPageFrom));
    const visualCueRegex =
      /(hình\s*(vẽ|bên|sau|dưới|trên|\d+)|đồ\s*thị\s*(bên|sau|hàm\s*số|dưới)|bảng\s*(số\s*liệu|biến\s*thiên|sau|bên)|mạch\s*điện|sơ\s*đồ|biểu\s*đồ|lược\s*đồ|bản\s*đồ|như\s*hình)/i;

    const prompt = `
Hãy số hóa đề thi sau thành bộ đề luyện thi KIOSTUDY (đang xử lý khoảng trang gốc: Trang ${batchPageFrom} đến Trang ${batchPageTo}):
${input.exam_title_hint ? `- Gợi ý tiêu đề: ${input.exam_title_hint}` : ''}
${input.grade_level ? `- Gợi ý khối lớp: Lớp ${input.grade_level}` : ''}
${input.subject_code ? `- Gợi ý mã môn: ${input.subject_code}` : ''}
${input.raw_text ? `\nNội dung văn bản đề thi:\n"""\n${input.raw_text.slice(0, 14000)}\n"""` : '\n(Đề thi nằm trong các ảnh/PDF đính kèm)'}

Trả về JSON đúng cấu trúc sau:
{
  "title": "Tên bộ đề ngắn gọn rõ ràng",
  "suggested_grade": 10,
  "suggested_subject_code": "TOAN",
  "exam_category": "MIDTERM",
  "duration_minutes": 45,
  "questions": [
    {
      "question_type": "MCQ",
      "content": "Nội dung câu hỏi (dùng LaTeX $...$ nếu có công thức)",
      "options": ["Phương án 1", "Phương án 2", "Phương án 3", "Phương án 4"],
      "correct_answer": "Phương án 1",
      "explanation": "Lời giải ngắn gọn từng bước",
      "skill_tag": "Tên chuyên đề/kỹ năng",
      "ai_solved": true,
      "needs_image": false,
      "image_hint": null,
      "source_page_number": ${batchPageFrom}
    }
  ]
}
Lưu ý:
- suggested_grade là số nguyên từ 6 đến 12.
- suggested_subject_code chọn trong: TOAN, VAN, ANH, LY, HOA, SINH, SU, DIA, KHTN.
- exam_category chọn trong: MIDTERM, FINAL, GRADE10, THPTQG, HSG.
- Với TRUE_FALSE, options là ["Đúng", "Sai"] và correct_answer là "Đúng" hoặc "Sai".
- Với SHORT_ANSWER, options là [] và correct_answer là đáp án ngắn gọn.
- Đặt "needs_image": true nếu câu hỏi nhắc tới hình vẽ, đồ thị, bảng số liệu, mạch điện, sơ đồ, biểu đồ; kèm "image_hint" mô tả ngắn hình cần cắt (VD: "Đồ thị hàm số y = ax^3 + bx^2 + cx + d") và "source_page_number" là số trang gốc (nằm trong ${batchPageFrom}..${batchPageTo}) chứa câu hỏi đó.
`.trim();

    const geminiRes = await this.callGeminiJson<ScanExamOutput>(
      prompt,
      input.attachments && input.attachments.length > 0 ? input.attachments : undefined,
      examScannerSystemPrompt
    );

    if (geminiRes?.parsed && Array.isArray(geminiRes.parsed.questions) && geminiRes.parsed.questions.length > 0) {
      const p = geminiRes.parsed;
      const validCats = ['MIDTERM', 'FINAL', 'GRADE10', 'THPTQG', 'HSG'] as const;
      const cat = validCats.includes(p.exam_category) ? p.exam_category : 'MIDTERM';
      const grade = Math.min(12, Math.max(6, Math.round(Number(p.suggested_grade) || input.grade_level || 10)));
      const duration = Math.min(180, Math.max(5, Math.round(Number(p.duration_minutes) || 45)));

      const sanitizedQuestions: ScannedQuestionItem[] = p.questions
        .filter((q) => q && typeof q.content === 'string' && q.content.trim().length >= 3)
        .slice(0, 50)
        .map((q) => {
          const qType =
            q.question_type === 'TRUE_FALSE' || q.question_type === 'SHORT_ANSWER'
              ? q.question_type
              : 'MCQ';
          let options = Array.isArray(q.options)
            ? q.options.map((o) => normalizeExamLatex(String(o))).filter(Boolean)
            : [];
          if (qType === 'TRUE_FALSE' && options.length === 0) {
            options = ['Đúng', 'Sai'];
          }
          let correct = normalizeExamLatex(String(q.correct_answer || ''));
          if (qType === 'MCQ' && options.length > 0 && !options.includes(correct)) {
            const letterIdx = ['A', 'B', 'C', 'D'].indexOf(correct.toUpperCase().replace(/\.$/, ''));
            if (letterIdx >= 0 && options[letterIdx]) {
              correct = options[letterIdx];
            } else {
              correct = options[0];
            }
          }
          if (!correct) {
            correct = qType === 'TRUE_FALSE' ? 'Đúng' : options[0] || 'Đang cập nhật';
          }
          const cleanContent = normalizeExamLatex(String(q.content));
          const detectedVisual = visualCueRegex.test(cleanContent);
          const needsImage = Boolean(q.needs_image) || detectedVisual;
          const rawPage = Number(q.source_page_number);
          const sourcePageNumber =
            Number.isFinite(rawPage) && rawPage >= batchPageFrom && rawPage <= batchPageTo
              ? Math.round(rawPage)
              : batchPageFrom;
          return {
            question_type: qType,
            content: cleanContent,
            options,
            correct_answer: correct,
            explanation: normalizeExamLatex(
              String(q.explanation || 'Xem lại kiến thức trọng tâm chuyên đề.')
            ),
            skill_tag: String(q.skill_tag || 'Tổng hợp').trim().slice(0, 100),
            ai_solved: Boolean(q.ai_solved),
            needs_image: needsImage,
            image_hint: needsImage
              ? String(q.image_hint || 'Hình vẽ / đồ thị minh họa của câu hỏi trong đề gốc')
                  .trim()
                  .slice(0, 200)
              : null,
            source_page_number: sourcePageNumber,
          };
        });

      if (sanitizedQuestions.length > 0) {
        return {
          ai_provider_mode: 'GEMINI',
          model_used: geminiRes.model,
          data: {
            title: String(p.title || input.exam_title_hint || `Đề luyện tập lớp ${grade}`).trim().slice(0, 255),
            suggested_grade: grade,
            suggested_subject_code: String(p.suggested_subject_code || input.subject_code || 'TOAN').toUpperCase(),
            exam_category: cat,
            duration_minutes: duration,
            questions: sanitizedQuestions,
          },
        };
      }
    }

    // Rule-based Fallback khi gửi văn bản mà API tạm lỗi/bận
    const fallbackQuestions: ScannedQuestionItem[] = [];
    const raw = (input.raw_text || '').trim();
    if (raw) {
      const blocks = raw
        .split(/(?:^|\n)\s*(?:Câu|Bài)\s*\d+\s*[:.)]\s*/i)
        .map((b) => b.trim())
        .filter((b) => b.length >= 6);

      for (const blk of blocks.slice(0, 25)) {
        const optMatches = blk.match(/(?:^|\n|\s)([A-D])\.\s*([^\n]+)/g);
        const cleanBlk = blk.replace(/---\s*\[Trang\s*\d+\]\s*---/g, '').trim();
        const needsImage = visualCueRegex.test(cleanBlk);
        if (optMatches && optMatches.length >= 2) {
          const firstIdx = cleanBlk.search(/(?:^|\n|\s)A\.\s*/);
          const stem = firstIdx > 0 ? cleanBlk.slice(0, firstIdx).trim() : cleanBlk.split('\n')[0].trim();
          const options = optMatches.map((m) => normalizeExamLatex(m.replace(/^\s*[A-D]\.\s*/, '').trim()));
          const ansMatch = cleanBlk.match(/(?:Đáp án|Key|Answer)\s*[:\-]?\s*([A-D])/i);
          const ansIdx = ansMatch ? ['A', 'B', 'C', 'D'].indexOf(ansMatch[1].toUpperCase()) : 0;
          fallbackQuestions.push({
            question_type: 'MCQ',
            content: normalizeExamLatex(stem || cleanBlk.slice(0, 200)),
            options,
            correct_answer: options[Math.max(0, ansIdx)] || options[0],
            explanation: 'Được bóc tách tự động từ văn bản đề thi — vui lòng rà soát lại đáp án.',
            skill_tag: 'Tự bóc tách',
            ai_solved: !ansMatch,
            needs_image: needsImage,
            image_hint: needsImage ? 'Cắt hoặc chọn hình minh họa tương ứng từ đề gốc' : null,
            source_page_number: batchPageFrom,
          });
        } else {
          fallbackQuestions.push({
            question_type: 'SHORT_ANSWER',
            content: normalizeExamLatex(cleanBlk.slice(0, 500)),
            options: [],
            correct_answer: 'Đang cập nhật',
            explanation: 'Vui lòng điền đáp án chuẩn trước khi lưu bộ đề.',
            skill_tag: 'Tự luận / Trả lời ngắn',
            ai_solved: true,
            needs_image: needsImage,
            image_hint: needsImage ? 'Cắt hoặc chọn hình minh họa tương ứng từ đề gốc' : null,
            source_page_number: batchPageFrom,
          });
        }
      }
    }

    const grade = Math.min(12, Math.max(6, Number(input.grade_level) || 10));
    return {
      ai_provider_mode: 'FALLBACK',
      model_used: 'rule-based-exam-parser-v1',
      data: {
        title: input.exam_title_hint || `Đề luyện tập lớp ${grade}`,
        suggested_grade: grade,
        suggested_subject_code: (input.subject_code || 'TOAN').toUpperCase(),
        exam_category: 'MIDTERM',
        duration_minutes: 45,
        questions: fallbackQuestions,
      },
    };
  }

  async generateJournalWeeklyReflection(
    input: JournalWeeklyReflectionInput
  ): Promise<AiCallResult<JournalWeeklyReflectionOutput>> {
    const prompt = `
Bạn là "Người bạn đồng hành" ấm áp trong Nhật ký trưởng thành của học sinh lớp 6–12 trên KIOSTUDY.
NGUYÊN TẮC CỐT LÕI:
- Giọng văn chân thành, dịu dàng, tôn trọng như một người bạn lớn đáng tin cậy.
- TUYỆT ĐỐI KHÔNG chấm điểm, KHÔNG đánh giá thấp, KHÔNG chê bai hay rao giảng.
- Không nhắc tên thật hay biệt danh bạn học; chỉ tập trung vào hành trình tự học và hiểu biết của học sinh.

Dữ liệu tổng hợp tuần này của học sinh:
- Số tối đã ghi nhật ký: ${input.days_written}/7
- Số tối tự ngồi vào học không cần nhắc: ${input.self_started_days}
- Số lần giảng bài / giúp bạn: ${input.helped_count}
- Số lần nhận ra "tưởng hiểu mà còn hổng" sau khi giảng: ${input.illusion_count}
- Số chỗ hổng đã tự gỡ được: ${input.gaps_resolved_count}
- Các nội dung đã giảng: ${input.taught_highlights.slice(0, 5).map((t) => `[${t.subject_name || 'Chung'}] ${t.taught_topic}`).join(' | ') || 'Chưa có'}
- Các chỗ hổng đang mở: ${input.open_gaps.slice(0, 5).map((g) => `[${g.subject_name || 'Chung'}] ${g.knowledge_gap}`).join(' | ') || 'Không có'}
- Điều học sinh tự hào: ${input.proud_note || 'Chưa ghi'}
- Nhịp cảm xúc tuần: ${input.moods.join(', ') || 'Bình tĩnh'}

Hãy trả về JSON đúng cấu trúc:
{
  "progress_highlight": "1-2 câu ghi nhận chân thành một bước tiến bộ nổi bật tuần này",
  "recurring_blindspot": "1-2 câu nhẹ nhàng chỉ ra một điểm mù hoặc chỗ hổng đáng chú ý (nếu chưa có chỗ hổng thì khích lệ việc tiếp tục đặt câu hỏi 'vì sao?')",
  "next_small_step": "1-2 câu gợi ý MỘT bước nhỏ cụ thể, dễ làm trong 15 phút vào tuần tới"
}
`.trim();

    const geminiRes = await this.callGeminiJson<{
      progress_highlight?: string;
      recurring_blindspot?: string;
      next_small_step?: string;
    }>(prompt);

    if (geminiRes?.parsed) {
      const p = geminiRes.parsed;
      const progressHighlight = normalizeLatexText(
        String(
          p.progress_highlight ||
            `Tuần này bạn đã dành thời gian dừng lại ghi ${input.days_written} tối nhật ký và tự nhìn rõ cách mình học — đó là một thói quen tự lập rất đáng quý.`
        )
      );
      const recurringBlindspot = normalizeLatexText(
        String(
          p.recurring_blindspot ||
            'Khi giảng lại cho người khác mà thấy khựng lại ở một bước nhỏ, đó chính là tín hiệu tốt giúp bạn tìm ra đúng điểm cần củng cố.'
        )
      );
      const nextSmallStep = normalizeLatexText(
        String(
          p.next_small_step ||
            'Tuần tới, bạn chỉ cần chọn 1 chỗ hổng nhỏ nhất, dành 15 phút tự giải thích lại thành lời và đánh dấu "Đã gỡ được" nhé.'
        )
      );

      const formatted = [
        `1. Bước tiến bộ tuần này: ${progressHighlight}`,
        `2. Điểm đáng chú ý: ${recurringBlindspot}`,
        `3. Một bước nhỏ cho tuần tới: ${nextSmallStep}`,
      ].join('\n\n');

      return {
        ai_provider_mode: 'GEMINI',
        model_used: geminiRes.model,
        data: {
          progress_highlight: progressHighlight,
          recurring_blindspot: recurringBlindspot,
          next_small_step: nextSmallStep,
          formatted_note: formatted,
        },
      };
    }

    // Rule-based warm companion fallback
    const topOpenSubject = input.open_gaps[0]?.subject_name || 'môn bạn đang ôn';
    const progressHighlight =
      input.helped_count > 0
        ? `Tuần này bạn đã thắp sáng ${input.days_written} ngôi sao nhật ký và ${input.helped_count} lần sẵn lòng giảng bài giúp bạn học — mỗi lần giảng lại là một lần bạn làm chủ kiến thức sâu hơn.`
        : `Tuần này bạn đã dành ${input.days_written} tối ngồi lại lắng nghe chính mình học${input.self_started_days > 0 ? ` và có ${input.self_started_days} tối tự giác ngồi vào bàn không cần ai nhắc` : ''}.`;

    const recurringBlindspot =
      input.open_gaps.length > 0
        ? `Ở môn ${topOpenSubject}, bạn đã gọi tên được ${input.open_gaps.length} chỗ còn hổng${input.illusion_count > 0 ? ` và nhận ra ${input.illusion_count} lần "tưởng hiểu mà giảng ra mới thấy vướng"` : ''}. Gọi tên đúng chỗ hổng đã là đi được nửa đường rồi.`
        : 'Bạn đang giữ nhịp hiểu bài khá chắc. Hãy tiếp tục ghi lại những câu hỏi "vì sao?" bất chợt xuất hiện khi làm bài để hiểu tới gốc rễ nhé.';

    const nextSmallStep =
      input.open_gaps.length > 0
        ? `Tuần tới, thử chọn đúng 1 chỗ hổng ở môn ${topOpenSubject}, mở AI gợi mở hỏi từng bước trong 15 phút rồi tự giảng lại bằng lời của mình xem sao nhé.`
        : 'Tuần tới, thử chọn 1 khái niệm bạn thấy thú vị nhất và giảng lại trong 3 phút cho một người bạn để kiểm tra độ chắc kiến thức nhé.';

    const formatted = [
      `1. Bước tiến bộ tuần này: ${progressHighlight}`,
      `2. Điểm đáng chú ý: ${recurringBlindspot}`,
      `3. Một bước nhỏ cho tuần tới: ${nextSmallStep}`,
    ].join('\n\n');

    return {
      ai_provider_mode: 'FALLBACK',
      model_used: 'companion-rule-v1',
      data: {
        progress_highlight: progressHighlight,
        recurring_blindspot: recurringBlindspot,
        next_small_step: nextSmallStep,
        formatted_note: formatted,
      },
    };
  }

  async gradeStudentHomeworkForMentor(
    input: MentorHomeworkGradingInput
  ): Promise<AiCallResult<MentorHomeworkGradingOutput>> {
    const subject = input.subject_name || 'Toán / Khoa học tự nhiên';
    const title = input.assignment_title || 'Bài tập về nhà';

    const prompt = `
Bạn là Trợ lý AI Chấm bài Chuyên sâu (Mentor AI Grading Copilot) hỗ trợ Cố vấn giáo viên trên KIOSTUDY (chương trình GDPT 2018 lớp 6–12).
Môn học: ${subject}
Tên bài tập: ${title}
${input.answer_key_text ? `Đáp án mẫu / Lời giải chuẩn từ Cố vấn:\n${input.answer_key_text.slice(0, 3000)}` : ''}
${input.rubric_text ? `Thang điểm / Tiêu chí chấm:\n${input.rubric_text.slice(0, 1500)}` : ''}
${input.submission_text ? `Nội dung bài làm dạng chữ của học sinh:\n${input.submission_text.slice(0, 4000)}` : ''}

QUY TẮC BẮT BUỘC:
- Mọi công thức Toán/Lý/Hóa phải viết bằng LaTeX chuẩn KaTeX bọc trong $...$ (ví dụ $\\frac{a}{b}$, $\\vec{F}_1$, $x^2 - 4x + 3 = 0$), tuyệt đối không dùng \\(...\\).
- Kiểm tra xem trong ảnh/tệp bài làm có lộ số điện thoại (09x/03x/08x/07x/05x), Zalo, Facebook, link liên hệ ngoài hệ thống không -> đặt "contains_contact_pii": true nếu phát hiện.
- Trả về DUY NHẤT JSON hợp lệ theo đúng cấu trúc:
{
  "extracted_work_summary": "Tóm tắt ngắn gọn bài làm học sinh đã trình bày",
  "suggested_score": 8.0,
  "score_breakdown": [
    { "item": "Câu / Phần 1", "score": 4.0, "max_score": 5.0, "comment": "Nhận xét chi tiết từng bước" }
  ],
  "three_axis_errors": { "concept_pct": 30, "operation_pct": 50, "reading_pct": 20 },
  "specific_mistakes": [
    { "step": "Bước biến đổi", "issue": "Chỉ rõ lỗi sai", "fix_hint": "Gợi ý sửa tư duy ngắn gọn" }
  ],
  "praise_points": ["Điểm làm tốt đáng khen 1", "Điểm làm tốt 2"],
  "mentor_feedback_draft": "Lời nhận xét sư phạm ấm áp, khích lệ gửi trực tiếp cho học sinh",
  "parent_report_snippet": "2-3 câu tóm tắt tiến độ & điểm cần đồng hành gửi Phụ huynh",
  "targeted_practice": ${
    input.include_practice
      ? `[{"question": "Bài tập củng cố 1 đúng lỗ hổng", "hint": "Gợi ý bước đầu", "answer": "Đáp án cuối"}, {"question": "Bài tập củng cố 2", "hint": "Gợi ý", "answer": "Đáp án"}]`
      : '[]'
  },
  "lesson_plan_30m": ${
    input.include_lesson_plan
      ? '"Giáo án gợi ý 30 phút cho buổi dạy kèm kế tiếp (0-5p ôn lỗi sai, 5-20p luyện bài tương tự, 20-30p Bằng chứng ngược)"'
      : 'null'
  },
  "contains_contact_pii": false
}
`;

    const geminiRes = await this.callGeminiJson<Record<string, unknown>>(
      prompt,
      input.attachments && input.attachments.length > 0 ? input.attachments : undefined
    );
    if (geminiRes?.parsed) {
      const p = geminiRes.parsed;
      const rawScore = Number(p.suggested_score);
      const suggestedScore = Number.isFinite(rawScore)
        ? Math.min(10, Math.max(0, Number(rawScore.toFixed(2))))
        : 7.5;

      const rawAxes = (p.three_axis_errors || {}) as Record<string, unknown>;
      const c = Math.max(0, Math.round(Number(rawAxes.concept_pct ?? 35)));
      const o = Math.max(0, Math.round(Number(rawAxes.operation_pct ?? 45)));
      const r = Math.max(0, Math.round(Number(rawAxes.reading_pct ?? 20)));
      const sum = c + o + r || 100;
      const conceptPct = Math.round((c / sum) * 100);
      const operationPct = Math.round((o / sum) * 100);
      const readingPct = Math.max(0, 100 - conceptPct - operationPct);

      const scoreBreakdown = Array.isArray(p.score_breakdown)
        ? p.score_breakdown.slice(0, 10).map((b: unknown) => {
            const obj = (b || {}) as Record<string, unknown>;
            return {
              item: normalizeLatexText(String(obj.item || 'Phần bài làm')),
              score: Number(obj.score || 0),
              max_score: Number(obj.max_score || 10),
              comment: normalizeLatexText(String(obj.comment || '')),
            };
          })
        : [];

      const specificMistakes = Array.isArray(p.specific_mistakes)
        ? p.specific_mistakes.slice(0, 8).map((m: unknown) => {
            const obj = (m || {}) as Record<string, unknown>;
            return {
              step: normalizeLatexText(String(obj.step || 'Bước làm')),
              issue: normalizeLatexText(String(obj.issue || '')),
              fix_hint: normalizeLatexText(String(obj.fix_hint || '')),
            };
          })
        : [];

      const praisePoints = Array.isArray(p.praise_points)
        ? p.praise_points.slice(0, 5).map((x: unknown) => normalizeLatexText(String(x || '')))
        : ['Trình bày sạch sẽ, có ý thức hoàn thành bài tập đúng hạn.'];

      const targetedPractice =
        input.include_practice && Array.isArray(p.targeted_practice)
          ? p.targeted_practice.slice(0, 3).map((tp: unknown) => {
              const obj = (tp || {}) as Record<string, unknown>;
              return {
                question: normalizeLatexText(String(obj.question || '')),
                hint: normalizeLatexText(String(obj.hint || '')),
                answer: normalizeLatexText(String(obj.answer || '')),
              };
            })
          : [];

      return {
        ai_provider_mode: 'GEMINI',
        model_used: geminiRes.model,
        data: {
          extracted_work_summary: normalizeLatexText(
            String(p.extracted_work_summary || `Đã đọc và phân tích bài làm "${title}".`)
          ),
          suggested_score: suggestedScore,
          score_breakdown: scoreBreakdown,
          three_axis_errors: {
            concept_pct: conceptPct,
            operation_pct: operationPct,
            reading_pct: readingPct,
          },
          specific_mistakes: specificMistakes,
          praise_points: praisePoints,
          mentor_feedback_draft: normalizeLatexText(
            String(
              p.mentor_feedback_draft ||
                'Em đã nắm được hướng làm chính của bài tập. Hãy chú ý rà soát lại bước biến đổi và kiểm tra điều kiện trước khi kết luận nhé!'
            )
          ),
          parent_report_snippet: normalizeLatexText(
            String(
              p.parent_report_snippet ||
                `Con đã hoàn thành bài "${title}" với mức điểm đề xuất ${suggestedScore}/10. Cố vấn sẽ tiếp tục rèn độ cẩn thận ở bước tính toán trong buổi tới.`
            )
          ),
          targeted_practice: targetedPractice,
          lesson_plan_30m:
            input.include_lesson_plan && p.lesson_plan_30m
              ? normalizeLatexText(String(p.lesson_plan_30m))
              : null,
          contains_contact_pii: Boolean(p.contains_contact_pii),
        },
      };
    }

    // Rule-based fallback khi không gọi được Gemini API
    const textCombined = `${input.submission_text || ''} ${input.answer_key_text || ''}`;
    const containsPii = /(0[35789]\d{8}|zalo|facebook\.com|fb\.com|t\.me)/i.test(textCombined);

    return {
      ai_provider_mode: 'FALLBACK',
      model_used: 'mentor-copilot-rule-v1',
      data: {
        extracted_work_summary: `Đã tiếp nhận bài làm "${title}" (${subject}) gồm ${input.attachments?.length || 0} tệp đính kèm để Cố vấn rà soát nhanh.`,
        suggested_score: 7.75,
        score_breakdown: [
          {
            item: 'Phương pháp & thiết lập bài toán',
            score: 4.0,
            max_score: 5.0,
            comment: 'Học sinh xác định đúng hướng tiếp cận và công thức nền tảng.',
          },
          {
            item: 'Trình bày & biến đổi kết quả',
            score: 3.75,
            max_score: 5.0,
            comment: 'Cần kiểm tra kỹ dấu và đơn vị ở bước kết luận cuối cùng.',
          },
        ],
        three_axis_errors: {
          concept_pct: 25,
          operation_pct: 55,
          reading_pct: 20,
        },
        specific_mistakes: [
          {
            step: 'Bước rút gọn & kiểm tra điều kiện',
            issue: 'Có nguy cơ bỏ sót bước đối chiếu điều kiện xác định hoặc đổi dấu khi chuyển vế.',
            fix_hint: 'Tập thói quen gạch chân giả thiết quan trọng và thử ngược kết quả vào đề bài.',
          },
        ],
        praise_points: [
          'Nộp bài đầy đủ, có tinh thần chủ động ôn luyện.',
          'Nắm được khung phương pháp giải chính của chuyên đề.',
        ],
        mentor_feedback_draft: `Bài "${title}" của em đạt hướng làm tốt (đề xuất 7.75/10). Em hãy xem lại phần nhận xét từng bước và làm lại bước biến đổi bị vướng trước buổi học tới nhé!`,
        parent_report_snippet: `Con đã hoàn thành và nộp bài "${title}" (${subject}) đúng tiến độ, đạt mức đề xuất 7.75/10. Trong buổi tới, Cố vấn sẽ cùng con củng cố độ chính xác ở bước biến đổi.`,
        targeted_practice: input.include_practice
          ? [
              {
                question: `Bài tập củng cố 1 (${subject}): Giải lại dạng toán tương tự "${title}" và nêu rõ điều kiện áp dụng trước khi tính.`,
                hint: 'Viết điều kiện xác định ngay dòng đầu tiên trước khi biến đổi.',
                answer: 'Đối chiếu kết quả với điều kiện đầu bài.',
              },
              {
                question: `Bài tập củng cố 2 (${subject}): Tự đặt 1 câu hỏi "vì sao?" cho bước biến đổi dễ nhầm nhất trong bài vừa làm.`,
                hint: 'Giải thích ngắn gọn trong 2–3 câu bằng lời của em.',
                answer: 'Trình bày rõ bản chất quy tắc sử dụng.',
              },
            ]
          : [],
        lesson_plan_30m: input.include_lesson_plan
          ? '0–5 phút: Cùng học sinh đọc lại lỗi biến đổi trong bài vừa nộp. 5–20 phút: Luyện 2 bài tương tự theo mức độ tăng dần. 20–30 phút: Học sinh tự giảng lại cách làm (Bằng chứng ngược) để nghiệm thu.'
          : null,
        contains_contact_pii: containsPii,
      },
    };
  }
}

export const aiTutorProvider: IAiTutorProvider = new GeminiHybridTutorProvider();
