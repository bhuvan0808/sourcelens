import { isUuid } from "@/components/workspace/document-status";

/**
 * Which documents a question searches. In the URL (`scope`): absent means "the document in the
 * reader" (or every document when none is open), "all" means every ready document, and a
 * comma-separated list names the chosen documents.
 */
export type ScopeSelection =
  | { kind: "document" }
  | { kind: "all" }
  | { kind: "chosen"; ids: string[] };

/** AskRequest.documentIds accepts at most 20 ids (packages/shared/src/api.ts). */
export const MAX_SCOPE_DOCUMENTS = 20;

export function parseScope(raw: string | null, docId: string | null): ScopeSelection {
  if (raw === null) return docId ? { kind: "document" } : { kind: "all" };
  if (raw === "all") return { kind: "all" };
  const ids = [...new Set(raw.split(",").map((part) => part.trim()))]
    .filter(isUuid)
    .slice(0, MAX_SCOPE_DOCUMENTS);
  if (ids.length === 0) return docId ? { kind: "document" } : { kind: "all" };
  return { kind: "chosen", ids };
}

/** The `scope` search param for a selection; null removes it. */
export function scopeParam(selection: ScopeSelection): string | null {
  switch (selection.kind) {
    case "document":
      return null;
    case "all":
      return "all";
    case "chosen":
      return selection.ids.length > 0 ? selection.ids.join(",") : null;
  }
}

/**
 * The ids handed to the conversation (empty means every ready document). Chosen ids that the
 * caller no longer has are dropped once the document list is known.
 */
export function scopeDocumentIds(
  selection: ScopeSelection,
  docId: string | null,
  known: ReadonlySet<string> | null,
): string[] {
  switch (selection.kind) {
    case "document":
      return docId ? [docId] : [];
    case "all":
      return [];
    case "chosen":
      return known ? selection.ids.filter((id) => known.has(id)) : selection.ids;
  }
}

/** Whether a question asked now would search this document. */
export function scopeIncludes(
  selection: ScopeSelection,
  docId: string | null,
  documentId: string,
): boolean {
  switch (selection.kind) {
    case "document":
      return docId === documentId;
    case "all":
      return true;
    case "chosen":
      return selection.ids.includes(documentId);
  }
}
