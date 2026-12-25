import crypto from 'crypto';

/**
 * Danh sách >= 100 tên miền email dùng 1 lần / email rác phổ biến
 * nhằm chặn tạo tài khoản giả hàng loạt.
 */
const DISPOSABLE_EMAIL_DOMAINS = new Set<string>([
  'tempmail.com',
  'temp-mail.org',
  'temp-mail.io',
  'tempmail.net',
  'tempmail.de',
  'tempmail.plus',
  'tempmailo.com',
  'tempmailaddress.com',
  '10minutemail.com',
  '10minutemail.net',
  '10minutemail.org',
  '10minmail.com',
  '20minutemail.com',
  'guerrillamail.com',
  'guerrillamail.net',
  'guerrillamail.org',
  'guerrillamail.biz',
  'guerrillamail.de',
  'guerrillamailblock.com',
  'sharklasers.com',
  'grr.la',
  'pokemail.net',
  'spam4.me',
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net',
  'cool.fr.nf',
  'jetable.fr.nf',
  'nospam.ze.tc',
  'nomail.xl.cx',
  'mega.zik.dj',
  'speed.1s.fr',
  'courriel.fr.nf',
  'moncourrier.fr.nf',
  'monemail.fr.nf',
  'monmail.fr.nf',
  'mailinator.com',
  'mailinator.net',
  'mailinator.org',
  'mailinator2.com',
  'mailinater.com',
  'getnada.com',
  'nada.email',
  'nada.ltd',
  'mohmal.com',
  'mohmal.in',
  'mohmal.tech',
  'trashmail.com',
  'trashmail.net',
  'trashmail.org',
  'trashmail.me',
  'trashmail.de',
  'trashmail.at',
  'trashmailer.com',
  'dispostable.com',
  'maildrop.cc',
  'fakeinbox.com',
  'fakemailgenerator.com',
  'fakemail.net',
  'throwawaymail.com',
  'throwaway.email',
  'mintemail.com',
  'tempr.email',
  'emailondeck.com',
  'burnermail.io',
  'mailnesia.com',
  'tempail.com',
  'tempinbox.com',
  'mailcatch.com',
  'mailnull.com',
  'mailscrap.com',
  'mailsac.com',
  'mailtemp.info',
  'mytemp.email',
  'mytrashmail.com',
  'spamgourmet.com',
  'spambox.us',
  'spamfree24.org',
  'spamherelots.com',
  'spamhereplease.com',
  'spambog.com',
  'spambog.de',
  'spambog.ru',
  'discard.email',
  'discardmail.com',
  'discardmail.de',
  'dropmail.me',
  'instantemailaddress.com',
  'incognitomail.org',
  'incognitomail.net',
  'incognitomail.com',
  'harakirimail.com',
  'moakt.com',
  'moakt.ws',
  'moakt.cc',
  'crazymailing.com',
  'deadaddress.com',
  'e4ward.com',
  'emailfake.com',
  'emailtemporario.com.br',
  'filzmail.com',
  'getairmail.com',
  'gishpuppy.com',
  'inboxalias.com',
  'jetable.org',
  'koszmail.pl',
  'kurzepost.de',
  'lifebyfood.com',
  'lroid.com',
  'mailexpire.com',
  'mailforspam.com',
  'mailme.lv',
  'mailmetrash.com',
  'mailmoat.com',
  'mailzilla.com',
  'meltmail.com',
  'mt2014.com',
  'mt2015.com',
  'nowmymail.com',
  'objectmail.com',
  'proxymail.eu',
  'rcpt.at',
  'recode.me',
  'regbypass.com',
  'rtrtr.com',
  'safe-mail.net',
  'safetymail.info',
  'sandelf.de',
  'saynotospams.com',
  'selfdestructingmail.com',
  'sendspamhere.com',
  'shiftmail.com',
  'shortmail.net',
  'sneakemail.com',
  'soodonims.com',
  'superrito.com',
  'teleworm.us',
  'tempemail.net',
  'tempemail.co.za',
  'tempemail.biz',
  'tempomail.fr',
  'temporaryemail.net',
  'temporaryinbox.com',
  'thankyou2010.com',
  'thisisnotmyrealemail.com',
  'tmailinator.com',
  'tradermail.info',
  'trash-amil.com',
  'trash-mail.at',
  'trash-mail.com',
  'trash-mail.de',
  'trash2009.com',
  'wegwerfmail.de',
  'wegwerfmail.net',
  'wegwerfmail.org',
  'wh4f.org',
  'zoemail.org',
  'guerrillamail.info',
  '1secmail.com',
  '1secmail.org',
  '1secmail.net',
  'internxt.com',
  'mailgw.com',
  'mail.tm',
  'linshi-email.com',
]);

