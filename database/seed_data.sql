SET NAMES utf8mb4;

-- ============================================================================
-- KIOSTUDY PLATFORM - Seed Data (UTF-8, GDPT 2018, THPT Phan Huy Chú – Đống Đa)
-- Mật khẩu chung cho toàn bộ 6 tài khoản demo: 123456
-- Bcrypt hash (cost 10): $2a$10$HyLv78MlOXzzeeHlbarwL.k7a2xulZQuu2QP3GF9.S3Qv26rnAfw2
-- ============================================================================

-- 1. Roles (5 vai trò)
INSERT INTO roles (id, code, name) VALUES
(1, 'STUDENT', 'Học sinh'),
(2, 'PARENT', 'Phụ huynh'),
(3, 'MENTOR', 'Cố vấn / Gia sư'),
(4, 'SCHOOL_ADMIN', 'Ban chuyên môn trường'),
(5, 'SUPER_ADMIN', 'Quản trị hệ thống KIOSTUDY');

-- 2. Users (6 tài khoản demo)
INSERT INTO users (id, role_id, full_name, email, phone_encrypted, password_hash, school_name, is_active) VALUES
(1, 1, 'Đoàn Bảo Châu', 'hocsinh@kiostudy.vn', 'enc_v1_MDkxMjM0NTY3OA==', '$2a$10$HyLv78MlOXzzeeHlbarwL.k7a2xulZQuu2QP3GF9.S3Qv26rnAfw2', 'Lớp 10A5 – THPT Phan Huy Chú – Đống Đa', TRUE),
(2, 1, 'Lê Hồng Sơn', 'banhoc@kiostudy.vn', 'enc_v1_MDkxMjM0NTY3OQ==', '$2a$10$HyLv78MlOXzzeeHlbarwL.k7a2xulZQuu2QP3GF9.S3Qv26rnAfw2', 'Lớp 10A4 – THPT Phan Huy Chú – Đống Đa', TRUE),
(3, 2, 'Phụ huynh em Đoàn Bảo Châu', 'phuhuynh@kiostudy.vn', 'enc_v1_MDk4NzY1NDMyMQ==', '$2a$10$HyLv78MlOXzzeeHlbarwL.k7a2xulZQuu2QP3GF9.S3Qv26rnAfw2', 'THPT Phan Huy Chú – Đống Đa', TRUE),
(4, 3, 'Nguyễn Minh Khôi', 'covan@kiostudy.vn', 'enc_v1_MDkzMzQ0NTU2Ng==', '$2a$10$HyLv78MlOXzzeeHlbarwL.k7a2xulZQuu2QP3GF9.S3Qv26rnAfw2', 'ĐH Bách Khoa Hà Nội / Cựu HSG Toán', TRUE),
(5, 4, 'Ban chuyên môn THPT Phan Huy Chú – Đống Đa', 'truong@kiostudy.vn', 'enc_v1_MDI0MzUxMTIyMw==', '$2a$10$HyLv78MlOXzzeeHlbarwL.k7a2xulZQuu2QP3GF9.S3Qv26rnAfw2', 'THPT Phan Huy Chú – Đống Đa', TRUE),
(6, 5, 'Quản trị hệ thống KIOSTUDY', 'admin@kiostudy.vn', 'enc_v1_MDkwMDAwMDAwMQ==', '$2a$10$HyLv78MlOXzzeeHlbarwL.k7a2xulZQuu2QP3GF9.S3Qv26rnAfw2', 'KIOSTUDY Platform', TRUE);

-- 3. Parent-Student Links
INSERT INTO parent_student_links (id, parent_id, student_id, invite_code, relationship, status, linked_at) VALUES
(1, 3, 1, 'PH-CHAU10A5', 'Phụ huynh', 'LINKED', NOW()),
(2, NULL, 2, 'PH-SON10A4', 'Phụ huynh', 'PENDING', NULL);

-- 4. Student Profiles
INSERT INTO student_profiles (user_id, grade_level, target_exam, xp_points, streak_days, last_study_date, avatar_json) VALUES
(1, 10, 'FINAL', 1250, 7, CURDATE(), '{"hair":1,"face":3,"outfit":5,"accessory":7,"frame":10}'),
(2, 10, 'FINAL', 980, 5, CURDATE(), '{"hair":2,"face":4,"outfit":6,"accessory":8,"frame":11}');

-- 5. Avatar Gen Z Items (12 vật phẩm đủ 5 slot)
INSERT INTO avatar_items (id, slot, name, svg_code, unlock_xp, is_premium) VALUES
(1, 'HAIR', 'Tóc Layer Gen Z Năng Động', '<svg viewBox="0 0 64 64"><path d="M14 28 C14 14, 50 14, 50 28 C46 20, 18 20, 14 28 Z" fill="#1E293B"/></svg>', 0, FALSE),
(2, 'HAIR', 'Tóc Bob Cá Tính', '<svg viewBox="0 0 64 64"><path d="M12 30 C12 12, 52 12, 52 30 L48 42 L42 30 L22 30 L16 42 Z" fill="#312E81"/></svg>', 150, FALSE),
(3, 'FACE', 'Ánh Mắt Tự Tin', '<svg viewBox="0 0 64 64"><circle cx="24" cy="32" r="3" fill="#0F172A"/><circle cx="40" cy="32" r="3" fill="#0F172A"/><path d="M26 42 Q32 47 38 42" stroke="#0F172A" stroke-width="2.5" fill="none"/></svg>', 0, FALSE),
(4, 'FACE', 'Nụ Cười Rạng Rỡ', '<svg viewBox="0 0 64 64"><path d="M21 31 Q24 28 27 31" stroke="#0F172A" stroke-width="2.5" fill="none"/><path d="M37 31 Q40 28 43 31" stroke="#0F172A" stroke-width="2.5" fill="none"/><path d="M25 41 Q32 49 39 41 Z" fill="#FB7185"/></svg>', 200, FALSE),
(5, 'OUTFIT', 'Đồng Phục Phan Huy Chú', '<svg viewBox="0 0 64 64"><path d="M16 58 L22 44 L42 44 L48 58 Z" fill="#FFFFFF" stroke="#1D4ED8" stroke-width="2"/><polygon points="30,44 34,44 33,55 31,55" fill="#DC2626"/></svg>', 0, FALSE),
(6, 'OUTFIT', 'Hoodie KIOSTUDY Mint', '<svg viewBox="0 0 64 64"><path d="M14 58 L20 42 L44 42 L50 58 Z" fill="#10B981"/><path d="M26 42 Q32 48 38 42" stroke="#065F46" stroke-width="2" fill="none"/></svg>', 350, FALSE),
(7, 'ACCESSORY', 'Kính Cận Tri Thức', '<svg viewBox="0 0 64 64"><rect x="17" y="28" width="12" height="8" rx="2" fill="none" stroke="#0F172A" stroke-width="2"/><rect x="35" y="28" width="12" height="8" rx="2" fill="none" stroke="#0F172A" stroke-width="2"/><line x1="29" y1="32" x2="35" y2="32" stroke="#0F172A" stroke-width="2"/></svg>', 0, FALSE),
(8, 'ACCESSORY', 'Tai Nghe Pomodoro Lo-Fi', '<svg viewBox="0 0 64 64"><path d="M14 32 C14 14, 50 14, 50 32" stroke="#6366F1" stroke-width="3" fill="none"/><rect x="10" y="28" width="6" height="12" rx="3" fill="#4F46E5"/><rect x="48" y="28" width="6" height="12" rx="3" fill="#4F46E5"/></svg>', 500, FALSE),
(9, 'ACCESSORY', 'Huy Hiệu Thủ Khoa AI', '<svg viewBox="0 0 64 64"><polygon points="32,8 35,15 43,15 37,20 39,27 32,23 25,27 27,20 21,15 29,15" fill="#F59E0B"/></svg>', 1000, TRUE),
(10, 'FRAME', 'Khung Neon Tập Trung', '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="29" fill="none" stroke="#06B6D4" stroke-width="3"/></svg>', 0, FALSE),
(11, 'FRAME', 'Khung Chuỗi Streak 7 Ngày', '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="29" fill="none" stroke="#F97316" stroke-width="3" stroke-dasharray="6 3"/></svg>', 600, FALSE),
(12, 'FRAME', 'Khung Vàng Đấu Trường Quiz', '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="29" fill="none" stroke="#EAB308" stroke-width="4"/></svg>', 1500, TRUE);

