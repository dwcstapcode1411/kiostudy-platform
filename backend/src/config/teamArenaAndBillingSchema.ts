import mysql from 'mysql2/promise';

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

export async function ensureTeamArenaAndBillingSchema(pool: mysql.Pool): Promise<void> {
  // 1. Mở rộng bảng quiz_arenas cho Đấu trường Team (1v1 / 3v3 / 5v5)
  await ensureColumn(pool, 'quiz_arenas', 'match_format', "VARCHAR(20) NOT NULL DEFAULT 'FFA'");
  await ensureColumn(pool, 'quiz_arenas', 'team_a_name', "VARCHAR(80) NOT NULL DEFAULT 'Đội Xanh'");
  await ensureColumn(pool, 'quiz_arenas', 'team_b_name', "VARCHAR(80) NOT NULL DEFAULT 'Đội Đỏ'");
  await ensureColumn(pool, 'quiz_arenas', 'winner_team', 'VARCHAR(16) NULL');
  await ensureColumn(pool, 'quiz_arenas', 'team_a_score', 'INT NOT NULL DEFAULT 0');
  await ensureColumn(pool, 'quiz_arenas', 'team_b_score', 'INT NOT NULL DEFAULT 0');
  await ensureColumn(pool, 'quiz_arenas', 'is_ranked', 'BOOLEAN NOT NULL DEFAULT TRUE');
  await ensureColumn(pool, 'quiz_arenas', 'max_players', 'TINYINT NOT NULL DEFAULT 30');
  await ensureColumn(
    pool,
    'quiz_arenas',
    'inter_school_bonus_applied',
    'BOOLEAN NOT NULL DEFAULT FALSE'
  );

  await ensureIndex(
    pool,
    'quiz_arenas',
    'idx_qa_format_status',
    'CREATE INDEX idx_qa_format_status ON quiz_arenas (match_format, status, created_at)'
  );

  // 2. Mở rộng bảng quiz_attempts (phe A/B, MVP, tỷ lệ chính xác)
  await ensureColumn(pool, 'quiz_attempts', 'team_side', 'VARCHAR(8) NULL');
  await ensureColumn(pool, 'quiz_attempts', 'is_mvp', 'BOOLEAN NOT NULL DEFAULT FALSE');
  await ensureColumn(pool, 'quiz_attempts', 'accuracy_pct', 'TINYINT NOT NULL DEFAULT 0');

  await ensureIndex(
    pool,
    'quiz_attempts',
    'idx_qat_student_completed',
    'CREATE INDEX idx_qat_student_completed ON quiz_attempts (student_id, completed_at)'
  );

  // 3. Tạo bảng upgrade_requests (Học sinh gửi đề xuất nâng cấp gói cho Phụ huynh duyệt 1 chạm)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS upgrade_requests (
      id INT AUTO_INCREMENT PRIMARY KEY,
      student_id INT NOT NULL,
      parent_id INT NOT NULL,
      plan_code VARCHAR(50) NOT NULL,
      billing_cycle VARCHAR(16) NOT NULL DEFAULT 'MONTHLY',
      note VARCHAR(300) NULL,
      status ENUM('PENDING','APPROVED','DECLINED','CANCELLED') NOT NULL DEFAULT 'PENDING',
      responded_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_upgrade_req_parent (parent_id, status, created_at),
      INDEX idx_upgrade_req_student (student_id, status, created_at),
      CONSTRAINT fk_upgrade_req_student FOREIGN KEY (student_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
      CONSTRAINT fk_upgrade_req_parent FOREIGN KEY (parent_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
}
