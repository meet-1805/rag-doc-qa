"use client";

import React from "react";
import {
  Check,
  Copy,
  ExternalLink,
  FileText,
  Highlighter,
  X,
} from "lucide-react";
import type { DocumentItem, HighlightedQuote, MatchType } from "../lib/types";

export default function PdfViewerPanel({
  apiBase,
  viewerDoc,
  attachedSources,
  pdfPage,
  pdfJumpKey,
  pdfWidth,
  pdfSearchHash,
  isResizing,
  highlightedQuote,
  copiedQuote,
  onSwitchDoc,
  onCopyQuote,
  onDismissQuote,
  onClose,
  renderMatchBadge,
}: {
  apiBase: string;
  viewerDoc: DocumentItem;
  attachedSources: DocumentItem[];
  pdfPage: number;
  pdfJumpKey: number;
  pdfWidth: number;
  pdfSearchHash: string;
  isResizing: boolean;
  highlightedQuote: HighlightedQuote | null;
  copiedQuote: boolean;
  onSwitchDoc: (docId: number) => void;
  onCopyQuote: (text: string) => void;
  onDismissQuote: () => void;
  onClose: () => void;
  renderMatchBadge: (src: { match_type?: MatchType }) => React.ReactNode;
}) {
  return (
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
              onChange={(e) => onSwitchDoc(Number(e.target.value))}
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
            href={`${apiBase}/documents/${viewerDoc.id}/file?preview=1#page=${pdfPage}${pdfSearchHash}`}
            target="_blank"
            rel="noreferrer"
            title="Open preview in new tab"
            className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Open</span>
          </a>
          <button
            onClick={onClose}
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
                onClick={() => onCopyQuote(highlightedQuote.text)}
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
                onClick={onDismissQuote}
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
        src={`${apiBase}/documents/${viewerDoc.id}/file?preview=1#page=${pdfPage}&view=FitH${pdfSearchHash}`}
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
          href={`${apiBase}/documents/${viewerDoc.id}/file?preview=1#page=${pdfPage}${pdfSearchHash}`}
          target="_blank"
          rel="noreferrer"
          className="mt-5 inline-flex items-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-500 px-5 py-2.5 text-sm font-medium text-white shadow-sm transition"
        >
          <ExternalLink className="h-4 w-4" />
          <span>Open Doc at Page {pdfPage}</span>
        </a>
      </div>
    </section>
  );
}