-- 6. Subjects & Grades GDPT 2018 (Lớp 6–12)
INSERT INTO subjects_grades (id, grade_level, subject_code, subject_name, curriculum_standard) VALUES
(1, 6, 'TOAN', 'Toán học 6', 'GDPT_2018'),
(2, 6, 'NGU_VAN', 'Ngữ văn 6', 'GDPT_2018'),
(3, 6, 'TIENG_ANH', 'Tiếng Anh 6', 'GDPT_2018'),
(4, 6, 'KHTN', 'Khoa học tự nhiên 6', 'GDPT_2018'),
(5, 7, 'TOAN', 'Toán học 7', 'GDPT_2018'),
(6, 7, 'NGU_VAN', 'Ngữ văn 7', 'GDPT_2018'),
(7, 7, 'TIENG_ANH', 'Tiếng Anh 7', 'GDPT_2018'),
(8, 7, 'KHTN', 'Khoa học tự nhiên 7', 'GDPT_2018'),
(9, 8, 'TOAN', 'Toán học 8', 'GDPT_2018'),
(10, 8, 'NGU_VAN', 'Ngữ văn 8', 'GDPT_2018'),
(11, 8, 'TIENG_ANH', 'Tiếng Anh 8', 'GDPT_2018'),
(12, 8, 'KHTN', 'Khoa học tự nhiên 8', 'GDPT_2018'),
(13, 9, 'TOAN', 'Toán học 9', 'GDPT_2018'),
(14, 9, 'NGU_VAN', 'Ngữ văn 9', 'GDPT_2018'),
(15, 9, 'TIENG_ANH', 'Tiếng Anh 9', 'GDPT_2018'),
(16, 9, 'KHTN', 'Khoa học tự nhiên 9', 'GDPT_2018'),
(17, 10, 'TOAN', 'Toán học 10', 'GDPT_2018'),
(18, 10, 'NGU_VAN', 'Ngữ văn 10', 'GDPT_2018'),
(19, 10, 'TIENG_ANH', 'Tiếng Anh 10', 'GDPT_2018'),
(20, 10, 'VAT_LI', 'Vật lí 10', 'GDPT_2018'),
(21, 10, 'HOA_HOC', 'Hóa học 10', 'GDPT_2018'),
(22, 10, 'TIN_HOC', 'Tin học 10', 'GDPT_2018'),
(23, 11, 'TOAN', 'Toán học 11', 'GDPT_2018'),
(24, 11, 'NGU_VAN', 'Ngữ văn 11', 'GDPT_2018'),
(25, 11, 'TIENG_ANH', 'Tiếng Anh 11', 'GDPT_2018'),
(26, 11, 'VAT_LI', 'Vật lí 11', 'GDPT_2018'),
(27, 12, 'TOAN', 'Toán học 12', 'GDPT_2018'),
(28, 12, 'NGU_VAN', 'Ngữ văn 12', 'GDPT_2018'),
(29, 12, 'TIENG_ANH', 'Tiếng Anh 12', 'GDPT_2018'),
(30, 12, 'VAT_LI', 'Vật lí 12', 'GDPT_2018');

-- 7. Learning Resources (6 bài giảng mẫu GDPT 2018)
INSERT INTO learning_resources (id, subject_grade_id, title, topic_tag, resource_type, content_markdown, min_plan_tier, is_verified, approved_by) VALUES
(1, 17, 'Hàm số bậc hai y = ax^2 + bx + c và đồ thị Parabol', 'Hàm số & Đồ thị', 'LECTURE',
'# Hàm số bậc hai (GDPT 2018 - Toán 10)\n\n## 1. Dạng tổng quát\nHàm số bậc hai có dạng $y = ax^2 + bx + c$ với $a \\neq 0$.\n\n## 2. Tọa độ đỉnh và trục đối xứng\n- Tọa độ đỉnh $I\\left(-\\frac{b}{2a}; -\\frac{\\Delta}{4a}\\right)$ với $\\Delta = b^2 - 4ac$.\n- Trục đối xứng là đường thẳng $x = -\\frac{b}{2a}$.\n\n## 3. Lỗi thường gặp\nHọc sinh hay nhầm dấu hoành độ đỉnh khi $b < 0$ hoặc quên điều kiện $a \\neq 0$ khi biện luận.',
'FREE', TRUE, 5),

(2, 19, 'Unit 1: Family Life – Phân biệt Present Simple và Present Continuous', 'Ngữ pháp Unit 1', 'SUMMARY',
'# Unit 1: Family Life (Global Success 10)\n\n## 1. Thì Hiện tại đơn (Present Simple)\n- Diễn tả thói quen hàng ngày, việc nhà lặp đi lặp lại (*do the laundry, wash the dishes, put out the rubbish*).\n- Dấu hiệu: *usually, always, every day, once a week*.\n\n## 2. Thì Hiện tại tiếp diễn (Present Continuous)\n- Diễn tả hành động đang xảy ra ngay tại thời điểm nói hoặc kế hoạch sắp tới.\n- Lưu ý: Không chia tiếp diễn với động từ chỉ trạng thái (*know, believe, belong, like*).',
'FREE', TRUE, 5),

(3, 18, 'Đọc hiểu văn bản nghị luận xã hội & phân tích biện pháp tu từ', 'Đọc hiểu GDPT 2018', 'LECTURE',
'# Kỹ năng đọc hiểu văn bản (Ngữ văn 10 - GDPT 2018)\n\n## 1. Nhận diện thể loại và phương thức biểu đạt\nXác định luận đề, luận điểm chính và hệ thống lí lẽ, bằng chứng.\n\n## 2. Quy trình 3 bước trả lời câu hỏi hiệu quả tu từ\n1. Gọi tên chính xác biện pháp tu từ và chỉ rõ từ ngữ biểu đạt.\n2. Phân tích tác dụng gợi hình, gợi cảm.\n3. Khái quát thông điệp tư tưởng tác giả gửi gắm.',
'FREE', TRUE, 5),

(4, 27, 'Khảo sát sự biến thiên và cực trị hàm số ôn thi THPT Quốc gia', 'Ứng dụng đạo hàm', 'LECTURE',
'# Khảo sát hàm số (Toán 12 - Định hướng THPTQG)\n\n## 1. Điều kiện cần và đủ để hàm số đạt cực trị\n- $f''(x_0) = 0$ hoặc không xác định tại $x_0$.\n- $f''(x)$ đổi dấu khi đi qua $x_0$.\n\n## 2. Tiệm cận đứng và tiệm cận ngang\nKiểm tra giới hạn tại vô cực và các điểm làm mẫu thức bằng 0 nhưng tử thức khác 0.',
'PLUS', TRUE, 5),

(5, 20, 'Chuyển động thẳng biến đổi đều và ý nghĩa đồ thị (v - t)', 'Động học', 'VIDEO',
'# Vật lí 10 – Chuyển động thẳng biến đổi đều\n\n- Gia tốc: $a = \\frac{v - v_0}{\\Delta t}$ (m/s^2).\n- Công thức vận tốc: $v = v_0 + a t$.\n- Độ dịch chuyển: $d = v_0 t + \\frac{1}{2} a t^2$.\n- Diện tích hình phẳng giới hạn dưới đồ thị $(v - t)$ chính bằng độ dịch chuyển.',
'FREE', TRUE, 5),

(6, 13, 'Hệ hai phương trình bậc nhất hai ẩn và bài toán lập hệ ôn vào 10', 'Ôn thi vào 10', 'SUMMARY',
'# Toán 9 – Giải bài toán bằng cách lập hệ phương trình\n\n## Các bước giải chuẩn\n1. Đặt ẩn và nêu điều kiện thích hợp cho ẩn (đơn vị rõ ràng).\n2. Biểu diễn các đại lượng chưa biết theo ẩn.\n3. Lập hệ phương trình và giải bằng phương pháp thế hoặc cộng đại số.\n4. Kiểm tra điều kiện và kết luận.',
'FREE', TRUE, 5),

