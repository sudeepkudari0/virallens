import express from 'express';
import cors from 'cors';
import fs from 'node:fs/promises';
import { config } from './config.js';
import { ensureSchema, pool } from './db/pool.js';
import { authRouter } from './routes/auth.js';
import { documentsRouter } from './routes/documents.js';
import { chatRouter } from './routes/chat.js';
import { verifyProviderKey } from './llm/client.js';
import { z } from 'zod';

export function createApp() {
  const app = express();

  app.use(
    cors({
      origin: config.corsOrigin,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ ok: true, db: 'connected' });
    } catch {
      res.status(500).json({ ok: false, db: 'disconnected' });
    }
  });

  app.get('/api/ai-status', (_req, res) => {
    res.json({
      hasServerEmbeddingKey: Boolean(config.openaiApiKey || config.geminiApiKey),
      hasServerChatKey: Boolean(
        config.openaiApiKey || config.anthropicApiKey || config.geminiApiKey
      ),
    });
  });

  app.post('/api/ai-verify', async (req, res) => {
    const schema = z.object({
      provider: z.enum(['openai', 'anthropic', 'gemini']),
      apiKey: z.string().min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ valid: false, error: 'Provider and API key are required' });
      return;
    }
    const result = await verifyProviderKey(parsed.data.provider, parsed.data.apiKey);
    res.status(result.valid ? 200 : 400).json(result);
  });

  app.use('/api/auth', authRouter);
  app.use('/api/documents', documentsRouter);
  app.use('/api', chatRouter);

  app.use(
    (
      err: Error,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      console.error('Unhandled API error:', err);
      res.status(400).json({ error: err.message || 'Request failed' });
    }
  );

  return app;
}

async function main() {
  await fs.mkdir(config.uploadDir, { recursive: true });
  await ensureSchema();

  const app = createApp();
  app.listen(config.port, () => {
    console.log(`ViralLens API listening on http://localhost:${config.port}`);
  });
}

if (process.env.NODE_ENV !== 'test') {
  main().catch((err) => {
    console.error('Failed to start API server:', err);
    process.exit(1);
  });
}
