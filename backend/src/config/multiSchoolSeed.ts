import { Pool, RowDataPacket } from 'mysql2/promise';

const DEMO_BCRYPT_HASH = '$2a$10$HyLv78MlOXzzeeHlbarwL.k7a2xulZQuu2QP3GF9.S3Qv26rnAfw2'; // 123456

const PROVINCE_SEEDS: Array<{ code: string; name: string; region: 'NORTH' | 'CENTRAL' | 'SOUTH' }> = [
  { code: 'HN', name: 'Thành phố Hà Nội', region: 'NORTH' },
  { code: 'HCM', name: 'Thành phố Hồ Chí Minh', region: 'SOUTH' },
  { code: 'DN', name: 'Thành phố Đà Nẵng', region: 'CENTRAL' },
  { code: 'HP', name: 'Thành phố Hải Phòng', region: 'NORTH' },
  { code: 'CT', name: 'Thành phố Cần Thơ', region: 'SOUTH' },
  { code: 'BN', name: 'Tỉnh Bắc Ninh', region: 'NORTH' },
  { code: 'NA', name: 'Tỉnh Nghệ An', region: 'CENTRAL' },
  { code: 'TTH', name: 'Tỉnh Thừa Thiên Huế', region: 'CENTRAL' },
  { code: 'BD', name: 'Tỉnh Bình Dương', region: 'SOUTH' },
  { code: 'DNI', name: 'Tỉnh Đồng Nai', region: 'SOUTH' },
];

const DISTRICT_SEEDS: Array<{ provinceCode: string; name: string }> = [
  { provinceCode: 'HN', name: 'Quận Đống Đa' },
  { provinceCode: 'HN', name: 'Quận Cầu Giấy' },
  { provinceCode: 'HN', name: 'Quận Ba Đình' },
  { provinceCode: 'HN', name: 'Quận Hoàn Kiếm' },
  { provinceCode: 'HN', name: 'Quận Hà Đông' },
  { provinceCode: 'HN', name: 'Quận Hai Bà Trưng' },
  { provinceCode: 'HN', name: 'Quận Thanh Xuân' },
  { provinceCode: 'HCM', name: 'Quận 1' },
  { provinceCode: 'HCM', name: 'Quận 3' },
  { provinceCode: 'HCM', name: 'Quận 5' },
  { provinceCode: 'HCM', name: 'Quận Tân Bình' },
  { provinceCode: 'HCM', name: 'Thành phố Thủ Đức' },
  { provinceCode: 'DN', name: 'Quận Hải Châu' },
  { provinceCode: 'DN', name: 'Quận Sơn Trà' },
  { provinceCode: 'DN', name: 'Quận Thanh Khê' },
  { provinceCode: 'HP', name: 'Quận Hồng Bàng' },
  { provinceCode: 'HP', name: 'Quận Ngô Quyền' },
  { provinceCode: 'HP', name: 'Quận Lê Chân' },
  { provinceCode: 'CT', name: 'Quận Ninh Kiều' },
  { provinceCode: 'CT', name: 'Quận Bình Thủy' },
  { provinceCode: 'BN', name: 'Thành phố Bắc Ninh' },
  { provinceCode: 'BN', name: 'Thành phố Từ Sơn' },
  { provinceCode: 'NA', name: 'Thành phố Vinh' },
  { provinceCode: 'TTH', name: 'Thành phố Huế' },
  { provinceCode: 'BD', name: 'Thành phố Thủ Dầu Một' },
  { provinceCode: 'BD', name: 'Thành phố Dĩ An' },
  { provinceCode: 'DNI', name: 'Thành phố Biên Hòa' },
];

