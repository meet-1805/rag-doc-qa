import json
import os
import psycopg
from dotenv import load_dotenv

load_dotenv()

DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql://postgres:postgres@localhost:5432/rag_db",
)
EMBEDDING_DIM = os.getenv("EMBEDDING_DIM", "").strip()


def get_connection():
    return psycopg.connect(DATABASE_URL)


def init_core_tables():
    vector_type = f"vector({int(EMBEDDING_DIM)})" if EMBEDDING_DIM.isdigit() else "vector"
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("CREATE EXTENSION IF NOT EXISTS vector;")
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS documents (
                    id SERIAL PRIMARY KEY,
                    filename TEXT NOT NULL,
                    total_pages INT NOT NULL,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                );
                """
            )
            cur.execute(
                f"""
                CREATE TABLE IF NOT EXISTS document_chunks (
                    id SERIAL PRIMARY KEY,
                    document_id INT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
                    page_number INT NOT NULL,
                    chunk_index INT NOT NULL DEFAULT 0,
                    content TEXT NOT NULL,
                    embedding {vector_type} NOT NULL
                );
                """
            )
            cur.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_document_chunks_document_id
                ON document_chunks (document_id);
                """
            )
        conn.commit()


def init_fts_index():
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_document_chunks_fts
                ON document_chunks
                USING GIN (to_tsvector('english', content));
                """
            )
        conn.commit()


def init_sessions_table():
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS chat_sessions (
                    id SERIAL PRIMARY KEY,
                    title TEXT NOT NULL DEFAULT 'New Chat',
                    document_ids INT[] NOT NULL DEFAULT '{}',
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                );
                """
            )
        conn.commit()


def init_chat_table():
    init_core_tables()
    init_sessions_table()
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS chat_messages (
                    id SERIAL PRIMARY KEY,
                    document_id INT REFERENCES documents(id) ON DELETE CASCADE,
                    session_id INT REFERENCES chat_sessions(id) ON DELETE CASCADE,
                    role TEXT NOT NULL,
                    content TEXT NOT NULL,
                    sources JSONB NOT NULL DEFAULT '[]'::jsonb,
                    metrics JSONB,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                );
                """
            )
            cur.execute(
                """
                ALTER TABLE chat_messages
                ADD COLUMN IF NOT EXISTS session_id INT REFERENCES chat_sessions(id) ON DELETE CASCADE;
                """
            )
            cur.execute(
                """
                ALTER TABLE chat_messages
                ADD COLUMN IF NOT EXISTS metrics JSONB;
                """
            )
            cur.execute(
                """
                ALTER TABLE chat_messages
                ALTER COLUMN document_id DROP NOT NULL;
                """
            )
            cur.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_chat_messages_session_id
                ON chat_messages (session_id, id);
                """
            )
        conn.commit()


def save_document_and_chunks(
    filename: str,
    total_pages: int,
    chunks: list[dict],
    embeddings: list[list[float]],
) -> int:
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO documents (filename, total_pages)
                VALUES (%s, %s)
                RETURNING id;
                """,
                (filename, total_pages),
            )
            document_id = cur.fetchone()[0]

            for idx, (chunk, embedding) in enumerate(zip(chunks, embeddings)):
                embedding_str = "[" + ",".join(str(x) for x in embedding) + "]"
                chunk_index = chunk.get("chunk_index", idx)
                cur.execute(
                    """
                    INSERT INTO document_chunks (document_id, page_number, chunk_index, content, embedding)
                    VALUES (%s, %s, %s, %s, %s::vector);
                    """,
                    (
                        document_id,
                        chunk["page_number"],
                        chunk_index,
                        chunk["text"],
                        embedding_str,
                    ),
                )
        conn.commit()
    return document_id


def list_documents() -> list[dict]:
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, filename, total_pages
                FROM documents
                ORDER BY id DESC;
                """
            )
            rows = cur.fetchall()
    return [
        {"id": row[0], "filename": row[1], "total_pages": row[2]}
        for row in rows
    ]


