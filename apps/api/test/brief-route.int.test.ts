// POST /documents/:id/brief (DECISIONS.md 9.1, cuttable), with two accounts. Runs with AI_MOCK=1,
// where paid mode is "full"; the 503 budget_reached branch is not reachable here.
import { randomUUID } from "node:crypto";
import { ErrorBody } from "@sourcelens/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient } from "../src/db/clients.js";
import {
  apiAs,
  createTestUser,
  deleteTestUser,
  type RunningApi,
  startApi,
  type TestUser,
} from "./helpers.js";

// The route enqueues a job; it never asks a runner on API_PUBLIC_URL to start.
const savedRunnerSecret = process.env.JOB_RUNNER_SECRET;
process.env.JOB_RUNNER_SECRET = "";

/** A published document of the owner, with its active version's brief in the given status. */
async function seedPublished(ownerId: string, briefStatus: string | null) {
  const db = adminClient();
  const documentId = randomUUID();
  const versionId = randomUUID();
  const { error } = await db
    .from("documents")
    .insert({ id: documentId, owner_id: ownerId, title: "Handbook" });
  if (error) throw error;
  const { error: vError } = await db.from("document_versions").insert({
    id: versionId,
    document_id: documentId,
    owner_id: ownerId,
    version_no: 1,
    file_name: "handbook.pdf",
    object_path: `${ownerId}/${documentId}/${versionId}.pdf`,
    byte_size: 1000,
    status: "ready",
  });
  if (vError) throw vError;
  const { error: pError } = await db
    .from("documents")
    .update({ active_version_id: versionId })
    .eq("id", documentId)
    .eq("owner_id", ownerId);
  if (pError) throw pError;
  if (briefStatus) {
    const { error: bError } = await db.from("document_briefs").insert({
      version_id: versionId,
      document_id: documentId,
      owner_id: ownerId,
      status: briefStatus,
      content: { reason: "budget", flags: [] },
    });
    if (bError) throw bError;
  }
  return { documentId, versionId };
}

async function briefStatus(versionId: string) {
  const { data } = await adminClient()
    .from("document_briefs")
    .select("status")
    .eq("version_id", versionId)
    .maybeSingle();
  return data?.status ?? null;
}

async function briefJobs(ownerId: string) {
  const { data } = await adminClient()
    .from("jobs")
    .select("kind, version_id")
    .eq("owner_id", ownerId)
    .eq("kind", "brief");
  return data ?? [];
}

describe("POST /documents/:id/brief", () => {
  let api: RunningApi;
  let a: TestUser;
  let b: TestUser;

  beforeAll(async () => {
    api = await startApi();
    [a, b] = await Promise.all([createTestUser("user"), createTestUser("user")]);
  });

  afterAll(async () => {
    for (const user of [a, b]) {
      if (!user) continue;
      await adminClient().from("jobs").delete().eq("owner_id", user.id);
      await deleteTestUser(user);
    }
    await api?.close();
    process.env.JOB_RUNNER_SECRET = savedRunnerSecret;
  });

  it("re-enqueues a skipped brief once, for its owner only", async () => {
    const doc = await seedPublished(a.id, "skipped");
    const path = `/documents/${doc.documentId}/brief`;

    // Another account: 404, and nothing changes.
    const asB = await apiAs(api, b.token)("POST", path);
    expect(asB.status).toBe(404);
    expect(ErrorBody.parse(asB.body).error.code).toBe("not_found");
    expect(await briefStatus(doc.versionId)).toBe("skipped");
    expect(await briefJobs(b.id)).toEqual([]);

    const first = await apiAs(api, a.token)("POST", path);
    expect(first.status).toBe(202);
    expect(await briefStatus(doc.versionId)).toBe("pending");
    expect(await briefJobs(a.id)).toEqual([{ kind: "brief", version_id: doc.versionId }]);

    // A second request while it is pending: 409, no second job.
    const second = await apiAs(api, a.token)("POST", path);
    expect(second.status).toBe(409);
    expect(await briefJobs(a.id)).toHaveLength(1);
  });

  it("re-enqueues a failed brief, and refuses a ready one or a document without a brief", async () => {
    const failed = await seedPublished(b.id, "failed");
    const ready = await seedPublished(b.id, "ready");
    const none = await seedPublished(b.id, null);
    const call = apiAs(api, b.token);
    expect((await call("POST", `/documents/${failed.documentId}/brief`)).status).toBe(202);
    expect((await call("POST", `/documents/${ready.documentId}/brief`)).status).toBe(409);
    expect((await call("POST", `/documents/${none.documentId}/brief`)).status).toBe(409);
    expect(await briefStatus(ready.versionId)).toBe("ready");
  });

  it("answers 404 for a malformed or unknown id and 401 without a token", async () => {
    const call = apiAs(api, a.token);
    expect((await call("POST", "/documents/not-a-uuid/brief")).status).toBe(404);
    expect((await call("POST", `/documents/${randomUUID()}/brief`)).status).toBe(404);
    expect((await apiAs(api)("POST", `/documents/${randomUUID()}/brief`)).status).toBe(401);
  });
});