const SCHOOL_SEEDS: Array<{
  provinceCode: string;
  districtName: string;
  level: 'THCS' | 'THPT' | 'INTERLEVEL';
  name: string;
  joinCode: string;
}> = [
  {
    provinceCode: 'HN',
    districtName: 'Quận Đống Đa',
    level: 'THPT',
    name: 'THPT Phan Huy Chú – Đống Đa',
    joinCode: 'PHC-DD-2026',
  },
  {
    provinceCode: 'HN',
    districtName: 'Quận Ba Đình',
    level: 'THPT',
    name: 'THPT Chu Văn An',
    joinCode: 'CVA-BD-2026',
  },
  {
    provinceCode: 'HN',
    districtName: 'Quận Cầu Giấy',
    level: 'INTERLEVEL',
    name: 'THPT Chuyên Hà Nội – Amsterdam',
    joinCode: 'AMS-CG-2026',
  },
  {
    provinceCode: 'HN',
    districtName: 'Quận Hoàn Kiếm',
    level: 'THPT',
    name: 'THPT Việt Đức',
    joinCode: 'VD-HK-2026',
  },
  {
    provinceCode: 'HN',
    districtName: 'Quận Hà Đông',
    level: 'THPT',
    name: 'THPT Nguyễn Huệ – Hà Đông',
    joinCode: 'NH-HD-2026',
  },
  {
    provinceCode: 'HN',
    districtName: 'Quận Đống Đa',
    level: 'THPT',
    name: 'THPT Kim Liên',
    joinCode: 'KL-DD-2026',
  },
  {
    provinceCode: 'HN',
    districtName: 'Quận Hai Bà Trưng',
    level: 'THPT',
    name: 'THPT Thăng Long',
    joinCode: 'TL-HBT-2026',
  },
  {
    provinceCode: 'HN',
    districtName: 'Quận Cầu Giấy',
    level: 'THCS',
    name: 'THCS Cầu Giấy',
    joinCode: 'CG-THCS-2026',
  },
  {
    provinceCode: 'HN',
    districtName: 'Quận Ba Đình',
    level: 'THCS',
    name: 'THCS Giảng Võ',
    joinCode: 'GV-THCS-2026',
  },
  {
    provinceCode: 'HN',
    districtName: 'Quận Đống Đa',
    level: 'THCS',
    name: 'THCS Lê Quý Đôn – Đống Đa',
    joinCode: 'LQD-DD-2026',
  },
  {
    provinceCode: 'HCM',
    districtName: 'Quận 5',
    level: 'THPT',
    name: 'THPT Lê Hồng Phong – TP.HCM',
    joinCode: 'LHP-HCM-2026',
  },
  {
    provinceCode: 'HCM',
    districtName: 'Quận Tân Bình',
    level: 'THPT',
    name: 'THPT Nguyễn Thượng Hiền',
    joinCode: 'NTH-HCM-2026',
  },
  {
    provinceCode: 'HCM',
    districtName: 'Quận 1',
    level: 'INTERLEVEL',
    name: 'THPT Chuyên Trần Đại Nghĩa',
    joinCode: 'TDN-HCM-2026',
  },
  {
    provinceCode: 'HCM',
    districtName: 'Quận 1',
    level: 'THPT',
    name: 'THPT Bùi Thị Xuân',
    joinCode: 'BTX-HCM-2026',
  },
  {
    provinceCode: 'DN',
    districtName: 'Quận Sơn Trà',
    level: 'THPT',
    name: 'THPT Chuyên Lê Quý Đôn – Đà Nẵng',
    joinCode: 'LQD-DN-2026',
  },
  {
    provinceCode: 'DN',
    districtName: 'Quận Hải Châu',
    level: 'THPT',
    name: 'THPT Phan Châu Trinh',
    joinCode: 'PCT-DN-2026',
  },
  {
    provinceCode: 'HP',
    districtName: 'Quận Ngô Quyền',
    level: 'THPT',
    name: 'THPT Chuyên Trần Phú – Hải Phòng',
    joinCode: 'TP-HP-2026',
  },
  {
    provinceCode: 'CT',
    districtName: 'Quận Bình Thủy',
    level: 'THPT',
    name: 'THPT Chuyên Lý Tự Trọng – Cần Thơ',
    joinCode: 'LTT-CT-2026',
  },
  {
    provinceCode: 'BN',
    districtName: 'Thành phố Bắc Ninh',
    level: 'THPT',
    name: 'THPT Chuyên Bắc Ninh',
    joinCode: 'CBN-BN-2026',
  },
  {
    provinceCode: 'NA',
    districtName: 'Thành phố Vinh',
    level: 'THPT',
    name: 'THPT Chuyên Phan Bội Châu – Nghệ An',
    joinCode: 'PBC-NA-2026',
  },
  {
    provinceCode: 'TTH',
    districtName: 'Thành phố Huế',
    level: 'THPT',
    name: 'THPT Chuyên Quốc Học – Huế',
    joinCode: 'QHH-TTH-2026',
  },
];

