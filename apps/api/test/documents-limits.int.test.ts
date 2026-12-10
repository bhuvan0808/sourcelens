// Upload limits (IMPLEMENTATION.md sections 7.6 and 11.5): plan file size, document count and
// storage, the hourly upload rate, and request validation. Refused requests create nothing.
import { CreateUploadResponse, DocumentList, ErrorBody } from "@sourcelens/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient } from "../src/db/clients.js";
import {
  UPLOAD_RATE_LIMIT,
  UPLOAD_RATE_WINDOW_SECONDS,
  uploadRateBucket,
} from "../src/repo/documents.js";
import {
  apiAs,
  createTestUser,
  deleteTestUser,
  type RunningApi,
  startApi,
  type TestUser,
} from "./helpers.js";

// These tests check the queue rows; they never ask a job runner on API_PUBLIC_URL to start.
const savedRunnerSecret = process.env.JOB_RUNNER_SECRET;
process.env.JOB_RUNNER_SECRET = "";

type Call = ReturnType<typeof apiAs>;

const MB = 1024 * 1024;

function upload(call: Call, byteSize: number, path = "/documents") {
  return call("POST", path, { fileName: "file.pdf", byteSize, contentType: "application/pdf" });
}

function expectError(res: { status: number; body: unknown }, status: number, code: string) {
  expect(res.status).toBe(status);
  const body = ErrorBody.parse(res.body);
  expect(body.error.code).toBe(code);
  return body.error;
}

/** An accepted upload request: 201 with a body that matches the shared schema. */
function expectCreated(res: { status: number; body: unknown }) {
  expect(res.status).toBe(201);
  return CreateUploadResponse.parse(res.body);
}

async function documentCount(ownerId: string): Promise<number> {
  const { data } = await adminClient().from("documents").select("id").eq("owner_id", ownerId);
  return data?.length ?? 0;
}

let api: RunningApi;
const users: TestUser[] = [];

async function account(kind: "user" | "guest") {
  const user = await createTestUser(kind);
  users.push(user);
  return { user, call: apiAs(api, user.token) };
}

beforeAll(async () => {
  api = await startApi();
});

afterAll(async () => {
  // Jobs and rate-limit counters have no foreign key to the user, so they are removed here.
  for (const user of users) {
    await adminClient().from("jobs").delete().eq("owner_id", user.id);
    await adminClient().from("rate_limits").delete().like("bucket", `%:${user.id}`);
    await deleteTestUser(user);
  }
  await api.close();
  process.env.JOB_RUNNER_SECRET = savedRunnerSecret;
});

describe("plan limits", () => {
  it("refuses a guest file over 20 MB with 413 and creates nothing", async () => {
    const { user, call } = await account("guest");
    const error = expectError(await upload(call, 20 * MB + 1), 413, "too_large");
    expect(error.message).toContain("20 MB");
    expect(await documentCount(user.id)).toBe(0);
  });

  it("accepts the same file for a signed-in account (50 MB plan)", async () => {
    const { call } = await account("user");
    expectCreated(await upload(call, 20 * MB + 1));
    expectError(await upload(call, 50 * MB + 1), 413, "too_large");
  });

  it("refuses a guest's fourth document with 429 quota_exceeded naming the limit", async () => {
    const { user, call } = await account("guest");
    for (let i = 0; i < 3; i += 1) expectCreated(await upload(call, 1000));
    const error = expectError(await upload(call, 1000), 429, "quota_exceeded");
    expect(error.message).toContain("3 documents");
    expect(await documentCount(user.id)).toBe(3);

    // The other account's quota is its own.
    const other = await account("guest");
    expectCreated(await upload(other.call, 1000));
  });

  it("refuses an upload past the guest storage limit with 429 quota_exceeded", async () => {
    const { user, call } = await account("guest");
    expectCreated(await upload(call, 19 * MB));
    expectCreated(await upload(call, 19 * MB));
    const error = expectError(await upload(call, 19 * MB), 429, "quota_exceeded");
    expect(error.message).toContain("40 MB");
    expect(await documentCount(user.id)).toBe(2);
  });

  it("counts a replacement's bytes against storage but not against the document count", async () => {
    const { call } = await account("guest");
    const first = expectCreated(await upload(call, 19 * MB));
    // Stand-in for indexing: version 1 becomes the active version.
    await adminClient().rpc("publish_version", { p_version_id: first.versionId });
    expectCreated(await upload(call, 19 * MB));
    expectCreated(await upload(call, 1 * MB)); // third document: at the count limit

    const path = `/documents/${first.documentId}/versions`;
    expectError(await upload(call, 3 * MB, path), 429, "quota_exceeded");
    const replacement = expectCreated(await upload(call, 1 * MB, path));
    expect(replacement.documentId).toBe(first.documentId);
    expect(replacement.versionNo).toBe(2);
  });
});

