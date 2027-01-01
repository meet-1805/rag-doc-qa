# RAG Doc Q&A

Full-stack, containerized Retrieval-Augmented Generation (RAG) workspace built with **FastAPI**, **Next.js**, **PostgreSQL (`pgvector`)**, **Gemini**, and **FlashRank**.

## Features
- **Multi-Format Ingestion & Preview:** Upload `.pdf`, `.docx`, and `.pptx` files. Office documents are converted via headless **LibreOffice** for 1:1 exact page mapping and inline side-window previews.
- **Vision OCR Fallback:** Automatically extracts Markdown tables and falls back to Gemini Vision OCR for scanned/low-text PDF pages.
- **Hybrid Retrieval + Reranking:** Combines `pgvector` cosine similarity with PostgreSQL full-text search (GIN) using **Reciprocal Rank Fusion (RRF)**, followed by pre-warmed **FlashRank** cross-encoder reranking. Source cards display color-coded **`Hybrid (RRF)`**, **`Vector`**, and **`FTS`** badges with rank metadata.
- **Multi-Query & Streaming UX:** Splits compound/quiz prompts for parallel retrieval, rewrites follow-ups using chat history, and streams answers via SSE with live latency tracking (**Retrieval / Rerank / TTFT / Total**) persisted per message in PostgreSQL.
- **Study & Research Modes:** One-click mode chips above the composer for **Executive Summary**, **Quiz Generator**, and side-by-side **Compare Sources** (Markdown comparison tables with synthesis across 2+ checked documents).
- **Interactive Quiz Mode:** Automatically turns generated multiple-choice quizzes and answer keys into clickable **A/B/C/D** options with instant right/wrong feedback, live score tracking, reset, revealable cited explanations, and a raw text toggle.
- **Multi-Doc Citations & PDF Quote Highlighting:** Parses single-page, multi-page, and semicolon-separated multi-document citations into individual clickable pills that jump to the exact file and page, pass a `&search=` query to the viewer, and pin an amber **Highlighted Excerpt** banner with a match badge and one-click **Copy** button.
- **API Resilience & Rate-Limit Handling:** Batched embedding ingestion with configurable inter-batch pacing, exponential backoff honoring Gemini's `retryDelay`, fail-fast daily quota detection, query embedding LRU caching, and clean user-facing `429` error messages.
- **Isolated Notebooks & Security:** Per-chat document scoping with checkboxes, auto-generated chat titles, dark/light mode, configurable CORS, per-IP rate limiting, and optional HTTP Basic Auth.

## Performance & Benchmarks
Optimizations including **FlashRank startup pre-warming** and **Hybrid RRF tuning** substantially reduced end-to-end response latency:

| Metric | Before | After |
| :--- | :---: | :---: |
| **Total Latency (Single-Doc Baseline)** | `12.96s` | `5.43s` |
| **FlashRank Rerank Time** | `9312.5ms` | `2163.2ms` |

*Additional live measurements observed in the UI:*
- **2-Source Comparison** (`Week-1_B (1).pdf` + `Week-2.pdf`): `8.42s` total (`Retrieval: 80ms` · `Rerank: 2398.7ms` · `TTFT: 6791.5ms`)
- **3-Source Comparison** (245 total pages across 3 PDFs): `7.74s` total (`Retrieval: 52.6ms` · `Rerank: 2100.1ms` · `TTFT: 5356.6ms`)

## Quick Start (Docker Compose)

1. **Configure environment variables:**
   ```bash
   cp backend/.env.example backend/.env
   # Add your GEMINI_API_KEY to backend/.env
   ```

   Optional tuning variables for embedding ingestion and rate limiting:
   ```env
   EMBED_BATCH_SIZE=32
   EMBED_BATCH_DELAY=0.5
   EMBED_MAX_RETRIES=5
   EMBED_MAX_RETRY_WAIT=65.0
   RATE_LIMIT_PER_MIN=60
   ```

2. **Start the full stack:**
   ```bash
   docker compose up --build
   ```

3. **Open the app:**
   - Frontend: `http://localhost:3000`
   - Backend API health check: `http://localhost:8000/health`

## Architecture
- **`db`** (`pgvector/pgvector:pg16`): Stores documents, 768-d vector embeddings, FTS GIN index, chat sessions, messages, and persisted latency metrics (auto-initialized on startup).
- **`backend`** (FastAPI): Parsing, LibreOffice preview conversion, chunking, paced/retried Gemini embeddings, hybrid RRF search, pre-warmed FlashRank reranking, and SSE streaming with clean error formatting.
- **`frontend`** (Next.js / React): Responsive chat workspace, Study & Research mode chips, Interactive Quiz UI, source manager modal, multi-doc citation parser, and resizable split-pane PDF viewer with quote highlighting.

## Evaluation
### Latest Eval Results (`n=12`: 10 answerable, 2 unanswerable, `candidate_k=20`, `top_k=5`)

Fusing Hybrid RRF rank with FlashRank rank (`RERANK_WEIGHT=0.45`) recovered full Hit@5 and Citation accuracy compared to pure FlashRank reranking:

| Metric | Pure FlashRank | Fused RRF + FlashRank |
| :--- | :---: | :---: |
| **Hit@5 (before rerank)** | `10/10 (100%)` | `10/10 (100%)` |
| **Hit@5 (after rerank)** | `9/10 (90%)` | **`10/10 (100%)`** |
| **MRR@5 (before rerank)** | `0.850` | `0.850` |
| **MRR@5 (after rerank)** | `0.745` | **`0.808`** |
| **Citation accuracy** | `8/10 (80%)` | **`10/10 (100%)`** |
| **Refusal accuracy** | `2/2 (100%)` | `2/2 (100%)` |

```bash
docker compose exec backend python eval.py --dataset eval_dataset.json --top-k 5
```