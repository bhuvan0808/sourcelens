// Version lifecycle: replacing, identical uploads, cancelling, rejected uploads and deleting a
// document (IMPLEMENTATION.md sections 9.1, 9.2 and 9.4). Each case also runs against a second
// account where it can reach the first account's data.
import { createHash } from "node:crypto";
import {
  CompleteUploadResponse,
  CreateUploadResponse,
  DeleteResponse,
  DocumentDetail,
  DocumentList,
  ErrorBody,
  PLAN_LIMITS,
} from "@sourcelens/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient } from "../src/db/clients.js";
import {
  apiAs,
  createTestUser,
  deleteTestUser,
  minimalPdf,
  putSignedUpload,
  type RunningApi,
  startApi,
  type TestUser,
} from "./helpers.js";

// These tests check the queue rows; they never ask a job runner on API_PUBLIC_URL to start.
const savedRunnerSecret = process.env.JOB_RUNNER_SECRET;
process.env.JOB_RUNNER_SECRET = "";

type Call = ReturnType<typeof apiAs>;

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

async function createUpload(
  call: Call,
  fileName: string,
  byteSize: number,
  path = "/documents",
): Promise<CreateUploadResponse> {
  const res = await call("POST", path, { fileName, byteSize, contentType: "application/pdf" });
  expect(res.status).toBe(201);
  return CreateUploadResponse.parse(res.body);
}

function complete(call: Call, created: CreateUploadResponse) {
  return call("POST", `/documents/${created.documentId}/versions/${created.versionId}/complete`);
}

function expectError(res: { status: number; body: unknown }, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(ErrorBody.parse(res.body).error.code).toBe(code);
}

/** Confirms an upload and checks the shared response: queued for indexing. */
async function expectQueued(call: Call, created: CreateUploadResponse) {
  const res = await complete(call, created);
  expect(res.status).toBe(200);
  expect(CompleteUploadResponse.parse(res.body).outcome).toBe("queued");
}

async function versionRow(id: string) {
  const { data } = await adminClient()
    .from("document_versions")
    .select("status, error_code, sha256")
    .eq("id", id)
    .maybeSingle();
  return data;
}

async function fileExists(path: string): Promise<boolean> {
  const { error } = await adminClient().storage.from("documents").info(path);
  return error === null;
}

/** Uploads bytes as a new document, confirms it and publishes it (the ingest job's last step). */
async function publishedDocument(call: Call, fileName: string, bytes: Uint8Array) {
  const created = await createUpload(call, fileName, bytes.byteLength);
  await putSignedUpload(created.upload, bytes);
  await expectQueued(call, created);
  const { data } = await adminClient().rpc("publish_version", { p_version_id: created.versionId });
  expect(data).toBe("published");
  return created;
}

/** Jobs and rate-limit counters have no foreign key to the user, so they are removed here. */
async function cleanUp(users: TestUser[]) {
  for (const user of users) {
    await adminClient().from("jobs").delete().eq("owner_id", user.id);
    await adminClient().from("rate_limits").delete().like("bucket", `%:${user.id}`);
    await deleteTestUser(user);
  }
}

let api: RunningApi;
let alice: TestUser;
let bob: TestUser;
let guest: TestUser;
let asAlice: Call;
let asBob: Call;
let asGuest: Call;

beforeAll(async () => {
  api = await startApi();
  alice = await createTestUser("user");
  bob = await createTestUser("user");
  guest = await createTestUser("guest");
  asAlice = apiAs(api, alice.token);
  asBob = apiAs(api, bob.token);
  asGuest = apiAs(api, guest.token);
});

afterAll(async () => {
  await cleanUp([alice, bob, guest]);
  await api.close();
  process.env.JOB_RUNNER_SECRET = savedRunnerSecret;
});

