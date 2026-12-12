# ViralLens — Chat With Your Documents

A full-stack TypeScript **Retrieval-Augmented Generation (RAG)** workspace built **from scratch** (zero LangChain, LlamaIndex, or Vercel AI SDK) where users can sign up, upload table-heavy documents (`.pdf`, `.docx`, `.md`, `.txt`, `.csv`), manage document versions, and chat with strictly grounded inline citations.

---

## 1. Quick Start (One Command)

### Option A: Full Docker / Podman Compose
```bash
cp .env.example .env
# Add your OPENAI_API_KEY (or leave blank and enter a BYOK key in the UI Settings modal)
docker compose up --build
```
- **Web UI:** http://localhost:3000
- **API:** http://localhost:4000
- **PostgreSQL + `pgvector`:** `localhost:5432`

### Option B: Local Development (Hot Reload with Bun)
```bash
cp .env.example .env
bun install
docker compose up -d db   # or: podman compose up -d db
bun run dev
```

### Run Tests
```bash
bun test
```

---

## 2. Architecture

```mermaid
flowchart LR
    U[Next.js 15 UI] -->|JWT + NDJSON fetch| API[Express API]
    API -->|Auth & Metadata| PG[(PostgreSQL 16 + pgvector)]
    API -->|1. Parse X/Y PDF & Tables| P[parser.ts]
    P -->|2. Table-Intact + Contextual Chunks| C[chunker.ts]
    C -->|3. Raw fetch Embeddings| LLM[llm/client.ts]
    LLM -->|Store vector + tsvector| PG
    U -->|POST /api/chat| API
    API -->|Parallel Dense + Sparse| R[retrieve.ts + RRF]
    R -->|Top 25| RR[rerank.ts + Threshold Gate]
    RR -->|Top 6 or Refusal| S[chat.ts NDJSON Stream]
```

### How the 6 Core Requirements Are Solved
1. **Strict Grounding & Citations:** Retrieved chunks are numbered `[1]`, `[2]`, ... in the prompt. Every claim requires an inline `[n]` citation. If no chunks pass the rerank/similarity threshold, the assistant explicitly refuses (*"I couldn't find that in your uploaded documents."*). Clicking any `[n]` pill opens the **Source Inspector** drawer with the exact passage/table and page number.
2. **Strict Privacy & Tenant Isolation:** Every authenticated route extracts `req.userId` from a verified JWT. Every SQL query, vector search, full-text search, and disk path (`storage/uploads/<userId>/<documentId>/`) is scoped to `user_id = $1` **before** retrieval—never filtered after.
3. **Document Versioning:** Documents are grouped per user by `(user_id, slug)` in `doc_groups`. Uploading a new version runs a DB transaction that sets `is_latest = false` on prior versions and inserts `version = max + 1, is_latest = true` (enforced by a partial unique index `idx_documents_latest_per_group`). All RAG queries filter `AND d.is_latest = true`.
4. **Table-Heavy & Long PDFs:** `pdfjs-dist` extracts text items with X/Y coordinates, groups them into lines, detects multi-column tabular regions, and reconstructs **GitHub-flavored Markdown tables**. Tables are kept intact in their own chunks (oversized tables split by row batches with the header row repeated on every chunk), and every chunk is prefixed with `[File: <name> | v<v> | Page <n> | Section: <title>]`.
5. **Document Discovery:** On ingestion completion, the API generates a 2–3 sentence summary and 3–4 starter questions stored on the document record and surfaced in the empty chat state and document modal.
6. **Hard Delete:** Deleting a document or version deletes the file(s) from disk and removes the DB rows in a transaction (`ON DELETE CASCADE` to `chunks`).

---

## 3. Key Decisions & Trade-offs

| Decision | Why | Trade-off |
| --- | --- | --- |
| **Single Postgres + `pgvector` + `tsvector`** | Eliminates dual-write drift between a vector DB and relational DB; guarantees transactional versioning & cascading hard deletes. | At 10M+ chunks, dedicated sharded vector infra would be needed, though HNSW + `user_id` partitioning scales cleanly for v1–v2. |
| **Raw `fetch()` + NDJSON over `res.body.getReader()`** | Zero framework lock-in, full control over status/source/delta event ordering, and easy multi-provider BYOK (OpenAI, Anthropic, Gemini). | Slightly more boilerplate for SSE parsing per provider. |
| **Table-preserving chunker + contextual headers** | Prevents mid-row splits that destroy financial/pricing tables and gives every chunk its document/version/page identity. | Slightly larger token footprint per chunk due to the repeated header prefix. |
| **LLM cross-check fallback when `COHERE_API_KEY` is unset** | Works out-of-the-box with just an OpenAI/Gemini/Anthropic key while still supporting Cohere Rerank v3.5 in production. | Adds ~300–600ms latency compared to a dedicated cross-encoder API. |

---

## 4. Intentionally Left Out (48h Scope)
- **Background job queue (BullMQ/Redis):** Ingestion runs asynchronously in-process for single-command simplicity; a multi-worker queue is a clean next step for high concurrency.
- **Vision-LLM OCR for scanned image-only PDFs:** Text-layer PDFs with X/Y coordinates are handled natively; scanned image PDFs require rendering pages to PNG + Vision-LLM/Tesseract OCR.
- **Streaming token-level citation verification:** Citations are attached before generation (`sources` event) and verified via prompt constraints rather than post-hoc sentence-level NLI.

---

## 5. Biggest Product Risks & Mitigations
1. **Scanned / Image-Only PDFs:** Users upload PDFs with no embedded text layer. *Mitigation:* Detect empty `textContent` per page and route those pages to a Vision-LLM or OCR fallback.
2. **Multi-Hop Reasoning Across 50+ Documents:** A single top-6 retrieval pass may miss facts scattered across many files. *Mitigation:* Add query decomposition / iterative retrieval or document-level map-reduce for corpus-wide questions.
3. **Embedding Model Drift:** Changing `OPENAI_EMBED_MODEL` invalidates existing `vector(1536)` indices. *Mitigation:* Store `embed_model` per chunk/document and trigger background re-indexing on model upgrades.
4. **Latency vs. Rerank Cost:** Reranking 25+ candidates on every turn adds latency and API cost. *Mitigation:* Cache query embeddings, run dense + sparse queries in parallel (`Promise.all`), and short-circuit early when top RRF scores are below threshold.
