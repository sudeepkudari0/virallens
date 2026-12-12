import { pool, withTransaction } from '../db/pool.js';
import { completeChat, embedTexts, type ByokKeys } from '../llm/client.js';
import { parseDocumentFile } from './parser.js';
import { chunkDocument, type DocumentChunk } from './chunker.js';

export interface IngestParams {
  documentId: string;
  userId: string;
  docGroupId: string;
  fileName: string;
  version: number;
  storagePath: string;
  byok?: ByokKeys;
}

function formatVector(vec: number[]): string {
  return `[${vec.join(',')}]`;
}

async function generateDiscoveryMetadata(
  fileName: string,
  chunks: DocumentChunk[],
  byok?: ByokKeys
): Promise<{ summary: string; questions: string[] }> {
  const sampleText = chunks
    .slice(0, 8)
    .map((c) => c.content)
    .join('\n\n')
    .slice(0, 5000);

  if (!sampleText.trim()) {
    return {
      summary: `Uploaded document "${fileName}" with no extractable text.`,
      questions: [],
    };
  }

  try {
    const raw = await completeChat({
      system:
        'You summarize uploaded documents for a workspace UI. Return ONLY valid JSON with keys "summary" (2-3 concise sentences describing what the document covers) and "questions" (an array of 3-4 specific, useful starter questions a reader could ask about this document). No markdown fences.',
      user: `Document filename: ${fileName}\n\nExcerpts:\n${sampleText}`,
      byok,
      temperature: 0.2,
      maxTokens: 400,
    });

    const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const parsed = JSON.parse(cleaned) as {
      summary?: string;
      questions?: string[];
    };

    return {
      summary:
        typeof parsed.summary === 'string' && parsed.summary.trim()
          ? parsed.summary.trim()
          : `Summary of ${fileName}.`,
      questions: Array.isArray(parsed.questions)
        ? parsed.questions.filter((q): q is string => typeof q === 'string').slice(0, 4)
        : [],
    };
  } catch {
    return {
      summary: `Indexed "${fileName}" (${chunks.length} chunks).`,
      questions: [
        `What are the key takeaways in ${fileName}?`,
        `Summarize the main tables or figures in ${fileName}.`,
      ],
    };
  }
}

export async function ingestDocument(params: IngestParams): Promise<void> {
  const { documentId, userId, docGroupId, fileName, version, storagePath, byok } = params;

  try {
    const parsed = await parseDocumentFile(storagePath);
    const chunks = chunkDocument(parsed.blocks, { fileName, version });

    if (chunks.length === 0) {
      throw new Error('No readable text or tables could be extracted from this file.');
    }

    const textsToEmbed = chunks.map((c) => c.contextualContent);
    const embeddings = await embedTexts(textsToEmbed, byok);

    if (embeddings.length !== chunks.length) {
      throw new Error('Embedding count mismatch');
    }

    const discovery = await generateDiscoveryMetadata(fileName, chunks, byok);

    await withTransaction(async (client) => {
      // Guard: if document was hard-deleted mid-ingestion, abort cleanly
      const exists = await client.query(
        `SELECT id FROM documents WHERE id = $1 AND user_id = $2`,
        [documentId, userId]
      );
      if (!exists.rows[0]) return;

      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        const vec = formatVector(embeddings[i]);
        await client.query(
          `INSERT INTO chunks (
             document_id, user_id, doc_group_id, chunk_index,
             page_number, section_title, chunk_type,
             content, contextual_content, token_count, embedding
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::vector)`,
          [
            documentId,
            userId,
            docGroupId,
            chunk.chunkIndex,
            chunk.pageNumber,
            chunk.sectionTitle,
            chunk.chunkType,
            chunk.content,
            chunk.contextualContent,
            chunk.tokenCount,
            vec,
          ]
        );
      }

      await client.query(
        `UPDATE documents
         SET status = 'ready',
             page_count = $3,
             chunk_count = $4,
             summary = $5,
             suggested_questions = $6::jsonb
         WHERE id = $1 AND user_id = $2`,
        [
          documentId,
          userId,
          parsed.pageCount,
          chunks.length,
          discovery.summary,
          JSON.stringify(discovery.questions),
        ]
      );
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown ingestion error';
    console.error(`Ingestion failed for document ${documentId}:`, err);
    await pool
      .query(
        `UPDATE documents
         SET status = 'failed', error_message = $3
         WHERE id = $1 AND user_id = $2`,
        [documentId, userId, message]
      )
      .catch(() => {});
  }
}