describe("replacing a document", () => {
  const v1Bytes = minimalPdf(["Price list, version one.", "Widget: 10 EUR."]);
  const v2Bytes = minimalPdf(["Price list, version two.", "Widget: 12 EUR."]);
  let v1: CreateUploadResponse;
  let replacement: CreateUploadResponse;

  beforeAll(async () => {
    v1 = await publishedDocument(asAlice, "Price list.pdf", v1Bytes);
  });

  it("starts a replacement as version 2 and refuses a second one in flight (409)", async () => {
    replacement = await createUpload(
      asAlice,
      "Price list.pdf",
      v1Bytes.byteLength,
      `/documents/${v1.documentId}/versions`,
    );
    expect(replacement.documentId).toBe(v1.documentId);
    expect(replacement.versionNo).toBe(2);
    expect(replacement.upload.path).toBe(
      `${alice.id}/${v1.documentId}/${replacement.versionId}.pdf`,
    );

    const second = await asAlice("POST", `/documents/${v1.documentId}/versions`, {
      fileName: "Price list (2).pdf",
      byteSize: 1000,
      contentType: "application/pdf",
    });
    expectError(second, 409, "conflict");
  });

  it("reports identical bytes as identical, returns the active version and drops the new one", async () => {
    await putSignedUpload(replacement.upload, v1Bytes);
    const res = await complete(asAlice, replacement);
    expect(res.status).toBe(200);
    const body = CompleteUploadResponse.parse(res.body);
    expect(body.outcome).toBe("identical");
    expect(body.version).toMatchObject({ id: v1.versionId, versionNo: 1, status: "ready" });

    expect(await versionRow(replacement.versionId)).toBeNull();
    expect(await fileExists(replacement.upload.path)).toBe(false);
    const { data: jobs } = await adminClient()
      .from("jobs")
      .select("id")
      .eq("version_id", replacement.versionId);
    expect(jobs).toEqual([]);
  });

  it("queues different bytes and lists them as pending next to the active version", async () => {
    replacement = await createUpload(
      asAlice,
      "Price list v2.pdf",
      v2Bytes.byteLength,
      `/documents/${v1.documentId}/versions`,
    );
    expect(replacement.versionNo).toBe(2);
    await putSignedUpload(replacement.upload, v2Bytes);
    const body = CompleteUploadResponse.parse((await complete(asAlice, replacement)).body);
    expect(body.outcome).toBe("queued");
    expect(body.version).toMatchObject({
      id: replacement.versionId,
      versionNo: 2,
      status: "queued",
    });
    expect((await versionRow(replacement.versionId))?.sha256).toBe(sha256(v2Bytes));

    const list = DocumentList.parse((await asAlice("GET", "/documents")).body);
    const summary = list.documents.find((d) => d.id === v1.documentId);
    expect(summary?.activeVersion?.id).toBe(v1.versionId);
    expect(summary?.pendingVersion).toMatchObject({ id: replacement.versionId, status: "queued" });

    const detail = DocumentDetail.parse((await asAlice("GET", `/documents/${v1.documentId}`)).body);
    expect(detail.versions.map((v) => v.versionNo)).toEqual([2, 1]);
  });

  it("does not let a second account cancel the replacement (404)", async () => {
    const res = await asBob(
      "DELETE",
      `/documents/${v1.documentId}/versions/${replacement.versionId}`,
    );
    expectError(res, 404, "not_found");
    expect((await versionRow(replacement.versionId))?.status).toBe("queued");
  });

  it("refuses to cancel the active version (409)", async () => {
    const res = await asAlice("DELETE", `/documents/${v1.documentId}/versions/${v1.versionId}`);
    expectError(res, 409, "conflict");
    expect((await versionRow(v1.versionId))?.status).toBe("ready");
  });

  it("cancels the replacement in flight: job cancelled, row and file gone", async () => {
    const res = await asAlice(
      "DELETE",
      `/documents/${v1.documentId}/versions/${replacement.versionId}`,
    );
    expect(res.status).toBe(204);
    expect(res.body).toBeUndefined();
    expect(await versionRow(replacement.versionId)).toBeNull();
    expect(await fileExists(replacement.upload.path)).toBe(false);
    const { data: jobs } = await adminClient()
      .from("jobs")
      .select("kind, state")
      .eq("version_id", replacement.versionId);
    expect(jobs).toEqual([{ kind: "ingest", state: "cancelled" }]);

    const detail = DocumentDetail.parse((await asAlice("GET", `/documents/${v1.documentId}`)).body);
    expect(detail.activeVersion?.id).toBe(v1.versionId);
    expect(detail.pendingVersion).toBeNull();
    expect(detail.versions.map((v) => v.id)).toEqual([v1.versionId]);
    expect(await fileExists(v1.upload.path)).toBe(true);
  });

  it("refuses to replace a built-in sample document (409)", async () => {
    const sample = await publishedDocument(asAlice, "Sample.pdf", minimalPdf(["A sample."]));
    await adminClient()
      .from("documents")
      .update({ is_sample: true })
      .eq("id", sample.documentId)
      .eq("owner_id", alice.id);
    const res = await asAlice("POST", `/documents/${sample.documentId}/versions`, {
      fileName: "Private.pdf",
      byteSize: 1000,
      contentType: "application/pdf",
    });
    expectError(res, 409, "conflict");
  });
});