(7, 21, 'Cấu tạo nguyên tử & Cấu hình electron (Hóa học 10 – GDPT 2018)', 'Cấu tạo nguyên tử', 'LECTURE',
'# Cấu tạo nguyên tử & Lớp vỏ electron (Hóa học 10)\n\n## 1. Các hạt cơ bản\n- Hạt nhân gồm **proton** ($p$, điện tích $+1$) và **neutron** ($n$, không mang điện).\n- Lớp vỏ gồm các **electron** ($e$, điện tích $-1$). Trong nguyên tử trung hòa: $Z = p = e$.\n- Số khối: $A = Z + N$.\n\n## 2. Nguyên lí phân bố electron\n- Phân lớp $s$ tối đa $2e$, phân lớp $p$ tối đa $6e$, phân lớp $d$ tối đa $10e$.\n- Ví dụ cấu hình của $\\text{Na}$ ($Z = 11$): $1s^2 2s^2 2p^6 3s^1$ (có $1e$ lớp ngoài cùng $\\Rightarrow$ kim loại).',
'FREE', TRUE, 5),

(8, 1, 'Phân số tối giản và quy tắc cộng, trừ phân số (Toán 6 – GDPT 2018)', 'Số học lớp 6', 'SUMMARY',
'# Ôn tập Phân số (Toán 6 – GDPT 2018)\n\n## 1. Tính chất cơ bản\n$$\\frac{a}{b} = \\frac{a \\cdot m}{b \\cdot m} \\quad (m \\neq 0)$$\n\n## 2. Quy tắc cộng hai phân số khác mẫu\n1. Quy đồng mẫu số dương (ưu tiên chọn $\\text{BCNN}$ của các mẫu).\n2. Cộng các tử số và giữ nguyên mẫu chung.\n3. Rút gọn kết quả về phân số tối giản.',
'FREE', TRUE, 5);

-- 8. Exams (7 bộ đề luyện thi chuẩn GDPT 2018 trải từ lớp 6 đến lớp 12)
INSERT INTO exams (id, subject_grade_id, title, exam_category, duration_minutes, min_plan_tier, is_verified, created_by) VALUES
(1, 17, 'Đề kiểm tra giữa kỳ Toán 10 – Hàm số & Parabol', 'MIDTERM', 45, 'FREE', TRUE, 5),
(2, 19, 'Đề luyện tập Tiếng Anh 10 – Unit 1: Family Life', 'MIDTERM', 30, 'FREE', TRUE, 5),
(3, 18, 'Đề đọc hiểu Ngữ văn 10 – Văn bản nghị luận & thơ GDPT 2018', 'FINAL', 45, 'FREE', TRUE, 5),
(4, 27, 'Đề tổng ôn Toán 12 – Ứng dụng đạo hàm & Tích phân (Chuẩn THPTQG)', 'THPTQG', 60, 'FREE', TRUE, 5),
(5, 20, 'Đề kiểm tra Vật lí 10 – Chuyển động thẳng biến đổi đều', 'MIDTERM', 35, 'FREE', TRUE, 5),
(6, 21, 'Đề kiểm tra Hóa học 10 – Cấu tạo nguyên tử & Bảng tuần hoàn', 'MIDTERM', 35, 'FREE', TRUE, 5),
(7, 1, 'Đề luyện tập Toán 6 – Phân số & Số nguyên (GDPT 2018)', 'FINAL', 30, 'FREE', TRUE, 5);

-- 9. Questions (Mỗi đề 6–7 câu đủ dạng MCQ, TRUE_FALSE, SHORT_ANSWER)
-- Exam 1: Toán 10 (7 câu)
INSERT INTO questions (exam_id, question_type, content, options_json, correct_answer, explanation, skill_tag) VALUES
(1, 'MCQ', 'Tập xác định của hàm số y = 1 / (x - 3) là tập nào sau đây?', '["R \\\\ {3}", "R \\\\ {-3}", "(3; +∞)", "R"]', 'R \\ {3}', 'Mẫu thức x - 3 phải khác 0 nên x ≠ 3.', 'Tập xác định hàm số'),
(1, 'MCQ', 'Trục đối xứng của parabol y = 2x^2 - 8x + 5 là đường thẳng nào?', '["x = 2", "x = -2", "x = 4", "x = -4"]', 'x = 2', 'Trục đối xứng x = -b / (2a) = -(-8)/(2*2) = 2.', 'Đỉnh và trục đối xứng Parabol'),
(1, 'MCQ', 'Hàm số bậc hai y = -x^2 + 4x - 1 đồng biến trên khoảng nào?', '["(-∞; 2)", "(2; +∞)", "(-∞; 4)", "(4; +∞)"]', '(-∞; 2)', 'Do a = -1 < 0 và hoành độ đỉnh x_I = 2 nên hàm đồng biến trên (-∞; 2).', 'Tính đơn điệu hàm bậc hai'),
(1, 'TRUE_FALSE', 'Khẳng định: Đồ thị hàm số y = x^2 - 2x + 3 luôn nằm phía trên trục hoành (y > 0 với mọi x thuộc R).', '["ĐÚNG", "SAI"]', 'ĐÚNG', 'Ta có y = (x - 1)^2 + 2 >= 2 > 0 với mọi x thuộc R.', 'Dấu tam thức bậc hai'),
(1, 'TRUE_FALSE', 'Khẳng định: Hàm số y = 3x - 7 là hàm số nghịch biến trên tập số thực R.', '["ĐÚNG", "SAI"]', 'SAI', 'Hệ số góc a = 3 > 0 nên hàm số đồng biến trên R.', 'Hàm số bậc nhất'),
(1, 'SHORT_ANSWER', 'Tìm giá trị nhỏ nhất của hàm số y = x^2 - 6x + 14.', NULL, '5', 'y = (x - 3)^2 + 5 >= 5, đạt được khi x = 3.', 'Giá trị lớn nhất - nhỏ nhất'),
(1, 'SHORT_ANSWER', 'Parabol y = x^2 + bx + c đi qua điểm A(0; 2) và có đỉnh tại x = 1. Tính giá trị của b + c.', NULL, '0', 'Qua A(0;2) suy ra c = 2; đỉnh x = -b/2 = 1 suy ra b = -2, nên b + c = 0.', 'Xác định công thức Parabol');

-- Exam 2: Tiếng Anh 10 Unit 1 (6 câu)
INSERT INTO questions (exam_id, question_type, content, options_json, correct_answer, explanation, skill_tag) VALUES
(2, 'MCQ', 'My mother usually ______ the heavy lifting in my family? No, my father does it.', '["does", "is doing", "did", "will do"]', 'does', 'Trạng từ usually chỉ thói quen ở hiện tại, chia thì Hiện tại đơn.', 'Present Simple'),
(2, 'MCQ', 'Look! Minh ______ the rubbish out right now.', '["is putting", "puts", "put", "has put"]', 'is putting', 'Dấu hiệu Look! và right now diễn tả hành động đang diễn ra.', 'Present Continuous'),
(2, 'MCQ', 'Sharing housework helps family members strengthen their ______.', '["bonds", "groceries", "breadwinners", "routines"]', 'bonds', 'Strengthen family bonds: thắt chặt tình cảm gia đình.', 'Vocabulary Unit 1'),
(2, 'TRUE_FALSE', 'Câu sau đúng ngữ pháp tiếng Anh: "She is knowing the answer to this math problem."', '["ĐÚNG", "SAI"]', 'SAI', 'Động từ trạng thái know không dùng ở thì tiếp diễn; phải viết là "She knows...".', 'Stative Verbs'),
(2, 'TRUE_FALSE', 'Cụm từ "breadwinner" dùng để chỉ người trụ cột kiếm tiền nuôi sống gia đình.', '["ĐÚNG", "SAI"]', 'ĐÚNG', 'Breadwinner là danh từ chỉ người trụ cột tài chính trong gia đình.', 'Vocabulary Unit 1'),
(2, 'SHORT_ANSWER', 'Chia đúng dạng động từ trong ngoặc: "I can''t go out now because I (prepare) ______ dinner with my sister."', NULL, 'am preparing', 'Có trạng từ now và ngữ cảnh đang xảy ra tại thời điểm nói nên dùng am preparing.', 'Present Continuous');

