'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  fetchAiStatus,
  getByokSettings,
  getConversation,
  listConversations,
  listDocuments,
  setToken,
  streamRagChat,
} from '@/lib/api';
import type {
  ByokSettings,
  ChatMessageItem,
  Citation,
  ConversationItem,
  DocumentItem,
  User,
} from '@/lib/types';
import { Sidebar } from './Sidebar';
import { ChatArea } from './ChatArea';
import { SourceInspector } from './SourceInspector';
import { DocumentModal } from './DocumentModal';
import { SettingsDialog } from './SettingsDialog';

interface WorkspaceProps {
  user: User;
  onLogout: () => void;
}

export function Workspace({ user, onLogout }: WorkspaceProps) {
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(
    null
  );
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);

  const [inspectedDoc, setInspectedDoc] = useState<DocumentItem | null>(null);
  const [activeCitation, setActiveCitation] = useState<Citation | null>(null);
  const [inspectorCitations, setInspectorCitations] = useState<Citation[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const [hasServerKey, setHasServerKey] = useState(true);
  const [byok, setByok] = useState<ByokSettings>({});

  const refreshDocs = useCallback(async () => {
    try {
      const res = await listDocuments(false);
      setDocuments(res.documents);
    } catch {
      // Ignore transient poll errors
    }
  }, []);

  const refreshConversations = useCallback(async () => {
    try {
      const res = await listConversations();
      setConversations(res.conversations);
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    void refreshDocs();
    void refreshConversations();
    setByok(getByokSettings());
    fetchAiStatus()
      .then((res) => setHasServerKey(res.hasServerEmbeddingKey))
      .catch(() => {});
  }, [refreshDocs, refreshConversations]);

  const hasAiKey =
    hasServerKey || Boolean(byok.openaiApiKey || byok.geminiApiKey);

  // Poll while any document is still processing
  useEffect(() => {
    const hasProcessing = documents.some((d) => d.status === 'processing');
    if (!hasProcessing) return;
    const timer = setInterval(() => {
      void refreshDocs();
    }, 2500);
    return () => clearInterval(timer);
  }, [documents, refreshDocs]);

  async function handleSelectConversation(id: string) {
    setActiveConversationId(id);
    setActiveCitation(null);
    const res = await getConversation(id);
    setMessages(res.messages);
  }

  function handleNewChat() {
    setActiveConversationId(null);
    setMessages([]);
    setActiveCitation(null);
    setStatusText(null);
  }

  function handleToggleDocFilter(docId: string) {
    setSelectedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  }

  async function handleSend(query: string, overrideDocIds?: string[]) {
    const userMsgId = `u-${Date.now()}`;
    const assistantMsgId = `a-${Date.now()}`;

    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: 'user', content: query, citations: [] },
      { id: assistantMsgId, role: 'assistant', content: '', citations: [] },
    ]);
    setStreaming(true);
    setStatusText('Searching your documents...');

    const docFilter =
      overrideDocIds ?? (selectedDocIds.length > 0 ? selectedDocIds : undefined);

    try {
      await streamRagChat(
        {
          query,
          conversationId: activeConversationId || undefined,
          documentIds: docFilter,
        },
        (event) => {
          if (event.type === 'conversation') {
            setActiveConversationId(event.conversationId);
          } else if (event.type === 'status') {
            setStatusText(event.text);
          } else if (event.type === 'sources') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId ? { ...m, citations: event.citations } : m
              )
            );
          } else if (event.type === 'delta') {
            setStatusText(null);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, content: m.content + event.text }
                  : m
              )
            );
          } else if (event.type === 'error') {
            setStatusText(null);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, content: `Error: ${event.error}` }
                  : m
              )
            );
          } else if (event.type === 'done') {
            setStatusText(null);
          }
        }
      );
      void refreshConversations();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send message';
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId ? { ...m, content: `Error: ${msg}` } : m
        )
      );
    } finally {
      setStatusText(null);
      setStreaming(false);
    }
  }

  return (
    <div className="h-screen w-screen flex overflow-hidden bg-white">
      <Sidebar
        user={user}
        documents={documents}
        conversations={conversations}
        activeConversationId={activeConversationId}
        selectedDocIds={selectedDocIds}
        onToggleDocFilter={handleToggleDocFilter}
        onClearDocFilter={() => setSelectedDocIds([])}
        onSelectConversation={handleSelectConversation}
        onNewChat={handleNewChat}
        onInspectDocument={(doc) => setInspectedDoc(doc)}
        onRefreshDocs={refreshDocs}
        onRefreshConversations={refreshConversations}
        onOpenSettings={() => setShowSettings(true)}
        onLogout={() => {
          setToken(null);
          onLogout();
        }}
      />

      <ChatArea
        messages={messages}
        documents={documents}
        selectedDocIds={selectedDocIds}
        statusText={statusText}
        streaming={streaming}
        hasAiKey={hasAiKey}
        onOpenSettings={() => setShowSettings(true)}
        onSend={(q) => handleSend(q)}
        onSelectCitation={(citation, all) => {
          setActiveCitation(citation);
          setInspectorCitations(all);
        }}
      />

      <SourceInspector
        activeCitation={activeCitation}
        allCitations={inspectorCitations}
        onSelectCitation={(c) => setActiveCitation(c)}
        onClose={() => setActiveCitation(null)}
      />

      <DocumentModal
        document={inspectedDoc}
        onClose={() => setInspectedDoc(null)}
        onAskQuestion={(q, docId) => {
          setSelectedDocIds([docId]);
          void handleSend(q, [docId]);
        }}
        onRefresh={refreshDocs}
      />

      <SettingsDialog
        open={showSettings}
        onOpenChange={setShowSettings}
        onSaved={(updated) => setByok(updated)}
      />
    </div>
  );
}
