import base64
from collections import defaultdict, deque
from concurrent.futures import ThreadPoolExecutor
import json
import os
import re
import secrets
import subprocess
import threading
import time
from pathlib import Path
from typing import Iterator

from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel

from app.chunker import chunk_pages
from app.db import (
    clear_chat_history,
    create_chat_session,
    delete_chat_session,
    delete_document,
    get_chat_history,
    get_chat_session,
    init_chat_table,
    init_fts_index,
    list_chat_sessions,
    list_documents,
    sample_document_chunks,
    save_chat_message,
    save_document_and_chunks,
    search_similar_chunks,
    update_chat_session,
)
from app.embeddings import QuotaExhaustedError, embed_texts
from app.parser import (
    SUPPORTED_EXTENSIONS,
    extract_pages_from_file,
    extract_pages_from_pdf,
)
from app.rag import (
    generate_chat_title,
    rewrite_query_with_history,
    split_questions,
    stream_answer_question,
)
from app.reranker import rerank_chunks

UPLOAD_DIR = Path("uploads")
PREVIEW_DIR = UPLOAD_DIR / "previews"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
PREVIEW_DIR.mkdir(parents=True, exist_ok=True)

MEDIA_TYPES = {
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
}

STUDY_MODES = {"summary", "quiz", "compare", "flashcards"}

RATE_LIMIT_PER_MIN = int(os.getenv("RATE_LIMIT_PER_MIN", "60"))
BASIC_AUTH_USER = os.getenv("BASIC_AUTH_USER", "").strip()
BASIC_AUTH_PASS = os.getenv("BASIC_AUTH_PASS", "").strip()

_rate_buckets: dict[str, deque[float]] = defaultdict(deque)
_rate_lock = threading.Lock()

app = FastAPI(title="RAG Doc Q&A API")

raw_origins = os.getenv("ALLOWED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")
allowed_origins = [origin.strip() for origin in raw_origins.split(",") if origin.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)


def _format_api_error(err: Exception) -> tuple[int, str]:
    if isinstance(err, QuotaExhaustedError):
        return 429, str(err)
    msg = str(err)
    if "429" in msg or "RESOURCE_EXHAUSTED" in msg:
        return (
            429,
            "Gemini API rate limit or quota exceeded. Please wait a minute and try again.",
        )
    return 500, msg


@app.middleware("http")
async def security_and_rate_limit(request: Request, call_next):
    if request.method == "OPTIONS" or request.url.path == "/health":
        return await call_next(request)

    if BASIC_AUTH_USER and BASIC_AUTH_PASS:
        auth_header = request.headers.get("Authorization", "")
        if not auth_header.startswith("Basic "):
            return JSONResponse(
                status_code=401,
                content={"detail": "Authentication required."},
                headers={"WWW-Authenticate": "Basic"},
            )
        try:
            decoded = base64.b64decode(auth_header[6:].strip()).decode("utf-8")
            username, password = decoded.split(":", 1)
        except Exception:
            return JSONResponse(
                status_code=401,
                content={"detail": "Invalid authorization header."},
                headers={"WWW-Authenticate": "Basic"},
            )
        if not (
            secrets.compare_digest(username, BASIC_AUTH_USER)
            and secrets.compare_digest(password, BASIC_AUTH_PASS)
        ):
            return JSONResponse(
                status_code=401,
                content={"detail": "Invalid credentials."},
                headers={"WWW-Authenticate": "Basic"},
            )

    if RATE_LIMIT_PER_MIN > 0:
        client_ip = (
            request.headers.get("x-forwarded-for", "").split(",")[0].strip()
            or (request.client.host if request.client else "unknown")
        )
        now = time.monotonic()
        cutoff = now - 60.0
        with _rate_lock:
            bucket = _rate_buckets[client_ip]
            while bucket and bucket[0] < cutoff:
                bucket.popleft()
            if len(bucket) >= RATE_LIMIT_PER_MIN:
                return JSONResponse(
                    status_code=429,
                    content={"detail": "Rate limit exceeded. Please try again shortly."},
                )
            bucket.append(now)

    return await call_next(request)


@app.on_event("startup")
def on_startup():
    init_chat_table()
    try:
        init_fts_index()
    except Exception as e:
        print(f"[STARTUP] FTS index init skipped: {e}")
    try:
        t0 = time.perf_counter()
        rerank_chunks("startup warmup query", [{"content": "FlashRank model warmup."}], top_k=1)
        print(f"[STARTUP] FlashRank pre-warmed in {(time.perf_counter() - t0) * 1000:.1f}ms")
    except Exception as e:
        print(f"[STARTUP] FlashRank warmup skipped: {e}")


