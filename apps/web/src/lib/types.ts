export interface User {
  id: string;
  email: string;
  name: string;
  created_at: string;
}

export interface DocumentItem {
  id: string;
  doc_group_id: string;
  group_slug?: string;
  group_name?: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  version: number;
  is_latest: boolean;
  status: 'processing' | 'ready' | 'failed';
  error_message: string | null;
  page_count: number | null;
  chunk_count: number;
  summary: string | null;
  suggested_questions: string[];
  created_at: string;
}

export interface DocumentVersion {
  id: string;
  file_name: string;
  version: number;
  is_latest: boolean;
  status: 'processing' | 'ready' | 'failed';
  chunk_count: number;
  created_at: string;
}

export interface Citation {
  index: number;
  documentId: string;
  fileName: string;
  version: number;
  pageNumber: number | null;
  sectionTitle: string;
  snippet: string;
  chunkType: 'text' | 'table';
}

export interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations: Citation[];
  created_at?: string;
}

export interface ConversationItem {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export type LLMProvider = 'openai' | 'anthropic' | 'gemini';

export interface ByokSettings {
  provider?: LLMProvider;
  openaiApiKey?: string;
  anthropicApiKey?: string;
  geminiApiKey?: string;
  chatModel?: string;
  embedModel?: string;
  modelsByProvider?: Partial<
    Record<LLMProvider, { chatModels: string[]; embedModels: string[] }>
  >;
}

export type NdjsonEvent =
  | { type: 'conversation'; conversationId: string }
  | { type: 'status'; text: string }
  | { type: 'sources'; citations: Citation[] }
  | { type: 'delta'; text: string }
  | { type: 'done' }
  | { type: 'error'; error: string };
