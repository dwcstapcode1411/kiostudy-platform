import React from 'react';
import Link from 'next/link';
import { ArrowLeft, Lock, ShieldCheck, Trash2 } from 'lucide-react';

export const metadata = {
  title: 'Chính sách bảo mật | KIOSTUDY',
  description:
    'Chính sách bảo mật dữ liệu học sinh, quyền riêng tư Nhật ký trưởng thành và cam kết xử lý dữ liệu Google OAuth trên nền tảng KIOSTUDY.',
};

export default function PrivacyPolicyPage() {
  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-10 sm:px-6">
      <div className="flex items-center justify-between">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Quay về Trang chủ
        </Link>
        <span className="text-xs font-semibold text-slate-500">Cập nhật: 2026</span>
      </div>

      <article className="kio-card space-y-6 p-6 sm:p-10">
        <div className="border-b border-slate-100 pb-5">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-extrabold text-emerald-800">
            <ShieldCheck className="h-3.5 w-3.5" /> AN TOÀN &amp; BẢO MẬT HỌC ĐƯỜNG
          </span>
          <h1 className="font-display mt-3 text-2xl font-extrabold text-slate-900 sm:text-3xl">
            Chính sách Bảo mật KIOSTUDY
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            KIOSTUDY cam kết bảo vệ tối đa quyền riêng tư và dữ liệu cá nhân của Học sinh (lớp 6–12),
            Phụ huynh, Cố vấn học tập và Nhà trường theo chuẩn an toàn học đường.
          </p>
        </div>

        <section className="space-y-2 text-sm leading-relaxed text-slate-700">
          <h2 className="text-base font-extrabold text-[#1B3142]">
            1. Dữ liệu thu thập khi đăng nhập bằng Google (OAuth 2.0)
          </h2>
          <p>
            Khi bạn chọn <strong>&ldquo;Tiếp tục với Google&rdquo;</strong>, KIOSTUDY chỉ yêu cầu quyền
            truy cập tối thiểu (<code>openid</code>, <code>email</code>, <code>profile</code>) để nhận:
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <strong>Họ và tên hiển thị:</strong> dùng để xưng hô và hiển thị trên không gian học tập.
            </li>
            <li>
              <strong>Địa chỉ Email đã xác thực:</strong> dùng làm định danh duy nhất cho tài khoản và
              gửi thông báo bảo mật khi cần thiết.
            </li>
            <li>
              <strong>Ảnh đại diện Google (tùy chọn):</strong> hiển thị trên hồ sơ đăng nhập.
            </li>
          </ul>
          <p>
            KIOSTUDY <strong>tuyệt đối không</strong> truy cập Gmail, Google Drive, danh bạ hay bất kỳ
            dữ liệu cá nhân nào khác trong tài khoản Google của bạn, và không bao giờ bán hay chia sẻ
            dữ liệu người dùng cho bên thứ ba phục vụ quảng cáo.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-slate-700">
          <h2 className="text-base font-extrabold text-[#1B3142]">
            2. Quyền riêng tư tuyệt đối cho Nhật ký trưởng thành &amp; Học sinh
          </h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              Toàn bộ nội dung chi tiết trong <strong>Nhật ký trưởng thành</strong> là riêng tư tuyệt
              đối của học sinh; Phụ huynh chỉ nhận được bản tóm tắt cuối tuần khi chính học sinh chủ
              động bấm gửi.
            </li>
            <li>
              Hệ thống <strong>Masked-Phone Proxy</strong> tự động che số điện thoại, Zalo, mạng xã hội
              trong khung trao đổi để bảo vệ an toàn học sinh.
            </li>
            <li>
              Mọi hồ sơ học sinh đều hỗ trợ <strong>Quyền riêng tư 3 nấc</strong> (Công khai / Chỉ
              trong trường / Riêng tư) và chế độ <strong>Focus Mode</strong> không làm phiền.
            </li>
          </ul>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-slate-700">
          <h2 className="text-base font-extrabold text-[#1B3142]">
            3. Xử lý ảnh bài tập an toàn trên RAM &amp; Mã hóa bảo mật
          </h2>
          <div className="flex items-start gap-3 rounded-2xl border border-sky-200 bg-sky-50/60 p-4 text-xs text-slate-700">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#1B3142]" />
            <div>
              Ảnh bài làm học sinh gửi vào AI Studio hoặc tính năng AI Quét đề được xử lý trực tiếp
              trên bộ nhớ tạm (RAM) và giải phóng ngay sau khi phân tích, không lưu trữ tệp ảnh lên ổ
              cứng máy chủ. Mật khẩu được băm 1 chiều bằng <code>bcrypt</code>, mã OTP 6 số chỉ lưu
              dưới dạng băm <code>SHA-256</code> và tự hết hạn sau 10 phút.
            </div>
          </div>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-slate-700">
          <h2 className="flex items-center gap-2 text-base font-extrabold text-[#1B3142]">
            <Trash2 className="h-4 w-4 text-rose-600" />
            4. Quyền chỉnh sửa &amp; Yêu cầu xóa dữ liệu tài khoản
          </h2>
          <p>
            Người dùng hoặc Phụ huynh có quyền yêu cầu xuất dữ liệu, hủy liên kết Google hoặc xóa vĩnh
            viễn tài khoản cùng toàn bộ dữ liệu học tập bất kỳ lúc nào bằng cách gửi email từ địa chỉ
            đã đăng ký tới{' '}
            <a
              href="mailto:duchanh20000@gmail.com"
              className="font-bold text-[#3B7A14] underline"
            >
              duchanh20000@gmail.com
            </a>{' '}
            (thời gian xử lý tối đa 48 giờ làm việc).
          </p>
        </section>
      </article>
    </main>
  );
}
