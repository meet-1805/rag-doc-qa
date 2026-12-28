def chunk_pages(
    pages: list[dict],
    chunk_size: int = 800,
    chunk_overlap: int = 120,
) -> list[dict]:
    if chunk_overlap >= chunk_size:
        raise ValueError("chunk_overlap must be smaller than chunk_size.")

    chunks = []
    step = chunk_size - chunk_overlap

    for page in pages:
        text = page["text"]
        page_number = page["page_number"]
        chunk_index = 0

        for start in range(0, len(text), step):
            chunk_text = text[start : start + chunk_size].strip()
            if chunk_text:
                chunks.append({
                    "page_number": page_number,
                    "chunk_index": chunk_index,
                    "char_count": len(chunk_text),
                    "text": chunk_text,
                })
                chunk_index += 1

            # Stop once we've reached the end of this page
            if start + chunk_size >= len(text):
                break

    return chunks