-- Exam 3: Ngữ văn 10 Đọc hiểu (6 câu)
INSERT INTO questions (exam_id, question_type, content, options_json, correct_answer, explanation, skill_tag) VALUES
(3, 'MCQ', 'Yếu tố nào giữ vai trò cốt lõi để thuyết phục người đọc trong văn bản nghị luận?', '["Hệ thống luận điểm, lí lẽ và bằng chứng xác thực", "Chỉ kể lại cảm xúc cá nhân", "Sử dụng nhiều từ địa phương", "Chỉ liệt kê số liệu rời rạc"]', 'Hệ thống luận điểm, lí lẽ và bằng chứng xác thực', 'Văn bản nghị luận thuyết phục bằng luận điểm rõ ràng, lí lẽ chặt chẽ và bằng chứng tin cậy.', 'Đặc trưng văn nghị luận'),
(3, 'MCQ', 'Trong câu: "Thời gian như dòng sông lặng lẽ trôi đi không bao giờ trở lại", tác giả sử dụng biện pháp tu từ nào?', '["So sánh", "Hoán dụ", "Nói giảm nói tránh", "Đảo ngữ"]', 'So sánh', 'Sử dụng từ so sánh "như" đối chiếu thời gian với dòng sông.', 'Biện pháp tu từ'),
(3, 'TRUE_FALSE', 'Khẳng định: Khi phân tích một đoạn thơ theo chương trình GDPT 2018, người học cần chú ý cả chủ thể trữ tình, vần nhịp và hình ảnh biểu tượng.', '["ĐÚNG", "SAI"]', 'ĐÚNG', 'Chương trình GDPT 2018 nhấn mạnh đọc hiểu đặc trưng thể loại thơ trữ tình.', 'Đọc hiểu thơ'),
(3, 'TRUE_FALSE', 'Khẳng định: Bằng chứng trong bài nghị luận xã hội có thể bịa đặt miễn là câu văn nghe hấp dẫn.', '["ĐÚNG", "SAI"]', 'SAI', 'Bằng chứng phải trung thực, chính xác và tiêu biểu.', 'Kỹ năng viết nghị luận'),
(3, 'SHORT_ANSWER', 'Điền từ còn thiếu để hoàn thành khái niệm: "______ là ý kiến thể hiện tư tưởng, quan điểm chính của toàn bài nghị luận."', NULL, 'Luận đề', 'Luận đề là vấn đề trung tâm bao trùm toàn bộ văn bản nghị luận.', 'Thuật ngữ văn học'),
(3, 'SHORT_ANSWER', 'Nêu tên một phương thức biểu đạt chính thường dùng để trình bày quan điểm đúng - sai về một vấn đề đời sống.', NULL, 'Nghị luận', 'Phương thức biểu đạt chính của văn bản bàn luận quan điểm là Nghị luận.', 'Phương thức biểu đạt');

-- Exam 4: Toán 12 THPTQG (7 câu)
INSERT INTO questions (exam_id, question_type, content, options_json, correct_answer, explanation, skill_tag) VALUES
(4, 'MCQ', 'Cho hàm số y = x^3 - 3x + 2. Số điểm cực trị của hàm số là bao nhiêu?', '["2", "1", "0", "3"]', '2', 'y'' = 3x^2 - 3 = 0 có 2 nghiệm phân biệt x = ±1 và y'' đổi dấu qua cả 2 nghiệm.', 'Cực trị hàm số'),
(4, 'MCQ', 'Tiệm cận ngang của đồ thị hàm số y = (2x - 1) / (x + 3) là đường thẳng nào?', '["y = 2", "y = -3", "x = -3", "y = 1/3"]', 'y = 2', 'lim khi x -> ±∞ của (2x - 1)/(x + 3) bằng 2.', 'Đường tiệm cận'),
(4, 'MCQ', 'Họ nguyên hàm của hàm số f(x) = 3x^2 + cos(x) là biểu thức nào?', '["x^3 + sin(x) + C", "x^3 - sin(x) + C", "6x + sin(x) + C", "x^3 + cos(x) + C"]', 'x^3 + sin(x) + C', 'Nguyên hàm của 3x^2 là x^3 và nguyên hàm của cos(x) là sin(x).', 'Nguyên hàm cơ bản'),
(4, 'TRUE_FALSE', 'Khẳng định: Nếu f''(x) > 0 với mọi x thuộc (a; b) thì hàm số f(x) đồng biến trên khoảng (a; b).', '["ĐÚNG", "SAI"]', 'ĐÚNG', 'Theo định lý liên hệ giữa dấu đạo hàm và tính đơn điệu.', 'Tính đơn điệu'),
(4, 'TRUE_FALSE', 'Khẳng định: Tại điểm x0 mà f''(x0) = 0, hàm số chắc chắn đạt cực đại hoặc cực tiểu.', '["ĐÚNG", "SAI"]', 'SAI', 'Ví dụ f(x) = x^3 có f''(0) = 0 nhưng không đạt cực trị tại x = 0.', 'Điều kiện đủ cực trị'),
(4, 'SHORT_ANSWER', 'Tính tích phân xác định từ 0 đến 2 của hàm số f(x) = 2x + 1.', NULL, '6', 'Nguyên hàm là x^2 + x; thế cận từ 0 đến 2 ta được (4 + 2) - 0 = 6.', 'Tích phân xác định'),
(4, 'SHORT_ANSWER', 'Tìm giá trị cực đại của hàm số $y = -x^3 + 3x + 4$.', NULL, '6', 'Ta có $y'' = -3x^2 + 3 = 0 \\Rightarrow x = \\pm 1$. Lập bảng biến thiên thấy hàm đạt cực đại tại $x = 1$, suy ra $y_{\\text{CĐ}} = -1 + 3 + 4 = 6$.', 'Giá trị cực đại');

-- Exam 5: Vật lí 10 – Động học (6 câu đủ 3 dạng)
INSERT INTO questions (exam_id, question_type, content, options_json, correct_answer, explanation, skill_tag) VALUES
(5, 'MCQ', 'Công thức tính vận tốc tức thời của chuyển động thẳng biến đổi đều là gì?', '["$v = v_0 + a t$", "$v = v_0 + \\\\frac{1}{2}at^2$", "$v = \\\\frac{d}{t}$", "$v = v_0 - at^2$"]', '$v = v_0 + a t$', 'Trong chuyển động thẳng biến đổi đều, vận tốc biến thiên bậc nhất theo thời gian: $v = v_0 + at$.', 'Công thức vận tốc'),
(5, 'MCQ', 'Một xe máy bắt đầu chuyển động nhanh dần đều từ trạng thái nghỉ ($v_0 = 0$) với gia tốc $a = 2\\text{ m/s}^2$. Sau $t = 5\\text{ s}$, vận tốc của xe là:', '["$10\\text{ m/s}$", "$5\\text{ m/s}$", "$25\\text{ m/s}$", "$2,5\\text{ m/s}$"]', '$10\\text{ m/s}$', 'Áp dụng $v = v_0 + at = 0 + 2 \\cdot 5 = 10\\text{ m/s}$.', 'Tính vận tốc'),
(5, 'TRUE_FALSE', 'Khẳng định: Trong chuyển động thẳng chậm dần đều, vectơ gia tốc $\\vec{a}$ cùng chiều với vectơ vận tốc $\\vec{v}$.', '["ĐÚNG", "SAI"]', 'SAI', 'Chuyển động chậm dần đều có $a \\cdot v < 0$, tức $\\vec{a}$ ngược chiều với $\\vec{v}$.', 'Dấu gia tốc'),
(5, 'TRUE_FALSE', 'Khẳng định: Diện tích hình phẳng giới hạn bởi đồ thị $(v - t)$ và trục thời gian bằng độ dịch chuyển của vật.', '["ĐÚNG", "SAI"]', 'ĐÚNG', 'Theo ý nghĩa hình học của đồ thị vận tốc – thời gian trong chương trình Vật lí 10.', 'Đồ thị (v - t)'),
(5, 'SHORT_ANSWER', 'Một ô tô khởi hành từ trạng thái nghỉ với gia tốc $a = 2\\text{ m/s}^2$. Tính quãng đường (mét) ô tô đi được sau $4\\text{ s}$.', NULL, '16', 'Áp dụng $d = v_0 t + \\frac{1}{2}at^2 = 0 + \\frac{1}{2} \\cdot 2 \\cdot 4^2 = 16\\text{ m}$.', 'Độ dịch chuyển'),
(5, 'SHORT_ANSWER', 'Một vật đang chuyển động với vận tốc $12\\text{ m/s}$ thì hãm phanh chậm dần đều và dừng lại sau $6\\text{ s}$. Tính độ lớn gia tốc (m/s²).', NULL, '2', 'Ta có $a = \\frac{v - v_0}{\\Delta t} = \\frac{0 - 12}{6} = -2\\text{ m/s}^2 \\Rightarrow |a| = 2\\text{ m/s}^2$.', 'Tính gia tốc');

