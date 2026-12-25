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

export function getMondayDateString(date = new Date()): string {
  const d = new Date(date);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dayNum = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dayNum}`;
}

export function getTodayDateString(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export async function ensureSocialAndMentorSchema(pool: mysql.Pool): Promise<void> {
  // 1. user_follows (Theo dõi 1 chiều — không cần duyệt)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS user_follows (
      id INT AUTO_INCREMENT PRIMARY KEY,
      follower_id INT NOT NULL,
      following_id INT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_follow_pair (follower_id, following_id),
      INDEX idx_following (following_id),
      CONSTRAINT fk_follow_follower FOREIGN KEY (follower_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
      CONSTRAINT fk_follow_following FOREIGN KEY (following_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // 2. friendships (Bạn học thân 2 chiều & Chặn người dùng)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS friendships (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_a_id INT NOT NULL,
      user_b_id INT NOT NULL,
      requester_id INT NOT NULL,
      status ENUM('PENDING','ACCEPTED','DECLINED','BLOCKED') NOT NULL DEFAULT 'PENDING',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_friend_pair (user_a_id, user_b_id),
      INDEX idx_friend_status (status, user_a_id, user_b_id),
      CONSTRAINT fk_friend_user_a FOREIGN KEY (user_a_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
      CONSTRAINT fk_friend_user_b FOREIGN KEY (user_b_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
      CONSTRAINT fk_friend_requester FOREIGN KEY (requester_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // 3. study_buddy_streaks (Chuỗi ngày cùng học thực chất)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS study_buddy_streaks (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_a_id INT NOT NULL,
      user_b_id INT NOT NULL,
      current_streak INT NOT NULL DEFAULT 0,
      best_streak INT NOT NULL DEFAULT 0,
      last_active_date DATE NULL,
      last_milestone_claimed INT NOT NULL DEFAULT 0,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_buddy_pair (user_a_id, user_b_id),
      CONSTRAINT fk_buddy_user_a FOREIGN KEY (user_a_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
      CONSTRAINT fk_buddy_user_b FOREIGN KEY (user_b_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // 4. coop_study_quests (Nhiệm vụ Tổ đội Học tập hàng tuần)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS coop_study_quests (
      id INT AUTO_INCREMENT PRIMARY KEY,
      creator_id INT NOT NULL,
      title VARCHAR(160) NOT NULL,
      quest_type ENUM('POMODORO_MINUTES','EXAMS_HIGH_SCORE','JOURNAL_GAPS_SOLVED') NOT NULL,
      target_value INT NOT NULL,
      current_value INT NOT NULL DEFAULT 0,
      reward_xp INT NOT NULL DEFAULT 150,
      week_start_date DATE NOT NULL,
      status ENUM('ACTIVE','COMPLETED','EXPIRED') NOT NULL DEFAULT 'ACTIVE',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_coop_week_status (week_start_date, status),
      CONSTRAINT fk_coop_creator FOREIGN KEY (creator_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // 5. coop_quest_members
  await pool.query(`
    CREATE TABLE IF NOT EXISTS coop_quest_members (
      id INT AUTO_INCREMENT PRIMARY KEY,
      quest_id INT NOT NULL,
      student_id INT NOT NULL,
      contributed_value INT NOT NULL DEFAULT 0,
      reward_claimed BOOLEAN NOT NULL DEFAULT FALSE,
      joined_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_quest_member (quest_id, student_id),
      INDEX idx_quest_student (student_id, reward_claimed),
      CONSTRAINT fk_coop_member_quest FOREIGN KEY (quest_id) REFERENCES coop_study_quests(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
      CONSTRAINT fk_coop_member_student FOREIGN KEY (student_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // 6. chat_attachments (Kho lưu tệp đính kèm tách riêng khỏi bảng tin nhắn)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS chat_attachments (
      id INT AUTO_INCREMENT PRIMARY KEY,
      message_id INT NOT NULL,
      channel_key VARCHAR(120) NOT NULL,
      uploader_id INT NOT NULL,
      category ENUM('ASSIGNMENT','SUBMISSION','MATERIAL') NOT NULL DEFAULT 'SUBMISSION',
      file_name VARCHAR(200) NOT NULL,
      mime_type VARCHAR(100) NOT NULL,
      file_size INT NOT NULL,
      file_data MEDIUMBLOB NULL,
      external_url VARCHAR(500) NULL,
      safety_flagged BOOLEAN NOT NULL DEFAULT FALSE,
      safety_note VARCHAR(255) NULL,
      expires_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_chat_att_channel (channel_key, category, created_at),
      INDEX idx_chat_att_message (message_id),
      CONSTRAINT fk_chat_att_message FOREIGN KEY (message_id) REFERENCES masked_messages(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
      CONSTRAINT fk_chat_att_uploader FOREIGN KEY (uploader_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // 7. mentor_ai_gradings (Lịch sử AI chấm bài & nhận xét của Cố vấn)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS mentor_ai_gradings (
      id INT AUTO_INCREMENT PRIMARY KEY,
      mentor_id INT NOT NULL,
      student_id INT NULL,
      contract_id INT NULL,
      channel_key VARCHAR(120) NULL,
      attachment_id INT NULL,
      subject_name VARCHAR(80) NULL,
      assignment_title VARCHAR(180) NULL,
      suggested_score DECIMAL(4,2) NULL,
      concept_error_pct TINYINT NOT NULL DEFAULT 0,
      operation_error_pct TINYINT NOT NULL DEFAULT 0,
      reading_error_pct TINYINT NOT NULL DEFAULT 0,
      ai_result_json JSON NOT NULL,
      mentor_edited_feedback TEXT NULL,
      final_score DECIMAL(4,2) NULL,
      status ENUM('DRAFT','PUBLISHED') NOT NULL DEFAULT 'DRAFT',
      published_message_id INT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      published_at DATETIME NULL,
      INDEX idx_mentor_grading_daily (mentor_id, created_at),
      INDEX idx_mentor_grading_contract (contract_id, status),
      CONSTRAINT fk_mentor_grading_mentor FOREIGN KEY (mentor_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
      CONSTRAINT fk_mentor_grading_student FOREIGN KEY (student_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE SET NULL,
      CONSTRAINT fk_mentor_grading_contract FOREIGN KEY (contract_id) REFERENCES contracts_3party(id)
        ON UPDATE CASCADE ON DELETE SET NULL,
      CONSTRAINT fk_mentor_grading_attachment FOREIGN KEY (attachment_id) REFERENCES chat_attachments(id)
        ON UPDATE CASCADE ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // 8. Mở rộng cột an toàn cho các bảng hiện có
  await ensureColumn(pool, 'student_profiles', 'allow_friend_requests', 'BOOLEAN NOT NULL DEFAULT TRUE');
  await ensureColumn(pool, 'student_profiles', 'coop_bonus_date', 'DATE NULL');
  await ensureColumn(pool, 'student_profiles', 'coop_bonus_count', 'TINYINT NOT NULL DEFAULT 0');

  await ensureColumn(
    pool,
    'masked_messages',
    'message_type',
    "ENUM('TEXT','ATTACHMENT','AI_GRADING_CARD') NOT NULL DEFAULT 'TEXT'"
  );
  await ensureColumn(pool, 'masked_messages', 'metadata_json', 'JSON NULL');

  await ensureColumn(
    pool,
    'subscription_plans',
    'target_role',
    "ENUM('STUDENT','MENTOR') NOT NULL DEFAULT 'STUDENT'"
  );
  await ensureColumn(
    pool,
    'subscription_plans',
    'max_attachments_per_grade',
    'TINYINT NOT NULL DEFAULT 2'
  );
  await ensureColumn(
    pool,
    'subscription_plans',
    'max_file_mb',
    'TINYINT NOT NULL DEFAULT 2'
  );
  await ensureColumn(
    pool,
    'subscription_plans',
    'platform_fee_discount_pct',
    'DECIMAL(4,2) NOT NULL DEFAULT 0.00'
  );

  await ensureColumn(
    pool,
    'mentor_profiles',
    'active_mentor_plan_code',
    "VARCHAR(50) NOT NULL DEFAULT 'MENTOR_FREE'"
  );

  // Đảm bảo các gói hiện có không phải MENTOR_* có target_role = 'STUDENT'
  await pool.query(`
    UPDATE subscription_plans
    SET target_role = 'STUDENT'
    WHERE code NOT LIKE 'MENTOR_%'
  `);

  // 9. Nạp 3 gói đăng ký Mentor SaaS (chỉ INSERT IGNORE để không ghi đè giá Admin đã sửa)
  const mentorFreeFeatures = JSON.stringify({
    badge: 'Miễn phí khởi đầu',
    highlights: [
      '5 lượt AI chấm bài tự động mỗi ngày',
      'Tối đa 2 ảnh hoặc tệp PDF/DOCX mỗi lần chấm (tối đa 2MB/tệp)',
      'Trích xuất bài làm, phân tích 3 trục lỗi & đề xuất điểm thang 10',
      'Quản lý Hộp thư Bài tập & gửi thẻ kết quả trực tiếp trong phòng chat',
    ],
  });

  const mentorProFeatures = JSON.stringify({
    badge: 'Phổ biến nhất',
    highlights: [
      '40 lượt AI chấm bài tự động mỗi ngày',
      'Tối đa 5 ảnh/tệp mỗi lần chấm (tối đa 4MB/tệp)',
      'Tự động sinh 2 bài tập củng cố đúng lỗ hổng + Mẫu nhận xét gửi Phụ huynh',
      'Huy hiệu "Cố vấn AI Pro" & ưu tiên hiển thị trên Danh sách Cố vấn',
    ],
  });

  const mentorMasterFeatures = JSON.stringify({
    badge: 'Giảm 2% phí nền tảng',
    highlights: [
      '120 lượt AI chấm bài tự động mỗi ngày',
      'Tối đa 10 ảnh/tệp mỗi lần chấm (tối đa 4MB/tệp)',
      'Đầy đủ tính năng AI Pro + Gợi ý Giáo án dạy kèm 30 phút buổi tới',
      'Giảm 2% phí nền tảng cho hợp đồng mới (VD: 12% xuống còn 10%)',
      'Huy hiệu vàng "Cố vấn Master" & ưu tiên đầu bảng Danh sách Cố vấn',
    ],
  });

  await pool.query(
    `INSERT IGNORE INTO subscription_plans
       (code, name, monthly_price, daily_ai_limit, trial_days, plan_group, effective_tier, max_seats,
        badge_text, target_role, max_attachments_per_grade, max_file_mb, platform_fee_discount_pct,
        features_json, is_active)
     VALUES
       ('MENTOR_FREE', 'Cố vấn Cơ bản', 0.00, 5, 0, 'INDIVIDUAL', 'FREE', 1,
        'Miễn phí khởi đầu', 'MENTOR', 2, 2, 0.00, ?, TRUE),
       ('MENTOR_PRO', 'Cố vấn AI Pro', 99000.00, 40, 0, 'INDIVIDUAL', 'PLUS', 1,
        'Phổ biến nhất', 'MENTOR', 5, 4, 0.00, ?, TRUE),
       ('MENTOR_MASTER', 'Cố vấn Master', 249000.00, 120, 0, 'INDIVIDUAL', 'PRO', 1,
        'Giảm 2% phí nền tảng', 'MENTOR', 10, 4, 2.00, ?, TRUE)`,
    [mentorFreeFeatures, mentorProFeatures, mentorMasterFeatures]
  );

  // 10. Seed 1 quan hệ bạn học ACCEPTED + chuỗi buddy streak 2 ngày + 1 nhiệm vụ Tổ đội Tuần nếu chưa có
  const [seedUsers] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id, email FROM users WHERE email IN ('hocsinh@kiostudy.vn', 'banhoc@kiostudy.vn')`
  );
  const hs = seedUsers.find((u) => u.email === 'hocsinh@kiostudy.vn');
  const bh = seedUsers.find((u) => u.email === 'banhoc@kiostudy.vn');
  if (hs && bh) {
    const userA = Math.min(Number(hs.id), Number(bh.id));
    const userB = Math.max(Number(hs.id), Number(bh.id));

    await pool.query(
      `INSERT IGNORE INTO friendships (user_a_id, user_b_id, requester_id, status)
       VALUES (?, ?, ?, 'ACCEPTED')`,
      [userA, userB, Number(hs.id)]
    );

    await pool.query(
      `INSERT IGNORE INTO user_follows (follower_id, following_id)
       VALUES (?, ?), (?, ?)`,
      [Number(hs.id), Number(bh.id), Number(bh.id), Number(hs.id)]
    );

    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayStr = getTodayDateString(yesterday);

    await pool.query(
      `INSERT IGNORE INTO study_buddy_streaks
         (user_a_id, user_b_id, current_streak, best_streak, last_active_date, last_milestone_claimed)
       VALUES (?, ?, 2, 2, ?, 0)`,
      [userA, userB, yesterdayStr]
    );

    const weekStart = getMondayDateString();
    const [existingQuests] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id FROM coop_study_quests WHERE week_start_date = ? LIMIT 1`,
      [weekStart]
    );
    if (existingQuests.length === 0) {
      const [qRes] = await pool.query<mysql.ResultSetHeader>(
        `INSERT INTO coop_study_quests
           (creator_id, title, quest_type, target_value, current_value, reward_xp, week_start_date, status)
         VALUES (?, 'Chinh phục 150 phút Pomodoro cùng tổ đội', 'POMODORO_MINUTES', 150, 75, 150, ?, 'ACTIVE')`,
        [Number(hs.id), weekStart]
      );
      const questId = qRes.insertId;
      await pool.query(
        `INSERT IGNORE INTO coop_quest_members (quest_id, student_id, contributed_value, reward_claimed)
         VALUES (?, ?, 50, FALSE), (?, ?, 25, FALSE)`,
        [questId, Number(hs.id), questId, Number(bh.id)]
      );
    }
  }
}
