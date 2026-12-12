# CLAUDE.md — ViralLens RAG Engineering Rules & Invariants

This file defines the architecture, coding standards, and non-negotiable invariants for the **Chat With Your Documents** application.

## 1. Architecture Overview
- **Monorepo:** Bun workspaces (`apps/api` + `apps/web`), running on Bun runtime.
- **Frontend (`apps/web`):** Next.js App Router, TypeScript, Tailwind CSS v4.
- **Backend (`apps/api`):** Express + TypeScript, PostgreSQL + `pgvector`.
- **No RAG Frameworks:** Zero LangChain, LlamaIndex, Vercel AI SDK, or similar wrappers. All LLM calls use raw `fetch()`, and streaming uses NDJSON (`application/x-ndjson`) consumed via `res.body.getReader()`.

## 2. Non-Negotiable RAG & Security Invariants
1. **Strict Tenant Isolation:**
   - Every authenticated route must extract `req.userId` from the verified JWT.
   - Every SQL query (documents, chunks, vector search, full-text search, conversations, messages) MUST include `WHERE user_id = $1` (or equivalent join scoped to `user_id`).
   - **Never** filter permissions in application code after retrieval.
   - File storage paths MUST be scoped to `UPLOAD_DIR/<userId>/<documentId>/...`.
2. **Document Versioning:**
   - Documents are grouped by `(user_id, slug)` in `doc_groups`.
   - Uploading a new version runs inside a DB transaction: sets `is_latest = false` on prior versions and inserts the new version with `is_latest = true` and `version = max + 1`.
   - Enforced at DB level via partial unique index `idx_documents_latest_per_group ON documents (doc_group_id) WHERE is_latest = true`.
   - All RAG retrieval queries MUST filter `AND d.is_latest = true` (or `AND is_latest = true`).
3. **Table- & Structure-Aware Ingestion:**
   - Never use naive `pdf-parse` + fixed-character splitting.
   - PDFs are parsed with `pdfjs-dist` reconstructing lines and columns by X/Y coordinates into GitHub-flavored Markdown tables.
   - Markdown tables stay intact in their own chunks (large tables split by row batches with the header row repeated on every chunk).
   - Every chunk gets a contextual header prepended before embedding: `[File: <name> | v<version> | Page <n> | Section: <title>]`.
4. **Strict Grounding & Refusal:**
   - Retrieved chunks are numbered `[1]`, `[2]`, ... in the system/context prompt.
   - Every factual claim in the response must cite `[n]`.
   - If no chunks meet the relevance threshold or the context lacks the answer, the assistant MUST refuse/abstain explicitly rather than guessing.
5. **Hard Delete:**
   - Deleting a document or version removes the file from disk and deletes the DB row in a transaction, cascading to `chunks`.

## 3. Coding Standards
- Strict TypeScript (`strict: true`), no `any` unless unavoidable at third-party boundaries.
- Validate all inputs with `zod`.
- Keep secrets out of the repository (`.env` is gitignored; `.env.example` documents all variables).
- Run `bun test` after changes to `apps/api`.
