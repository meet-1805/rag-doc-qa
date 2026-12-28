# RAG Doc Q&A

Full-stack, containerized Retrieval-Augmented Generation (RAG) workspace built with **FastAPI**, **Next.js**, **PostgreSQL (`pgvector`)**, **Gemini**, and **FlashRank**.

## Features
- **Multi-Format Ingestion & Preview:** Upload `.pdf`, `.docx`, and `.pptx` files. Office documents are converted via headless **LibreOffice** for 1:1 exact page mapping and inline side-window previews.
- **Vision OCR Fallback:** Automatically extracts Markdown tables and falls back to Gemini Vision OCR for scanned/low-text PDF pages.
- **Hybrid Retrieval + Reranking:** Combines `pgvector` cosine similarity with PostgreSQL full-text search (GIN) using **Reciprocal Rank Fusion (RRF)**, followed by **FlashRank** cross-encoder reranking.
- **Multi-Query & Streaming UX:** Splits compound/quiz prompts for parallel retrieval, rewrites follow-ups using chat history, streams answers via SSE, and renders clickable inline citation badges that jump straight to the source page.
- **Isolated Notebooks & Security:** Per-chat document scoping with checkboxes, auto-generated chat titles, dark/light mode, configurable CORS, per-IP rate limiting, and optional HTTP Basic Auth.

## Quick Start (Docker Compose)

1. **Configure environment variables:**
   ```bash
   cp backend/.env.example backend/.env
   # Add your GEMINI_API_KEY to backend/.env
   ```

2. **Start the full stack:**
   ```bash
   docker compose up --build
   ```

3. **Open the app:**
   - Frontend: `http://localhost:3000`
   - Backend API health check: `http://localhost:8000/health`

## Architecture
- **`db`** (`pgvector/pgvector:pg16`): Stores documents, vector embeddings, FTS GIN index, chat sessions, and messages (auto-initialized on startup).
- **`backend`** (FastAPI): Parsing, LibreOffice preview conversion, chunking, embedding, hybrid RRF search, FlashRank reranking, and SSE streaming.
- **`frontend`** (Next.js): Responsive chat interface, source manager modal, and resizable split-pane document viewer.

## Evaluation
Run the automated evaluation suite against the live database to measure Hit@K, MRR before vs. after FlashRank reranking, citation accuracy, and unanswerable refusal rate:

```bash
docker compose exec backend python eval.py --dataset eval_dataset.json --top-k 5
```