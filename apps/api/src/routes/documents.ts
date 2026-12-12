import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { pool, withTransaction } from '../db/pool.js';
import { requireAuth, type AuthedRequest } from '../middleware/auth.js';
import { ingestDocument } from '../rag/ingest.js';

export const documentsRouter = Router();

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.docx', '.md', '.txt', '.csv']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024, // 25 MB
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      cb(new Error(`Unsupported file type "${ext}". Allowed: .pdf, .docx, .md, .txt, .csv`));
      return;
    }
    cb(null, true);
  },
});

export function slugifyFileName(fileName: string): string {
  const base = fileName.trim().toLowerCase();
  return base
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'document';
}

function sanitizeFileName(fileName: string): string {
  return path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
}

documentsRouter.use(requireAuth);

// List user's documents (with optional ?latestOnly=true)
documentsRouter.get('/', async (req: AuthedRequest, res) => {
  const latestOnly = req.query.latestOnly === 'true';
  const userId = req.userId!;

  const { rows } = await pool.query(
    `SELECT d.id, d.doc_group_id, dg.slug AS group_slug, dg.display_name AS group_name,
            d.file_name, d.mime_type, d.file_size, d.version, d.is_latest,
            d.status, d.error_message, d.page_count, d.chunk_count,
            d.summary, d.suggested_questions, d.created_at
     FROM documents d
     JOIN doc_groups dg ON dg.id = d.doc_group_id
     WHERE d.user_id = $1
       ${latestOnly ? 'AND d.is_latest = true' : ''}
     ORDER BY d.created_at DESC`,
    [userId]
  );

  res.json({ documents: rows });
});

// Get single document + its version history
documentsRouter.get('/:id', async (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const docId = req.params.id;

  const { rows } = await pool.query(
    `SELECT d.id, d.doc_group_id, dg.slug AS group_slug, dg.display_name AS group_name,
            d.file_name, d.mime_type, d.file_size, d.version, d.is_latest,
            d.status, d.error_message, d.page_count, d.chunk_count,
            d.summary, d.suggested_questions, d.created_at
     FROM documents d
     JOIN doc_groups dg ON dg.id = d.doc_group_id
     WHERE d.id = $1 AND d.user_id = $2`,
    [docId, userId]
  );

  if (!rows[0]) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }

  const versionsResult = await pool.query(
    `SELECT id, file_name, version, is_latest, status, chunk_count, created_at
     FROM documents
     WHERE doc_group_id = $1 AND user_id = $2
     ORDER BY version DESC`,
    [rows[0].doc_group_id, userId]
  );

  res.json({
    document: rows[0],
    versions: versionsResult.rows,
  });
});

