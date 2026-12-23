/**
 * Chuẩn hóa chuỗi công thức Toán / Vật Lý / Hóa Học (đặc biệt ký hiệu vectơ F1, F2, AB, phân số, căn thức)
 * về chuẩn LaTeX KaTeX đặt trong $...$ hoặc $$...$$ để hiển thị sắc nét 100% trên mọi trình duyệt.
 */
export function normalizeExamLatex(input: string): string {
  if (!input || typeof input !== 'string') return '';

  let s = input;

  // 1. Phục hồi ký tự điều khiển bị lỗi escape JSON (\f, \v, \t, \b, \r)
  s = s
    .replace(/\u000c(rac|orall)/g, '\\f$1')
    .replace(/\u000b(ec|dots|ar)/g, '\\v$1')
    .replace(/\u0009(ext|imes|heta|an|o\b|au|riangle|op)/g, '\\t$1')
    .replace(/\u0008(eta|inom|ar|ig|egin|oldsymbol)/g, '\\b$1')
    .replace(/\r(ight)/g, '\\r$1');

  // 1b. Sửa lỗi double-backslash thừa từ JSON/DB (\\setminus -> \setminus, \\{ -> \{, \\} -> \})
  s = s
    .replace(/\\\\([{}])/g, '\\$1')
    .replace(
      /\\\\(setminus|cup|cap|in|notin|subset|subseteq|emptyset|varnothing|mathbb|vec|overrightarrow|frac|sqrt|le|leq|ge|geq|neq|infty|Rightarrow|Leftrightarrow|to|times|cdot|pm|alpha|beta|gamma|delta|Delta|pi|theta|omega|text|left|right)\b/g,
      '\\$1'
    );

  // 2. Chuyển delimiter \(...\) và \[...\] sang $...$ và $$...$$
  s = s
    .replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner) => `$$${String(inner).trim()}$$`)
    .replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner) => `$${String(inner).trim()}$`);

  // 3. Chuẩn hóa ký tự mũi tên Unicode ghép vỡ cho vectơ lực/vận tốc/tọa độ
  const subDigitMap: Record<string, string> = {
    '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4',
    '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9',
  };
  s = s.replace(/([A-Za-z])\u20d7([₀-₉0-9]{1,2}|[a-z]{1,2})?/g, (_m, ch, sub) => {
    if (!sub) return `$\\vec{${ch}}$`;
    const cleanSub = String(sub).replace(/[₀-₉]/g, (d) => subDigitMap[d] || d);
    return cleanSub.length > 1 ? `$\\vec{${ch}}_{${cleanSub}}$` : `$\\vec{${ch}}_${cleanSub}$`;
  });
  // Dạng "→F1", "F1→", "→AB", "AB→"
  s = s
    .replace(/→\s*([A-Z]{2})\b/g, '$\\overrightarrow{$1}$')
    .replace(/\b([A-Z]{2})\s*→/g, '$\\overrightarrow{$1}$')
    .replace(/→\s*([A-Za-z])([0-9]|[a-z]{2})?\b/g, (_m, ch, sub) =>
      sub ? (sub.length > 1 ? `$\\vec{${ch}}_{${sub}}$` : `$\\vec{${ch}}_${sub}$`) : `$\\vec{${ch}}$`
    )
    .replace(/\b([A-Za-z])([0-9])\s*→/g, '$\\vec{$1}_$2$');

  // 4. Sửa "vec{F}_1" hoặc "overrightarrow{AB}" bị thiếu dấu \
  s = s
    .replace(/(^|[^\\a-zA-Z])vec\{([^{}]+)\}/g, '$1\\vec{$2}')
    .replace(/(^|[^\\a-zA-Z])overrightarrow\{([^{}]+)\}/g, '$1\\overrightarrow{$2}');

  // 5. Chuẩn hóa \vec{F_1} thành \vec{F}_1 để mũi tên nằm gọn trên chữ F
  s = s.replace(/\\vec\{([A-Za-z])_(\{[^{}]+\}|[0-9a-zA-Z]+)\}/g, '\\vec{$1}_$2');

  // 6. Tự động bọc $...$ cho biểu thức LaTeX bị quên bọc ngoài vùng math
  const segments = s.split(/(\$\$[\s\S]*?\$\$|\$(?:\\\$|[^$\n])+\$)/g);
  s = segments
    .map((seg, idx) => {
      if (idx % 2 === 1) {
        // Đã ở trong math: cắt khoảng trắng thừa sát bên trong $ ... $
        if (seg.startsWith('$$') && seg.endsWith('$$')) {
          return `$$${seg.slice(2, -2).trim()}$$`;
        }
        if (seg.startsWith('$') && seg.endsWith('$')) {
          return `$${seg.slice(1, -1).trim()}$`;
        }
        return seg;
      }

      // Ngoài vùng math: bọc các biểu thức LaTeX trần phổ biến
      return seg.replace(
        /(\\(?:overrightarrow\{[^{}]+\}|vec\{[^{}]+\}(?:_(?:\{[^{}]+\}|[0-9a-zA-Z]+))?|frac\{[^{}]+\}\{[^{}]+\}|sqrt(?:\[[^\]]+\])?\{[^{}]+\}))/g,
        (match) => `$${match.trim()}$`
      );
    })
    .join('');

  return s.trim();
}

export const normalizeLatexText = normalizeExamLatex;
