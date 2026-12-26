SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- ============================================================================
-- KIOSTUDY PLATFORM - MySQL 8.0 Normalized Schema (27 Tables, 6 Clusters)
-- Standard: GDPT 2018 (Grades 6-12) | Engine: InnoDB | Charset: utf8mb4_unicode_ci
-- ============================================================================

DROP TABLE IF EXISTS student_kudos;
DROP TABLE IF EXISTS schools;
DROP TABLE IF EXISTS districts;
DROP TABLE IF EXISTS provinces;
DROP TABLE IF EXISTS combo_group_members;
DROP TABLE IF EXISTS combo_groups;
DROP TABLE IF EXISTS growth_journal_parent_digests;
DROP TABLE IF EXISTS growth_journal_weekly;
DROP TABLE IF EXISTS growth_journal_entries;
DROP TABLE IF EXISTS notifications;
DROP TABLE IF EXISTS system_feature_flags;
DROP TABLE IF EXISTS audit_logs;
DROP TABLE IF EXISTS parent_reports;
DROP TABLE IF EXISTS transactions;
DROP TABLE IF EXISTS subscriptions;
DROP TABLE IF EXISTS subscription_plans;
DROP TABLE IF EXISTS masked_messages;
DROP TABLE IF EXISTS reverse_proof_submissions;
DROP TABLE IF EXISTS tutoring_sessions;
DROP TABLE IF EXISTS contracts_3party;
DROP TABLE IF EXISTS mentor_profiles;
DROP TABLE IF EXISTS quiz_attempts;
DROP TABLE IF EXISTS quiz_arenas;
DROP TABLE IF EXISTS study_room_invites;
DROP TABLE IF EXISTS study_room_reports;
DROP TABLE IF EXISTS study_room_members;
DROP TABLE IF EXISTS study_rooms;
DROP TABLE IF EXISTS ai_scan_logs;
DROP TABLE IF EXISTS flashcard_decks;
DROP TABLE IF EXISTS ai_diagnoses;
DROP TABLE IF EXISTS exam_submissions;
DROP TABLE IF EXISTS question_media;
DROP TABLE IF EXISTS questions;
DROP TABLE IF EXISTS exams;
DROP TABLE IF EXISTS learning_resources;
DROP TABLE IF EXISTS subjects_grades;
DROP TABLE IF EXISTS student_avatar_inventory;
DROP TABLE IF EXISTS avatar_items;
DROP TABLE IF EXISTS student_profiles;
DROP TABLE IF EXISTS parent_student_links;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS roles;

-- ----------------------------------------------------------------------------
-- CỤM 1: Người dùng, RBAC, Liên kết PH-HS & Avatar Gen Z
-- ----------------------------------------------------------------------------

