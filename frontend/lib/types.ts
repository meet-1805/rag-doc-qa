export type MatchType = "hybrid" | "vector" | "fts" | "sampled";

export interface DocumentItem {
  id: number;
  filename: string;
  total_pages: number;
}

export interface ChatSession {
  id: number;
  title: string;
  document_ids: number[];
  created_at: string;
  updated_at: string;
}

export interface SourceChunk {
  document_id?: number;
  filename?: string;
  page_number: number;
  similarity: number;
  content: string;
  match_type?: MatchType;
  vector_rank?: number | null;
  fts_rank?: number | null;
  rrf_score?: number;
}

export interface ChatMetrics {
  retrieval_ms: number;
  rerank_ms: number;
  ttft_ms: number | null;
  total_ms: number;
  mode?: "single" | "multi" | "summary" | "quiz" | "compare" | "flashcards";
  sources_count?: number;
}

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  sources?: SourceChunk[];
  metrics?: ChatMetrics;
}

export interface HighlightedQuote {
  text: string;
  page_number: number;
  filename?: string;
  document_id?: number;
  match_type?: MatchType;
}

export interface QuizQuestion {
  number: number;
  question: string;
  options: { label: string; text: string }[];
  correctAnswer?: string;
  explanation?: string;
}

export interface FlashcardItem {
  number: number;
  front: string;
  back: string;
}