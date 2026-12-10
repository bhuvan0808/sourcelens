// Purge jobs (lifecycle/purge.ts) against the local database and bucket, with two accounts
// (CLAUDE.md invariant 14, IMPLEMENTATION.md 9.1 to 9.3, DECISIONS.md 8.11). The handlers are
// called as the runner would call them, with the claimed job row and a slice context.
import { randomUUID } from "node:crypto";
import { ReceiptCounts } from "@sourcelens/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient } from "../src/db/clients.js";
import type { JobRow } from "../src/jobs/types.js";
import { purgeAccount, purgeDocument, purgeVersion } from "../src/lifecycle/purge.js";
import { saveAnswer } from "../src/repo/answers.js";
import { createTestUser, deleteTestUser, type TestUser } from "./helpers.js";
import {
  answerCiting,
  ctxEndingAfter,
  freshCtx,
  jobByKey,
  rowCount,
  type SeededDocument,
  seedDocument,
  seedModelUsage,
  storedFiles,
} from "./lifecycle-fixtures.js";

let alice: TestUser;
let bob: TestUser;
let bobDoc: SeededDocument;
const usageIds: number[] = [];
const users: TestUser[] = [];

async function newUser(kind: "user" | "guest" = "user") {
  const user = await createTestUser(kind);
  users.push(user);
  return user;
}

async function ask(owner: TestUser, doc: SeededDocument, versionIndex = 0) {
  const version = doc.versions[versionIndex];
  if (!version) throw new Error("fixture");
  const saved = await saveAnswer({
    ownerId: owner.id,
    question: "A question",
    documentIds: [doc.documentId],
    result: answerCiting(doc, version, version.chunkIds.slice(0, 2)),
    runRecord: {},
  });
  if (!saved.ok) throw new Error("save failed");
  return saved;
}

/** Every row and object of one document, by table. */
async function documentFootprint(ownerId: string, doc: SeededDocument) {
  return {
    documents: await rowCount("documents", "id", doc.documentId),
    versions: await rowCount("document_versions", "document_id", doc.documentId),
    pages: await rowCount("pages", "document_id", doc.documentId),
    chunks: await rowCount("chunks", "document_id", doc.documentId),
    briefs: await rowCount("document_briefs", "document_id", doc.documentId),
    sources: await rowCount("message_sources", "document_id", doc.documentId),
    files: (await storedFiles(`${ownerId}/${doc.documentId}`)).length,
  };
}

async function usageMentions(documentId: string): Promise<number> {
  const { count, error } = await adminClient()
    .from("model_usage")
    .select("*", { count: "exact", head: true })
    .contains("document_ids", [documentId]);
  if (error) throw error;
  return count ?? 0;
}

async function receipt(id: string) {
  const { data, error } = await adminClient()
    .from("deletion_receipts")
    .select("owner_id, status, counts, completed_at")
    .eq("id", id)
    .single();
  if (error) throw error;
  return data;
}

async function startDocumentDeletion(owner: TestUser, documentId: string): Promise<string> {
  const { data, error } = await adminClient().rpc("start_document_deletion", {
    p_document_id: documentId,
    p_owner_id: owner.id,
  });
  if (error) throw error;
  return data as string;
}

beforeAll(async () => {
  alice = await newUser();
  bob = await newUser();
  bobDoc = await seedDocument(bob, { versions: 1, pages: 2, chunks: 3 });
  await ask(bob, bobDoc);
  usageIds.push(await seedModelUsage([bobDoc.documentId], "groq", null));
});

afterAll(async () => {
  if (usageIds.length) await adminClient().from("model_usage").delete().in("id", usageIds);
  for (const user of users) {
    await adminClient().from("jobs").delete().eq("owner_id", user.id);
    await deleteTestUser(user);
  }
});

