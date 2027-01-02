# RAG Doc Q&A

[![CI](https://github.com/meet-1805/rag-doc-qa/actions/workflows/ci.yml/badge.svg)](https://github.com/meet-1805/rag-doc-qa/actions/workflows/ci.yml)

A full-stack, multi-source Retrieval-Augmented Generation (RAG) document Q&A and study workspace built with **Next.js**, **FastAPI**, **PostgreSQL (`pgvector`)**, **FlashRank**, and **Gemini**.

---

## Key Features

### Multi-Source RAG Workspace
- **Isolated Chat Sessions:** Create separate notebooks scoped to specific documents, rename/delete chats, and filter conversations with **sidebar chat search**.
- **Document Management:** Drag-and-drop upload for **PDF, DOCX, and PPTX** files, per-source active checkboxes (`All` / `None`), and a library modal to add/remove sources per chat.
- **Inline Citations & PDF Viewer:** Clickable citations jump directly to the referenced page and highlight the excerpt inside a **resizable side-by-side PDF viewer** with an **in-panel document switcher dropdown**.
- **Streaming, Exports & Latency Metrics:** Token-by-token streaming responses with stop-generation control, **Regenerate** button, per-message and **full-session Markdown export** (`.md`) from the header **Export** button, and live timing pills (`Retrieval`, `Rerank`, `TTFT`, `Total`).

### Hybrid Search & Reranking
- **Hybrid Retrieval:** Combines `pgvector` semantic similarity search and PostgreSQL full-text search (FTS), merged via **Reciprocal Rank Fusion (RRF)**.
- **FlashRank Reranking with LRU Cache:** Fuses Hybrid RRF order with FlashRank cross-encoder scores, backed by a **thread-safe in-memory LRU cache** and configurable candidate-pool capping.

### Interactive Study & Research Modes
- **Executive Summary:** Structured TL;DR, key takeaways, definitions, and open questions with inline citations.
- **Compare Sources:** Side-by-side Markdown comparison table and synthesis across 2+ checked sources.
- **Quiz Generator:** Interactive 5-question multiple-choice quiz with instant grading, score tracking, explanations, and raw Markdown toggle.
- **Spaced-Repetition Flashcards:** Flip cards with keyboard shortcuts (`Space` flip, `←`/`→` navigate, `G` Got it, `R` Review again), mastery progress bar, missed-card rotation queue, completion summary screen, **`localStorage` persistence** for mastery progress and deck state, and **Anki-ready CSV export**.

---

## Project Structure

```text
.
├── .github/workflows/
│   └── ci.yml                        # Frontend Next.js build & backend syntax checks
├── backend/
│   ├── app/
│   │   ├── chunker.py                # Document chunking logic
│   │   ├── db.py                     # PostgreSQL + pgvector session/document storage
│   │   ├── embeddings.py             # Embedding generation
│   │   ├── main.py                   # FastAPI endpoints & SSE streaming
│   │   ├── parser.py                 # PDF, DOCX, and PPTX text extraction
│   │   ├── rag.py                    # Hybrid search (pgvector + FTS + RRF) & prompting
│   │   └── reranker.py               # FlashRank reranker with LRU cache & candidate cap
│   ├── eval.py                       # RAG evaluation script (grounding, latency, JSON report)
│   ├── eval_dataset.json             # Evaluation dataset
│   ├── requirements.txt
│   └── Dockerfile
├── frontend/
│   ├── app/
│   │   ├── globals.css
│   │   ├── layout.tsx
│   │   └── page.tsx                  # Main chat workspace & state orchestration
│   ├── components/
│   │   ├── AddSourceModal.tsx        # Library & upload modal
│   │   ├── InteractiveFlashcards.tsx # Spaced-repetition flashcards, localStorage & CSV export
│   │   ├── InteractiveQuiz.tsx       # Interactive MCQ quiz component
│   │   ├── PdfViewerPanel.tsx        # Resizable document viewer & quote highlights
│   │   └── Sidebar.tsx               # Chat list, search, and active sources panel
│   ├── lib/
│   │   ├── study-parsers.ts          # Citation linkifier, quiz/flashcard parsers, helpers
│   │   └── types.ts                  # Shared TypeScript interfaces
│   └── Dockerfile
└── docker-compose.yml