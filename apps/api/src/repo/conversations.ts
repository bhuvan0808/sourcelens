import type { ConversationDetail, ConversationSummary } from "@sourcelens/shared";
import { adminClient, type Db } from "../db/clients.js";
import { log } from "../lib/log.js";
import {
  type ParsedTurn,
  parseTurn,
  referencedSources,
  type SourceRefs,
  type SourceState,
  toConversationSummary,
  toTurn,
} from "./conversation-dto.js";

const SUMMARY_COLUMNS = "id, title, document_ids, created_at, updated_at";
const MESSAGE_COLUMNS = "id, conversation_id, question, status, answer, abstention, created_at";

/** Newest conversations returned by the list. Older ones stay reachable by id. */
export const CONVERSATION_LIST_LIMIT = 500;

/** Newest turns returned with a conversation, oldest of them first. */
export const CONVERSATION_TURN_LIMIT = 500;

/** Ids per `in (...)` filter, so request URLs stay short. */
const ID_BATCH = 100;

/** The caller's conversations, most recently updated first. Request-scoped client: RLS applies. */
export async function listConversations(db: Db): Promise<ConversationSummary[]> {
  const { data, error } = await db
    .from("conversations")
    .select(SUMMARY_COLUMNS)
    .order("updated_at", { ascending: false })
    .order("id", { ascending: true })
    .limit(CONVERSATION_LIST_LIMIT);
  if (error) throw error;
  return (data ?? []).map(toConversationSummary);
}

/**
 * One conversation with its turns, oldest first, or null when the caller cannot see it. Saved
 * citations are marked stale when their version was replaced or their document is being deleted.
 * Request-scoped client: RLS applies to every read.
 */
export async function getConversationDetail(
  db: Db,
  conversationId: string,
): Promise<ConversationDetail | null> {
  const { data: conversation, error } = await db
    .from("conversations")
    .select(SUMMARY_COLUMNS)
    .eq("id", conversationId)
    .maybeSingle();
  if (error) throw error;
  if (!conversation) return null;

  // Newest first with an explicit limit, then reversed: a very long conversation loses its oldest
  // turns, never its newest (PostgREST would otherwise cut silently at max_rows).
  const { data: messages, error: messagesError } = await db
    .from("messages")
    .select(MESSAGE_COLUMNS)
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(CONVERSATION_TURN_LIMIT);
  if (messagesError) throw messagesError;

  const turns: ParsedTurn[] = (messages ?? []).reverse().map(parseTurn);
  for (const turn of turns) {
    if (turn.status === "failed" && turn.invalid) {
      log.warn("saved_turn_invalid", { conversationId, messageId: turn.row.id });
    }
  }
  const state = await loadSourceState(db, referencedSources(turns));
  return {
    ...toConversationSummary(conversation),
    turns: turns.map((turn) => toTurn(turn, state)),
  };
}

/**
 * Deletes one of the owner's conversations; its messages and their sources go with it through
 * foreign-key cascades. Returns false when the owner has no such conversation.
 */
export async function deleteConversation(
  ownerId: string,
  conversationId: string,
): Promise<boolean> {
  const { data, error } = await adminClient()
    .from("conversations")
    .delete()
    .eq("owner_id", ownerId)
    .eq("id", conversationId)
    .select("id");
  if (error) throw error;
  return (data ?? []).length > 0;
}

async function loadSourceState(db: Db, refs: SourceRefs): Promise<SourceState> {
  const [documents, versions] = await Promise.all([
    loadActiveDocuments(db, refs.documentIds),
    loadVersions(db, refs.versionIds),
  ]);
  return { documents, versions };
}

async function loadActiveDocuments(db: Db, ids: readonly string[]) {
  const out = new Map<string, { activeVersionId: string | null }>();
  for (const batch of batches(ids)) {
    const { data, error } = await db
      .from("documents")
      .select("id, status, active_version_id")
      .in("id", batch);
    if (error) throw error;
    for (const document of data ?? []) {
      // RLS already hides documents being deleted; the status check keeps that true regardless.
      if (document.status === "active") {
        out.set(document.id, { activeVersionId: document.active_version_id });
      }
    }
  }
  return out;
}

async function loadVersions(db: Db, ids: readonly string[]) {
  const out = new Map<string, { supersededAt: string | null }>();
  for (const batch of batches(ids)) {
    const { data, error } = await db
      .from("document_versions")
      .select("id, superseded_at")
      .in("id", batch);
    if (error) throw error;
    for (const version of data ?? []) {
      out.set(version.id, { supersededAt: version.superseded_at });
    }
  }
  return out;
}

function* batches(ids: readonly string[]): Generator<string[]> {
  for (let i = 0; i < ids.length; i += ID_BATCH) yield ids.slice(i, i + ID_BATCH);
}
