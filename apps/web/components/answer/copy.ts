import type {
  AbstainReason,
  Citation,
  ModelProvider,
  ModelRef,
  Notice,
  Provenance,
} from "@sourcelens/shared";

import { formatDate, pageList, pluralize } from "@/lib/format";

/** How each model provider is named to people (DECISIONS.md 3.7: every answer names its models). */
export const PROVIDER_NAMES: Record<ModelProvider, string> = {
  openrouter: "OpenRouter",
  gemini: "Google Gemini",
  groq: "Groq",
  openrouter_free: "OpenRouter free models",
};

export function providerName(provider: ModelProvider): string {
  return PROVIDER_NAMES[provider] ?? provider;
}

/** In a provenance line the model ID follows, and a free model's ID already ends in ":free". */
function modelLabel(ref: ModelRef): string {
  const provider = ref.provider === "openrouter_free" ? "OpenRouter" : providerName(ref.provider);
  return `${provider} ${ref.model}`;
}

/** "Written by OpenRouter openai/gpt-6-luna · checked by OpenRouter google/gemini-4-hydrogen". */
export function provenanceText(provenance: Pick<Provenance, "writer" | "judge">): string {
  return `Written by ${modelLabel(provenance.writer)} · checked by ${modelLabel(provenance.judge)}`;
}

/**
 * Why a saved citation no longer points at live text, or null when it still does:
 * "Based on v1, replaced 9 Dec 2026" or "Document deleted".
 */
export function staleText(citation: Pick<Citation, "stale" | "versionNo">): string | null {
  const stale = citation.stale;
  if (!stale) return null;
  if (stale.reason === "deleted") return "Document deleted";
  return stale.at
    ? `Based on v${citation.versionNo}, replaced ${formatDate(stale.at)}`
    : `Based on v${citation.versionNo}, since replaced`;
}

/** "1 source has changed since this answer was written." */
export function staleSummary(count: number): string {
  return count === 1
    ? "1 source has changed since this answer was written."
    : `${pluralize(count, "source")} have changed since this answer was written.`;
}

export interface AbstentionCopy {
  title: string;
  message: string;
  /** Offer "Ask again": asking the same question can succeed without changing it. */
  askAgain: boolean;
}

/** IMPLEMENTATION.md 8.4 and 8.5, DECISIONS.md 5.6: what an abstention says for each reason. */
const ABSTENTION_COPY: Record<AbstainReason, AbstentionCopy> = {
  not_found: {
    title: "Not found in your documents",
    message: "I could not find this in your documents.",
    askAgain: false,
  },
  insufficient_evidence: {
    title: "Not found in your documents",
    message:
      "The passages found do not answer this fully, so no answer was shown. Try asking about one part at a time.",
    askAgain: false,
  },
  refused: {
    title: "The model declined this request",
    message: "The model declined to process this request, so no answer was written.",
    askAgain: false,
  },
  documents_changed: {
    title: "Your documents changed",
    message: "Your documents changed while I was answering. Ask again.",
    askAgain: true,
  },
  no_documents: {
    title: "No documents to search",
    message: "No document in scope is ready to search. Add a PDF, or wait for indexing to finish.",
    askAgain: false,
  },
  // DECISIONS.md 5.6 and 5.9: no independent judge was available, so nothing unchecked is shown.
  not_verified: {
    title: "The answer could not be checked",
    message: "I found passages but could not check an answer right now. Try again in a minute.",
    askAgain: true,
  },
};

const UNKNOWN_ABSTENTION: AbstentionCopy = {
  title: "No checked answer",
  message: "No answer could be checked against your documents, so none was shown.",
  askAgain: true,
};

/** Copy for a reason, with a safe fallback for reasons this page does not know yet. */
export function abstentionCopy(reason: string): AbstentionCopy {
  if (Object.hasOwn(ABSTENTION_COPY, reason)) return ABSTENTION_COPY[reason as AbstainReason];
  return UNKNOWN_ABSTENTION;
}

export type NoticeTone = "caution" | "neutral";

export interface NoticeLine {
  key: string;
  tone: NoticeTone;
  text: string;
  /** A place to change what the notice is about. */
  link?: { label: string; href: string };
}

function listWords(words: readonly string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/**
 * The notices an answer carries, one line each (DESIGN.md section 5, "Statements removed").
 * Repeated notices of one kind (several tables, several providers) become one line.
 */
export function noticeLines(notices: readonly Notice[]): NoticeLine[] {
  const lines: NoticeLine[] = [];

  const removed = notices.reduce(
    (sum, notice) => (notice.code === "statements_removed" ? sum + notice.count : sum),
    0,
  );
  if (removed > 0) {
    lines.push({
      key: "statements_removed",
      tone: "caution",
      text:
        removed === 1
          ? "1 statement was removed because the cited text did not support it."
          : `${pluralize(removed, "statement")} were removed because the cited text did not support them.`,
    });
  }

  const tablePages = notices.flatMap((notice) =>
    notice.code === "low_confidence_table" ? [notice.page] : [],
  );
  if (tablePages.length > 0) {
    const one = new Set(tablePages).size === 1;
    lines.push({
      key: "low_confidence_table",
      tone: "caution",
      text: one
        ? `The table on ${pageList(tablePages)} was read with low confidence. Check its figures against the page.`
        : `The tables on ${pageList(tablePages)} were read with low confidence. Check their figures against the pages.`,
    });
  }

  if (notices.some((notice) => notice.code === "documents_disagree")) {
    lines.push({
      key: "documents_disagree",
      tone: "caution",
      text: "Your documents disagree on this. Each version is shown with its own source.",
    });
  }

  const providers = [
    ...new Set(
      notices.flatMap((notice) =>
        notice.code === "fallback_provider" ? [providerName(notice.provider)] : [],
      ),
    ),
  ];
  if (providers.length > 0) {
    lines.push({
      key: "fallback_provider",
      tone: "neutral",
      text:
        providers.length === 1
          ? `${providers[0]} wrote or checked this answer. It is a free provider that may keep or review the text it receives.`
          : `${listWords(providers)} wrote or checked this answer. They are free providers that may keep or review the text they receive.`,
      link: { label: "Account settings", href: "/account" },
    });
  }

  if (notices.some((notice) => notice.code === "keyword_only_search")) {
    lines.push({
      key: "keyword_only_search",
      tone: "neutral",
      text: "This search matched exact words only, because meaning-based search was unavailable. Passages worded differently may have been missed.",
    });
  }

  return lines;
}
