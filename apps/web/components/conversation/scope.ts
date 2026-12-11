import type { ConversationSummary, DocumentSummary } from "@sourcelens/shared";

/** A document that answers questions: published and not being deleted (invariant 12). */
export function isAskable(document: DocumentSummary): boolean {
  return document.status === "active" && document.activeVersion !== null;
}

/** The documents in scope that can answer now. An empty scope means all of them. */
export function askableInScope(
  documents: readonly DocumentSummary[],
  scope: readonly string[],
): DocumentSummary[] {
  const wanted = scope.length > 0 ? new Set(scope) : null;
  return documents.filter((document) => isAskable(document) && (wanted?.has(document.id) ?? true));
}

export type ScopeKind = "one" | "several" | "all";

export function scopeKind(scope: readonly string[]): ScopeKind {
  if (scope.length === 0) return "all";
  return scope.length === 1 ? "one" : "several";
}

/** For the composer's hint row: "Asking: this document". */
export function scopeLabel(scope: readonly string[]): string {
  switch (scopeKind(scope)) {
    case "one":
      return "this document";
    case "several":
      return `${scope.length} documents`;
    default:
      return "all your documents";
  }
}

/**
 * Whether a conversation belongs in the list for this scope: its documents intersect the scope,
 * or the scope is everything. A conversation saved without documents was asked across all of
 * them, so it belongs in every scope.
 */
export function conversationInScope(
  conversation: Pick<ConversationSummary, "documentIds">,
  scope: readonly string[],
): boolean {
  if (scope.length === 0 || conversation.documentIds.length === 0) return true;
  const wanted = new Set(scope);
  return conversation.documentIds.some((id) => wanted.has(id));
}

const INDEXING = new Set(["uploading", "queued", "processing"]);

/** Whether a document is on its way to being askable, so the list is worth refreshing. */
export function anyIndexing(documents: readonly DocumentSummary[]): boolean {
  return documents.some(
    (document) =>
      document.status === "active" &&
      document.pendingVersion !== null &&
      INDEXING.has(document.pendingVersion.status),
  );
}

/**
 * Why nothing in scope can answer yet, for a scope with no askable document. Says "being
 * indexed" only when a version is actually on its way, so the sentence stays true.
 */
export function notReadyReason(
  documents: readonly DocumentSummary[],
  scope: readonly string[],
): string {
  const wanted = scope.length > 0 ? new Set(scope) : null;
  const inScope = documents.filter((document) => wanted?.has(document.id) ?? true);
  const indexing = anyIndexing(inScope);
  switch (scopeKind(scope)) {
    case "one":
      return indexing
        ? "This document is still being indexed. You can ask about it when it is ready."
        : "This document cannot answer questions. Its status is shown in the document list.";
    case "several":
      return indexing
        ? "These documents are still being indexed. You can ask when one of them is ready."
        : "None of these documents can answer questions. Their status is shown in the document list.";
    default:
      if (inScope.length === 0) return "Add a PDF to start asking questions.";
      return indexing
        ? "Your documents are still being indexed. You can ask when one of them is ready."
        : "None of your documents can answer questions. Their status is shown in the document list.";
  }
}

/** Three question shapes that suit the scope, for a new conversation. "…" marks the blank. */
export function exampleQuestions(kind: ScopeKind): readonly string[] {
  switch (kind) {
    case "one":
      return [
        "What does this document say about …?",
        "Summarise the main points of this document.",
        "What figures does the table on page … give?",
      ];
    case "several":
      return [
        "Which of these documents mentions …?",
        "Do these documents agree about …?",
        "What does each document say about …?",
      ];
    default:
      return [
        "Which of my documents mentions …?",
        "Do my documents agree about …?",
        "What do my documents say about …?",
      ];
  }
}

/**
 * First questions for the two built-in samples, keyed by the sample's file name
 * (apps/api/samples/manifest.json). Each is a golden-set question, word for word (eval/golden.json:
 * prose-05, table-04 and prose-07 for the supplier agreement; prose-01, prose-02 and table-03 for
 * the annual report), and the evaluation answered each with a verified citation (eval/results).
 * They are fixed text written by us: nothing here comes from a model or from a document.
 */
const SAMPLE_STARTERS: Readonly<Record<string, readonly string[]>> = {
  "supplier-agreement.pdf": [
    "Within how many days must the Buyer pay an undisputed invoice, and counted from when?",
    "What is the price per 1,000 units of the 750 g cereal folding carton?",
    "Which law governs the supply agreement?",
  ],
  "annual-report.pdf": [
    "What final dividend per share is the Board recommending for 2026?",
    "By how much did online sales grow in 2026, and what share of group revenue did they account for?",
    "What were Fernhollow's basic earnings per share in 2023?",
  ],
};

/**
 * Three questions a built-in sample is known to answer, to ask with one click; null for every
 * other document, which gets the question shapes of `exampleQuestions`.
 */
export function sampleStarters(
  document: Pick<DocumentSummary, "isSample" | "activeVersion"> | null | undefined,
): readonly string[] | null {
  if (!document?.isSample || !document.activeVersion) return null;
  return SAMPLE_STARTERS[document.activeVersion.fileName] ?? null;
}
