import { randomUUID } from "node:crypto";
import {
  type Abstention,
  Answer,
  ConversationDetail,
  ConversationList,
  ErrorBody,
} from "@sourcelens/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient } from "../src/db/clients.js";
import type { Json } from "../src/db/types.js";
import { CONVERSATION_TURN_LIMIT } from "../src/repo/conversations.js";
import {
  apiAs,
  createTestUser,
  deleteTestUser,
  type RunningApi,
  startApi,
  type TestUser,
} from "./helpers.js";

// Saved conversations: list, detail (with stale citations) and delete, with two accounts.
// Rows are seeded with the secret key, the way the ask route will save them.

interface SeededDoc {
  documentId: string;
  versionId: string;
}

async function seedVersion(ownerId: string, documentId: string, versionNo: number) {
  const id = randomUUID();
  const { error } = await adminClient()
    .from("document_versions")
    .insert({
      id,
      document_id: documentId,
      owner_id: ownerId,
      version_no: versionNo,
      file_name: `v${versionNo}.pdf`,
      object_path: `${ownerId}/${documentId}/${id}.pdf`,
      byte_size: 1000,
      status: "processing",
    });
  if (error) throw error;
  return id;
}

/** Publishes through the real SQL function, which also supersedes the previous version. */
async function publish(versionId: string) {
  const { data, error } = await adminClient().rpc("publish_version", { p_version_id: versionId });
  if (error) throw error;
  expect(data).toBe("published");
}

async function seedDocument(ownerId: string, title: string): Promise<SeededDoc> {
  const { data, error } = await adminClient()
    .from("documents")
    .insert({ owner_id: ownerId, title })
    .select("id")
    .single();
  if (error) throw error;
  const versionId = await seedVersion(ownerId, data.id, 1);
  await publish(versionId);
  return { documentId: data.id, versionId };
}

