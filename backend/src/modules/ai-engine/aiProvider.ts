import { GoogleGenAI } from '@google/genai';
import { RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';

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

export interface IAiTutorProvider {
  diagnose(input: DiagnoseInput): Promise<AiCallResult<DiagnoseOutput>>;
  reviewLecture(input: ReviewLectureInput): Promise<AiCallResult<ReviewLectureOutput>>;
  gradeReverseProof(input: GradeReverseProofInput): Promise<AiCallResult<GradeReverseProofOutput>>;
  hintSocratic(input: HintSocraticInput): Promise<AiCallResult<HintSocraticOutput>>;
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
    image?: { base64: string; mimeType: string }
  ): Promise<{ parsed: T; model: string } | null> {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) return null;

    const attempts = this.getAttemptList(apiKey);

    for (const cfg of attempts) {
      try {
        const client = cfg.vertexai
          ? new GoogleGenAI({ vertexai: true, apiKey })
          : new GoogleGenAI({ apiKey });

        const contents: unknown = image
          ? [
              {
                role: 'user',
                parts: [
                  { text: prompt },
                  {
                    inlineData: {
                      mimeType: image.mimeType || 'image/png',
                      data: image.base64,
                    },
                  },
                ],
              },
            ]
          : prompt;

        const response = await client.models.generateContent({
          model: cfg.model,
          contents: contents as never,
          config: {
            systemInstruction: SYSTEM_GUARDRAIL_PROMPT,
            responseMimeType: 'application/json',
            temperature: 0.3,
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
          summary_text: String(p.summary_text || 'Đã hoàn tất chẩn đoán 3 dạng lỗi nhận thức.'),
          ...gaps,
          root_cause: String(p.root_cause || 'Cần củng cố điều kiện xác định và kiểm tra lại bước biến đổi.'),
          recommended_topics: Array.isArray(p.recommended_topics)
            ? p.recommended_topics.map(String).slice(0, 6)
            : ['Ôn tập khái niệm trọng tâm'],
          study_advice: String(p.study_advice || 'Hãy làm lại từng bước theo gợi ý và tự kiểm tra bằng Flashcard.'),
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
          guiding_hint: String(p.guiding_hint || 'Hãy gạch chân các dữ kiện đã cho và xác định ẩn số cần tìm.'),
          concept_reminder: String(p.concept_reminder || 'Xem lại định nghĩa và điều kiện xác định của dạng bài này.'),
          warmup_question: String(p.warmup_question || 'Từ đề bài trên, điều kiện đầu tiên của ẩn là gì?'),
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
}

export const aiTutorProvider: IAiTutorProvider = new GeminiHybridTutorProvider();
