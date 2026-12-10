import { randomUUID } from "node:crypto";
import { DeleteResponse, ErrorBody, Receipt, ReceiptList, Settings } from "@sourcelens/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient, userClient } from "../src/db/clients.js";
import {
  apiAs,
  createTestUser,
  deleteTestUser,
  type RunningApi,
  startApi,
  type TestUser,
} from "./helpers.js";

// DELETE /account (IMPLEMENTATION.md 9.3): typed confirmation, a fresh session check, then one
// transaction that hides every document, writes a pending receipt and queues purge_account.
// The purge itself is a job built separately; these tests stop at what the route guarantees.

const CONFIRM = { confirm: "delete my account" };

async function seedPublishedDocument(ownerId: string, title: string) {
  const { data, error } = await adminClient()
    .from("documents")
    .insert({ owner_id: ownerId, title })
    .select("id")
    .single();
  if (error) throw error;
  const versionId = randomUUID();
  const { error: vError } = await adminClient()
    .from("document_versions")
    .insert({
      id: versionId,
      document_id: data.id,
      owner_id: ownerId,
      version_no: 1,
      file_name: "v1.pdf",
      object_path: `${ownerId}/${data.id}/${versionId}.pdf`,
      byte_size: 1000,
      status: "processing",
    });
  if (vError) throw vError;
  const { data: outcome, error: pError } = await adminClient().rpc("publish_version", {
    p_version_id: versionId,
  });
  if (pError) throw pError;
  expect(outcome).toBe("published");
  return data.id;
}

/** Documents the owner can see through row-level security, as every read route does. */
async function visibleDocuments(user: TestUser) {
  const { data, error } = await userClient(user.token).from("documents").select("id");
  if (error) throw error;
  return data.map((d) => d.id);
}

async function accountJobs(ownerId: string) {
  const { data, error } = await adminClient()
    .from("jobs")
    .select("kind, state, cursor")
    .eq("owner_id", ownerId)
    .eq("kind", "purge_account");
  if (error) throw error;
  return data;
}

async function accountReceipts(ownerId: string) {
  const { data, error } = await adminClient()
    .from("deletion_receipts")
    .select("id, kind, status")
    .eq("owner_id", ownerId)
    .eq("kind", "account");
  if (error) throw error;
  return data;
}

describe("account deletion", () => {
  let api: RunningApi;
  let a: TestUser;
  let b: TestUser;
  let signedOut: TestUser;
  let callA: ReturnType<typeof apiAs>;
  let callB: ReturnType<typeof apiAs>;
  let aDocs: string[];
  let bDocs: string[];
  let receiptId: string;

  beforeAll(async () => {
    api = await startApi();
    [a, b, signedOut] = await Promise.all([
      createTestUser("user"),
      createTestUser("user"),
      createTestUser("user"),
    ]);
    callA = apiAs(api, a.token);
    callB = apiAs(api, b.token);
    aDocs = [
      await seedPublishedDocument(a.id, "Supplier agreement"),
      await seedPublishedDocument(a.id, "Price list"),
    ];
    bDocs = [await seedPublishedDocument(b.id, "Handbook")];
    await seedPublishedDocument(signedOut.id, "Notes");
  });

  afterAll(async () => {
    for (const user of [a, b, signedOut]) {
      if (!user) continue;
      // Jobs have no foreign key to the account, so they are removed here.
      await adminClient().from("jobs").delete().eq("owner_id", user.id);
      await deleteTestUser(user);
    }
    await api?.close();
  });

  it("refuses without the typed confirmation, and starts nothing", async () => {
    const bodies = [undefined, {}, { confirm: "delete" }, { confirm: "DELETE MY ACCOUNT" }];
    for (const body of bodies) {
      const res = await callA("DELETE", "/account", body);
      expect(res.status).toBe(400);
      expect(ErrorBody.parse(res.body).error.code).toBe("invalid_input");
    }
    expect((await visibleDocuments(a)).sort()).toEqual([...aDocs].sort());
    expect(await accountJobs(a.id)).toEqual([]);
    expect(await accountReceipts(a.id)).toEqual([]);
  });

  it("refuses a session that was signed out, which only the Auth server can see", async () => {
    const { error } = await adminClient().auth.admin.signOut(signedOut.token, "global");
    expect(error).toBeNull();
    // The token still has a valid signature and has not expired, but the session is gone.
    const check = await adminClient().auth.getUser(signedOut.token);
    expect(check.error).not.toBeNull();

    const callSignedOut = apiAs(api, signedOut.token);
    const res = await callSignedOut("DELETE", "/account", CONFIRM);
    expect(res.status).toBe(401);
    expect(ErrorBody.parse(res.body).error.code).toBe("unauthorized");

    // Local verification (asymmetric signing keys, the local stack's default) still accepts the
    // token on an ordinary route, so the refusal above came from the route's fresh check.
    const ordinary = await callSignedOut("GET", "/settings");
    expect(ordinary.status).toBe(200);
    Settings.parse(ordinary.body);

    const { data: docs } = await adminClient()
      .from("documents")
      .select("status")
      .eq("owner_id", signedOut.id);
    expect(docs?.map((d) => d.status)).toEqual(["active"]);
    expect(await accountJobs(signedOut.id)).toEqual([]);
    expect(await accountReceipts(signedOut.id)).toEqual([]);
  });

  it("starts the deletion: 202 with a receipt, documents hidden at once, purge queued", async () => {
    const res = await callA("DELETE", "/account", CONFIRM);
    expect(res.status).toBe(202);
    receiptId = DeleteResponse.parse(res.body).receiptId;

    // The receipt is pending, with no counts yet.
    const receipt = await callA("GET", `/receipts/${receiptId}`);
    expect(receipt.status).toBe(200);
    expect(Receipt.parse(receipt.body)).toMatchObject({
      id: receiptId,
      kind: "account",
      status: "pending",
      completedAt: null,
      counts: null,
    });

    // Every document is hidden from the owner at once and marked for the purge.
    expect(await visibleDocuments(a)).toEqual([]);
    const { data: docs, error } = await adminClient()
      .from("documents")
      .select("id, status, active_version_id")
      .eq("owner_id", a.id);
    if (error) throw error;
    expect(docs.map((d) => d.id).sort()).toEqual([...aDocs].sort());
    for (const doc of docs)
      expect(doc).toMatchObject({ status: "deleting", active_version_id: null });

    // One purge_account job carries the receipt.
    const jobs = await accountJobs(a.id);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.cursor).toMatchObject({ receiptId });
    expect(["queued", "running", "done"]).toContain(jobs[0]?.state);
  });

  it("returns the same receipt while the purge is pending", async () => {
    const res = await callA("DELETE", "/account", CONFIRM);
    expect(res.status).toBe(202);
    expect(DeleteResponse.parse(res.body).receiptId).toBe(receiptId);
    expect(await accountReceipts(a.id)).toHaveLength(1);
    expect(await accountJobs(a.id)).toHaveLength(1);
  });

  it("leaves the other account untouched", async () => {
    expect(await visibleDocuments(b)).toEqual(bDocs);
    expect(await accountJobs(b.id)).toEqual([]);

    const receipts = await callB("GET", "/receipts");
    expect(receipts.status).toBe(200);
    expect(ReceiptList.parse(receipts.body).receipts).toEqual([]);

    const foreign = await callB("GET", `/receipts/${receiptId}`);
    expect(foreign.status).toBe(404);
    expect(ErrorBody.parse(foreign.body).error.code).toBe("not_found");

    const settings = await callB("GET", "/settings");
    expect(settings.status).toBe(200);
    Settings.parse(settings.body);
  });
});
