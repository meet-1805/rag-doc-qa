import threading

_ranker = None
_ranker_lock = threading.Lock()
_load_failed = False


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
    """Reranks candidate chunks with FlashRank and returns the top_k most relevant."""
    if not chunks or len(chunks) <= 1:
        return chunks[:top_k]

    ranker = _get_ranker()
    if ranker is None:
        return chunks[:top_k]

    try:
        from flashrank import RerankRequest

        passages = [
            {"id": idx, "text": (c.get("content") or "")[:2000]}
            for idx, c in enumerate(chunks)
        ]
        request = RerankRequest(query=query, passages=passages)
        ranked = ranker.rerank(request)

        reordered: list[dict] = []
        for item in ranked[:top_k]:
            orig = dict(chunks[item["id"]])
            orig["rerank_score"] = round(float(item.get("score", 0.0)), 4)
            reordered.append(orig)
        return reordered
    except Exception as e:
        print(f"[RERANKER] Rerank failed ({e}); using original order.")
        return chunks[:top_k]