class CreateSessionRequest(BaseModel):
    title: str = "New Chat"
    document_ids: list[int] = []


class UpdateSessionRequest(BaseModel):
    title: str | None = None
    document_ids: list[int] | None = None


class AskRequest(BaseModel):
    session_id: int | None = None
    document_id: int | None = None
    document_ids: list[int] | None = None
    question: str
    top_k: int = 5
    min_similarity: float = 0.25
    mode: str | None = None


def _dedupe_chunks(chunks: list[dict]) -> list[dict]:
    seen = set()
    unique = []
    for c in chunks:
        key = (c.get("document_id"), c.get("page_number"), (c.get("content") or "")[:120])
        if key not in seen:
            seen.add(key)
            unique.append(c)
    return unique


def _find_uploaded_file(document_id: int) -> Path | None:
    for ext in (".pdf", ".docx", ".pptx"):
        candidate = UPLOAD_DIR / f"{document_id}{ext}"
        if candidate.exists():
            return candidate
    return None


def _ensure_preview_pdf(document_id: int, file_path: Path) -> Path:
    if file_path.suffix.lower() == ".pdf":
        return file_path

    preview_path = PREVIEW_DIR / f"{document_id}.pdf"
    if preview_path.exists():
        return preview_path

    result = subprocess.run(
        [
            "libreoffice",
            "--headless",
            "--convert-to",
            "pdf",
            "--outdir",
            str(PREVIEW_DIR),
            str(file_path),
        ],
        capture_output=True,
        text=True,
        timeout=60,
    )
    if result.returncode != 0 or not preview_path.exists():
        raise HTTPException(
            status_code=500,
            detail=f"Could not generate PDF preview: {result.stderr or result.stdout}",
        )
    return preview_path


def _sse_event(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


@app.get("/health")
def health():
    return {"status": "ok"}


# ---------------- Documents ----------------

@app.get("/documents")
def api_list_documents():
    return {"documents": list_documents()}


@app.post("/documents/upload")
async def api_upload_document(file: UploadFile = File(...)):
    filename = file.filename or ""
    ext = Path(filename).suffix.lower()
    if ext not in SUPPORTED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail="Only PDF, DOCX, and PPTX files are supported.",
        )

    temp_path = UPLOAD_DIR / f"_tmp_{Path(filename).name}"
    temp_preview_pdf = PREVIEW_DIR / f"{temp_path.stem}.pdf"
    try:
        content = await file.read()
        temp_path.write_bytes(content)

        if ext == ".docx":
            result = subprocess.run(
                [
                    "libreoffice",
                    "--headless",
                    "--convert-to",
                    "pdf",
                    "--outdir",
                    str(PREVIEW_DIR),
                    str(temp_path),
                ],
                capture_output=True,
                text=True,
                timeout=60,
            )
            if result.returncode == 0 and temp_preview_pdf.exists():
                pages = extract_pages_from_pdf(temp_preview_pdf.read_bytes(), enable_ocr=False)
            else:
                pages = extract_pages_from_file(filename, content)
        else:
            pages = extract_pages_from_file(filename, content)

        if not pages:
            raise HTTPException(status_code=400, detail="No extractable text found in document.")

        chunks = chunk_pages(pages)
        if not chunks:
            raise HTTPException(status_code=400, detail="Could not create text chunks from document.")

        texts = [c["text"] for c in chunks]
        embeddings = embed_texts(texts, task_type="RETRIEVAL_DOCUMENT")

        doc_id = save_document_and_chunks(
            filename=filename,
            total_pages=len(pages),
            chunks=chunks,
            embeddings=embeddings,
        )

        final_path = UPLOAD_DIR / f"{doc_id}{ext}"
        if final_path.exists():
            final_path.unlink()
        os.replace(temp_path, final_path)

        if temp_preview_pdf.exists():
            final_preview_pdf = PREVIEW_DIR / f"{doc_id}.pdf"
            if final_preview_pdf.exists():
                final_preview_pdf.unlink()
            os.replace(temp_preview_pdf, final_preview_pdf)

        return {
            "document_id": doc_id,
            "filename": filename,
            "total_pages_with_text": len(pages),
            "total_chunks": len(chunks),
        }
    except HTTPException:
        for p in (temp_path, temp_preview_pdf):
            if p.exists():
                p.unlink()
        raise
    except Exception as e:
        for p in (temp_path, temp_preview_pdf):
            if p.exists():
                p.unlink()
        status_code, detail = _format_api_error(e)
        raise HTTPException(status_code=status_code, detail=detail)


