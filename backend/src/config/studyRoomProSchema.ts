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

export async function ensureStudyRoomProSchema(pool: mysql.Pool): Promise<void> {
  // 1. Mở rộng bảng study_rooms (an toàn với MySQL 8.0 & TiDB Cloud Serverless)
  await ensureColumn(pool, 'study_rooms', 'visibility', "VARCHAR(24) NOT NULL DEFAULT 'PUBLIC'");
  await ensureColumn(pool, 'study_rooms', 'room_password_hash', 'VARCHAR(255) NULL');
  await ensureColumn(pool, 'study_rooms', 'max_members', 'TINYINT NOT NULL DEFAULT 8');
  await ensureColumn(pool, 'study_rooms', 'max_media_slots', 'TINYINT NOT NULL DEFAULT 6');
  await ensureColumn(pool, 'study_rooms', 'room_mode', "VARCHAR(24) NOT NULL DEFAULT 'STRICT_FOCUS'");
  await ensureColumn(pool, 'study_rooms', 'allow_camera', 'BOOLEAN NOT NULL DEFAULT TRUE');
  await ensureColumn(pool, 'study_rooms', 'allow_mic', 'BOOLEAN NOT NULL DEFAULT TRUE');
  await ensureColumn(pool, 'study_rooms', 'allow_anonymous', 'BOOLEAN NOT NULL DEFAULT TRUE');
  await ensureColumn(pool, 'study_rooms', 'auto_mute_in_focus', 'BOOLEAN NOT NULL DEFAULT TRUE');
  await ensureColumn(pool, 'study_rooms', 'allow_break_games', 'BOOLEAN NOT NULL DEFAULT TRUE');
  await ensureColumn(pool, 'study_rooms', 'is_locked', 'BOOLEAN NOT NULL DEFAULT FALSE');
  await ensureColumn(pool, 'study_rooms', 'status', "VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'");
  await ensureColumn(pool, 'study_rooms', 'closed_at', 'DATETIME NULL');

  await ensureIndex(
    pool,
    'study_rooms',
    'idx_study_rooms_status_visibility',
    'CREATE INDEX idx_study_rooms_status_visibility ON study_rooms (status, visibility, created_at)'
  );

  // 2. Mở rộng bảng study_room_members
  await ensureColumn(pool, 'study_room_members', 'member_role', "VARCHAR(16) NOT NULL DEFAULT 'MEMBER'");
  await ensureColumn(pool, 'study_room_members', 'is_anonymous', 'BOOLEAN NOT NULL DEFAULT FALSE');
  await ensureColumn(pool, 'study_room_members', 'anonymous_alias', 'VARCHAR(64) NULL');
  await ensureColumn(pool, 'study_room_members', 'is_banned', 'BOOLEAN NOT NULL DEFAULT FALSE');
  await ensureColumn(pool, 'study_room_members', 'kicked_at', 'DATETIME NULL');
  await ensureColumn(pool, 'study_room_members', 'kicked_by', 'INT NULL');
  await ensureColumn(pool, 'study_room_members', 'ban_reason', 'VARCHAR(200) NULL');

  // Tự động di trú an toàn: gán member_role = 'HOST' cho chủ phòng hiện có
  await pool.query(`
    UPDATE study_room_members m
    INNER JOIN study_rooms sr ON sr.id = m.room_id
    SET m.member_role = 'HOST'
    WHERE m.user_id = sr.host_id
      AND (m.member_role IS NULL OR m.member_role <> 'HOST')
  `);

  // 3. Tạo bảng study_room_reports (hỗ trợ báo cáo vi phạm kể cả khi người dùng bật Ẩn danh)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS study_room_reports (
      id INT AUTO_INCREMENT PRIMARY KEY,
      room_id INT NOT NULL,
      reporter_id INT NOT NULL,
      reported_user_id INT NOT NULL,
      reason VARCHAR(240) NOT NULL,
      was_anonymous BOOLEAN NOT NULL DEFAULT FALSE,
      status ENUM('OPEN','REVIEWED','DISMISSED') NOT NULL DEFAULT 'OPEN',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_srr_room_status (room_id, status),
      INDEX idx_srr_reported_user (reported_user_id, created_at),
      CONSTRAINT fk_srr_room FOREIGN KEY (room_id) REFERENCES study_rooms(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
      CONSTRAINT fk_srr_reporter FOREIGN KEY (reporter_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
      CONSTRAINT fk_srr_reported FOREIGN KEY (reported_user_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // 4. Cột chống cày ảo thưởng Mini-game phòng học (tối đa 3 lần nhận thưởng XP/ngày)
  await ensureColumn(pool, 'student_profiles', 'room_game_xp_date', 'DATE NULL');
  await ensureColumn(pool, 'student_profiles', 'room_game_xp_count', 'TINYINT NOT NULL DEFAULT 0');
}
