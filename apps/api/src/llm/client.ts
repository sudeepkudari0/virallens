import { config } from '../config.js';

export type LLMProvider = 'openai' | 'anthropic' | 'gemini';

export interface ByokKeys {
  openaiApiKey?: string;
  anthropicApiKey?: string;
  geminiApiKey?: string;
  chatModel?: string;
  embedModel?: string;
}

export interface VerifyProviderResult {
  valid: boolean;
  chatModels: string[];
  embedModels: string[];
  error?: string;
}

/**
 * Verify an API key directly against the provider and return available chat & embedding models.
 */
export async function verifyProviderKey(
  provider: LLMProvider,
  apiKey: string
): Promise<VerifyProviderResult> {
  const key = apiKey.trim();
  if (!key) {
    return { valid: false, chatModels: [], embedModels: [], error: 'API key is empty' };
  }

  try {
    if (provider === 'openai') {
      const res = await fetch('https://api.openai.com/v1/models', {
        headers: { Authorization: `Bearer ${key}` },
      });
      if (!res.ok) {
        const err = await res.text();
        return {
          valid: false,
          chatModels: [],
          embedModels: [],
          error: `OpenAI rejected key (${res.status}): ${err.slice(0, 140)}`,
        };
      }
      const data = (await res.json()) as { data?: Array<{ id: string }> };
      const ids = (data.data || []).map((m) => m.id);
      const chatModels = ids
        .filter((id) => /^(gpt-4|gpt-5|o1|o3|o4)/.test(id) && !id.includes('audio') && !id.includes('realtime'))
        .sort();
      const embedModels = ids.filter((id) => id.includes('embedding')).sort();

      return {
        valid: true,
        chatModels: chatModels.length > 0 ? chatModels : ['gpt-4o-mini', 'gpt-4o'],
        embedModels: embedModels.length > 0 ? embedModels : ['text-embedding-3-small', 'text-embedding-3-large'],
      };
    }

    if (provider === 'gemini') {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`
      );
      if (!res.ok) {
        const err = await res.text();
        return {
          valid: false,
          chatModels: [],
          embedModels: [],
          error: `Gemini rejected key (${res.status}): ${err.slice(0, 140)}`,
        };
      }
      const data = (await res.json()) as {
        models?: Array<{ name: string; supportedGenerationMethods?: string[] }>;
      };
      const models = data.models || [];
      const chatModels = models
        .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
        .map((m) => m.name.replace(/^models\//, ''))
        .filter((n) => n.startsWith('gemini-'))
        .sort();
      const embedModels = models
        .filter((m) => m.supportedGenerationMethods?.includes('embedContent'))
        .map((m) => m.name.replace(/^models\//, ''))
        .sort();

      return {
        valid: true,
        chatModels: chatModels.length > 0 ? chatModels : ['gemini-2.0-flash', 'gemini-2.5-flash'],
        embedModels: embedModels.length > 0 ? embedModels : ['gemini-embedding-001'],
      };
    }

    // Anthropic
    const res = await fetch('https://api.anthropic.com/v1/models', {
      headers: {
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
      },
    });
    if (!res.ok) {
      const err = await res.text();
      return {
        valid: false,
        chatModels: [],
        embedModels: [],
        error: `Anthropic rejected key (${res.status}): ${err.slice(0, 140)}`,
      };
    }
    const data = (await res.json()) as { data?: Array<{ id: string }> };
    const chatModels = (data.data || []).map((m) => m.id).sort();
    return {
      valid: true,
      chatModels:
        chatModels.length > 0
          ? chatModels
          : ['claude-3-5-sonnet-latest', 'claude-3-5-haiku-latest'],
      embedModels: [],
    };
  } catch (err) {
    return {
      valid: false,
      chatModels: [],
      embedModels: [],
      error: err instanceof Error ? err.message : 'Verification request failed',
    };
  }
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

function getKey(provider: LLMProvider, byok?: ByokKeys): string {
  if (provider === 'openai') {
    return byok?.openaiApiKey?.trim() || config.openaiApiKey;
  }
  if (provider === 'anthropic') {
    return byok?.anthropicApiKey?.trim() || config.anthropicApiKey;
  }
  return byok?.geminiApiKey?.trim() || config.geminiApiKey;
}

export function resolveProvider(preferred?: string, byok?: ByokKeys): LLMProvider {
  if (preferred === 'openai' || preferred === 'anthropic' || preferred === 'gemini') {
    if (getKey(preferred, byok)) return preferred;
  }
  if (getKey('openai', byok)) return 'openai';
  if (getKey('anthropic', byok)) return 'anthropic';
  if (getKey('gemini', byok)) return 'gemini';
  throw new Error(
    'No LLM API key configured. Set OPENAI_API_KEY in .env or provide a BYOK key in Settings.'
  );
}

/**
 * Batch-embed texts into 1536-dimensional vectors using raw fetch().
 * Prefers OpenAI text-embedding-3-small; falls back to Gemini embedding with outputDimensionality=1536.
 */
export async function embedTexts(texts: string[], byok?: ByokKeys): Promise<number[][]> {
  if (texts.length === 0) return [];

  const openaiKey = getKey('openai', byok);
  const geminiKey = getKey('gemini', byok);

  if (openaiKey) {
    const batchSize = 64;
    const allEmbeddings: number[][] = [];

    for (let i = 0; i < texts.length; i += batchSize) {
      const batch = texts.slice(i, i + batchSize);
      const res = await fetch('https://api.openai.com/v1/embeddings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openaiKey}`,
        },
        body: JSON.stringify({
          model: byok?.embedModel || config.openaiEmbedModel,
          input: batch,
          dimensions: 1536,
        }),
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`OpenAI embeddings error (${res.status}): ${errText}`);
      }

      const data = (await res.json()) as {
        data: Array<{ index: number; embedding: number[] }>;
      };
      const sorted = [...data.data].sort((a, b) => a.index - b.index);
      for (const item of sorted) {
        allEmbeddings.push(item.embedding);
      }
    }
    return allEmbeddings;
  }

  if (geminiKey) {
    const gemEmbedModel = byok?.embedModel?.includes('gemini') || byok?.embedModel?.includes('embedding')
      ? byok.embedModel
      : 'gemini-embedding-001';
    const allEmbeddings: number[][] = [];
    for (const text of texts) {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(gemEmbedModel)}:embedContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            content: { parts: [{ text }] },
            outputDimensionality: 1536,
          }),
        }
      );

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Gemini embeddings error (${res.status}): ${errText}`);
      }

      const data = (await res.json()) as { embedding: { values: number[] } };
      allEmbeddings.push(data.embedding.values);
    }
    return allEmbeddings;
  }

  throw new Error(
    'An OpenAI or Gemini API key is required to generate embeddings. Add one in .env or Settings.'
  );
}

/**
 * Non-streaming chat completion using raw fetch().
 */
export async function completeChat(params: {
  system: string;
  user: string;
  provider?: string;
  byok?: ByokKeys;
  temperature?: number;
  maxTokens?: number;
}): Promise<string> {
  const provider = resolveProvider(params.provider, params.byok);
  const apiKey = getKey(provider, params.byok);
  const temperature = params.temperature ?? 0.2;
  const maxTokens = params.maxTokens ?? 1024;

  if (provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: params.byok?.chatModel || config.openaiChatModel,
        temperature,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: params.system },
          { role: 'user', content: params.user },
        ],
      }),
    });

    if (!res.ok) {
      throw new Error(`OpenAI error (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as {
      choices: Array<{ message: { content: string } }>;
    };
    return data.choices[0]?.message?.content?.trim() || '';
  }

  if (provider === 'anthropic') {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: params.byok?.chatModel || 'claude-3-5-haiku-latest',
        max_tokens: maxTokens,
        temperature,
        system: params.system,
        messages: [{ role: 'user', content: params.user }],
      }),
    });

    if (!res.ok) {
      throw new Error(`Anthropic error (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as {
      content: Array<{ type: string; text?: string }>;
    };
    return data.content.find((c) => c.type === 'text')?.text?.trim() || '';
  }

  // Gemini
  const gemModel = params.byok?.chatModel || 'gemini-2.0-flash';
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(gemModel)}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: params.system }] },
        contents: [{ role: 'user', parts: [{ text: params.user }] }],
        generationConfig: { temperature, maxOutputTokens: maxTokens },
      }),
    }
  );

  if (!res.ok) {
    throw new Error(`Gemini error (${res.status}): ${await res.text()}`);
  }
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
}

/**
 * Streaming chat completion using raw fetch() + SSE parsing.
 */
export async function* streamChat(params: {
  system: string;
  messages: ChatMessage[];
  provider?: string;
  byok?: ByokKeys;
  temperature?: number;
}): AsyncGenerator<string> {
  const provider = resolveProvider(params.provider, params.byok);
  const apiKey = getKey(provider, params.byok);
  const temperature = params.temperature ?? 0.1;

  let res: Response;

  if (provider === 'openai') {
    res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: params.byok?.chatModel || config.openaiChatModel,
        temperature,
        stream: true,
        messages: [
          { role: 'system', content: params.system },
          ...params.messages,
        ],
      }),
    });
  } else if (provider === 'anthropic') {
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: params.byok?.chatModel || 'claude-3-5-sonnet-latest',
        max_tokens: 2048,
        temperature,
        stream: true,
        system: params.system,
        messages: params.messages,
      }),
    });
  } else {
    const gemModel = params.byok?.chatModel || 'gemini-2.0-flash';
    res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(gemModel)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: params.system }] },
          contents: params.messages.map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.content }],
          })),
          generationConfig: { temperature, maxOutputTokens: 2048 },
        }),
      }
    );
  }

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => 'Unknown error');
    throw new Error(`${provider} streaming error (${res.status}): ${errText}`);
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

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;

      try {
        const json = JSON.parse(payload) as Record<string, unknown>;
        if (provider === 'openai') {
          const choices = json.choices as Array<{ delta?: { content?: string } }> | undefined;
          const delta = choices?.[0]?.delta?.content;
          if (delta) yield delta;
        } else if (provider === 'anthropic') {
          if (json.type === 'content_block_delta') {
            const deltaObj = json.delta as { text?: string } | undefined;
            if (deltaObj?.text) yield deltaObj.text;
          }
        } else {
          const candidates = json.candidates as
            | Array<{ content?: { parts?: Array<{ text?: string }> } }>
            | undefined;
          const text = candidates?.[0]?.content?.parts?.[0]?.text;
          if (text) yield text;
        }
      } catch {
        // Ignore partial/non-JSON SSE lines
      }
    }
  }
}
