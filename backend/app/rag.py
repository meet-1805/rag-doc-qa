import json
import random
import re
import time
from typing import Iterator
from google.genai import errors, types
from app.embeddings import get_client

GENERATION_MODELS = ["gemini-3.5-flash-lite", "gemini-3.8-flash"]

SYSTEM_PROMPT = """You are a helpful, accurate document Q&A assistant.
Answer the user's question using ONLY the provided context excerpts (and the recent conversation history to understand follow-up references like "it", "that", "explain in detail", or "the second point").

Formatting rules:
- Use clean Markdown (**bold** section titles, bullet lists, numbered lists, tables for comparisons).
- When outputting a Markdown table, put a blank line before the table and keep each row on its own line.
- Never use HTML tags like `<br>` inside Markdown tables; separate items with `; ` or ` / ` instead.
- Do NOT wrap text, pipelines, flows, or diagrams in LaTeX (never use `$$`, `$`, `\\text{}`, `\\rightarrow`, or `\\quad`). Always use plain Unicode arrows (`→`) instead.

Question-type rules:
- Single-choice MCQ: Start with **Answer: <letter>. <option text>** followed by a brief 1–2 sentence explanation citing the source.
- Multi-select ("Which of the following statements are correct?"): Evaluate each option (a, b, c, d) as **Correct** or **Incorrect** with a brief reason and citation, then summarize the correct option(s).
- True / False: Start with **Answer: True** or **Answer: False**, then give a brief justification with citation.
- Open-ended / Comparison: Give a clear, well-structured answer with bold headings, bullets, or a concise Markdown table.

Citation rules:
- Cite sources inline whenever you state a fact from a chunk:
  - Single document: cite as [p. 3].
  - Multiple documents: ALWAYS include the exact filename like [CH2 MEARN.pdf, p. 4].
- If the context does not contain the answer, say: "I couldn't find the answer in this document."
- Do not make up facts or use outside knowledge."""

STUDY_SYSTEM_PROMPT = """You are a helpful, accurate document study assistant.
You are given evenly sampled excerpts spanning the user's active document(s).
Complete the requested study task (Executive Summary, Quiz, Source Comparison, or Flashcards) using ONLY the information present in the provided excerpts.

Rules:
- Do NOT refuse with "I couldn't find the answer in this document." Build the best, most accurate output strictly from what IS present in the excerpts.
- Use clean Markdown (**bold** section titles, bullet lists, numbered lists, tables for comparisons).
- When outputting a Markdown table, put a blank line before the table and keep each row on its own line. Never use HTML tags like `<br>` inside Markdown tables.
- Do NOT wrap text, pipelines, flows, or diagrams in LaTeX. Always use plain Unicode arrows (`→`) instead.
- Cite sources inline whenever you state a fact:
  - Single document: cite as [p. 3].
  - Multiple documents: ALWAYS include the exact filename like [Week-8.pdf, p. 4].
- Follow the exact formatting requested in the user's prompt.
- Do not make up facts or use outside knowledge."""

REWRITE_PROMPT = """Rewrite the user's latest question into a clear, standalone search query using the recent conversation history.
Resolve pronouns like "it", "this", "that", or "they" using the previous messages.
Keep the rewritten query concise and focused on the topic being asked about.
Return ONLY the rewritten query text, with no quotes or explanation."""

TITLE_PROMPT = """Generate a concise, descriptive title (3 to 6 words) for a chat conversation based on the user's first question.
Do NOT use quotation marks, trailing punctuation, or filler like "Question about".
Return ONLY the short title text."""

SPLIT_PROMPT = """Analyze the user's message.
If it contains MULTIPLE distinct questions (for example a quiz, multiple MCQs, True/False items, or a list of separate questions—even if pasted on one single line without line breaks), split them into a JSON array of strings, preserving each question's FULL text and all of its answer options (a, b, c, d, etc.).
If it contains only ONE question (even if it has multiple sub-parts asking about the same topic), return a 1-element JSON array containing the original message.

Return ONLY a valid JSON array of strings, with no markdown fences and no extra explanation."""


def _is_retryable(err: Exception) -> bool:
    if isinstance(err, errors.ServerError):
        return True
    if isinstance(err, errors.ClientError):
        return getattr(err, "code", None) in (429, 500, 502, 503, 504)
    return False


def _generate_with_retry(
    contents: str,
    config: types.GenerateContentConfig,
    label: str,
    max_retries: int = 3,
):
    client = get_client()
    last_error = None

    for model_name in GENERATION_MODELS:
        delay = 1.0
        for attempt in range(max_retries + 1):
            try:
                return client.models.generate_content(
                    model=model_name,
                    contents=contents,
                    config=config,
                )
            except (errors.ClientError, errors.ServerError) as e:
                last_error = e
                if not _is_retryable(e) or attempt == max_retries:
                    print(f"[{label}] {model_name} failed: {e}")
                    break
                sleep_for = delay + random.uniform(0, 0.4)
                print(
                    f"[{label}] {model_name} {getattr(e, 'code', 'err')} "
                    f"(attempt {attempt + 1}/{max_retries}); retrying in {sleep_for:.1f}s"
                )
                time.sleep(sleep_for)
                delay *= 2.0

    raise last_error


def _format_history(history: list[dict] | None, max_messages: int = 6) -> str:
    if not history:
        return ""
    recent = history[-max_messages:]
    lines = []
    for msg in recent:
        role_label = "User" if msg.get("role") == "user" else "Assistant"
        text = (msg.get("text") or "").strip()
        if len(text) > 25000:
            text = text[:25000] + "..."
        lines.append(f"{role_label}: {text}")
    return "\n".join(lines)


