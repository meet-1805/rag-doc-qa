from collections import OrderedDict
import hashlib
import os
import threading

_ranker = None
_ranker_lock = threading.Lock()
_load_failed = False

# Balance between original Hybrid RRF order and FlashRank rerank order.
# 0.0 = pure Hybrid RRF, 1.0 = pure FlashRank, 0.25 = slightly favor Hybrid RRF.
RERANK_WEIGHT = float(os.getenv("RERANK_WEIGHT", "0.25"))
RERANK_RRF_K = int(os.getenv("RERANK_RRF_K", "20"))
RERANK_MAX_CANDIDATES = int(os.getenv("RERANK_MAX_CANDIDATES", "12"))
RERANK_CACHE_MAX_SIZE = int(os.getenv("RERANK_CACHE_MAX_SIZE", "512"))

_rerank_cache: OrderedDict[str, list[dict]] = OrderedDict()
_cache_lock = threading.Lock()


def _make_cache_key(query: str, chunks: list[dict], top_k: int) -> str:
    h = hashlib.sha256()
    h.update(query.strip().lower().encode("utf-8"))
    h.update(f"|{top_k}|{RERANK_WEIGHT}|{RERANK_RRF_K}|".encode("utf-8"))
    for c in chunks:
        ident = (
            f"{c.get('document_id')}:{c.get('page_number')}:"
            f"{(c.get('content') or '')[:120]}"
        )
        h.update(ident.encode("utf-8"))
        h.update(b"|")
    return h.hexdigest()


def _cache_get(key: str) -> list[dict] | None:
    with _cache_lock:
        if key not in _rerank_cache:
            return None
        _rerank_cache.move_to_end(key)
        return [dict(item) for item in _rerank_cache[key]]


def _cache_set(key: str, value: list[dict]) -> None:
    with _cache_lock:
        _rerank_cache[key] = [dict(item) for item in value]
        _rerank_cache.move_to_end(key)
        if len(_rerank_cache) > RERANK_CACHE_MAX_SIZE:
            _rerank_cache.popitem(last=False)


def _get_ranker():
    global _ranker, _load_failed
    if _ranker is not None:
        return _ranker
    if _load_failed:
        return None

    with _ranker_lock:
        if _ranker is not None:
            return _ranker
        if _load_failed:
            return None
        try:
            from flashrank import Ranker

            _ranker = Ranker(max_length=512)
            print("[RERANKER] FlashRank initialized.")
        except Exception as e:
            _load_failed = True
            print(f"[RERANKER] Unavailable ({e}); falling back to hybrid RRF order.")
            return None
    return _ranker


def rerank_chunks(query: str, chunks: list[dict], top_k: int) -> list[dict]:
    """Reranks candidate chunks by fusing incoming Hybrid RRF order with FlashRank."""
    if not chunks or len(chunks) <= 1:
        return chunks[:top_k]

    candidates = chunks[: max(top_k, RERANK_MAX_CANDIDATES)]

    cache_key = _make_cache_key(query, candidates, top_k)
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    ranker = _get_ranker()
    if ranker is None:
        return candidates[:top_k]

    try:
        from flashrank import RerankRequest

        passages = [
            {"id": idx, "text": (c.get("content") or "")[:2000]}
            for idx, c in enumerate(candidates)
        ]
        request = RerankRequest(query=query, passages=passages)
        ranked = ranker.rerank(request)

        # Map each original index to its FlashRank rank and raw score.
        flashrank_meta: dict[int, tuple[int, float]] = {}
        for fr_rank, item in enumerate(ranked, start=1):
            flashrank_meta[item["id"]] = (fr_rank, float(item.get("score", 0.0)))

        w_fr = max(0.0, min(1.0, RERANK_WEIGHT))
        w_rrf = 1.0 - w_fr

        fused: list[tuple[float, int, dict]] = []
        for rrf_rank, chunk in enumerate(candidates, start=1):
            orig_idx = rrf_rank - 1
            fr_rank, fr_score = flashrank_meta.get(
                orig_idx, (len(candidates) + 1, 0.0)
            )

            fused_score = (
                w_rrf * (1.0 / (RERANK_RRF_K + rrf_rank))
                + w_fr * (1.0 / (RERANK_RRF_K + fr_rank))
            )

            orig = dict(chunk)
            orig["rerank_score"] = round(fr_score, 4)
            fused.append((fused_score, -rrf_rank, orig))

        # Sort by fused score descending; break ties in favor of original Hybrid RRF rank.
        fused.sort(key=lambda x: (x[0], x[1]), reverse=True)
        results = [item[2] for item in fused[:top_k]]
        _cache_set(cache_key, results)
        return results
    except Exception as e:
        print(f"[RERANKER] Rerank failed ({e}); using original order.")
        return candidates[:top_k]