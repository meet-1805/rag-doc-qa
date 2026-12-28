import argparse
import json
import re
from pathlib import Path

from app.db import search_similar_chunks
from app.embeddings import embed_texts
from app.rag import stream_answer_question
from app.reranker import rerank_chunks

REFUSAL_PATTERNS = re.compile(
    r"(not (mentioned|found|provided|stated|specified|contained|included|available)|"
    r"no (mention|information|record|data|details)|"
    r"(?:can|could)(?:n't| not) (find|answer|determine|locate)|"
    r"don't have enough information|"
    r"do not have enough information|"
    r"does(?:n't| not) (mention|contain|specify|include|provide|state)|"
    r"unable to (find|answer|determine)|"
    r"unavailable in the (provided )?(sources|documents|context)|"
    r"isn't (mentioned|found|provided|stated|specified|contained|included|available))",
    re.IGNORECASE,
)


def _reciprocal_rank(pages: list[int], expected: set[int]) -> float:
    for rank, p in enumerate(pages, start=1):
        if p in expected:
            return 1.0 / rank
    return 0.0


def _cited_pages(answer: str) -> set[int]:
    cited: set[int] = set()
    for match in re.findall(r"\[(?:[^\[\]]+?[,·\s-]+)?p\.\s*([\d,\s\.p]+)\]", answer, re.IGNORECASE):
        for num in re.findall(r"\d+", match):
            cited.add(int(num))
    return cited


def run_eval(dataset_path: Path, top_k: int = 5, candidate_k: int = 20):
    items = json.loads(dataset_path.read_text(encoding="utf-8"))

    answerable_count = 0
    unanswerable_count = 0
    hits_before = 0
    hits_after = 0
    mrr_before = 0.0
    mrr_after = 0.0
    citation_hits = 0
    refusals = 0

    print(f"\nRunning RAG eval on {len(items)} questions (candidate_k={candidate_k}, top_k={top_k})\n")
    print("-" * 72)

    for idx, item in enumerate(items, start=1):
        question = item["question"]
        doc_ids = item.get("document_ids") or None
        expected = set(item.get("expected_pages") or [])
        answerable = bool(item.get("answerable", True))

        q_emb = embed_texts([question], task_type="RETRIEVAL_QUERY")[0]
        raw_chunks = search_similar_chunks(
            query_embedding=q_emb,
            document_ids=doc_ids,
            top_k=candidate_k,
            query_text=question,
        )
        reranked = rerank_chunks(question, raw_chunks, top_k=top_k)

        raw_pages = [c["page_number"] for c in raw_chunks[:top_k]]
        reranked_pages = [c["page_number"] for c in reranked]

        answer = "".join(stream_answer_question(question, reranked, history=None)).strip()

        if answerable:
            answerable_count += 1
            hit_b = any(p in expected for p in raw_pages)
            hit_a = any(p in expected for p in reranked_pages)
            rr_b = _reciprocal_rank(raw_pages, expected)
            rr_a = _reciprocal_rank(reranked_pages, expected)

            hits_before += int(hit_b)
            hits_after += int(hit_a)
            mrr_before += rr_b
            mrr_after += rr_a

            cited = _cited_pages(answer)
            cit_ok = bool(cited & expected)
            citation_hits += int(cit_ok)

            print(
                f"[{idx}] ANS | hit@{top_k}: {int(hit_b)}->{int(hit_a)} | "
                f"MRR: {rr_b:.2f}->{rr_a:.2f} | cited={sorted(cited)} expected={sorted(expected)} | "
                f"{'OK' if cit_ok else 'MISS'}"
            )
        else:
            unanswerable_count += 1
            refused = bool(REFUSAL_PATTERNS.search(answer))
            refusals += int(refused)
            print(f"[{idx}] UNANS | refused={refused} | Q: {question[:60]}")
            if not refused:
                preview = answer.replace("\n", " ")[:240]
                print(f"    -> Answer: {preview}")

    print("-" * 72)
    print("SUMMARY")
    if answerable_count:
        print(f"  Hit@{top_k} (before rerank): {hits_before}/{answerable_count} ({hits_before/answerable_count:.0%})")
        print(f"  Hit@{top_k} (after rerank):  {hits_after}/{answerable_count} ({hits_after/answerable_count:.0%})")
        print(f"  MRR@{top_k} (before rerank): {mrr_before/answerable_count:.3f}")
        print(f"  MRR@{top_k} (after rerank):  {mrr_after/answerable_count:.3f}")
        print(f"  Citation accuracy:       {citation_hits}/{answerable_count} ({citation_hits/answerable_count:.0%})")
    if unanswerable_count:
        print(f"  Refusal accuracy:        {refusals}/{unanswerable_count} ({refusals/unanswerable_count:.0%})")
    print()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Evaluate RAG retrieval and generation quality.")
    parser.add_argument("--dataset", default="eval_dataset.json", help="Path to JSON eval dataset.")
    parser.add_argument("--top-k", type=int, default=5)
    parser.add_argument("--candidate-k", type=int, default=20)
    args = parser.parse_args()
    run_eval(Path(args.dataset), top_k=args.top_k, candidate_k=args.candidate_k)