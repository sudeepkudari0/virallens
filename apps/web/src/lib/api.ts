import type {
  ByokSettings,
  ChatMessageItem,
  ConversationItem,
  DocumentItem,
  DocumentVersion,
  NdjsonEvent,
  User,
} from './types';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
const TOKEN_KEY = 'virallens_token';
const BYOK_KEY = 'virallens_byok';

export function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export function getByokSettings(): ByokSettings {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(BYOK_KEY);
    return raw ? (JSON.parse(raw) as ByokSettings) : {};
  } catch {
    return {};
  }
}

export function saveByokSettings(settings: ByokSettings): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(BYOK_KEY, JSON.stringify(settings));
}

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) };
  const token = getToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const byok = getByokSettings();
  if (byok.openaiApiKey) headers['x-openai-key'] = byok.openaiApiKey;
  if (byok.anthropicApiKey) headers['x-anthropic-key'] = byok.anthropicApiKey;
  if (byok.geminiApiKey) headers['x-gemini-key'] = byok.geminiApiKey;
  if (byok.chatModel) headers['x-chat-model'] = byok.chatModel;
  if (byok.embedModel) headers['x-embed-model'] = byok.embedModel;
  return headers;
}

async function handleJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export async function signup(params: {
  name: string;
  email: string;
  password: string;
}): Promise<{ user: User; token: string }> {
  const res = await fetch(`${API_URL}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return handleJson(res);
}

export async function login(params: {
  email: string;
  password: string;
}): Promise<{ user: User; token: string }> {
  const res = await fetch(`${API_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return handleJson(res);
}

export async function fetchMe(): Promise<{ user: User }> {
  const res = await fetch(`${API_URL}/api/auth/me`, {
    headers: authHeaders(),
  });
  return handleJson(res);
}

export async function fetchAiStatus(): Promise<{
  hasServerEmbeddingKey: boolean;
  hasServerChatKey: boolean;
}> {
  const res = await fetch(`${API_URL}/api/ai-status`);
  return handleJson(res);
}

export async function verifyAiKey(params: {
  provider: 'openai' | 'anthropic' | 'gemini';
  apiKey: string;
}): Promise<{
  valid: boolean;
  chatModels: string[];
  embedModels: string[];
  error?: string;
}> {
  const res = await fetch(`${API_URL}/api/ai-verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  return data as {
    valid: boolean;
    chatModels: string[];
    embedModels: string[];
    error?: string;
  };
}

export async function listDocuments(latestOnly = false): Promise<{ documents: DocumentItem[] }> {
  const res = await fetch(`${API_URL}/api/documents?latestOnly=${latestOnly}`, {
    headers: authHeaders(),
  });
  return handleJson(res);
}

export async function getDocumentDetails(
  id: string
): Promise<{ document: DocumentItem; versions: DocumentVersion[] }> {
  const res = await fetch(`${API_URL}/api/documents/${id}`, {
    headers: authHeaders(),
  });
  return handleJson(res);
}

export async function uploadDocument(
  file: File,
  docGroupId?: string
): Promise<{ document: DocumentItem }> {
  const form = new FormData();
  form.append('file', file);
  if (docGroupId) {
    form.append('docGroupId', docGroupId);
  }

  const res = await fetch(`${API_URL}/api/documents`, {
    method: 'POST',
    headers: authHeaders(),
    body: form,
  });
  return handleJson(res);
}

export async function deleteDocument(
  id: string,
  allVersions = false
): Promise<{ deleted: boolean }> {
  const res = await fetch(`${API_URL}/api/documents/${id}?allVersions=${allVersions}`, {
    method: 'DELETE',
    headers: authHeaders(),
  });
  return handleJson(res);
}

export async function listConversations(): Promise<{ conversations: ConversationItem[] }> {
  const res = await fetch(`${API_URL}/api/conversations`, {
    headers: authHeaders(),
  });
  return handleJson(res);
}

export async function getConversation(
  id: string
): Promise<{ conversation: ConversationItem; messages: ChatMessageItem[] }> {
  const res = await fetch(`${API_URL}/api/conversations/${id}`, {
    headers: authHeaders(),
  });
  return handleJson(res);
}

export async function deleteConversation(id: string): Promise<{ deleted: boolean }> {
  const res = await fetch(`${API_URL}/api/conversations/${id}`, {
    method: 'DELETE',
    headers: authHeaders(),
  });
  return handleJson(res);
}

/**
 * Stream NDJSON events from POST /api/chat using res.body.getReader().
 */
export async function streamRagChat(
  params: {
    query: string;
    conversationId?: string;
    documentIds?: string[];
  },
  onEvent: (event: NdjsonEvent) => void
): Promise<void> {
  const byok = getByokSettings();
  const res = await fetch(`${API_URL}/api/chat`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      query: params.query,
      conversationId: params.conversationId,
      documentIds: params.documentIds,
      provider: byok.provider,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Chat failed (${res.status})`);
  }

  if (!res.body) {
    throw new Error('No response stream received');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed) as NdjsonEvent;
        onEvent(parsed);
      } catch {
        // Ignore malformed partial lines
      }
    }
  }

  if (buffer.trim()) {
    try {
      const parsed = JSON.parse(buffer.trim()) as NdjsonEvent;
      onEvent(parsed);
    } catch {
      // Ignore trailing non-JSON
    }
  }
}
