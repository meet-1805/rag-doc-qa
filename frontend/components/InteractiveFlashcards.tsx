"use client";

import React, { useEffect, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Layers,
  RotateCcw,
  Shuffle,
  Sparkles,
} from "lucide-react";
import { escapeCsvCell, linkifyCitations } from "../lib/study-parsers";
import type { FlashcardItem } from "../lib/types";

type SavedDeckState = {
  deckOrder: number[];
  masteredIds: number[];
  reviewCount: number;
  isComplete: boolean;
};

function computeDeckKey(cards: FlashcardItem[]): string {
  const raw = cards.map((c) => `${c.number}:${c.front}`).join("|");
  let hash = 5381;
  for (let i = 0; i < raw.length; i++) {
    hash = ((hash << 5) + hash + raw.charCodeAt(i)) >>> 0;
  }
  return `rag-flashcards-v1:${cards.length}:${hash.toString(36)}`;
}

export default function InteractiveFlashcards({
  cards,
  storageKey,
  onJumpPage,
  onJumpDoc,
}: {
  cards: FlashcardItem[];
  storageKey?: string;
  onJumpPage: (page: number) => void;
  onJumpDoc: (filename: string, page: number) => void;
}) {
  const resolvedKey = useMemo(
    () => storageKey || computeDeckKey(cards),
    [storageKey, cards]
  );

  const [deck, setDeck] = useState<FlashcardItem[]>(cards);
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [masteredIds, setMasteredIds] = useState<number[]>([]);
  const [reviewCount, setReviewCount] = useState(0);
  const [isComplete, setIsComplete] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  // Restore saved progress on mount or when the deck changes.
  useEffect(() => {
    setHydrated(false);
    try {
      const raw = window.localStorage.getItem(resolvedKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<SavedDeckState>;
        const byNumber = new Map(cards.map((c) => [c.number, c]));
        const validMastered = Array.isArray(parsed.masteredIds)
          ? parsed.masteredIds.filter((id) => byNumber.has(id))
          : [];
        const masteredSet = new Set(validMastered);

        let restoredDeck: FlashcardItem[] = [];
        if (Array.isArray(parsed.deckOrder) && parsed.deckOrder.length > 0) {
          restoredDeck = parsed.deckOrder
            .map((id) => byNumber.get(id))
            .filter(
              (c): c is FlashcardItem =>
                c !== undefined && !masteredSet.has(c.number)
            );
        } else {
          restoredDeck = cards.filter((c) => !masteredSet.has(c.number));
        }

        const done =
          Boolean(parsed.isComplete) ||
          (cards.length > 0 && restoredDeck.length === 0);

        setMasteredIds(validMastered);
        setReviewCount(
          typeof parsed.reviewCount === "number" ? parsed.reviewCount : 0
        );
        setDeck(done ? [] : restoredDeck);
        setIndex(0);
        setFlipped(false);
        setIsComplete(done);
        setHydrated(true);
        return;
      }
    } catch {
      // Ignore malformed storage entries and start fresh.
    }

    setDeck(cards);
    setIndex(0);
    setFlipped(false);
    setMasteredIds([]);
    setReviewCount(0);
    setIsComplete(false);
    setHydrated(true);
  }, [resolvedKey, cards]);

  // Persist progress whenever study state changes.
  useEffect(() => {
    if (!hydrated) return;
    try {
      const payload: SavedDeckState = {
        deckOrder: deck.map((c) => c.number),
        masteredIds,
        reviewCount,
        isComplete,
      };
      window.localStorage.setItem(resolvedKey, JSON.stringify(payload));
    } catch {
      // Ignore storage quota or private-browsing errors.
    }
  }, [hydrated, resolvedKey, deck, masteredIds, reviewCount, isComplete]);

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
      setDeck([]);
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
    try {
      window.localStorage.removeItem(resolvedKey);
    } catch {
      // Ignore storage errors.
    }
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
        className={`w-full min-h-40 rounded-2xl border p-5 text-left transition-all cursor-pointer flex flex-col justify-between gap-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 ${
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