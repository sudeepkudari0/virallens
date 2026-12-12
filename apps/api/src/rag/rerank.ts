import { config } from '../config.js';
import { completeChat, type ByokKeys } from '../llm/client.js';
import type { RetrievedChunk } from './retrieve.js';

export interface RerankedChunk extends RetrievedChunk {
  rerankScore: number;
}

export interface RerankResult {
  chunks: RerankedChunk[];
  abstain: boolean;
}

export async function rerankCandidates(params: {
  query: string;
  candidates: RetrievedChunk[];
  topN?: number;
  provider?: string;
  byok?: ByokKeys;
}): Promise<RerankResult> {
  const { query, candidates, topN = 6, provider, byok } = params;

  if (candidates.length === 0) {
    return { chunks: [], abstain: true };
  }

  // 1. Cohere Rerank if COHERE_API_KEY is configured
  if (config.cohereApiKey) {
    try {
      const res = await fetch('https://api.cohere.com/v2/rerank', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.cohereApiKey}`,
        },
        body: JSON.stringify({
          model: 'rerank-v3.5',
          query,
          documents: candidates.map((c) => c.contextualContent),
          top_n: Math.min(topN, candidates.length),
        }),
      });

      if (res.ok) {
        const data = (await res.json()) as {
          results: Array<{ index: number; relevance_score: number }>;
        };
        const ranked: RerankedChunk[] = data.results.map((r) => ({
          ...candidates[r.index],
          rerankScore: r.relevance_score,
        }));

        const bestScore = ranked[0]?.rerankScore ?? 0;
        if (bestScore < 0.12) {
          return { chunks: [], abstain: true };
        }
        return {
          chunks: ranked.filter((c) => c.rerankScore >= 0.08),
          abstain: false,
        };
      }
    } catch (err) {
      console.warn('Cohere rerank failed, falling back to LLM/score rerank:', err);
    }
  }

  // 2. Fast pre-filter check: if top dense score is very low AND no sparse match, abstain early
  const maxDense = Math.max(...candidates.map((c) => c.denseScore));
  const maxSparse = Math.max(...candidates.map((c) => c.sparseScore));
  if (maxDense < 0.22 && maxSparse <= 0) {
    return { chunks: [], abstain: true };
  }

  // 3. LLM cross-check reranker on top 12 RRF candidates
  const shortlist = candidates.slice(0, 12);
  try {
    const formatted = shortlist
      .map(
        (c, idx) =>
          `[${idx}] (${c.fileName}, v${c.version}, p.${c.pageNumber ?? '?'}): ${c.content.slice(0, 450)}`
      )
      .join('\n\n');

    const raw = await completeChat({
      system:
        'You are a relevance judge for a RAG system. Given a user question and numbered candidate passages, return ONLY a JSON array of objects { "index": number, "score": number } where score is 0.0 to 1.0 indicating how directly the passage helps answer the question. Omit passages with score < 0.2. Sort descending by score. No markdown.',
      user: `Question: ${query}\n\nPassages:\n${formatted}`,
      provider,
      byok,
      temperature: 0,
      maxTokens: 300,
    });

    const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const parsed = JSON.parse(cleaned) as Array<{ index: number; score: number }>;

    if (Array.isArray(parsed)) {
      const valid = parsed
        .filter(
          (item) =>
            typeof item.index === 'number' &&
            item.index >= 0 &&
            item.index < shortlist.length &&
            typeof item.score === 'number' &&
            item.score >= 0.25
        )
        .sort((a, b) => b.score - a.score)
        .slice(0, topN);

      if (valid.length === 0) {
        return { chunks: [], abstain: true };
      }

      return {
        chunks: valid.map((v) => ({
          ...shortlist[v.index],
          rerankScore: v.score,
        })),
        abstain: false,
      };
    }
  } catch {
    // Fall through to deterministic RRF + dense score ranking
  }

  const fallback = shortlist
    .filter((c) => c.denseScore >= 0.25 || c.sparseScore > 0)
    .slice(0, topN)
    .map((c) => ({
      ...c,
      rerankScore: c.rrfScore,
    }));

  if (fallback.length === 0) {
    return { chunks: [], abstain: true };
  }

  return { chunks: fallback, abstain: false };
}