describe("rejected uploads", () => {
  it("marks non-PDF bytes failed (not_pdf), answers 415 and removes the file", async () => {
    const bytes = new TextEncoder().encode("Plain text pretending to be a PDF.\n");
    const created = await createUpload(asAlice, "notes.pdf", bytes.byteLength);
    await putSignedUpload(created.upload, bytes);

    expectError(await complete(asAlice, created), 415, "unsupported_type");
    expect(await versionRow(created.versionId)).toMatchObject({
      status: "failed",
      error_code: "not_pdf",
    });
    expect(await fileExists(created.upload.path)).toBe(false);
    const { data: jobs } = await adminClient()
      .from("jobs")
      .select("id")
      .eq("version_id", created.versionId);
    expect(jobs).toEqual([]);

    const list = DocumentList.parse((await asAlice("GET", "/documents")).body);
    const summary = list.documents.find((d) => d.id === created.documentId);
    expect(summary?.activeVersion).toBeNull();
    expect(summary?.pendingVersion).toMatchObject({ status: "failed", errorCode: "not_pdf" });

    // A failed upload can be cleared away.
    const cancel = await asAlice(
      "DELETE",
      `/documents/${created.documentId}/versions/${created.versionId}`,
    );
    expect(cancel.status).toBe(204);
    expect(cancel.body).toBeUndefined();
    expect(await versionRow(created.versionId)).toBeNull();
  });

  it("marks a file of another size than announced failed (upload_mismatch, 400)", async () => {
    const bytes = minimalPdf(["Short file."]);
    const created = await createUpload(asAlice, "short.pdf", bytes.byteLength * 2);
    await putSignedUpload(created.upload, bytes);

    expectError(await complete(asAlice, created), 400, "invalid_input");
    expect(await versionRow(created.versionId)).toMatchObject({
      status: "failed",
      error_code: "upload_mismatch",
    });
    expect(await fileExists(created.upload.path)).toBe(false);
  });

  it("answers 409 when the file has not been uploaded yet, and leaves the version uploading", async () => {
    const created = await createUpload(asAlice, "later.pdf", 1000);
    const res = await complete(asAlice, created);
    expectError(res, 409, "conflict");
    expect(ErrorBody.parse(res.body).error.retryable).toBe(true);
    expect((await versionRow(created.versionId))?.status).toBe("uploading");
  });

  it("marks a stored file over the plan's size limit failed (too_large, 413)", async () => {
    const limit = PLAN_LIMITS.guest.maxFileBytes; // 20,000,000 bytes (DECISIONS.md 7.4)
    const created = await createUpload(asGuest, "big.pdf", limit);
    const bytes = new Uint8Array(limit + 1);
    bytes.set(new TextEncoder().encode("%PDF-1.4\n"));
    await putSignedUpload(created.upload, bytes);

    expectError(await complete(asGuest, created), 413, "too_large");
    expect(await versionRow(created.versionId)).toMatchObject({
      status: "failed",
      error_code: "too_large",
    });
    expect(await fileExists(created.upload.path)).toBe(false);
  });
});

describe("deleting a document", () => {
  let doc: CreateUploadResponse;
  let receiptId: string;

  beforeAll(async () => {
    const bytes = minimalPdf(["Confidential memo."]);
    doc = await createUpload(asAlice, "Memo.pdf", bytes.byteLength);
    await putSignedUpload(doc.upload, bytes);
    await expectQueued(asAlice, doc);
  });

  it("does not let a second account delete it (404)", async () => {
    expectError(await asBob("DELETE", `/documents/${doc.documentId}`), 404, "not_found");
    const { data } = await adminClient()
      .from("documents")
      .select("status")
      .eq("id", doc.documentId)
      .single();
    expect(data?.status).toBe("active");
  });

  it("answers 202 with a pending receipt, enqueues the purge and cancels indexing", async () => {
    const res = await asAlice("DELETE", `/documents/${doc.documentId}`);
    expect(res.status).toBe(202);
    receiptId = DeleteResponse.parse(res.body).receiptId;

    const { data: receipt } = await adminClient()
      .from("deletion_receipts")
      .select("owner_id, kind, status")
      .eq("id", receiptId)
      .single();
    expect(receipt).toEqual({ owner_id: alice.id, kind: "document", status: "pending" });

    const { data: jobs } = await adminClient()
      .from("jobs")
      .select("kind, state, cursor")
      .eq("document_id", doc.documentId)
      .order("created_at");
    expect(jobs).toEqual([
      { kind: "ingest", state: "cancelled", cursor: {} },
      { kind: "purge_document", state: "queued", cursor: { receiptId } },
    ]);
  });

  it("is gone from the list, the detail and the file route at once", async () => {
    const list = DocumentList.parse((await asAlice("GET", "/documents")).body);
    expect(list.documents.map((d) => d.id)).not.toContain(doc.documentId);
    const base = `/documents/${doc.documentId}`;
    expectError(await asAlice("GET", base), 404, "not_found");
    expectError(await asAlice("GET", `${base}/file`), 404, "not_found");
    expectError(
      await asAlice("POST", `${base}/versions`, {
        fileName: "Again.pdf",
        byteSize: 1000,
        contentType: "application/pdf",
      }),
      404,
      "not_found",
    );
    expectError(await asAlice("DELETE", `${base}/versions/${doc.versionId}`), 404, "not_found");
  });

  it("returns the same receipt when asked again", async () => {
    const res = await asAlice("DELETE", `/documents/${doc.documentId}`);
    expect(res.status).toBe(202);
    expect(DeleteResponse.parse(res.body).receiptId).toBe(receiptId);
  });
});
