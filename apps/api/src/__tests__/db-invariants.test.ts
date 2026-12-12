import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureSchema, pool, withTransaction } from '../db/pool.js';

describe('DB Invariants: Tenant Isolation, Versioning & Hard Delete', () => {
  let dbReady = false;
  let userAId: string;
  let userBId: string;
  let tmpDir: string;

  beforeAll(async () => {
    try {
      await ensureSchema();
      dbReady = true;
      tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'virallens-test-'));

      const resA = await pool.query<{ id: string }>(
        `INSERT INTO users (email, password_hash, name)
         VALUES ($1, 'hash', 'User A')
         RETURNING id`,
        [`usera-${Date.now()}@test.local`]
      );
      const resB = await pool.query<{ id: string }>(
        `INSERT INTO users (email, password_hash, name)
         VALUES ($1, 'hash', 'User B')
         RETURNING id`,
        [`userb-${Date.now()}@test.local`]
      );
      userAId = resA.rows[0].id;
      userBId = resB.rows[0].id;
    } catch {
      dbReady = false;
    }
  });

  afterAll(async () => {
    if (dbReady) {
      await pool.query(`DELETE FROM users WHERE id IN ($1, $2)`, [userAId, userBId]);
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
    await pool.end();
  });

  it('enforces tenant isolation, version superseding, and cascading hard delete', async () => {
    if (!dbReady) {
      console.warn('Skipping DB integration test: Postgres not reachable');
      return;
    }

    // 1. Create a doc group for User A and upload v1
    const groupRes = await pool.query<{ id: string }>(
      `INSERT INTO doc_groups (user_id, slug, display_name)
       VALUES ($1, 'contract.pdf', 'Contract.pdf')
       RETURNING id`,
      [userAId]
    );
    const groupId = groupRes.rows[0].id;

    const v1Path = path.join(tmpDir, 'v1.txt');
    await fs.writeFile(v1Path, 'v1 content');

    const v1Res = await pool.query<{ id: string }>(
      `INSERT INTO documents (user_id, doc_group_id, file_name, mime_type, file_size, storage_path, version, is_latest, status)
       VALUES ($1, $2, 'Contract.pdf', 'text/plain', 10, $3, 1, true, 'ready')
       RETURNING id`,
      [userAId, groupId, v1Path]
    );
    const v1Id = v1Res.rows[0].id;

    await pool.query(
      `INSERT INTO chunks (document_id, user_id, doc_group_id, chunk_index, content, contextual_content, token_count)
       VALUES ($1, $2, $3, 0, 'Old fee is $100', '[File: Contract.pdf | v1] Old fee is $100', 10)`,
      [v1Id, userAId, groupId]
    );

    // 2. Upload v2 in a transaction: supersedes v1
    const v2Path = path.join(tmpDir, 'v2.txt');
    await fs.writeFile(v2Path, 'v2 content');

    const v2Id = await withTransaction(async (client) => {
      await client.query(
        `UPDATE documents SET is_latest = false WHERE doc_group_id = $1 AND user_id = $2`,
        [groupId, userAId]
      );
      const ins = await client.query<{ id: string }>(
        `INSERT INTO documents (user_id, doc_group_id, file_name, mime_type, file_size, storage_path, version, is_latest, status)
         VALUES ($1, $2, 'Contract.pdf', 'text/plain', 10, $3, 2, true, 'ready')
         RETURNING id`,
        [userAId, groupId, v2Path]
      );
      return ins.rows[0].id;
    });

    await pool.query(
      `INSERT INTO chunks (document_id, user_id, doc_group_id, chunk_index, content, contextual_content, token_count)
       VALUES ($1, $2, $3, 0, 'New fee is $250', '[File: Contract.pdf | v2] New fee is $250', 10)`,
      [v2Id, userAId, groupId]
    );

    // Verify RAG query for User A only sees v2
    const userARetrieval = await pool.query<{ content: string }>(
      `SELECT c.content
       FROM chunks c
       JOIN documents d ON d.id = c.document_id
       WHERE c.user_id = $1 AND d.user_id = $1 AND d.is_latest = true`,
      [userAId]
    );
    expect(userARetrieval.rows).toHaveLength(1);
    expect(userARetrieval.rows[0].content).toBe('New fee is $250');

    // Verify Tenant Isolation: User B sees ZERO chunks
    const userBRetrieval = await pool.query(
      `SELECT c.content
       FROM chunks c
       JOIN documents d ON d.id = c.document_id
       WHERE c.user_id = $1 AND d.user_id = $1 AND d.is_latest = true`,
      [userBId]
    );
    expect(userBRetrieval.rows).toHaveLength(0);

    // 3. Hard delete doc_group cascades to all documents and chunks
    await pool.query(`DELETE FROM doc_groups WHERE id = $1 AND user_id = $2`, [
      groupId,
      userAId,
    ]);

    const remainingChunks = await pool.query(
      `SELECT id FROM chunks WHERE doc_group_id = $1`,
      [groupId]
    );
    expect(remainingChunks.rows).toHaveLength(0);
  });
});
