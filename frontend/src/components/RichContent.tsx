'use client';

import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';

interface RichContentProps {
  content: string;
  className?: string;
  inline?: boolean;
}

function preprocessLatex(raw: string): string {
  let s = String(raw || '')
    // Chỉ chuyển \n thoát ký tự sang xuống dòng khi KHÔNG đứng trước chữ cái (tránh làm hỏng \neq, \nu, \nabla)
    .replace(/\\n(?![a-zA-Z])/g, '\n')
    // Phục hồi control-char bị lỗi JSON escape
    .replace(/\u000c(rac|orall)/g, '\\f$1')
    .replace(/\u000b(ec|dots|ar)/g, '\\v$1')
    .replace(/\u0009(ext|imes|heta|an|o\b|au|riangle)/g, '\\t$1')
    .replace(/\u0008(eta|inom|ar|ig|egin)/g, '\\b$1')
    .replace(/\r(ight)/g, '\\r$1')
    // Sửa double-backslash thừa từ dữ liệu cũ trong DB (\\setminus -> \setminus, \\{ -> \{, \\} -> \})
    .replace(/\\\\([{}])/g, '\\$1')
    .replace(
      /\\\\(setminus|cup|cap|in|notin|subset|subseteq|emptyset|varnothing|mathbb|vec|overrightarrow|frac|sqrt|le|leq|ge|geq|neq|infty|Rightarrow|Leftrightarrow|to|times|cdot|pm|alpha|beta|gamma|delta|Delta|pi|theta|omega|text|left|right)\b/g,
      '\\$1'
    )
    // Chuyển delimiter \(...\) và \[...\] sang $...$ và $$...$$
    .replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner) => `$$${String(inner).trim()}$$`)
    .replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner) => `$${String(inner).trim()}$`)
    // Chuẩn hóa \vec{F_1} -> \vec{F}_1 và vec{F} thiếu \
    .replace(/(^|[^\\a-zA-Z])vec\{([^{}]+)\}/g, '$1\\vec{$2}')
    .replace(/(^|[^\\a-zA-Z])overrightarrow\{([^{}]+)\}/g, '$1\\overrightarrow{$2}')
    .replace(/\\vec\{([A-Za-z])_(\{[^{}]+\}|[0-9a-zA-Z]+)\}/g, '\\vec{$1}_$2');

  const segments = s.split(/(\$\$[\s\S]*?\$\$|\$(?:\\\$|[^$\n])+\$)/g);
  s = segments
    .map((seg, idx) => {
      if (idx % 2 === 1) {
        if (seg.startsWith('$$') && seg.endsWith('$$')) {
          return `$$${seg.slice(2, -2).trim()}$$`;
        }
        if (seg.startsWith('$') && seg.endsWith('$')) {
          return `$${seg.slice(1, -1).trim()}$`;
        }
        return seg;
      }
      return seg.replace(
        /(\\(?:overrightarrow\{[^{}]+\}|vec\{[^{}]+\}(?:_(?:\{[^{}]+\}|[0-9a-zA-Z]+))?|frac\{[^{}]+\}\{[^{}]+\}|sqrt(?:\[[^\]]+\])?\{[^{}]+\}))/g,
        (match) => `$${match.trim()}$`
      );
    })
    .join('');

  return s.trim();
}

/**
 * Kết xuất nội dung Markdown + Công thức toán học LaTeX (KaTeX) sắc nét.
 */
export default function RichContent({
  content,
  className = '',
  inline = false,
}: RichContentProps) {
  const normalized = preprocessLatex(content);

  if (!normalized) return null;

  return (
    <div
      className={`rich-content text-slate-800 ${inline ? 'inline-block' : 'space-y-2'} ${className}`}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { strict: false, throwOnError: false }]]}
        components={{
          h1: ({ children }) => (
            <h1 className="mt-2 text-lg font-extrabold text-indigo-950">{children}</h1>
          ),
          h2: ({ children }) => (
            <h2 className="mt-4 text-base font-extrabold text-slate-900">{children}</h2>
          ),
          h3: ({ children }) => (
            <h3 className="mt-3 text-sm font-extrabold text-indigo-800">{children}</h3>
          ),
          p: ({ children }) =>
            inline ? (
              <span className="leading-relaxed">{children}</span>
            ) : (
              <p className="text-sm leading-relaxed text-slate-700">{children}</p>
            ),
          ul: ({ children }) => (
            <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-slate-700">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-slate-700">
              {children}
            </ol>
          ),
          li: ({ children }) => <li className="pl-0.5">{children}</li>,
          strong: ({ children }) => (
            <strong className="font-extrabold text-slate-900">{children}</strong>
          ),
          blockquote: ({ children }) => (
            <blockquote className="rounded-xl border-l-4 border-indigo-500 bg-indigo-50/70 px-4 py-2.5 text-sm italic text-indigo-950">
              {children}
            </blockquote>
          ),
          table: ({ children }) => (
            <div className="my-3 overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full border-collapse text-left text-xs">{children}</table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="bg-slate-100 font-extrabold text-slate-700">{children}</thead>
          ),
          th: ({ children }) => <th className="border-b border-slate-200 px-3 py-2">{children}</th>,
          td: ({ children }) => <td className="border-b border-slate-100 px-3 py-2">{children}</td>,
          code: ({ children }) => (
            <code className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-semibold text-indigo-700">
              {children}
            </code>
          ),
        }}
      >
        {normalized}
      </ReactMarkdown>
    </div>
  );
}