CREATE TABLE roles (
    id INT AUTO_INCREMENT PRIMARY KEY,
    code ENUM('STUDENT','PARENT','MENTOR','SCHOOL_ADMIN','SUPER_ADMIN') NOT NULL UNIQUE,
    name VARCHAR(100) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE provinces (
    id INT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(32) NOT NULL UNIQUE,
    name VARCHAR(120) NOT NULL,
    region ENUM('NORTH','CENTRAL','SOUTH') NOT NULL DEFAULT 'NORTH'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE districts (
    id INT AUTO_INCREMENT PRIMARY KEY,
    province_id INT NOT NULL,
    name VARCHAR(120) NOT NULL,
    UNIQUE KEY uq_province_district (province_id, name),
    CONSTRAINT fk_districts_province FOREIGN KEY (province_id) REFERENCES provinces(id)
        ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE schools (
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
        ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    role_id INT NOT NULL,
    full_name VARCHAR(150) NOT NULL,
    email VARCHAR(191) NOT NULL UNIQUE,
    canonical_email VARCHAR(255) NULL UNIQUE,
    email_verified BOOLEAN NOT NULL DEFAULT TRUE,
    avatar_url VARCHAR(500) NULL,
    auth_provider VARCHAR(30) NOT NULL DEFAULT 'LOCAL',
    phone_encrypted VARCHAR(255) NULL,
    password_hash VARCHAR(255) NULL,
    school_name VARCHAR(200) NULL,
    province_id INT NULL,
    district_id INT NULL,
    school_id INT NULL,
    enrollment_mode VARCHAR(20) NOT NULL DEFAULT 'INDEPENDENT',
    school_verify_status VARCHAR(20) NOT NULL DEFAULT 'UNVERIFIED',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_users_school_scope (school_id, enrollment_mode, school_verify_status),
    INDEX idx_users_province (province_id, enrollment_mode),
    CONSTRAINT fk_users_role FOREIGN KEY (role_id) REFERENCES roles(id)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_users_province FOREIGN KEY (province_id) REFERENCES provinces(id)
        ON UPDATE CASCADE ON DELETE SET NULL,
    CONSTRAINT fk_users_district FOREIGN KEY (district_id) REFERENCES districts(id)
        ON UPDATE CASCADE ON DELETE SET NULL,
    CONSTRAINT fk_users_school FOREIGN KEY (school_id) REFERENCES schools(id)
        ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE schools
    ADD CONSTRAINT fk_schools_creator FOREIGN KEY (created_by) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE SET NULL;

CREATE TABLE student_kudos (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE parent_student_links (
    id INT AUTO_INCREMENT PRIMARY KEY,
    parent_id INT NULL,
    student_id INT NOT NULL,
    invite_code VARCHAR(32) NOT NULL UNIQUE,
    relationship VARCHAR(60) NOT NULL DEFAULT 'Phụ huynh',
    status ENUM('PENDING','LINKED') NOT NULL DEFAULT 'PENDING',
    linked_at DATETIME NULL,
    CONSTRAINT fk_psl_parent FOREIGN KEY (parent_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE SET NULL,
    CONSTRAINT fk_psl_student FOREIGN KEY (student_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE student_profiles (
    user_id INT PRIMARY KEY,
    grade_level TINYINT NOT NULL,
    target_exam ENUM('MIDTERM','FINAL','GRADE10','THPTQG','HSG') NOT NULL DEFAULT 'FINAL',
    xp_points INT NOT NULL DEFAULT 0,
    streak_days INT NOT NULL DEFAULT 0,
    last_study_date DATE NULL,
    avatar_json JSON NULL,
    arena_points INT NOT NULL DEFAULT 0,
    arena_wins INT NOT NULL DEFAULT 0,
    arena_matches INT NOT NULL DEFAULT 0,
    class_name VARCHAR(32) NULL,
    academic_rank_label VARCHAR(60) NULL,
    academic_rank_verified BOOLEAN NOT NULL DEFAULT FALSE,
    achievements_json JSON NULL,
    bio VARCHAR(240) NULL,
    privacy_settings_json JSON NULL,
    focus_mode BOOLEAN NOT NULL DEFAULT FALSE,
    focus_mode_until DATETIME NULL,
    room_game_xp_date DATE NULL,
    room_game_xp_count TINYINT NOT NULL DEFAULT 0,
    INDEX idx_student_arena_points (arena_points DESC),
    CONSTRAINT chk_student_grade CHECK (grade_level BETWEEN 6 AND 12),
    CONSTRAINT fk_student_profiles_user FOREIGN KEY (user_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE avatar_items (
    id INT AUTO_INCREMENT PRIMARY KEY,
    slot ENUM('HAIR','FACE','OUTFIT','ACCESSORY','FRAME') NOT NULL,
    name VARCHAR(120) NOT NULL,
    svg_code TEXT NOT NULL,
    unlock_xp INT NOT NULL DEFAULT 0,
    is_premium BOOLEAN NOT NULL DEFAULT FALSE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE student_avatar_inventory (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- CỤM 2: Kho học liệu & Luyện thi GDPT 2018 lớp 6–12
-- ----------------------------------------------------------------------------

CREATE TABLE subjects_grades (
    id INT AUTO_INCREMENT PRIMARY KEY,
    grade_level TINYINT NOT NULL,
    subject_code VARCHAR(30) NOT NULL,
    subject_name VARCHAR(100) NOT NULL,
    curriculum_standard VARCHAR(30) NOT NULL DEFAULT 'GDPT_2018',
    CONSTRAINT chk_sg_grade CHECK (grade_level BETWEEN 6 AND 12),
    UNIQUE KEY uq_subjects_grades_code (grade_level, subject_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE learning_resources (
    id INT AUTO_INCREMENT PRIMARY KEY,
    subject_grade_id INT NOT NULL,
    title VARCHAR(255) NOT NULL,
    topic_tag VARCHAR(100) NULL,
    resource_type ENUM('LECTURE','SUMMARY','VIDEO') NOT NULL DEFAULT 'LECTURE',
    content_markdown MEDIUMTEXT NOT NULL,
    min_plan_tier ENUM('FREE','PLUS','PRO') NOT NULL DEFAULT 'FREE',
    is_verified BOOLEAN NOT NULL DEFAULT TRUE,
    approved_by INT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_lr_subject_grade FOREIGN KEY (subject_grade_id) REFERENCES subjects_grades(id)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_lr_approved_by FOREIGN KEY (approved_by) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE exams (
    id INT AUTO_INCREMENT PRIMARY KEY,
    subject_grade_id INT NOT NULL,
    title VARCHAR(255) NOT NULL,
    exam_category ENUM('MIDTERM','FINAL','GRADE10','THPTQG','HSG') NOT NULL,
    duration_minutes INT NOT NULL DEFAULT 45,
    min_plan_tier ENUM('FREE','PLUS','PRO') NOT NULL DEFAULT 'FREE',
    is_verified BOOLEAN NOT NULL DEFAULT TRUE,
    created_by INT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_exams_subject_grade FOREIGN KEY (subject_grade_id) REFERENCES subjects_grades(id)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_exams_created_by FOREIGN KEY (created_by) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE questions (
    id INT AUTO_INCREMENT PRIMARY KEY,
    exam_id INT NOT NULL,
    question_type ENUM('MCQ','TRUE_FALSE','SHORT_ANSWER') NOT NULL,
    content TEXT NOT NULL,
    options_json JSON NULL,
    correct_answer VARCHAR(255) NOT NULL,
    explanation TEXT NULL,
    skill_tag VARCHAR(100) NULL,
    CONSTRAINT fk_questions_exam FOREIGN KEY (exam_id) REFERENCES exams(id)
        ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE question_media (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE exam_submissions (
    id INT AUTO_INCREMENT PRIMARY KEY,
    exam_id INT NOT NULL,
    student_id INT NOT NULL,
    answers_json JSON NOT NULL,
    score DECIMAL(5,2) NOT NULL DEFAULT 0.00,
    total_correct INT NOT NULL DEFAULT 0,
    total_questions INT NOT NULL DEFAULT 0,
    proctor_mode VARCHAR(24) NOT NULL DEFAULT 'STANDARD',
    proctor_warnings_count TINYINT NOT NULL DEFAULT 0,
    tab_switch_count TINYINT NOT NULL DEFAULT 0,
    fullscreen_exit_count TINYINT NOT NULL DEFAULT 0,
    auto_submitted_by_proctor BOOLEAN NOT NULL DEFAULT FALSE,
    terminated_reason VARCHAR(180) NULL,
    proctor_events_json JSON NULL,
    submitted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_exam_sub_exam FOREIGN KEY (exam_id) REFERENCES exams(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_exam_sub_student FOREIGN KEY (student_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- CỤM 3: AI Chẩn đoán 3 dạng lỗi, Flashcard & Bằng chứng ngược
-- ----------------------------------------------------------------------------

CREATE TABLE ai_diagnoses (
    id INT AUTO_INCREMENT PRIMARY KEY,
    student_id INT NOT NULL,
    subject_grade_id INT NULL,
    source_type ENUM('IMAGE','TEXT','EXAM_ATTEMPT') NOT NULL,
    input_hash VARCHAR(64) NOT NULL,
    summary_text TEXT NOT NULL,
    concept_gap_pct TINYINT NOT NULL DEFAULT 0,
    operation_gap_pct TINYINT NOT NULL DEFAULT 0,
    comprehension_gap_pct TINYINT NOT NULL DEFAULT 0,
    root_cause TEXT NULL,
    recommended_topics_json JSON NULL,
    ai_provider_mode ENUM('GEMINI','FALLBACK') NOT NULL DEFAULT 'GEMINI',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_ai_diag_student FOREIGN KEY (student_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_ai_diag_subject FOREIGN KEY (subject_grade_id) REFERENCES subjects_grades(id)
        ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE flashcard_decks (
    id INT AUTO_INCREMENT PRIMARY KEY,
    student_id INT NOT NULL,
    diagnosis_id INT NULL,
    title VARCHAR(255) NOT NULL,
    cards_json JSON NOT NULL,
    minigame_json JSON NULL,
    mastery_pct TINYINT NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_flash_student FOREIGN KEY (student_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_flash_diagnosis FOREIGN KEY (diagnosis_id) REFERENCES ai_diagnoses(id)
        ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE ai_scan_logs (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- CỤM 4: Học nhóm Pomodoro, Matching 1:1 & Đấu trường Public Quiz
-- ----------------------------------------------------------------------------

CREATE TABLE study_rooms (
    id INT AUTO_INCREMENT PRIMARY KEY,
    host_id INT NOT NULL,
    subject_grade_id INT NULL,
    room_code VARCHAR(16) NOT NULL UNIQUE,
    title VARCHAR(200) NOT NULL,
    room_type ENUM('MATCH_1_1','GROUP_FRIENDS','CLUSTER_1_N') NOT NULL,
    visibility VARCHAR(24) NOT NULL DEFAULT 'PUBLIC',
    room_password_hash VARCHAR(255) NULL,
    pomodoro_work_min TINYINT NOT NULL DEFAULT 25,
    pomodoro_break_min TINYINT NOT NULL DEFAULT 5,
    max_members TINYINT NOT NULL DEFAULT 8,
    max_media_slots TINYINT NOT NULL DEFAULT 6,
    room_mode VARCHAR(24) NOT NULL DEFAULT 'STRICT_FOCUS',
    allow_camera BOOLEAN NOT NULL DEFAULT TRUE,
    allow_mic BOOLEAN NOT NULL DEFAULT TRUE,
    allow_anonymous BOOLEAN NOT NULL DEFAULT TRUE,
    auto_mute_in_focus BOOLEAN NOT NULL DEFAULT TRUE,
    allow_break_games BOOLEAN NOT NULL DEFAULT TRUE,
    is_locked BOOLEAN NOT NULL DEFAULT FALSE,
    require_host_approval BOOLEAN NOT NULL DEFAULT FALSE,
    invite_version INT NOT NULL DEFAULT 1,
    last_empty_at DATETIME NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    closed_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_study_rooms_status_visibility (status, visibility, created_at),
    INDEX idx_study_rooms_private_cleanup (visibility, status, last_empty_at),
    CONSTRAINT fk_sr_host FOREIGN KEY (host_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_sr_subject FOREIGN KEY (subject_grade_id) REFERENCES subjects_grades(id)
        ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE study_room_members (
    id INT AUTO_INCREMENT PRIMARY KEY,
    room_id INT NOT NULL,
    user_id INT NOT NULL,
    member_role VARCHAR(16) NOT NULL DEFAULT 'MEMBER',
    is_anonymous BOOLEAN NOT NULL DEFAULT FALSE,
    anonymous_alias VARCHAR(64) NULL,
    is_banned BOOLEAN NOT NULL DEFAULT FALSE,
    kicked_at DATETIME NULL,
    kicked_by INT NULL,
    ban_reason VARCHAR(200) NULL,
    checklist_json JSON NULL,
    peer_verified_count INT NOT NULL DEFAULT 0,
    focused_minutes INT NOT NULL DEFAULT 0,
    joined_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_srm_room_user (room_id, user_id),
    CONSTRAINT fk_srm_room FOREIGN KEY (room_id) REFERENCES study_rooms(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_srm_user FOREIGN KEY (user_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_srm_kicked_by FOREIGN KEY (kicked_by) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE study_room_reports (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE study_room_invites (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE quiz_arenas (
    id INT AUTO_INCREMENT PRIMARY KEY,
    exam_id INT NOT NULL,
    host_id INT NOT NULL,
    room_code VARCHAR(16) NOT NULL UNIQUE,
    title VARCHAR(200) NOT NULL,
    mode ENUM('QUIZIZZ_CLASSIC','BLOOKET_RACE') NOT NULL,
    match_format VARCHAR(20) NOT NULL DEFAULT 'FFA',
    team_a_name VARCHAR(80) NOT NULL DEFAULT 'Đội Xanh',
    team_b_name VARCHAR(80) NOT NULL DEFAULT 'Đội Đỏ',
    winner_team VARCHAR(16) NULL,
    team_a_score INT NOT NULL DEFAULT 0,
    team_b_score INT NOT NULL DEFAULT 0,
    is_ranked BOOLEAN NOT NULL DEFAULT TRUE,
    max_players TINYINT NOT NULL DEFAULT 30,
    inter_school_bonus_applied BOOLEAN NOT NULL DEFAULT FALSE,
    is_public BOOLEAN NOT NULL DEFAULT TRUE,
    status ENUM('WAITING','LIVE','FINISHED') NOT NULL DEFAULT 'WAITING',
    started_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_qa_format_status (match_format, status, created_at),
    CONSTRAINT fk_qa_exam FOREIGN KEY (exam_id) REFERENCES exams(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_qa_host FOREIGN KEY (host_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE quiz_attempts (
    id INT AUTO_INCREMENT PRIMARY KEY,
    arena_id INT NOT NULL,
    student_id INT NOT NULL,
    team_side VARCHAR(8) NULL,
    is_mvp BOOLEAN NOT NULL DEFAULT FALSE,
    accuracy_pct TINYINT NOT NULL DEFAULT 0,
    score INT NOT NULL DEFAULT 0,
    correct_count INT NOT NULL DEFAULT 0,
    max_streak INT NOT NULL DEFAULT 0,
    rank_position INT NOT NULL DEFAULT 0,
    xp_earned INT NOT NULL DEFAULT 0,
    completed_at DATETIME NULL,
    INDEX idx_qat_student_completed (student_id, completed_at),
    CONSTRAINT fk_qat_arena FOREIGN KEY (arena_id) REFERENCES quiz_arenas(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_qat_student FOREIGN KEY (student_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- CỤM 5: Cố vấn giáo viên 3 bước, Học thử, Hợp đồng 3 bên & An toàn
-- ----------------------------------------------------------------------------

CREATE TABLE mentor_profiles (
    user_id INT PRIMARY KEY,
    mentor_type ENUM('HSG','UNIVERSITY_STUDENT','TEACHER') NOT NULL,
    bio TEXT NULL,
    subjects_json JSON NULL,
    hourly_rate DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    verification_step TINYINT NOT NULL DEFAULT 0,
    verification_status ENUM('DRAFT','STEP1_ID_REVIEW','STEP2_CREDENTIAL','STEP3_FINAL_APPROVAL','VERIFIED_ACTIVE','REJECTED','SUSPENDED') NOT NULL DEFAULT 'DRAFT',
    id_card_doc_ref VARCHAR(255) NULL,
    credential_doc_ref VARCHAR(255) NULL,
    verified_by INT NULL,
    rating_avg DECIMAL(3,2) NOT NULL DEFAULT 5.00,
    wallet_balance DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    bonus_points INT NOT NULL DEFAULT 0,
    CONSTRAINT fk_mp_user FOREIGN KEY (user_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_mp_verified_by FOREIGN KEY (verified_by) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE contracts_3party (
    id INT AUTO_INCREMENT PRIMARY KEY,
    contract_code VARCHAR(32) NOT NULL UNIQUE,
    student_id INT NOT NULL,
    parent_id INT NOT NULL,
    mentor_id INT NOT NULL,
    subject_grade_id INT NULL,
    mode ENUM('ONE_ON_ONE','CLUSTER_1_N') NOT NULL DEFAULT 'ONE_ON_ONE',
    session_count TINYINT NOT NULL DEFAULT 4,
    price_per_session DECIMAL(12,2) NOT NULL,
    platform_fee_pct DECIMAL(5,2) NOT NULL DEFAULT 12.00,
    escrow_balance DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    trial_session_id INT NULL,
    parent_signed_at DATETIME NULL,
    student_signed_at DATETIME NULL,
    mentor_signed_at DATETIME NULL,
    status ENUM('DRAFT','PENDING_SIGN','ESCROW_PAID','IN_PROGRESS','COMPLETED','DISPUTED','CANCELLED') NOT NULL DEFAULT 'DRAFT',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_contract_sessions CHECK (session_count BETWEEN 1 AND 12),
    CONSTRAINT fk_c3p_student FOREIGN KEY (student_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_c3p_parent FOREIGN KEY (parent_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_c3p_mentor FOREIGN KEY (mentor_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_c3p_subject FOREIGN KEY (subject_grade_id) REFERENCES subjects_grades(id)
        ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE tutoring_sessions (
    id INT AUTO_INCREMENT PRIMARY KEY,
    contract_id INT NULL,
    student_id INT NOT NULL,
    mentor_id INT NOT NULL,
    diagnosis_id INT NULL,
    session_type ENUM('TRIAL','CONTRACT') NOT NULL DEFAULT 'TRIAL',
    scheduled_at DATETIME NOT NULL,
    location_mode ENUM('ONLINE_ROOM','SCHOOL_LIBRARY') NOT NULL DEFAULT 'ONLINE_ROOM',
    focus_gap_note TEXT NULL,
    mentor_feedback TEXT NULL,
    status ENUM('SCHEDULED','IN_SESSION','WAITING_REVERSE_PROOF','VERIFIED_DONE','CANCELLED') NOT NULL DEFAULT 'SCHEDULED',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_ts_contract FOREIGN KEY (contract_id) REFERENCES contracts_3party(id)
        ON UPDATE CASCADE ON DELETE SET NULL,
    CONSTRAINT fk_ts_student FOREIGN KEY (student_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_ts_mentor FOREIGN KEY (mentor_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_ts_diagnosis FOREIGN KEY (diagnosis_id) REFERENCES ai_diagnoses(id)
        ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE contracts_3party
    ADD CONSTRAINT fk_c3p_trial_session FOREIGN KEY (trial_session_id) REFERENCES tutoring_sessions(id)
    ON UPDATE CASCADE ON DELETE SET NULL;

CREATE TABLE reverse_proof_submissions (
    id INT AUTO_INCREMENT PRIMARY KEY,
    session_id INT NOT NULL UNIQUE,
    student_id INT NOT NULL,
    explanation_text TEXT NOT NULL,
    audio_transcript TEXT NULL,
    ai_mastery_score TINYINT NOT NULL DEFAULT 0,
    ai_feedback_json JSON NULL,
    mentor_approved BOOLEAN NOT NULL DEFAULT FALSE,
    submitted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_rps_session FOREIGN KEY (session_id) REFERENCES tutoring_sessions(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_rps_student FOREIGN KEY (student_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE masked_messages (
    id INT AUTO_INCREMENT PRIMARY KEY,
    channel_key VARCHAR(64) NOT NULL,
    sender_id INT NOT NULL,
    receiver_id INT NOT NULL,
    content_sanitized TEXT NOT NULL,
    blocked_pii BOOLEAN NOT NULL DEFAULT FALSE,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_mm_channel (channel_key),
    CONSTRAINT fk_mm_sender FOREIGN KEY (sender_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_mm_receiver FOREIGN KEY (receiver_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- CỤM 6: Gói cước Freemium, Giao dịch, Báo cáo Phụ huynh & Quản trị hệ thống
-- ----------------------------------------------------------------------------

CREATE TABLE subscription_plans (
    id INT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(50) NOT NULL UNIQUE,
    name VARCHAR(120) NOT NULL,
    monthly_price DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    daily_ai_limit INT NOT NULL DEFAULT 5,
    trial_days TINYINT NOT NULL DEFAULT 0,
    plan_group VARCHAR(20) NOT NULL DEFAULT 'INDIVIDUAL',
    effective_tier VARCHAR(20) NOT NULL DEFAULT 'FREE',
    max_seats INT NOT NULL DEFAULT 1,
    badge_text VARCHAR(120) NULL,
    features_json JSON NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE subscriptions (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    plan_id INT NOT NULL,
    status ENUM('TRIAL','ACTIVE','EXPIRED','CANCELLED') NOT NULL DEFAULT 'TRIAL',
    started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME NULL,
    CONSTRAINT fk_sub_user FOREIGN KEY (user_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_sub_plan FOREIGN KEY (plan_id) REFERENCES subscription_plans(id)
        ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE combo_groups (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE combo_group_members (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE upgrade_requests (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE transactions (
    id INT AUTO_INCREMENT PRIMARY KEY,
    tx_code VARCHAR(32) NOT NULL UNIQUE,
    user_id INT NOT NULL,
    related_contract_id INT NULL,
    tx_type ENUM('SUBSCRIPTION','ESCROW_DEPOSIT','PLATFORM_FEE','MENTOR_PAYOUT','MENTOR_BONUS','REFUND') NOT NULL,
    amount DECIMAL(12,2) NOT NULL,
    description TEXT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_tx_user FOREIGN KEY (user_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_tx_contract FOREIGN KEY (related_contract_id) REFERENCES contracts_3party(id)
        ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE parent_reports (
    id INT AUTO_INCREMENT PRIMARY KEY,
    parent_id INT NOT NULL,
    student_id INT NOT NULL,
    period_label VARCHAR(50) NOT NULL,
    study_minutes INT NOT NULL DEFAULT 0,
    avg_concept_gap TINYINT NOT NULL DEFAULT 0,
    avg_operation_gap TINYINT NOT NULL DEFAULT 0,
    avg_comprehension_gap TINYINT NOT NULL DEFAULT 0,
    reverse_proof_avg TINYINT NOT NULL DEFAULT 0,
    summary_note TEXT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_pr_parent FOREIGN KEY (parent_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_pr_student FOREIGN KEY (student_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE audit_logs (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NULL,
    action VARCHAR(80) NOT NULL,
    target_table VARCHAR(60) NOT NULL,
    target_id VARCHAR(64) NOT NULL,
    old_value JSON NULL,
    new_value JSON NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_audit_action (action, created_at),
    CONSTRAINT fk_al_user FOREIGN KEY (user_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE system_feature_flags (
    flag_key VARCHAR(64) PRIMARY KEY,
    is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    description VARCHAR(255) NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE notifications (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- CỤM 7: Nhật ký trưởng thành (Không gian phản tư riêng tư của Học sinh)
-- ----------------------------------------------------------------------------

CREATE TABLE growth_journal_entries (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE growth_journal_weekly (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE growth_journal_parent_digests (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =====================================================================
-- CỤM 8: MẠNG LƯỚI BẠN HỌC, CO-OP QUESTS, CHAT ĐÍNH KÈM & MENTOR AI COPILOT
-- =====================================================================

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =====================================================================
-- CỤM 9: XÁC THỰC EMAIL OTP (BREVO), KHÔI PHỤC MẬT KHẨU & GOOGLE OAUTH
-- =====================================================================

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
