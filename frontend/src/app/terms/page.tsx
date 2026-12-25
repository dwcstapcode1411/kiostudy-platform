import React from 'react';
import Link from 'next/link';
import { ArrowLeft, BookOpenCheck, ShieldAlert } from 'lucide-react';

export const metadata = {
  title: 'Điều khoản sử dụng | KIOSTUDY',
  description:
    'Điều khoản sử dụng nền tảng học tập thông minh KIOSTUDY dành cho Học sinh, Phụ huynh, Cố vấn học tập và Nhà trường.',
};

export default function TermsOfServicePage() {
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
          <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-100 px-3 py-1 text-xs font-extrabold text-[#1B3142]">
            <BookOpenCheck className="h-3.5 w-3.5" /> QUY ĐỊNH SỬ DỤNG NỀN TẢNG
          </span>
          <h1 className="font-display mt-3 text-2xl font-extrabold text-slate-900 sm:text-3xl">
            Điều khoản Sử dụng KIOSTUDY
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Bằng việc đăng ký hoặc sử dụng dịch vụ của KIOSTUDY, bạn đồng ý tuân thủ các quy định dưới
            đây nhằm xây dựng môi trường học tập văn minh, trung thực và an toàn cho học sinh lớp 6–12.
          </p>
        </div>

        <section className="space-y-2 text-sm leading-relaxed text-slate-700">
          <h2 className="text-base font-extrabold text-[#1B3142]">1. Quy định về tài khoản thật</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              Mỗi địa chỉ email thật (bao gồm các biến thể dấu chấm hoặc dấu cộng của cùng 1 tài khoản
              Gmail) chỉ được đăng ký <strong>01 tài khoản KIOSTUDY</strong>.
            </li>
            <li>
              Nghiêm cấm sử dụng email dùng 1 lần, công cụ tự động (bot) hoặc tạo tài khoản giả để cày
              điểm XP, gian lận Đấu trường hay quấy rối người học khác.
            </li>
            <li>
              Người dùng tự chịu trách nhiệm bảo mật mật khẩu và không chia sẻ mã xác thực OTP 6 số cho
              bất kỳ ai.
            </li>
          </ul>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-slate-700">
          <h2 className="text-base font-extrabold text-[#1B3142]">
            2. Tinh thần học tập trung thực &amp; AI gợi mở
          </h2>
          <p>
            Trợ lý AI trên KIOSTUDY được thiết kế theo phương pháp sư phạm gợi mở Socratic và chẩn đoán
            3 trục lỗ hổng nhận thức (Khái niệm – Thao tác – Đọc hiểu), hỗ trợ học sinh hiểu bản chất
            bài học thay vì làm hộ bài tập.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-slate-700">
          <h2 className="flex items-center gap-2 text-base font-extrabold text-[#1B3142]">
            <ShieldAlert className="h-4 w-4 text-amber-600" />
            3. Quy tắc an toàn học đường
          </h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              Không chia sẻ số điện thoại cá nhân, Zalo, liên kết mạng xã hội hoặc nội dung không phù
              hợp trong phòng học nhóm hay khung chat bài tập.
            </li>
            <li>
              Mọi hợp đồng dạy kèm 3 bên (Phụ huynh – Học sinh – Cố vấn) đều được quản lý minh bạch qua
              hệ thống nghiệm thu Bằng chứng ngược trên KIOSTUDY.
            </li>
            <li>
              Tài khoản vi phạm nghiêm trọng chuẩn mực học đường có thể bị tạm khóa để đảm bảo an toàn
              cho cộng đồng.
            </li>
          </ul>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-slate-700">
          <h2 className="text-base font-extrabold text-[#1B3142]">4. Liên hệ hỗ trợ</h2>
          <p>
            Mọi thắc mắc về Điều khoản sử dụng hoặc yêu cầu hỗ trợ kỹ thuật, vui lòng liên hệ đội ngũ
            KIOSTUDY qua email{' '}
            <a
              href="mailto:duchanh20000@gmail.com"
              className="font-bold text-[#3B7A14] underline"
            >
              duchanh20000@gmail.com
            </a>
            . Xem thêm{' '}
            <Link href="/privacy" className="font-bold text-[#1B3142] underline">
              Chính sách bảo mật
            </Link>
            .
          </p>
        </section>
      </article>
    </main>
  );
}
