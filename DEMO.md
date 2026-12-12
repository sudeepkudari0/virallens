# ViralLens — 2-Minute Demo Walkthrough & Engineering Defense

## 2-Minute Demo Script

1. **Private Workspace & Discovery (0:00–0:30)**
   - Sign up as **User A** and drop a table-heavy PDF (e.g., a pricing schedule or SLA contract) into the sidebar dropzone.
   - Point out the live `Indexing...` state turning into `v1 · Ready`, with the auto-generated **2–3 sentence summary** and **starter question cards** in the empty chat view.
2. **Table-Aware Retrieval & Clickable Citations (0:30–1:05)**
   - Click a starter question (or ask a specific question about a row/number inside a PDF table).
   - Watch the live NDJSON status indicator (`Searching your documents...` -> `Verifying sources across 1 document...`), followed by the streamed Markdown table answer with inline `[1]` pills.
   - Click `[1]` to open the **Source Inspector** drawer on the right, showing the exact reconstructed Markdown table, `v1`, and page number.
3. **Strict Refusal & Document Versioning (1:05–1:40)**
   - Ask an out-of-scope question (e.g., *"What is the CEO's favorite coffee?"*). Show that the assistant **refuses** (*"I couldn't find that in your uploaded documents."*) instead of hallucinating.
   - Upload a newer version (`v2`) of the same document with an updated price or clause. Show the badge update to `v2`, ask the same question, and verify the answer and `[1]` citation come strictly from `v2` (never `v1`).
4. **Tenant Isolation & Hard Delete (1:40–2:00)**
   - Click **Hard Delete** on the document, confirm it disappears immediately, and ask the question again—confirming it abstains because the file and all its Postgres chunks are permanently gone.

---

## The One Decision I'd Defend Hardest

**Table-preserving, X/Y-aware PDF chunking + Hybrid RRF + Strict Refusal over naive `pdf-parse` vector RAG.**

Most take-home RAG apps fail on real-world enterprise documents for one reason: they run `pdf-parse` (which mashes multi-column tables into unreadable flat text), slice every 500 characters mid-row, and stuff the top-5 cosine matches into an LLM that guesses when nothing matches.

By reconstructing Markdown tables from PDF X/Y coordinates, keeping tables intact (with repeated headers on oversized tables), prepending `[File | vN | Page | Section]` contextual headers, fusing `pgvector` cosine search with Postgres `tsvector` keyword search via RRF, and enforcing a hard refusal threshold before generation, the system actually solves the two things users care about most: **correctness on messy tabular PDFs** and **never lying when the answer isn't there**.
