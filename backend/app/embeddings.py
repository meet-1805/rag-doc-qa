import math
import os
import random
import re
import threading
import time
from collections import OrderedDict
from dotenv import load_dotenv
from google import genai
from google.genai import errors, types

load_dotenv()

EMBEDDING_MODEL = "gemini-embedding-001"
EMBEDDING_DIM = 768
EMBED_BATCH_SIZE = int(os.getenv("EMBED_BATCH_SIZE", "32"))
EMBED_BATCH_DELAY = float(os.getenv("EMBED_BATCH_DELAY", "0.5"))
EMBED_MAX_RETRIES = int(os.getenv("EMBED_MAX_RETRIES", "5"))
EMBED_MAX_RETRY_WAIT = float(os.getenv("EMBED_MAX_RETRY_WAIT", "65.0"))
MAX_CACHE_SIZE = 512

_client = None
_client_lock = threading.Lock()
_query_cache: OrderedDict[tuple[str, str], list[float]] = OrderedDict()
_cache_lock = threading.Lock()


class QuotaExhaustedError(RuntimeError):
    """Raised when Gemini API quota/rate limit is exhausted."""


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


def _is_daily_quota_error(message: str) -> bool:
    lowered = message.lower()
    return (
        "perday" in lowered
        or "per day" in lowered
        or "daily quota" in lowered
        or "limit: 0" in lowered
    )


def _extract_retry_delay(message: str) -> float | None:
    """Parse Gemini's suggested retry wait time (e.g. 'retry in 34.2s' or 'retryDelay': '34s')."""
    patterns = [
        r"retry in\s+([\d.]+)\s*s",
        r"retryDelay['\"]?\s*:\s*['\"]?([\d.]+)\s*s",
    ]
    for pattern in patterns:
        match = re.search(pattern, message, flags=re.IGNORECASE)
        if match:
            try:
                return float(match.group(1))
            except ValueError:
                pass
    return None


def _embed_batch_with_retry(
    client: genai.Client,
    batch: list[str],
    task_type: str,
    max_retries: int = EMBED_MAX_RETRIES,
) -> list[list[float]]:
    delay = 2.0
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
            msg = str(e)

            if status == 429 and _is_daily_quota_error(msg):
                raise QuotaExhaustedError(
                    "Gemini API daily embedding quota exhausted. Wait for quota reset or check your plan/billing."
                ) from e

            is_retryable = status in (429, 500, 502, 503, 504) or isinstance(
                e, errors.ServerError
            )
            if not is_retryable or attempt == max_retries:
                if status == 429:
                    raise QuotaExhaustedError(
                        "Gemini API rate limit exceeded after multiple retries. Please wait a minute and try again."
                    ) from e
                raise

            suggested = _extract_retry_delay(msg) if status == 429 else None
            base_wait = suggested if suggested is not None else delay
            sleep_for = min(EMBED_MAX_RETRY_WAIT, base_wait + random.uniform(0.3, 1.0))
            print(
                f"[EMBED] {status} error (attempt {attempt + 1}/{max_retries}); "
                f"retrying in {sleep_for:.1f}s"
            )
            time.sleep(sleep_for)
            delay = min(EMBED_MAX_RETRY_WAIT, delay * 2.0)

    raise RuntimeError("Embedding retry loop exited unexpectedly.")


def embed_texts(
    texts: list[str],
    task_type: str = "RETRIEVAL_DOCUMENT",
) -> list[list[float]]:
    """Generate 768-d normalized embeddings with batching, pacing, retry/backoff, and query caching."""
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
        total_batches = (len(missing_texts) + EMBED_BATCH_SIZE - 1) // EMBED_BATCH_SIZE

        for batch_idx, start in enumerate(range(0, len(missing_texts), EMBED_BATCH_SIZE)):
            batch = missing_texts[start : start + EMBED_BATCH_SIZE]
            computed.extend(_embed_batch_with_retry(client, batch, task_type=task_type))
            if batch_idx < total_batches - 1 and EMBED_BATCH_DELAY > 0:
                time.sleep(EMBED_BATCH_DELAY)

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