-- Exam 6: Hóa học 10 – Cấu tạo nguyên tử (6 câu đủ 3 dạng)
INSERT INTO questions (exam_id, question_type, content, options_json, correct_answer, explanation, skill_tag) VALUES
(6, 'MCQ', 'Nguyên tử $\\text{Na}$ có số hiệu nguyên tử $Z = 11$ và số khối $A = 23$. Số hạt neutron trong hạt nhân $\\text{Na}$ là:', '["12", "11", "23", "34"]', '12', 'Áp dụng $N = A - Z = 23 - 11 = 12$ hạt neutron.', 'Thành phần nguyên tử'),
(6, 'MCQ', 'Phân lớp $p$ chứa tối đa bao nhiêu electron?', '["6", "2", "10", "14"]', '6', 'Phân lớp $p$ có 3 orbital nguyên tử (AO), mỗi AO chứa tối đa 2 electron nên chứa tối đa $3 \\cdot 2 = 6e$.', 'Phân lớp electron'),
(6, 'TRUE_FALSE', 'Khẳng định: Trong nguyên tử trung hòa về điện, số hạt proton luôn bằng số hạt electron ($p = e$).', '["ĐÚNG", "SAI"]', 'ĐÚNG', 'Điện tích dương của hạt nhân cân bằng với điện tích âm của lớp vỏ electron.', 'Trung hòa điện'),
(6, 'TRUE_FALSE', 'Khẳng định: Nguyên tử có $1, 2, 3$ electron ở lớp ngoài cùng thường có tính phi kim mạnh.', '["ĐÚNG", "SAI"]', 'SAI', 'Nguyên tử có $1, 2, 3e$ lớp ngoài cùng thường là **kim loại** (trừ $\\text{H}, \\text{He}, \\text{B}$).', 'Tính chất nguyên tố'),
(6, 'SHORT_ANSWER', 'Nguyên tử Oxygen ($Z = 8$) có bao nhiêu electron ở lớp ngoài cùng?', NULL, '6', 'Cấu hình electron của $\\text{O}$ ($Z = 8$): $1s^2 2s^2 2p^4$. Lớp ngoài cùng ($n=2$) có $2 + 4 = 6e$.', 'Cấu hình electron'),
(6, 'SHORT_ANSWER', 'Nguyên tử $\\text{Al}$ có $Z = 13, N = 14$. Tính số khối $A$ của nguyên tử này.', NULL, '27', 'Số khối $A = Z + N = 13 + 14 = 27$.', 'Số khối');

-- Exam 7: Toán 6 – Phân số & Số nguyên (6 câu đủ 3 dạng)
INSERT INTO questions (exam_id, question_type, content, options_json, correct_answer, explanation, skill_tag) VALUES
(7, 'MCQ', 'Kết quả rút gọn phân số $\\frac{18}{24}$ về phân số tối giản là:', '["$\\\\frac{3}{4}$", "$\\\\frac{6}{8}$", "$\\\\frac{9}{12}$", "$\\\\frac{2}{3}$"]', '$\\frac{3}{4}$', 'Chia cả tử và mẫu cho $\\text{ƯCLN}(18, 24) = 6$, ta được $\\frac{18:6}{24:6} = \\frac{3}{4}$.', 'Rút gọn phân số'),
(7, 'MCQ', 'Tính tổng $\\frac{1}{3} + \\frac{1}{6}$ bằng bao nhiêu?', '["$\\\\frac{1}{2}$", "$\\\\frac{2}{9}$", "$\\\\frac{1}{9}$", "$\\\\frac{2}{3}$"]', '$\\frac{1}{2}$', 'Quy đồng mẫu chung $6$: $\\frac{2}{6} + \\frac{1}{6} = \\frac{3}{6} = \\frac{1}{2}$.', 'Cộng phân số'),
(7, 'TRUE_FALSE', 'Khẳng định: Tích của hai số nguyên âm luôn là một số nguyên dương.', '["ĐÚNG", "SAI"]', 'ĐÚNG', 'Quy tắc nhân hai số nguyên cùng dấu: $(-a) \\cdot (-b) = a \\cdot b > 0$.', 'Phép nhân số nguyên'),
(7, 'TRUE_FALSE', 'Khẳng định: Phân số $\\frac{5}{15}$ đã là phân số tối giản.', '["ĐÚNG", "SAI"]', 'SAI', 'Vì $\\text{ƯCLN}(5, 15) = 5 > 1$, rút gọn được thành $\\frac{1}{3}$.', 'Rút gọn phân số'),
(7, 'SHORT_ANSWER', 'Tính giá trị biểu thức $(-12) + 20$.', NULL, '8', 'Hai số nguyên khác dấu: $20 - 12 = 8$.', 'Cộng số nguyên'),
(7, 'SHORT_ANSWER', 'Tìm số nguyên $x$ biết $\\frac{x}{4} = \\frac{3}{2}$.', NULL, '6', 'Theo tính chất hai phân số bằng nhau: $2x = 4 \\cdot 3 = 12 \\Rightarrow x = 6$.', 'Phân số bằng nhau');

-- 10. Exam Submission Sample
INSERT INTO exam_submissions (id, exam_id, student_id, answers_json, score, total_correct, total_questions, submitted_at) VALUES
(1, 1, 1, '{"1":"R \\\\ {3}","2":"x = 2","3":"(-∞; 2)","4":"ĐÚNG","5":"ĐÚNG","6":"5","7":"2"}', 7.14, 5, 7, NOW());

-- 11. AI Diagnosis (3 dạng lỗi) & Flashcard Deck
INSERT INTO ai_diagnoses (id, student_id, subject_grade_id, source_type, input_hash, summary_text, concept_gap_pct, operation_gap_pct, comprehension_gap_pct, root_cause, recommended_topics_json, ai_provider_mode) VALUES
(1, 1, 17, 'EXAM_ATTEMPT', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
'Chẩn đoán từ bài kiểm tra Hàm số Toán 10: Em nắm chắc phần tập xác định và nhận diện parabol, nhưng cần củng cố dấu hệ số góc hàm bậc nhất và thao tác giải hệ tìm tham số b, c.',
45, 35, 20,
'Nhầm lẫn điều kiện nghịch biến khi hệ số góc a > 0 (45% lỗ hổng khái niệm) và sai dấu khi thay tọa độ đỉnh x = -b/(2a) (35% lỗi thao tác biến đổi).',
'["Hàm số bậc nhất y = ax + b","Tìm tham số Parabol qua điểm và đỉnh","Biến đổi bình phương hoàn chỉnh"]',
'GEMINI');

INSERT INTO flashcard_decks (id, student_id, diagnosis_id, title, cards_json, minigame_json, mastery_pct) VALUES
(1, 1, 1, 'Bộ thẻ khắc phục lỗ hổng Hàm số & Parabol 10',
'[{"front":"Điều kiện để y = ax + b đồng biến trên R?","back":"Hệ số góc a > 0"},{"front":"Công thức hoành độ đỉnh Parabol y = ax^2 + bx + c?","back":"x_I = -b / (2a)"},{"front":"Cách tìm giá trị nhỏ nhất của x^2 - 6x + 14?","back":"Tách thành (x - 3)^2 + 5 >= 5"}]',
'{"type":"MATCH_PAIRS","pairs":[{"q":"a > 0 (bậc nhất)","a":"Đồng biến"},{"q":"x_I Parabol","a":"-b / (2a)"}]}',
72);

-- 12. Study Rooms & Quiz Arenas
INSERT INTO study_rooms (id, host_id, subject_grade_id, room_code, title, room_type, pomodoro_work_min, pomodoro_break_min, max_members, status) VALUES
(1, 1, 17, 'PHC-10A5', 'Pomodoro Ôn Toán 10 – THPT Phan Huy Chú', 'MATCH_1_1', 25, 5, 2, 'ACTIVE');

