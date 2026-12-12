'use client';

import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { FileText } from 'lucide-react';
import type { Citation } from '@/lib/types';

interface MarkdownMessageProps {
  content: string;
  citations: Citation[];
  onSelectCitation: (citation: Citation, allCitations: Citation[]) => void;
}

function renderWithCitations(
  children: React.ReactNode,
  citations: Citation[],
  onSelectCitation: (citation: Citation, allCitations: Citation[]) => void
): React.ReactNode {
  return React.Children.map(children, (child) => {
    if (typeof child !== 'string') return child;

    const parts = child.split(/(\[\d+\])/g);
    if (parts.length === 1) return child;

    return parts.map((part, idx) => {
      const match = part.match(/^\[(\d+)\]$/);
      if (!match) return part;

      const num = Number(match[1]);
      const citation = citations.find((c) => c.index === num);
      if (!citation) return part;

      return (
        <button
          key={idx}
          type="button"
          onClick={() => onSelectCitation(citation, citations)}
          title={`${citation.fileName} (v${citation.version})${
            citation.pageNumber ? ` · p.${citation.pageNumber}` : ''
          }`}
          className="inline-flex items-center px-1.5 py-0 mx-0.5 text-[11px] font-mono font-medium bg-teal-50 text-teal-800 border border-teal-200 rounded hover:bg-teal-700 hover:text-white hover:border-teal-700 transition-colors cursor-pointer align-baseline"
        >
          {num}
        </button>
      );
    });
  });
}

export function MarkdownMessage({
  content,
  citations,
  onSelectCitation,
}: MarkdownMessageProps) {
  return (
    <div>
      <div className="prose-rag">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            p: ({ children }) => (
              <p>{renderWithCitations(children, citations, onSelectCitation)}</p>
            ),
            li: ({ children }) => (
              <li>{renderWithCitations(children, citations, onSelectCitation)}</li>
            ),
            td: ({ children }) => (
              <td>{renderWithCitations(children, citations, onSelectCitation)}</td>
            ),
          }}
        >
          {content}
        </ReactMarkdown>
      </div>

      {citations.length > 0 && (
        <div className="mt-3 pt-3 border-t border-zinc-100 flex flex-wrap gap-1.5">
          {citations.map((c) => (
            <button
              key={c.index}
              type="button"
              onClick={() => onSelectCitation(c, citations)}
              className="inline-flex items-center gap-1.5 px-2 py-1 text-[11px] bg-teal-50/60 hover:bg-teal-50 text-zinc-700 hover:text-teal-900 border border-teal-200/80 rounded-md transition-colors cursor-pointer"
            >
              <span className="font-mono font-semibold text-teal-700">
                [{c.index}]
              </span>
              <FileText className="h-3 w-3 text-zinc-400" />
              <span className="truncate max-w-[160px] font-medium">
                {c.fileName}
              </span>
              <span className="text-zinc-400">
                v{c.version}
                {c.pageNumber ? ` · p.${c.pageNumber}` : ''}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
