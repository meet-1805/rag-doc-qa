"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertCircle,
  BookOpenCheck,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eraser,
  ExternalLink,
  FileText,
  FolderPlus,
  GitCompareArrows,
  Highlighter,
  Layers,
  ListChecks,
  Loader2,
  Menu,
  MessageSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Search,
  Send,
  Shuffle,
  Sparkles,
  Square,
  Sun,
  Trash2,
  Upload,
  User,
  X,
  XCircle,
} from "lucide-react";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "http://127.0.0.1:8000";

type MatchType = "hybrid" | "vector" | "fts" | "sampled";

interface DocumentItem {
  id: number;
  filename: string;
  total_pages: number;
}

interface ChatSession {
  id: number;
  title: string;
  document_ids: number[];
  created_at: string;
  updated_at: string;
}

interface SourceChunk {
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

interface ChatMetrics {
  retrieval_ms: number;
  rerank_ms: number;
  ttft_ms: number | null;
  total_ms: number;
  mode?: "single" | "multi" | "summary" | "quiz" | "compare" | "flashcards";
  sources_count?: number;
}

interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  sources?: SourceChunk[];
  metrics?: ChatMetrics;
}

interface HighlightedQuote {
  text: string;
  page_number: number;
  filename?: string;
  document_id?: number;
  match_type?: MatchType;
}

interface QuizQuestion {
  number: number;
  question: string;
  options: { label: string; text: string }[];
  correctAnswer?: string;
  explanation?: string;
}

interface FlashcardItem {
  number: number;
  front: string;
  back: string;
}

const STARTER_PROMPTS = [
  "Summarize the main purpose of these sources",
  "What technologies or methods are used?",
  "What are the key results or findings?",
  "List any limitations or future work mentioned",
];

const STUDY_MODES = [
  {
    id: "summary",
    label: "Executive Summary",
    icon: ScrollText,
    minSources: 1,
    buildPrompt: (names: string[]) =>
      `Create a concise Executive Summary across the active source(s) (${names.join(
        ", "
      )}). Structure your answer with:\n\n1. **TL;DR** (2-3 sentences)\n2. **Key Takeaways** (5 bullet points)\n3. **Important Terms / Concepts** (brief definitions)\n4. **Open Questions or Limitations**\n\nInclude inline citations for every claim.`,
  },
  {
    id: "quiz",
    label: "Quiz Generator",
    icon: BookOpenCheck,
    minSources: 1,
    buildPrompt: (names: string[]) =>
      `Generate a 5-question multiple-choice quiz (options A, B, C, D) grounded strictly in the active source(s) (${names.join(
        ", "
      )}). Mix factual recall and conceptual understanding.\n\nUse this exact formatting:\n1. Question text\n- A. Option text\n- B. Option text\n- C. Option text\n- D. Option text\n\nAt the end, include an **Answer Key** section formatted as:\n1. **A** — 1-sentence explanation with inline citation.`,
  },
  {
    id: "compare",
    label: "Compare Sources",
    icon: GitCompareArrows,
    minSources: 2,
    buildPrompt: (names: string[]) =>
      `Compare the following checked sources side by side: ${names.join(
        ", "
      )}. Present a **Markdown table** with columns for each source comparing:\n- Core Purpose / Scope\n- Key Technologies, Methods, or Concepts\n- Main Findings / Highlights\n- Limitations or Gaps\n\nFollow the table with a short **Synthesis** of where they agree and differ. Include inline citations in every cell.`,
  },
  {
    id: "flashcards",
    label: "Flashcards",
    icon: Layers,
    minSources: 1,
    buildPrompt: (names: string[]) =>
      `Using the provided excerpts from the active source(s) (${names.join(
        ", "
      )}), generate 6 study flashcards covering the main definitions, architectures, protocols, models, key concepts, and facts found in the excerpts. Do NOT refuse—create the 6 best flashcards strictly from the information that IS present in the excerpts.\n\nUse this exact formatting for every card:\n1. **Front:** Concise question or term\n   **Back:** Clear 1-2 sentence answer with inline citation.`,
  },
] as const;

const SCROLLBAR_CLASS =
  "[&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-zinc-300 dark:[&::-webkit-scrollbar-thumb]:bg-zinc-800 hover:[&::-webkit-scrollbar-thumb]:bg-zinc-400 dark:hover:[&::-webkit-scrollbar-thumb]:bg-zinc-700";

function linkifyCitations(text: string): string {
  const withDocCitations = text.replace(
    /\[([^\[\]]*?\.(?:pdf|docx|pptx)[^\[\]]*)\]/gi,
    (fullMatch, inner: string) => {
      const segments = inner.split(/\s*;\s*/);
      const links: string[] = [];

      for (const seg of segments) {
        const segMatch = seg.match(
          /^(.+?\.(?:pdf|docx|pptx))[,·\s-]+p\.\s*([\d,\s]+)$/i
        );
        if (!segMatch) return fullMatch;

        const cleanName = segMatch[1].trim();
        const pages = segMatch[2].match(/\d+/g) ?? [];
        if (pages.length === 0) return fullMatch;

        for (const p of pages) {
          links.push(
            `[${cleanName}, p. ${p}](#doc-${encodeURIComponent(cleanName)}::${p})`
          );
        }
      }

      return links.length > 0 ? links.join(" ") : fullMatch;
    }
  );

  return withDocCitations.replace(/\[p\.\s*[\d,\s\.p]+\]/gi, (match) => {
    const pages = match.match(/\d+/g) ?? [];
    return pages.map((p) => `[p. ${p}](#page-${p})`).join(" ");
  });
}

function formatUserMessage(text: string): string {
  const summaryMatch = text.match(
    /^Create a concise Executive Summary across the active source\(s\) \((.+?)\)\./i
  );
  if (summaryMatch) return `Executive Summary — ${summaryMatch[1]}`;

  const quizMatch = text.match(
    /^Generate a 5-question multiple-choice quiz .*? active source\(s\) \((.+?)\)\./i
  );
  if (quizMatch) return `Quiz Generator — ${quizMatch[1]}`;

  const compareMatch = text.match(
    /^Compare the following checked sources side by side: ([^\n]+?)\.\s*Present/i
  );
  if (compareMatch) return `Compare Sources — ${compareMatch[1]}`;

  const flashcardsMatch = text.match(
    /^Using the provided excerpts from the active source\(s\) \((.+?)\),/i
  );
  if (flashcardsMatch) return `Flashcards — ${flashcardsMatch[1]}`;

  return text;
}

function detectStudyMode(text: string): string | undefined {
  if (/^Create a concise Executive Summary across the active source/i.test(text))
    return "summary";
  if (/^Generate a 5-question multiple-choice quiz/i.test(text))
    return "quiz";
  if (/^Compare the following checked sources side by side:/i.test(text))
    return "compare";
  if (/^Using the provided excerpts from the active source/i.test(text))
    return "flashcards";
  return undefined;
}

function buildSearchTermFromQuote(text: string): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  const words = cleaned.split(" ").filter((w) => w.length > 2);
  return words.slice(0, 6).join(" ");
}

function slugifyFilename(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "rag-chat"
  );
}

function escapeCsvCell(value: string): string {
  const normalized = value.replace(/\r?\n/g, " ").trim();
  return `"${normalized.replace(/"/g, '""')}"`;
}

function parseInteractiveQuiz(text: string): QuizQuestion[] | null {
  const keySplit = text.split(/(?:^|\n)(?:#{1,4}\s*|\*\*\s*)Answer Key\b[^\n]*/i);
  if (keySplit.length < 2) return null;

  const questionsPart = keySplit[0];
  const answerKeyPart = keySplit.slice(1).join("\n");

  const questionRegex =
    /(?:^|\n)\s*(\d+)\.\s*(?:\*\*)?(.+?)(?:\*\*)?\s*\n((?:\s*(?:[-*]\s*)?[A-D][\.\)]\s*.+(?:\n|$))+)/g;

  const questions: QuizQuestion[] = [];
  let qMatch: RegExpExecArray | null;

  while ((qMatch = questionRegex.exec(questionsPart)) !== null) {
    const number = parseInt(qMatch[1], 10);
    const questionText = qMatch[2].replace(/\*\*/g, "").trim();
    const optionsBlock = qMatch[3];
    const options: { label: string; text: string }[] = [];

    const optRegex = /(?:^|\n)\s*(?:[-*]\s*)?([A-D])[\.\)]\s*(.+)/g;
    let oMatch: RegExpExecArray | null;
    while ((oMatch = optRegex.exec(optionsBlock)) !== null) {
      options.push({
        label: oMatch[1].toUpperCase(),
        text: oMatch[2].trim(),
      });
    }

    if (options.length >= 2) {
      questions.push({ number, question: questionText, options });
    }
  }

  if (questions.length < 2) return null;

  const ansMap = new Map<number, { answer: string; explanation: string }>();
  const ansRegex =
    /(?:^|\n)\s*(?:[-*]\s*)?(\d+)\.\s*(?:\*\*)?([A-D])(?:[\.\):]|\*\*)?\s*(?:[—–\-:]\s*)?(.*)/g;
  let aMatch: RegExpExecArray | null;
  while ((aMatch = ansRegex.exec(answerKeyPart)) !== null) {
    const num = parseInt(aMatch[1], 10);
    const letter = aMatch[2].toUpperCase();
    const expl = (aMatch[3] || "").replace(/^\*\*\s*/, "").trim();
    ansMap.set(num, { answer: letter, explanation: expl });
  }

  if (ansMap.size === 0) return null;

  return questions.map((q) => {
    const ans = ansMap.get(q.number);
    return {
      ...q,
      correctAnswer: ans?.answer,
      explanation: ans?.explanation,
    };
  });
}

function parseFlashcards(text: string): FlashcardItem[] | null {
  const cardRegex =
    /(?:^|\n)\s*(?:[-*]\s*)?(?:(\d+)\.\s*)?(?:\*\*)?Front:(?:\*\*)?\s*(.+?)\s*\n\s*(?:[-*]\s*)?(?:\*\*)?Back:(?:\*\*)?\s*([\s\S]*?)(?=(?:\n\s*(?:[-*]\s*)?(?:\d+\.\s*)?(?:\*\*)?Front:(?:\*\*)?|\s*$))/gi;

  const cards: FlashcardItem[] = [];
  let match: RegExpExecArray | null;
  let idx = 1;

  while ((match = cardRegex.exec(text)) !== null) {
    const front = match[2].replace(/\*\*/g, "").trim();
    const back = match[3].trim();
    if (front && back) {
      cards.push({
        number: match[1] ? parseInt(match[1], 10) : idx,
        front,
        back,
      });
      idx++;
    }
  }

  return cards.length >= 2 ? cards : null;
}

