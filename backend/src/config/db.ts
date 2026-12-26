import mysql, { Pool, PoolOptions, Connection, ConnectionOptions } from 'mysql2/promise';
import dotenv from 'dotenv';
import { ensureMultiSchoolCommunitySchema } from './multiSchoolSeed';
import { ensureSocialAndMentorSchema } from './socialMentorSchema';
import { ensureAuthOAuthSchema } from './authOAuthSchema';
import { ensureStudyRoomProSchema } from './studyRoomProSchema';
import { ensureExamMediaAndPrivateRoomSchema } from './examMediaAndPrivateRoomSchema';
import { ensureTeamArenaAndBillingSchema } from './teamArenaAndBillingSchema';

dotenv.config();

interface DbConnectionConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl?: {
    minVersion: 'TLSv1.2';
    rejectUnauthorized: boolean;
  };
}

function resolveDbConfig(): DbConnectionConfig {
  const databaseUrl = process.env.DATABASE_URL?.trim();

  let host = process.env.DB_HOST || 'localhost';
  let port = Number(process.env.DB_PORT || 3306);
  let user = process.env.DB_USER || 'root';
  let password = process.env.DB_PASSWORD ?? '';
  let database = process.env.DB_NAME || 'kiostudy';

  if (databaseUrl) {
    const parsed = new URL(databaseUrl);
    host = parsed.hostname || host;
    port = parsed.port ? Number(parsed.port) : port;
    user = decodeURIComponent(parsed.username || user);
    password = decodeURIComponent(parsed.password || password);
    const dbPath = parsed.pathname.replace(/^\//, '');
    if (dbPath) {
      database = dbPath;
    }
  }

  const useSsl =
    process.env.DB_SSL === 'true' ||
    (databaseUrl ? databaseUrl.includes('ssl=true') || databaseUrl.includes('sslmode=require') : false);

  const config: DbConnectionConfig = {
    host,
    port,
    user,
    password,
    database,
  };

  if (useSsl) {
    config.ssl = {
      minVersion: 'TLSv1.2',
      rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false',
    };
  }

  return config;
}

const dbConfig = resolveDbConfig();

const poolOptions: PoolOptions = {
  host: dbConfig.host,
  port: dbConfig.port,
  user: dbConfig.user,
  password: dbConfig.password,
  database: dbConfig.database,
  charset: 'utf8mb4',
  waitForConnections: true,
  connectionLimit: Number(process.env.DB_POOL_LIMIT || 10),
  queueLimit: 0,
  enableKeepAlive: true,
  keepAliveInitialDelay: 10000,
  timezone: '+07:00',
  ...(dbConfig.ssl ? { ssl: dbConfig.ssl } : {}),
};

export const pool: Pool = mysql.createPool(poolOptions);

export function getDbName(): string {
  return dbConfig.database;
}

export async function createSeedConnection(includeDatabase = true): Promise<Connection> {
  const connOptions: ConnectionOptions = {
    host: dbConfig.host,
    port: dbConfig.port,
    user: dbConfig.user,
    password: dbConfig.password,
    ...(includeDatabase ? { database: dbConfig.database } : {}),
    charset: 'utf8mb4',
    multipleStatements: true,
    timezone: '+07:00',
    ...(dbConfig.ssl ? { ssl: dbConfig.ssl } : {}),
  };

  return mysql.createConnection(connOptions);
}

export async function ensureProductionSchema(): Promise<void> {
  // 1. Bảng kho vật phẩm Avatar đã sở hữu (tương thích MySQL 8.0 & TiDB Cloud)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS student_avatar_inventory (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      avatar_item_id INT NOT NULL,
      xp_spent INT NOT NULL DEFAULT 0,
      purchased_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_user_avatar_item (user_id, avatar_item_id),
      CONSTRAINT fk_sai_user FOREIGN KEY (user_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
      CONSTRAINT fk_sai_item FOREIGN KEY (avatar_item_id) REFERENCES avatar_items(id)
        ON UPDATE CASCADE ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // 2. Tự động ghi nhận sở hữu các vật phẩm miễn phí (unlock_xp = 0) cho toàn bộ học sinh hiện có
  await pool.query(`
    INSERT IGNORE INTO student_avatar_inventory (user_id, avatar_item_id, xp_spent)
    SELECT sp.user_id, ai.id, 0
    FROM student_profiles sp
    CROSS JOIN avatar_items ai
    WHERE ai.unlock_xp = 0
  `);

  // 3. Tự động ghi nhận sở hữu các vật phẩm đang mặc sẵn trong student_profiles.avatar_json
  const [profiles] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT user_id, avatar_json FROM student_profiles WHERE avatar_json IS NOT NULL`
  );
  const [validItems] = await pool.query<mysql.RowDataPacket[]>(`SELECT id FROM avatar_items`);
  const validItemIds = new Set(validItems.map((r) => Number(r.id)));

  for (const row of profiles) {
    const userId = Number(row.user_id);
    let parsed: Record<string, unknown> | null = null;
    if (row.avatar_json && typeof row.avatar_json === 'object') {
      parsed = row.avatar_json as Record<string, unknown>;
    } else if (typeof row.avatar_json === 'string') {
      try {
        parsed = JSON.parse(row.avatar_json) as Record<string, unknown>;
      } catch {
        parsed = null;
      }
    }
    if (!parsed) continue;
    for (const val of Object.values(parsed)) {
      const itemId = Number(val);
      if (Number.isInteger(itemId) && itemId > 0 && validItemIds.has(itemId)) {
        await pool.query(
          `INSERT IGNORE INTO student_avatar_inventory (user_id, avatar_item_id, xp_spent)
           VALUES (?, ?, 0)`,
          [userId, itemId]
        );
      }
    }
  }

  // 4. Đồng bộ hạn mức lượt AI chuẩn cho 3 gói FREE (5) / PLUS (50) / PRO (100) trên cả TiDB Cloud & MySQL local
  const planDefaults: Array<{ code: string; oldLimits: number[]; newLimit: number; aiLine: string }> = [
    { code: 'FREE', oldLimits: [0, 3, 10], newLimit: 5, aiLine: '5 lượt sử dụng AI/ngày' },
    { code: 'PLUS', oldLimits: [0, 20, 30], newLimit: 50, aiLine: '50 lượt sử dụng AI/ngày' },
    { code: 'PRO', oldLimits: [0, -1, 999, 9999], newLimit: 100, aiLine: '100 lượt sử dụng AI/ngày' },
  ];

  for (const pd of planDefaults) {
    const [pRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id, daily_ai_limit, features_json FROM subscription_plans WHERE code = ? LIMIT 1`,
      [pd.code]
    );
    if (pRows.length === 0) continue;
    const row = pRows[0];
    const currentLimit = Number(row.daily_ai_limit);
    const shouldFixLimit = pd.oldLimits.includes(currentLimit);

    let featuresObj: Record<string, unknown> = {};
    if (row.features_json && typeof row.features_json === 'object') {
      featuresObj = { ...(row.features_json as Record<string, unknown>) };
    } else if (typeof row.features_json === 'string') {
      try {
        featuresObj = JSON.parse(row.features_json) as Record<string, unknown>;
      } catch {
        featuresObj = {};
      }
    }

    const origHighlights = Array.isArray(featuresObj.highlights)
      ? (featuresObj.highlights as unknown[]).map((x) => String(x))
      : [];
    const nextHighlights = origHighlights.map((line) => {
      const lower = line.toLowerCase();
      if (
        lower.includes('lượt') && lower.includes('ai') ||
        (lower.includes('ai') && (lower.includes('không giới hạn') || lower.includes('mở rộng')))
      ) {
        return pd.aiLine;
      }
      return line.replace(/Bằng chứng ngược/gi, 'Kiểm tra thử');
    });

    if (shouldFixLimit || JSON.stringify(nextHighlights) !== JSON.stringify(origHighlights)) {
      featuresObj.highlights = nextHighlights.length > 0 ? nextHighlights : [pd.aiLine];
      await pool.query(
        `UPDATE subscription_plans
         SET daily_ai_limit = ?, features_json = ?
         WHERE id = ?`,
        [shouldFixLimit ? pd.newLimit : currentLimit, JSON.stringify(featuresObj), row.id]
      );
    }
  }

  // 5. Bảng Thông báo hệ thống & thời gian thực (tương thích MySQL 8.0 & TiDB Cloud)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS notifications (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      type VARCHAR(40) NOT NULL DEFAULT 'SYSTEM',
      title VARCHAR(255) NOT NULL,
      body TEXT NOT NULL,
      link_url VARCHAR(255) NULL,
      is_read BOOLEAN NOT NULL DEFAULT FALSE,
      created_by INT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_notifications_user_read (user_id, is_read, created_at),
      CONSTRAINT fk_notifications_user FOREIGN KEY (user_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
      CONSTRAINT fk_notifications_creator FOREIGN KEY (created_by) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // Seed thông báo chào mừng mẫu nếu bảng đang trống
  const [notifCountRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT COUNT(*) AS cnt FROM notifications`
  );
  if (Number(notifCountRows[0]?.cnt || 0) === 0) {
    await pool.query(`
      INSERT INTO notifications (user_id, type, title, body, link_url, is_read)
      SELECT u.id, 'ANNOUNCEMENT',
             'Chào mừng bạn đến với KIOSTUDY!',
             'Hệ thống thông báo thời gian thực đã sẵn sàng. Bạn sẽ nhận cập nhật ngay khi có kết quả luyện thi, điểm XP mới hoặc thông báo từ nhà trường.',
             CASE r.code
               WHEN 'STUDENT' THEN '/student'
               WHEN 'PARENT' THEN '/parent'
               WHEN 'MENTOR' THEN '/mentor-portal'
               WHEN 'SCHOOL_ADMIN' THEN '/school'
               ELSE '/admin'
             END,
             FALSE
      FROM users u
      INNER JOIN roles r ON r.id = u.role_id
      WHERE u.is_active = TRUE
    `);
  }

  // 6. Bổ sung 3 cột Xếp hạng Đấu trường cho student_profiles (tương thích TiDB Cloud & MySQL 8.0)
  const arenaColumns: Array<{ name: string; ddl: string }> = [
    { name: 'arena_points', ddl: 'INT NOT NULL DEFAULT 0' },
    { name: 'arena_wins', ddl: 'INT NOT NULL DEFAULT 0' },
    { name: 'arena_matches', ddl: 'INT NOT NULL DEFAULT 0' },
  ];

  for (const col of arenaColumns) {
    const [colRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT COLUMN_NAME
       FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'student_profiles'
         AND COLUMN_NAME = ?`,
      [col.name]
    );
    if (colRows.length === 0) {
      await pool.query(`ALTER TABLE student_profiles ADD COLUMN ${col.name} ${col.ddl}`);
    }
  }

  // Tạo chỉ mục idx_student_arena_points nếu chưa tồn tại
  const [idxRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT INDEX_NAME
     FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'student_profiles'
       AND INDEX_NAME = 'idx_student_arena_points'`
  );
  if (idxRows.length === 0) {
    await pool.query(
      `CREATE INDEX idx_student_arena_points ON student_profiles (arena_points DESC)`
    );
  }

  // Di trú dữ liệu quiz_attempts sang student_profiles cho các tài khoản đang có arena_points = 0
  await pool.query(`
    UPDATE student_profiles sp
    INNER JOIN (
      SELECT student_id,
             COALESCE(SUM(score), 0) AS total_score,
             COUNT(*) AS total_matches,
             SUM(CASE WHEN rank_position = 1 THEN 1 ELSE 0 END) AS total_wins
      FROM quiz_attempts
      GROUP BY student_id
    ) qa ON qa.student_id = sp.user_id
    SET sp.arena_points = qa.total_score,
        sp.arena_matches = qa.total_matches,
        sp.arena_wins = qa.total_wins
    WHERE sp.arena_points = 0 AND qa.total_score > 0
  `);

  // Nếu toàn bộ học sinh đều có arena_points = 0, khởi tạo mức điểm mẫu hợp lý (không bao giờ ghi đè tài khoản đã có điểm)
  const [nonZeroRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT COUNT(*) AS cnt FROM student_profiles WHERE arena_points > 0`
  );
  if (Number(nonZeroRows[0]?.cnt || 0) === 0) {
    const [studentRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT sp.user_id
       FROM student_profiles sp
       INNER JOIN users u ON u.id = sp.user_id
       WHERE u.is_active = TRUE
       ORDER BY sp.xp_points DESC, sp.user_id ASC`
    );
    const sampleBuckets = [
      { points: 3280, wins: 5, matches: 8 },
      { points: 1850, wins: 2, matches: 6 },
      { points: 920, wins: 1, matches: 4 },
      { points: 640, wins: 0, matches: 3 },
      { points: 420, wins: 0, matches: 2 },
    ];
    for (let i = 0; i < studentRows.length; i += 1) {
      const sample = sampleBuckets[i % sampleBuckets.length];
      await pool.query(
        `UPDATE student_profiles
         SET arena_points = ?, arena_wins = ?, arena_matches = ?
         WHERE user_id = ? AND arena_points = 0`,
        [sample.points, sample.wins, sample.matches, Number(studentRows[i].user_id)]
      );
    }
  }

  // 7. Phân hệ Nhật ký trưởng thành (3 bảng riêng tư cho Học sinh + Bản tóm tắt gửi Phụ huynh)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS growth_journal_entries (
      id INT AUTO_INCREMENT PRIMARY KEY,
      student_id INT NOT NULL,
      entry_date DATE NOT NULL,
      subject_name VARCHAR(80) NULL,
      taught_topic TEXT NOT NULL,
      learned_more TEXT NULL,
      level_before TINYINT NULL,
      level_after TINYINT NULL,
      why_question TEXT NULL,
      knowledge_gap TEXT NULL,
      gap_resolved BOOLEAN NOT NULL DEFAULT FALSE,
      gap_resolution_note TEXT NULL,
      gap_resolved_at DATETIME NULL,
      helped_nickname VARCHAR(80) NULL,
      helped_detail VARCHAR(255) NULL,
      self_started BOOLEAN NOT NULL DEFAULT FALSE,
      mood ENUM('EXCITED','CALM','TIRED','OVERWHELMED') NOT NULL DEFAULT 'CALM',
      small_joy VARCHAR(255) NULL,
      xp_awarded BOOLEAN NOT NULL DEFAULT FALSE,
      gap_xp_awarded BOOLEAN NOT NULL DEFAULT FALSE,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_journal_student_date (student_id, entry_date),
      INDEX idx_journal_student_gap (student_id, gap_resolved, entry_date),
      CONSTRAINT fk_journal_entries_student FOREIGN KEY (student_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS growth_journal_weekly (
      id INT AUTO_INCREMENT PRIMARY KEY,
      student_id INT NOT NULL,
      week_start_date DATE NOT NULL,
      proud_note TEXT NULL,
      next_week_help_goal TEXT NULL,
      ai_companion_note TEXT NULL,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_journal_weekly_student (student_id, week_start_date),
      CONSTRAINT fk_journal_weekly_student FOREIGN KEY (student_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS growth_journal_parent_digests (
      id INT AUTO_INCREMENT PRIMARY KEY,
      student_id INT NOT NULL,
      parent_id INT NULL,
      week_start_date DATE NOT NULL,
      summary_text TEXT NOT NULL,
      stats_json JSON NULL,
      parent_reaction VARCHAR(32) NULL,
      parent_encouragement TEXT NULL,
      parent_replied_at DATETIME NULL,
      shared_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_digest_student_week (student_id, week_start_date),
      INDEX idx_digest_parent_shared (parent_id, shared_at),
      CONSTRAINT fk_journal_digest_student FOREIGN KEY (student_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
      CONSTRAINT fk_journal_digest_parent FOREIGN KEY (parent_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // Cờ tính năng growth_journal_enabled
  await pool.query(`
    INSERT IGNORE INTO system_feature_flags (flag_key, is_enabled, description)
    VALUES (
      'growth_journal_enabled',
      TRUE,
      'Bật phân hệ Nhật ký trưởng thành riêng tư cho học sinh (Bầu trời sao tháng, gỡ chỗ hổng, thư tuần cho cha mẹ)'
    )
  `);

  // Seed 5 trang nhật ký mẫu gần đây cho hocsinh@kiostudy.vn nếu chưa có bản ghi nào
  const [demoStudentRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id FROM users WHERE email = 'hocsinh@kiostudy.vn' LIMIT 1`
  );
  if (demoStudentRows.length > 0) {
    const demoStudentId = Number(demoStudentRows[0].id);
    const [existingJournalRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM growth_journal_entries WHERE student_id = ?`,
      [demoStudentId]
    );
    if (Number(existingJournalRows[0]?.cnt || 0) === 0) {
      const toYmd = (daysAgo: number) => {
        const d = new Date(Date.now() - daysAgo * 86400000);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
      };

      const seedEntries = [
        {
          daysAgo: 6,
          subject: 'Toán',
          taught: 'Mình giảng lại cách xác định giao, hợp và hiệu của hai tập hợp $A \\setminus B$ trên trục số.',
          learned: 'Khi vẽ hai trục số song song rồi gạch phần bị loại, mình thấy ngay điểm đầu mút đóng mở rất rõ.',
          before: 4,
          after: 2,
          why: 'Vì sao khi lấy phần bù của nửa khoảng $[a; b)$ thì đầu mút $a$ lại đổi thành ngoặc tròn còn $b$ thành ngoặc vuông?',
          gap: 'Dễ nhầm dấu ngoặc tròn và ngoặc vuông ở đầu mút khi lấy hiệu hai tập hợp $A \\setminus B$.',
          resolved: true,
          note: 'Đã tự vẽ bảng kiểm tra phần tử biên thuộc/không thuộc B và làm đúng 5/5 câu bài tập.',
          nick: 'Bông',
          detail: 'Cùng vẽ trục số để phân biệt ngoặc tròn và ngoặc vuông',
          selfStarted: true,
          mood: 'CALM',
          joy: 'Cuối giờ bạn bảo “giờ mới hiểu hẳn luôn ấy!”',
        },
        {
          daysAgo: 5,
          subject: 'Vật lí',
          taught: 'Mình giải thích lại quy tắc hình bình hành khi tổng hợp hai lực đồng quy $\\vec{F}_1$ và $\\vec{F}_2$.',
          learned: 'Hợp lực không chỉ cộng độ lớn mà phụ thuộc chặt vào góc hợp bởi hai vectơ lực.',
          before: 4,
          after: 3,
          why: 'Vì sao khi hai lực vuông góc thì dùng Pitago còn góc bất kỳ lại có thêm $2F_1F_2\\cos\\alpha$?',
          gap: 'Chưa nhớ chắc bước chiếu vectơ lực lên hai trục $Ox, Oy$ khi bài có 3 lực đồng quy.',
          resolved: false,
          note: null,
          nick: 'Minh Khỉ',
          detail: 'Vẽ lại hình bình hành và kiểm tra dấu $\\cos\\alpha$',
          selfStarted: true,
          mood: 'EXCITED',
          joy: 'Tự vẽ xong sơ đồ lực đẹp và gọn hơn mọi hôm.',
        },
        {
          daysAgo: 3,
          subject: 'Tiếng Anh',
          taught: 'Mình ôn giúp bạn cách phân biệt thì Hiện tại hoàn thành và Quá khứ đơn qua ngữ cảnh có mốc thời gian.',
          learned: 'Nhấn vào câu hỏi “hành động còn liên quan đến hiện tại không?” dễ nhớ hơn học thuộc dấu hiệu máy móc.',
          before: 3,
          after: 4,
          why: 'Vì sao có những câu có “since” nhưng vế sau lại chia Quá khứ đơn?',
          gap: null,
          resolved: false,
          note: null,
          nick: 'Mèo Ú',
          detail: 'Luyện đặt 4 câu ví dụ thực tế về thì hiện tại hoàn thành',
          selfStarted: true,
          mood: 'EXCITED',
          joy: 'Hai đứa tự tạo mini-quiz 5 câu vui như chơi game.',
        },
        {
          daysAgo: 2,
          subject: 'Hóa học',
          taught: 'Mình nhắc lại cách viết cấu hình electron lớp ngoài cùng và suy ra vị trí nguyên tố trong bảng tuần hoàn.',
          learned: 'Khi nhóm nguyên tố chuyển tiếp có phân lớp $3d$ thì phải chú ý thứ tự mức năng lượng $4s$ điền trước $3d$.',
          before: 4,
          after: 2,
          why: 'Vì sao nguyên tử Fe ($Z=26$) điền $4s^2$ trước $3d^6$ nhưng khi nhường electron tạo ion lại mất $4s$ trước?',
          gap: 'Hay viết ngược thứ tự lớp khi chuyển từ thứ tự mức năng lượng sang cấu hình electron của nguyên tố có $Z > 20$.',
          resolved: false,
          note: null,
          nick: null,
          detail: null,
          selfStarted: false,
          mood: 'TIRED',
          joy: 'Mẹ pha cho cốc sữa ấm lúc học bài xong.',
        },
        {
          daysAgo: 1,
          subject: 'Ngữ văn',
          taught: 'Mình trao đổi với nhóm cách lập dàn ý nghị luận xã hội ngắn gọn với 2 luận điểm và 1 phản đề.',
          learned: 'Khi đưa ví dụ đời thường gần gũi với học sinh THPT thì đoạn văn tự nhiên hơn hẳn.',
          before: 3,
          after: 4,
          why: 'Làm sao chuyển từ luận điểm chính sang phần phản đề mà không bị gãy mạch?',
          gap: null,
          resolved: false,
          note: null,
          nick: 'Bông',
          detail: 'Góp ý mở bài trực tiếp và rút gọn câu dẫn chứng',
          selfStarted: true,
          mood: 'CALM',
          joy: 'Hoàn thành dàn ý trước 9 giờ tối để kịp đọc sách.',
        },
      ];

      for (const item of seedEntries) {
        await pool.query(
          `INSERT IGNORE INTO growth_journal_entries
             (student_id, entry_date, subject_name, taught_topic, learned_more,
              level_before, level_after, why_question, knowledge_gap,
              gap_resolved, gap_resolution_note, gap_resolved_at,
              helped_nickname, helped_detail, self_started, mood, small_joy,
              xp_awarded, gap_xp_awarded)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE, ?)`,
          [
            demoStudentId,
            toYmd(item.daysAgo),
            item.subject,
            item.taught,
            item.learned,
            item.before,
            item.after,
            item.why,
            item.gap,
            item.resolved,
            item.note,
            item.resolved ? new Date(Date.now() - (item.daysAgo - 1) * 86400000) : null,
            item.nick,
            item.detail,
            item.selfStarted,
            item.mood,
            item.joy,
            item.resolved,
          ]
        );
      }
    }
  }

  // 8. Mở rộng subscription_plans & tạo 2 bảng Gói Combo Nhóm 5 Tài Khoản (TiDB Cloud & MySQL 8.0 safe)
  const [codeColRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT DATA_TYPE
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'subscription_plans'
       AND COLUMN_NAME = 'code'
     LIMIT 1`
  );
  if (codeColRows.length > 0 && String(codeColRows[0].DATA_TYPE || '').toLowerCase() === 'enum') {
    await pool.query(`ALTER TABLE subscription_plans MODIFY COLUMN code VARCHAR(50) NOT NULL`);
  }

  const planExtraCols: Array<{ name: string; ddl: string }> = [
    { name: 'plan_group', ddl: "VARCHAR(20) NOT NULL DEFAULT 'INDIVIDUAL'" },
    { name: 'effective_tier', ddl: "VARCHAR(20) NOT NULL DEFAULT 'FREE'" },
    { name: 'max_seats', ddl: 'INT NOT NULL DEFAULT 1' },
    { name: 'badge_text', ddl: 'VARCHAR(120) NULL' },
  ];

  for (const col of planExtraCols) {
    const [exists] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT COLUMN_NAME
       FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'subscription_plans'
         AND COLUMN_NAME = ?`,
      [col.name]
    );
    if (exists.length === 0) {
      await pool.query(`ALTER TABLE subscription_plans ADD COLUMN ${col.name} ${col.ddl}`);
    }
  }

  // Đồng bộ metadata chuẩn cho các gói sẵn có (không ghi đè giá Admin đã tùy chỉnh)
  await pool.query(`
    UPDATE subscription_plans
    SET plan_group = 'INDIVIDUAL', effective_tier = 'FREE', max_seats = 1,
        badge_text = COALESCE(badge_text, 'Khởi đầu')
    WHERE code = 'FREE'
  `);
  await pool.query(`
    UPDATE subscription_plans
    SET plan_group = 'INDIVIDUAL', effective_tier = 'PLUS', max_seats = 1,
        badge_text = COALESCE(badge_text, 'Phổ biến nhất')
    WHERE code = 'PLUS'
  `);
  await pool.query(`
    UPDATE subscription_plans
    SET plan_group = 'INDIVIDUAL', effective_tier = 'PRO', max_seats = 1,
        badge_text = COALESCE(badge_text, 'Toàn diện')
    WHERE code = 'PRO'
  `);
  await pool.query(`
    UPDATE subscription_plans
    SET plan_group = 'ADDON', effective_tier = 'FREE', max_seats = 1,
        badge_text = COALESCE(badge_text, 'Phụ huynh')
    WHERE code = 'PARENT_REPORT_ADDON'
  `);
  await pool.query(`
    UPDATE subscription_plans
    SET plan_group = 'ADDON', effective_tier = 'PLUS', max_seats = 1,
        badge_text = COALESCE(badge_text, 'B2B School')
    WHERE code = 'B2B_CLASS'
  `);

  // Tạo 2 bảng quản lý Nhóm 5 Tài khoản Combo
  await pool.query(`
    CREATE TABLE IF NOT EXISTS combo_groups (
      id INT AUTO_INCREMENT PRIMARY KEY,
      subscription_id INT NOT NULL,
      owner_id INT NOT NULL,
      plan_id INT NOT NULL,
      group_name VARCHAR(120) NOT NULL,
      invite_code VARCHAR(24) NOT NULL UNIQUE,
      max_seats INT NOT NULL DEFAULT 5,
      status ENUM('ACTIVE','EXPIRED','CANCELLED') NOT NULL DEFAULT 'ACTIVE',
      expires_at DATETIME NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_combo_owner_status (owner_id, status, expires_at),
      CONSTRAINT fk_combo_group_sub FOREIGN KEY (subscription_id) REFERENCES subscriptions(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
      CONSTRAINT fk_combo_group_owner FOREIGN KEY (owner_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
      CONSTRAINT fk_combo_group_plan FOREIGN KEY (plan_id) REFERENCES subscription_plans(id)
        ON UPDATE CASCADE ON DELETE RESTRICT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS combo_group_members (
      id INT AUTO_INCREMENT PRIMARY KEY,
      group_id INT NOT NULL,
      student_id INT NOT NULL,
      added_by INT NULL,
      joined_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_combo_group_student (group_id, student_id),
      INDEX idx_combo_member_student (student_id),
      CONSTRAINT fk_combo_member_group FOREIGN KEY (group_id) REFERENCES combo_groups(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
      CONSTRAINT fk_combo_member_student FOREIGN KEY (student_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
      CONSTRAINT fk_combo_member_added_by FOREIGN KEY (added_by) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // Nạp 2 gói Combo Kết nối tri thức (chỉ INSERT IGNORE nếu chưa có, không ghi đè giá Admin đã sửa)
  const comboPlusFeatures = JSON.stringify({
    badge: 'Tiết kiệm so với mua lẻ',
    highlights: [
      'Cấp quyền sử dụng cho tối đa 5 tài khoản học sinh trong cùng gia đình hoặc nhóm bạn thân (tính năng tương đương gói Plus)',
      '50 lượt sử dụng AI/ngày cho từng thành viên',
      'Mở khóa toàn bộ kho đề luyện thi 6–12 & tủ đồ Avatar Plus (gồm Khung vòng đấu trường Quiz)',
      'Quản lý 5 suất thành viên & chia sẻ mã mời nhóm linh hoạt',
    ],
  });

  const comboProFeatures = JSON.stringify({
    badge: 'Mức ưu đãi nhóm lớn',
    highlights: [
      'Cấp quyền cho 5 tài khoản học sinh với đầy đủ tính năng cố vấn 1-1 và hệ thống báo cáo chuyên sâu gửi riêng cho phụ huynh',
      '100 lượt sử dụng AI/ngày cho từng thành viên',
      'Đầy đủ tính năng Cố vấn 1-1 xác thực 3 bước & Hợp đồng 3 bên',
      'Hệ thống báo cáo tiến bộ 3 trục chuyên sâu tự động mở khóa riêng cho phụ huynh từng thành viên',
      'Mở khóa toàn bộ kho đề 6–12, tủ đồ Avatar & ưu tiên hỗ trợ nhóm',
    ],
  });

  await pool.query(
    `INSERT IGNORE INTO subscription_plans
       (code, name, monthly_price, daily_ai_limit, trial_days, plan_group, effective_tier, max_seats, badge_text, features_json, is_active)
     VALUES
       ('COMBO_PLUS_5', 'Combo Kết nối tri thức Plus', 345000.00, 50, 0, 'COMBO', 'PLUS', 5, 'Tiết kiệm so với mua lẻ', ?, TRUE),
       ('COMBO_PRO_5', 'Combo Kết nối tri thức Pro', 1785000.00, 100, 0, 'COMBO', 'PRO', 5, 'Mức ưu đãi nhóm lớn', ?, TRUE)`,
    [comboPlusFeatures, comboProFeatures]
  );

  // 9. Phân hệ Mạng lưới Đa trường – Khu vực, Học sinh Tự do, Quyền riêng tư 3 nấc & Kudos
  await ensureMultiSchoolCommunitySchema(pool);

  // 10. Phân hệ Bạn học & Theo dõi, Nhiệm vụ Co-op, Chat Đính kèm & Mentor AI Copilot / SaaS Plans
  await ensureSocialAndMentorSchema(pool);

  // 11. Phân hệ Xác thực Email OTP (Brevo), Khôi phục mật khẩu & Google OAuth 2.0
  await ensureAuthOAuthSchema(pool);

  // 12. Phân hệ Phòng học nhóm Tương tác Đa phương tiện (Ẩn danh, Quyền Chủ phòng, Báo cáo, Mini-game)
  await ensureStudyRoomProSchema(pool);

  // 13. Phân hệ AI Quét đề nâng cao (ai_scan_logs), Ảnh câu hỏi (question_media) & Phòng riêng tư (study_room_invites)
  await ensureExamMediaAndPrivateRoomSchema(pool);

  // 14. Phân hệ Đấu trường Team (1v1/3v3/5v5) & Trung tâm Gói cước + Đề xuất nhờ Phụ huynh duyệt (upgrade_requests)
  await ensureTeamArenaAndBillingSchema(pool);

  // 15. Phân hệ Giám sát Toàn màn hình (Exam Proctor) & Chế độ Tập trung hẹn giờ (focus_mode_until)
  const ensureColumnSafe = async (
    tableName: string,
    columnName: string,
    columnDef: string
  ): Promise<void> => {
    const [cols] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT COLUMN_NAME
       FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      [tableName, columnName]
    );
    if (cols.length === 0) {
      await pool.query(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${columnDef}`);
    }
  };

  await ensureColumnSafe('student_profiles', 'focus_mode_until', 'DATETIME NULL');
  await ensureColumnSafe('exam_submissions', 'proctor_mode', "VARCHAR(24) NOT NULL DEFAULT 'STANDARD'");
  await ensureColumnSafe('exam_submissions', 'proctor_warnings_count', 'TINYINT NOT NULL DEFAULT 0');
  await ensureColumnSafe('exam_submissions', 'tab_switch_count', 'TINYINT NOT NULL DEFAULT 0');
  await ensureColumnSafe('exam_submissions', 'fullscreen_exit_count', 'TINYINT NOT NULL DEFAULT 0');
  await ensureColumnSafe('exam_submissions', 'auto_submitted_by_proctor', 'BOOLEAN NOT NULL DEFAULT FALSE');
  await ensureColumnSafe('exam_submissions', 'terminated_reason', 'VARCHAR(180) NULL');
  await ensureColumnSafe('exam_submissions', 'proctor_events_json', 'JSON NULL');
}

export async function checkDbConnection(): Promise<{
  connected: boolean;
  charset: string;
  collation: string;
}> {
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    "SELECT @@character_set_connection AS charset, @@collation_connection AS collation"
  );
  const first = rows[0] || {};
  return {
    connected: true,
    charset: String(first.charset || 'utf8mb4'),
    collation: String(first.collation || 'utf8mb4_unicode_ci'),
  };
}
