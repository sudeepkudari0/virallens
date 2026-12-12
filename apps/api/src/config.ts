import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config();

export const config = {
  port: Number(process.env.API_PORT || 4000),
  databaseUrl:
    process.env.DATABASE_URL ||
    'postgresql://virallens:virallens_dev_password@localhost:5432/virallens',
  jwtSecret: process.env.JWT_SECRET || 'dev-secret-change-in-prod',
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:3000',
  uploadDir: path.resolve(process.env.UPLOAD_DIR || './storage/uploads'),
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  openaiChatModel: process.env.OPENAI_CHAT_MODEL || 'gpt-4o-mini',
  openaiEmbedModel: process.env.OPENAI_EMBED_MODEL || 'text-embedding-3-small',
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || '',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  cohereApiKey: process.env.COHERE_API_KEY || '',
};