INSERT INTO study_room_members (id, room_id, user_id, checklist_json, peer_verified_count, focused_minutes) VALUES
(1, 1, 1, '[{"task":"Hoàn thành 5 câu Parabol","done":true},{"task":"Review Flashcard lỗi khái niệm","done":false}]', 2, 50),
(2, 1, 2, '[{"task":"Giải đề giữa kỳ Toán 10","done":true}]', 2, 50);

INSERT INTO quiz_arenas (id, exam_id, host_id, room_code, title, mode, is_public, status, started_at) VALUES
(1, 1, 1, 'ARENA-TOAN10', 'Đấu trường Tốc độ: Hàm số lớp 10 (Công khai)', 'BLOOKET_RACE', TRUE, 'FINISHED', DATE_SUB(NOW(), INTERVAL 1 DAY));

INSERT INTO quiz_attempts (id, arena_id, student_id, score, correct_count, max_streak, rank_position, xp_earned, completed_at) VALUES
(1, 1, 1, 6400, 6, 4, 1, 120, DATE_SUB(NOW(), INTERVAL 1 DAY)),
(2, 1, 2, 5200, 5, 3, 2, 85, DATE_SUB(NOW(), INTERVAL 1 DAY));

-- 13. Mentor Profile (Nguyễn Minh Khôi - Verified Step 3)
INSERT INTO mentor_profiles (user_id, mentor_type, bio, subjects_json, hourly_rate, verification_step, verification_status, id_card_doc_ref, credential_doc_ref, verified_by, rating_avg, wallet_balance, bonus_points) VALUES
(4, 'UNIVERSITY_STUDENT',
'Nguyễn Minh Khôi – Sinh viên năm 2 ĐH Bách Khoa Hà Nội, Cựu học sinh chuyên Toán, giải Nhì HSG cấp Thành phố. Chuyên kèm 1-1 khắc phục lỗ hổng kiến thức Toán THCS & THPT theo phương pháp Bằng chứng ngược.',
'["TOAN","VAT_LI"]',
180000.00, 3, 'VERIFIED_ACTIVE',
'cccd_masked_khoi_step1.pdf', 'hsg_hust_khoi_step2.pdf', 6, 4.95, 633600.00, 120);

-- 14. Trial Session (đã hoàn thành) + Reverse Proof + 3-Party Contract (đang hoạt động, 4 buổi, phí 12%)
INSERT INTO tutoring_sessions (id, contract_id, student_id, mentor_id, diagnosis_id, session_type, scheduled_at, location_mode, focus_gap_note, mentor_feedback, status) VALUES
(1, NULL, 1, 4, 1, 'TRIAL', DATE_SUB(NOW(), INTERVAL 3 DAY), 'ONLINE_ROOM',
'Buổi học thử 30 phút: Gỡ lỗ hổng xác định đỉnh Parabol và dấu hàm bậc nhất theo báo cáo AI.',
'Bảo Châu tiếp thu nhanh, đã tự trình bày lại được cách tách bình phương hoàn chỉnh không cần nhìn vở.',
'VERIFIED_DONE');

INSERT INTO reverse_proof_submissions (id, session_id, student_id, explanation_text, audio_transcript, ai_mastery_score, ai_feedback_json, mentor_approved) VALUES
(1, 1, 1,
'Để tìm đỉnh Parabol y = ax^2 + bx + c, em nhớ trục đối xứng x_I = -b/(2a). Với y = x^2 - 6x + 14, em tách thành (x - 3)^2 + 5 nên giá trị nhỏ nhất là 5 tại x = 3.',
'Em xin giải thích lại bài tìm cực trị hàm bậc hai bằng cách đưa về bình phương hoàn chỉnh...',
88,
'{"concept_mastery":90,"operation_accuracy":88,"clarity":86,"comment":"Giải thích mạch lạc, tự phát hiện lỗi sai dấu trước đó."}',
TRUE);

INSERT INTO contracts_3party (id, contract_code, student_id, parent_id, mentor_id, subject_grade_id, mode, session_count, price_per_session, platform_fee_pct, escrow_balance, trial_session_id, parent_signed_at, student_signed_at, mentor_signed_at, status) VALUES
(1, 'HD-KIO-2026-001', 1, 3, 4, 17, 'ONE_ON_ONE', 4, 180000.00, 12.00, 720000.00, 1,
DATE_SUB(NOW(), INTERVAL 2 DAY), DATE_SUB(NOW(), INTERVAL 2 DAY), DATE_SUB(NOW(), INTERVAL 2 DAY), 'IN_PROGRESS');

INSERT INTO tutoring_sessions (id, contract_id, student_id, mentor_id, diagnosis_id, session_type, scheduled_at, location_mode, focus_gap_note, mentor_feedback, status) VALUES
(2, 1, 1, 4, 1, 'CONTRACT', DATE_ADD(NOW(), INTERVAL 2 DAY), 'ONLINE_ROOM',
'Buổi 1/4 Hợp đồng HD-KIO-2026-001: Luyện dạng bài biện luận tương giao Parabol và đường thẳng.',
NULL, 'SCHEDULED');

INSERT INTO masked_messages (id, channel_key, sender_id, receiver_id, content_sanitized, blocked_pii) VALUES
(1, 'contract_1', 1, 4, 'Em chào anh Khôi ạ, tối nay mình học trên phòng online nhé! [ĐÃ CHE SĐT ĐỂ BẢO MẬT]', TRUE),
(2, 'contract_1', 4, 1, 'Chào Bảo Châu, anh đã nhận được bản chẩn đoán AI của em. 20h mình bắt đầu trên phòng KIOSTUDY nhé!', FALSE);

-- 15. Subscription Plans (bao gồm 2 gói Combo 5 tài khoản) & Subscriptions
INSERT INTO subscription_plans (id, code, name, monthly_price, daily_ai_limit, trial_days, plan_group, effective_tier, max_seats, badge_text, features_json, is_active) VALUES
(1, 'FREE', 'Gói Miễn Phí (Trải nghiệm 14 ngày)', 0.00, 5, 14, 'INDIVIDUAL', 'FREE', 1, 'Khởi đầu',
'{"badge":"Khởi đầu","highlights":["5 lượt sử dụng AI/ngày","Học nhóm Pomodoro & Matching 1:1","Kho học liệu cơ bản GDPT 2018","Trải nghiệm mở rộng 14 ngày"]}', TRUE),
(2, 'PLUS', 'Gói KIOSTUDY Plus', 99000.00, 50, 0, 'INDIVIDUAL', 'PLUS', 1, 'Phổ biến nhất',
'{"badge":"Phổ biến nhất","highlights":["50 lượt sử dụng AI/ngày","Mở khóa tủ đồ Avatar & đề luyện thi Plus","Flashcard 3D & Minigame ôn tập","Ưu tiên ghép đôi bạn học cùng mục tiêu"]}', TRUE),
(3, 'PRO', 'Gói KIOSTUDY Pro (Đồng hành 1-1)', 399000.00, 100, 0, 'INDIVIDUAL', 'PRO', 1, 'Toàn diện',
'{"badge":"Toàn diện","highlights":["100 lượt sử dụng AI/ngày","Mở khóa toàn bộ tủ đồ & kho đề Pro","Tặng 1 buổi học thử Cố vấn đã xác thực 3 bước","Báo cáo tiến độ chuyên sâu cho Phụ huynh"]}', TRUE),
(4, 'PARENT_REPORT_ADDON', 'Gói Add-on Báo Cáo Phụ Huynh', 49000.00, 0, 0, 'ADDON', 'FREE', 1, 'Phụ huynh',
'{"badge":"Phụ huynh","highlights":["Theo dõi 3 chỉ số lỗ hổng kiến thức hàng tuần","Xem điểm Bằng chứng ngược sau mỗi buổi học","Nhận cảnh báo sớm nguy cơ hổng kiến thức"]}', TRUE),
(5, 'B2B_CLASS', 'Gói Lớp Học / Trường Học (B2B – Chờ kích hoạt)', 0.00, 100, 30, 'ADDON', 'PLUS', 1, 'B2B School',
'{"badge":"B2B School","status":"PENDING_ACTIVATION","highlights":["Dashboard Ban chuyên môn nhà trường","Kiểm duyệt học liệu & đề thi nội bộ","Theo dõi tiến độ theo lớp (VD: 10A5 THPT Phan Huy Chú)"]}', FALSE),
(6, 'COMBO_PLUS_5', 'Combo Kết nối tri thức Plus', 345000.00, 50, 0, 'COMBO', 'PLUS', 5, 'Tiết kiệm so với mua lẻ',
'{"badge":"Tiết kiệm so với mua lẻ","highlights":["Cấp quyền sử dụng cho tối đa 5 tài khoản học sinh trong cùng gia đình hoặc nhóm bạn thân (tính năng tương đương gói Plus)","50 lượt sử dụng AI/ngày cho từng thành viên","Mở khóa toàn bộ kho đề luyện thi 6–12 & tủ đồ Avatar Plus (gồm Khung vòng đấu trường Quiz)","Quản lý 5 suất thành viên & chia sẻ mã mời nhóm linh hoạt"]}', TRUE),
(7, 'COMBO_PRO_5', 'Combo Kết nối tri thức Pro', 1785000.00, 100, 0, 'COMBO', 'PRO', 5, 'Mức ưu đãi nhóm lớn',
'{"badge":"Mức ưu đãi nhóm lớn","highlights":["Cấp quyền cho 5 tài khoản học sinh với đầy đủ tính năng cố vấn 1-1 và hệ thống báo cáo chuyên sâu gửi riêng cho phụ huynh","100 lượt sử dụng AI/ngày cho từng thành viên","Đầy đủ tính năng Cố vấn 1-1 xác thực 3 bước & Hợp đồng 3 bên","Hệ thống báo cáo tiến bộ 3 trục chuyên sâu tự động mở khóa riêng cho phụ huynh từng thành viên","Mở khóa toàn bộ kho đề 6–12, tủ đồ Avatar & ưu tiên hỗ trợ nhóm"]}', TRUE);