def delete_document(document_id: int) -> bool:
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM documents WHERE id = %s;", (document_id,))
            deleted = cur.rowcount > 0
            if deleted:
                cur.execute(
                    """
                    UPDATE chat_sessions
                    SET document_ids = array_remove(document_ids, %s),
                        updated_at = NOW()
                    WHERE %s = ANY(document_ids);
                    """,
                    (document_id, document_id),
                )
        conn.commit()
    return deleted


def search_similar_chunks(
    query_embedding: list[float],
    document_id: int | None = None,
    document_ids: list[int] | None = None,
    top_k: int = 5,
    query_text: str | None = None,
    rrf_k: int = 60,
) -> list[dict]:
    """
    Hybrid search combining pgvector cosine similarity with PostgreSQL
    full-text keyword search via Reciprocal Rank Fusion (RRF).
    Tags each returned chunk with match_type ('hybrid' | 'vector' | 'fts'),
    vector_rank, fts_rank, and rrf_score.
    """
    embedding_str = "[" + ",".join(str(x) for x in query_embedding) + "]"
    candidate_limit = max(top_k * 4, 20)

    if document_ids is not None:
        if len(document_ids) == 0:
            return []
        doc_filter_sql = "dc.document_id = ANY(%s)"
        doc_filter_param = (document_ids,)
    elif document_id is not None:
        doc_filter_sql = "dc.document_id = %s"
        doc_filter_param = (document_id,)
    else:
        doc_filter_sql = ""
        doc_filter_param = ()

    vec_where = f"WHERE {doc_filter_sql}" if doc_filter_sql else ""
    vec_params = (embedding_str, *doc_filter_param, embedding_str, candidate_limit)

    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                f"""
                SELECT dc.id, dc.document_id, d.filename, dc.page_number, dc.content,
                       1 - (dc.embedding <=> %s::vector) AS similarity
                FROM document_chunks dc
                JOIN documents d ON d.id = dc.document_id
                {vec_where}
                ORDER BY dc.embedding <=> %s::vector
                LIMIT %s;
                """,
                vec_params,
            )
            vector_rows = cur.fetchall()

            keyword_rows = []
            if query_text and query_text.strip():
                if doc_filter_sql:
                    kw_where = (
                        f"WHERE {doc_filter_sql} "
                        "AND to_tsvector('english', dc.content) @@ websearch_to_tsquery('english', %s)"
                    )
                else:
                    kw_where = (
                        "WHERE to_tsvector('english', dc.content) @@ websearch_to_tsquery('english', %s)"
                    )
                kw_params = (
                    embedding_str,
                    query_text,
                    *doc_filter_param,
                    query_text,
                    candidate_limit,
                )
                cur.execute(
                    f"""
                    SELECT dc.id, dc.document_id, d.filename, dc.page_number, dc.content,
                           1 - (dc.embedding <=> %s::vector) AS similarity,
                           ts_rank_cd(
                               to_tsvector('english', dc.content),
                               websearch_to_tsquery('english', %s)
                           ) AS kw_rank
                    FROM document_chunks dc
                    JOIN documents d ON d.id = dc.document_id
                    {kw_where}
                    ORDER BY kw_rank DESC
                    LIMIT %s;
                    """,
                    kw_params,
                )
                keyword_rows = cur.fetchall()

    def _row_to_dict(row) -> dict:
        return {
            "document_id": row[1],
            "filename": row[2],
            "page_number": row[3],
            "content": row[4],
            "similarity": round(float(row[5]), 4),
        }

    if not keyword_rows:
        results = []
        for rank, row in enumerate(vector_rows[:top_k], start=1):
            item = _row_to_dict(row)
            item["vector_rank"] = rank
            item["fts_rank"] = None
            item["rrf_score"] = round(1.0 / (rrf_k + rank), 6)
            item["match_type"] = "vector"
            results.append(item)
        return results

    chunks_by_id: dict[int, dict] = {}
    rrf_scores: dict[int, float] = {}
    vector_ranks: dict[int, int] = {}
    fts_ranks: dict[int, int] = {}

    for rank, row in enumerate(vector_rows, start=1):
        chunk_id = row[0]
        chunks_by_id[chunk_id] = _row_to_dict(row)
        vector_ranks[chunk_id] = rank
        rrf_scores[chunk_id] = rrf_scores.get(chunk_id, 0.0) + 1.0 / (rrf_k + rank)

    for rank, row in enumerate(keyword_rows, start=1):
        chunk_id = row[0]
        if chunk_id not in chunks_by_id:
            chunks_by_id[chunk_id] = _row_to_dict(row)
        fts_ranks[chunk_id] = rank
        rrf_scores[chunk_id] = rrf_scores.get(chunk_id, 0.0) + 1.0 / (rrf_k + rank)

    ranked_ids = sorted(rrf_scores.keys(), key=lambda cid: rrf_scores[cid], reverse=True)
    results = []
    for cid in ranked_ids[:top_k]:
        v_rank = vector_ranks.get(cid)
        f_rank = fts_ranks.get(cid)
        if v_rank is not None and f_rank is not None:
            match_type = "hybrid"
        elif v_rank is not None:
            match_type = "vector"
        else:
            match_type = "fts"

        item = chunks_by_id[cid]
        item["vector_rank"] = v_rank
        item["fts_rank"] = f_rank
        item["rrf_score"] = round(rrf_scores[cid], 6)
        item["match_type"] = match_type
        results.append(item)

    return results