async function seedConversation(ownerId: string, title: string, at: string, docs: string[]) {
  const { data, error } = await adminClient()
    .from("conversations")
    .insert({ owner_id: ownerId, title, document_ids: docs, created_at: at, updated_at: at })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

function answerFor(messageId: string, conversationId: string, cited: SeededDoc[]): Answer {
  return Answer.parse({
    messageId,
    conversationId,
    segments: [
      {
        text: "The fee is 10 percent.",
        citations: cited.map((_, i) => i + 1),
        verdict: "supported",
      },
    ],
    citations: cited.map((doc, i) => ({
      n: i + 1,
      documentId: doc.documentId,
      versionId: doc.versionId,
      versionNo: 1,
      documentTitle: "Supplier agreement",
      chunkId: randomUUID(),
      page: 2,
      quote: "a fee of 10 percent",
      start: 4,
      end: 23,
      matchKind: "exact",
      rects: [{ page: 2, x: 10, y: 20, w: 50, h: 2 }],
    })),
    removedCount: 0,
    notices: [],
    provenance: {
      writer: { provider: "openrouter", model: "test-writer" },
      judge: { provider: "openrouter", model: "test-judge" },
      tier: "primary",
      privacy: "zdr",
    },
  });
}

function abstentionFor(messageId: string, conversationId: string, near: SeededDoc[]): Abstention {
  return {
    messageId,
    conversationId,
    reason: "not_found",
    message: "The documents do not answer this.",
    closest: near.map((doc) => ({
      documentId: doc.documentId,
      versionId: doc.versionId,
      documentTitle: "Supplier agreement",
      page: 1,
      excerpt: "Payment terms are set out in schedule 2.",
      rects: [],
    })),
  };
}

interface SeededMessage {
  id: string;
  status: "answered" | "abstained" | "failed";
  answer?: unknown;
  abstention?: unknown;
  createdAt: string;
}

async function seedMessages(ownerId: string, conversationId: string, rows: SeededMessage[]) {
  const { error } = await adminClient()
    .from("messages")
    .insert(
      rows.map((m) => ({
        id: m.id,
        conversation_id: conversationId,
        owner_id: ownerId,
        question: "What is the fee?",
        status: m.status,
        answer: (m.answer ?? null) as Json,
        abstention: (m.abstention ?? null) as Json,
        created_at: m.createdAt,
      })),
    );
  if (error) throw error;
  const sources = rows.flatMap((m) =>
    m.status === "answered" && m.answer
      ? (Answer.safeParse(m.answer).data?.citations.map((c) => ({
          message_id: m.id,
          owner_id: ownerId,
          document_id: c.documentId,
          version_id: c.versionId,
          chunk_id: c.chunkId,
        })) ?? [])
      : [],
  );
  if (sources.length) {
    const { error: sourcesError } = await adminClient().from("message_sources").insert(sources);
    if (sourcesError) throw sourcesError;
  }
}

async function getDetail(call: ReturnType<typeof apiAs>, id: string) {
  const res = await call("GET", `/conversations/${id}`);
  expect(res.status).toBe(200);
  return ConversationDetail.parse(res.body);
}

describe("conversations", () => {
  let api: RunningApi;
  let a: TestUser;
  let b: TestUser;
  let callA: ReturnType<typeof apiAs>;
  let callB: ReturnType<typeof apiAs>;

  // A's documents: one will be replaced, one deleted. B has its own.
  let toReplace: SeededDoc;
  let toDelete: SeededDoc;
  let bDoc: SeededDoc;
  let older: string;
  let newer: string;
  let bConversation: string;
  const m = {
    answered: randomUUID(),
    abstained: randomUUID(),
    failed: randomUUID(),
    broken: randomUUID(),
    foreign: randomUUID(),
    bAnswered: randomUUID(),
  };

  beforeAll(async () => {
    api = await startApi();
    [a, b] = await Promise.all([createTestUser("user"), createTestUser("user")]);
    callA = apiAs(api, a.token);
    callB = apiAs(api, b.token);

    toReplace = await seedDocument(a.id, "Supplier agreement");
    toDelete = await seedDocument(a.id, "Price list");
    bDoc = await seedDocument(b.id, "Handbook");

    older = await seedConversation(a.id, "Fees", "2026-12-01T10:00:00Z", [
      toReplace.documentId,
      toDelete.documentId,
    ]);
    newer = await seedConversation(a.id, "Deadlines", "2026-12-02T10:00:00Z", []);
    bConversation = await seedConversation(b.id, "Leave", "2026-12-03T10:00:00Z", [
      bDoc.documentId,
    ]);

    await seedMessages(a.id, older, [
      {
        id: m.answered,
        status: "answered",
        answer: answerFor(m.answered, older, [toReplace, toDelete]),
        createdAt: "2026-12-01T09:00:01Z",
      },
      {
        id: m.abstained,
        status: "abstained",
        abstention: abstentionFor(m.abstained, older, [toReplace, toDelete]),
        createdAt: "2026-12-01T09:00:02Z",
      },
      { id: m.failed, status: "failed", createdAt: "2026-12-01T09:00:03Z" },
      {
        id: m.broken,
        status: "answered",
        answer: { segments: "not a list" },
        createdAt: "2026-12-01T09:00:04Z",
      },
    ]);
    // A saved answer in A's workspace that points at B's document (crafted: the app cannot do this).
    await seedMessages(a.id, newer, [
      {
        id: m.foreign,
        status: "answered",
        answer: answerFor(m.foreign, newer, [bDoc]),
        createdAt: "2026-12-02T09:00:00Z",
      },
    ]);
    await seedMessages(b.id, bConversation, [
      {
        id: m.bAnswered,
        status: "answered",
        answer: answerFor(m.bAnswered, bConversation, [bDoc]),
        createdAt: "2026-12-03T09:00:00Z",
      },
    ]);
  });

  afterAll(async () => {
    for (const user of [a, b]) {
      if (!user) continue;
      // publish_version queues purge_version jobs; jobs have no foreign key to the account.
      await adminClient().from("jobs").delete().eq("owner_id", user.id);
      await deleteTestUser(user);
    }
    await api?.close();
  });

  it("lists only the caller's conversations, most recently updated first", async () => {
    const resA = await callA("GET", "/conversations");
    expect(resA.status).toBe(200);
    const listA = ConversationList.parse(resA.body);
    expect(listA.conversations.map((c) => c.id)).toEqual([newer, older]);
    expect(listA.conversations[1]).toEqual({
      id: older,
      title: "Fees",
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:00:00.000Z",
      documentIds: [toReplace.documentId, toDelete.documentId],
    });

    const resB = await callB("GET", "/conversations");
    expect(resB.status).toBe(200);
    expect(ConversationList.parse(resB.body).conversations.map((c) => c.id)).toEqual([
      bConversation,
    ]);
  });

  it("returns the turns oldest first, and a saved row that does not validate as failed", async () => {
    const detail = await getDetail(callA, older);
    expect(detail).toMatchObject({ id: older, title: "Fees" });
    expect(detail.turns.map((t) => t.id)).toEqual([m.answered, m.abstained, m.failed, m.broken]);
    expect(detail.turns.map((t) => t.status)).toEqual([
      "answered",
      "abstained",
      "failed",
      "failed",
    ]);

    const [answered, abstained, failed, broken] = detail.turns;
    expect(answered?.question).toBe("What is the fee?");
    expect(answered?.createdAt).toBe("2026-12-01T09:00:01.000Z");
    expect(answered?.abstention).toBeNull();
    expect(answered?.answer?.messageId).toBe(m.answered);
    expect(answered?.answer?.conversationId).toBe(older);
    expect(answered?.answer?.citations.map((c) => c.stale)).toEqual([undefined, undefined]);

    expect(abstained?.answer).toBeNull();
    expect(abstained?.abstention?.reason).toBe("not_found");
    expect(abstained?.abstention?.closest).toHaveLength(2);

    expect(failed).toMatchObject({ answer: null, abstention: null });
    expect(broken).toMatchObject({ answer: null, abstention: null });
  });

  it("returns 404 for another account's conversation, a malformed id and an unknown id", async () => {
    const probes: [ReturnType<typeof apiAs>, string][] = [
      [callB, `/conversations/${older}`],
      [callB, `/conversations/${newer}`],
      [callA, `/conversations/${bConversation}`],
      [callA, "/conversations/not-a-uuid"],
      [callA, `/conversations/${randomUUID()}`],
    ];
    for (const [call, path] of probes) {
      const res = await call("GET", path);
      expect(res.status).toBe(404);
      expect(ErrorBody.parse(res.body).error.code).toBe("not_found");
    }
  });

  it("does not let a saved answer reveal another account's document", async () => {
    // To A, B's document does not exist: the citation is marked deleted.
    const forA = await getDetail(callA, newer);
    expect(forA.turns[0]?.answer?.citations[0]?.stale).toEqual({ reason: "deleted", at: null });
    // To B, its own document is live.
    const forB = await getDetail(callB, bConversation);
    expect(forB.turns[0]?.answer?.citations[0]?.stale).toBeUndefined();
  });

  it("does not let another account delete a conversation", async () => {
    const res = await callB("DELETE", `/conversations/${older}`);
    expect(res.status).toBe(404);
    expect(ErrorBody.parse(res.body).error.code).toBe("not_found");

    const { count } = await adminClient()
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", a.id)
      .eq("conversation_id", older);
    expect(count).toBe(4);
  });

  it("marks a citation stale when its version is replaced", async () => {
    const v2 = await seedVersion(a.id, toReplace.documentId, 2);
    await publish(v2);
    const { data: v1, error } = await adminClient()
      .from("document_versions")
      .select("status, superseded_at")
      .eq("owner_id", a.id)
      .eq("id", toReplace.versionId)
      .single();
    if (error) throw error;
    expect(v1.status).toBe("superseded");
    expect(v1.superseded_at).not.toBeNull();

    const detail = await getDetail(callA, older);
    const [replaced, untouched] = detail.turns[0]?.answer?.citations ?? [];
    expect(replaced?.stale).toEqual({
      reason: "replaced",
      at: new Date(v1.superseded_at as string).toISOString(),
    });
    expect(untouched?.stale).toBeUndefined();
    // The saved text itself is unchanged.
    expect(replaced?.quote).toBe("a fee of 10 percent");
  });

  it("marks a citation deleted while its document is being deleted, and once it is gone", async () => {
    const { error } = await adminClient()
      .from("documents")
      .update({ status: "deleting", active_version_id: null })
      .eq("owner_id", a.id)
      .eq("id", toDelete.documentId);
    if (error) throw error;

    let detail = await getDetail(callA, older);
    let citations = detail.turns[0]?.answer?.citations ?? [];
    expect(citations[0]?.stale?.reason).toBe("replaced");
    expect(citations[1]?.stale).toEqual({ reason: "deleted", at: null });
    // The abstention no longer offers a passage from the document being deleted.
    expect(detail.turns[1]?.abstention?.closest.map((p) => p.documentId)).toEqual([
      toReplace.documentId,
    ]);

    const { error: deleteError } = await adminClient()
      .from("documents")
      .delete()
      .eq("owner_id", a.id)
      .eq("id", toDelete.documentId);
    if (deleteError) throw deleteError;

    detail = await getDetail(callA, older);
    citations = detail.turns[0]?.answer?.citations ?? [];
    expect(citations[1]?.stale).toEqual({ reason: "deleted", at: null });
  });

  it("returns the newest turns of a very long conversation, oldest of them first", async () => {
    const total = CONVERSATION_TURN_LIMIT + 2;
    const long = await seedConversation(a.id, "Long", "2026-11-01T10:00:00Z", []);
    const start = Date.parse("2026-11-01T00:00:00Z");
    const ids = Array.from({ length: total }, () => randomUUID());
    await seedMessages(
      a.id,
      long,
      ids.map((id, i) => ({
        id,
        status: "failed",
        createdAt: new Date(start + i * 1000).toISOString(),
      })),
    );

    const detail = await getDetail(callA, long);
    expect(detail.turns).toHaveLength(CONVERSATION_TURN_LIMIT);
    expect(detail.turns[0]?.id).toBe(ids[2]);
    expect(detail.turns.at(-1)?.id).toBe(ids[total - 1]);
  });

  it("deletes a conversation with its messages and their sources", async () => {
    const res = await callA("DELETE", `/conversations/${older}`);
    expect(res.status).toBe(204);
    expect(res.body).toBeUndefined();

    const again = await callA("GET", `/conversations/${older}`);
    expect(again.status).toBe(404);
    ErrorBody.parse(again.body);
    expect((await callA("DELETE", `/conversations/${older}`)).status).toBe(404);

    const { count: messages } = await adminClient()
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", a.id)
      .eq("conversation_id", older);
    expect(messages).toBe(0);
    const { count: sources } = await adminClient()
      .from("message_sources")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", a.id)
      .in("message_id", [m.answered, m.abstained, m.failed, m.broken]);
    expect(sources).toBe(0);

    // A's other conversations and B's are untouched.
    const listA = ConversationList.parse((await callA("GET", "/conversations")).body);
    const remaining = listA.conversations.map((c) => c.id);
    expect(remaining).not.toContain(older);
    expect(remaining).toContain(newer);
    const forB = await getDetail(callB, bConversation);
    expect(forB.turns).toHaveLength(1);
  });
});