function renderMatchBadge(src: {
  match_type?: MatchType;
  vector_rank?: number | null;
  fts_rank?: number | null;
  rrf_score?: number;
}) {
  const matchType = src.match_type;
  if (!matchType) return null;

  const styles: Record<MatchType, string> = {
    hybrid:
      "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
    vector:
      "bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30",
    fts: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
    sampled:
      "bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30",
  };
  const labels: Record<MatchType, string> = {
    hybrid: "Hybrid (RRF)",
    vector: "Vector",
    fts: "FTS",
    sampled: "Sampled",
  };

  const titleParts: string[] = [];
  if (src.vector_rank != null) titleParts.push(`Vector #${src.vector_rank}`);
  if (src.fts_rank != null) titleParts.push(`FTS #${src.fts_rank}`);
  if (src.rrf_score != null) titleParts.push(`RRF ${src.rrf_score.toFixed(4)}`);

  return (
    <span
      title={titleParts.join(" · ") || undefined}
      className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium leading-none ${styles[matchType]}`}
    >
      {labels[matchType]}
    </span>
  );
}

function renderMetricsBar(metrics?: ChatMetrics) {
  if (!metrics) return null;
  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[10px] text-zinc-500 dark:text-zinc-400">
      <span className="rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-100/80 dark:bg-zinc-900 px-1.5 py-0.5">
        Retrieval:{" "}
        <span className="font-medium text-zinc-700 dark:text-zinc-300">
          {metrics.retrieval_ms}ms
        </span>
      </span>
      <span className="rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-100/80 dark:bg-zinc-900 px-1.5 py-0.5">
        Rerank:{" "}
        <span className="font-medium text-zinc-700 dark:text-zinc-300">
          {metrics.rerank_ms}ms
        </span>
      </span>
      {metrics.ttft_ms !== null && (
        <span className="rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-100/80 dark:bg-zinc-900 px-1.5 py-0.5">
          TTFT:{" "}
          <span className="font-medium text-zinc-700 dark:text-zinc-300">
            {metrics.ttft_ms}ms
          </span>
        </span>
      )}
      <span className="rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-100/80 dark:bg-zinc-900 px-1.5 py-0.5">
        Total:{" "}
        <span className="font-medium text-zinc-700 dark:text-zinc-300">
          {(metrics.total_ms / 1000).toFixed(2)}s
        </span>
      </span>
    </div>
  );
}

function InteractiveQuiz({
  questions,
  onJumpPage,
  onJumpDoc,
}: {
  questions: QuizQuestion[];
  onJumpPage: (page: number) => void;
  onJumpDoc: (filename: string, page: number) => void;
}) {
  const [selected, setSelected] = useState<Record<number, string>>({});

  const answeredCount = Object.keys(selected).length;
  const correctCount = questions.reduce(
    (acc, q) => (selected[q.number] === q.correctAnswer ? acc + 1 : acc),
    0
  );

  return (
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 px-3 py-2 pr-14">
        <div className="flex items-center gap-2 text-xs">
          <ListChecks className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          <span className="font-semibold text-zinc-900 dark:text-zinc-100">
            Interactive Quiz
          </span>
          <span className="rounded-full bg-blue-100 dark:bg-blue-500/20 px-2 py-0.5 text-[10px] font-medium text-blue-700 dark:text-blue-300">
            {answeredCount}/{questions.length} answered
          </span>
          {answeredCount > 0 && (
            <span className="rounded-full bg-emerald-100 dark:bg-emerald-500/20 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
              Score: {correctCount}/{answeredCount}
            </span>
          )}
        </div>
        {answeredCount > 0 && (
          <button
            type="button"
            onClick={() => setSelected({})}
            className="inline-flex items-center gap-1 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2 py-1 text-[11px] font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Reset</span>
          </button>
        )}
      </div>

      {questions.map((q) => {
        const picked = selected[q.number];
        const isAnswered = Boolean(picked);
        const isCorrect = picked === q.correctAnswer;

        return (
          <div
            key={q.number}
            className="rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-zinc-50/50 dark:bg-zinc-950/40 p-3.5 space-y-2.5"
          >
            <p className="text-xs sm:text-sm font-semibold text-zinc-900 dark:text-zinc-100 leading-snug">
              {q.number}. {q.question}
            </p>

            <div className="space-y-1.5">
              {q.options.map((opt) => {
                const isPicked = picked === opt.label;
                const isRightOption = q.correctAnswer === opt.label;

                let btnStyle =
                  "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/80 hover:border-blue-300 dark:hover:border-blue-500/40 hover:bg-blue-50/40 dark:hover:bg-blue-500/10 text-zinc-800 dark:text-zinc-200";
                if (isAnswered) {
                  if (isRightOption) {
                    btnStyle =
                      "border-emerald-400 dark:border-emerald-500/60 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-900 dark:text-emerald-200";
                  } else if (isPicked) {
                    btnStyle =
                      "border-red-400 dark:border-red-500/60 bg-red-50 dark:bg-red-500/15 text-red-900 dark:text-red-200";
                  } else {
                    btnStyle =
                      "border-zinc-200/70 dark:border-zinc-800/60 bg-white/60 dark:bg-zinc-900/40 text-zinc-400 dark:text-zinc-500";
                  }
                }

                return (
                  <button
                    key={opt.label}
                    type="button"
                    disabled={isAnswered}
                    onClick={() =>
                      setSelected((prev) => ({
                        ...prev,
                        [q.number]: opt.label,
                      }))
                    }
                    className={`flex w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left text-xs transition ${
                      isAnswered ? "cursor-default" : "cursor-pointer"
                    } ${btnStyle}`}
                  >
                    <span className="mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full border border-current/25 text-[10px] font-bold">
                      {opt.label}
                    </span>
                    <span className="flex-1 leading-relaxed">{opt.text}</span>
                    {isAnswered && isRightOption && (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400 mt-0.5" />
                    )}
                    {isAnswered && isPicked && !isRightOption && (
                      <XCircle className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400 mt-0.5" />
                    )}
                  </button>
                );
              })}
            </div>

            {isAnswered && (
              <div
                className={`rounded-lg border px-3 py-2 text-xs leading-relaxed ${
                  isCorrect
                    ? "border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 text-emerald-900 dark:text-emerald-200"
                    : "border-amber-200 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/10 text-amber-900 dark:text-amber-200"
                }`}
              >
                <span className="font-semibold mr-1.5">
                  {isCorrect
                    ? "Correct!"
                    : `Incorrect — Answer is ${q.correctAnswer}.`}
                </span>
                {q.explanation && (
                  <span className="[&_p]:inline">
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm]}
                      components={{
                        a: ({ href, children }) => {
                          if (href && href.startsWith("#doc-")) {
                            const raw = href.replace("#doc-", "");
                            const [encodedName, pageStr] = raw.split("::");
                            const docName = decodeURIComponent(encodedName);
                            const pageNum = parseInt(pageStr, 10);
                            return (
                              <button
                                type="button"
                                onClick={() => onJumpDoc(docName, pageNum)}
                                className="inline-flex items-center rounded bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/30 px-1.5 py-0.5 text-[10px] font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-500/25 transition cursor-pointer ml-1"
                              >
                                {children}
                              </button>
                            );
                          }
                          if (href && href.startsWith("#page-")) {
                            const pageNum = parseInt(
                              href.replace("#page-", ""),
                              10
                            );
                            return (
                              <button
                                type="button"
                                onClick={() => onJumpPage(pageNum)}
                                className="inline-flex items-center rounded bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/30 px-1.5 py-0.5 text-[10px] font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-500/25 transition cursor-pointer ml-1"
                              >
                                {children}
                              </button>
                            );
                          }
                          return (
                            <a
                              href={href}
                              target="_blank"
                              rel="noreferrer"
                              className="underline"
                            >
                              {children}
                            </a>
                          );
                        },
                      }}
                    >
                      {linkifyCitations(q.explanation)}
                    </ReactMarkdown>
                  </span>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function InteractiveFlashcards({
  cards,
  onJumpPage,
  onJumpDoc,
}: {
  cards: FlashcardItem[];
  onJumpPage: (page: number) => void;
  onJumpDoc: (filename: string, page: number) => void;
}) {
  const [deck, setDeck] = useState<FlashcardItem[]>(cards);
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [masteredIds, setMasteredIds] = useState<number[]>([]);
  const [reviewCount, setReviewCount] = useState(0);
  const [isComplete, setIsComplete] = useState(false);

  const current = deck[index];
  const masteredCount = masteredIds.length;
  const progressPct = Math.round(
    (masteredCount / Math.max(1, cards.length)) * 100
  );

  function markMastered() {
    if (!current || isComplete) return;
    const nextMastered = masteredIds.includes(current.number)
      ? masteredIds
      : [...masteredIds, current.number];
    setMasteredIds(nextMastered);

    const remaining = deck.filter((_, i) => i !== index);
    if (remaining.length === 0) {
      setIsComplete(true);
      setFlipped(false);
      return;
    }

    setDeck(remaining);
    setIndex(index >= remaining.length ? 0 : index);
    setFlipped(false);
  }

  function markReviewAgain() {
    if (!current || isComplete) return;
    setReviewCount((c) => c + 1);

    if (deck.length === 1) {
      setFlipped(false);
      return;
    }

    const updated = [...deck.slice(0, index), ...deck.slice(index + 1), current];
    setDeck(updated);
    setIndex(index >= updated.length ? 0 : index);
    setFlipped(false);
  }

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === "input" ||
        tag === "textarea" ||
        target?.isContentEditable ||
        isComplete
      ) {
        return;
      }

      if (e.key === "ArrowLeft") {
        setIndex((i) => {
          if (i <= 0) return i;
          setFlipped(false);
          return i - 1;
        });
      } else if (e.key === "ArrowRight") {
        setIndex((i) => {
          if (i >= deck.length - 1) return i;
          setFlipped(false);
          return i + 1;
        });
      } else if (e.key === " ") {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (flipped && e.key.toLowerCase() === "g") {
        e.preventDefault();
        markMastered();
      } else if (flipped && e.key.toLowerCase() === "r") {
        e.preventDefault();
        markReviewAgain();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  });

  function goTo(nextIdx: number) {
    setFlipped(false);
    setIndex(nextIdx);
  }

  function handleShuffle() {
    const shuffled = [...deck];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    setDeck(shuffled);
    setIndex(0);
    setFlipped(false);
    setIsComplete(false);
  }

  function handleReset() {
    setDeck(cards);
    setIndex(0);
    setFlipped(false);
    setMasteredIds([]);
    setReviewCount(0);
    setIsComplete(false);
  }

  function handleExportCsv() {
    const header = `"Front","Back"`;
    const rows = cards.map(
      (c) => `${escapeCsvCell(c.front)},${escapeCsvCell(c.back)}`
    );
    const csvContent = `\uFEFF${[header, ...rows].join("\n")}`;
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "flashcards-anki.csv";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  if (isComplete) {
    return (
      <div className="space-y-3 pt-5">
        <div className="rounded-2xl border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-500/10 p-6 text-center space-y-3">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-500/20">
            <Sparkles className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div>
            <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Deck Complete!
            </h4>
            <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-300">
              You mastered all{" "}
              <span className="font-semibold">{cards.length}</span> flashcards
              {reviewCount > 0
                ? ` with ${reviewCount} extra review${
                    reviewCount === 1 ? "" : "s"
                  }.`
                : " on the first pass!"}
            </p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3.5 py-1.5 text-xs font-medium text-white transition cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Study Again</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 px-3.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 transition cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!current) return null;

  return (
    <div className="space-y-3 pt-5">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 px-3 py-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Layers className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          <span className="font-semibold text-zinc-900 dark:text-zinc-100">
            Flashcards
          </span>
          <span className="rounded-full bg-blue-100 dark:bg-blue-500/20 px-2 py-0.5 text-[10px] font-medium text-blue-700 dark:text-blue-300">
            {deck.length} left
          </span>
          <span className="rounded-full bg-emerald-100 dark:bg-emerald-500/20 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
            {masteredCount}/{cards.length} mastered
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleExportCsv}
            title="Export deck as Anki-ready CSV"
            className="inline-flex items-center gap-1 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2 py-1 text-[11px] font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer"
          >
            <Download className="h-3 w-3" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={handleShuffle}
            className="inline-flex items-center gap-1 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2 py-1 text-[11px] font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer"
          >
            <Shuffle className="h-3 w-3" />
            <span>Shuffle</span>
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2 py-1 text-[11px] font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
        <div
          className="h-full rounded-full bg-emerald-500 transition-all duration-300"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      <button
        type="button"
        onClick={() => setFlipped((f) => !f)}
        className={`w-full min-h-40 rounded-2xl border p-5 text-left transition-all cursor-pointer flex flex-col justify-between gap-3 ${
          flipped
            ? "border-emerald-300 dark:border-emerald-500/40 bg-emerald-50/60 dark:bg-emerald-500/10"
            : "border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/50 hover:border-blue-300 dark:hover:border-blue-500/40"
        }`}
      >
        <div className="flex items-center justify-between">
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
              flipped
                ? "bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                : "bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300"
            }`}
          >
            {flipped ? "Answer" : "Question"}
          </span>
          <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
            Click or press Space to flip
          </span>
        </div>

        <div className="text-sm leading-relaxed text-zinc-900 dark:text-zinc-100">
          {flipped ? (
            <div
              onClick={(e) => e.stopPropagation()}
              className="space-y-1.5 [&_p]:leading-relaxed [&_strong]:font-semibold"
            >
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  a: ({ href, children }) => {
                    if (href && href.startsWith("#doc-")) {
                      const raw = href.replace("#doc-", "");
                      const [encodedName, pageStr] = raw.split("::");
                      const docName = decodeURIComponent(encodedName);
                      const pageNum = parseInt(pageStr, 10);
                      return (
                        <button
                          type="button"
                          onClick={() => onJumpDoc(docName, pageNum)}
                          className="inline-flex items-center rounded bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/30 px-1.5 py-0.5 text-[10px] font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-500/25 transition cursor-pointer ml-1"
                        >
                          {children}
                        </button>
                      );
                    }
                    if (href && href.startsWith("#page-")) {
                      const pageNum = parseInt(
                        href.replace("#page-", ""),
                        10
                      );
                      return (
                        <button
                          type="button"
                          onClick={() => onJumpPage(pageNum)}
                          className="inline-flex items-center rounded bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/30 px-1.5 py-0.5 text-[10px] font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-500/25 transition cursor-pointer ml-1"
                        >
                          {children}
                        </button>
                      );
                    }
                    return (
                      <a
                        href={href}
                        target="_blank"
                        rel="noreferrer"
                        className="underline"
                      >
                        {children}
                      </a>
                    );
                  },
                }}
              >
                {linkifyCitations(current.back)}
              </ReactMarkdown>
            </div>
          ) : (
            <p className="font-semibold text-base">{current.front}</p>
          )}
        </div>

        <div className="flex items-center justify-between text-[11px] text-zinc-400 dark:text-zinc-500">
          <span>Card #{current.number}</span>
          <span className="hidden sm:inline">
            {flipped ? "G = Got it · R = Review again" : "← / → to navigate"}
          </span>
        </div>
      </button>

      {flipped ? (
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={markReviewAgain}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 hover:bg-amber-100 dark:hover:bg-amber-500/20 px-3 py-2 text-xs font-medium text-amber-800 dark:text-amber-300 transition cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Review again</span>
          </button>
          <button
            type="button"
            onClick={markMastered}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/10 hover:bg-emerald-100 dark:hover:bg-emerald-500/20 px-3 py-2 text-xs font-medium text-emerald-800 dark:text-emerald-300 transition cursor-pointer"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>Got it</span>
          </button>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={index === 0}
            onClick={() => goTo(index - 1)}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 transition cursor-pointer"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            <span>Previous</span>
          </button>

          <button
            type="button"
            onClick={() => setFlipped(true)}
            className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 hover:bg-zinc-100 dark:hover:bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 transition cursor-pointer"
          >
            Reveal Answer
          </button>

          <button
            type="button"
            disabled={index === deck.length - 1}
            onClick={() => goTo(index + 1)}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 transition cursor-pointer"
          >
            <span>Next</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

function AssistantMessageContent({
  msg,
  isStreamingLast,
  onJumpPage,
  onJumpDoc,
}: {
  msg: ChatMessage;
  isStreamingLast: boolean;
  onJumpPage: (page: number, sources?: SourceChunk[]) => void;
  onJumpDoc: (filename: string, page: number, sources?: SourceChunk[]) => void;
}) {
  const [showRaw, setShowRaw] = useState(false);

  const parsedQuiz = useMemo(() => {
    if (isStreamingLast) return null;
    return parseInteractiveQuiz(msg.text);
  }, [msg.text, isStreamingLast]);

  const parsedFlashcards = useMemo(() => {
    if (isStreamingLast || parsedQuiz) return null;
    return parseFlashcards(msg.text);
  }, [msg.text, isStreamingLast, parsedQuiz]);

  if (parsedQuiz && !showRaw) {
    return (
      <div className="space-y-2">
        <InteractiveQuiz
          questions={parsedQuiz}
          onJumpPage={(p) => onJumpPage(p, msg.sources)}
          onJumpDoc={(f, p) => onJumpDoc(f, p, msg.sources)}
        />
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setShowRaw(true)}
            className="text-[11px] font-medium text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 underline cursor-pointer"
          >
            View raw text
          </button>
        </div>
      </div>
    );
  }

  if (parsedFlashcards && !showRaw) {
    return (
      <div className="space-y-2">
        <InteractiveFlashcards
          cards={parsedFlashcards}
          onJumpPage={(p) => onJumpPage(p, msg.sources)}
          onJumpDoc={(f, p) => onJumpDoc(f, p, msg.sources)}
        />
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setShowRaw(true)}
            className="text-[11px] font-medium text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 underline cursor-pointer"
          >
            View raw text
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {parsedQuiz && showRaw && (
        <div className="flex justify-end mb-1 pr-20">
          <button
            type="button"
            onClick={() => setShowRaw(false)}
            className="inline-flex items-center gap-1 rounded-md border border-blue-200 dark:border-blue-500/30 bg-blue-50 dark:bg-blue-500/15 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:text-blue-300 cursor-pointer"
          >
            <ListChecks className="h-3 w-3" />
            <span>Switch to Interactive Quiz</span>
          </button>
        </div>
      )}

      {parsedFlashcards && showRaw && (
        <div className="flex justify-end mb-1 pr-20">
          <button
            type="button"
            onClick={() => setShowRaw(false)}
            className="inline-flex items-center gap-1 rounded-md border border-blue-200 dark:border-blue-500/30 bg-blue-50 dark:bg-blue-500/15 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:text-blue-300 cursor-pointer"
          >
            <Layers className="h-3 w-3" />
            <span>Switch to Interactive Flashcards</span>
          </button>
        </div>
      )}

      <div className="pr-20 space-y-2 text-sm leading-relaxed wrap-break-word [&_h1]:font-semibold [&_h1]:text-base [&_h2]:font-semibold [&_h2]:text-sm [&_h3]:font-semibold [&_h3]:text-sm [&_h3]:mt-4 [&_h3]:text-zinc-950 dark:[&_h3]:text-white [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:space-y-1.5 [&_strong]:font-semibold [&_strong]:text-zinc-950 dark:[&_strong]:text-white [&_code]:rounded [&_code]:bg-zinc-100 dark:[&_code]:bg-zinc-800/90 [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:text-xs [&_code]:text-blue-700 dark:[&_code]:text-blue-300 [&_p]:leading-relaxed [&_table]:w-full [&_table]:my-2 [&_table]:border-collapse [&_table]:text-xs [&_th]:border [&_th]:border-zinc-200 dark:[&_th]:border-zinc-800 [&_th]:bg-zinc-50 dark:[&_th]:bg-zinc-900/80 [&_th]:px-2.5 [&_th]:py-2 [&_th]:text-left [&_th]:font-semibold [&_td]:border [&_td]:border-zinc-200 dark:[&_td]:border-zinc-800 [&_td]:px-2.5 [&_td]:py-2 [&_td]:align-top">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            a: ({ href, children }) => {
              if (href && href.startsWith("#doc-")) {
                const raw = href.replace("#doc-", "");
                const [encodedName, pageStr] = raw.split("::");
                const docName = decodeURIComponent(encodedName);
                const pageNum = parseInt(pageStr, 10);
                return (
                  <button
                    type="button"
                    onClick={() => onJumpDoc(docName, pageNum, msg.sources)}
                    className="inline-flex items-center rounded bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/30 px-1.5 py-0.5 text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-500/25 transition cursor-pointer ml-1"
                  >
                    {children}
                  </button>
                );
              }
              if (href && href.startsWith("#page-")) {
                const pageNum = parseInt(href.replace("#page-", ""), 10);
                return (
                  <button
                    type="button"
                    onClick={() => onJumpPage(pageNum, msg.sources)}
                    className="inline-flex items-center rounded bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/30 px-1.5 py-0.5 text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-500/25 transition cursor-pointer ml-1"
                  >
                    {children}
                  </button>
                );
              }
              return (
                <a
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  className="text-blue-600 dark:text-blue-400 underline hover:text-blue-500 dark:hover:text-blue-300"
                >
                  {children}
                </a>
              );
            },
          }}
        >
          {linkifyCitations(msg.text)}
        </ReactMarkdown>
      </div>
    </div>
  );
}

