// Documents: create, upload, confirm, list, detail and file URL, and what a second account can
// reach of the first account's document (nothing: 404 everywhere, empty lists, no direct access).
import { createHash, randomUUID } from "node:crypto";
import {
  CompleteUploadResponse,
  CreateUploadResponse,
  DeleteResponse,
  DocumentDetail,
  DocumentList,
  ErrorBody,
  FileUrl,
} from "@sourcelens/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import { adminClient, userClient } from "../src/db/clients.js";
import {
  type ApiResponse,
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

async function createUpload(call: Call, fileName: string, bytes: Uint8Array, path = "/documents") {
  const res = await call("POST", path, {
    fileName,
    byteSize: bytes.byteLength,
    contentType: "application/pdf",
  });
  expect(res.status).toBe(201);
  return CreateUploadResponse.parse(res.body);
}

function expectError(res: { status: number; body: unknown }, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(ErrorBody.parse(res.body).error.code).toBe(code);
}

/** Checks the status and parses the body with the shared schema. */
async function expectBody<T extends z.ZodType>(
  pending: Promise<ApiResponse>,
  status: number,
  schema: T,
): Promise<z.output<T>> {
  const res = await pending;
  expect(res.status).toBe(status);
  return schema.parse(res.body);
}

/** Jobs and rate-limit counters have no foreign key to the user, so they are removed here. */
async function cleanUp(users: TestUser[]) {
  for (const user of users) {
    await adminClient().from("jobs").delete().eq("owner_id", user.id);
    await adminClient().from("rate_limits").delete().like("bucket", `%:${user.id}`);
    await deleteTestUser(user);
  }
}

describe("documents: upload, confirm and read", () => {
  let api: RunningApi;
  let alice: TestUser;
  let bob: TestUser;
  let asAlice: Call;
  let asBob: Call;
  let doc: CreateUploadResponse;
  const bytes = minimalPdf(["Supplier agreement.", "Clause 14.2: payment within 30 days."]);

  beforeAll(async () => {
    api = await startApi();
    alice = await createTestUser("user");
    bob = await createTestUser("user");
    asAlice = apiAs(api, alice.token);
    asBob = apiAs(api, bob.token);
  });

  afterAll(async () => {
    await cleanUp([alice, bob]);
    await api.close();
    process.env.JOB_RUNNER_SECRET = savedRunnerSecret;
  });

  it("creates the document and version 1 with a signed upload URL into the owner's folder", async () => {
    doc = await createUpload(asAlice, "Supplier Agreement.pdf", bytes);
    expect(doc.versionNo).toBe(1);
    expect(doc.upload.bucket).toBe("documents");
    expect(doc.upload.path).toBe(`${alice.id}/${doc.documentId}/${doc.versionId}.pdf`);

    const { data: row } = await adminClient()
      .from("documents")
      .select("title, owner_id, is_sample, status, active_version_id")
      .eq("id", doc.documentId)
      .single();
    expect(row).toEqual({
      title: "Supplier Agreement",
      owner_id: alice.id,
      is_sample: false,
      status: "active",
      active_version_id: null,
    });
    const { data: version } = await adminClient()
      .from("document_versions")
      .select("status, version_no, owner_id, object_path, byte_size")
      .eq("id", doc.versionId)
      .single();
    expect(version).toEqual({
      status: "uploading",
      version_no: 1,
      owner_id: alice.id,
      object_path: doc.upload.path,
      byte_size: bytes.byteLength,
    });
  });

  it("uses the title from the request when there is one", async () => {
    const res = await asAlice("POST", "/documents", {
      fileName: "scan_0042.pdf",
      title: "  Lease for the Pune office  ",
      byteSize: 1000,
      contentType: "application/pdf",
    });
    expect(res.status).toBe(201);
    const created = CreateUploadResponse.parse(res.body);
    const { data } = await adminClient()
      .from("documents")
      .select("title")
      .eq("id", created.documentId)
      .single();
    expect(data?.title).toBe("Lease for the Pune office");
    // Not needed for the rest of the file.
    await expectBody(asAlice("DELETE", `/documents/${created.documentId}`), 202, DeleteResponse);
  });

  it("confirms the upload: version queued with its hash, and an ingest job enqueued", async () => {
    await putSignedUpload(doc.upload, bytes);
    const res = await asAlice(
      "POST",
      `/documents/${doc.documentId}/versions/${doc.versionId}/complete`,
    );
    expect(res.status).toBe(200);
    const body = CompleteUploadResponse.parse(res.body);
    expect(body.outcome).toBe("queued");
    expect(body.version).toMatchObject({
      id: doc.versionId,
      versionNo: 1,
      status: "queued",
      fileName: "Supplier Agreement.pdf",
      byteSize: bytes.byteLength,
      publishedAt: null,
      errorCode: null,
    });

    const { data: version } = await adminClient()
      .from("document_versions")
      .select("status, sha256")
      .eq("id", doc.versionId)
      .single();
    expect(version).toEqual({ status: "queued", sha256: sha256(bytes) });

    const { data: jobs } = await adminClient()
      .from("jobs")
      .select("kind, state, owner_id, document_id, idempotency_key")
      .eq("version_id", doc.versionId);
    expect(jobs).toEqual([
      {
        kind: "ingest",
        state: "queued",
        owner_id: alice.id,
        document_id: doc.documentId,
        idempotency_key: `ingest:${doc.versionId}`,
      },
    ]);
  });

  it("refuses to confirm the same upload twice (409)", async () => {
    const res = await asAlice(
      "POST",
      `/documents/${doc.documentId}/versions/${doc.versionId}/complete`,
    );
    expectError(res, 409, "conflict");
  });

  it("lists the document newest first with its pending version (shared schema)", async () => {
    const newer = await createUpload(asAlice, "Newer.pdf", minimalPdf(["Newer document."]));
    const res = await asAlice("GET", "/documents");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const list = DocumentList.parse(res.body);
    const ids = list.documents.map((d) => d.id);
    expect(ids.indexOf(newer.documentId)).toBeLessThan(ids.indexOf(doc.documentId));

    const found = list.documents.find((d) => d.id === doc.documentId);
    expect(found).toMatchObject({
      title: "Supplier Agreement",
      status: "active",
      isSample: false,
      activeVersion: null,
    });
    expect(found?.pendingVersion).toMatchObject({ id: doc.versionId, status: "queued" });
    await expectBody(asAlice("DELETE", `/documents/${newer.documentId}`), 202, DeleteResponse);
  });

  it("returns the detail with every version and no brief yet (shared schema)", async () => {
    const res = await asAlice("GET", `/documents/${doc.documentId}`);
    expect(res.status).toBe(200);
    const detail = DocumentDetail.parse(res.body);
    expect(detail.id).toBe(doc.documentId);
    expect(detail.versions.map((v) => v.id)).toEqual([doc.versionId]);
    expect(detail.activeVersion).toBeNull();
    expect(detail.pendingVersion?.id).toBe(doc.versionId);
    expect(detail.brief).toBeNull();
  });

  it("has no file URL before a version is published (404)", async () => {
    expectError(await asAlice("GET", `/documents/${doc.documentId}/file`), 404, "not_found");
  });

  it("serves a 300-second signed URL for the active version once it is published", async () => {
    // Stand-in for the ingest job's last step.
    const { data: outcome } = await adminClient().rpc("publish_version", {
      p_version_id: doc.versionId,
    });
    expect(outcome).toBe("published");

    const before = Date.now();
    const res = await asAlice("GET", `/documents/${doc.documentId}/file`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const file = FileUrl.parse(res.body);
    expect(file.versionId).toBe(doc.versionId);
    const lifetime = Date.parse(file.expiresAt) - before;
    expect(lifetime).toBeGreaterThan(290_000);
    expect(lifetime).toBeLessThanOrEqual(301_000);

    const download = await fetch(file.url);
    expect(download.status).toBe(200);
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(bytes);
  });

  it("shows the published version as active, and the brief of the active version", async () => {
    const citation = {
      n: 1,
      documentId: doc.documentId,
      versionId: doc.versionId,
      versionNo: 1,
      documentTitle: "Supplier Agreement",
      chunkId: randomUUID(),
      page: 1,
      quote: "payment within 30 days",
      start: 0,
      end: 22,
      matchKind: "exact" as const,
      rects: [{ page: 1, x: 10, y: 10, w: 40, h: 2 }],
    };
    const provenance = {
      writer: { provider: "openrouter" as const, model: "example/model" },
      judge: { provider: "openrouter" as const, model: "example/judge" },
      tier: "primary" as const,
      privacy: "zdr" as const,
    };
    const { error } = await adminClient()
      .from("document_briefs")
      .insert({
        version_id: doc.versionId,
        document_id: doc.documentId,
        owner_id: alice.id,
        status: "ready",
        content: {
          summary: [{ text: "Payment is due within 30 days.", citations: [citation] }],
          keyFacts: [{ text: "Malformed entry without citations" }],
          suggestedQuestions: ["When is payment due?"],
          flags: [],
          provenance,
        },
        provider: "openrouter",
        model: "example/model",
      });
    expect(error).toBeNull();

    const detail = DocumentDetail.parse(
      (await asAlice("GET", `/documents/${doc.documentId}`)).body,
    );
    expect(detail.activeVersion).toMatchObject({ id: doc.versionId, status: "ready" });
    expect(detail.activeVersion?.publishedAt).not.toBeNull();
    expect(detail.pendingVersion).toBeNull();
    expect(detail.brief).toEqual({
      status: "ready",
      summary: [{ text: "Payment is due within 30 days.", citations: [citation] }],
      keyFacts: [],
      suggestedQuestions: ["When is payment due?"],
      flags: [],
      provenance,
    });
  });

  describe("a second account", () => {
    it("does not see the first account's document in its list", async () => {
      const list = DocumentList.parse((await asBob("GET", "/documents")).body);
      expect(list.documents.map((d) => d.id)).not.toContain(doc.documentId);
    });

    it("gets 404 for the detail, file, versions, complete, cancel and delete", async () => {
      const base = `/documents/${doc.documentId}`;
      const replacement = {
        fileName: "Mine now.pdf",
        byteSize: 1000,
        contentType: "application/pdf",
      };
      expectError(await asBob("GET", base), 404, "not_found");
      expectError(await asBob("GET", `${base}/file`), 404, "not_found");
      expectError(await asBob("POST", `${base}/versions`, replacement), 404, "not_found");
      expectError(
        await asBob("POST", `${base}/versions/${doc.versionId}/complete`),
        404,
        "not_found",
      );
      expectError(await asBob("DELETE", `${base}/versions/${doc.versionId}`), 404, "not_found");
      expectError(await asBob("DELETE", base), 404, "not_found");
    });

    it("gets 404 when it pairs its own document with the first account's version", async () => {
      const own = await createUpload(asBob, "Bob.pdf", minimalPdf(["Bob's file."]));
      const base = `/documents/${own.documentId}/versions/${doc.versionId}`;
      expectError(await asBob("POST", `${base}/complete`), 404, "not_found");
      expectError(await asBob("DELETE", base), 404, "not_found");
    });

    it("cannot read the rows or the file directly with its own token", async () => {
      const db = userClient(bob.token);
      const { data: docs } = await db.from("documents").select("id").eq("id", doc.documentId);
      expect(docs).toEqual([]);
      const { data: versions } = await db
        .from("document_versions")
        .select("id")
        .eq("document_id", doc.documentId);
      expect(versions).toEqual([]);
      const { data: briefs } = await db
        .from("document_briefs")
        .select("version_id")
        .eq("version_id", doc.versionId);
      expect(briefs).toEqual([]);

      const download = await db.storage.from("documents").download(doc.upload.path);
      expect(download.data).toBeNull();
      expect(download.error).not.toBeNull();
      const signed = await db.storage.from("documents").createSignedUrl(doc.upload.path, 60);
      expect(signed.data).toBeNull();

      const write = await db.from("documents").insert({ owner_id: bob.id, title: "Direct write" });
      expect(write.error).not.toBeNull();
    });

    it("left the first account's document, version and file untouched", async () => {
      const detail = DocumentDetail.parse(
        (await asAlice("GET", `/documents/${doc.documentId}`)).body,
      );
      expect(detail.activeVersion?.id).toBe(doc.versionId);
      const { data: receipts } = await adminClient()
        .from("deletion_receipts")
        .select("id")
        .eq("owner_id", bob.id);
      expect(receipts).toEqual([]);
      const file = await expectBody(
        asAlice("GET", `/documents/${doc.documentId}/file`),
        200,
        FileUrl,
      );
      expect(file.versionId).toBe(doc.versionId);
    });
  });

  it("deletes the document for its owner (202 with a receipt)", async () => {
    const res = await asAlice("DELETE", `/documents/${doc.documentId}`);
    expect(res.status).toBe(202);
    const { receiptId } = DeleteResponse.parse(res.body);
    const { data: receipt } = await adminClient()
      .from("deletion_receipts")
      .select("owner_id, kind, status")
      .eq("id", receiptId)
      .single();
    expect(receipt).toEqual({ owner_id: alice.id, kind: "document", status: "pending" });
  });
});
