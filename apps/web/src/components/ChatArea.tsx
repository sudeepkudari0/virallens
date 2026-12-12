'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowUp, ArrowUpRight, FileText, Loader2 } from 'lucide-react';
import type { ChatMessageItem, Citation, DocumentItem } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { MarkdownMessage } from './MarkdownMessage';

interface ChatAreaProps {
  messages: ChatMessageItem[];
  documents: DocumentItem[];
  selectedDocIds: string[];
  statusText: string | null;
  streaming: boolean;
  hasAiKey: boolean;
  onOpenSettings: () => void;
  onSend: (query: string) => void;
  onSelectCitation: (citation: Citation, allCitations: Citation[]) => void;
}

export function ChatArea({
  messages,
  documents,
  selectedDocIds,
  statusText,
  streaming,
  hasAiKey,
  onOpenSettings,
  onSend,
  onSelectCitation,
}: ChatAreaProps) {
  const [input, setInput] = useState('');
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, statusText]);

  const readyDocs = documents.filter((d) => d.is_latest && d.status === 'ready');
  const scopedDocs =
    selectedDocIds.length > 0
      ? readyDocs.filter((d) => selectedDocIds.includes(d.id))
      : readyDocs;

  const starterCards: Array<{ fileName: string; question: string }> = [];
  for (const doc of scopedDocs) {
    if (Array.isArray(doc.suggested_questions)) {
      for (const q of doc.suggested_questions.slice(0, 2)) {
        starterCards.push({ fileName: doc.file_name, question: q });
      }
    }
    if (starterCards.length >= 6) break;
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || streaming) return;
    setInput('');
    onSend(trimmed);
  }

  return (
    <div className="flex-1 flex flex-col h-full min-w-0 bg-white">
      {/* Minimal Header */}
      <header className="px-6 py-3 border-b border-zinc-200 flex items-center justify-between">
        <div className="text-xs text-zinc-500">
          {selectedDocIds.length > 0 ? (
            <span>
              Scope:{' '}
              <span className="font-medium text-zinc-950">
                {selectedDocIds.length} selected{' '}
                {selectedDocIds.length === 1 ? 'document' : 'documents'}
              </span>
            </span>
          ) : (
            <span>
              Scope:{' '}
              <span className="font-medium text-zinc-950">
                {readyDocs.length} latest{' '}
                {readyDocs.length === 1 ? 'document' : 'documents'}
              </span>
            </span>
          )}
        </div>
        <div className="text-[11px] text-zinc-400">
          Grounded citations · Strict refusal
        </div>
      </header>

      {!hasAiKey && (
        <div className="px-6 py-2.5 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-xs text-amber-900">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-700 shrink-0" />
            <span>
              No AI API key configured. Add an OpenAI or Gemini key to index
              documents and chat.
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="text-xs font-semibold text-teal-800 hover:text-teal-950 underline underline-offset-2 shrink-0 cursor-pointer"
          >
            Add API keys →
          </button>
        </div>
      )}

      {/* Document-style Thread or Editorial Empty State */}
      <div className="flex-1 overflow-y-auto px-6 py-8">
        {messages.length === 0 ? (
          <div className="max-w-2xl mx-auto mt-10">
            <div className="mb-8">
              <h1 className="text-lg font-semibold tracking-tight text-zinc-950">
                Document Q&A
              </h1>
              <p className="text-xs text-zinc-500 mt-1">
                Ask questions across your latest document versions. Answers are
                cited inline to exact pages and tables.
              </p>
            </div>

            {starterCards.length > 0 ? (
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400 mb-2.5">
                  Suggested Questions
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {starterCards.map((card, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => onSend(card.question)}
                      className="group text-left p-3 bg-white border border-zinc-200 hover:border-teal-600 hover:bg-teal-50/30 rounded-md transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400 mb-1">
                        <span className="inline-flex items-center gap-1 truncate">
                          <FileText className="h-3 w-3 shrink-0 text-teal-700" />
                          <span className="truncate">{card.fileName}</span>
                        </span>
                        <ArrowUpRight className="h-3 w-3 opacity-0 group-hover:opacity-100 text-teal-700 shrink-0 transition-opacity" />
                      </div>
                      <div className="text-xs font-medium text-zinc-800 leading-snug">
                        {card.question}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="p-4 border border-zinc-200 rounded-md bg-zinc-50/60 text-xs text-zinc-500">
                Upload a PDF, DOCX, Markdown, TXT, or CSV file in the sidebar to
                generate summaries and starter questions.
              </div>
            )}
          </div>
        ) : (
          <div className="max-w-3xl mx-auto divide-y divide-zinc-100">
            {messages.map((msg) => (
              <div key={msg.id} className="py-5 first:pt-0">
                <div
                  className={`text-[11px] font-semibold uppercase tracking-wider mb-1.5 ${
                    msg.role === 'assistant' ? 'text-teal-700' : 'text-zinc-400'
                  }`}
                >
                  {msg.role === 'user' ? 'You' : 'Answer'}
                </div>
                {msg.role === 'user' ? (
                  <div className="text-sm font-medium text-zinc-950 leading-relaxed">
                    {msg.content}
                  </div>
                ) : (
                  <MarkdownMessage
                    content={msg.content || (streaming ? '...' : '')}
                    citations={msg.citations || []}
                    onSelectCitation={onSelectCitation}
                  />
                )}
              </div>
            ))}

            {statusText && (
              <div className="py-4 flex items-center gap-2 text-xs text-teal-800">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-700" />
                <span>{statusText}</span>
              </div>
            )}

            <div ref={bottomRef} />
          </div>
        )}
      </div>

      {/* Clean Composer */}
      <div className="px-6 py-4 border-t border-zinc-200 bg-white">
        <form
          onSubmit={handleSubmit}
          className="max-w-3xl mx-auto flex items-center gap-2 border border-zinc-300 focus-within:border-teal-700 rounded-lg px-3 py-1.5 bg-white transition-colors"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={streaming}
            placeholder={
              readyDocs.length > 0
                ? 'Ask a question about your documents...'
                : 'Upload a document first, or ask a question...'
            }
            className="flex-1 py-1 text-sm bg-transparent text-zinc-950 placeholder:text-zinc-400 focus:outline-none"
          />
          <Button
            type="submit"
            size="icon"
            disabled={!input.trim() || streaming}
            aria-label="Send question"
          >
            <ArrowUp className="h-4 w-4" />
          </Button>
        </form>
      </div>
    </div>
  );
}
