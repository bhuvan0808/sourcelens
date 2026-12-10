// saveAnswer (repo/answers.ts) against the local database with two accounts: one consistent
// write of conversation, message, sources and provenance; never into another owner's
// conversation; nothing kept when a cited document started deleting.
import { Answer } from "@sourcelens/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient } from "../src/db/clients.js";
import { HttpError } from "../src/lib/errors.js";
import { saveAnswer } from "../src/repo/answers.js";
import { createTestUser, deleteTestUser, type TestUser } from "./helpers.js";
import { answerCiting, rowCount, type SeededDocument, seedDocument } from "./lifecycle-fixtures.js";

let alice: TestUser;
let bob: TestUser;
let aliceDoc: SeededDocument;
let bobDoc: SeededDocument;

beforeAll(async () => {
  alice = await createTestUser("user");
  bob = await createTestUser("user");
  aliceDoc = await seedDocument(alice, { chunks: 3 });
  bobDoc = await seedDocument(bob, { chunks: 2 });
});

afterAll(async () => {
  for (const user of [alice, bob]) {
    await adminClient().from("jobs").delete().eq("owner_id", user.id);
    await deleteTestUser(user);
  }
});

const runRecord = { calls: [{ slot: "writer", provider: "openrouter", ms: 1200 }], costUsd: 0.001 };

describe("saveAnswer", () => {
  let conversationId: string;

  it("creates the conversation, the message with the stamped answer and its sources", async () => {
    const version = aliceDoc.versions[0];
    if (!version) throw new Error("fixture");
    const saved = await saveAnswer({
      ownerId: alice.id,
      question: "What does the seeded document say?",
      documentIds: [aliceDoc.documentId],
      result: answerCiting(aliceDoc, version, version.chunkIds.slice(0, 2)),
      runRecord,
    });
    if (!saved.ok) throw new Error("expected a saved answer");
    expect(saved.createdConversation).toBe(true);
    conversationId = saved.conversationId;

    const { data: message } = await adminClient()
      .from("messages")
      .select("owner_id, conversation_id, status, answer, abstention, run_record")
      .eq("id", saved.messageId)
      .single();
    expect(message?.owner_id).toBe(alice.id);
    expect(message?.status).toBe("answered");
    expect(message?.abstention).toBeNull();
    expect(message?.run_record).toEqual(runRecord);
    const answer = Answer.parse(message?.answer);
    expect(answer.messageId).toBe(saved.messageId);
    expect(answer.conversationId).toBe(conversationId);
    expect(answer.provenance.privacy).toBe("zdr");
    expect(saved.answer).toEqual(answer);

    const { data: sources } = await adminClient()
      .from("message_sources")
      .select("owner_id, document_id, version_id, chunk_id")
      .eq("message_id", saved.messageId)
      .order("id");
    expect(sources).toEqual(
      version.chunkIds.slice(0, 2).map((chunk_id) => ({
        owner_id: alice.id,
        document_id: aliceDoc.documentId,
        version_id: version.id,
        chunk_id,
      })),
    );

    const { data: conversation } = await adminClient()
      .from("conversations")
      .select("owner_id, title, document_ids")
      .eq("id", conversationId)
      .single();
    expect(conversation).toEqual({
      owner_id: alice.id,
      title: "What does the seeded document say?",
      document_ids: [aliceDoc.documentId],
    });
  });

  it("adds a turn to an existing conversation and bumps updated_at", async () => {
    const before = await adminClient()
      .from("conversations")
      .select("updated_at")
      .eq("id", conversationId)
      .single();
    const saved = await saveAnswer({
      ownerId: alice.id,
      conversationId,
      question: "Anything else?",
      documentIds: [aliceDoc.documentId],
      result: {
        status: "abstained",
        abstention: {
          reason: "not_found",
          message: "The documents do not say.",
          closest: [
            {
              documentId: aliceDoc.documentId,
              versionId: aliceDoc.versions[0]?.id ?? "",
              documentTitle: "Seeded document",
              page: 1,
              excerpt: "Seeded passage 0",
              rects: [],
            },
          ],
        },
      },
      runRecord,
    });
    if (!saved.ok) throw new Error("expected a saved abstention");
    expect(saved.createdConversation).toBe(false);
    expect(saved.abstention?.conversationId).toBe(conversationId);
    expect(await rowCount("messages", "conversation_id", conversationId)).toBe(2);

    // Closest passages show document text, so they are recorded as sources too.
    const { data: sources } = await adminClient()
      .from("message_sources")
      .select("document_id, chunk_id")
      .eq("message_id", saved.messageId);
    expect(sources).toEqual([{ document_id: aliceDoc.documentId, chunk_id: null }]);

    const after = await adminClient()
      .from("conversations")
      .select("updated_at")
      .eq("id", conversationId)
      .single();
    expect(Date.parse(after.data?.updated_at ?? "")).toBeGreaterThan(
      Date.parse(before.data?.updated_at ?? ""),
    );
  });

  it("refuses another owner's conversation with 404 and writes nothing", async () => {
    const version = bobDoc.versions[0];
    if (!version) throw new Error("fixture");
    const err = await saveAnswer({
      ownerId: bob.id,
      conversationId,
      question: "Sneaky",
      documentIds: [bobDoc.documentId],
      result: answerCiting(bobDoc, version),
      runRecord,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(404);
    expect(await rowCount("messages", "conversation_id", conversationId)).toBe(2);
    expect(await rowCount("messages", "owner_id", bob.id)).toBe(0);
  });

  it("keeps nothing when a cited document is being deleted", async () => {
    const doc = await seedDocument(alice, { chunks: 1 });
    const version = doc.versions[0];
    if (!version) throw new Error("fixture");
    const started = await adminClient().rpc("start_document_deletion", {
      p_document_id: doc.documentId,
      p_owner_id: alice.id,
    });
    expect(started.error).toBeNull();

    const saved = await saveAnswer({
      ownerId: alice.id,
      question: "Late answer",
      documentIds: [doc.documentId],
      result: answerCiting(doc, version),
      runRecord,
    });
    expect(saved).toEqual({ ok: false, reason: "documents_changed" });
    expect(await rowCount("message_sources", "document_id", doc.documentId)).toBe(0);
    const { count } = await adminClient()
      .from("conversations")
      .select("*", { count: "exact", head: true })
      .eq("owner_id", alice.id)
      .eq("title", "Late answer");
    expect(count).toBe(0);
  });

  it("refuses citations of another owner's document", async () => {
    const version = bobDoc.versions[0];
    if (!version) throw new Error("fixture");
    // Alice's run cannot cite Bob's passages: his document is not one of hers.
    const saved = await saveAnswer({
      ownerId: alice.id,
      question: "Cross-tenant",
      documentIds: [],
      result: answerCiting(bobDoc, version),
      runRecord,
    });
    expect(saved).toEqual({ ok: false, reason: "documents_changed" });
    expect(await rowCount("message_sources", "document_id", bobDoc.documentId)).toBe(0);
  });
});
