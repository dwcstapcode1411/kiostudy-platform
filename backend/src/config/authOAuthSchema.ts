import mysql from 'mysql2/promise';
import { normalizeCanonicalEmail } from '../utils/emailGuard';

async function ensureColumn(
  pool: mysql.Pool,
  tableName: string,
  columnName: string,
  ddl: string
): Promise<void> {
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT COLUMN_NAME
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = ?
       AND COLUMN_NAME = ?`,
    [tableName, columnName]
  );
  if (rows.length === 0) {
    await pool.query(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${ddl}`);
  }
}

async function ensureIndex(
  pool: mysql.Pool,
  tableName: string,
  indexName: string,
  createSql: string
): Promise<void> {
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT INDEX_NAME
     FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = ?
       AND INDEX_NAME = ?`,
    [tableName, indexName]
  );
  if (rows.length === 0) {
    await pool.query(createSql);
  }
}

export async function ensureAuthOAuthSchema(pool: mysql.Pool): Promise<void> {
  // 1. Cho phép users.password_hash NULL để hỗ trợ tài khoản chỉ đăng nhập Google
  const [pwRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT IS_NULLABLE
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'users'
       AND COLUMN_NAME = 'password_hash'
     LIMIT 1`
  );
  if (pwRows.length > 0 && String(pwRows[0].IS_NULLABLE).toUpperCase() === 'NO') {
    await pool.query(`ALTER TABLE users MODIFY COLUMN password_hash VARCHAR(255) NULL`);
  }

  // 2. Thêm các cột mới cho users (mọi tài khoản cũ mặc định email_verified = TRUE)
  await ensureColumn(pool, 'users', 'email_verified', 'BOOLEAN NOT NULL DEFAULT TRUE');
  await ensureColumn(pool, 'users', 'canonical_email', 'VARCHAR(255) NULL');
  await ensureColumn(pool, 'users', 'avatar_url', 'VARCHAR(500) NULL');
  await ensureColumn(pool, 'users', 'auth_provider', "VARCHAR(30) NOT NULL DEFAULT 'LOCAL'");

  // 3. Tự động backfill canonical_email cho toàn bộ tài khoản cũ đang bị NULL
  const [nullUsers] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id, email FROM users WHERE canonical_email IS NULL`
  );
  if (nullUsers.length > 0) {
    const [existingCanon] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT canonical_email FROM users WHERE canonical_email IS NOT NULL`
    );
    const taken = new Set<string>(existingCanon.map((r) => String(r.canonical_email)));

    for (const u of nullUsers) {
      let canon = normalizeCanonicalEmail(String(u.email || ''));
      if (!canon || taken.has(canon)) {
        canon = `${canon || 'user'}_legacy_${Number(u.id)}`;
      }
      taken.add(canon);
      await pool.query(
        `UPDATE users SET canonical_email = ? WHERE id = ? AND canonical_email IS NULL`,
        [canon, Number(u.id)]
      );
    }
  }

  // 4. Tạo UNIQUE INDEX cho canonical_email trên bảng users
  await ensureIndex(
    pool,
    'users',
    'uq_users_canonical_email',
    `CREATE UNIQUE INDEX uq_users_canonical_email ON users (canonical_email)`
  );

  // 5. Tạo bảng email_otps (lưu mã OTP 6 số dạng SHA-256 + payload đăng ký tạm)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS email_otps (
      id INT AUTO_INCREMENT PRIMARY KEY,
      email VARCHAR(255) NOT NULL,
      canonical_email VARCHAR(255) NOT NULL,
      purpose ENUM('REGISTER', 'RESET_PASSWORD') NOT NULL,
      otp_hash VARCHAR(128) NOT NULL,
      payload_json JSON NULL,
      attempts INT NOT NULL DEFAULT 0,
      ip_address VARCHAR(64) NULL,
      expires_at DATETIME NOT NULL,
      used_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_email_otps_lookup (canonical_email, purpose, created_at),
      INDEX idx_email_otps_ip (ip_address, created_at),
      INDEX idx_email_otps_expires (expires_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // 6. Tạo bảng user_oauth_accounts (liên kết Google OAuth 2.0)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS user_oauth_accounts (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      provider VARCHAR(30) NOT NULL,
      provider_user_id VARCHAR(191) NOT NULL,
      provider_email VARCHAR(255) NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_oauth_provider_uid (provider, provider_user_id),
      INDEX idx_oauth_user (user_id),
      CONSTRAINT fk_oauth_user FOREIGN KEY (user_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
}
