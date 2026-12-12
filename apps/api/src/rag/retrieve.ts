import { pool } from '../db/pool.js';
import { embedTexts, type ByokKeys } from '../llm/client.js';

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  fileName: string;
  version: number;
  pageNumber: number | null;
  sectionTitle: string;
  chunkType: 'text' | 'table';
  content: string;
  contextualContent: string;
  denseScore: number;
  sparseScore: number;
  rrfScore: number;
}

export interface RankableItem {
  chunkId: string;
  denseRank?: number;
  sparseRank?: number;
}

/**
 * Pure Reciprocal Rank Fusion (RRF) helper.
 * Exported for unit testing.
 */
export function computeRrfScore(
  denseRank: number | undefined,
  sparseRank: number | undefined,
  k = 60
): number {
  let score = 0;
  if (denseRank !== undefined && denseRank > 0) {
    score += 1 / (k + denseRank);
  }
  if (sparseRank !== undefined && sparseRank > 0) {
    score += 1 / (k + sparseRank);
  }
  return score;
}

export async function hybridRetrieve(params: {
  userId: string;
  query: string;
  documentIds?: string[];
  topK?: number;
  byok?: ByokKeys;
}): Promise<{ candidates: RetrievedChunk[]; docCount: number }> {
  const { userId, query, documentIds, topK = 25, byok } = params;

  // Count how many active latest documents the user has (for status UX)
  const countRes = await pool.query<{ cnt: string }>(
    `SELECT COUNT(*)::text AS cnt
     FROM documents
     WHERE user_id = $1 AND is_latest = true AND status = 'ready'
     ${documentIds && documentIds.length > 0 ? 'AND id = ANY($2::uuid[])' : ''}`,
    documentIds && documentIds.length > 0 ? [userId, documentIds] : [userId]
  );
  const docCount = Number(countRes.rows[0]?.cnt || 0);

  if (docCount === 0) {
    return { candidates: [], docCount: 0 };
  }

  const [queryVec] = await embedTexts([query], byok);
  const vecLiteral = `[${queryVec.join(',')}]`;

  const hasDocFilter = Boolean(documentIds && documentIds.length > 0);

  // Run Dense Vector Search and Sparse Full-Text Search in parallel,
  // BOTH strictly scoped to user_id = $1 AND d.is_latest = true.
  const denseQuery = pool.query<{
    chunk_id: string;
    document_id: string;
    file_name: string;
    version: number;
    page_number: number | null;
    section_title: string;
    chunk_type: 'text' | 'table';
    content: string;
    contextual_content: string;
    dense_score: number;
  }>(
    `SELECT c.id AS chunk_id,
            c.document_id,
            d.file_name,
            d.version,
            c.page_number,
            COALESCE(c.section_title, 'Document') AS section_title,
            c.chunk_type,
            c.content,
            c.contextual_content,
            (1 - (c.embedding <=> $2::vector))::float AS dense_score
     FROM chunks c
     JOIN documents d ON d.id = c.document_id
     WHERE c.user_id = $1
       AND d.user_id = $1
       AND d.is_latest = true
       AND d.status = 'ready'
       AND c.embedding IS NOT NULL
       ${hasDocFilter ? 'AND d.id = ANY($3::uuid[])' : ''}
     ORDER BY c.embedding <=> $2::vector ASC
     LIMIT 30`,
    hasDocFilter ? [userId, vecLiteral, documentIds] : [userId, vecLiteral]
  );

  const sparseQuery = pool.query<{
    chunk_id: string;
    document_id: string;
    file_name: string;
    version: number;
    page_number: number | null;
    section_title: string;
    chunk_type: 'text' | 'table';
    content: string;
    contextual_content: string;
    sparse_score: number;
  }>(
    `SELECT c.id AS chunk_id,
            c.document_id,
            d.file_name,
            d.version,
            c.page_number,
            COALESCE(c.section_title, 'Document') AS section_title,
            c.chunk_type,
            c.content,
            c.contextual_content,
            ts_rank_cd(c.tsv, websearch_to_tsquery('english', $2))::float AS sparse_score
     FROM chunks c
     JOIN documents d ON d.id = c.document_id
     WHERE c.user_id = $1
       AND d.user_id = $1
       AND d.is_latest = true
       AND d.status = 'ready'
       AND c.tsv @@ websearch_to_tsquery('english', $2)
       ${hasDocFilter ? 'AND d.id = ANY($3::uuid[])' : ''}
     ORDER BY sparse_score DESC
     LIMIT 30`,
    hasDocFilter ? [userId, query, documentIds] : [userId, query]
  );

  const [denseRes, sparseRes] = await Promise.all([denseQuery, sparseQuery]);

  const map = new Map<
    string,
    RetrievedChunk & { denseRank?: number; sparseRank?: number }
  >();

  denseRes.rows.forEach((row, idx) => {
    map.set(row.chunk_id, {
      chunkId: row.chunk_id,
      documentId: row.document_id,
      fileName: row.file_name,
      version: row.version,
      pageNumber: row.page_number,
      sectionTitle: row.section_title,
      chunkType: row.chunk_type,
      content: row.content,
      contextualContent: row.contextual_content,
      denseScore: row.dense_score,
      sparseScore: 0,
      rrfScore: 0,
      denseRank: idx + 1,
    });
  });

  sparseRes.rows.forEach((row, idx) => {
    const existing = map.get(row.chunk_id);
    if (existing) {
      existing.sparseScore = row.sparse_score;
      existing.sparseRank = idx + 1;
    } else {
      map.set(row.chunk_id, {
        chunkId: row.chunk_id,
        documentId: row.document_id,
        fileName: row.file_name,
        version: row.version,
        pageNumber: row.page_number,
        sectionTitle: row.section_title,
        chunkType: row.chunk_type,
        content: row.content,
        contextualContent: row.contextual_content,
        denseScore: 0,
        sparseScore: row.sparse_score,
        rrfScore: 0,
        sparseRank: idx + 1,
      });
    }
  });

  const merged: RetrievedChunk[] = Array.from(map.values()).map((item) => ({
    chunkId: item.chunkId,
    documentId: item.documentId,
    fileName: item.fileName,
    version: item.version,
    pageNumber: item.pageNumber,
    sectionTitle: item.sectionTitle,
    chunkType: item.chunkType,
    content: item.content,
    contextualContent: item.contextualContent,
    denseScore: item.denseScore,
    sparseScore: item.sparseScore,
    rrfScore: computeRrfScore(item.denseRank, item.sparseRank),
  }));

  merged.sort((a, b) => b.rrfScore - a.rrfScore);
  return { candidates: merged.slice(0, topK), docCount };
}
