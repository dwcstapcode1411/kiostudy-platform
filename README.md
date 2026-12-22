# KIOSTUDY Platform — *"Học tập có khó, có bạn đây"*

> **Đơn vị dự thi:** Trường THPT Phan Huy Chú – Đống Đa (Hà Nội)  
> **Cuộc thi:** Học sinh, sinh viên với ý tưởng khởi nghiệp (**SV_STARTUP lần thứ IX**)

**KIOSTUDY** là nền tảng Web/App học tập thông minh dành cho học sinh **lớp 6–12 (GDPT 2018)**, kết hợp 4 trụ cột cốt lõi:
1. **Học tập Xã hội 1:1 & Nhóm Pomodoro Realtime**: Thuật toán Matching bù trừ 3 trục lỗ hổng kiến thức, phòng học Pomodoro đồng bộ Socket.IO và bảng Peer Checklist xác nhận chéo.
2. **Trợ lý AI Google Gemini (Không giải hộ bài tập)**: AI X-Quang 3 dạng đứt gãy nhận thức (*Khái niệm – Thao tác – Đọc hiểu*) xử lý ảnh hoàn toàn trên RAM, AI Review bài giảng tạo Flashcard 3D + Minigame, gợi mở Socratic và chấm nghiệm thu **Bằng chứng ngược (Reverse Proof)**.
3. **Đấu trường Gamification Public Quiz**: Thi đấu tốc độ kiểu Quizizz/Blooket, tích lũy XP, chuỗi Streak và tùy biến 12 vật phẩm **Avatar Gen Z (Layered SVG)**.
4. **Hệ sinh thái Cố vấn 3 bước & Hợp đồng 3 bên (PH – HS – Cố vấn)**: Xác thực CCCD/Thẻ SV + Chứng chỉ + Trường duyệt, học thử 1 buổi, ký điện tử 3 bên, ký quỹ Escrow (phí nền tảng minh bạch 12%), Chat nội bộ **Masked-Phone Proxy** ẩn SĐT/Zalo/link ngoài và Báo cáo tiến bộ Phụ huynh.

---

## 1. Cấu trúc Monorepo

```text
kiostudy-platform/
├── database/
│   ├── schema.sql          # Chuẩn hóa MySQL 8.0 (27 bảng, 6 cụm, utf8mb4_unicode_ci)
│   └── seed_data.sql       # Dữ liệu mẫu tiếng Việt GDPT 2018 (THPT Phan Huy Chú – Đống Đa)
├── backend/                # Node.js 22 + Express + TypeScript + MySQL2 + Socket.IO + @google/genai
├── frontend/               # Next.js 14 App Router + TypeScript + Tailwind CSS + Lucide + Be_Vietnam_Pro
├── docker-compose.yml      # 4 services: mysql (3308), redis (6380), backend (5001), frontend (3001)
└── README.md
```

---

## 2. Chạy nhanh toàn hệ thống bằng 1 lệnh Docker

### Yêu cầu
- Đã cài đặt **Docker Desktop** (hỗ trợ `docker compose`).
- Sao chép `.env.example` thành `.env` ở thư mục gốc (không commit lên Git) và điền các biến tối thiểu:
  ```env
  MYSQL_ROOT_PASSWORD=<YOUR_MYSQL_PASSWORD>
  MYSQL_DATABASE=kiostudy
  MYSQL_USER=kiostudy
  MYSQL_PASSWORD=<YOUR_MYSQL_PASSWORD>
  DB_PASSWORD=<YOUR_MYSQL_PASSWORD>
  JWT_SECRET=<YOUR_JWT_SECRET>
  GEMINI_API_KEY=<YOUR_GEMINI_API_KEY>
  ```

### Khởi chạy
```bash
docker compose up -d
```
*(Nếu chạy lần đầu hoặc vừa cập nhật mã nguồn, dùng `docker compose up --build -d`)*

Sau khi khởi chạy thành công:
- **Frontend Web App:** http://localhost:3001
- **Backend REST API & Socket.IO:** http://localhost:5001 (Kiểm tra sức khỏe: `GET http://localhost:5001/api/health`)
- **MySQL 8.0:** `127.0.0.1:3308` (Database: `kiostudy`)
- **Redis 7:** `127.0.0.1:6380`

Để nạp lại dữ liệu mẫu sạch bất kỳ lúc nào:
```bash
cd backend && npm run db:seed
```

---

## 3. Danh sách 6 Tài khoản Demo (Đủ 5 Vai trò)

Mật khẩu chung cho toàn bộ 6 tài khoản mẫu: **`123456`**

