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

export async function ensureExamMediaAndPrivateRoomSchema(pool: mysql.Pool): Promise<void> {
  // 1. Bảng ai_scan_logs (Theo dõi số trang & lượt AI tiêu thụ theo bậc 4 trang = 1 lượt)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ai_scan_logs (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      source_format ENUM('IMAGE','PDF','DOCX','TEXT') NOT NULL,
      total_pages TINYINT NOT NULL DEFAULT 1,
      scanned_pages TINYINT NOT NULL DEFAULT 1,
      batches_total TINYINT NOT NULL DEFAULT 1,
      batches_succeeded TINYINT NOT NULL DEFAULT 1,
      credits_consumed TINYINT NOT NULL DEFAULT 0,
      questions_extracted INT NOT NULL DEFAULT 0,
      ai_provider_mode ENUM('GEMINI','FALLBACK') NOT NULL DEFAULT 'GEMINI',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_ai_scan_user_day (user_id, created_at),
      CONSTRAINT fk_aiscan_user FOREIGN KEY (user_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // 2. Bảng question_media (Ảnh minh họa câu hỏi kho đề — tách riêng MEDIUMBLOB chống phình bảng questions)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS question_media (
      id INT AUTO_INCREMENT PRIMARY KEY,
      question_id INT NOT NULL,
      slot ENUM('QUESTION','EXPLANATION','OPTION_A','OPTION_B','OPTION_C','OPTION_D') NOT NULL DEFAULT 'QUESTION',
      mime_type VARCHAR(80) NOT NULL DEFAULT 'image/webp',
      file_size INT NOT NULL DEFAULT 0,
      file_data MEDIUMBLOB NULL,
      external_url VARCHAR(500) NULL,
      caption VARCHAR(200) NULL,
      alt_text VARCHAR(200) NULL,
      sort_order TINYINT NOT NULL DEFAULT 0,
      created_by INT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_qmedia_question (question_id, slot, sort_order),
      CONSTRAINT fk_qmedia_question FOREIGN KEY (question_id) REFERENCES questions(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
      CONSTRAINT fk_qmedia_creator FOREIGN KEY (created_by) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // 3. Bảng study_room_invites (Vé mời 1 chạm cho Bạn học thân vào thẳng Phòng Riêng tư)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS study_room_invites (
      id INT AUTO_INCREMENT PRIMARY KEY,
      room_id INT NOT NULL,
      inviter_id INT NOT NULL,
      invitee_id INT NOT NULL,
      invite_token VARCHAR(64) NOT NULL UNIQUE,
      status ENUM('PENDING','ACCEPTED','REVOKED','EXPIRED') NOT NULL DEFAULT 'PENDING',
      expires_at DATETIME NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_room_invitee (room_id, invitee_id),
      INDEX idx_sri_invitee_status (invitee_id, status, expires_at),
      CONSTRAINT fk_sri_room FOREIGN KEY (room_id) REFERENCES study_rooms(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
      CONSTRAINT fk_sri_inviter FOREIGN KEY (inviter_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
      CONSTRAINT fk_sri_invitee FOREIGN KEY (invitee_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // 4. Mở rộng cột cho study_rooms (Chế độ Gõ cửa chờ duyệt, đổi mã mời & tự đóng phòng trống sau 15 phút)
  await ensureColumn(pool, 'study_rooms', 'require_host_approval', 'BOOLEAN NOT NULL DEFAULT FALSE');
  await ensureColumn(pool, 'study_rooms', 'invite_version', 'INT NOT NULL DEFAULT 1');
  await ensureColumn(pool, 'study_rooms', 'last_empty_at', 'DATETIME NULL');

  await ensureIndex(
    pool,
    'study_rooms',
    'idx_study_rooms_private_cleanup',
    'CREATE INDEX idx_study_rooms_private_cleanup ON study_rooms (visibility, status, last_empty_at)'
  );
}
