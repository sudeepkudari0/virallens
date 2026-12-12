import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { requireAuth, type AuthedRequest } from '../middleware/auth.js';
import { handleRagChatStream } from '../rag/chat.js';

export const chatRouter = Router();
chatRouter.use(requireAuth);

const chatBodySchema = z.object({
  query: z.string().min(1).max(4000),
  conversationId: z.string().uuid().optional(),
  documentIds: z.array(z.string().uuid()).optional(),
  provider: z.enum(['openai', 'anthropic', 'gemini']).optional(),
});

chatRouter.post('/chat', async (req: AuthedRequest, res) => {
  const parsed = chatBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid chat request', details: parsed.error.flatten() });
    return;
  }

  const userId = req.userId!;
  const { query, documentIds, provider } = parsed.data;
  let conversationId = parsed.data.conversationId;

  if (conversationId) {
    const check = await pool.query<{ id: string }>(
      `SELECT id FROM conversations WHERE id = $1 AND user_id = $2`,
      [conversationId, userId]
    );
    if (!check.rows[0]) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
  } else {
    const title = query.trim().slice(0, 60) + (query.trim().length > 60 ? '...' : '');
    const created = await pool.query<{ id: string; title: string }>(
      `INSERT INTO conversations (user_id, title)
       VALUES ($1, $2)
       RETURNING id, title`,
      [userId, title]
    );
    conversationId = created.rows[0].id;
  }

  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  res.write(`${JSON.stringify({ type: 'conversation', conversationId })}\n`);

  const byok = {
    openaiApiKey: req.header('x-openai-key') || undefined,
    anthropicApiKey: req.header('x-anthropic-key') || undefined,
    geminiApiKey: req.header('x-gemini-key') || undefined,
    chatModel: req.header('x-chat-model') || undefined,
    embedModel: req.header('x-embed-model') || undefined,
  };

  await handleRagChatStream({
    res,
    userId,
    conversationId,
    query: query.trim(),
    documentIds,
    provider,
    byok,
  });
});

chatRouter.get('/conversations', async (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const { rows } = await pool.query(
    `SELECT id, title, created_at, updated_at
     FROM conversations
     WHERE user_id = $1
     ORDER BY updated_at DESC`,
    [userId]
  );
  res.json({ conversations: rows });
});

chatRouter.get('/conversations/:id', async (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const convId = req.params.id;

  const convRes = await pool.query(
    `SELECT id, title, created_at, updated_at
     FROM conversations
     WHERE id = $1 AND user_id = $2`,
    [convId, userId]
  );
  if (!convRes.rows[0]) {
    res.status(404).json({ error: 'Conversation not found' });
    return;
  }

  const msgRes = await pool.query(
    `SELECT id, role, content, citations, created_at
     FROM messages
     WHERE conversation_id = $1 AND user_id = $2
     ORDER BY created_at ASC`,
    [convId, userId]
  );

  res.json({
    conversation: convRes.rows[0],
    messages: msgRes.rows,
  });
});

chatRouter.delete('/conversations/:id', async (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const convId = req.params.id;

  const del = await pool.query(
    `DELETE FROM conversations WHERE id = $1 AND user_id = $2 RETURNING id`,
    [convId, userId]
  );
  if (!del.rows[0]) {
    res.status(404).json({ error: 'Conversation not found' });
    return;
  }
  res.json({ deleted: true });
});
