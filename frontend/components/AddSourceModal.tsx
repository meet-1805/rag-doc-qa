"use client";

import React from "react";
import { Check, Loader2, Trash2, Upload, X } from "lucide-react";
import type { ChatSession, DocumentItem } from "../lib/types";

const SCROLLBAR_CLASS =
  "[&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-zinc-300 dark:[&::-webkit-scrollbar-thumb]:bg-zinc-800 hover:[&::-webkit-scrollbar-thumb]:bg-zinc-400 dark:hover:[&::-webkit-scrollbar-thumb]:bg-zinc-700";

export default function AddSourceModal({
  activeSession,
  documents,
  selectedDocIds,
  attachedCount,
  isUploading,
  onClose,
  onTriggerUpload,
  onToggleDoc,
  onDeleteDocGlobally,
}: {
  activeSession: ChatSession | null;
  documents: DocumentItem[];
  selectedDocIds: number[];
  attachedCount: number;
  isUploading: boolean;
  onClose: () => void;
  onTriggerUpload: () => void;
  onToggleDoc: (docId: number) => void;
  onDeleteDocGlobally: (docId: number, e: React.MouseEvent) => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
      onClick={onClose}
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
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4 border-b border-zinc-200 dark:border-zinc-800">
          <button
            onClick={onTriggerUpload}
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
            {attachedCount} added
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
                  onClick={() => onToggleDoc(doc.id)}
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
                    onClick={(e) => onDeleteDocGlobally(doc.id, e)}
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
            onClick={onClose}
            className="rounded-lg bg-blue-600 hover:bg-blue-500 px-4 py-1.5 text-xs font-medium text-white transition cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}