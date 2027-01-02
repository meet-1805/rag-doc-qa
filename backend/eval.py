import argparse
import json
import re
import time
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
    for match in re.findall(
        r"\[(?:[^\[\]]+?[,·\s-]+)?p\.\s*([\d,\s\.p]+)\]", answer, re.IGNORECASE
    ):
        for num in re.findall(r"\d+", match):
            cited.add(int(num))
    return cited


def _avg(values: list[float]) -> float:
    return sum(values) / len(values) if values else 0.0


def run_eval(
    dataset_path: Path,
    top_k: int = 5,
    candidate_k: int = 20,
    output_path: Path | None = None,
):
    items = json.loads(dataset_path.read_text(encoding="utf-8"))

    answerable_count = 0
    unanswerable_count = 0
    hits_before = 0
    hits_after = 0
    mrr_before = 0.0
    mrr_after = 0.0
    citation_hits = 0
    citation_present = 0
    citation_grounded = 0
    refusals = 0

    retrieval_times_ms: list[float] = []
    rerank_times_ms: list[float] = []
    gen_times_ms: list[float] = []
    total_times_ms: list[float] = []
    results: list[dict] = []

    print(
        f"\nRunning RAG eval on {len(items)} questions "
        f"(candidate_k={candidate_k}, top_k={top_k})\n"
    )
    print("-" * 80)

    for idx, item in enumerate(items, start=1):
        question = item["question"]
        doc_ids = item.get("document_ids") or None
        expected = set(item.get("expected_pages") or [])
        answerable = bool(item.get("answerable", True))

        t_start = time.perf_counter()

        t_ret = time.perf_counter()
        q_emb = embed_texts([question], task_type="RETRIEVAL_QUERY")[0]
        raw_chunks = search_similar_chunks(
            query_embedding=q_emb,
            document_ids=doc_ids,
            top_k=candidate_k,
            query_text=question,
        )
        ret_ms = (time.perf_counter() - t_ret) * 1000

        t_rerank = time.perf_counter()
        reranked = rerank_chunks(question, raw_chunks, top_k=top_k)
        rerank_ms = (time.perf_counter() - t_rerank) * 1000

        raw_pages = [c["page_number"] for c in raw_chunks[:top_k]]
        reranked_pages = [c["page_number"] for c in reranked]
        retrieved_set = set(reranked_pages)

        t_gen = time.perf_counter()
        answer = "".join(
            stream_answer_question(question, reranked, history=None)
        ).strip()
        gen_ms = (time.perf_counter() - t_gen) * 1000
        total_ms = (time.perf_counter() - t_start) * 1000

        retrieval_times_ms.append(ret_ms)
        rerank_times_ms.append(rerank_ms)
        gen_times_ms.append(gen_ms)
        total_times_ms.append(total_ms)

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
            has_citation = bool(cited)
            is_grounded = has_citation and cited.issubset(retrieved_set)
            cit_ok = bool(cited & expected)

            citation_present += int(has_citation)
            citation_grounded += int(is_grounded)
            citation_hits += int(cit_ok)

            print(
                f"[{idx}] ANS | hit@{top_k}: {int(hit_b)}->{int(hit_a)} | "
                f"MRR: {rr_b:.2f}->{rr_a:.2f} | "
                f"cited={sorted(cited)} expected={sorted(expected)} | "
                f"grounded={'Y' if is_grounded else 'N'} | "
                f"{ret_ms:.0f}+{rerank_ms:.0f}+{gen_ms:.0f}ms | "
                f"{'OK' if cit_ok else 'MISS'}"
            )

            results.append(
                {
                    "index": idx,
                    "answerable": True,
                    "question": question,
                    "hit_before": hit_b,
                    "hit_after": hit_a,
                    "mrr_before": round(rr_b, 4),
                    "mrr_after": round(rr_a, 4),
                    "cited_pages": sorted(cited),
                    "expected_pages": sorted(expected),
                    "retrieved_pages": reranked_pages,
                    "citation_present": has_citation,
                    "citation_grounded": is_grounded,
                    "citation_hit": cit_ok,
                    "latency_ms": {
                        "retrieval": round(ret_ms, 1),
                        "rerank": round(rerank_ms, 1),
                        "generation": round(gen_ms, 1),
                        "total": round(total_ms, 1),
                    },
                }
            )
        else:
            unanswerable_count += 1
            refused = bool(REFUSAL_PATTERNS.search(answer))
            refusals += int(refused)
            print(
                f"[{idx}] UNANS | refused={refused} | "
                f"{ret_ms:.0f}+{rerank_ms:.0f}+{gen_ms:.0f}ms | "
                f"Q: {question[:60]}"
            )
            if not refused:
                preview = answer.replace("\n", " ")[:240]
                print(f"    -> Answer: {preview}")

            results.append(
                {
                    "index": idx,
                    "answerable": False,
                    "question": question,
                    "refused": refused,
                    "latency_ms": {
                        "retrieval": round(ret_ms, 1),
                        "rerank": round(rerank_ms, 1),
                        "generation": round(gen_ms, 1),
                        "total": round(total_ms, 1),
                    },
                }
            )

    summary = {
        "total_questions": len(items),
        "answerable_count": answerable_count,
        "unanswerable_count": unanswerable_count,
        "top_k": top_k,
        "candidate_k": candidate_k,
        "avg_latency_ms": {
            "retrieval": round(_avg(retrieval_times_ms), 1),
            "rerank": round(_avg(rerank_times_ms), 1),
            "generation": round(_avg(gen_times_ms), 1),
            "total": round(_avg(total_times_ms), 1),
        },
    }

    print("-" * 80)
    print("SUMMARY")
    if answerable_count:
        summary["hit_before"] = round(hits_before / answerable_count, 4)
        summary["hit_after"] = round(hits_after / answerable_count, 4)
        summary["mrr_before"] = round(mrr_before / answerable_count, 4)
        summary["mrr_after"] = round(mrr_after / answerable_count, 4)
        summary["citation_presence"] = round(citation_present / answerable_count, 4)
        summary["citation_groundedness"] = round(
            citation_grounded / answerable_count, 4
        )
        summary["citation_accuracy"] = round(citation_hits / answerable_count, 4)

        print(
            f"  Hit@{top_k} (before rerank):  {hits_before}/{answerable_count} "
            f"({hits_before/answerable_count:.0%})"
        )
        print(
            f"  Hit@{top_k} (after rerank):   {hits_after}/{answerable_count} "
            f"({hits_after/answerable_count:.0%})"
        )
        print(f"  MRR@{top_k} (before rerank):  {mrr_before/answerable_count:.3f}")
        print(f"  MRR@{top_k} (after rerank):   {mrr_after/answerable_count:.3f}")
        print(
            f"  Citation presence:        {citation_present}/{answerable_count} "
            f"({citation_present/answerable_count:.0%})"
        )
        print(
            f"  Citation groundedness:    {citation_grounded}/{answerable_count} "
            f"({citation_grounded/answerable_count:.0%})"
        )
        print(
            f"  Citation accuracy:        {citation_hits}/{answerable_count} "
            f"({citation_hits/answerable_count:.0%})"
        )
    if unanswerable_count:
        summary["refusal_accuracy"] = round(refusals / unanswerable_count, 4)
        print(
            f"  Refusal accuracy:         {refusals}/{unanswerable_count} "
            f"({refusals/unanswerable_count:.0%})"
        )

    print(
        f"  Avg latency (ms):         retrieval={_avg(retrieval_times_ms):.1f} | "
        f"rerank={_avg(rerank_times_ms):.1f} | "
        f"gen={_avg(gen_times_ms):.1f} | "
        f"total={_avg(total_times_ms):.1f}"
    )
    print()

    if output_path is not None:
        report = {"summary": summary, "results": results}
        output_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
        print(f"Saved eval report to {output_path}\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description="Evaluate RAG retrieval, citation grounding, and latency."
    )
    parser.add_argument(
        "--dataset", default="eval_dataset.json", help="Path to JSON eval dataset."
    )
    parser.add_argument("--top-k", type=int, default=5)
    parser.add_argument("--candidate-k", type=int, default=20)
    parser.add_argument(
        "--output", default=None, help="Optional path to save JSON eval report."
    )
    args = parser.parse_args()
    run_eval(
        Path(args.dataset),
        top_k=args.top_k,
        candidate_k=args.candidate_k,
        output_path=Path(args.output) if args.output else None,
    )