import type { FlashcardItem, QuizQuestion } from "./types";

export function linkifyCitations(text: string): string {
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

export function formatUserMessage(text: string): string {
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

export function detectStudyMode(text: string): string | undefined {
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

export function buildSearchTermFromQuote(text: string): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  const words = cleaned.split(" ").filter((w) => w.length > 2);
  return words.slice(0, 6).join(" ");
}

export function slugifyFilename(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "rag-chat"
  );
}

export function escapeCsvCell(value: string): string {
  const normalized = value.replace(/\r?\n/g, " ").trim();
  return `"${normalized.replace(/"/g, '""')}"`;
}

export function parseInteractiveQuiz(text: string): QuizQuestion[] | null {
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

export function parseFlashcards(text: string): FlashcardItem[] | null {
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