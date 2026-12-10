// The brief job (brief/job.ts, docs/DECISIONS.md 7.5) against the local database with AI_MOCK=1
// and two accounts. The handler is called as the runner would call it, with the job row.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { briefHandler } from "../src/brief/job.js";
import { adminClient } from "../src/db/clients.js";
import { enqueueJob } from "../src/jobs/queue.js";
import type { JobRow } from "../src/jobs/types.js";
import {
  apiAs,
  createTestUser,
  deleteTestUser,
  type RunningApi,
  startApi,
  type TestUser,
} from "./helpers.js";
import { freshCtx, jobByKey, type SeededDocument, seedDocument } from "./lifecycle-fixtures.js";

let api: RunningApi;
let alice: TestUser;
let bob: TestUser;
let aliceDoc: SeededDocument;
let bobDoc: SeededDocument;

async function briefJob(
  key: string,
  ownerId: string,
  documentId: string,
  versionId: string,
): Promise<JobRow> {
  await enqueueJob({ kind: "brief", ownerId, documentId, versionId, idempotencyKey: key });
  return jobByKey(key);
}

async function briefRow(versionId: string) {
  const { data, error } = await adminClient()
    .from("document_briefs")
    .select("status, content, provider, model, owner_id")
    .eq("version_id", versionId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

beforeAll(async () => {
  api = await startApi();
  alice = await createTestUser("user");
  bob = await createTestUser("user");
  aliceDoc = await seedDocument(alice, { chunks: 4, title: "Alice lease" });
  bobDoc = await seedDocument(bob, { chunks: 2, title: "Bob report" });
});

afterAll(async () => {
  for (const user of [alice, bob]) {
    await adminClient().from("jobs").delete().eq("owner_id", user.id);
    await adminClient()
      .from("model_usage")
      .delete()
      .contains("document_ids", [user === alice ? aliceDoc.documentId : bobDoc.documentId]);
    await deleteTestUser(user);
  }
  await api.close();
});

describe("brief job", () => {
  it("writes a verified brief with citations resolved from the owner's passages", async () => {
    const v = aliceDoc.versions[0];
    if (!v) throw new Error("seed");
    const job = await briefJob(`brief:${v.id}`, alice.id, aliceDoc.documentId, v.id);
    expect(await briefHandler(job, freshCtx())).toBe("done");

    const row = await briefRow(v.id);
    expect(row?.status).toBe("ready");
    expect(row?.owner_id).toBe(alice.id);
    expect(row?.provider).toBe("openrouter");

    // Read back through the API: the stored content must fit the shared Brief schema.
    const res = await apiAs(api, alice.token)("GET", `/documents/${aliceDoc.documentId}`);
    expect(res.status).toBe(200);
    const brief = res.body.brief;
    expect(brief.status).toBe("ready");
    expect(brief.summary.length).toBeGreaterThan(0);
    expect(brief.keyFacts.length).toBeGreaterThan(0);
    const citation = brief.summary[0].citations[0];
    expect(citation.documentId).toBe(aliceDoc.documentId);
    expect(citation.versionId).toBe(v.id);
    expect(v.chunkIds).toContain(citation.chunkId);
    expect(citation.documentTitle).toBe("Alice lease");
    expect(citation.quote).toMatch(/^Seeded passage \d of version 1\.$/);
    expect(brief.provenance.writer.model).toBeTruthy();
    expect(brief.provenance.judge.model).toBeTruthy();
    expect(brief.provenance.writer.model).not.toBe(brief.provenance.judge.model);
  });

  it("never reads or writes another account's version (owner comes from the job)", async () => {
    const v = aliceDoc.versions[0];
    if (!v) throw new Error("seed");
    const before = await briefRow(v.id);
    // A job owned by Bob that names Alice's version: nothing of Alice's is touched.
    const job = await briefJob(`brief:cross:${v.id}`, bob.id, aliceDoc.documentId, v.id);
    expect(await briefHandler(job, freshCtx())).toBe("done");
    expect(await briefRow(v.id)).toEqual(before);
    // Bob cannot read Alice's document or its brief.
    const res = await apiAs(api, bob.token)("GET", `/documents/${aliceDoc.documentId}`);
    expect(res.status).toBe(404);
  });

  it("leaves a sample document's brief alone", async () => {
    const v = bobDoc.versions[0];
    if (!v) throw new Error("seed");
    await adminClient().from("documents").update({ is_sample: true }).eq("id", bobDoc.documentId);
    const before = await briefRow(v.id);
    const job = await briefJob(`brief:sample:${v.id}`, bob.id, bobDoc.documentId, v.id);
    expect(await briefHandler(job, freshCtx())).toBe("done");
    expect(await briefRow(v.id)).toEqual(before);
    await adminClient().from("documents").update({ is_sample: false }).eq("id", bobDoc.documentId);
  });

  it("writes nothing for a document being deleted", async () => {
    const v = bobDoc.versions[0];
    if (!v) throw new Error("seed");
    await adminClient()
      .from("documents")
      .update({ status: "deleting" })
      .eq("id", bobDoc.documentId);
    const before = await briefRow(v.id);
    const job = await briefJob(`brief:deleting:${v.id}`, bob.id, bobDoc.documentId, v.id);
    expect(await briefHandler(job, freshCtx())).toBe("done");
    expect(await briefRow(v.id)).toEqual(before);
  });

  it("yields when the slice has too little time left", async () => {
    const v = aliceDoc.versions[0];
    if (!v) throw new Error("seed");
    const job = await briefJob(`brief:late:${v.id}`, alice.id, aliceDoc.documentId, v.id);
    const ctx = { stopAt: Date.now() + 30_000, signal: new AbortController().signal };
    expect(await briefHandler(job, ctx)).toBe("yield");
  });
});