export default function Home() {
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [messagesBySession, setMessagesBySession] = useState<
    Record<number, ChatMessage[]>
  >({});

  const [selectedDocIds, setSelectedDocIds] = useState<number[]>([]);
  const [checkedDocIds, setCheckedDocIds] = useState<number[]>([]);
  const [viewerDocId, setViewerDocId] = useState<number | null>(null);

  const [editingSessionId, setEditingSessionId] = useState<number | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [chatSearch, setChatSearch] = useState("");
  const [showAddSourceModal, setShowAddSourceModal] = useState(false);

  const [question, setQuestion] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [copiedQuote, setCopiedQuote] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [isDark, setIsDark] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [showPdf, setShowPdf] = useState(false);
  const [pdfPage, setPdfPage] = useState(1);
  const [pdfJumpKey, setPdfJumpKey] = useState(0);
  const [highlightedQuote, setHighlightedQuote] =
    useState<HighlightedQuote | null>(null);

  const [pdfWidth, setPdfWidth] = useState(46);
  const [isResizing, setIsResizing] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
  const messages = activeSessionId ? messagesBySession[activeSessionId] ?? [] : [];

  const attachedSources = documents.filter((d) => selectedDocIds.includes(d.id));
  const activeSearchSources = attachedSources.filter((d) =>
    checkedDocIds.includes(d.id)
  );
  const viewerDoc =
    attachedSources.find((d) => d.id === viewerDocId) ??
    attachedSources[0] ??
    null;

  const canChat = activeSearchSources.length > 0;
  const isBusy = isLoading || isStreaming;

  const filteredSessions = useMemo(() => {
    const q = chatSearch.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((s) => s.title.toLowerCase().includes(q));
  }, [sessions, chatSearch]);

  useEffect(() => {
    setIsDark(document.documentElement.classList.contains("dark"));
    initializeApp();
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!isResizing) return;

    function handleMouseMove(e: MouseEvent) {
      const pct = ((window.innerWidth - e.clientX) / window.innerWidth) * 100;
      const clamped = Math.min(65, Math.max(25, pct));
      setPdfWidth(clamped);
    }

    function handleMouseUp() {
      setIsResizing(false);
    }

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [isResizing]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [question]);

  async function initializeApp() {
    try {
      const [docsRes, sessionsRes] = await Promise.all([
        fetch(`${API_BASE}/documents`),
        fetch(`${API_BASE}/sessions`),
      ]);
      if (!docsRes.ok) throw new Error("Failed to load documents.");

      const docsData = await docsRes.json();
      const loadedDocs: DocumentItem[] = docsData.documents ?? [];
      setDocuments(loadedDocs);

      const sessionsData = sessionsRes.ok
        ? await sessionsRes.json()
        : { sessions: [] };
      const loadedSessions: ChatSession[] = sessionsData.sessions ?? [];
      setSessions(loadedSessions);

      if (loadedSessions.length > 0) {
        const first = loadedSessions[0];
        setActiveSessionId(first.id);
        setSelectedDocIds(first.document_ids);
        setCheckedDocIds(first.document_ids);
        if (first.document_ids.length > 0) setViewerDocId(first.document_ids[0]);
        loadSessionMessages(first.id);
      } else {
        setSelectedDocIds([]);
        setCheckedDocIds([]);
        setViewerDocId(null);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not connect to backend."
      );
    }
  }

  async function loadSessionMessages(sessionId: number) {
    try {
      const res = await fetch(`${API_BASE}/sessions/${sessionId}/messages`);
      if (!res.ok) return;
      const data = await res.json();
      setMessagesBySession((prev) => ({
        ...prev,
        [sessionId]: data.messages ?? [],
      }));
    } catch {
      // Fail silently
    }
  }

  function toggleTheme() {
    const nextDark = !isDark;
    setIsDark(nextDark);
    document.documentElement.classList.toggle("dark", nextDark);
    try {
      localStorage.setItem("theme", nextDark ? "dark" : "light");
    } catch {
      // Ignore storage errors
    }
  }

  function handleStopGenerating() {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsLoading(false);
    setIsStreaming(false);
  }

  function handleDownloadMarkdown(msg: ChatMessage, idx: number) {
    const sessionTitle = activeSession?.title || "RAG Chat";
    const prevMsg = idx > 0 ? messages[idx - 1] : null;

    const parts: string[] = [`# ${sessionTitle}`, ""];
    if (prevMsg && prevMsg.role === "user") {
      parts.push(`## Prompt`, "", formatUserMessage(prevMsg.text), "");
    }
    parts.push(`## Response`, "", msg.text.trim(), "");

    if (msg.sources && msg.sources.length > 0) {
      parts.push("## Sources", "");
      msg.sources.forEach((src, sIdx) => {
        const label = src.filename
          ? `${src.filename}, p. ${src.page_number}`
          : `Page ${src.page_number}`;
        const pct = Math.max(0, Math.min(100, Math.round(src.similarity * 100)));
        const excerpt = src.content.replace(/\s+/g, " ").trim();
        parts.push(`${sIdx + 1}. **${label}** (${pct}% match)`);
        parts.push(`   > ${excerpt}`);
      });
      parts.push("");
    }

    const blob = new Blob([parts.join("\n")], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${slugifyFilename(sessionTitle)}-${idx + 1}.md`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  function handleRegenerate(idx: number) {
    if (isBusy || !canChat || !activeSessionId) return;
    const prevUserMsg = idx > 0 ? messages[idx - 1] : null;
    if (!prevUserMsg || prevUserMsg.role !== "user") return;

    const promptToRetry = prevUserMsg.text;
    const detectedMode = detectStudyMode(promptToRetry);

    setMessagesBySession((prev) => ({
      ...prev,
      [activeSessionId]: (prev[activeSessionId] ?? []).slice(0, idx - 1),
    }));

    submitQuestion(promptToRetry, detectedMode);
  }

  async function createNewChat(
    docIdsOverride?: number[],
    openSourcePicker = false
  ) {
    setError(null);
    const ids = docIdsOverride ?? [];
    try {
      const res = await fetch(`${API_BASE}/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "New Chat", document_ids: ids }),
      });
      if (!res.ok) throw new Error("Failed to create new chat.");
      const data = await res.json();
      const created: ChatSession = data.session;
      setSessions((prev) => [created, ...prev]);
      setActiveSessionId(created.id);
      setSelectedDocIds(created.document_ids);
      setCheckedDocIds(created.document_ids);
      setViewerDocId(created.document_ids[0] ?? null);
      setShowPdf(false);
      setHighlightedQuote(null);
      setMessagesBySession((prev) => ({ ...prev, [created.id]: [] }));
      setSidebarOpen(false);
      if (openSourcePicker) setShowAddSourceModal(true);
      return created;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error creating chat.");
      return null;
    }
  }

  function selectSession(session: ChatSession) {
    setActiveSessionId(session.id);
    setSelectedDocIds(session.document_ids);
    setCheckedDocIds(session.document_ids);
    setViewerDocId(session.document_ids[0] ?? null);
    setHighlightedQuote(null);
    if (session.document_ids.length === 0) setShowPdf(false);
    loadSessionMessages(session.id);
    setSidebarOpen(false);
  }

  function startRename(session: ChatSession, e: React.MouseEvent) {
    e.stopPropagation();
    setEditingSessionId(session.id);
    setEditingTitle(session.title);
  }

  async function commitRename(sessionId: number) {
    const trimmed = editingTitle.trim();
    setEditingSessionId(null);
    if (!trimmed) return;

    try {
      const res = await fetch(`${API_BASE}/sessions/${sessionId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: trimmed }),
      });
      if (!res.ok) return;
      const data = await res.json();
      setSessions((prev) =>
        prev.map((s) => (s.id === sessionId ? data.session : s))
      );
    } catch {
      // Ignore rename failure
    }
  }

  async function handleDeleteSession(sessionId: number, e: React.MouseEvent) {
    e.stopPropagation();
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/sessions/${sessionId}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed to delete chat.");

      setSessions((prev) => {
        const remaining = prev.filter((s) => s.id !== sessionId);
        if (activeSessionId === sessionId) {
          const next = remaining[0] ?? null;
          setActiveSessionId(next?.id ?? null);
          setHighlightedQuote(null);
          if (next) {
            setSelectedDocIds(next.document_ids);
            setCheckedDocIds(next.document_ids);
            setViewerDocId(next.document_ids[0] ?? null);
            loadSessionMessages(next.id);
          } else {
            setSelectedDocIds([]);
            setCheckedDocIds([]);
            setViewerDocId(null);
            setShowPdf(false);
          }
        }
        return remaining;
      });
      setMessagesBySession((prev) => {
        const updated = { ...prev };
        delete updated[sessionId];
        return updated;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error deleting chat.");
    }
  }

  async function persistSelectedDocIds(
    nextIds: number[],
    targetSessionId?: number
  ) {
    setSelectedDocIds(nextIds);
    const sid = targetSessionId ?? activeSessionId;
    if (!sid) return;
    try {
      const res = await fetch(`${API_BASE}/sessions/${sid}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ document_ids: nextIds }),
      });
      if (!res.ok) return;
      const data = await res.json();
      setSessions((prev) =>
        prev.map((s) => (s.id === sid ? data.session : s))
      );
    } catch {
      // Keep local selection
    }
  }

  async function toggleDocInActiveChat(docId: number) {
    const sid = activeSessionId;
    if (!sid) {
      const created = await createNewChat([docId], false);
      if (created) setViewerDocId(docId);
      return;
    }

    const exists = selectedDocIds.includes(docId);
    const nextIds = exists
      ? selectedDocIds.filter((id) => id !== docId)
      : [...selectedDocIds, docId];

    setCheckedDocIds((prev) =>
      exists
        ? prev.filter((id) => id !== docId)
        : prev.includes(docId)
        ? prev
        : [...prev, docId]
    );

    await persistSelectedDocIds(nextIds, sid);

    if (exists && viewerDocId === docId) {
      setViewerDocId(nextIds[0] ?? null);
      if (nextIds.length === 0) setShowPdf(false);
    } else if (!exists) {
      setViewerDocId(docId);
    }
  }

  function toggleSourceChecked(docId: number, e: React.MouseEvent) {
    e.stopPropagation();
    setCheckedDocIds((prev) =>
      prev.includes(docId)
        ? prev.filter((id) => id !== docId)
        : [...prev, docId]
    );
  }

  function checkAllSources() {
    setCheckedDocIds(attachedSources.map((d) => d.id));
  }

  function uncheckAllSources() {
    setCheckedDocIds([]);
  }

  function removeSourceFromChat(docId: number, e: React.MouseEvent) {
    e.stopPropagation();
    const nextIds = selectedDocIds.filter((id) => id !== docId);
    setCheckedDocIds((prev) => prev.filter((id) => id !== docId));
    persistSelectedDocIds(nextIds);
    if (viewerDocId === docId) {
      setViewerDocId(nextIds[0] ?? null);
      if (nextIds.length === 0) setShowPdf(false);
    }
  }

  function jumpToPage(
    page: number,
    docId?: number,
    quote?: HighlightedQuote | null
  ) {
    if (docId) setViewerDocId(docId);
    else if (attachedSources.length > 0 && !viewerDocId)
      setViewerDocId(attachedSources[0].id);
    setPdfPage(page);
    setHighlightedQuote(quote ?? null);
    setPdfJumpKey((k) => k + 1);
    setShowPdf(true);
  }

  function jumpToPageWithSources(page: number, sources?: SourceChunk[]) {
    const matching = sources?.find((s) => s.page_number === page);
    jumpToPage(
      page,
      matching?.document_id,
      matching
        ? {
            text: matching.content,
            page_number: matching.page_number,
            filename: matching.filename,
            document_id: matching.document_id,
            match_type: matching.match_type,
          }
        : null
    );
  }

  function jumpToDocByName(
    filename: string,
    page: number,
    sources?: SourceChunk[]
  ) {
    const match = attachedSources.find(
      (d) => d.filename.toLowerCase() === filename.toLowerCase()
    );
    const fallback = documents.find(
      (d) => d.filename.toLowerCase() === filename.toLowerCase()
    );
    const targetDocId = match?.id ?? fallback?.id;
    const matchingSource = sources?.find(
      (s) =>
        s.page_number === page &&
        (s.document_id === targetDocId ||
          s.filename?.toLowerCase() === filename.toLowerCase())
    );
    jumpToPage(
      page,
      targetDocId,
      matchingSource
        ? {
            text: matchingSource.content,
            page_number: matchingSource.page_number,
            filename: matchingSource.filename ?? filename,
            document_id: matchingSource.document_id ?? targetDocId,
            match_type: matchingSource.match_type,
          }
        : null
    );
  }

  async function handleCopyQuote(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedQuote(true);
      setTimeout(() => setCopiedQuote(false), 1800);
    } catch {
      // Clipboard API unavailable
    }
  }

  async function uploadFile(file: File) {
    if (!/\.(pdf|docx|pptx)$/i.test(file.name)) {
      setError("Only PDF, DOCX, and PPTX files are supported.");
      return;
    }

    setIsUploading(true);
    setError(null);

    try {
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch(`${API_BASE}/documents/upload`, {
        method: "POST",
        body: formData,
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Upload failed.");

      const newDoc: DocumentItem = {
        id: data.document_id,
        filename: data.filename,
        total_pages: data.total_pages_with_text,
      };

      setDocuments((prev) => [newDoc, ...prev]);

      if (!activeSessionId) {
        await createNewChat([newDoc.id], false);
      } else {
        const nextIds = selectedDocIds.includes(newDoc.id)
          ? selectedDocIds
          : [...selectedDocIds, newDoc.id];
        setCheckedDocIds((prev) =>
          prev.includes(newDoc.id) ? prev : [...prev, newDoc.id]
        );
        await persistSelectedDocIds(nextIds, activeSessionId);
      }
      setViewerDocId(newDoc.id);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Error uploading document."
      );
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) uploadFile(file);
  }

  function handleDragOver(e: React.DragEvent) {
    e.preventDefault();
    setIsDragging(true);
  }

  function handleDragLeave(e: React.DragEvent) {
    e.preventDefault();
    setIsDragging(false);
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) uploadFile(file);
  }

  async function handleDeleteDocGlobally(docId: number, e: React.MouseEvent) {
    e.stopPropagation();
    setError(null);

    try {
      const res = await fetch(`${API_BASE}/documents/${docId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.detail || "Failed to delete document.");
      }

      setDocuments((prev) => prev.filter((d) => d.id !== docId));
      setSelectedDocIds((prev) => prev.filter((id) => id !== docId));
      setCheckedDocIds((prev) => prev.filter((id) => id !== docId));
      setSessions((prev) =>
        prev.map((s) => ({
          ...s,
          document_ids: s.document_ids.filter((id) => id !== docId),
        }))
      );
      if (viewerDocId === docId) {
        setViewerDocId(null);
        setShowPdf(false);
        setHighlightedQuote(null);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Error deleting document."
      );
    }
  }

  async function handleClearChat() {
    if (!activeSessionId || messages.length === 0) return;
    handleStopGenerating();
    setError(null);

    try {
      const res = await fetch(
        `${API_BASE}/sessions/${activeSessionId}/messages`,
        {
          method: "DELETE",
        }
      );
      if (!res.ok) throw new Error("Failed to clear chat history.");
      setMessagesBySession((prev) => ({
        ...prev,
        [activeSessionId]: [],
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error clearing chat.");
    }
  }

  async function submitQuestion(rawQuestion: string, mode?: string) {
    const trimmed = rawQuestion.trim();
    if (!trimmed || !canChat || isBusy) return;

    setError(null);
    setQuestion("");

    let sessionId = activeSessionId;
    if (!sessionId) {
      const created = await createNewChat(selectedDocIds, false);
      if (!created) return;
      sessionId = created.id;
    }

    const dynamicTopK = Math.min(
      10,
      Math.max(6, activeSearchSources.length * 2)
    );

    setMessagesBySession((prev) => ({
      ...prev,
      [sessionId!]: [
        ...(prev[sessionId!] ?? []),
        { role: "user", text: trimmed },
      ],
    }));

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsLoading(true);
    setIsStreaming(true);

    const updateAssistant = (updater: (msg: ChatMessage) => ChatMessage) => {
      setMessagesBySession((prev) => {
        const list = [...(prev[sessionId!] ?? [])];
        const lastIdx = list.length - 1;
        if (lastIdx < 0 || list[lastIdx].role !== "assistant") {
          list.push(updater({ role: "assistant", text: "", sources: [] }));
        } else {
          list[lastIdx] = updater(list[lastIdx]);
        }
        return { ...prev, [sessionId!]: list };
      });
    };

    try {
      const res = await fetch(`${API_BASE}/chat/ask/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          session_id: sessionId,
          document_ids: activeSearchSources.map((d) => d.id),
          question: trimmed,
          top_k: dynamicTopK,
          min_similarity: 0.25,
          ...(mode ? { mode } : {}),
        }),
      });

      if (!res.ok || !res.body) {
        throw new Error("Streaming request failed.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const rawEvents = buffer.split("\n\n");
        buffer = rawEvents.pop() ?? "";

        for (const rawEvent of rawEvents) {
          const lines = rawEvent.split("\n");
          const eventLine = lines.find((l) => l.startsWith("event:"));
          const dataLine = lines.find((l) => l.startsWith("data:"));
          if (!eventLine || !dataLine) continue;

          const eventName = eventLine.replace("event:", "").trim();
          const payload = JSON.parse(dataLine.replace("data:", "").trim());

          if (eventName === "sources") {
            setIsLoading(false);
            updateAssistant((msg) => ({
              ...msg,
              sources: payload.sources ?? [],
            }));
          } else if (eventName === "token") {
            setIsLoading(false);
            updateAssistant((msg) => ({ ...msg, text: msg.text + payload.text }));
          } else if (eventName === "metrics") {
            updateAssistant((msg) => ({
              ...msg,
              metrics: payload as ChatMetrics,
            }));
          } else if (eventName === "title") {
            setSessions((prev) =>
              prev.map((s) =>
                s.id === payload.session_id ? { ...s, title: payload.title } : s
              )
            );
          } else if (eventName === "error") {
            throw new Error(payload.message || "Streaming error.");
          }
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        // User stopped generation cleanly — keep partial answer intact.
        return;
      }
      const errorText =
        err instanceof Error
          ? err.message
          : "Something went wrong. Please try again.";
      updateAssistant((msg) => ({
        ...msg,
        text: msg.text
          ? `${msg.text}\n\nError: ${errorText}`
          : `Error: ${errorText}`,
      }));
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setIsLoading(false);
      setIsStreaming(false);
    }
  }

  function handleAsk(e: React.FormEvent) {
    e.preventDefault();
    submitQuestion(question);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitQuestion(question);
    }
  }

  async function handleCopy(text: string, idx: number) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedIdx(idx);
      setTimeout(() => setCopiedIdx(null), 1800);
    } catch {
      // Clipboard API unavailable
    }
  }

  const pdfSearchHash = highlightedQuote
    ? `&search=${encodeURIComponent(
        buildSearchTermFromQuote(highlightedQuote.text)
      )}`
    : "";

  return (
    <div
      className={`flex h-dvh w-full bg-zinc-50 text-zinc-900 dark:bg-[#09090b] dark:text-zinc-100 overflow-hidden transition-colors duration-200 ${
        isResizing ? "select-none cursor-col-resize" : ""
      }`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.docx,.pptx"
        onChange={handleFileChange}
        className="hidden"
      />

      {isDragging && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-blue-500 bg-white/95 dark:bg-zinc-900/95 px-10 py-8 shadow-2xl">
            <Upload className="h-8 w-8 text-blue-500 dark:text-blue-400" />
            <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
              Drop PDF, DOCX, or PPTX to add it to this chat
            </p>
          </div>
        </div>
      )}

      {showAddSourceModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
          onClick={() => setShowAddSourceModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-2xl overflow-hidden flex flex-col max-h-[80vh]"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-200 dark:border-zinc-800">
              <div>
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Manage sources for this chat
                </h2>
                <p className="text-[11px] text-zinc-500 mt-0.5 truncate max-w-xs">
                  {activeSession ? activeSession.title : "New Chat"}
                </p>
              </div>
              <button
                onClick={() => setShowAddSourceModal(false)}
                aria-label="Close modal"
                className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-4 border-b border-zinc-200 dark:border-zinc-800">
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={isUploading}
                className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-blue-300 dark:border-blue-500/40 bg-blue-50/50 dark:bg-blue-500/10 hover:bg-blue-50 dark:hover:bg-blue-500/15 disabled:opacity-50 px-4 py-3 text-xs font-medium text-blue-700 dark:text-blue-300 transition cursor-pointer"
              >
                {isUploading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Uploading &amp; indexing document...</span>
                  </>
                ) : (
                  <>
                    <Upload className="h-4 w-4" />
                    <span>Upload new PDF, DOCX, or PPTX</span>
                  </>
                )}
              </button>
            </div>

            <div className="px-5 pt-3 pb-1 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                Your Library ({documents.length})
              </span>
              <span className="text-[11px] text-zinc-500">
                {attachedSources.length} added
              </span>
            </div>

            <div
              className={`flex-1 overflow-y-auto px-4 pb-4 space-y-1.5 ${SCROLLBAR_CLASS}`}
            >
              {documents.length === 0 ? (
                <p className="py-8 text-center text-xs text-zinc-500">
                  No documents uploaded yet. Upload one above to get started.
                </p>
              ) : (
                documents.map((doc) => {
                  const isAdded = selectedDocIds.includes(doc.id);
                  return (
                    <div
                      key={doc.id}
                      onClick={() => toggleDocInActiveChat(doc.id)}
                      className={`group flex items-center gap-3 rounded-xl px-3 py-2.5 cursor-pointer border transition ${
                        isAdded
                          ? "bg-blue-50 border-blue-200 dark:bg-blue-500/10 dark:border-blue-500/30"
                          : "border-zinc-200/70 dark:border-zinc-800/80 hover:bg-zinc-50 dark:hover:bg-zinc-900"
                      }`}
                    >
                      <div
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${
                          isAdded
                            ? "bg-blue-600 border-blue-600 text-white"
                            : "border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                        }`}
                      >
                        {isAdded && <Check className="h-3.5 w-3.5" />}
                      </div>

                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-zinc-900 dark:text-zinc-100">
                          {doc.filename}
                        </p>
                        <p className="text-[10px] text-zinc-500">
                          {doc.total_pages} pages
                        </p>
                      </div>

                      <span
                        className={`text-[10px] font-medium px-2 py-0.5 rounded-full shrink-0 ${
                          isAdded
                            ? "bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300"
                            : "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400"
                        }`}
                      >
                        {isAdded ? "Added" : "Add"}
                      </span>

                      <button
                        onClick={(e) => handleDeleteDocGlobally(doc.id, e)}
                        title="Delete document from library permanently"
                        className="rounded-md p-1.5 text-zinc-400 hover:bg-red-500/10 hover:text-red-500 transition cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            <div className="px-5 py-3 border-t border-zinc-200 dark:border-zinc-800 flex justify-end">
              <button
                onClick={() => setShowAddSourceModal(false)}
                className="rounded-lg bg-blue-600 hover:bg-blue-500 px-4 py-1.5 text-xs font-medium text-white transition cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/50 backdrop-blur-xs lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-40 w-72 shrink-0 border-r border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#0d0d10] flex flex-col overflow-hidden transform transition-all duration-200 ease-in-out lg:static lg:translate-x-0 ${
          sidebarOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full"
        } ${sidebarCollapsed ? "lg:w-0 lg:border-r-0" : "lg:w-72"}`}
      >
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-zinc-200 dark:border-zinc-800/60 min-w-72">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-linear-to-br from-blue-500 to-indigo-600 shadow-sm">
              <Sparkles className="h-4 w-4 text-white" />
            </div>
            <div>
              <h1 className="text-sm font-semibold tracking-tight text-zinc-900 dark:text-white">
                RAG Doc Q&amp;A
              </h1>
              <p className="text-[11px] text-zinc-500">Gemini · pgvector</p>
            </div>
          </div>

          <button
            onClick={() => setSidebarOpen(false)}
            aria-label="Close sidebar"
            className="lg:hidden rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-3 border-b border-zinc-200 dark:border-zinc-800/60 min-w-72">
          <button
            onClick={() => createNewChat([], true)}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-500 px-3 py-2 text-xs font-medium text-white shadow-sm transition cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>New Chat</span>
          </button>
        </div>

        <div className="flex flex-col flex-1 min-h-0 min-w-72">
          <div className="px-4 pt-3 pb-1.5 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              Chats
            </span>
            <span className="rounded-full bg-zinc-100 dark:bg-zinc-800/80 px-2 py-0.5 text-[10px] font-medium text-zinc-600 dark:text-zinc-400">
              {filteredSessions.length}
            </span>
          </div>

          {sessions.length > 0 && (
            <div className="px-3 pb-2">
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-zinc-400" />
                <input
                  type="text"
                  value={chatSearch}
                  onChange={(e) => setChatSearch(e.target.value)}
                  placeholder="Search chats..."
                  className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 pl-8 pr-7 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500 focus:border-blue-500 focus:outline-none"
                />
                {chatSearch && (
                  <button
                    type="button"
                    onClick={() => setChatSearch("")}
                    aria-label="Clear search"
                    className="absolute right-2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
          )}

          <div
            className={`flex-1 overflow-y-auto px-3 pb-2 space-y-1 ${SCROLLBAR_CLASS}`}
          >
            {sessions.length === 0 ? (
              <p className="px-2 py-3 text-center text-[11px] text-zinc-500">
                Click <strong>+ New Chat</strong> to start an isolated notebook.
              </p>
            ) : filteredSessions.length === 0 ? (
              <p className="px-2 py-3 text-center text-[11px] text-zinc-500">
                No matching chats.
              </p>
            ) : (
              filteredSessions.map((session) => {
                const isActive = session.id === activeSessionId;
                const isEditing = session.id === editingSessionId;
                return (
                  <div
                    key={session.id}
                    onClick={() => !isEditing && selectSession(session)}
                    className={`group flex items-center gap-2 rounded-lg px-2.5 py-2 cursor-pointer transition border ${
                      isActive
                        ? "bg-blue-50 border-blue-200 text-blue-900 dark:bg-zinc-800/80 dark:border-zinc-700/80 dark:text-white"
                        : "border-transparent text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-200"
                    }`}
                  >
                    <MessageSquare
                      className={`h-3.5 w-3.5 shrink-0 ${
                        isActive
                          ? "text-blue-600 dark:text-blue-400"
                          : "text-zinc-400"
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      {isEditing ? (
                        <input
                          type="text"
                          autoFocus
                          value={editingTitle}
                          onChange={(e) => setEditingTitle(e.target.value)}
                          onBlur={() => commitRename(session.id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") commitRename(session.id);
                            if (e.key === "Escape") setEditingSessionId(null);
                          }}
                          onClick={(e) => e.stopPropagation()}
                          className="w-full rounded bg-white dark:bg-zinc-950 border border-blue-500 px-1.5 py-0.5 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none"
                        />
                      ) : (
                        <>
                          <p className="truncate text-xs font-medium">
                            {session.title}
                          </p>
                          <p className="text-[10px] text-zinc-500">
                            {session.document_ids.length} source
                            {session.document_ids.length === 1 ? "" : "s"}
                          </p>
                        </>
                      )}
                    </div>
                    {!isEditing && (
                      <div className="flex items-center gap-0.5 lg:opacity-0 lg:group-hover:opacity-100 transition">
                        <button
                          onClick={(e) => startRename(session, e)}
                          title="Rename chat"
                          className="rounded-md p-1 text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-700 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          onClick={(e) => handleDeleteSession(session.id, e)}
                          title="Delete chat"
                          className="rounded-md p-1 text-zinc-400 hover:bg-red-500/10 hover:text-red-500 cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="flex flex-col max-h-[45%] border-t border-zinc-200 dark:border-zinc-800/70 min-w-72">
          <div className="px-4 pt-3 pb-1.5 flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 truncate">
              Sources ({activeSearchSources.length}/{attachedSources.length})
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              {attachedSources.length > 1 && (
                <div className="flex items-center gap-1 text-[10px]">
                  <button
                    type="button"
                    onClick={checkAllSources}
                    className="text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    All
                  </button>
                  <span className="text-zinc-300 dark:text-zinc-700">|</span>
                  <button
                    type="button"
                    onClick={uncheckAllSources}
                    className="text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 hover:underline cursor-pointer"
                  >
                    None
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => setShowAddSourceModal(true)}
                className="inline-flex items-center gap-1 rounded-md bg-blue-50 dark:bg-blue-500/15 hover:bg-blue-100 dark:hover:bg-blue-500/25 px-2 py-0.5 text-[10px] font-medium text-blue-700 dark:text-blue-300 transition cursor-pointer"
              >
                <FolderPlus className="h-3 w-3" />
                <span>Add</span>
              </button>
            </div>
          </div>

          <div
            className={`overflow-y-auto px-3 pb-3 space-y-1 ${SCROLLBAR_CLASS}`}
          >
            {attachedSources.length === 0 ? (
              <button
                type="button"
                onClick={() => setShowAddSourceModal(true)}
                className="w-full my-1 rounded-lg border border-dashed border-zinc-300 dark:border-zinc-800 hover:border-blue-400 dark:hover:border-blue-500/50 p-3 text-center transition cursor-pointer"
              >
                <FolderPlus className="mx-auto h-4 w-4 text-zinc-400 dark:text-zinc-500 mb-1" />
                <p className="text-[11px] text-zinc-500">
                  No sources in this chat yet.
                </p>
                <p className="text-[10px] font-medium text-blue-600 dark:text-blue-400 mt-0.5">
                  Click to add or upload documents
                </p>
              </button>
            ) : (
              attachedSources.map((doc) => {
                const isChecked = checkedDocIds.includes(doc.id);
                const isViewing = viewerDoc?.id === doc.id && showPdf;
                return (
                  <div
                    key={doc.id}
                    onClick={() => jumpToPage(1, doc.id, null)}
                    className={`group flex items-center gap-2 rounded-lg px-2.5 py-2 cursor-pointer transition border ${
                      isViewing
                        ? "bg-blue-50 border-blue-200 text-blue-900 dark:bg-zinc-800/70 dark:border-zinc-700 dark:text-zinc-100"
                        : isChecked
                        ? "border-transparent text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-900"
                        : "border-transparent text-zinc-400 hover:bg-zinc-100 dark:text-zinc-500 dark:hover:bg-zinc-900"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => {}}
                      onClick={(e) => toggleSourceChecked(doc.id, e)}
                      aria-label={`Use ${doc.filename} in chat`}
                      className="h-3.5 w-3.5 shrink-0 rounded accent-blue-600 cursor-pointer"
                    />
                    <div className="min-w-0 flex-1">
                      <p
                        className={`truncate text-xs font-medium ${
                          !isChecked ? "line-through opacity-70" : ""
                        }`}
                      >
                        {doc.filename}
                      </p>
                      <p className="text-[10px] text-zinc-500">
                        {doc.total_pages} pages
                      </p>
                    </div>
                    <button
                      onClick={(e) => removeSourceFromChat(doc.id, e)}
                      title="Remove from this chat"
                      className="lg:opacity-0 lg:group-hover:opacity-100 rounded-md p-1 text-zinc-400 hover:bg-zinc-200/80 dark:hover:bg-zinc-700 hover:text-zinc-700 dark:hover:text-zinc-200 transition cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </aside>

      <main className="flex-1 flex flex-col min-w-0 bg-zinc-50 dark:bg-[#09090b]">
        <header className="h-14 shrink-0 border-b border-zinc-200 dark:border-zinc-800/80 bg-white/80 dark:bg-[#09090b]/80 backdrop-blur px-3 sm:px-6 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              onClick={() => setSidebarOpen(true)}
              aria-label="Open menu"
              className="lg:hidden shrink-0 rounded-md p-1.5 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer"
            >
              <Menu className="h-5 w-5" />
            </button>

            <button
              onClick={() => setSidebarCollapsed((c) => !c)}
              aria-label={
                sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"
              }
              title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              className="hidden lg:flex shrink-0 rounded-md p-1.5 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer"
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>

            <MessageSquare className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400 hidden sm:block" />
            <p className="text-xs sm:text-sm font-medium text-zinc-800 dark:text-zinc-200 truncate">
              {activeSession ? activeSession.title : "New Chat"}
            </p>
            <button
              onClick={() => setShowAddSourceModal(true)}
              className="hidden md:inline-flex shrink-0 items-center gap-1 rounded-full border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 px-2.5 py-0.5 text-[11px] text-zinc-600 dark:text-zinc-400 transition cursor-pointer"
            >
              <span>
                {activeSearchSources.length} of {attachedSources.length} active
              </span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              onClick={toggleTheme}
              aria-label={
                isDark ? "Switch to light theme" : "Switch to dark theme"
              }
              title={isDark ? "Switch to light theme" : "Switch to dark theme"}
              className="flex h-8 w-8 items-center justify-center rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300 transition cursor-pointer"
            >
              {isDark ? (
                <Sun className="h-4 w-4 text-amber-400" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>

            {viewerDoc && (
              <button
                onClick={() => setShowPdf((v) => !v)}
                className="flex items-center gap-1.5 rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 hover:bg-zinc-100 dark:hover:bg-zinc-800 px-2.5 py-1.5 text-xs text-zinc-700 dark:text-zinc-300 transition cursor-pointer"
              >
                {showPdf ? (
                  <>
                    <PanelRightClose className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Hide Doc</span>
                  </>
                ) : (
                  <>
                    <PanelRightOpen className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">View Doc</span>
                  </>
                )}
              </button>
            )}

            {activeSessionId && messages.length > 0 && (
              <button
                onClick={handleClearChat}
                title="Clear chat"
                className="flex items-center gap-1.5 rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 hover:bg-zinc-100 dark:hover:bg-zinc-800 px-2.5 py-1.5 text-xs text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 transition cursor-pointer"
              >
                <Eraser className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Clear</span>
              </button>
            )}
          </div>
        </header>

        {error && (
          <div className="mx-3 sm:mx-6 mt-3 flex items-center justify-between gap-3 rounded-lg border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-300">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="h-4 w-4 shrink-0 text-red-500 dark:text-red-400" />
              <span className="truncate">{error}</span>
            </div>
            <button
              onClick={() => setError(null)}
              className="text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-200 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div
          className={`flex-1 overflow-y-auto px-3 sm:px-6 py-4 sm:py-6 ${SCROLLBAR_CLASS}`}
        >
          <div className="mx-auto max-w-3xl space-y-5 sm:space-y-6">
            {messages.length === 0 && !isLoading && (
              <div className="flex flex-col items-center justify-center py-10 sm:py-16 text-center px-2">
                <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-xs">
                  {attachedSources.length > 0 ? (
                    <Sparkles className="h-6 w-6 text-blue-600 dark:text-blue-400" />
                  ) : (
                    <FolderPlus className="h-6 w-6 text-zinc-400 dark:text-zinc-500" />
                  )}
                </div>

                {attachedSources.length === 0 ? (
                  <>
                    <h2 className="text-base sm:text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                      Add sources to this chat
                    </h2>
                    <p className="mt-1.5 max-w-sm text-xs text-zinc-500 dark:text-zinc-400">
                      Each chat is isolated to its own documents. Upload a PDF,
                      DOCX, or PPTX, or pick from your library.
                    </p>
                    <button
                      onClick={() => setShowAddSourceModal(true)}
                      className="mt-5 flex items-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-500 px-4 py-2 text-sm font-medium text-white transition cursor-pointer"
                    >
                      <FolderPlus className="h-4 w-4" />
                      <span>Add sources</span>
                    </button>
                  </>
                ) : activeSearchSources.length === 0 ? (
                  <>
                    <h2 className="text-base sm:text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                      Check at least one source
                    </h2>
                    <p className="mt-1.5 max-w-sm text-xs text-zinc-500 dark:text-zinc-400">
                      Use the checkboxes under Sources in the sidebar to choose
                      which documents to search.
                    </p>
                  </>
                ) : (
                  <>
                    <h2 className="text-base sm:text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                      Ask anything across {activeSearchSources.length} checked
                      source{activeSearchSources.length === 1 ? "" : "s"}
                    </h2>
                    <p className="mt-1.5 max-w-md text-xs text-zinc-500 dark:text-zinc-400">
                      Ask single questions, paste an entire quiz, or use the
                      one-click Study &amp; Research mode chips below.
                    </p>

                    <div className="mt-6 grid w-full max-w-xl grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {STARTER_PROMPTS.map((prompt) => (
                        <button
                          key={prompt}
                          onClick={() => submitQuestion(prompt)}
                          className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 hover:border-blue-300 dark:hover:border-zinc-700 hover:bg-blue-50/40 dark:hover:bg-zinc-900 px-4 py-3 text-left text-xs text-zinc-700 dark:text-zinc-300 shadow-xs transition cursor-pointer"
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            {messages.map((msg, idx) => {
              const isStreamingLast = isStreaming && idx === messages.length - 1;
              return (
                <div
                  key={idx}
                  className={`flex gap-2.5 sm:gap-3 ${
                    msg.role === "user" ? "justify-end" : "justify-start"
                  }`}
                >
                  {msg.role === "assistant" && (
                    <div className="mt-0.5 hidden sm:flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
                      <Bot className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                    </div>
                  )}

                  {msg.role === "user" ? (
                    <div className="max-w-[85%] sm:max-w-xl rounded-2xl rounded-tr-sm bg-blue-600 px-3.5 sm:px-4 py-2.5 text-sm leading-relaxed text-white shadow-sm whitespace-pre-wrap wrap-break-word">
                      {formatUserMessage(msg.text)}
                    </div>
                  ) : (
                    <div className="group relative max-w-[95%] sm:max-w-2xl flex-1 min-w-0 rounded-2xl rounded-tl-sm border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#121216] px-3.5 sm:px-4 py-3 sm:py-3.5 text-zinc-800 dark:text-zinc-200 shadow-xs overflow-x-auto">
                      <div className="absolute right-2 top-2 flex items-center gap-0.5 sm:opacity-0 sm:group-hover:opacity-100 transition z-10">
                        {idx === messages.length - 1 &&
                          idx > 0 &&
                          messages[idx - 1]?.role === "user" &&
                          !isBusy && (
                            <button
                              type="button"
                              onClick={() => handleRegenerate(idx)}
                              title="Regenerate response"
                              aria-label="Regenerate response"
                              className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-700 dark:hover:text-zinc-200 transition cursor-pointer"
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                            </button>
                          )}
                        <button
                          type="button"
                          onClick={() => handleDownloadMarkdown(msg, idx)}
                          title="Download as Markdown (.md)"
                          aria-label="Download as Markdown"
                          className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-700 dark:hover:text-zinc-200 transition cursor-pointer"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopy(msg.text, idx)}
                          title="Copy answer"
                          aria-label="Copy answer"
                          className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-700 dark:hover:text-zinc-200 transition cursor-pointer"
                        >
                          {copiedIdx === idx ? (
                            <Check className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>

                      <AssistantMessageContent
                        msg={msg}
                        isStreamingLast={isStreamingLast}
                        onJumpPage={jumpToPageWithSources}
                        onJumpDoc={jumpToDocByName}
                      />

                      {msg.sources && msg.sources.length > 0 && (
                        <details className="mt-3.5 pt-2.5 border-t border-zinc-200 dark:border-zinc-800/80 group/sources">
                          <summary className="flex items-center gap-1.5 text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer select-none list-none">
                            <ChevronDown className="h-3.5 w-3.5 transition-transform group-open/sources:rotate-180" />
                            <span>Sources ({msg.sources.length} excerpts)</span>
                          </summary>
                          <div className="mt-2.5 space-y-2">
                            {msg.sources.map((src, sIdx) => {
                              const pct = Math.max(
                                0,
                                Math.min(100, Math.round(src.similarity * 100))
                              );
                              return (
                                <div
                                  key={sIdx}
                                  className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/70 p-3 text-xs"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          jumpToPage(
                                            src.page_number,
                                            src.document_id,
                                            {
                                              text: src.content,
                                              page_number: src.page_number,
                                              filename: src.filename,
                                              document_id: src.document_id,
                                              match_type: src.match_type,
                                            }
                                          )
                                        }
                                        className="inline-flex items-center gap-1 rounded-md bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/20 hover:bg-blue-100 dark:hover:bg-blue-500/20 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:text-blue-300 transition cursor-pointer"
                                      >
                                        <Highlighter className="h-3 w-3" />
                                        <span>
                                          {src.filename
                                            ? `${src.filename} · `
                                            : ""}
                                          Page {src.page_number}
                                        </span>
                                      </button>
                                      {renderMatchBadge(src)}
                                    </div>
                                    <div className="flex items-center gap-2">
                                      <div className="h-1.5 w-14 sm:w-16 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                                        <div
                                          className="h-full rounded-full bg-emerald-500"
                                          style={{ width: `${pct}%` }}
                                        />
                                      </div>
                                      <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                                        {pct}% match
                                      </span>
                                    </div>
                                  </div>
                                  <p className="text-zinc-600 dark:text-zinc-400 leading-relaxed whitespace-pre-wrap line-clamp-4">
                                    {src.content}
                                  </p>
                                </div>
                              );
                            })}
                          </div>
                        </details>
                      )}

                      {renderMetricsBar(msg.metrics)}
                    </div>
                  )}

                  {msg.role === "user" && (
                    <div className="mt-0.5 hidden sm:flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-blue-200 dark:border-blue-500/30 bg-blue-50 dark:bg-blue-600/20">
                      <User className="h-4 w-4 text-blue-600 dark:text-blue-300" />
                    </div>
                  )}
                </div>
              );
            })}

            {isLoading && (
              <div className="flex gap-2.5 sm:gap-3 justify-start">
                <div className="mt-0.5 hidden sm:flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
                  <Bot className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                </div>
                <div className="flex items-center gap-2 rounded-2xl rounded-tl-sm border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#121216] px-4 py-3 text-xs text-zinc-500 shadow-xs">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-500" />
                  <span>Analyzing question(s) &amp; searching sources...</span>
                </div>
              </div>
            )}

            <div ref={chatEndRef} />
          </div>
        </div>

        <div className="shrink-0 border-t border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#09090b] px-3 sm:px-6 py-3 sm:py-4">
          {attachedSources.length > 0 && (
            <div className="mx-auto max-w-3xl mb-2.5 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-zinc-400 dark:text-zinc-500 mr-1">
                Modes:
              </span>
              {STUDY_MODES.map((mode) => {
                const Icon = mode.icon;
                const disabled =
                  isBusy || activeSearchSources.length < mode.minSources;
                const disabledTitle =
                  activeSearchSources.length < mode.minSources
                    ? `Check at least ${mode.minSources} source${
                        mode.minSources > 1 ? "s" : ""
                      } to use ${mode.label}`
                    : `Run ${mode.label} on ${activeSearchSources.length} checked source${
                        activeSearchSources.length > 1 ? "s" : ""
                      }`;

                return (
                  <button
                    key={mode.id}
                    type="button"
                    disabled={disabled}
                    title={disabledTitle}
                    onClick={() =>
                      submitQuestion(
                        mode.buildPrompt(
                          activeSearchSources.map((d) => d.filename)
                        ),
                        mode.id
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 hover:border-blue-300 dark:hover:border-blue-500/40 hover:bg-blue-50/60 dark:hover:bg-blue-500/10 hover:text-blue-700 dark:hover:text-blue-300 disabled:opacity-40 disabled:cursor-not-allowed px-2.5 py-1 text-[11px] font-medium text-zinc-600 dark:text-zinc-300 transition cursor-pointer"
                  >
                    <Icon className="h-3 w-3" />
                    <span>{mode.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          <form
            onSubmit={handleAsk}
            className="mx-auto max-w-3xl relative flex items-end"
          >
            <textarea
              ref={textareaRef}
              rows={1}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={!canChat || isBusy}
              placeholder={
                attachedSources.length === 0
                  ? "Add at least one source to start chatting..."
                  : activeSearchSources.length > 0
                  ? `Ask or paste multiple questions across ${
                      activeSearchSources.length
                    } checked source${
                      activeSearchSources.length > 1 ? "s" : ""
                    }... (Shift+Enter for new line)`
                  : "Check at least one source in the sidebar..."
              }
              className="w-full resize-none rounded-xl border border-zinc-300 dark:border-zinc-800 bg-zinc-50 dark:bg-[#121216] pl-4 pr-12 py-2.5 sm:py-3 text-sm leading-relaxed text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500/30 disabled:opacity-50 transition max-h-45 overflow-y-auto"
            />
            {isStreaming ? (
              <button
                type="button"
                onClick={handleStopGenerating}
                title="Stop generating"
                aria-label="Stop generating"
                className="absolute right-2 bottom-2 flex h-8 w-8 items-center justify-center rounded-lg bg-red-600 hover:bg-red-500 text-white transition cursor-pointer"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!canChat || !question.trim() || isBusy}
                aria-label="Send question"
                className="absolute right-2 bottom-2 flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 hover:bg-blue-500 disabled:bg-zinc-200 dark:disabled:bg-zinc-800 disabled:text-zinc-400 dark:disabled:text-zinc-600 text-white transition cursor-pointer"
              >
                <Send className="h-4 w-4" />
              </button>
            )}
          </form>
        </div>
      </main>

      {showPdf && viewerDoc && (
        <div
          onMouseDown={() => setIsResizing(true)}
          onDoubleClick={() => setPdfWidth(46)}
          title="Drag to resize (double-click to reset)"
          className={`hidden xl:flex w-1.5 shrink-0 items-center justify-center cursor-col-resize transition-colors group ${
            isResizing
              ? "bg-blue-500"
              : "bg-zinc-200 dark:bg-zinc-800 hover:bg-blue-500/70"
          }`}
        >
          <div className="h-8 w-0.5 rounded-full bg-zinc-400 dark:bg-zinc-600 group-hover:bg-white transition-colors" />
        </div>
      )}

      {showPdf && viewerDoc && (
        <section
          style={{ "--pdf-w": `${pdfWidth}%` } as React.CSSProperties}
          className="fixed inset-0 z-40 flex flex-col bg-white dark:bg-[#0d0d10] xl:static xl:z-auto xl:w-(--pdf-w) xl:shrink-0 border-zinc-200 dark:border-zinc-800/80"
        >
          <div className="h-14 shrink-0 border-b border-zinc-200 dark:border-zinc-800/80 px-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <FileText className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
              {attachedSources.length > 1 ? (
                <select
                  value={viewerDoc.id}
                  onChange={(e) =>
                    jumpToPage(1, Number(e.target.value), null)
                  }
                  aria-label="Switch active document"
                  className="max-w-44 sm:max-w-60 truncate rounded-md border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2 py-1 text-xs font-medium text-zinc-800 dark:text-zinc-200 focus:border-blue-500 focus:outline-none cursor-pointer"
                >
                  {attachedSources.map((doc) => (
                    <option key={doc.id} value={doc.id}>
                      {doc.filename}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-xs font-medium text-zinc-800 dark:text-zinc-200 truncate">
                  {viewerDoc.filename}
                </span>
              )}
              <span className="rounded bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-600 dark:text-zinc-400 shrink-0">
                Page {pdfPage}
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <a
                href={`${API_BASE}/documents/${viewerDoc.id}/file?preview=1#page=${pdfPage}${pdfSearchHash}`}
                target="_blank"
                rel="noreferrer"
                title="Open preview in new tab"
                className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Open</span>
              </a>
              <button
                onClick={() => setShowPdf(false)}
                aria-label="Close document viewer"
                className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-200 transition cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {highlightedQuote && (
            <div className="shrink-0 border-b border-amber-200 dark:border-amber-500/30 bg-amber-50/90 dark:bg-amber-500/10 px-4 py-2.5">
              <div className="flex items-center justify-between gap-2 mb-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Highlighter className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span className="text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                    Highlighted Excerpt · p. {highlightedQuote.page_number}
                  </span>
                  {renderMatchBadge(highlightedQuote)}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleCopyQuote(highlightedQuote.text)}
                    title="Copy quote for Ctrl+F search"
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-200 hover:bg-amber-200/60 dark:hover:bg-amber-500/20 transition cursor-pointer"
                  >
                    {copiedQuote ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setHighlightedQuote(null)}
                    aria-label="Dismiss highlighted quote"
                    className="rounded p-0.5 text-amber-700/70 hover:text-amber-900 dark:text-amber-300/70 dark:hover:text-amber-100 cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              </div>
              <p className="text-[11px] leading-relaxed text-amber-950/90 dark:text-amber-100/90 line-clamp-3 border-l-2 border-amber-400 dark:border-amber-500/70 pl-2.5">
                {highlightedQuote.text}
              </p>
            </div>
          )}

          <iframe
            key={`${viewerDoc.id}-${pdfPage}-${pdfJumpKey}`}
            src={`${API_BASE}/documents/${viewerDoc.id}/file?preview=1#page=${pdfPage}&view=FitH${pdfSearchHash}`}
            title={viewerDoc.filename}
            className={`hidden md:block w-full flex-1 h-full min-h-0 border-0 bg-zinc-100 dark:bg-zinc-900 ${
              isResizing ? "pointer-events-none" : ""
            }`}
          />

          <div className="flex md:hidden flex-1 flex-col items-center justify-center p-6 text-center bg-zinc-50 dark:bg-[#0d0d10]">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-xs">
              <FileText className="h-7 w-7 text-blue-600 dark:text-blue-400" />
            </div>
            <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 break-all max-w-xs">
              {viewerDoc.filename}
            </p>
            <p className="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400 max-w-xs">
              Mobile browsers render documents best in their native viewer. Tap
              below to jump straight to{" "}
              <span className="font-medium text-zinc-800 dark:text-zinc-200">
                Page {pdfPage}
              </span>
              .
            </p>
            <a
              href={`${API_BASE}/documents/${viewerDoc.id}/file?preview=1#page=${pdfPage}${pdfSearchHash}`}
              target="_blank"
              rel="noreferrer"
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-500 px-5 py-2.5 text-sm font-medium text-white shadow-sm transition"
            >
              <ExternalLink className="h-4 w-4" />
              <span>Open Doc at Page {pdfPage}</span>
            </a>
          </div>
        </section>
      )}
    </div>
  );
}