def split_questions(text: str, max_questions: int = 25) -> list[str]:
    cleaned = (text or "").strip()
    if not cleaned:
        return []

    q_marks = cleaned.count("?")
    has_options = bool(re.search(r"\b[a-d][\.\)]\s", cleaned, re.IGNORECASE))
    if len(cleaned) < 220 and q_marks <= 1 and not has_options:
        return [cleaned]

    try:
        response = _generate_with_retry(
            contents=f"User message:\n{cleaned}",
            config=types.GenerateContentConfig(
                system_instruction=SPLIT_PROMPT,
                temperature=0.0,
                http_options=types.HttpOptions(timeout=15000),
            ),
            label="SPLIT",
        )
        raw = (response.text or "").strip()
        raw = re.sub(r"^```(?:json)?\s*", "", raw, flags=re.IGNORECASE)
        raw = re.sub(r"\s*```$", "", raw)
        parsed = json.loads(raw)
        if isinstance(parsed, list):
            items = [str(x).strip() for x in parsed if str(x).strip()]
            if items:
                return items[:max_questions]
    except Exception as e:
        print(f"[SPLIT] falling back to single question: {e}")

    return [cleaned]


def generate_chat_title(question: str) -> str:
    clean_q = (question or "").strip()
    if not clean_q:
        return "New Chat"

    fallback = clean_q[:42].strip() + ("..." if len(clean_q) > 42 else "")
    try:
        response = _generate_with_retry(
            contents=f"User question: {clean_q[:400]}\n\nShort title:",
            config=types.GenerateContentConfig(
                system_instruction=TITLE_PROMPT,
                temperature=0.3,
                http_options=types.HttpOptions(timeout=10000),
            ),
            label="TITLE",
            max_retries=2,
        )
        title = (response.text or "").strip().strip('"').strip("'").rstrip(".")
        if title:
            return title[:60]
    except Exception as e:
        print(f"[TITLE] fallback used: {e}")

    return fallback or "New Chat"


def rewrite_query_with_history(question: str, history: list[dict] | None) -> str:
    if not history:
        return question

    history_text = _format_history(history, max_messages=6)
    prompt = f"""Recent conversation:
{history_text}

Latest question: {question}

Standalone search query:"""

    try:
        response = _generate_with_retry(
            contents=prompt,
            config=types.GenerateContentConfig(
                system_instruction=REWRITE_PROMPT,
                temperature=0.0,
                http_options=types.HttpOptions(timeout=10000),
            ),
            label="REWRITE",
            max_retries=2,
        )
        rewritten = (response.text or "").strip().strip('"').strip("'")
        return rewritten or question
    except Exception as e:
        print(f"[REWRITE] fallback used: {e}")
        return question


def _build_prompt(
    question: str,
    chunks: list[dict],
    history: list[dict] | None = None,
) -> str:
    unique_files = {c.get("filename") for c in chunks if c.get("filename")}
    multi_doc = len(unique_files) > 1

    context_blocks = [
        (
            f"[{c['filename']}, p. {c['page_number']}] (similarity: {c['similarity']})\n{c['content']}"
            if multi_doc and c.get("filename")
            else f"[p. {c['page_number']}] (similarity: {c['similarity']})\n{c['content']}"
        )
        for c in chunks
    ]
    context_text = "\n\n---\n\n".join(context_blocks)
    history_text = _format_history(history, max_messages=6)

    if history_text:
        return f"""Recent conversation:
{history_text}

Context:
{context_text}

Question: {question}

Answer:"""

    return f"""Context:
{context_text}

Question: {question}

Answer:"""


def answer_question(
    question: str,
    chunks: list[dict],
    history: list[dict] | None = None,
) -> str:
    prompt = _build_prompt(question, chunks, history=history)
    response = _generate_with_retry(
        contents=prompt,
        config=types.GenerateContentConfig(
            system_instruction=SYSTEM_PROMPT,
            temperature=0.2,
            http_options=types.HttpOptions(timeout=25000),
        ),
        label="RAG",
    )
    return response.text


def stream_answer_question(
    question: str,
    chunks: list[dict],
    history: list[dict] | None = None,
    max_retries: int = 3,
    study_mode: str | None = None,
) -> Iterator[str]:
    prompt = _build_prompt(
        question,
        chunks,
        history=None if study_mode else history,
    )
    sys_prompt = STUDY_SYSTEM_PROMPT if study_mode else SYSTEM_PROMPT
    client = get_client()
    last_error = None

    for model_name in GENERATION_MODELS:
        delay = 1.0
        for attempt in range(max_retries + 1):
            yielded_any = False
            try:
                stream = client.models.generate_content_stream(
                    model=model_name,
                    contents=prompt,
                    config=types.GenerateContentConfig(
                        system_instruction=sys_prompt,
                        temperature=0.2,
                        http_options=types.HttpOptions(timeout=25000),
                    ),
                )
                for chunk in stream:
                    if chunk.text:
                        yielded_any = True
                        yield chunk.text
                return
            except (errors.ClientError, errors.ServerError) as e:
                last_error = e
                if yielded_any:
                    raise e
                if not _is_retryable(e) or attempt == max_retries:
                    print(f"[RAG STREAM] {model_name} failed: {e}")
                    break
                sleep_for = delay + random.uniform(0, 0.4)
                print(
                    f"[RAG STREAM] {model_name} {getattr(e, 'code', 'err')} "
                    f"(attempt {attempt + 1}/{max_retries}); retrying in {sleep_for:.1f}s"
                )
                time.sleep(sleep_for)
                delay *= 2.0

    if last_error:
        raise last_error