/**
 * Chuẩn hóa địa chỉ email thành canonical_email:
 * - trim() + toLowerCase()
 * - Với gmail.com / googlemail.com: bỏ mọi dấu "." ở phần local và cắt phần "+..."
 *   (VD: "ng.van.a+bot1@gmail.com" -> "ngvana@gmail.com"). Khóa cứng 1 Gmail = 1 tài khoản.
 */
export function normalizeCanonicalEmail(rawEmail: string): string {
  const cleaned = String(rawEmail || '').trim().toLowerCase();
  const atIdx = cleaned.lastIndexOf('@');
  if (atIdx <= 0) return cleaned;

  let local = cleaned.slice(0, atIdx);
  let domain = cleaned.slice(atIdx + 1);

  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    domain = 'gmail.com';
    const plusIdx = local.indexOf('+');
    if (plusIdx !== -1) {
      local = local.slice(0, plusIdx);
    }
    local = local.replace(/\./g, '');
  }

  return `${local}@${domain}`;
}

/**
 * Kiểm tra email có thuộc danh sách tên miền rác / dùng 1 lần hay không.
 */
export function isDisposableEmail(email: string): boolean {
  const cleaned = String(email || '').trim().toLowerCase();
  const atIdx = cleaned.lastIndexOf('@');
  if (atIdx <= 0) return true;
  const domain = cleaned.slice(atIdx + 1);
  if (!domain || !domain.includes('.')) return true;

  if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) return true;

  // Chặn luôn subdomain của các tên miền dùng 1 lần
  const parts = domain.split('.');
  if (parts.length > 2) {
    const rootDomain = parts.slice(-2).join('.');
    if (DISPOSABLE_EMAIL_DOMAINS.has(rootDomain)) return true;
  }

  return false;
}

/**
 * Sinh mã OTP 6 chữ số an toàn bằng CSPRNG.
 */
export function generateSecureOtp(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

/**
 * Băm SHA-256 mã OTP kèm salt bí mật (tuyệt đối không lưu mã thô vào CSDL).
 */
export function hashOtp(otp: string, email: string, purpose: string): string {
  const secret = process.env.JWT_SECRET || 'kiostudy-fallback-otp-salt';
  const canonical = normalizeCanonicalEmail(email);
  return crypto
    .createHash('sha256')
    .update(`${secret}:${purpose}:${canonical}:${otp.trim()}`)
    .digest('hex');
}

/**
 * Xác minh Cloudflare Turnstile nếu có cấu hình TURNSTILE_SECRET_KEY.
 * Khi chưa cấu hình secret key, hàm trả về ok=true an toàn.
 */
export async function verifyTurnstileIfConfigured(
  token?: string | null,
  ip?: string | null
): Promise<{ ok: boolean; error?: string }> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) {
    return { ok: true };
  }

  if (!token || !token.trim()) {
    return {
      ok: false,
      error: 'Vui lòng hoàn thành bước xác minh chống bot trước khi tiếp tục.',
    };
  }

  try {
    const formBody = new URLSearchParams();
    formBody.append('secret', secret);
    formBody.append('response', token.trim());
    if (ip) formBody.append('remoteip', ip);

    const resp = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formBody.toString(),
    });
    const data = (await resp.json()) as { success?: boolean };
    if (!data?.success) {
      return {
        ok: false,
        error: 'Xác minh chống bot không hợp lệ hoặc đã hết hạn. Vui lòng thử lại.',
      };
    }
    return { ok: true };
  } catch (err) {
    console.error('[emailGuard] Turnstile verify error:', err);
    return {
      ok: false,
      error: 'Không thể kết nối dịch vụ xác minh bảo mật. Vui lòng thử lại sau.',
    };
  }
}