@app.get("/documents/{document_id}/file")
def api_get_document_file(document_id: int, preview: bool = False):
    file_path = _find_uploaded_file(document_id)
    if not file_path:
        raise HTTPException(status_code=404, detail="Document file not found on server.")

    if preview and file_path.suffix.lower() != ".pdf":
        preview_pdf = _ensure_preview_pdf(document_id, file_path)
        return FileResponse(path=str(preview_pdf), media_type="application/pdf")

    media_type = MEDIA_TYPES.get(file_path.suffix.lower(), "application/octet-stream")
    return FileResponse(path=str(file_path), media_type=media_type)


@app.delete("/documents/{document_id}")
def api_delete_document(document_id: int):
    deleted = delete_document(document_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Document not found.")
    for ext in (".pdf", ".docx", ".pptx"):
        candidate = UPLOAD_DIR / f"{document_id}{ext}"
        if candidate.exists():
            candidate.unlink()
    preview_pdf = PREVIEW_DIR / f"{document_id}.pdf"
    if preview_pdf.exists():
        preview_pdf.unlink()
    return {"deleted": True, "document_id": document_id}


# ---------------- Sessions ----------------

@app.get("/sessions")
def api_list_sessions():
    return {"sessions": list_chat_sessions()}


@app.post("/sessions")
def api_create_session(req: CreateSessionRequest):
    session = create_chat_session(title=req.title, document_ids=req.document_ids)
    return {"session": session}


@app.patch("/sessions/{session_id}")
def api_update_session(session_id: int, req: UpdateSessionRequest):
    updated = update_chat_session(
        session_id=session_id,
        title=req.title,
        document_ids=req.document_ids,
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Session not found.")
    return {"session": updated}


@app.delete("/sessions/{session_id}")
def api_delete_session(session_id: int):
    deleted = delete_chat_session(session_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Session not found.")
    return {"deleted": True, "session_id": session_id}


@app.get("/sessions/{session_id}/messages")
def api_get_session_messages(session_id: int):
    return {"messages": get_chat_history(session_id=session_id)}


@app.delete("/sessions/{session_id}/messages")
def api_clear_session_messages(session_id: int):
    deleted = clear_chat_history(session_id=session_id)
    return {"cleared": deleted}


# ---------------- Multi-Query Streaming Chat ----------------

@app.post("/chat/ask/stream")
def api_ask_stream(req: AskRequest):
    question = req.question.strip()
    if not question:
        raise HTTPException(status_code=400, detail="Question cannot be empty.")

    session_id = req.session_id
    history = get_chat_history(session_id=session_id) if session_id else []
    is_first_message = len(history) == 0

    if session_id:
        save_chat_message(
            role="user",
            content=question,
            sources=[],
            document_id=req.document_id,
            session_id=session_id,
        )

    def event_generator() -> Iterator[str]:
        t_start = time.perf_counter()
        retrieval_ms = 0.0
        rerank_ms = 0.0
        ttft_ms: float | None = None
        first_token_seen = False

        full_answer = ""
        all_sources: list[dict] = []
        deduped_sources: list[dict] = []
        sub_questions: list[str] = []
        is_multi = False

        try:
            study_mode = (req.mode or "").strip().lower()
            is_study_mode = study_mode in STUDY_MODES

            if is_study_mode:
                t0 = time.perf_counter()
                sampled = sample_document_chunks(
                    document_id=req.document_id,
                    document_ids=req.document_ids,
                    max_chunks=max(12, min(24, req.top_k * 2)),
                )
                retrieval_ms = round((time.perf_counter() - t0) * 1000, 1)
                rerank_ms = 0.0

                deduped_sources = _dedupe_chunks(sampled)
                yield _sse_event("sources", {"sources": deduped_sources})

                for token in stream_answer_question(
                    question,
                    deduped_sources,
                    history=None,
                    study_mode=study_mode,
                ):
                    if not first_token_seen:
                        first_token_seen = True
                        ttft_ms = round((time.perf_counter() - t_start) * 1000, 1)
                    full_answer += token
                    yield _sse_event("token", {"text": token})
            else:
                sub_questions = split_questions(question)
                is_multi = len(sub_questions) > 1

                if is_multi:
                    per_q_top_k = max(4, min(6, req.top_k))
                    candidate_k = max(16, per_q_top_k * 3)
                    q_embeddings = embed_texts(sub_questions, task_type="RETRIEVAL_QUERY")

                    def _retrieve_one(args: tuple[str, list[float]]) -> tuple[list[dict], float, float]:
                        sq, sq_emb = args
                        t0 = time.perf_counter()
                        chunks = search_similar_chunks(
                            query_embedding=sq_emb,
                            document_id=req.document_id,
                            document_ids=req.document_ids,
                            top_k=candidate_k,
                            query_text=sq,
                        )
                        r_ms = (time.perf_counter() - t0) * 1000

                        filtered = [c for c in chunks if c["similarity"] >= req.min_similarity]
                        pool = filtered if filtered else chunks

                        t1 = time.perf_counter()
                        reranked = rerank_chunks(sq, pool, top_k=per_q_top_k)
                        rr_ms = (time.perf_counter() - t1) * 1000
                        return reranked, r_ms, rr_ms

                    max_workers = min(len(sub_questions), 6)
                    with ThreadPoolExecutor(max_workers=max_workers) as executor:
                        results = list(executor.map(_retrieve_one, zip(sub_questions, q_embeddings)))

                    per_q_chunks = [r[0] for r in results]
                    retrieval_ms = round(max((r[1] for r in results), default=0.0), 1)
                    rerank_ms = round(max((r[2] for r in results), default=0.0), 1)

                    for chosen in per_q_chunks:
                        all_sources.extend(chosen)

                    deduped_sources = _dedupe_chunks(all_sources)
                    yield _sse_event("sources", {"sources": deduped_sources})

                    for idx, (sq, sq_chunks) in enumerate(zip(sub_questions, per_q_chunks), start=1):
                        clean_sq = re.sub(r"^\d+[\.\)]\s*", "", sq).strip()
                        header = f"{'' if idx == 1 else '\n\n'}### {idx}. {clean_sq}\n\n"
                        if not first_token_seen:
                            first_token_seen = True
                            ttft_ms = round((time.perf_counter() - t_start) * 1000, 1)
                        full_answer += header
                        yield _sse_event("token", {"text": header})

                        for token in stream_answer_question(sq, sq_chunks, history=None):
                            full_answer += token
                            yield _sse_event("token", {"text": token})
                else:
                    standalone_q = rewrite_query_with_history(question, history) if history else question
                    final_k = max(6, req.top_k)
                    candidate_k = max(20, final_k * 3)
                    query_embedding = embed_texts([standalone_q], task_type="RETRIEVAL_QUERY")[0]

                    t0 = time.perf_counter()
                    chunks = search_similar_chunks(
                        query_embedding=query_embedding,
                        document_id=req.document_id,
                        document_ids=req.document_ids,
                        top_k=candidate_k,
                        query_text=standalone_q,
                    )
                    retrieval_ms = round((time.perf_counter() - t0) * 1000, 1)

                    filtered = [c for c in chunks if c["similarity"] >= req.min_similarity]
                    pool = filtered if filtered else chunks

                    t1 = time.perf_counter()
                    reranked = rerank_chunks(standalone_q, pool, top_k=final_k)
                    rerank_ms = round((time.perf_counter() - t1) * 1000, 1)

                    deduped_sources = _dedupe_chunks(reranked)
                    yield _sse_event("sources", {"sources": deduped_sources})

                    for token in stream_answer_question(question, deduped_sources, history=history):
                        if not first_token_seen:
                            first_token_seen = True
                            ttft_ms = round((time.perf_counter() - t_start) * 1000, 1)
                        full_answer += token
                        yield _sse_event("token", {"text": token})

            total_ms = round((time.perf_counter() - t_start) * 1000, 1)
            metrics_payload = {
                "retrieval_ms": retrieval_ms,
                "rerank_ms": rerank_ms,
                "ttft_ms": ttft_ms,
                "total_ms": total_ms,
                "mode": study_mode if is_study_mode else ("multi" if is_multi else "single"),
                "sources_count": len(deduped_sources),
            }

            if session_id:
                save_chat_message(
                    role="assistant",
                    content=full_answer,
                    sources=deduped_sources,
                    document_id=req.document_id,
                    session_id=session_id,
                    metrics=metrics_payload,
                )

                if is_first_message:
                    session = get_chat_session(session_id)
                    if session and session.get("title") in ("New Chat", "", None):
                        new_title = generate_chat_title(sub_questions[0] if sub_questions else question)
                        update_chat_session(session_id=session_id, title=new_title)
                        yield _sse_event("title", {"session_id": session_id, "title": new_title})

            yield _sse_event("metrics", metrics_payload)
            yield _sse_event("done", {"ok": True})
        except Exception as e:
            _, message = _format_api_error(e)
            yield _sse_event("error", {"message": message})

    return StreamingResponse(event_generator(), media_type="text/event-stream")