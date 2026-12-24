'use client';

import React from 'react';

export type MascotAnimal =
  | 'elephant'
  | 'tiger'
  | 'giraffe'
  | 'sheep'
  | 'bunny'
  | 'deer'
  | 'camel';

/* ============================================================================
   1. BỘ NHÂN VẬT BẠN ĐỒNG HÀNH FLAT-VECTOR (SẠCH 100%, KHÔNG CHỮ THỪA)
   Lấy cảm hứng tạo hình bo tròn, mắt to có điểm sáng, màu phẳng hài hòa từ
   bộ minh họa Canva mẫu — đồng bộ cùng linh vật Voi KIOSTUDY.
   ============================================================================ */

interface WildlifeMascotProps {
  animal: MascotAnimal;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | number;
  className?: string;
  flip?: boolean;
  label?: string;
}

const SIZE_PX: Record<'xs' | 'sm' | 'md' | 'lg' | 'xl', number> = {
  xs: 44,
  sm: 64,
  md: 88,
  lg: 116,
  xl: 148,
};

export function WildlifeMascot({
  animal,
  size = 'md',
  className = '',
  flip = false,
  label,
}: WildlifeMascotProps) {
  const px = typeof size === 'number' ? size : SIZE_PX[size];
  const transformStyle = flip ? { transform: 'scaleX(-1)' } : undefined;

  return (
    <svg
      width={px}
      height={px}
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 select-none ${className}`}
      style={transformStyle}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {/* Đổ bóng mặt đất rất nhẹ */}
      <ellipse cx="60" cy="110" rx="34" ry="5" fill="#1B2A1E" fillOpacity="0.08" />

      {animal === 'elephant' && (
        <g>
          {/* Đuôi nhỏ */}
          <path
            d="M24 72 Q14 78 12 89"
            stroke="#8E99A7"
            strokeWidth="3.5"
            strokeLinecap="round"
          />
          <path d="M12 89 L6 93 M12 89 L11 96 M12 89 L17 94" stroke="#6E7887" strokeWidth="2.4" strokeLinecap="round" />
          {/* Chân sau */}
          <rect x="46" y="84" width="16" height="23" rx="7" fill="#8E99A7" />
          <rect x="74" y="80" width="15" height="24" rx="7" fill="#8E99A7" transform="rotate(-12 74 80)" />
          {/* Thân tròn */}
          <ellipse cx="52" cy="70" rx="30" ry="24" fill="#B8C1CC" />
          {/* Đốm nhẹ trên lưng */}
          <ellipse cx="38" cy="57" rx="5.5" ry="3.2" fill="#9FA9B6" transform="rotate(-18 38 57)" />
          <circle cx="31" cy="64" r="2.6" fill="#9FA9B6" />
          <circle cx="46" cy="54" r="2.2" fill="#9FA9B6" />
          {/* Chân trước */}
          <rect x="28" y="83" width="16" height="24" rx="7" fill="#B8C1CC" />
          <rect x="60" y="83" width="16" height="24" rx="7" fill="#B8C1CC" />
          {/* Móng chân */}
          <path d="M31 107 Q34 102 37 107 M38 107 Q41 102 43 107" stroke="#6E7887" strokeWidth="1.8" strokeLinecap="round" fill="none" />
          <path d="M63 107 Q66 102 69 107 M70 107 Q73 102 75 107" stroke="#6E7887" strokeWidth="1.8" strokeLinecap="round" fill="none" />
          {/* Tai sau */}
          <ellipse cx="80" cy="40" rx="13" ry="16" fill="#8E99A7" />
          {/* Đầu & Vòi */}
          <circle cx="80" cy="58" r="22" fill="#B8C1CC" />
          <path
            d="M95 58 C108 60, 108 82, 103 94 C101 99, 94 98, 93 93 C92 86, 95 75, 88 71"
            fill="#B8C1CC"
          />
          {/* Ngà trắng xinh */}
          <path d="M87 69 Q95 71 99 66 Q95 78 86 75 Z" fill="#FFFFFF" />
          {/* Tai trước lớn */}
          <ellipse cx="62" cy="54" rx="17" ry="22" fill="#C5CED8" stroke="#8E99A7" strokeWidth="1.5" />
          <ellipse cx="63" cy="56" rx="10" ry="13" fill="#DCE3EB" />
          {/* Mắt to sáng */}
          <circle cx="84" cy="56" r="6.8" fill="#FFFFFF" />
          <circle cx="85" cy="56" r="5" fill="#1B2A1E" />
          <circle cx="86.8" cy="54.2" r="1.7" fill="#FFFFFF" />
        </g>
      )}

      {animal === 'tiger' && (
        <g>
          {/* Đuôi vằn */}
          <path
            d="M84 96 C100 96, 106 84, 96 76 C90 71, 82 76, 86 82"
            stroke="#F0A050"
            strokeWidth="8"
            strokeLinecap="round"
            fill="none"
          />
          <path d="M96 89 L101 87 M93 80 L98 78" stroke="#2A1F18" strokeWidth="2.5" strokeLinecap="round" />
          {/* Thân ngồi */}
          <ellipse cx="60" cy="84" rx="28" ry="24" fill="#F0A050" />
          {/* Ngực trắng */}
          <ellipse cx="52" cy="85" rx="13" ry="15" fill="#FFFFFF" />
          {/* Vằn thân */}
          <path d="M77 75 L86 73 M79 84 L88 83 M76 93 L85 93" stroke="#2A1F18" strokeWidth="3" strokeLinecap="round" />
          {/* Chân trước */}
          <rect x="44" y="84" width="12" height="22" rx="6" fill="#C9732B" />
          <rect x="59" y="84" width="12" height="22" rx="6" fill="#F0A050" />
          <ellipse cx="49" cy="105" rx="8" ry="4.5" fill="#FFFFFF" />
          <ellipse cx="66" cy="105" rx="8" ry="4.5" fill="#FFFFFF" />
          {/* Tai */}
          <circle cx="34" cy="36" r="10" fill="#F0A050" />
          <circle cx="35" cy="37" r="5.5" fill="#FFF4E6" />
          <circle cx="86" cy="36" r="10" fill="#F0A050" />
          <circle cx="85" cy="37" r="5.5" fill="#FFF4E6" />
          {/* Đầu */}
          <ellipse cx="60" cy="54" rx="32" ry="26" fill="#F0A050" />
          {/* Má trắng */}
          <path d="M30 56 C30 74, 48 80, 60 79 C72 80, 90 74, 90 56 C82 61, 70 57, 60 61 C50 57, 38 61, 30 56 Z" fill="#FFFFFF" />
          {/* Vằn trán & má */}
          <path d="M53 30 L55 39 M60 28 L60 40 M67 30 L65 39" stroke="#2A1F18" strokeWidth="3" strokeLinecap="round" />
          <path d="M31 48 L38 50 M33 55 L40 56 M89 48 L82 50 M87 55 L80 56" stroke="#2A1F18" strokeWidth="2.8" strokeLinecap="round" />
          {/* Mắt to sáng */}
          <circle cx="47" cy="52" r="6.8" fill="#FFFFFF" />
          <circle cx="48" cy="52" r="4.8" fill="#1B2A1E" />
          <circle cx="49.6" cy="50.3" r="1.6" fill="#FFFFFF" />
          <circle cx="73" cy="52" r="6.8" fill="#FFFFFF" />
          <circle cx="72" cy="52" r="4.8" fill="#1B2A1E" />
          <circle cx="73.6" cy="50.3" r="1.6" fill="#FFFFFF" />
          {/* Mũi & Miệng cười */}
          <path d="M56 59 Q60 56 64 59 L60 64 Z" fill="#2A1F18" />
          <path d="M60 64 Q56 68 52 65 M60 64 Q64 68 68 65" stroke="#2A1F18" strokeWidth="2" strokeLinecap="round" fill="none" />
        </g>
      )}

      {animal === 'giraffe' && (
        <g>
          {/* Đuôi */}
          <path d="M34 76 Q22 86 24 102" stroke="#EAA563" strokeWidth="3.2" strokeLinecap="round" fill="none" />
          <path d="M24 102 Q20 106 23 109 Q27 107 26 102 Z" fill="#A65C2E" />
          {/* Chân */}
          <rect x="34" y="84" width="9" height="23" rx="4" fill="#D98D4F" />
          <rect x="47" y="84" width="9" height="23" rx="4" fill="#EAA563" />
          <rect x="65" y="84" width="9" height="23" rx="4" fill="#EAA563" />
          <path d="M74 82 L86 94" stroke="#D98D4F" strokeWidth="9" strokeLinecap="round" />
          {/* Móng */}
          <rect x="34" y="103" width="9" height="4.5" rx="2" fill="#A65C2E" />
          <rect x="47" y="103" width="9" height="4.5" rx="2" fill="#A65C2E" />
          <rect x="65" y="103" width="9" height="4.5" rx="2" fill="#A65C2E" />
          {/* Thân & Cổ cao */}
          <ellipse cx="56" cy="76" rx="26" ry="17" fill="#EAA563" />
          <path d="M64 68 L68 28 L83 32 L78 72 Z" fill="#EAA563" />
          {/* Đốm nâu hình học */}
          <rect x="42" y="65" width="9" height="7" rx="3" fill="#A65C2E" transform="rotate(-12 42 65)" />
          <rect x="55" y="67" width="8" height="8" rx="3" fill="#A65C2E" transform="rotate(8 55 67)" />
          <circle cx="48" cy="78" r="3.2" fill="#A65C2E" />
          <rect x="69" y="45" width="6.5" height="6.5" rx="2.5" fill="#A65C2E" transform="rotate(14 69 45)" />
          <rect x="68" y="57" width="7" height="6" rx="2.5" fill="#A65C2E" transform="rotate(-10 68 57)" />
          {/* Sừng nhỏ */}
          <path d="M70 22 L68 13 M79 22 L81 13" stroke="#EAA563" strokeWidth="4" strokeLinecap="round" />
          <circle cx="68" cy="12" r="3.5" fill="#A65C2E" />
          <circle cx="81" cy="12" r="3.5" fill="#A65C2E" />
          {/* Tai */}
          <ellipse cx="62" cy="24" rx="7" ry="4" fill="#EAA563" transform="rotate(-25 62 24)" />
          {/* Đầu & Mõm */}
          <ellipse cx="78" cy="30" rx="14" ry="12" fill="#EAA563" />
          <ellipse cx="90" cy="33" rx="8" ry="7" fill="#D98D4F" />
          {/* Mắt sáng */}
          <circle cx="77" cy="28" r="5.5" fill="#FFFFFF" />
          <circle cx="78" cy="28" r="3.9" fill="#1B2A1E" />
          <circle cx="79.3" cy="26.7" r="1.3" fill="#FFFFFF" />
          {/* Nụ cười */}
          <path d="M88 35 Q91 38 94 35" stroke="#6B3E26" strokeWidth="1.8" strokeLinecap="round" fill="none" />
        </g>
      )}

      {animal === 'sheep' && (
        <g>
          {/* Chân */}
          <rect x="40" y="88" width="10" height="19" rx="4" fill="#A99D93" />
          <rect x="52" y="88" width="10" height="19" rx="4" fill="#C8BCB2" />
          <rect x="68" y="88" width="10" height="19" rx="4" fill="#A99D93" />
          <rect x="78" y="88" width="10" height="19" rx="4" fill="#C8BCB2" />
          <rect x="40" y="103" width="10" height="4.5" rx="2" fill="#2B3B2E" />
          <rect x="52" y="103" width="10" height="4.5" rx="2" fill="#2B3B2E" />
          <rect x="68" y="103" width="10" height="4.5" rx="2" fill="#2B3B2E" />
          <rect x="78" y="103" width="10" height="4.5" rx="2" fill="#2B3B2E" />
          {/* Lông cừu bồng bềnh kiểu đám mây */}
          <circle cx="62" cy="64" r="24" fill="#FFFFFF" stroke="#DCEBF2" strokeWidth="1.5" />
          <circle cx="42" cy="54" r="16" fill="#FFFFFF" />
          <circle cx="80" cy="56" r="17" fill="#FFFFFF" />
          <circle cx="88" cy="72" r="15" fill="#FFFFFF" />
          <circle cx="74" cy="82" r="15" fill="#FFFFFF" />
          <circle cx="48" cy="80" r="16" fill="#FFFFFF" />
          <circle cx="34" cy="68" r="15" fill="#FFFFFF" />
          <circle cx="60" cy="44" r="16" fill="#FFFFFF" />
          {/* Tai cừu */}
          <ellipse cx="32" cy="44" rx="8" ry="11" fill="#C8BCB2" transform="rotate(-30 32 44)" />
          <ellipse cx="70" cy="64" rx="11" ry="6.5" fill="#C8BCB2" transform="rotate(15 70 64)" />
          {/* Mặt cừu ấm */}
          <ellipse cx="47" cy="64" rx="18" ry="16" fill="#C8BCB2" />
          {/* Chỏm lông trán */}
          <circle cx="42" cy="48" r="7.5" fill="#FFFFFF" />
          <circle cx="52" cy="48" r="8" fill="#FFFFFF" />
          <circle cx="60" cy="52" r="7" fill="#FFFFFF" />
          {/* Mắt to sáng */}
          <circle cx="40" cy="63" r="5.5" fill="#FFFFFF" />
          <circle cx="40.8" cy="63" r="4" fill="#1B2A1E" />
          <circle cx="42" cy="61.6" r="1.4" fill="#FFFFFF" />
          <circle cx="54" cy="65" r="5.5" fill="#FFFFFF" />
          <circle cx="54.8" cy="65" r="4" fill="#1B2A1E" />
          <circle cx="56" cy="63.6" r="1.4" fill="#FFFFFF" />
          {/* Nụ cười nhỏ */}
          <path d="M44 72 Q47 76 50 72" stroke="#6B5E55" strokeWidth="2" strokeLinecap="round" fill="none" />
        </g>
      )}

      {animal === 'bunny' && (
        <g>
          {/* Đuôi bông tròn */}
          <circle cx="80" cy="94" r="9" fill="#FFFFFF" stroke="#DCE3EB" strokeWidth="1.5" />
          {/* Tai dài */}
          <ellipse cx="52" cy="30" rx="8" ry="21" fill="#9FA9B6" transform="rotate(-10 52 30)" />
          <ellipse cx="64" cy="28" rx="8.5" ry="22" fill="#B8C1CC" transform="rotate(10 64 28)" />
          <ellipse cx="64" cy="29" rx="4.2" ry="14" fill="#DCE3EB" transform="rotate(10 64 29)" />
          {/* Thân ngồi */}
          <ellipse cx="62" cy="84" rx="22" ry="23" fill="#B8C1CC" />
          <ellipse cx="53" cy="88" rx="12" ry="15" fill="#E6ECF2" />
          {/* Chân trước & sau */}
          <ellipse cx="48" cy="103" rx="11" ry="5.5" fill="#9FA9B6" />
          <ellipse cx="63" cy="103" rx="10" ry="5.5" fill="#B8C1CC" />
          {/* Đầu */}
          <ellipse cx="54" cy="54" rx="20" ry="17" fill="#B8C1CC" />
          {/* Mắt */}
          <circle cx="46" cy="52" r="5.2" fill="#FFFFFF" />
          <circle cx="45.4" cy="52" r="3.7" fill="#1B2A1E" />
          <circle cx="46.6" cy="50.7" r="1.3" fill="#FFFFFF" />
          {/* Mũi & miệng */}
          <circle cx="35" cy="56" r="2.8" fill="#5B6470" />
          <path d="M36 60 Q40 63 44 60" stroke="#5B6470" strokeWidth="1.8" strokeLinecap="round" fill="none" />
        </g>
      )}

      {animal === 'deer' && (
        <g>
          {/* Chân thanh mảnh */}
          <rect x="44" y="78" width="7.5" height="28" rx="3.5" fill="#7D3B1B" />
          <rect x="54" y="78" width="7.5" height="28" rx="3.5" fill="#9D4F28" />
          <rect x="74" y="78" width="7.5" height="28" rx="3.5" fill="#7D3B1B" />
          <rect x="83" y="78" width="7.5" height="28" rx="3.5" fill="#9D4F28" />
          {/* Đuôi nhỏ */}
          <path d="M93 68 Q102 74 96 84" stroke="#9D4F28" strokeWidth="5.5" strokeLinecap="round" />
          {/* Thân & Cổ */}
          <ellipse cx="68" cy="72" rx="26" ry="16" fill="#9D4F28" />
          <path d="M44 68 L40 38 L55 38 L58 68 Z" fill="#9D4F28" />
          {/* Đốm sao vàng kem trên lưng */}
          <circle cx="62" cy="64" r="3" fill="#F3C48C" />
          <circle cx="71" cy="62" r="2.6" fill="#F3C48C" />
          <circle cx="79" cy="65" r="3.2" fill="#F3C48C" />
          <circle cx="68" cy="70" r="2.2" fill="#F3C48C" />
          <circle cx="85" cy="70" r="2.4" fill="#F3C48C" />
          {/* Tai lớn */}
          <ellipse cx="46" cy="27" rx="5.5" ry="11" fill="#7D3B1B" transform="rotate(-14 46 27)" />
          <ellipse cx="56" cy="31" rx="10" ry="6" fill="#9D4F28" transform="rotate(-24 56 31)" />
          <ellipse cx="56" cy="31" rx="5.5" ry="3.2" fill="#F3C48C" transform="rotate(-24 56 31)" />
          {/* Đầu */}
          <ellipse cx="39" cy="40" rx="15" ry="11" fill="#9D4F28" />
          <ellipse cx="27" cy="43" rx="6.5" ry="5.5" fill="#B5653B" />
          <circle cx="23" cy="41" r="2.4" fill="#522F1C" />
          {/* Mắt sáng */}
          <circle cx="40" cy="38" r="5" fill="#FFFFFF" />
          <circle cx="39.3" cy="38" r="3.5" fill="#1B2A1E" />
          <circle cx="40.5" cy="36.8" r="1.2" fill="#FFFFFF" />
        </g>
      )}

      {animal === 'camel' && (
        <g>
          {/* Đuôi */}
          <path d="M92 66 Q102 74 103 90" stroke="#AD7B4F" strokeWidth="3.5" strokeLinecap="round" fill="none" />
          <path d="M103 90 L106 96 L100 95 Z" fill="#6B4223" />
          {/* Chân sau & trước */}
          <rect x="44" y="74" width="9.5" height="32" rx="4.5" fill="#6B4223" />
          <rect x="55" y="76" width="9.5" height="30" rx="4.5" fill="#AD7B4F" />
          <rect x="74" y="74" width="9.5" height="32" rx="4.5" fill="#6B4223" />
          <rect x="84" y="76" width="9.5" height="30" rx="4.5" fill="#AD7B4F" />
          {/* Bướu & Thân */}
          <path
            d="M36 68 C36 52, 52 58, 60 44 C68 30, 82 32, 88 48 C96 58, 96 80, 84 84 L48 84 C36 82, 36 74, 36 68 Z"
            fill="#AD7B4F"
          />
          {/* Cổ uốn cong duyên dáng */}
          <path
            d="M46 72 C24 72, 22 46, 30 34 C34 28, 44 30, 44 40 C44 48, 42 58, 52 60 Z"
            fill="#AD7B4F"
          />
          {/* Đốm nhẹ */}
          <circle cx="72" cy="46" r="3.2" fill="#8C5D36" />
          <circle cx="79" cy="51" r="2.2" fill="#8C5D36" />
          <circle cx="38" cy="64" r="2.5" fill="#8C5D36" />
          {/* Tai nhỏ */}
          <circle cx="29" cy="26" r="4.5" fill="#8C5D36" />
          <circle cx="40" cy="26" r="4.5" fill="#AD7B4F" />
          {/* Đầu & Mõm */}
          <ellipse cx="38" cy="36" rx="14" ry="10.5" fill="#AD7B4F" />
          {/* Mắt */}
          <circle cx="38" cy="34" r="5" fill="#FFFFFF" />
          <circle cx="38.8" cy="34" r="3.5" fill="#1B2A1E" />
          <circle cx="40" cy="32.8" r="1.2" fill="#FFFFFF" />
          {/* Mỉm cười */}
          <path d="M44 39 Q47 42 49 38" stroke="#522F1C" strokeWidth="1.8" strokeLinecap="round" fill="none" />
        </g>
      )}
    </svg>
  );
}

/* ============================================================================
   2. CẢNH NỀN ĐỒNG CỎ & BẦU TRỜI PASTEL (MEADOW HERO BACKDROP)
   Bầu trời #BCEAFF -> #E6F7FF, mặt trời vàng #FDB827, mây trắng bo mềm,
   dải đồi cỏ #7AC935 / #66B821 ở sát đáy — hoàn toàn KHÔNG che chữ.
   ============================================================================ */

export function MeadowHeroBackdrop({
  compact = false,
  className = '',
}: {
  compact?: boolean;
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}
    >
      {/* Nền trời pastel */}
      <div className="absolute inset-0 bg-gradient-to-b from-[#BCEAFF] via-[#DAF3FF] to-[#EFFAFF]" />

      {/* Mặt trời + Mây trắng phía trên */}
      <svg
        viewBox="0 0 1440 320"
        preserveAspectRatio="xMidYMin slice"
        className="absolute inset-x-0 top-0 h-full w-full"
        fill="none"
      >
        {/* Mặt trời vàng nắng góc trái/phải */}
        <circle cx="130" cy={compact ? 58 : 74} r={compact ? 32 : 44} fill="#FDB827" />
        <circle cx="130" cy={compact ? 58 : 74} r={compact ? 46 : 62} fill="#FDB827" fillOpacity="0.16" />

        {/* Đám mây 1 (trái) */}
        <g fill="#FFFFFF" fillOpacity="0.92">
          <circle cx="72" cy={compact ? 84 : 108} r="28" />
          <circle cx="104" cy={compact ? 74 : 96} r="34" />
          <circle cx="136" cy={compact ? 88 : 112} r="24" />
          <rect x="64" y={compact ? 82 : 106} width="78" height="28" rx="14" />
        </g>

        {/* Đám mây 2 (phải trên) */}
        <g fill="#FFFFFF" fillOpacity="0.9">
          <circle cx="1220" cy={compact ? 64 : 84} r="22" />
          <circle cx="1256" cy={compact ? 56 : 74} r="30" />
          <circle cx="1294" cy={compact ? 68 : 88} r="24" />
          <rect x="1214" y={compact ? 62 : 82} width="86" height="26" rx="13" />
        </g>

        {/* Đám mây 3 (giữa xa, rất dịu) */}
        {!compact && (
          <g fill="#FFFFFF" fillOpacity="0.65">
            <circle cx="670" cy="96" r="18" />
            <circle cx="696" cy="88" r="24" />
            <circle cx="724" cy="98" r="18" />
            <rect x="664" y="94" width="66" height="20" rx="10" />
          </g>
        )}
      </svg>

      {/* Dải đồi cỏ xanh ở sát mép đáy */}
      <svg
        viewBox="0 0 1440 96"
        preserveAspectRatio="none"
        className={`absolute inset-x-0 bottom-0 w-full ${compact ? 'h-9 sm:h-11' : 'h-14 sm:h-20'}`}
        fill="none"
      >
        <path
          d="M0 44 C260 12, 540 62, 840 34 C1120 8, 1300 38, 1440 24 L1440 96 L0 96 Z"
          fill="#7AC935"
          fillOpacity="0.55"
        />
        <path
          d="M0 54 C320 26, 660 66, 1020 40 C1220 26, 1360 44, 1440 38 L1440 96 L0 96 Z"
          fill="#66B821"
        />
        {/* Bụi cỏ xanh dịu sát 2 góc */}
        <path d="M52 72 Q42 46 34 38 Q56 48 64 72 Z" fill="#52A016" />
        <path d="M66 72 Q70 38 80 30 Q80 54 78 72 Z" fill="#52A016" />
        <path d="M1370 72 Q1362 44 1352 36 Q1374 48 1382 72 Z" fill="#52A016" />
        <path d="M1386 72 Q1394 40 1406 34 Q1400 54 1398 72 Z" fill="#52A016" />
      </svg>
    </div>
  );
}

/* ============================================================================
   3. CẢNH NỀN SAVANNA KEM ẤM & ĐỒI CÁT (SAVANNA BACKDROP — CẢM HỨNG 12.JPG)
   Nền kem ấm #FDF6EC -> #FCEAD2, đồi cát #EFC68E và xương rồng xanh tinh tế.
   ============================================================================ */

export function SavannaBackdrop({
  showCactus = true,
  compact = false,
  className = '',
}: {
  showCactus?: boolean;
  compact?: boolean;
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}
    >
      <div className="absolute inset-0 bg-gradient-to-b from-[#FDF6EC] via-[#FCEFD9] to-[#FCEAD2]" />

      {/* Mặt trời + mây trắng */}
      <svg
        viewBox="0 0 1440 280"
        preserveAspectRatio="xMidYMin slice"
        className="absolute inset-x-0 top-0 h-full w-full"
        fill="none"
      >
        <circle cx="1310" cy={compact ? 54 : 74} r={compact ? 28 : 40} fill="#FDB827" fillOpacity="0.9" />
        <g fill="#FFFFFF" fillOpacity="0.88">
          <circle cx="122" cy={compact ? 58 : 76} r="22" />
          <circle cx="152" cy={compact ? 50 : 66} r="28" />
          <circle cx="186" cy={compact ? 60 : 78} r="20" />
          <rect x="116" y={compact ? 56 : 74} width="76" height="22" rx="11" />
        </g>
        <g fill="#FFFFFF" fillOpacity="0.85">
          <circle cx="1250" cy={compact ? 74 : 96} r="24" />
          <circle cx="1286" cy={compact ? 66 : 86} r="30" />
          <circle cx="1324" cy={compact ? 76 : 98} r="22" />
          <rect x="1244" y={compact ? 72 : 94} width="86" height="24" rx="12" />
        </g>
      </svg>

      {/* Đồi cát uốn lượn & xương rồng */}
      <svg
        viewBox="0 0 1440 110"
        preserveAspectRatio="none"
        className={`absolute inset-x-0 bottom-0 w-full ${compact ? 'h-10 sm:h-12' : 'h-16 sm:h-24'}`}
        fill="none"
      >
        <path
          d="M0 58 Q360 18 720 44 T1440 34 L1440 110 L0 110 Z"
          fill="#EFC68E"
          fillOpacity="0.72"
        />
        <path
          d="M0 74 Q420 34 860 56 T1440 48 L1440 110 L0 110 Z"
          fill="#E3B272"
          fillOpacity="0.65"
        />
      </svg>

      {showCactus && !compact && (
        <svg
          width="54"
          height="68"
          viewBox="0 0 54 68"
          fill="none"
          className="absolute bottom-3 right-8 hidden opacity-85 lg:block"
        >
          <rect x="20" y="10" width="14" height="54" rx="7" fill="#66B821" />
          <path d="M20 42 H12 C8 42 6 39 6 35 V26 C6 22 9 20 12 20 C15 20 17 22 17 26 V32 H20" fill="#66B821" />
          <path d="M34 46 H42 C46 46 48 43 48 39 V32 C48 28 45 26 42 26 C39 26 37 28 37 32 V37 H34" fill="#66B821" />
          <circle cx="24" cy="20" r="1.4" fill="#A6E66D" />
          <circle cx="29" cy="30" r="1.4" fill="#A6E66D" />
          <circle cx="25" cy="44" r="1.4" fill="#A6E66D" />
        </svg>
      )}
    </div>
  );
}

/* ============================================================================
   4. BIỂN GỖ NHỎ XINH (WOODEN SIGN BADGE — CẢM HỨNG CỘT GỖ 1.JPG)
   ============================================================================ */

export function WoodenSignBadge({
  children,
  icon,
  className = '',
}: {
  children: React.ReactNode;
  icon?: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-xl border-2 border-b-[3px] border-[#D7A262] bg-gradient-to-b from-[#F9E3C2] to-[#EFC68E] px-3 py-1 text-xs font-extrabold text-[#522F1C] shadow-sm ${className}`}
    >
      {icon && <span className="shrink-0 text-[#6B3E26]">{icon}</span>}
      <span>{children}</span>
    </span>
  );
}