INSERT INTO subscriptions (id, user_id, plan_id, status, started_at, expires_at) VALUES
(1, 1, 1, 'TRIAL', NOW(), DATE_ADD(NOW(), INTERVAL 14 DAY)),
(2, 2, 1, 'TRIAL', NOW(), DATE_ADD(NOW(), INTERVAL 14 DAY)),
(3, 3, 4, 'ACTIVE', NOW(), DATE_ADD(NOW(), INTERVAL 30 DAY));

-- 16. Transactions
INSERT INTO transactions (id, tx_code, user_id, related_contract_id, tx_type, amount, description) VALUES
(1, 'TX-ESCROW-2026001', 3, 1, 'ESCROW_DEPOSIT', 720000.00, 'Phụ huynh ký quỹ 4 buổi học Hợp đồng 3 bên HD-KIO-2026-001 (180.000đ/buổi, phí nền tảng 12%)'),
(2, 'TX-SUB-2026002', 3, NULL, 'SUBSCRIPTION', 49000.00, 'Đăng ký gói Báo cáo Phụ huynh hàng tháng');

-- 17. Parent Reports
INSERT INTO parent_reports (id, parent_id, student_id, period_label, study_minutes, avg_concept_gap, avg_operation_gap, avg_comprehension_gap, reverse_proof_avg, summary_note) VALUES
(1, 3, 1, 'Tuần 3 – Tháng 12/2026', 320, 45, 35, 20, 88,
'Em Đoàn Bảo Châu duy trì chuỗi học 7 ngày liên tiếp (320 phút Pomodoro). Đã hoàn thành buổi học thử với cố vấn Nguyễn Minh Khôi đạt điểm Bằng chứng ngược 88/100.');

-- 18. Audit Logs & System Feature Flags
INSERT INTO audit_logs (id, user_id, action, target_table, target_id, old_value, new_value) VALUES
(1, 6, 'VERIFY_MENTOR_STEP3', 'mentor_profiles', '4', '{"verification_status":"STEP3_FINAL_APPROVAL"}', '{"verification_status":"VERIFIED_ACTIVE","verification_step":3}'),
(2, 3, 'SIGN_AND_ESCROW_CONTRACT', 'contracts_3party', '1', '{"status":"PENDING_SIGN"}', '{"status":"IN_PROGRESS","escrow_balance":720000}');

INSERT INTO system_feature_flags (flag_key, is_enabled, description) VALUES
('AI_DIAGNOSIS_ENABLED', TRUE, 'Bật tính năng AI Chẩn đoán 3 dạng lỗi & Flashcard tự động'),
('STUDY_ROOM_MATCHING', TRUE, 'Bật phòng học Pomodoro & Matching bạn học 1:1 thông minh'),
('PUBLIC_QUIZ_ARENA', TRUE, 'Bật Đấu trường Public Quiz (Quizizz / Blooket Race)'),
('MENTOR_3STEP_VERIFICATION', TRUE, 'Bắt buộc quy trình xác thực Cố vấn 3 bước trước khi nhận học sinh'),
('CONTRACT_ESCROW_ENABLED', TRUE, 'Bật Hợp đồng 3 bên & Ký quỹ Escrow phí nền tảng 12%'),
('PII_MASKING_ENABLED', TRUE, 'Tự động che SĐT/Zalo/Email trong tin nhắn giữa HS và Cố vấn'),
('PARENT_REPORT_ADDON_ENABLED', TRUE, 'Bật báo cáo tuần dành riêng cho tài khoản Phụ huynh'),
('B2B_SCHOOL_MODE', TRUE, 'Bật phân hệ quản trị Ban chuyên môn trường THPT');

-- 19. Provinces, Districts, Multi-School Directory & Public Exemplary Students
INSERT IGNORE INTO provinces (id, code, name, region) VALUES
(1, 'HN', 'Thành phố Hà Nội', 'NORTH'),
(2, 'HCM', 'Thành phố Hồ Chí Minh', 'SOUTH'),
(3, 'DN', 'Thành phố Đà Nẵng', 'CENTRAL'),
(4, 'HP', 'Thành phố Hải Phòng', 'NORTH'),
(5, 'CT', 'Thành phố Cần Thơ', 'SOUTH'),
(6, 'BN', 'Tỉnh Bắc Ninh', 'NORTH'),
(7, 'NA', 'Tỉnh Nghệ An', 'CENTRAL'),
(8, 'TTH', 'Tỉnh Thừa Thiên Huế', 'CENTRAL'),
(9, 'BD', 'Tỉnh Bình Dương', 'SOUTH'),
(10, 'DNI', 'Tỉnh Đồng Nai', 'SOUTH');

INSERT IGNORE INTO districts (id, province_id, name) VALUES
(1, 1, 'Quận Đống Đa'),
(2, 1, 'Quận Cầu Giấy'),
(3, 1, 'Quận Ba Đình'),
(4, 1, 'Quận Hoàn Kiếm'),
(5, 1, 'Quận Hà Đông'),
(6, 1, 'Quận Hai Bà Trưng'),
(7, 2, 'Quận 1'),
(8, 2, 'Quận 5'),
(9, 2, 'Quận Tân Bình'),
(10, 2, 'Thành phố Thủ Đức'),
(11, 3, 'Quận Hải Châu'),
(12, 3, 'Quận Sơn Trà'),
(13, 4, 'Quận Ngô Quyền'),
(14, 5, 'Quận Bình Thủy'),
(15, 6, 'Thành phố Bắc Ninh'),
(16, 7, 'Thành phố Vinh'),
(17, 8, 'Thành phố Huế'),
(18, 9, 'Thành phố Thủ Dầu Một'),
(19, 10, 'Thành phố Biên Hòa');