| Vai trò (`RBAC`) | Email đăng nhập | Họ tên / Đơn vị | Cổng giao diện mặc định |
| :--- | :--- | :--- | :--- |
| `STUDENT` | `hocsinh@kiostudy.vn` | Đoàn Bảo Châu (Lớp 10A5 – PHC, mã PH: `PH-CHAU10A5`) | `/student` |
| `STUDENT` | `banhoc@kiostudy.vn` | Lê Hồng Sơn (Lớp 10A4 – PHC, mã PH: `PH-SON10A4`) | `/student` |
| `PARENT` | `phuhuynh@kiostudy.vn` | Phụ huynh em Đoàn Bảo Châu (đã liên kết sẵn) | `/parent` |
| `MENTOR` | `covan@kiostudy.vn` | Nguyễn Minh Khôi (SV ĐH Bách Khoa / Cựu HSG Toán – Đã xác thực 3 bước) | `/mentor-portal` |
| `SCHOOL_ADMIN` | `truong@kiostudy.vn` | Ban chuyên môn THPT Phan Huy Chú – Đống Đa | `/school` |
| `SUPER_ADMIN` | `admin@kiostudy.vn` | Quản trị hệ thống KIOSTUDY | `/admin` |

---

## 4. Kết nối MySQL Workbench & Xuất sơ đồ EER 27 bảng

1. Mở **MySQL Workbench** → chọn dấu `+` tạo kết nối mới:
   - **Hostname:** `127.0.0.1`
   - **Port:** `3308`
   - **Username:** `kiostudy` (hoặc `root`)
   - **Password:** mật khẩu đã đặt trong file `.env`
   - **Default Schema:** `kiostudy`
2. Bấm **Test Connection** → **OK**.
3. Để xuất sơ đồ thực thể quan hệ (**EER Diagram 27 bảng**):
   - Vào menu **Database** → **Reverse Engineer...** (phím tắt `Ctrl + R`).
   - Chọn kết nối vừa tạo → **Next** → chọn schema `kiostudy` → **Next** → **Execute**.
   - Workbench sẽ tự động vẽ đầy đủ **27 bảng** cùng toàn bộ quan hệ Khóa chính / Khóa ngoại (`PRIMARY KEY` / `FOREIGN KEY`).
   - Vào **File** → **Export** → **Export as PNG / SVG / PDF** để chèn vào hồ sơ dự thi.

---

## 5. Hướng dẫn Deploy lên Cloud (TiDB Cloud + Render + Vercel)

### Bước 1: Cơ sở dữ liệu trên TiDB Cloud (Serverless miễn phí)
1. Tạo Cluster mới trên [TiDB Cloud](https://tidbcloud.com/) (chọn vùng Singapore `ap-southeast-1`).
2. Tạo database `kiostudy`, lấy chuỗi kết nối `DATABASE_URL` dạng:
   `mysql://<user>:<password>@gateway01.ap-southeast-1.prod.aws.tidbcloud.com:4000/kiostudy`
3. Nạp schema & dữ liệu mẫu từ máy cục bộ:
   ```bash
   DATABASE_URL="mysql://..." DB_SSL=true npm --prefix backend run db:seed
   ```

### Bước 2: Backend trên Render (Free Tier 512MB RAM)
1. Tạo **Web Service** mới trên [Render](https://render.com/) kết nối tới Git repository.
2. Cấu hình:
   - **Root Directory:** `backend`
   - **Runtime:** `Docker` (tự nhận `backend/Dockerfile` dùng `node:22-alpine` với `NODE_OPTIONS=--max-old-space-size=384`)
3. Khai báo **Environment Variables**:
   - `NODE_ENV=production`
   - `DATABASE_URL=<chuỗi TiDB Cloud>`
   - `DB_SSL=true`
   - `JWT_SECRET=<chuỗi bí mật mạnh>`
   - `GEMINI_API_KEY=<Google Gemini API Key>`
   - `FRONTEND_URL=https://<ten-du-an>.vercel.app`
   - *(Không bắt buộc `REDIS_URL`: nếu không cấu hình, Socket.IO tự động fallback sang RAM `Map` an toàn)*

### Bước 3: Frontend trên Vercel
1. Import repository lên [Vercel](https://vercel.com/).
2. Cấu hình:
   - **Root Directory:** `frontend`
   - **Framework Preset:** `Next.js`
3. Khai báo **Environment Variables**:
   - `NEXT_PUBLIC_API_URL=https://<ten-service-render>.onrender.com`  
     *(Lưu ý: **KHÔNG** để dấu `/` ở cuối URL)*
4. Bấm **Deploy** — Backend đã cấu hình sẵn CORS cho `FRONTEND_URL` và mọi tên miền `*.vercel.app` kèm `credentials: true`.

---

## 6. Minh bạch & Kê khai sử dụng AI (SV_STARTUP lần thứ IX)
- Hệ thống sử dụng Google Gemini API với **System Prompt Guardrail** tiếng Việt chuẩn GDPT 2018: **tuyệt đối không giải hộ bài tập**, chỉ chẩn đoán 3 trục đứt gãy nhận thức, gợi mở Socratic, sinh thẻ Flashcard ôn tập và chấm điểm Bằng chứng ngược.
- Mọi hình ảnh bài làm được nén phía trình duyệt và xử lý hoàn toàn trên **RAM (`multer.memoryStorage()`)**, xóa ngay sau khi phân tích, không lưu file ảnh xuống đĩa hay CSDL.
