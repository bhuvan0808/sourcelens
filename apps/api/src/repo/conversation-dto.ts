// Pure mapping from conversation rows to the shared response shapes. No I/O, so every rule here
// has a unit test (conversation-dto.test.ts).
import {
  Abstention,
  Answer,
  type Citation,
  type ConversationSummary,
  type Turn,
} from "@sourcelens/shared";
import type { Tables } from "../db/types.js";

/**
 * Postgres returns timestamps with an offset ("2026-12-10T08:15:30.123456+00:00"); the shared
 * schemas accept UTC ISO 8601 only ("2026-12-10T08:15:30.123Z").
 */
export function toIso(value: string): string {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) throw new Error("Unparseable timestamp from the database.");
  return new Date(ms).toISOString();
}

export function toIsoOrNull(value: string | null | undefined): string | null {
  return value ? toIso(value) : null;
}

export type ConversationRow = Pick<
  Tables<"conversations">,
  "id" | "title" | "document_ids" | "created_at" | "updated_at"
>;

export type MessageRow = Pick<
  Tables<"messages">,
  "id" | "conversation_id" | "question" | "status" | "answer" | "abstention" | "created_at"
>;

export function toConversationSummary(row: ConversationRow): ConversationSummary {
  return {
    id: row.id,
    title: row.title,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    documentIds: row.document_ids ?? [],
  };
}

/** A saved message after validation against the shared schemas. */
export type ParsedTurn =
  | { row: MessageRow; status: "answered"; answer: Answer }
  | { row: MessageRow; status: "abstained"; abstention: Abstention }
  /** `invalid` is true when the row claimed an answer or abstention that did not validate. */
  | { row: MessageRow; status: "failed"; invalid: boolean };

/**
 * Validates a saved message. A row whose answer or abstention does not match the shared schema
 * becomes a failed turn instead of crashing the conversation or reaching the browser unchecked.
 */
export function parseTurn(row: MessageRow): ParsedTurn {
  if (row.status === "answered") {
    const parsed = Answer.safeParse(row.answer);
    return parsed.success
      ? { row, status: "answered", answer: parsed.data }
      : { row, status: "failed", invalid: true };
  }
  if (row.status === "abstained") {
    const parsed = Abstention.safeParse(row.abstention);
    return parsed.success
      ? { row, status: "abstained", abstention: parsed.data }
      : { row, status: "failed", invalid: true };
  }
  return { row, status: "failed", invalid: row.status !== "failed" };
}

export interface SourceRefs {
  /** Documents cited by answers or offered as closest passages by abstentions. */
  documentIds: string[];
  /** Versions cited by answers. */
  versionIds: string[];
}

/** Every document and version the turns point at, without duplicates. */
export function referencedSources(turns: readonly ParsedTurn[]): SourceRefs {
  const documentIds = new Set<string>();
  const versionIds = new Set<string>();
  for (const turn of turns) {
    if (turn.status === "answered") {
      for (const citation of turn.answer.citations) {
        documentIds.add(citation.documentId);
        versionIds.add(citation.versionId);
      }
    } else if (turn.status === "abstained") {
      for (const passage of turn.abstention.closest) documentIds.add(passage.documentId);
    }
  }
  return { documentIds: [...documentIds], versionIds: [...versionIds] };
}

/** What the database says now about the sources the saved turns point at. */
export interface SourceState {
  /** Documents that are active (not being deleted) and visible to the caller. */
  documents: ReadonlyMap<string, { activeVersionId: string | null }>;
  /** Cited versions visible to the caller, with the time they were replaced. */
  versions: ReadonlyMap<string, { supersededAt: string | null }>;
}

/**
 * Why a saved citation no longer points at live text, or undefined when it still does. A document
 * that is being deleted or is gone wins over a replaced version.
 */
export function staleMark(
  citation: Pick<Citation, "documentId" | "versionId">,
  state: SourceState,
): Citation["stale"] {
  const document = state.documents.get(citation.documentId);
  if (!document) return { reason: "deleted", at: null };
  if (document.activeVersionId === citation.versionId) return undefined;
  return {
    reason: "replaced",
    at: toIsoOrNull(state.versions.get(citation.versionId)?.supersededAt),
  };
}

/** The answer with every citation's stale mark recomputed from the current state. */
export function withStaleMarks(answer: Answer, state: SourceState): Answer {
  return {
    ...answer,
    citations: answer.citations.map(({ stale: _stored, ...citation }) => {
      const stale = staleMark(citation, state);
      return stale ? { ...citation, stale } : citation;
    }),
  };
}

/**
 * The turn as the browser receives it. Ids come from the row, never from the stored JSON. Closest
 * passages from documents that are being deleted or are gone are dropped: they have no stale
 * mark, and their text must stop showing once the user has deleted the document.
 */
export function toTurn(turn: ParsedTurn, state: SourceState): Turn {
  const { row } = turn;
  const base = { id: row.id, question: row.question, createdAt: toIso(row.created_at) };
  const ids = { messageId: row.id, conversationId: row.conversation_id };
  switch (turn.status) {
    case "answered":
      return {
        ...base,
        status: "answered",
        answer: withStaleMarks({ ...turn.answer, ...ids }, state),
        abstention: null,
      };
    case "abstained":
      return {
        ...base,
        status: "abstained",
        answer: null,
        abstention: {
          ...turn.abstention,
          ...ids,
          closest: turn.abstention.closest.filter((p) => state.documents.has(p.documentId)),
        },
      };
    default:
      return { ...base, status: "failed", answer: null, abstention: null };
  }
}