describe("upload rate", () => {
  it(`allows ${UPLOAD_RATE_LIMIT} upload creations an hour, then answers 429 with Retry-After`, async () => {
    const { user, call } = await account("user");
    // DECISIONS.md 10: bucket `upload:u:{uid}`, 10 per 3,600 s.
    expect(uploadRateBucket(user.id)).toBe(`upload:u:${user.id}`);
    expect([UPLOAD_RATE_LIMIT, UPLOAD_RATE_WINDOW_SECONDS]).toEqual([10, 3600]);
    // Use up the hour's allowance through the same SQL function and bucket the route uses.
    for (let i = 0; i < UPLOAD_RATE_LIMIT; i += 1) {
      const { data, error } = await adminClient().rpc("consume_rate_limit", {
        p_bucket: uploadRateBucket(user.id),
        p_limit: UPLOAD_RATE_LIMIT,
        p_window_seconds: UPLOAD_RATE_WINDOW_SECONDS,
      });
      expect(error).toBeNull();
      expect(data?.[0]?.allowed).toBe(true);
    }
    const res = await upload(call, 1000);
    const error = expectError(res, 429, "rate_limited");
    expect(error.retryable).toBe(true);
    const retryAfter = Number(res.headers.get("retry-after"));
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(UPLOAD_RATE_WINDOW_SECONDS);
    expect(await documentCount(user.id)).toBe(0);

    // Another account is not limited by this one's uploads.
    const other = await account("user");
    expectCreated(await upload(other.call, 1000));
  });
});

describe("request validation", () => {
  it("answers 400 naming the fields, never echoing their values", async () => {
    const { user, call } = await account("user");
    const res = await call("POST", "/documents", {
      fileName: "notes.txt",
      byteSize: -5,
      contentType: "text/plain",
    });
    const error = expectError(res, 400, "invalid_input");
    expect(error.message).toContain("byteSize");
    expect(error.message).toContain("contentType");
    expect(error.message).not.toContain("notes.txt");
    expect(await documentCount(user.id)).toBe(0);
  });

  it("answers 404 for malformed and unknown ids", async () => {
    const { call } = await account("user");
    expectError(await call("GET", "/documents/not-a-uuid"), 404, "not_found");
    expectError(await call("DELETE", "/documents/not-a-uuid"), 404, "not_found");
    expectError(
      await call("GET", "/documents/00000000-0000-4000-8000-000000000000/file"),
      404,
      "not_found",
    );
    expectError(
      await call(
        "POST",
        "/documents/00000000-0000-4000-8000-000000000000/versions/not-a-uuid/complete",
      ),
      404,
      "not_found",
    );
    expect(DocumentList.parse((await call("GET", "/documents")).body).documents).toEqual([]);
  });

  it("refuses every documents route without a token (401)", async () => {
    const anonymous = apiAs(api);
    expectError(await anonymous("GET", "/documents"), 401, "unauthorized");
    expectError(await upload(anonymous, 1000), 401, "unauthorized");
    expectError(await anonymous("POST", "/samples"), 401, "unauthorized");
  });
});