def sample_document_chunks(
    document_id: int | None = None,
    document_ids: list[int] | None = None,
    max_chunks: int = 18,
) -> list[dict]:
    """
    Evenly sample chunks across each active document (start -> middle -> end)
    using Postgres window functions. Used by Study Modes so summaries, quizzes,
    comparisons, and flashcards cover the whole document instead of only top-k matches.
    """
    if document_ids is not None:
        if len(document_ids) == 0:
            return []
        doc_ids = document_ids
        where_sql = "dc.document_id = ANY(%s)"
        where_param = (doc_ids,)
    elif document_id is not None:
        doc_ids = [document_id]
        where_sql = "dc.document_id = %s"
        where_param = (document_id,)
    else:
        return []

    per_doc = max(4, min(12, max_chunks // max(1, len(doc_ids))))

    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                f"""
                WITH ranked AS (
                    SELECT
                        dc.document_id,
                        d.filename,
                        dc.page_number,
                        dc.content,
                        ROW_NUMBER() OVER (
                            PARTITION BY dc.document_id
                            ORDER BY dc.page_number ASC, dc.chunk_index ASC, dc.id ASC
                        ) AS rn,
                        COUNT(*) OVER (PARTITION BY dc.document_id) AS total
                    FROM document_chunks dc
                    JOIN documents d ON d.id = dc.document_id
                    WHERE {where_sql}
                )
                SELECT document_id, filename, page_number, content
                FROM ranked
                WHERE total <= %s
                   OR rn = 1
                   OR rn = total
                   OR ((rn - 1) * (%s - 1)) / GREATEST(total - 1, 1)
                      <> ((rn - 2) * (%s - 1)) / GREATEST(total - 1, 1)
                ORDER BY document_id ASC, rn ASC;
                """,
                (*where_param, per_doc, per_doc, per_doc),
            )
            rows = cur.fetchall()

    return [
        {
            "document_id": row[0],
            "filename": row[1],
            "page_number": row[2],
            "content": row[3],
            "similarity": 1.0,
            "match_type": "sampled",
            "vector_rank": None,
            "fts_rank": None,
            "rrf_score": None,
        }
        for row in rows
    ]


# ---------------- Chat Sessions ----------------

def create_chat_session(
    title: str = "New Chat",
    document_ids: list[int] | None = None,
) -> dict:
    clean_title = (title or "New Chat").strip() or "New Chat"
    doc_ids = document_ids or []
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO chat_sessions (title, document_ids)
                VALUES (%s, %s)
                RETURNING id, title, document_ids, created_at, updated_at;
                """,
                (clean_title, doc_ids),
            )
            row = cur.fetchone()
        conn.commit()
    return {
        "id": row[0],
        "title": row[1],
        "document_ids": list(row[2] or []),
        "created_at": row[3].isoformat(),
        "updated_at": row[4].isoformat(),
    }


def list_chat_sessions() -> list[dict]:
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, title, document_ids, created_at, updated_at
                FROM chat_sessions
                ORDER BY updated_at DESC, id DESC;
                """
            )
            rows = cur.fetchall()
    return [
        {
            "id": row[0],
            "title": row[1],
            "document_ids": list(row[2] or []),
            "created_at": row[3].isoformat(),
            "updated_at": row[4].isoformat(),
        }
        for row in rows
    ]


