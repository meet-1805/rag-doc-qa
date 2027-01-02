"use client";

import React from "react";
import {
  FolderPlus,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type { ChatSession, DocumentItem } from "../lib/types";

const SCROLLBAR_CLASS =
  "[&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-zinc-300 dark:[&::-webkit-scrollbar-thumb]:bg-zinc-800 hover:[&::-webkit-scrollbar-thumb]:bg-zinc-400 dark:hover:[&::-webkit-scrollbar-thumb]:bg-zinc-700";

export default function Sidebar({
  sidebarOpen,
  sidebarCollapsed,
  sessions,
  filteredSessions,
  activeSessionId,
  editingSessionId,
  editingTitle,
  chatSearch,
  attachedSources,
  activeSearchSources,
  checkedDocIds,
  viewerDocId,
  showPdf,
  onCloseMobile,
  onNewChat,
  onChatSearchChange,
  onSelectSession,
  onStartRename,
  onEditingTitleChange,
  onCommitRename,
  onCancelRename,
  onDeleteSession,
  onCheckAllSources,
  onUncheckAllSources,
  onOpenAddSourceModal,
  onJumpToDoc,
  onToggleSourceChecked,
  onRemoveSourceFromChat,
}: {
  sidebarOpen: boolean;
  sidebarCollapsed: boolean;
  sessions: ChatSession[];
  filteredSessions: ChatSession[];
  activeSessionId: number | null;
  editingSessionId: number | null;
  editingTitle: string;
  chatSearch: string;
  attachedSources: DocumentItem[];
  activeSearchSources: DocumentItem[];
  checkedDocIds: number[];
  viewerDocId: number | null;
  showPdf: boolean;
  onCloseMobile: () => void;
  onNewChat: () => void;
  onChatSearchChange: (val: string) => void;
  onSelectSession: (session: ChatSession) => void;
  onStartRename: (session: ChatSession, e: React.MouseEvent) => void;
  onEditingTitleChange: (val: string) => void;
  onCommitRename: (sessionId: number) => void;
  onCancelRename: () => void;
  onDeleteSession: (sessionId: number, e: React.MouseEvent) => void;
  onCheckAllSources: () => void;
  onUncheckAllSources: () => void;
  onOpenAddSourceModal: () => void;
  onJumpToDoc: (docId: number) => void;
  onToggleSourceChecked: (docId: number, e: React.MouseEvent) => void;
  onRemoveSourceFromChat: (docId: number, e: React.MouseEvent) => void;
}) {
  return (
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
          onClick={onCloseMobile}
          aria-label="Close sidebar"
          className="lg:hidden rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="p-3 border-b border-zinc-200 dark:border-zinc-800/60 min-w-72">
        <button
          onClick={onNewChat}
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
                onChange={(e) => onChatSearchChange(e.target.value)}
                placeholder="Search chats..."
                className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 pl-8 pr-7 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500 focus:border-blue-500 focus:outline-none"
              />
              {chatSearch && (
                <button
                  type="button"
                  onClick={() => onChatSearchChange("")}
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
                  onClick={() => !isEditing && onSelectSession(session)}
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
                        onChange={(e) => onEditingTitleChange(e.target.value)}
                        onBlur={() => onCommitRename(session.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") onCommitRename(session.id);
                          if (e.key === "Escape") onCancelRename();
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
                        onClick={(e) => onStartRename(session, e)}
                        title="Rename chat"
                        className="rounded-md p-1 text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-700 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        onClick={(e) => onDeleteSession(session.id, e)}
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
                  onClick={onCheckAllSources}
                  className="text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  All
                </button>
                <span className="text-zinc-300 dark:text-zinc-700">|</span>
                <button
                  type="button"
                  onClick={onUncheckAllSources}
                  className="text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 hover:underline cursor-pointer"
                >
                  None
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={onOpenAddSourceModal}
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
              onClick={onOpenAddSourceModal}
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
              const isViewing = viewerDocId === doc.id && showPdf;
              return (
                <div
                  key={doc.id}
                  onClick={() => onJumpToDoc(doc.id)}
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
                    onClick={(e) => onToggleSourceChecked(doc.id, e)}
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
                    onClick={(e) => onRemoveSourceFromChat(doc.id, e)}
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
  );
}