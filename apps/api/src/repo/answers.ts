// Saving one question and its verified result (DECISIONS.md 16, "Saving answers"). C3 calls
// saveAnswer() after verification and the lifecycle recheck. Writes use the secret key and every
// statement filters by the owner id the caller passes from the verified token (invariants 1 and 3).
//
// The write is: conversation (created when needed), message, message_sources, then the bump of
// conversations.updated_at. PostgREST cannot run these in one transaction, so a failure after the
// message insert deletes the message again (its sources go with it by cascade). A final check
// closes the race with a deletion that started while the answer was being written: if any cited
// document is no longer active, the message is removed and the caller gets "documents_changed".
import { randomUUID } from "node:crypto";
import { Abstention, Answer } from "@sourcelens/shared";
import { adminClient } from "../db/clients.js";
import type { Json } from "../db/types.js";
import { notFound } from "../lib/errors.js";
import { log } from "../lib/log.js";

/** The longest conversation title, cut from the first question. */
export const CONVERSATION_TITLE_MAX = 80;

/** What the turn produced. The ids are stamped by saveAnswer, so the caller leaves them out. */
export type TurnResult =
  | { status: "answered"; answer: Omit<Answer, "messageId" | "conversationId"> }
  | { status: "abstained"; abstention: Omit<Abstention, "messageId" | "conversationId"> }
  | { status: "failed" };

export interface SaveAnswerInput {
  /** The caller's user id from the verified token (res.locals.auth.userId). Never from the body. */
  ownerId: string;
  /** An existing conversation of the owner; omitted or null starts a new one. */
  conversationId?: string | null;
  /**
   * Id for the new conversation when `conversationId` is absent, for example one already
   * announced in run.started. Ignored when continuing a conversation.
   */
  newConversationId?: string;
  /** Optional pre-allocated message id, for example one already announced in the stream. */
  messageId?: string;
  question: string;
  /** The scope the question was asked in; stored on a new conversation. */
  documentIds: readonly string[];
  result: TurnResult;
  /**
   * Content-free run record: provider, slot, model, upstream, tier and privacy per call, tokens,
   * cost and timings (DECISIONS.md 4.5). Never document text, questions or answers.
   */
  runRecord: Record<string, unknown>;
}

export type SaveAnswerResult =
  | {
      ok: true;
      conversationId: string;
      messageId: string;
      /** True when this call created the conversation. */
      createdConversation: boolean;
      /** The saved payload with its ids stamped, ready for the `answer` or `abstain` event. */
      answer: Answer | null;
      abstention: Abstention | null;
    }
  /** A cited document started deleting before the save finished; nothing was kept. */
  | { ok: false; reason: "documents_changed" };

/** A row of message_sources, before the owner id is added. */
export interface SourceRef {
  documentId: string;
  versionId: string;
  chunkId: string | null;
}

/**
 * Every document, version and passage the turn shows, without duplicates. Abstentions count too:
 * their closest passages show document text, so deleting the document must delete them.
 */
export function sourcesOf(result: TurnResult): SourceRef[] {
  const seen = new Map<string, SourceRef>();
  const add = (ref: SourceRef) => {
    const key = `${ref.documentId}|${ref.versionId}|${ref.chunkId ?? ""}`;
    if (!seen.has(key)) seen.set(key, ref);
  };
  if (result.status === "answered") {
    for (const c of result.answer.citations) {
      add({ documentId: c.documentId, versionId: c.versionId, chunkId: c.chunkId });
    }
  } else if (result.status === "abstained") {
    for (const p of result.abstention.closest) {
      add({ documentId: p.documentId, versionId: p.versionId, chunkId: null });
    }
  }
  return [...seen.values()];
}

/** First line of the question, trimmed to the title limit. */
export function conversationTitle(question: string): string {
  const line = question.trim().split(/\r?\n/, 1)[0]?.trim() ?? "";
  if (line.length <= CONVERSATION_TITLE_MAX) return line || "Untitled conversation";
  return `${line.slice(0, CONVERSATION_TITLE_MAX - 1).trimEnd()}…`;
}

/** Validates the payload against the shared schemas and stamps the ids. Throws on a bad shape. */
export function stampResult(
  result: TurnResult,
  ids: { messageId: string; conversationId: string },
): { answer: Answer | null; abstention: Abstention | null } {
  if (result.status === "answered") {
    return { answer: Answer.parse({ ...result.answer, ...ids }), abstention: null };
  }
  if (result.status === "abstained") {
    return { answer: null, abstention: Abstention.parse({ ...result.abstention, ...ids }) };
  }
  return { answer: null, abstention: null };
}