/** Bob's data is the control: no purge of another owner may touch it. */
async function expectBobUntouched() {
  expect(await documentFootprint(bob.id, bobDoc)).toEqual({
    documents: 1,
    versions: 1,
    pages: 2,
    chunks: 3,
    briefs: 1,
    sources: 2,
    files: 1,
  });
  expect(await rowCount("messages", "owner_id", bob.id)).toBe(1);
  // His own row, and the row shared with Alice's purged document (seeded in "purge_document").
  expect(await usageMentions(bobDoc.documentId)).toBe(2);
  const { data } = await adminClient().auth.admin.getUserById(bob.id);
  expect(data.user?.id).toBe(bob.id);
}

describe("purge_document", () => {
  let doc: SeededDocument;
  let receiptId: string;
  let job: JobRow;
  let otherConversation: string;

  beforeAll(async () => {
    doc = await seedDocument(alice, { versions: 2, pages: 3, chunks: 4 });
    await ask(alice, doc, 1);
    await ask(alice, doc, 1);
    // An answer from the replaced version 1 is a saved answer that cited the document too.
    await ask(alice, doc, 0);
    usageIds.push(await seedModelUsage([doc.documentId], "openrouter", "OpenAI"));
    usageIds.push(
      await seedModelUsage([doc.documentId, bobDoc.documentId], "openrouter", "OpenAI"),
    );
    usageIds.push(await seedModelUsage([doc.documentId], "groq", null));
    // A conversation scoped to the document that has no answer from it.
    const other = await saveAnswer({
      ownerId: alice.id,
      question: "Unrelated",
      documentIds: [doc.documentId],
      result: { status: "failed" },
      runRecord: {},
    });
    if (!other.ok) throw new Error("save failed");
    otherConversation = other.conversationId;

    receiptId = await startDocumentDeletion(alice, doc.documentId);
    job = await jobByKey(`purge_document:${doc.documentId}`);
  });

  it("yields when the slice runs out mid-way and finishes on the next slice", async () => {
    expect(await purgeDocument(job, ctxEndingAfter(2))).toBe("yield");
    const partial = await documentFootprint(alice.id, doc);
    expect(partial.sources).toBe(0); // saved answers went first
    expect(partial.documents).toBe(1); // the document row goes last
    expect((await receipt(receiptId)).status).toBe("pending");

    expect(await purgeDocument(job, freshCtx())).toBe("done");
  });

  it("leaves no row or object of the document", async () => {
    expect(await documentFootprint(alice.id, doc)).toEqual({
      documents: 0,
      versions: 0,
      pages: 0,
      chunks: 0,
      briefs: 0,
      sources: 0,
      files: 0,
    });
    expect(await usageMentions(doc.documentId)).toBe(0);
    const { data: jobs } = await adminClient()
      .from("jobs")
      .select("id")
      .eq("document_id", doc.documentId);
    expect(jobs).toEqual([]); // a finished purge removes its own job row too: it named the document
    const { data: conversation } = await adminClient()
      .from("conversations")
      .select("document_ids")
      .eq("id", otherConversation)
      .single();
    expect(conversation?.document_ids).toEqual([]);
    expect(await rowCount("messages", "conversation_id", otherConversation)).toBe(1);
  });

  it("writes a complete receipt whose counts match what was removed", async () => {
    const r = await receipt(receiptId);
    expect(r.owner_id).toBe(alice.id);
    expect(r.status).toBe("complete");
    expect(r.completed_at).not.toBeNull();
    // Version 1 was superseded but its purge_version job never ran, so both files were present.
    expect(ReceiptCounts.parse(r.counts)).toEqual({
      files: 2,
      versions: 2,
      pages: 6,
      passages: 8,
      savedAnswers: 3,
      conversations: 0,
      recipients: [
        { provider: "groq", upstream: null },
        { provider: "openrouter", upstream: "OpenAI" },
      ],
    });
  });

  it("is a no-op when run again", async () => {
    const before = await receipt(receiptId);
    expect(await purgeDocument(job, freshCtx())).toBe("done");
    expect(await receipt(receiptId)).toEqual(before);
  });

  it("never touches the other account", async () => {
    await expectBobUntouched();
  });

  it("refuses to purge a document whose deletion was not started", async () => {
    const live = await seedDocument(alice, { versions: 1, pages: 1, chunks: 1 });
    const forged = { ...job, id: randomUUID(), document_id: live.documentId, cursor: {} };
    await expect(purgeDocument(forged, freshCtx())).rejects.toMatchObject({
      code: "document_not_deleting",
    });
    expect((await documentFootprint(alice.id, live)).chunks).toBe(1);
  });

  it("does not reach another owner's document through a forged job", async () => {
    const forged = { ...job, id: randomUUID(), document_id: bobDoc.documentId, cursor: {} };
    expect(await purgeDocument(forged, freshCtx())).toBe("done");
    await expectBobUntouched();
  });
});

