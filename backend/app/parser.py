import io
import random
import time
from pathlib import Path

import fitz  # PyMuPDF
from google.genai import errors, types

from app.embeddings import get_client

OCR_MODELS = ["gemini-3.5-flash-lite", "gemini-3.8-flash"]
LOW_TEXT_THRESHOLD = 80
MAX_OCR_PAGES_PER_PDF = 25
SUPPORTED_EXTENSIONS = {".pdf", ".docx", ".pptx"}

OCR_PROMPT = """Transcribe all readable text, headings, bullet points, diagrams, and tables from this PDF page image accurately.
Rules:
- Preserve structure using clean Markdown.
- Format any tables as proper Markdown tables.
- For diagrams/flowcharts, describe the labeled components and arrows using plain Unicode arrows (→).
- Do NOT add commentary or wrap the output in markdown code fences.
- If the page is blank or contains no readable text, return an empty string."""


def _table_to_markdown(rows: list[list[str | None]]) -> str:
    cleaned_rows: list[list[str]] = []
    for row in rows:
        cells = [(c or "").replace("\n", " ").strip() for c in row]
        if any(cells):
            cleaned_rows.append(cells)
    if not cleaned_rows:
        return ""

    col_count = max(len(r) for r in cleaned_rows)
    padded = [r + [""] * (col_count - len(r)) for r in cleaned_rows]

    header = "| " + " | ".join(padded[0]) + " |"
    separator = "| " + " | ".join(["---"] * col_count) + " |"
    body = ["| " + " | ".join(r) + " |" for r in padded[1:]]
    return "\n".join([header, separator, *body])


def _extract_tables_markdown(page: fitz.Page) -> list[str]:
    tables_md: list[str] = []
    try:
        finder = page.find_tables()
        for table in getattr(finder, "tables", []):
            md = _table_to_markdown(table.extract())
            if md:
                tables_md.append(md)
    except Exception as e:
        print(f"[PARSER] Table extraction skipped on page {page.number + 1}: {e}")
    return tables_md


def _ocr_page_with_gemini(page: fitz.Page, max_retries: int = 2) -> str:
    pix = page.get_pixmap(dpi=150)
    img_bytes = pix.tobytes("png")
    client = get_client()

    image_part = types.Part.from_bytes(data=img_bytes, mime_type="image/png")

    for model_name in OCR_MODELS:
        delay = 1.0
        for attempt in range(max_retries + 1):
            try:
                response = client.models.generate_content(
                    model=model_name,
                    contents=[OCR_PROMPT, image_part],
                    config=types.GenerateContentConfig(
                        temperature=0.0,
                        http_options=types.HttpOptions(timeout=25000),
                    ),
                )
                return (response.text or "").strip()
            except (errors.ClientError, errors.ServerError) as e:
                status = getattr(e, "code", None)
                is_retryable = status in (429, 500, 502, 503, 504) or isinstance(e, errors.ServerError)
                if not is_retryable or attempt == max_retries:
                    print(f"[OCR] Page {page.number + 1} failed on {model_name}: {e}")
                    break
                sleep_for = delay + random.uniform(0, 0.4)
                print(
                    f"[OCR] Page {page.number + 1} {status} "
                    f"(attempt {attempt + 1}/{max_retries}); retrying in {sleep_for:.1f}s"
                )
                time.sleep(sleep_for)
                delay *= 2.0

    return ""


def extract_pages_from_pdf(pdf_bytes: bytes, enable_ocr: bool = True) -> list[dict]:
    """
    Extracts text and Markdown tables from each PDF page.
    Falls back to Gemini Vision OCR for scanned or low-text pages.
    Returns: [{"page_number": int, "text": str}, ...]
    """
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    pages: list[dict] = []
    ocr_count = 0

    try:
        for page in doc:
            page_num = page.number + 1
            text = (page.get_text("text") or "").strip()
            tables_md = _extract_tables_markdown(page)

            combined_parts: list[str] = []
            if text:
                combined_parts.append(text)
            if tables_md:
                combined_parts.append("\n\n".join(tables_md))

            combined_text = "\n\n".join(combined_parts).strip()

            if enable_ocr and len(text) < LOW_TEXT_THRESHOLD and ocr_count < MAX_OCR_PAGES_PER_PDF:
                print(f"[PARSER] Page {page_num} has low text ({len(text)} chars); running Gemini OCR...")
                ocr_text = _ocr_page_with_gemini(page)
                ocr_count += 1
                if ocr_text:
                    combined_text = ocr_text

            if combined_text:
                pages.append({"page_number": page_num, "text": combined_text})
    finally:
        doc.close()

    return pages


def extract_pages_from_docx(docx_bytes: bytes) -> list[dict]:
    """
    Extracts paragraphs and tables from a .docx file.
    Groups content into pseudo-pages (~2,500 chars each) so citations stay granular.
    """
    from docx import Document

    doc = Document(io.BytesIO(docx_bytes))
    blocks: list[str] = []

    for p in doc.paragraphs:
        text = (p.text or "").strip()
        if text:
            blocks.append(text)

    for table in doc.tables:
        rows = [[cell.text for cell in row.cells] for row in table.rows]
        md = _table_to_markdown(rows)
        if md:
            blocks.append(md)

    pages: list[dict] = []
    current_parts: list[str] = []
    current_len = 0
    page_num = 1
    page_char_limit = 2500

    for block in blocks:
        if current_parts and current_len + len(block) > page_char_limit:
            pages.append({"page_number": page_num, "text": "\n\n".join(current_parts)})
            page_num += 1
            current_parts = []
            current_len = 0
        current_parts.append(block)
        current_len += len(block)

    if current_parts:
        pages.append({"page_number": page_num, "text": "\n\n".join(current_parts)})

    return pages


def extract_pages_from_pptx(pptx_bytes: bytes) -> list[dict]:
    """
    Extracts text frames, tables, and speaker notes from each slide of a .pptx file.
    Maps slide number -> page_number for consistent citations.
    """
    from pptx import Presentation

    prs = Presentation(io.BytesIO(pptx_bytes))
    pages: list[dict] = []

    for idx, slide in enumerate(prs.slides, start=1):
        parts: list[str] = []

        for shape in slide.shapes:
            if shape.has_text_frame:
                text = (shape.text_frame.text or "").strip()
                if text:
                    parts.append(text)
            if shape.has_table:
                rows = [[cell.text for cell in row.cells] for row in shape.table.rows]
                md = _table_to_markdown(rows)
                if md:
                    parts.append(md)

        if slide.has_notes_slide and slide.notes_slide.notes_text_frame:
            notes = (slide.notes_slide.notes_text_frame.text or "").strip()
            if notes:
                parts.append(f"Speaker notes: {notes}")

        combined = "\n\n".join(parts).strip()
        if combined:
            pages.append({"page_number": idx, "text": combined})

    return pages


def extract_pages_from_file(filename: str, file_bytes: bytes, enable_ocr: bool = True) -> list[dict]:
    ext = Path(filename or "").suffix.lower()
    if ext == ".pdf":
        return extract_pages_from_pdf(file_bytes, enable_ocr=enable_ocr)
    if ext == ".docx":
        return extract_pages_from_docx(file_bytes)
    if ext == ".pptx":
        return extract_pages_from_pptx(file_bytes)
    raise ValueError(f"Unsupported file type: {ext or 'unknown'}")