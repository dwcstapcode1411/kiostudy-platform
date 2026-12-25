export type OtpEmailPurpose = 'REGISTER' | 'RESET_PASSWORD';

export interface SendOtpEmailParams {
  toEmail: string;
  toName?: string | null;
  otp: string;
  purpose: OtpEmailPurpose;
}

export interface SendOtpEmailResult {
  sent: boolean;
  dryRun?: boolean;
  messageId?: string;
}

function buildOtpHtml(params: {
  recipientName: string;
  otp: string;
  purpose: OtpEmailPurpose;
}): { subject: string; htmlContent: string; textContent: string } {
  const isRegister = params.purpose === 'REGISTER';
  const subject = isRegister
    ? `[KIOSTUDY] Mã xác thực đăng ký tài khoản: ${params.otp}`
    : `[KIOSTUDY] Mã khôi phục mật khẩu của bạn: ${params.otp}`;

  const heading = isRegister
    ? 'Xác thực Email đăng ký KIOSTUDY'
    : 'Khôi phục mật khẩu KIOSTUDY';

  const intro = isRegister
    ? `Chào ${params.recipientName}, cảm ơn bạn đã đăng ký tham gia nền tảng học tập thông minh <strong>KIOSTUDY</strong>. Hãy nhập mã xác thực 6 số bên dưới để hoàn tất tạo tài khoản:`
    : `Chào ${params.recipientName}, chúng tôi vừa nhận được yêu cầu đặt lại mật khẩu cho tài khoản <strong>KIOSTUDY</strong> của bạn. Hãy nhập mã xác thực 6 số bên dưới để tiếp tục:`;

  const warningNote = isRegister
    ? 'Tuyệt đối không chia sẻ mã này cho bất kỳ ai. Nếu bạn không thực hiện yêu cầu đăng ký này, hãy bỏ qua email.'
    : 'Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua email này — mật khẩu hiện tại của bạn vẫn hoàn toàn an toàn.';

  const htmlContent = `
<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${subject}</title>
</head>
<body style="margin:0;padding:0;background-color:#F4FBFF;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#1B2A1E;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background-color:#FFFFFF;border-radius:24px;border:2px solid #C3E6F8;overflow:hidden;box-shadow:0 12px 30px rgba(27,49,66,0.08);">
          <tr>
            <td style="background:linear-gradient(135deg,#1B3142 0%,#2E620E 100%);padding:24px 28px;text-align:center;">
              <div style="font-size:22px;font-weight:800;letter-spacing:0.06em;color:#FFFFFF;">KIOSTUDY</div>
              <div style="margin-top:4px;font-size:12px;color:#DFF7FF;">Học tập có khó, có bạn đây!</div>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 28px 24px 28px;">
              <h1 style="margin:0 0 12px 0;font-size:20px;font-weight:800;color:#1B3142;">${heading}</h1>
              <p style="margin:0 0 22px 0;font-size:14px;line-height:1.65;color:#3F5243;">${intro}</p>

              <div style="background-color:#F2FAEA;border:2px dashed #66B821;border-radius:18px;padding:18px 16px;text-align:center;margin:0 0 20px 0;">
                <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.1em;color:#356F12;margin-bottom:6px;">
                  Mã xác thực OTP (hiệu lực 10 phút)
                </div>
                <div style="font-size:36px;font-weight:800;letter-spacing:0.28em;color:#1B3142;font-family:'Courier New',Courier,monospace;">
                  ${params.otp}
                </div>
              </div>

              <div style="background-color:#FFFBEB;border:1px solid #FDE68A;border-radius:12px;padding:12px 14px;font-size:12px;line-height:1.55;color:#92400E;">
                <strong>Lưu ý bảo mật:</strong> ${warningNote}
              </div>
            </td>
          </tr>
          <tr>
            <td style="background-color:#F8FAFC;border-top:1px solid #E2E8F0;padding:16px 28px;text-align:center;font-size:11px;color:#64748B;">
              Email tự động từ hệ thống bảo mật KIOSTUDY · Nền tảng học tập GDPT 2018 lớp 6–12.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`.trim();

  const textContent = `${heading}\n\nMã OTP 6 số của bạn là: ${params.otp} (hiệu lực 10 phút).\n\n${warningNote}`;

  return { subject, htmlContent, textContent };
}

/**
 * Gửi email OTP qua Brevo HTTP API (cổng 443, tương thích 100% Render Free).
 * Khi MAIL_DRY_RUN=true (dùng cho test tự động), không gọi mạng để bảo vệ quota Brevo.
 */
export async function sendOtpEmail(params: SendOtpEmailParams): Promise<SendOtpEmailResult> {
  const recipientName = params.toName?.trim() || 'bạn';
  const { subject, htmlContent, textContent } = buildOtpHtml({
    recipientName,
    otp: params.otp,
    purpose: params.purpose,
  });

  if (process.env.MAIL_DRY_RUN === 'true') {
    return {
      sent: true,
      dryRun: true,
      messageId: `dryrun_${Date.now()}`,
    };
  }

  const apiKey = process.env.BREVO_API_KEY?.trim();
  const senderEmail = process.env.MAIL_FROM_EMAIL?.trim() || 'duchanh20000@gmail.com';
  const senderName = process.env.MAIL_FROM_NAME?.trim() || 'KIOSTUDY';

  if (!apiKey) {
    throw new Error('BREVO_API_KEY chưa được cấu hình trên máy chủ.');
  }

  const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': apiKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      sender: {
        name: senderName,
        email: senderEmail,
      },
      to: [
        {
          email: params.toEmail,
          name: recipientName,
        },
      ],
      subject,
      htmlContent,
      textContent,
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    console.error('[mailer] Brevo API error:', resp.status, errText);
    throw new Error(`Không thể gửi email xác thực (Brevo HTTP ${resp.status}).`);
  }

  const json = (await resp.json().catch(() => ({}))) as { messageId?: string };
  return {
    sent: true,
    dryRun: false,
    messageId: json.messageId,
  };
}
