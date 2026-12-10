// Built-in samples (POST /samples). The flow runs against a temporary manifest and sample files
// uploaded to storage under unique names, so it does not depend on, or disturb, the real samples.
// The real manifest (apps/api/samples/manifest.json) is checked separately when it exists.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  CreateUploadResponse,
  DeleteResponse,
  DocumentList,
  ErrorBody,
  SampleResponse,
} from "@sourcelens/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient } from "../src/db/clients.js";
import { parseSampleManifest, setSamplesDirForTests } from "../src/repo/documents.js";
import { uploadSampleObject } from "../src/repo/versions.js";
import {
  apiAs,
  createTestUser,
  deleteTestUser,
  minimalPdf,
  type RunningApi,
  startApi,
  type TestUser,
} from "./helpers.js";

// These tests check the queue rows; they never ask a job runner on API_PUBLIC_URL to start.
const savedRunnerSecret = process.env.JOB_RUNNER_SECRET;
process.env.JOB_RUNNER_SECRET = "";

type Call = ReturnType<typeof apiAs>;

const run = randomUUID().slice(0, 8);
const samples = [
  { slug: "contract", title: `Sample contract ${run}`, fileName: `test-${randomUUID()}.pdf` },
  { slug: "report", title: `Sample report ${run}`, fileName: `test-${randomUUID()}.pdf` },
];
const sampleBytes = new Map(
  samples.map((s) => [s.fileName, minimalPdf([`${s.title}.`, "Built-in sample text."])]),
);

const folderUrl = (dir: string) => new URL(`${pathToFileURL(dir).href}/`);

let api: RunningApi;
const users: TestUser[] = [];
const folders: string[] = [];

async function account(kind: "user" | "guest" = "user") {
  const user = await createTestUser(kind);
  users.push(user);
  return { user, call: apiAs(api, user.token) };
}

async function folderWith(manifest: unknown, files: string[] = []): Promise<URL> {
  const dir = await mkdtemp(join(tmpdir(), "sourcelens-samples-"));
  folders.push(dir);
  if (manifest !== undefined) await writeFile(join(dir, "manifest.json"), JSON.stringify(manifest));
  for (const name of files) await writeFile(join(dir, name), sampleBytes.get(name) ?? "");
  return folderUrl(dir);
}

async function addSamples(call: Call): Promise<string[]> {
  const res = await call("POST", "/samples");
  expect(res.status).toBe(201);
  return SampleResponse.parse(res.body).documentIds;
}

function expectError(res: { status: number; body: unknown }, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(ErrorBody.parse(res.body).error.code).toBe(code);
}

function expectUnavailable(res: { status: number; body: unknown }) {
  expect(res.status).toBe(503);
  expect(ErrorBody.parse(res.body).error).toMatchObject({
    code: "provider_unavailable",
    message: "Sample documents are not available right now.",
  });
}

async function sampleDocuments(ownerId: string) {
  const { data } = await adminClient()
    .from("documents")
    .select("id, title, is_sample, status")
    .eq("owner_id", ownerId)
    .eq("is_sample", true);
  return data ?? [];
}

beforeAll(async () => {
  api = await startApi();
  for (const s of samples) {
    await uploadSampleObject(s.fileName, sampleBytes.get(s.fileName) as Uint8Array);
  }
  setSamplesDirForTests(
    await folderWith(
      samples,
      samples.map((s) => s.fileName),
    ),
  );
});

afterAll(async () => {
  setSamplesDirForTests(null);
  await adminClient()
    .storage.from("documents")
    .remove(samples.map((s) => `samples/${s.fileName}`));
  for (const dir of folders) await rm(dir, { recursive: true, force: true });
  // Jobs and rate-limit counters have no foreign key to the user, so they are removed here.
  for (const user of users) {
    await adminClient().from("jobs").delete().eq("owner_id", user.id);
    await adminClient().from("rate_limits").delete().like("bucket", `%:${user.id}`);
    await deleteTestUser(user);
  }
  await api.close();
  process.env.JOB_RUNNER_SECRET = savedRunnerSecret;
});

