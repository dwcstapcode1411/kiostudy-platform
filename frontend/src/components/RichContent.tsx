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

/**
 * Kết xuất nội dung Markdown + Công thức toán học LaTeX (KaTeX) sắc nét.
 * Tự chuẩn hóa chuỗi `\n` thoát ký tự từ DB/JSON để không bao giờ lộ ký tự thô `**`, `###`, `$...$`.
 */
export default function RichContent({
  content,
  className = '',
  inline = false,
}: RichContentProps) {
  const normalized = String(content || '')
    .replace(/\\n/g, '\n')
    .trim();

  if (!normalized) return null;

  return (
    <div
      className={`rich-content text-slate-800 ${inline ? 'inline-block' : 'space-y-2'} ${className}`}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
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
