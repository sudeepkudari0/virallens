'use client';

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { FileText, Table2, X } from 'lucide-react';
import type { Citation } from '@/lib/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

interface SourceInspectorProps {
  activeCitation: Citation | null;
  allCitations: Citation[];
  onSelectCitation: (citation: Citation) => void;
  onClose: () => void;
}

export function SourceInspector({
  activeCitation,
  allCitations,
  onSelectCitation,
  onClose,
}: SourceInspectorProps) {
  if (!activeCitation) return null;

  return (
    <aside className="w-[380px] border-l border-zinc-200 bg-white flex flex-col h-full shrink-0">
      <div className="px-4 py-3 border-b border-zinc-200 flex items-center justify-between">
        <div>
          <h2 className="text-xs font-semibold text-teal-800 uppercase tracking-wider">
            Source [{activeCitation.index}]
          </h2>
          <p className="text-[11px] text-zinc-500">Retrieved passage</p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label="Close source inspector"
        >
          <X className="h-4 w-4" />
        </Button>
      </div>

      {allCitations.length > 1 && (
        <div className="px-4 py-2 border-b border-zinc-100 bg-zinc-50/70 flex flex-wrap gap-1">
          {allCitations.map((c) => (
            <button
              key={c.index}
              type="button"
              onClick={() => onSelectCitation(c)}
              className={`px-2 py-0.5 text-[11px] font-mono font-medium rounded border transition-colors cursor-pointer ${
                c.index === activeCitation.index
                  ? 'bg-teal-700 text-white border-teal-700'
                  : 'bg-white text-zinc-600 border-zinc-200 hover:border-teal-400'
              }`}
            >
              [{c.index}]
            </button>
          ))}
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        <div className="p-3 bg-zinc-50 border border-zinc-200 rounded-md space-y-2">
          <div className="flex items-start gap-2">
            {activeCitation.chunkType === 'table' ? (
              <Table2 className="h-4 w-4 text-teal-700 mt-0.5 shrink-0" />
            ) : (
              <FileText className="h-4 w-4 text-teal-700 mt-0.5 shrink-0" />
            )}
            <div className="min-w-0">
              <div className="text-xs font-medium text-zinc-950 break-words">
                {activeCitation.fileName}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <Badge variant="outline">v{activeCitation.version}</Badge>
                {activeCitation.pageNumber !== null && (
                  <Badge variant="outline">p.{activeCitation.pageNumber}</Badge>
                )}
                <Badge variant="secondary" className="capitalize">
                  {activeCitation.chunkType}
                </Badge>
              </div>
            </div>
          </div>

          {activeCitation.sectionTitle && (
            <div className="text-[11px] text-zinc-600 pt-2 border-t border-zinc-200">
              <span className="font-medium text-zinc-900">Section:</span>{' '}
              {activeCitation.sectionTitle}
            </div>
          )}
        </div>

        <div className="border border-zinc-200 rounded-md p-3.5 bg-white">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400 mb-2">
            Exact Excerpt
          </div>
          <div className="prose-rag text-xs overflow-x-auto">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>
              {activeCitation.snippet}
            </ReactMarkdown>
          </div>
        </div>
      </div>
    </aside>
  );
}