INSERT IGNORE INTO schools (id, province_id, district_id, school_level, name, join_code, is_verified) VALUES
(1, 1, 1, 'THPT', 'THPT Phan Huy Chú – Đống Đa', 'PHC-DD-2026', TRUE),
(2, 1, 3, 'THPT', 'THPT Chu Văn An', 'CVA-BD-2026', TRUE),
(3, 1, 2, 'INTERLEVEL', 'THPT Chuyên Hà Nội – Amsterdam', 'AMS-CG-2026', TRUE),
(4, 1, 4, 'THPT', 'THPT Việt Đức', 'VD-HK-2026', TRUE),
(5, 1, 5, 'THPT', 'THPT Nguyễn Huệ – Hà Đông', 'NH-HD-2026', TRUE),
(6, 1, 1, 'THPT', 'THPT Kim Liên', 'KL-DD-2026', TRUE),
(7, 1, 6, 'THPT', 'THPT Thăng Long', 'TL-HBT-2026', TRUE),
(8, 1, 2, 'THCS', 'THCS Cầu Giấy', 'CG-THCS-2026', TRUE),
(9, 1, 3, 'THCS', 'THCS Giảng Võ', 'GV-THCS-2026', TRUE),
(10, 1, 1, 'THCS', 'THCS Lê Quý Đôn – Đống Đa', 'LQD-DD-2026', TRUE),
(11, 2, 8, 'THPT', 'THPT Lê Hồng Phong – TP.HCM', 'LHP-HCM-2026', TRUE),
(12, 2, 9, 'THPT', 'THPT Nguyễn Thượng Hiền', 'NTH-HCM-2026', TRUE),
(13, 2, 7, 'INTERLEVEL', 'THPT Chuyên Trần Đại Nghĩa', 'TDN-HCM-2026', TRUE),
(14, 2, 7, 'THPT', 'THPT Bùi Thị Xuân', 'BTX-HCM-2026', TRUE),
(15, 3, 12, 'THPT', 'THPT Chuyên Lê Quý Đôn – Đà Nẵng', 'LQD-DN-2026', TRUE),
(16, 3, 11, 'THPT', 'THPT Phan Châu Trinh', 'PCT-DN-2026', TRUE),
(17, 4, 13, 'THPT', 'THPT Chuyên Trần Phú – Hải Phòng', 'TP-HP-2026', TRUE),
(18, 5, 14, 'THPT', 'THPT Chuyên Lý Tự Trọng – Cần Thơ', 'LTT-CT-2026', TRUE),
(19, 6, 15, 'THPT', 'THPT Chuyên Bắc Ninh', 'CBN-BN-2026', TRUE),
(20, 7, 16, 'THPT', 'THPT Chuyên Phan Bội Châu – Nghệ An', 'PBC-NA-2026', TRUE);

UPDATE users
SET province_id = 1, district_id = 1, school_id = 1, school_name = 'THPT Phan Huy Chú – Đống Đa',
    enrollment_mode = 'SCHOOL', school_verify_status = 'VERIFIED'
WHERE email IN ('hocsinh@kiostudy.vn', 'banhoc@kiostudy.vn', 'truong@kiostudy.vn');

UPDATE student_profiles
SET class_name = '10A5', academic_rank_label = 'Giỏi', academic_rank_verified = TRUE,
    achievements_json = '["Top 5 Toán 10 học kỳ I","Chuỗi 7 ngày tự học Pomodoro"]',
    bio = 'Yêu thích Toán & Vật lí, duy trì tự học Pomodoro mỗi tối.',
    privacy_settings_json = '{"identity":"SCHOOL_ONLY","arena_stats":"SCHOOL_ONLY","academic_scores":"SCHOOL_ONLY","achievements":"PRIVATE"}'
WHERE user_id = 1;

UPDATE student_profiles
SET class_name = '10A4', academic_rank_label = 'Giỏi', academic_rank_verified = TRUE,
    achievements_json = '["Giải Nhì CLB Tin học trẻ"]',
    bio = 'Thích ôn đề Tiếng Anh & Toán cùng bạn học 1:1.',
    privacy_settings_json = '{"identity":"SCHOOL_ONLY","arena_stats":"SCHOOL_ONLY","academic_scores":"SCHOOL_ONLY","achievements":"PRIVATE"}'
WHERE user_id = 2;

INSERT IGNORE INTO users (id, role_id, full_name, email, password_hash, school_name, province_id, district_id, school_id, enrollment_mode, school_verify_status, is_active) VALUES
(7, 1, 'Trần Ngọc Minh Anh', 'minhanh.cva@kiostudy.vn', '$2a$10$HyLv78MlOXzzeeHlbarwL.k7a2xulZQuu2QP3GF9.S3Qv26rnAfw2', 'THPT Chu Văn An', 1, 3, 2, 'SCHOOL', 'VERIFIED', TRUE),
(8, 1, 'Vũ Hoàng Gia Hân', 'giahan.ams@kiostudy.vn', '$2a$10$HyLv78MlOXzzeeHlbarwL.k7a2xulZQuu2QP3GF9.S3Qv26rnAfw2', 'THPT Chuyên Hà Nội – Amsterdam', 1, 2, 3, 'SCHOOL', 'VERIFIED', TRUE),
(9, 1, 'Phạm Quốc Bảo', 'quocbao.lhp@kiostudy.vn', '$2a$10$HyLv78MlOXzzeeHlbarwL.k7a2xulZQuu2QP3GF9.S3Qv26rnAfw2', 'THPT Lê Hồng Phong – TP.HCM', 2, 8, 11, 'SCHOOL', 'VERIFIED', TRUE),
(10, 1, 'Nguyễn Khánh Linh', 'khanhlinh.tudo@kiostudy.vn', '$2a$10$HyLv78MlOXzzeeHlbarwL.k7a2xulZQuu2QP3GF9.S3Qv26rnAfw2', NULL, 1, NULL, NULL, 'INDEPENDENT', 'UNVERIFIED', TRUE);

INSERT IGNORE INTO student_profiles (user_id, grade_level, target_exam, xp_points, streak_days, last_study_date, avatar_json, arena_points, arena_wins, arena_matches, class_name, academic_rank_label, academic_rank_verified, achievements_json, bio, privacy_settings_json, focus_mode) VALUES
(7, 11, 'THPTQG', 2640, 18, CURDATE(), '{"hair":2,"face":4,"outfit":6,"accessory":8,"frame":11}', 5420, 9, 14, '11A1', 'Xuất sắc', TRUE, '["Giải Nhì HSG Toán cấp Thành phố","IELTS 7.5","Top 1 Đấu trường Tuần"]', 'Ôn thi THPTQG khối A1 — sẵn sàng chia sẻ sơ đồ tư duy Hàm số & Điện xoay chiều.', '{"identity":"PUBLIC","arena_stats":"PUBLIC","academic_scores":"PUBLIC","achievements":"PUBLIC"}', FALSE),
(8, 12, 'HSG', 3850, 26, CURDATE(), '{"hair":1,"face":4,"outfit":6,"accessory":9,"frame":12}', 10450, 16, 22, '12 Toán 1', 'Xuất sắc', TRUE, '["Giải Nhất HSG Vật lí cấp Thành phố","SAT 1530","Chuỗi Streak 25+ ngày"]', 'Đam mê Vật lí & Toán ứng dụng, thích thi đấu Quiz tốc độ mỗi tối cuối tuần.', '{"identity":"PUBLIC","arena_stats":"PUBLIC","academic_scores":"PUBLIC","achievements":"PUBLIC"}', FALSE),
(9, 11, 'THPTQG', 2390, 15, CURDATE(), '{"hair":1,"face":3,"outfit":6,"accessory":8,"frame":11}', 4680, 8, 13, '11CT1', 'Xuất sắc', TRUE, '["HCV Olympic 30/4 môn Hóa học","Top 3 Đấu trường Khu vực phía Nam"]', 'Yêu Hóa hữu cơ & Toán tổ hợp, tìm bạn học nhóm Pomodoro 50/10.', '{"identity":"PUBLIC","arena_stats":"PUBLIC","academic_scores":"PUBLIC","achievements":"PUBLIC"}', FALSE),
(10, 9, 'GRADE10', 2150, 21, CURDATE(), '{"hair":2,"face":3,"outfit":6,"accessory":7,"frame":10}', 3760, 6, 11, NULL, 'Giỏi', FALSE, '["Tự học 21 ngày liên tiếp","Chinh phục 15 đề Toán vào lớp 10"]', 'Học sinh tự do lớp 9 tại Hà Nội, quyết tâm đỗ nguyện vọng 1 kỳ thi vào lớp 10!', '{"identity":"PUBLIC","arena_stats":"PUBLIC","academic_scores":"PUBLIC","achievements":"PUBLIC"}', FALSE);