def get_chat_session(session_id: int) -> dict | None:
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, title, document_ids, created_at, updated_at
                FROM chat_sessions
                WHERE id = %s;
                """,
                (session_id,),
            )
            row = cur.fetchone()
    if not row:
        return None
    return {
        "id": row[0],
        "title": row[1],
        "document_ids": list(row[2] or []),
        "created_at": row[3].isoformat(),
        "updated_at": row[4].isoformat(),
    }


def update_chat_session(
    session_id: int,
    title: str | None = None,
    document_ids: list[int] | None = None,
) -> dict | None:
    updates = ["updated_at = NOW()"]
    params: list = []

    if title is not None:
        clean_title = title.strip() or "New Chat"
        updates.append("title = %s")
        params.append(clean_title)

    if document_ids is not None:
        updates.append("document_ids = %s")
        params.append(document_ids)

    params.append(session_id)

    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                f"""
                UPDATE chat_sessions
                SET {", ".join(updates)}
                WHERE id = %s
                RETURNING id, title, document_ids, created_at, updated_at;
                """,
                tuple(params),
            )
            row = cur.fetchone()
        conn.commit()
    if not row:
        return None
    return {
        "id": row[0],
        "title": row[1],
        "document_ids": list(row[2] or []),
        "created_at": row[3].isoformat(),
        "updated_at": row[4].isoformat(),
    }


def delete_chat_session(session_id: int) -> bool:
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM chat_sessions WHERE id = %s;", (session_id,))
            deleted = cur.rowcount > 0
        conn.commit()
    return deleted


# ---------------- Chat Messages ----------------

def save_chat_message(
    role: str,
    content: str,
    sources: list[dict] | None = None,
    document_id: int | None = None,
    session_id: int | None = None,
    metrics: dict | None = None,
):
    sources_json = json.dumps(sources or [])
    metrics_json = json.dumps(metrics) if metrics is not None else None
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO chat_messages (document_id, session_id, role, content, sources, metrics)
                VALUES (%s, %s, %s, %s, %s::jsonb, %s::jsonb);
                """,
                (document_id, session_id, role, content, sources_json, metrics_json),
            )
            if session_id is not None:
                cur.execute(
                    "UPDATE chat_sessions SET updated_at = NOW() WHERE id = %s;",
                    (session_id,),
                )
        conn.commit()


def get_chat_history(
    document_id: int | None = None,
    session_id: int | None = None,
) -> list[dict]:
    with get_connection() as conn:
        with conn.cursor() as cur:
            if session_id is not None:
                cur.execute(
                    """
                    SELECT role, content, sources, metrics
                    FROM chat_messages
                    WHERE session_id = %s
                    ORDER BY id ASC;
                    """,
                    (session_id,),
                )
            elif document_id is not None:
                cur.execute(
                    """
                    SELECT role, content, sources, metrics
                    FROM chat_messages
                    WHERE document_id = %s
                    ORDER BY id ASC;
                    """,
                    (document_id,),
                )
            else:
                return []
            rows = cur.fetchall()

    return [
        {
            "role": row[0],
            "text": row[1],
            "sources": row[2] if isinstance(row[2], list) else [],
            "metrics": row[3] if isinstance(row[3], dict) else None,
        }
        for row in rows
    ]


def clear_chat_history(
    document_id: int | None = None,
    session_id: int | None = None,
) -> int:
    with get_connection() as conn:
        with conn.cursor() as cur:
            if session_id is not None:
                cur.execute(
                    "DELETE FROM chat_messages WHERE session_id = %s;",
                    (session_id,),
                )
            elif document_id is not None:
                cur.execute(
                    "DELETE FROM chat_messages WHERE document_id = %s;",
                    (document_id,),
                )
            else:
                return 0
            deleted = cur.rowcount
        conn.commit()
    return deleted