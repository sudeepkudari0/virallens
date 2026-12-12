# ViralLens — Chat With Your Documents

A full-stack TypeScript RAG app built from scratch (Express + Next.js + PostgreSQL/`pgvector`, running on Bun) where users sign up, upload table-heavy documents (`.pdf`, `.docx`, `.md`, `.txt`, `.csv`), manage versions, and get strictly cited answers. No LangChain, LlamaIndex, or Vercel AI SDK.

## How to Run

### Option 1: One-command Docker / Podman
```bash
cp .env.example .env
docker compose up --build
```
Open **http://localhost:3000**. You can add your OpenAI, Gemini, or Anthropic API key directly in the UI (**Settings** dialog — it verifies the key live and lets you pick chat + embedding models) or set `OPENAI_API_KEY` in `.env`.

### Option 2: Local dev (Bun + `pgvector` container)
```bash
cp .env.example .env
bun install
docker compose up -d db   # or: podman compose up -d db
bun run dev
```

Run tests:
```bash
bun test
```

## How It Works

1. **Ingestion (`parser.ts`, `chunker.ts`, `ingest.ts`):**
   - PDFs are parsed with `pdfjs-dist` using X/Y coordinates to reconstruct multi-column regions into Markdown tables rather than flattening text.
   - Tables stay intact in their own chunks (large tables split by row batches with the header row repeated on every chunk). Prose splits at paragraph/sentence boundaries (~420 tokens with overlap).
   - Every chunk is prefixed with `[File: <name> | v<version> | Page <n> | Section: <title>]` before embedding and `tsvector` indexing.
   - On completion, a short summary and 3–4 starter questions are saved on the document for quick discovery.

2. **Hybrid Retrieval & Reranking (`retrieve.ts`, `rerank.ts`):**
   - Runs `pgvector` cosine search and Postgres `ts_rank_cd` full-text search in parallel, both scoped in SQL to `WHERE user_id = $1 AND is_latest = true`.
   - Merges results with Reciprocal Rank Fusion (RRF), then reranks via Cohere (`COHERE_API_KEY`) or an LLM cross-check fallback. If top scores fall below threshold, the assistant refuses (*"I couldn't find that in your uploaded documents."*) instead of guessing.

3. **Streaming & Citations (`chat.ts`, `api.ts`):**
   - Raw `fetch()` calls OpenAI, Gemini, or Anthropic and streams `application/x-ndjson` events (`status`, `sources`, `delta`, `done`) read via `res.body.getReader()`.
   - Clicking any inline `[1]` badge opens the Source Inspector with the exact matched chunk or table.

4. **Versioning, Privacy & Hard Delete:**
   - Uploading a file with the same name (or to an existing group) increments `version` and flips previous versions to `is_latest = false` in a transaction, enforced by a partial unique index.
   - Deleting a document removes the file(s) from disk and deletes the DB row (`ON DELETE CASCADE` to chunks).

## Decisions & Trade-offs

- **Single Postgres (`pgvector` + `tsvector`) instead of a separate vector DB:** Avoids sync drift between metadata and vectors, and makes transactional versioning and cascading hard deletes simple. Trade-off: at very large scale (millions of chunks per tenant), you'd eventually partition or move to dedicated vector infra.
- **Raw `fetch()` + NDJSON instead of an AI SDK:** Gives exact control over status/citation events and BYOK provider switching without framework lock-in, at the cost of writing our own SSE parser per provider.
- **LLM rerank fallback when `COHERE_API_KEY` isn't set:** Keeps local setup zero-config with just one API key, though it adds ~300–600ms compared to a dedicated cross-encoder.

## What I Chose Not to Build (48h Scope)

- **OCR / Vision fallback for scanned PDFs:** Text-layer PDFs with X/Y coordinates work natively; image-only scanned PDFs would need page-to-PNG rendering + Vision/Tesseract OCR.
- **Background job queue (Redis/BullMQ):** Ingestion runs async in-process to keep the stack to one DB container. Fine for v1, but a real queue is needed for concurrent heavy uploads.
- **Post-hoc sentence-level NLI verification:** Grounding is enforced via numbered chunks, relevance threshold gating, and strict prompt rules rather than a second verification pass per sentence.

## Biggest Product Risks

- **Scanned PDFs:** Users uploading image-only PDFs will get an extraction error until OCR is added.
- **Cross-document multi-hop questions:** Pulling top-6 chunks works well for targeted questions, less well for *"compare every contract uploaded this year"*.
- **Embedding model mismatch:** Switching embedding models mid-workspace breaks vector comparability unless existing documents are re-indexed.

## AI Setup & One Place the AI Was Wrong

- **Setup:** [CLAUDE.md](file:///home/sudeep/Projects/virallens/CLAUDE.md) defines the non-negotiable invariants (SQL-level `user_id` scoping, `is_latest = true` filtering, table-intact chunking, and hard delete).
- **Where the AI was wrong & how I caught it:**
  1. In `docker-compose.yml`, the AI initially used short image names (`pgvector/pgvector:pg16` and `node:22-alpine`) and generated a pure grayscale UI (`#18181b` on `#ffffff`) with no visible accent color. Running `podman compose` caught the short-name registry error immediately, and opening the app in the browser caught the washed-out monochrome UI—so we qualified the image names (`docker.io/...`), switched to Bun, and applied a single `teal-700` theme color across the shadcn/ui components.