describe("purge_version", () => {
  let doc: SeededDocument;

  beforeAll(async () => {
    doc = await seedDocument(alice, { versions: 2, pages: 2, chunks: 2 });
    await ask(alice, doc, 0);
  });

  it("removes the replaced version's file, pages, passages and brief, and keeps the row", async () => {
    const [v1, v2] = doc.versions;
    if (!v1 || !v2) throw new Error("fixture");
    const job = await jobByKey(`purge_version:${v1.id}`);
    expect(await purgeVersion(job, ctxEndingAfter(1))).toBe("yield");
    expect(await purgeVersion(job, freshCtx())).toBe("done");

    expect(await rowCount("pages", "version_id", v1.id)).toBe(0);
    expect(await rowCount("chunks", "version_id", v1.id)).toBe(0);
    expect(await rowCount("document_briefs", "version_id", v1.id)).toBe(0);
    const files = await storedFiles(`${alice.id}/${doc.documentId}`);
    expect(files).toEqual([v2.path]);
    const { data: row } = await adminClient()
      .from("document_versions")
      .select("status")
      .eq("id", v1.id)
      .single();
    expect(row?.status).toBe("purged");

    // The active version is intact, and the saved answer stays readable, labelled by the reader.
    expect(await rowCount("chunks", "version_id", v2.id)).toBe(2);
    expect(await rowCount("pages", "version_id", v2.id)).toBe(2);
    expect(await rowCount("message_sources", "version_id", v1.id)).toBe(2);

    expect(await purgeVersion(job, freshCtx())).toBe("done"); // no-op
  });

  it("never purges the active version", async () => {
    const v2 = doc.versions[1];
    if (!v2) throw new Error("fixture");
    const job = await jobByKey(`purge_version:${doc.versions[0]?.id}`);
    expect(await purgeVersion({ ...job, version_id: v2.id }, freshCtx())).toBe("done");
    expect(await rowCount("chunks", "version_id", v2.id)).toBe(2);
    expect(await storedFiles(`${alice.id}/${doc.documentId}`)).toEqual([v2.path]);
  });
});

