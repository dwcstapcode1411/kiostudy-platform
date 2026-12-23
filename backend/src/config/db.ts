import mysql, { Pool, PoolOptions, Connection, ConnectionOptions } from 'mysql2/promise';
import dotenv from 'dotenv';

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
