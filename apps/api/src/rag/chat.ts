import type { Response } from 'express';
import { pool } from '../db/pool.js';
import { streamChat, type ByokKeys, type ChatMessage } from '../llm/client.js';
import { hybridRetrieve } from './retrieve.js';
import { rerankCandidates } from './rerank.js';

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

function writeNdjson(res: Response, event: Record<string, unknown>): void {
  res.write(`${JSON.stringify(event)}\n`);
}

const STRICT_SYSTEM_PROMPT = `You are a precision document research assistant. Answer the user's question using ONLY the numbered source passages below.

STRICT RULES:
1. Every factual claim, number, date, or table value MUST include an inline citation like [1] or [2] matching the source number.
2. Do NOT use outside knowledge, assumptions, or extrapolation.
3. If the provided sources do not contain enough information to answer the question, you MUST respond with: "I couldn't find that in your uploaded documents." and briefly note what was missing.
4. When presenting tabular data, format it cleanly as a Markdown table and cite the source(s).
5. Be concise, accurate, and direct.`;

export async function handleRagChatStream(params: {
  res: Response;
  userId: string;
  conversationId: string;
  query: string;
  documentIds?: string[];
  provider?: string;
  byok?: ByokKeys;
}): Promise<void> {
  const { res, userId, conversationId, query, documentIds, provider, byok } = params;

  try {
    // Fetch recent conversation history (last 6 messages) for multi-turn context
    const historyRes = await pool.query<{ role: 'user' | 'assistant'; content: string }>(
      `SELECT role, content
       FROM messages
       WHERE conversation_id = $1 AND user_id = $2
       ORDER BY created_at DESC
       LIMIT 6`,
      [conversationId, userId]
    );
    const history: ChatMessage[] = historyRes.rows.reverse();

    // Save the user's message
    await pool.query(
      `INSERT INTO messages (conversation_id, user_id, role, content)
       VALUES ($1, $2, 'user', $3)`,
      [conversationId, userId, query]
    );

    writeNdjson(res, { type: 'status', text: 'Searching your documents...' });

    const { candidates, docCount } = await hybridRetrieve({
      userId,
      query,
      documentIds,
      topK: 25,
      byok,
    });

    if (docCount === 0) {
      const msg =
        "You don't have any indexed documents yet. Upload a PDF, DOCX, Markdown, TXT, or CSV file in the sidebar to get started.";
      writeNdjson(res, { type: 'sources', citations: [] });
      writeNdjson(res, { type: 'delta', text: msg });
      await pool.query(
        `INSERT INTO messages (conversation_id, user_id, role, content, citations)
         VALUES ($1, $2, 'assistant', $3, '[]'::jsonb)`,
        [conversationId, userId, msg]
      );
      writeNdjson(res, { type: 'done' });
      res.end();
      return;
    }

    writeNdjson(res, {
      type: 'status',
      text: `Verifying sources across ${docCount} ${docCount === 1 ? 'document' : 'documents'}...`,
    });

    const { chunks: reranked, abstain } = await rerankCandidates({
      query,
      candidates,
      topN: 6,
      provider,
      byok,
    });

    if (abstain || reranked.length === 0) {
      const refusal =
        "I couldn't find that in your uploaded documents. Try rephrasing your question or uploading a document that covers this topic.";
      writeNdjson(res, { type: 'sources', citations: [] });
      writeNdjson(res, { type: 'delta', text: refusal });
      await pool.query(
        `INSERT INTO messages (conversation_id, user_id, role, content, citations)
         VALUES ($1, $2, 'assistant', $3, '[]'::jsonb)`,
        [conversationId, userId, refusal]
      );
      await pool.query(
        `UPDATE conversations SET updated_at = now() WHERE id = $1 AND user_id = $2`,
        [conversationId, userId]
      );
      writeNdjson(res, { type: 'done' });
      res.end();
      return;
    }

    const citations: Citation[] = reranked.map((chunk, i) => ({
      index: i + 1,
      documentId: chunk.documentId,
      fileName: chunk.fileName,
      version: chunk.version,
      pageNumber: chunk.pageNumber,
      sectionTitle: chunk.sectionTitle,
      snippet: chunk.content,
      chunkType: chunk.chunkType,
    }));

    writeNdjson(res, { type: 'sources', citations });

    const contextBlock = reranked
      .map((chunk, i) => {
        const pageLabel = chunk.pageNumber !== null ? `Page ${chunk.pageNumber}` : 'N/A';
        return `[${i + 1}] File: ${chunk.fileName} (v${chunk.version}, ${pageLabel}, Section: ${chunk.sectionTitle})\n${chunk.content}`;
      })
      .join('\n\n---\n\n');

    const systemPrompt = `${STRICT_SYSTEM_PROMPT}\n\nSOURCES:\n${contextBlock}`;
    const messagesForLlm: ChatMessage[] = [
      ...history,
      { role: 'user', content: query },
    ];

    let fullAnswer = '';
    for await (const delta of streamChat({
      system: systemPrompt,
      messages: messagesForLlm,
      provider,
      byok,
      temperature: 0.1,
    })) {
      fullAnswer += delta;
      writeNdjson(res, { type: 'delta', text: delta });
    }

    await pool.query(
      `INSERT INTO messages (conversation_id, user_id, role, content, citations)
       VALUES ($1, $2, 'assistant', $3, $4::jsonb)`,
      [conversationId, userId, fullAnswer, JSON.stringify(citations)]
    );

    await pool.query(
      `UPDATE conversations SET updated_at = now() WHERE id = $1 AND user_id = $2`,
      [conversationId, userId]
    );

    writeNdjson(res, { type: 'done' });
    res.end();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Chat stream failed';
    console.error('Chat stream error:', err);
    writeNdjson(res, { type: 'error', error: message });
    res.end();
  }
}