describe("purge_account", () => {
  async function expectAccountGone(user: TestUser, docs: SeededDocument[]) {
    for (const doc of docs) {
      expect(await documentFootprint(user.id, doc)).toEqual({
        documents: 0,
        versions: 0,
        pages: 0,
        chunks: 0,
        briefs: 0,
        sources: 0,
        files: 0,
      });
      expect(await usageMentions(doc.documentId)).toBe(0);
    }
    expect(await rowCount("documents", "owner_id", user.id)).toBe(0);
    expect(await rowCount("conversations", "owner_id", user.id)).toBe(0);
    expect(await rowCount("messages", "owner_id", user.id)).toBe(0);
    const { count: receipts } = await adminClient()
      .from("deletion_receipts")
      .select("*", { count: "exact", head: true })
      .eq("owner_id", user.id);
    expect(receipts).toBe(0);
    const { count: profiles } = await adminClient()
      .from("profiles")
      .select("*", { count: "exact", head: true })
      .eq("id", user.id);
    expect(profiles).toBe(0);
    const { count: usage } = await adminClient()
      .from("usage_daily")
      .select("*", { count: "exact", head: true })
      .eq("owner_id", user.id);
    expect(usage).toBe(0);
    const { data: folders } = await adminClient().storage.from("documents").list(user.id);
    expect(folders ?? []).toEqual([]);
    const { data } = await adminClient().auth.admin.getUserById(user.id);
    expect(data.user).toBeNull();
  }

  it("deletes everything of a user who asked, across slices, then the auth user", async () => {
    const carol = await newUser();
    const docs = [
      await seedDocument(carol, { versions: 2, pages: 2, chunks: 2 }),
      await seedDocument(carol, { versions: 1, pages: 1, chunks: 1 }),
    ];
    await ask(carol, docs[0] as SeededDocument, 1);
    await ask(carol, docs[1] as SeededDocument);
    usageIds.push(await seedModelUsage([docs[0]?.documentId ?? ""], "gemini", null));
    await adminClient().rpc("consume_usage", {
      p_owner_id: carol.id,
      p_metric: "questions",
      p_amount: 1,
      p_limit: 30,
    });
    // An orphaned upload with no version row still goes. Storage accepts a file only under an
    // active document (migration 20261210020000), so the orphan is made by removing the row after.
    const orphanDocumentId = randomUUID();
    const orphanDoc = await adminClient()
      .from("documents")
      .insert({ id: orphanDocumentId, owner_id: carol.id, title: "Orphan" });
    expect(orphanDoc.error).toBeNull();
    const orphan = await adminClient()
      .storage.from("documents")
      .upload(`${carol.id}/${orphanDocumentId}/orphan.pdf`, new Uint8Array([37, 80, 68, 70]), {
        contentType: "application/pdf",
      });
    expect(orphan.error).toBeNull();
    const orphanGone = await adminClient().from("documents").delete().eq("id", orphanDocumentId);
    expect(orphanGone.error).toBeNull();

    const { data: receiptId, error } = await adminClient().rpc("start_account_deletion", {
      p_owner_id: carol.id,
    });
    expect(error).toBeNull();
    const job = await jobByKey(`purge_account:${carol.id}`);
    expect(job.cursor).toEqual({ receiptId });

    expect(await purgeAccount(job, ctxEndingAfter(3))).toBe("yield");
    const counts = ReceiptCounts.parse((await receipt(receiptId as string)).counts);
    expect(counts).toEqual({
      files: 4,
      versions: 3,
      pages: 5,
      passages: 5,
      savedAnswers: 2,
      conversations: 2,
      recipients: [{ provider: "gemini", upstream: null }],
    });

    expect(await purgeAccount(job, freshCtx())).toBe("done");
    await expectAccountGone(carol, docs);
    expect(await purgeAccount(job, freshCtx())).toBe("done"); // no-op once gone
    await expectBobUntouched();
  });

  it("expires a guest through the same purge (job queued by the cron, no receipt)", async () => {
    const guest = await newUser("guest");
    const doc = await seedDocument(guest, { versions: 1, pages: 1, chunks: 2 });
    await ask(guest, doc);
    // The cron queues only guests unused for seven days; purgeAccount checks it again.
    const stale = await adminClient()
      .from("profiles")
      .update({ last_seen_at: new Date(Date.now() - 8 * 86_400_000).toISOString() })
      .eq("id", guest.id);
    expect(stale.error).toBeNull();
    // What the sourcelens-expire-guests cron inserts.
    const { error } = await adminClient()
      .from("jobs")
      .insert({
        kind: "purge_account",
        owner_id: guest.id,
        cursor: {},
        idempotency_key: `purge_account:${guest.id}`,
      });
    expect(error).toBeNull();
    const job = await jobByKey(`purge_account:${guest.id}`);
    expect(await purgeAccount(job, ctxEndingAfter(2))).toBe("yield");
    expect(await purgeAccount(job, freshCtx())).toBe("done");
    await expectAccountGone(guest, [doc]);
    await expectBobUntouched();
  });

  it("never expires an account that is no longer a guest", async () => {
    const forged = {
      id: randomUUID(),
      kind: "purge_account",
      owner_id: bob.id,
      cursor: {},
    } as unknown as JobRow;
    expect(await purgeAccount(forged, freshCtx())).toBe("done");
    await expectBobUntouched();
  });
});