describe("POST /samples", () => {
  let alice: { user: TestUser; call: Call };
  let aliceIds: string[];

  beforeAll(async () => {
    alice = await account();
  });

  it("copies every sample into the workspace, queued for indexing like an upload", async () => {
    aliceIds = await addSamples(alice.call);
    expect(aliceIds).toHaveLength(samples.length);

    for (const [i, id] of aliceIds.entries()) {
      const sample = samples[i] as (typeof samples)[number];
      const bytes = sampleBytes.get(sample.fileName) as Uint8Array;
      const { data: doc } = await adminClient()
        .from("documents")
        .select("owner_id, title, is_sample, status")
        .eq("id", id)
        .single();
      expect(doc).toEqual({
        owner_id: alice.user.id,
        title: sample.title,
        is_sample: true,
        status: "active",
      });

      const { data: versions } = await adminClient()
        .from("document_versions")
        .select("id, version_no, status, file_name, byte_size, object_path")
        .eq("document_id", id);
      expect(versions).toHaveLength(1);
      const version = versions?.[0];
      expect(version).toMatchObject({
        version_no: 1,
        status: "queued",
        file_name: sample.fileName,
        byte_size: bytes.byteLength,
        object_path: `${alice.user.id}/${id}/${version?.id}.pdf`,
      });

      const copy = await adminClient()
        .storage.from("documents")
        .download(version?.object_path as string);
      expect(new Uint8Array(await (copy.data as Blob).arrayBuffer())).toEqual(bytes);

      const { data: jobs } = await adminClient()
        .from("jobs")
        .select("kind, state, owner_id, idempotency_key")
        .eq("version_id", version?.id as string);
      expect(jobs).toEqual([
        {
          kind: "ingest",
          state: "queued",
          owner_id: alice.user.id,
          idempotency_key: `ingest:${version?.id}`,
        },
      ]);
    }

    const list = DocumentList.parse((await alice.call("GET", "/documents")).body);
    for (const id of aliceIds) {
      const summary = list.documents.find((d) => d.id === id);
      expect(summary?.isSample).toBe(true);
      expect(summary?.pendingVersion?.status).toBe("queued");
    }
  });

  it("reuses the samples already in the workspace", async () => {
    expect(await addSamples(alice.call)).toEqual(aliceIds);
    expect(await sampleDocuments(alice.user.id)).toHaveLength(samples.length);
  });

  it("keeps each account's samples apart", async () => {
    const bob = await account();
    const bobIds = await addSamples(bob.call);
    expect(bobIds).toHaveLength(samples.length);
    expect(bobIds.some((id) => aliceIds.includes(id))).toBe(false);

    const bobList = DocumentList.parse((await bob.call("GET", "/documents")).body);
    expect(bobList.documents.map((d) => d.id).sort()).toEqual([...bobIds].sort());
    expectError(await bob.call("GET", `/documents/${aliceIds[0]}`), 404, "not_found");
    expectError(await bob.call("DELETE", `/documents/${aliceIds[0]}`), 404, "not_found");
    expectError(await alice.call("GET", `/documents/${bobIds[0]}`), 404, "not_found");
  });

  it("does not count samples toward the guest plan's document limit", async () => {
    const guest = await account("guest");
    await addSamples(guest.call);
    for (let i = 0; i < 3; i += 1) {
      const res = await guest.call("POST", "/documents", {
        fileName: `Mine ${i}.pdf`,
        byteSize: 1000,
        contentType: "application/pdf",
      });
      expect(res.status).toBe(201);
      CreateUploadResponse.parse(res.body);
    }
  });

  it("refuses to replace a sample with the user's own file (409)", async () => {
    const res = await alice.call("POST", `/documents/${aliceIds[0]}/versions`, {
      fileName: "Private.pdf",
      byteSize: 1000,
      contentType: "application/pdf",
    });
    expectError(res, 409, "conflict");
  });

  it("refuses to cancel a sample's indexing (409), which would leave an empty sample", async () => {
    const { data: version } = await adminClient()
      .from("document_versions")
      .select("id")
      .eq("document_id", aliceIds[0] as string)
      .single();
    const path = `/documents/${aliceIds[0]}/versions/${version?.id}`;
    expectError(await alice.call("DELETE", path), 409, "conflict");
    const { data: still } = await adminClient()
      .from("document_versions")
      .select("status")
      .eq("id", version?.id as string)
      .single();
    expect(still?.status).toBe("queued");
  });

  it("copies a sample again after the workspace's copy was deleted", async () => {
    const deletion = await alice.call("DELETE", `/documents/${aliceIds[0]}`);
    expect(deletion.status).toBe(202);
    DeleteResponse.parse(deletion.body);
    const again = await addSamples(alice.call);
    expect(again[0]).not.toBe(aliceIds[0]);
    expect(again[1]).toBe(aliceIds[1]);
  });
});

describe("POST /samples when samples are not available", () => {
  it("answers 503 and creates nothing when a sample file is not in storage", async () => {
    const carol = await account();
    const missing = [
      ...samples,
      { slug: "missing", title: `Missing sample ${run}`, fileName: `test-${randomUUID()}.pdf` },
    ];
    setSamplesDirForTests(await folderWith(missing));
    try {
      expectUnavailable(await carol.call("POST", "/samples"));
    } finally {
      setSamplesDirForTests(await folderWith(samples));
    }
    expect(await sampleDocuments(carol.user.id)).toEqual([]);
  });

  it("answers 503 when there is no manifest, or it is not valid", async () => {
    const dave = await account();
    const noManifest = await folderWith(undefined);
    const invalid = await folderWith([{ slug: "x", title: "X", fileName: "../escape.pdf" }]);
    try {
      setSamplesDirForTests(noManifest);
      expectUnavailable(await dave.call("POST", "/samples"));
      setSamplesDirForTests(invalid);
      expectUnavailable(await dave.call("POST", "/samples"));
    } finally {
      setSamplesDirForTests(await folderWith(samples));
    }
    expect(await sampleDocuments(dave.user.id)).toEqual([]);
  });
});

// The manifest the ingestion work ships in apps/api/samples, which scripts/seed-samples.ts uploads.
const realManifest = new URL("../samples/manifest.json", import.meta.url);
const hasRealManifest = existsSync(realManifest);

describe.skipIf(!hasRealManifest)(
  `apps/api/samples/manifest.json${hasRealManifest ? "" : " (skipped: the file does not exist yet)"}`,
  () => {
    it("is valid and lists PDFs that exist next to it", () => {
      const manifest = parseSampleManifest(JSON.parse(readFileSync(realManifest, "utf8")));
      expect(manifest).not.toBeNull();
      for (const sample of manifest ?? []) {
        const file = new URL(sample.fileName, realManifest);
        expect(existsSync(file), sample.fileName).toBe(true);
        expect(readFileSync(file).subarray(0, 5).toString("latin1")).toBe("%PDF-");
      }
    });
  },
);
