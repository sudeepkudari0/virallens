'use client';

import { useEffect, useState } from 'react';
import { ArrowUpRight, FileText, History, Trash2, Upload } from 'lucide-react';
import { deleteDocument, getDocumentDetails, uploadDocument } from '@/lib/api';
import type { DocumentItem, DocumentVersion } from '@/lib/types';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';

interface DocumentModalProps {
  document: DocumentItem | null;
  onClose: () => void;
  onAskQuestion: (question: string, documentId: string) => void;
  onRefresh: () => void;
}

export function DocumentModal({
  document,
  onClose,
  onAskQuestion,
  onRefresh,
}: DocumentModalProps) {
  const [versions, setVersions] = useState<DocumentVersion[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploadingVersion, setUploadingVersion] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!document) return;
    setLoading(true);
    setError(null);
    getDocumentDetails(document.id)
      .then((res) => setVersions(res.versions))
      .catch((err) =>
        setError(err instanceof Error ? err.message : 'Failed to load details')
      )
      .finally(() => setLoading(false));
  }, [document]);

  async function handleUploadNewVersion(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !document) return;
    setUploadingVersion(true);
    setError(null);
    try {
      await uploadDocument(file, document.doc_group_id);
      onRefresh();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploadingVersion(false);
    }
  }

  async function handleHardDelete(allVersions: boolean) {
    if (!document) return;
    const msg = allVersions
      ? `Permanently delete "${document.file_name}" and ALL its versions? This cannot be undone.`
      : `Permanently delete v${document.version} of "${document.file_name}"? This cannot be undone.`;
    if (!window.confirm(msg)) return;

    setDeleting(true);
    try {
      await deleteDocument(document.id, allVersions);
      onRefresh();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Dialog open={Boolean(document)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-xl max-h-[85vh] flex flex-col p-0 gap-0">
        {document && (
          <>
            <DialogHeader className="px-5 py-4 border-b border-zinc-200">
              <div className="flex items-center gap-2 pr-6">
                <FileText className="h-4 w-4 text-teal-700 shrink-0" />
                <DialogTitle className="truncate">{document.file_name}</DialogTitle>
              </div>
              <DialogDescription>
                v{document.version} {document.is_latest ? '(Latest)' : ''} ·{' '}
                {document.chunk_count} chunks
                {document.page_count ? ` · ${document.page_count} pages` : ''}
              </DialogDescription>
            </DialogHeader>

            <div className="p-5 overflow-y-auto space-y-5">
              {error && (
                <div className="text-xs text-zinc-900 bg-zinc-100 border border-zinc-300 rounded-md px-3 py-2">
                  {error}
                </div>
              )}

              <div>
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 mb-1.5">
                  Summary
                </h4>
                <p className="text-xs text-zinc-700 leading-relaxed bg-zinc-50 border border-zinc-200 rounded-md p-3">
                  {document.summary ||
                    (document.status === 'processing'
                      ? 'Generating summary...'
                      : 'No summary available.')}
                </p>
              </div>

              {document.suggested_questions &&
                document.suggested_questions.length > 0 && (
                  <div>
                    <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 mb-2">
                      Suggested Questions
                    </h4>
                    <div className="space-y-1.5">
                      {document.suggested_questions.map((q, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => {
                            onAskQuestion(q, document.id);
                            onClose();
                          }}
                          className="w-full flex items-center justify-between gap-2 text-left text-xs px-3 py-2 rounded-md border border-zinc-200 hover:border-teal-600 hover:bg-teal-50/40 text-zinc-800 transition-colors cursor-pointer"
                        >
                          <span>{q}</span>
                          <ArrowUpRight className="h-3.5 w-3.5 text-teal-700 shrink-0" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

              <Separator />

              <div>
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                    <History className="h-3.5 w-3.5" />
                    Version History
                  </h4>
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-teal-700 text-white rounded-md hover:bg-teal-800 transition-colors cursor-pointer">
                    <Upload className="h-3 w-3" />
                    {uploadingVersion ? 'Uploading...' : 'Upload New Version'}
                    <input
                      type="file"
                      accept=".pdf,.docx,.md,.txt,.csv"
                      className="hidden"
                      disabled={uploadingVersion}
                      onChange={handleUploadNewVersion}
                    />
                  </label>
                </div>

                {loading ? (
                  <p className="text-xs text-zinc-400">Loading versions...</p>
                ) : (
                  <div className="border border-zinc-200 rounded-md divide-y divide-zinc-100">
                    {versions.map((v) => (
                      <div
                        key={v.id}
                        className="px-3 py-2 flex items-center justify-between text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono font-semibold text-zinc-900">
                            v{v.version}
                          </span>
                          {v.is_latest && <Badge variant="default">Latest</Badge>}
                          <span className="text-zinc-600 truncate">
                            {v.file_name}
                          </span>
                        </div>
                        <span className="text-[11px] text-zinc-400 shrink-0">
                          {v.chunk_count} chunks ·{' '}
                          {new Date(v.created_at).toLocaleDateString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="px-5 py-3 border-t border-zinc-200 bg-zinc-50/70 flex items-center justify-between rounded-b-lg">
              <Button
                variant="destructive"
                size="sm"
                disabled={deleting}
                onClick={() => handleHardDelete(true)}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Hard Delete All Versions
              </Button>
              <Button variant="outline" size="sm" onClick={onClose}>
                Close
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
