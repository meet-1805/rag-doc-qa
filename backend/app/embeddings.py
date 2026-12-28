import math
import os
import random
import threading
import time
from collections import OrderedDict
from dotenv import load_dotenv
from google import genai
from google.genai import errors, types

load_dotenv()

EMBEDDING_MODEL = "gemini-embedding-001"
EMBEDDING_DIM = 768
EMBED_BATCH_SIZE = 64
MAX_CACHE_SIZE = 512

_client = None
_client_lock = threading.Lock()
_query_cache: OrderedDict[tuple[str, str], list[float]] = OrderedDict()
_cache_lock = threading.Lock()


def get_client() -> genai.Client:
    global _client
    if _client is None:
        with _client_lock:
            if _client is None:
                api_key = os.getenv("GEMINI_API_KEY")
                if not api_key:
                    raise RuntimeError("GEMINI_API_KEY is not set in .env")
                _client = genai.Client(api_key=api_key)
    return _client


def _normalize(vec: list[float]) -> list[float]:
    norm = math.sqrt(sum(x * x for x in vec))
    return [x / norm for x in vec] if norm > 0 else vec


def _embed_batch_with_retry(
    client: genai.Client,
    batch: list[str],
    task_type: str,
    max_retries: int = 4,
) -> list[list[float]]:
    delay = 1.0
    for attempt in range(max_retries + 1):
        try:
            result = client.models.embed_content(
                model=EMBEDDING_MODEL,
                contents=batch,
                config=types.EmbedContentConfig(
                    task_type=task_type,
                    output_dimensionality=EMBEDDING_DIM,
                ),
            )
            return [_normalize(list(emb.values)) for emb in result.embeddings]
        except (errors.ClientError, errors.ServerError) as e:
            status = getattr(e, "code", None)
            is_retryable = status in (429, 500, 502, 503, 504) or isinstance(e, errors.ServerError)
            if not is_retryable or attempt == max_retries:
                raise
            sleep_for = delay + random.uniform(0, 0.4)
            print(f"[EMBED] {status} error (attempt {attempt + 1}/{max_retries}); retrying in {sleep_for:.1f}s")
            time.sleep(sleep_for)
            delay *= 2.0


def embed_texts(
    texts: list[str],
    task_type: str = "RETRIEVAL_DOCUMENT",
) -> list[list[float]]:
    """Generate 768-d normalized embeddings with batching, retry/backoff, and query caching."""
    if not texts:
        return []

    use_cache = task_type == "RETRIEVAL_QUERY"
    results: list[list[float] | None] = [None] * len(texts)
    missing_indices: list[int] = []
    missing_texts: list[str] = []

    if use_cache:
        with _cache_lock:
            for idx, text in enumerate(texts):
                key = (task_type, text.strip())
                if key in _query_cache:
                    _query_cache.move_to_end(key)
                    results[idx] = _query_cache[key]
                else:
                    missing_indices.append(idx)
                    missing_texts.append(text)
    else:
        missing_indices = list(range(len(texts)))
        missing_texts = list(texts)

    if missing_texts:
        client = get_client()
        computed: list[list[float]] = []
        for start in range(0, len(missing_texts), EMBED_BATCH_SIZE):
            batch = missing_texts[start : start + EMBED_BATCH_SIZE]
            computed.extend(_embed_batch_with_retry(client, batch, task_type=task_type))

        for idx, vec in zip(missing_indices, computed):
            results[idx] = vec

        if use_cache:
            with _cache_lock:
                for text, vec in zip(missing_texts, computed):
                    key = (task_type, text.strip())
                    _query_cache[key] = vec
                    _query_cache.move_to_end(key)
                while len(_query_cache) > MAX_CACHE_SIZE:
                    _query_cache.popitem(last=False)

    return results  # type: ignore[return-value]