/**
 * Saves one turn. Throws HttpError 404 when `conversationId` is not one of the owner's
 * conversations. Returns `{ ok: false, reason: "documents_changed" }` when a cited document is
 * being deleted or is gone, after removing what was written.
 */
export async function saveAnswer(input: SaveAnswerInput): Promise<SaveAnswerResult> {
  const db = adminClient();
  const { ownerId } = input;
  if (!ownerId) throw new Error("saveAnswer needs the owner id.");
  const messageId = input.messageId ?? randomUUID();

  let conversationId = input.conversationId ?? null;
  let createdConversation = false;
  if (conversationId) {
    const { data, error } = await db
      .from("conversations")
      .select("id")
      .eq("owner_id", ownerId)
      .eq("id", conversationId)
      .maybeSingle();
    if (error) throw error;
    if (!data) throw notFound();
  } else {
    conversationId = input.newConversationId ?? randomUUID();
    const { error } = await db.from("conversations").insert({
      id: conversationId,
      owner_id: ownerId,
      title: conversationTitle(input.question),
      document_ids: [...new Set(input.documentIds)],
    });
    if (error) throw error;
    createdConversation = true;
  }

  const stamped = stampResult(input.result, { messageId, conversationId });
  const sources = sourcesOf(input.result);

  const { error: messageError } = await db.from("messages").insert({
    id: messageId,
    conversation_id: conversationId,
    owner_id: ownerId,
    question: input.question,
    status: input.result.status,
    answer: (stamped.answer ?? null) as Json,
    abstention: (stamped.abstention ?? null) as Json,
    run_record: input.runRecord as { [key: string]: Json | undefined },
  });
  if (messageError) {
    if (createdConversation) await removeConversation(ownerId, conversationId);
    throw messageError;
  }

  try {
    if (sources.length > 0) {
      const { error } = await db.from("message_sources").insert(
        sources.map((s) => ({
          message_id: messageId,
          owner_id: ownerId,
          document_id: s.documentId,
          version_id: s.versionId,
          chunk_id: s.chunkId,
        })),
      );
      if (error) throw error;
    }

    // Checked after the sources are written: a deletion that starts later finds them and purges
    // this message; one that started earlier is seen here.
    if (!(await allDocumentsActive(ownerId, sources))) {
      await rollBack(ownerId, messageId, conversationId, createdConversation);
      log.info("answer_save_dropped", { messageId, reason: "documents_changed" });
      return { ok: false, reason: "documents_changed" };
    }

    const { error: bumpError } = await db
      .from("conversations")
      .update({ updated_at: new Date().toISOString() })
      .eq("owner_id", ownerId)
      .eq("id", conversationId);
    if (bumpError) throw bumpError;
  } catch (err) {
    await rollBack(ownerId, messageId, conversationId, createdConversation);
    throw err;
  }

  log.info("answer_saved", {
    messageId,
    conversationId,
    status: input.result.status,
    sources: sources.length,
  });
  return {
    ok: true,
    conversationId,
    messageId,
    createdConversation,
    answer: stamped.answer,
    abstention: stamped.abstention,
  };
}

async function allDocumentsActive(ownerId: string, sources: SourceRef[]): Promise<boolean> {
  const ids = [...new Set(sources.map((s) => s.documentId))];
  if (ids.length === 0) return true;
  const { data, error } = await adminClient()
    .from("documents")
    .select("id")
    .eq("owner_id", ownerId)
    .eq("status", "active")
    .in("id", ids);
  if (error) throw error;
  return (data ?? []).length === ids.length;
}

async function rollBack(
  ownerId: string,
  messageId: string,
  conversationId: string,
  createdConversation: boolean,
): Promise<void> {
  if (createdConversation) {
    await removeConversation(ownerId, conversationId);
    return;
  }
  const { error } = await adminClient()
    .from("messages")
    .delete()
    .eq("owner_id", ownerId)
    .eq("id", messageId);
  if (error) log.error("answer_rollback_failed", { messageId, code: error.code });
}

async function removeConversation(ownerId: string, conversationId: string): Promise<void> {
  const { error } = await adminClient()
    .from("conversations")
    .delete()
    .eq("owner_id", ownerId)
    .eq("id", conversationId);
  if (error) log.error("answer_rollback_failed", { conversationId, code: error.code });
}