async function ensureColumn(
  pool: Pool,
  tableName: string,
  columnName: string,
  ddl: string
): Promise<void> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COLUMN_NAME
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = ?
       AND COLUMN_NAME = ?
     LIMIT 1`,
    [tableName, columnName]
  );
  if (rows.length === 0) {
    await pool.query(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${ddl}`);
  }
}

async function ensureIndex(
  pool: Pool,
  tableName: string,
  indexName: string,
  columnsExpr: string
): Promise<void> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT INDEX_NAME
     FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = ?
       AND INDEX_NAME = ?
     LIMIT 1`,
    [tableName, indexName]
  );
  if (rows.length === 0) {
    await pool.query(`CREATE INDEX ${indexName} ON ${tableName} (${columnsExpr})`);
  }
}

export async function ensureMultiSchoolCommunitySchema(pool: Pool): Promise<void> {
  // 1. Tạo 4 bảng mới (provinces, districts, schools, student_kudos)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS provinces (
      id INT AUTO_INCREMENT PRIMARY KEY,
      code VARCHAR(32) NOT NULL UNIQUE,
      name VARCHAR(120) NOT NULL,
      region ENUM('NORTH','CENTRAL','SOUTH') NOT NULL DEFAULT 'NORTH'
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS districts (
      id INT AUTO_INCREMENT PRIMARY KEY,
      province_id INT NOT NULL,
      name VARCHAR(120) NOT NULL,
      UNIQUE KEY uq_province_district (province_id, name),
      CONSTRAINT fk_districts_province FOREIGN KEY (province_id) REFERENCES provinces(id)
        ON UPDATE CASCADE ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS schools (
      id INT AUTO_INCREMENT PRIMARY KEY,
      province_id INT NOT NULL,
      district_id INT NULL,
      school_level ENUM('THCS','THPT','INTERLEVEL') NOT NULL DEFAULT 'THPT',
      name VARCHAR(180) NOT NULL,
      join_code VARCHAR(24) NOT NULL UNIQUE,
      is_verified BOOLEAN NOT NULL DEFAULT TRUE,
      created_by INT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_schools_location (province_id, district_id, school_level, is_verified),
      CONSTRAINT fk_schools_province FOREIGN KEY (province_id) REFERENCES provinces(id)
        ON UPDATE CASCADE ON DELETE RESTRICT,
      CONSTRAINT fk_schools_district FOREIGN KEY (district_id) REFERENCES districts(id)
        ON UPDATE CASCADE ON DELETE SET NULL,
      CONSTRAINT fk_schools_creator FOREIGN KEY (created_by) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS student_kudos (
      id INT AUTO_INCREMENT PRIMARY KEY,
      sender_id INT NOT NULL,
      receiver_id INT NOT NULL,
      kudos_type ENUM('INSPIRING','CONSISTENT','EXAM_MASTER','HELPFUL_PEER') NOT NULL,
      kudos_date DATE NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_daily_kudos (sender_id, receiver_id, kudos_date),
      INDEX idx_kudos_receiver (receiver_id, kudos_type),
      CONSTRAINT fk_kudos_sender FOREIGN KEY (sender_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
      CONSTRAINT fk_kudos_receiver FOREIGN KEY (receiver_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // 2. Mở rộng cột an toàn cho users & student_profiles
  await ensureColumn(pool, 'users', 'province_id', 'INT NULL');
  await ensureColumn(pool, 'users', 'district_id', 'INT NULL');
  await ensureColumn(pool, 'users', 'school_id', 'INT NULL');
  await ensureColumn(
    pool,
    'users',
    'enrollment_mode',
    "VARCHAR(20) NOT NULL DEFAULT 'INDEPENDENT'"
  );
  await ensureColumn(
    pool,
    'users',
    'school_verify_status',
    "VARCHAR(20) NOT NULL DEFAULT 'UNVERIFIED'"
  );

  await ensureIndex(
    pool,
    'users',
    'idx_users_school_scope',
    'school_id, enrollment_mode, school_verify_status'
  );
  await ensureIndex(pool, 'users', 'idx_users_province', 'province_id, enrollment_mode');

  await ensureColumn(pool, 'student_profiles', 'class_name', 'VARCHAR(32) NULL');
  await ensureColumn(pool, 'student_profiles', 'academic_rank_label', 'VARCHAR(60) NULL');
  await ensureColumn(
    pool,
    'student_profiles',
    'academic_rank_verified',
    'BOOLEAN NOT NULL DEFAULT FALSE'
  );
  await ensureColumn(pool, 'student_profiles', 'achievements_json', 'JSON NULL');
  await ensureColumn(pool, 'student_profiles', 'bio', 'VARCHAR(240) NULL');
  await ensureColumn(pool, 'student_profiles', 'privacy_settings_json', 'JSON NULL');
  await ensureColumn(pool, 'student_profiles', 'focus_mode', 'BOOLEAN NOT NULL DEFAULT FALSE');

  // 3. Nạp danh mục 10 Tỉnh/Thành, 27 Quận/Huyện, 21 Trường chuẩn (INSERT IGNORE)
  for (const p of PROVINCE_SEEDS) {
    await pool.query(
      `INSERT IGNORE INTO provinces (code, name, region) VALUES (?, ?, ?)`,
      [p.code, p.name, p.region]
    );
  }

  const [provRows] = await pool.query<RowDataPacket[]>(`SELECT id, code FROM provinces`);
  const provinceIdByCode = new Map<string, number>();
  for (const r of provRows) {
    provinceIdByCode.set(String(r.code), Number(r.id));
  }

  for (const d of DISTRICT_SEEDS) {
    const provId = provinceIdByCode.get(d.provinceCode);
    if (!provId) continue;
    await pool.query(
      `INSERT IGNORE INTO districts (province_id, name) VALUES (?, ?)`,
      [provId, d.name]
    );
  }

  const [distRows] = await pool.query<RowDataPacket[]>(
    `SELECT id, province_id, name FROM districts`
  );
  const districtIdByKey = new Map<string, number>();
  for (const r of distRows) {
    districtIdByKey.set(`${Number(r.province_id)}:${String(r.name)}`, Number(r.id));
  }

  for (const s of SCHOOL_SEEDS) {
    const provId = provinceIdByCode.get(s.provinceCode);
    if (!provId) continue;
    const distId = districtIdByKey.get(`${provId}:${s.districtName}`) ?? null;
    await pool.query(
      `INSERT IGNORE INTO schools (province_id, district_id, school_level, name, join_code, is_verified)
       VALUES (?, ?, ?, ?, ?, TRUE)`,
      [provId, distId, s.level, s.name, s.joinCode]
    );
  }

  const [schoolRows] = await pool.query<RowDataPacket[]>(
    `SELECT id, join_code, province_id, district_id, name FROM schools`
  );
  const schoolByCode = new Map<
    string,
    { id: number; province_id: number; district_id: number | null; name: string }
  >();
  for (const r of schoolRows) {
    schoolByCode.set(String(r.join_code), {
      id: Number(r.id),
      province_id: Number(r.province_id),
      district_id: r.district_id !== null ? Number(r.district_id) : null,
      name: String(r.name),
    });
  }

  // 4. Di trú dữ liệu an toàn cho các tài khoản hiện có (hocsinh, banhoc, truong) nếu province_id IS NULL
  const phcSchool = schoolByCode.get('PHC-DD-2026');
  const defaultSchoolPrivacy = JSON.stringify({
    identity: 'SCHOOL_ONLY',
    arena_stats: 'SCHOOL_ONLY',
    academic_scores: 'SCHOOL_ONLY',
    achievements: 'PRIVATE',
  });

  if (phcSchool) {
    await pool.query(
      `UPDATE users
       SET province_id = ?,
           district_id = ?,
           school_id = ?,
           school_name = ?,
           enrollment_mode = 'SCHOOL',
           school_verify_status = 'VERIFIED'
       WHERE email IN ('hocsinh@kiostudy.vn', 'banhoc@kiostudy.vn', 'truong@kiostudy.vn')
         AND province_id IS NULL`,
      [phcSchool.province_id, phcSchool.district_id, phcSchool.id, phcSchool.name]
    );

    await pool.query(
      `UPDATE student_profiles sp
       INNER JOIN users u ON u.id = sp.user_id
       SET sp.class_name = COALESCE(sp.class_name, '10A5'),
           sp.academic_rank_label = COALESCE(sp.academic_rank_label, 'Giỏi'),
           sp.academic_rank_verified = TRUE,
           sp.achievements_json = COALESCE(sp.achievements_json, ?),
           sp.bio = COALESCE(sp.bio, 'Yêu thích Toán & Vật lí, duy trì tự học Pomodoro mỗi tối.'),
           sp.privacy_settings_json = COALESCE(sp.privacy_settings_json, ?)
       WHERE u.email = 'hocsinh@kiostudy.vn'`,
      [
        JSON.stringify(['Top 5 Toán 10 học kỳ I', 'Chuỗi 7 ngày tự học Pomodoro']),
        defaultSchoolPrivacy,
      ]
    );

    await pool.query(
      `UPDATE student_profiles sp
       INNER JOIN users u ON u.id = sp.user_id
       SET sp.class_name = COALESCE(sp.class_name, '10A4'),
           sp.academic_rank_label = COALESCE(sp.academic_rank_label, 'Giỏi'),
           sp.academic_rank_verified = TRUE,
           sp.achievements_json = COALESCE(sp.achievements_json, ?),
           sp.bio = COALESCE(sp.bio, 'Thích ôn đề Tiếng Anh & Toán cùng bạn học 1:1.'),
           sp.privacy_settings_json = COALESCE(sp.privacy_settings_json, ?)
       WHERE u.email = 'banhoc@kiostudy.vn'`,
      [JSON.stringify(['Giải Nhì CLB Tin học trẻ']), defaultSchoolPrivacy]
    );
  }

  // Đảm bảo mọi student_profiles cũ có privacy_settings_json hợp lệ nếu đang NULL
  const defaultIndependentPrivacy = JSON.stringify({
    identity: 'PRIVATE',
    arena_stats: 'PRIVATE',
    academic_scores: 'PRIVATE',
    achievements: 'PRIVATE',
  });
  await pool.query(
    `UPDATE student_profiles sp
     INNER JOIN users u ON u.id = sp.user_id
     SET sp.privacy_settings_json = CASE
       WHEN u.enrollment_mode = 'SCHOOL' THEN ?
       ELSE ?
     END
     WHERE sp.privacy_settings_json IS NULL`,
    [defaultSchoolPrivacy, defaultIndependentPrivacy]
  );

  // 5. Nạp 4 tài khoản học sinh mẫu đã bật PUBLIC (2 trường khác tại HN, 1 trường tại TP.HCM, 1 Học sinh tự do tại HN)
  const [studentRoleRows] = await pool.query<RowDataPacket[]>(
    `SELECT id FROM roles WHERE code = 'STUDENT' LIMIT 1`
  );
  if (studentRoleRows.length === 0) return;
  const studentRoleId = Number(studentRoleRows[0].id);

  const publicAllPrivacy = JSON.stringify({
    identity: 'PUBLIC',
    arena_stats: 'PUBLIC',
    academic_scores: 'PUBLIC',
    achievements: 'PUBLIC',
  });

  const hnProvinceId = provinceIdByCode.get('HN') ?? null;
  const cvaSchool = schoolByCode.get('CVA-BD-2026');
  const amsSchool = schoolByCode.get('AMS-CG-2026');
  const lhpSchool = schoolByCode.get('LHP-HCM-2026');

  const exemplarySeeds: Array<{
    email: string;
    fullName: string;
    provinceId: number | null;
    districtId: number | null;
    schoolId: number | null;
    schoolName: string | null;
    enrollmentMode: 'SCHOOL' | 'INDEPENDENT';
    verifyStatus: 'VERIFIED' | 'UNVERIFIED';
    gradeLevel: number;
    className: string | null;
    targetExam: 'FINAL' | 'GRADE10' | 'THPTQG' | 'HSG';
    xpPoints: number;
    streakDays: number;
    arenaPoints: number;
    arenaWins: number;
    arenaMatches: number;
    rankLabel: string;
    rankVerified: boolean;
    achievements: string[];
    bio: string;
    avatar: Record<string, number>;
    examScores: number[];
  }> = [
    {
      email: 'minhanh.cva@kiostudy.vn',
      fullName: 'Trần Ngọc Minh Anh',
      provinceId: cvaSchool?.province_id ?? hnProvinceId,
      districtId: cvaSchool?.district_id ?? null,
      schoolId: cvaSchool?.id ?? null,
      schoolName: cvaSchool?.name ?? 'THPT Chu Văn An',
      enrollmentMode: 'SCHOOL',
      verifyStatus: 'VERIFIED',
      gradeLevel: 11,
      className: '11A1',
      targetExam: 'THPTQG',
      xpPoints: 2640,
      streakDays: 18,
      arenaPoints: 5420,
      arenaWins: 9,
      arenaMatches: 14,
      rankLabel: 'Xuất sắc',
      rankVerified: true,
      achievements: ['Giải Nhì HSG Toán cấp Thành phố', 'IELTS 7.5', 'Top 1 Đấu trường Tuần'],
      bio: 'Ôn thi THPTQG khối A1 — sẵn sàng chia sẻ sơ đồ tư duy Hàm số & Điện xoay chiều.',
      avatar: { hair: 2, face: 4, outfit: 6, accessory: 8, frame: 11 },
      examScores: [8.5, 9.25, 9.5],
    },
    {
      email: 'giahan.ams@kiostudy.vn',
      fullName: 'Vũ Hoàng Gia Hân',
      provinceId: amsSchool?.province_id ?? hnProvinceId,
      districtId: amsSchool?.district_id ?? null,
      schoolId: amsSchool?.id ?? null,
      schoolName: amsSchool?.name ?? 'THPT Chuyên Hà Nội – Amsterdam',
      enrollmentMode: 'SCHOOL',
      verifyStatus: 'VERIFIED',
      gradeLevel: 12,
      className: '12 Toán 1',
      targetExam: 'HSG',
      xpPoints: 3850,
      streakDays: 26,
      arenaPoints: 10450,
      arenaWins: 16,
      arenaMatches: 22,
      rankLabel: 'Xuất sắc',
      rankVerified: true,
      achievements: ['Giải Nhất HSG Vật lí cấp Thành phố', 'SAT 1530', 'Chuỗi Streak 25+ ngày'],
      bio: 'Đam mê Vật lí & Toán ứng dụng, thích thi đấu Quiz tốc độ mỗi tối cuối tuần.',
      avatar: { hair: 1, face: 4, outfit: 6, accessory: 9, frame: 12 },
      examScores: [9.0, 9.5, 9.75],
    },
    {
      email: 'quocbao.lhp@kiostudy.vn',
      fullName: 'Phạm Quốc Bảo',
      provinceId: lhpSchool?.province_id ?? null,
      districtId: lhpSchool?.district_id ?? null,
      schoolId: lhpSchool?.id ?? null,
      schoolName: lhpSchool?.name ?? 'THPT Lê Hồng Phong – TP.HCM',
      enrollmentMode: 'SCHOOL',
      verifyStatus: 'VERIFIED',
      gradeLevel: 11,
      className: '11CT1',
      targetExam: 'THPTQG',
      xpPoints: 2390,
      streakDays: 15,
      arenaPoints: 4680,
      arenaWins: 8,
      arenaMatches: 13,
      rankLabel: 'Xuất sắc',
      rankVerified: true,
      achievements: ['HCV Olympic 30/4 môn Hóa học', 'Top 3 Đấu trường Khu vực phía Nam'],
      bio: 'Yêu Hóa hữu cơ & Toán tổ hợp, tìm bạn học nhóm Pomodoro 50/10.',
      avatar: { hair: 1, face: 3, outfit: 6, accessory: 8, frame: 11 },
      examScores: [8.25, 9.0, 9.25],
    },
    {
      email: 'khanhlinh.tudo@kiostudy.vn',
      fullName: 'Nguyễn Khánh Linh',
      provinceId: hnProvinceId,
      districtId: null,
      schoolId: null,
      schoolName: null,
      enrollmentMode: 'INDEPENDENT',
      verifyStatus: 'UNVERIFIED',
      gradeLevel: 9,
      className: null,
      targetExam: 'GRADE10',
      xpPoints: 2150,
      streakDays: 21,
      arenaPoints: 3760,
      arenaWins: 6,
      arenaMatches: 11,
      rankLabel: 'Giỏi',
      rankVerified: false,
      achievements: ['Tự học 21 ngày liên tiếp', 'Chinh phục 15 đề Toán vào lớp 10'],
      bio: 'Học sinh tự do lớp 9 tại Hà Nội, quyết tâm đỗ nguyện vọng 1 kỳ thi vào lớp 10!',
      avatar: { hair: 2, face: 3, outfit: 6, accessory: 7, frame: 10 },
      examScores: [7.25, 8.5, 9.0],
    },
  ];

  const [examIdRows] = await pool.query<RowDataPacket[]>(
    `SELECT id FROM exams ORDER BY id ASC LIMIT 3`
  );
  const sampleExamIds = examIdRows.map((e) => Number(e.id));

  const [freePlanRows] = await pool.query<RowDataPacket[]>(
    `SELECT id, trial_days FROM subscription_plans WHERE code = 'FREE' LIMIT 1`
  );

  for (const s of exemplarySeeds) {
    await pool.query(
      `INSERT IGNORE INTO users
         (role_id, full_name, email, password_hash, school_name, province_id, district_id, school_id, enrollment_mode, school_verify_status, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE)`,
      [
        studentRoleId,
        s.fullName,
        s.email,
        DEMO_BCRYPT_HASH,
        s.schoolName,
        s.provinceId,
        s.districtId,
        s.schoolId,
        s.enrollmentMode,
        s.verifyStatus,
      ]
    );

    const [uRows] = await pool.query<RowDataPacket[]>(
      `SELECT id FROM users WHERE email = ? LIMIT 1`,
      [s.email]
    );
    if (uRows.length === 0) continue;
    const uid = Number(uRows[0].id);

    await pool.query(
      `INSERT IGNORE INTO student_profiles
         (user_id, grade_level, target_exam, xp_points, streak_days, last_study_date, avatar_json,
          arena_points, arena_wins, arena_matches, class_name, academic_rank_label, academic_rank_verified,
          achievements_json, bio, privacy_settings_json, focus_mode)
       VALUES (?, ?, ?, ?, ?, CURDATE(), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, FALSE)`,
      [
        uid,
        s.gradeLevel,
        s.targetExam,
        s.xpPoints,
        s.streakDays,
        JSON.stringify(s.avatar),
        s.arenaPoints,
        s.arenaWins,
        s.arenaMatches,
        s.className,
        s.rankLabel,
        s.rankVerified,
        JSON.stringify(s.achievements),
        s.bio,
        publicAllPrivacy,
      ]
    );

    if (freePlanRows.length > 0) {
      const [subCheck] = await pool.query<RowDataPacket[]>(
        `SELECT id FROM subscriptions WHERE user_id = ? LIMIT 1`,
        [uid]
      );
      if (subCheck.length === 0) {
        await pool.query(
          `INSERT INTO subscriptions (user_id, plan_id, status, started_at, expires_at)
           VALUES (?, ?, 'TRIAL', NOW(), DATE_ADD(NOW(), INTERVAL ? DAY))`,
          [uid, Number(freePlanRows[0].id), Number(freePlanRows[0].trial_days || 14)]
        );
      }
    }

    // Seed kết quả luyện đề mẫu để các bảng Học thuật toàn diện & Gương mặt Bứt phá có số liệu thực
    if (sampleExamIds.length > 0) {
      const [submCheck] = await pool.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS cnt FROM exam_submissions WHERE student_id = ?`,
        [uid]
      );
      if (Number(submCheck[0]?.cnt || 0) === 0) {
        for (let idx = 0; idx < s.examScores.length; idx += 1) {
          const exId = sampleExamIds[idx % sampleExamIds.length];
          const sc = s.examScores[idx];
          const daysBack = (s.examScores.length - idx) * 6;
          await pool.query(
            `INSERT INTO exam_submissions (exam_id, student_id, answers_json, score, total_correct, total_questions, submitted_at)
             VALUES (?, ?, '{}', ?, ?, 10, DATE_SUB(NOW(), INTERVAL ? DAY))`,
            [exId, uid, sc, Math.round(sc), daysBack]
          );
        }
      }
    }
  }
}
