'use client';

import { useState } from 'react';
import {
  FileText,
  Info,
  Loader2,
  LogOut,
  MessageSquare,
  Plus,
  Settings,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  deleteConversation,
  deleteDocument,
  uploadDocument,
} from '@/lib/api';
import type {
  ConversationItem,
  DocumentItem,
  User,
} from '@/lib/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';

interface SidebarProps {
  user: User;
  documents: DocumentItem[];
  conversations: ConversationItem[];
  activeConversationId: string | null;
  selectedDocIds: string[];
  onToggleDocFilter: (docId: string) => void;
  onClearDocFilter: () => void;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onInspectDocument: (doc: DocumentItem) => void;
  onRefreshDocs: () => void;
  onRefreshConversations: () => void;
  onOpenSettings: () => void;
  onLogout: () => void;
}

export function Sidebar({
  user,
  documents,
  conversations,
  activeConversationId,
  selectedDocIds,
  onToggleDocFilter,
  onClearDocFilter,
  onSelectConversation,
  onNewChat,
  onInspectDocument,
  onRefreshDocs,
  onRefreshConversations,
  onOpenSettings,
  onLogout,
}: SidebarProps) {
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const latestDocs = documents.filter((d) => d.is_latest);

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploadError(null);
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        await uploadDocument(file);
      }
      onRefreshDocs();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  }

  async function handleQuickDeleteDoc(doc: DocumentItem) {
    if (
      !window.confirm(
        `Hard-delete "${doc.file_name}" (v${doc.version}) and all its indexed chunks?`
      )
    ) {
      return;
    }
    try {
      await deleteDocument(doc.id, false);
      onRefreshDocs();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Delete failed');
    }
  }

  async function handleDeleteConv(e: React.MouseEvent, id: string) {
    e.stopPropagation();
    await deleteConversation(id).catch(() => {});
    if (activeConversationId === id) {
      onNewChat();
    }
    onRefreshConversations();
  }

  return (
    <aside className="w-72 border-r border-zinc-200 bg-zinc-50/60 flex flex-col h-full shrink-0">
      {/* Header */}
      <div className="px-3.5 py-3 border-b border-zinc-200 bg-white flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="h-6 w-6 rounded bg-teal-700 text-white flex items-center justify-center">
            <FileText className="h-3.5 w-3.5" />
          </div>
          <span className="text-xs font-semibold tracking-tight text-zinc-950">
            ViralLens
          </span>
        </div>
        <Button variant="default" size="sm" onClick={onNewChat}>
          <Plus className="h-3.5 w-3.5" />
          New chat
        </Button>
      </div>

      {/* Compact Upload Dropzone */}
      <div className="p-3 border-b border-zinc-200">
        <label
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void handleFiles(e.dataTransfer.files);
          }}
          className={`flex items-center justify-center gap-2 border border-dashed rounded-md px-3 py-2.5 text-xs transition-colors cursor-pointer ${
            dragging
              ? 'border-teal-700 bg-teal-50 text-teal-900'
              : 'border-zinc-300 bg-white hover:border-teal-500 hover:bg-teal-50/30 text-zinc-700'
          }`}
        >
          {uploading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-700" />
          ) : (
            <Upload className="h-3.5 w-3.5 text-teal-700" />
          )}
          <span className="font-medium">
            {uploading ? 'Uploading...' : 'Upload PDF, DOCX, MD, CSV'}
          </span>
          <input
            type="file"
            multiple
            accept=".pdf,.docx,.md,.txt,.csv"
            className="hidden"
            disabled={uploading}
            onChange={(e) => {
              void handleFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </label>
        {uploadError && (
          <p className="mt-2 text-[11px] text-zinc-900 bg-zinc-100 border border-zinc-300 rounded px-2.5 py-1.5">
            {uploadError}
          </p>
        )}
      </div>

      {/* Scrollable Library + Conversations */}
      <div className="flex-1 overflow-y-auto divide-y divide-zinc-200/70">
        {/* Document Library */}
        <div className="p-3">
          <div className="flex items-center justify-between mb-2 px-1">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Documents ({latestDocs.length})
            </span>
            {selectedDocIds.length > 0 && (
              <button
                type="button"
                onClick={onClearDocFilter}
                className="text-[11px] font-medium text-zinc-700 hover:text-zinc-950 underline cursor-pointer"
              >
                Clear ({selectedDocIds.length})
              </button>
            )}
          </div>

          {latestDocs.length === 0 ? (
            <p className="text-xs text-zinc-400 px-1 py-2">
              No documents uploaded.
            </p>
          ) : (
            <div className="space-y-1">
              {latestDocs.map((doc) => {
                const isSelected = selectedDocIds.includes(doc.id);
                return (
                  <div
                    key={doc.id}
                    className={`group rounded-md border px-2.5 py-2 transition-colors ${
                      isSelected
                        ? 'border-teal-600 bg-teal-50/40'
                        : 'border-transparent hover:border-zinc-200 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <Checkbox
                        checked={isSelected}
                        disabled={doc.status !== 'ready'}
                        onCheckedChange={() => onToggleDocFilter(doc.id)}
                        className="mt-0.5"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-medium text-zinc-900 truncate">
                            {doc.file_name}
                          </span>
                          <Badge variant="outline" className="shrink-0 font-mono">
                            v{doc.version}
                          </Badge>
                        </div>

                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-500">
                          {doc.status === 'processing' && (
                            <span className="inline-flex items-center gap-1">
                              <Loader2 className="h-2.5 w-2.5 animate-spin" />
                              Indexing
                            </span>
                          )}
                          {doc.status === 'ready' && (
                            <span className="inline-flex items-center gap-1.5">
                              <span className="h-1.5 w-1.5 rounded-full bg-teal-600" />
                              {doc.chunk_count} chunks
                            </span>
                          )}
                          {doc.status === 'failed' && (
                            <span
                              className="inline-flex items-center gap-1.5 text-zinc-700"
                              title={doc.error_message || 'Failed'}
                            >
                              <span className="h-1.5 w-1.5 rounded-full bg-zinc-400" />
                              Failed
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                        <button
                          type="button"
                          onClick={() => onInspectDocument(doc)}
                          title="Summary & versions"
                          className="p-1 text-zinc-400 hover:text-zinc-900 rounded hover:bg-zinc-100 cursor-pointer"
                        >
                          <Info className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleQuickDeleteDoc(doc)}
                          title="Hard delete"
                          className="p-1 text-zinc-400 hover:text-zinc-900 rounded hover:bg-zinc-100 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Chat History */}
        <div className="p-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 mb-2 px-1">
            History ({conversations.length})
          </div>
          {conversations.length === 0 ? (
            <p className="text-xs text-zinc-400 px-1 py-2">No chats yet.</p>
          ) : (
            <div className="space-y-0.5">
              {conversations.map((conv) => (
                <div
                  key={conv.id}
                  onClick={() => onSelectConversation(conv.id)}
                  className={`group flex items-center justify-between px-2 py-1.5 rounded-md text-xs cursor-pointer transition-colors ${
                    activeConversationId === conv.id
                      ? 'bg-teal-50 text-teal-900 font-medium'
                      : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <MessageSquare className="h-3 w-3 text-zinc-400 shrink-0" />
                    <span className="truncate">{conv.title}</span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => handleDeleteConv(e, conv.id)}
                    className="opacity-0 group-hover:opacity-100 p-1 text-zinc-400 hover:text-zinc-900 rounded cursor-pointer"
                    title="Delete chat"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Footer */}
      <div className="px-3 py-2.5 border-t border-zinc-200 bg-white flex items-center justify-between">
        <div className="min-w-0">
          <div className="text-xs font-medium text-zinc-950 truncate">
            {user.name}
          </div>
          <div className="text-[11px] text-zinc-500 truncate">{user.email}</div>
        </div>
        <div className="flex items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            onClick={onOpenSettings}
            title="Model & API Keys"
          >
            <Settings className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={onLogout}
            title="Sign out"
          >
            <LogOut className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </aside>
  );
}