// Upload a new document or a new version of an existing document
documentsRouter.post('/', upload.single('file'), async (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const file = req.file;

  if (!file) {
    res.status(400).json({ error: 'No file uploaded' });
    return;
  }

  const explicitGroupId = typeof req.body?.docGroupId === 'string' ? req.body.docGroupId.trim() : '';
  const safeName = sanitizeFileName(file.originalname);
  const slug = slugifyFileName(file.originalname);

  const docId = crypto.randomUUID();
  const userDocDir = path.join(config.uploadDir, userId, docId);
  const storagePath = path.join(userDocDir, safeName);

  try {
    await fs.mkdir(userDocDir, { recursive: true });
    await fs.writeFile(storagePath, file.buffer);

    const createdDoc = await withTransaction(async (client) => {
      let groupId = explicitGroupId;

      if (groupId) {
        const groupCheck = await client.query<{ id: string }>(
          `SELECT id FROM doc_groups WHERE id = $1 AND user_id = $2`,
          [groupId, userId]
        );
        if (!groupCheck.rows[0]) {
          throw new Error('DOC_GROUP_NOT_FOUND');
        }
      } else {
        const upsertGroup = await client.query<{ id: string }>(
          `INSERT INTO doc_groups (user_id, slug, display_name)
           VALUES ($1, $2, $3)
           ON CONFLICT (user_id, slug) DO UPDATE SET display_name = EXCLUDED.display_name
           RETURNING id`,
          [userId, slug, file.originalname]
        );
        groupId = upsertGroup.rows[0].id;
      }

      const maxVerRes = await client.query<{ max_ver: number }>(
        `SELECT COALESCE(MAX(version), 0) AS max_ver
         FROM documents
         WHERE doc_group_id = $1 AND user_id = $2`,
        [groupId, userId]
      );
      const nextVersion = Number(maxVerRes.rows[0].max_ver) + 1;

      await client.query(
        `UPDATE documents
         SET is_latest = false
         WHERE doc_group_id = $1 AND user_id = $2 AND is_latest = true`,
        [groupId, userId]
      );

      const insertDoc = await client.query(
        `INSERT INTO documents (
           id, user_id, doc_group_id, file_name, mime_type, file_size,
           storage_path, version, is_latest, status
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true, 'processing')
         RETURNING id, doc_group_id, file_name, mime_type, file_size, version, is_latest,
                   status, chunk_count, summary, suggested_questions, created_at`,
        [
          docId,
          userId,
          groupId,
          file.originalname,
          file.mimetype || 'application/octet-stream',
          file.size,
          storagePath,
          nextVersion,
        ]
      );

      return insertDoc.rows[0];
    });

    const byok = {
      openaiApiKey: req.header('x-openai-key') || undefined,
      anthropicApiKey: req.header('x-anthropic-key') || undefined,
      geminiApiKey: req.header('x-gemini-key') || undefined,
      chatModel: req.header('x-chat-model') || undefined,
      embedModel: req.header('x-embed-model') || undefined,
    };

    // Run ingestion asynchronously so upload returns immediately
    void ingestDocument({
      documentId: createdDoc.id,
      userId,
      docGroupId: createdDoc.doc_group_id,
      fileName: createdDoc.file_name,
      version: createdDoc.version,
      storagePath,
      byok,
    });

    res.status(201).json({ document: createdDoc });
  } catch (err: unknown) {
    await fs.rm(userDocDir, { recursive: true, force: true }).catch(() => {});
    if (err instanceof Error && err.message === 'DOC_GROUP_NOT_FOUND') {
      res.status(404).json({ error: 'Document group not found' });
      return;
    }
    console.error('Upload error:', err);
    res.status(500).json({ error: 'Failed to upload document' });
  }
});

// Hard delete a document (or all versions in its group if ?allVersions=true)
documentsRouter.delete('/:id', async (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const docId = req.params.id;
  const allVersions = req.query.allVersions === 'true';

  try {
    const pathsToDelete = await withTransaction(async (client) => {
      const targetRes = await client.query<{
        id: string;
        doc_group_id: string;
        storage_path: string;
        is_latest: boolean;
      }>(
        `SELECT id, doc_group_id, storage_path, is_latest
         FROM documents
         WHERE id = $1 AND user_id = $2`,
        [docId, userId]
      );

      const target = targetRes.rows[0];
      if (!target) {
        return null;
      }

      if (allVersions) {
        const allDocs = await client.query<{ storage_path: string }>(
          `SELECT storage_path FROM documents WHERE doc_group_id = $1 AND user_id = $2`,
          [target.doc_group_id, userId]
        );
        // Deleting doc_group cascades to all documents and chunks
        await client.query(
          `DELETE FROM doc_groups WHERE id = $1 AND user_id = $2`,
          [target.doc_group_id, userId]
        );
        return allDocs.rows.map((r) => r.storage_path);
      }

      // Single version hard delete (cascades to chunks)
      await client.query(
        `DELETE FROM documents WHERE id = $1 AND user_id = $2`,
        [docId, userId]
      );

      if (target.is_latest) {
        const prevRes = await client.query<{ id: string }>(
          `SELECT id FROM documents
           WHERE doc_group_id = $1 AND user_id = $2
           ORDER BY version DESC
           LIMIT 1`,
          [target.doc_group_id, userId]
        );
        if (prevRes.rows[0]) {
          await client.query(
            `UPDATE documents SET is_latest = true WHERE id = $1 AND user_id = $2`,
            [prevRes.rows[0].id, userId]
          );
        } else {
          await client.query(
            `DELETE FROM doc_groups WHERE id = $1 AND user_id = $2`,
            [target.doc_group_id, userId]
          );
        }
      }

      return [target.storage_path];
    });

    if (!pathsToDelete) {
      res.status(404).json({ error: 'Document not found' });
      return;
    }

    for (const filePath of pathsToDelete) {
      const dir = path.dirname(filePath);
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }

    res.json({ deleted: true, count: pathsToDelete.length });
  } catch (err) {
    console.error('Hard delete error:', err);
    res.status(500).json({ error: 'Failed to delete document' });
  }
});
