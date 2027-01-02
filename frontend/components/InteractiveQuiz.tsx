"use client";

import React, { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { CheckCircle2, ListChecks, RotateCcw, XCircle } from "lucide-react";
import { linkifyCitations } from "../lib/study-parsers";
import type { QuizQuestion } from "../lib/types";

export default function InteractiveQuiz({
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