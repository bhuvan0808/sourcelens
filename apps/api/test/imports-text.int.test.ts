// POST /imports/text against the local stack, with two accounts and a guest: the import becomes
// a queued document of the caller's (source kind set, PDF in the caller's folder, ingest job
// enqueued), nobody else can see it, the plan and the input limits apply, and indexing turns it
// into passages that hold the imported text.
import {
  DocumentDetail,
  DocumentList,
  ErrorBody,
  IMPORT_LIMITS,
  ImportResponse,
  type ImportTextRequest,
  PLAN_LIMITS,
} from "@sourcelens/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient } from "../src/db/clients.js";
import { extractPages } from "../src/ingest/index.js";
import { ingestDeps } from "../src/jobs/ingest.js";
import { runSlice } from "../src/jobs/runner.js";
import {
  apiAs,
  createTestUser,
  deleteTestUser,
  type RunningApi,
  startApi,
  type TestUser,
} from "./helpers.js";

// These tests read the queue rows and run the one slice they need themselves; they never ask a
// job runner on API_PUBLIC_URL to start.
const savedRunnerSecret = process.env.JOB_RUNNER_SECRET;
process.env.JOB_RUNNER_SECRET = "";
const savedPaidMode = ingestDeps.paidMode;

const admin = () => adminClient();

let api: RunningApi;
let owner: TestUser;
let other: TestUser;
let guest: TestUser;
let asOwner: ReturnType<typeof apiAs>;
let asOther: ReturnType<typeof apiAs>;
let asGuest: ReturnType<typeof apiAs>;

const REPORT: ImportTextRequest = {
  title: "Regional results",
  sourceKind: "docx",
  blocks: [
    { type: "heading", level: 1, text: "Summary" },
    {
      type: "paragraph",
      text: "Revenue in the northern region rose to 1,200 thousand euros, the highest of the four regions.",
    },
    { type: "list", ordered: false, items: ["Costs fell by three percent.", "Hiring paused."] },
    {
      type: "table",
      rows: [
        ["Region", "Revenue", "Growth"],
        ["North", "1,200", "4%"],
        ["South", "980", "7%"],
        ["East", "1,430", "2%"],
      ],
    },
    { type: "paragraph", text: "   " },
  ],
};

function expectError(res: { status: number; body: unknown }, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(ErrorBody.parse(res.body).error.code).toBe(code);
}

async function documentRow(id: string) {
  const { data, error } = await admin()
    .from("documents")
    .select("owner_id, title, status, is_sample, source_kind, source_url, active_version_id")
    .eq("id", id)
    .single();
  if (error) throw error;
  return data;
}

async function versionRow(id: string) {
  const { data, error } = await admin().from("document_versions").select("*").eq("id", id).single();
  if (error) throw error;
  return data;
}

async function ingestJob(versionId: string) {
  const { data, error } = await admin()
    .from("jobs")
    .select("id, kind, owner_id, document_id, state, idempotency_key")
    .eq("version_id", versionId)
    .eq("kind", "ingest");
  if (error) throw error;
  return data;
}

beforeAll(async () => {
  api = await startApi();
  [owner, other, guest] = await Promise.all([
    createTestUser("user"),
    createTestUser("user"),
    createTestUser("guest"),
  ]);
  asOwner = apiAs(api, owner.token);
  asOther = apiAs(api, other.token);
  asGuest = apiAs(api, guest.token);
  // Brief scheduling would ask the model layer; indexing here only needs it skipped.
  ingestDeps.paidMode = async () => "off";
});

afterAll(async () => {
  ingestDeps.paidMode = savedPaidMode;
  process.env.JOB_RUNNER_SECRET = savedRunnerSecret;
  await api?.close();
  await Promise.all([owner, other, guest].filter(Boolean).map((u) => deleteTestUser(u)));
});

describe("POST /imports/text", () => {
  let created: ImportResponse;

  it("creates a queued document owned by the caller, with its source kind", async () => {
    const res = await asOwner("POST", "/imports/text", REPORT);
    expect(res.status).toBe(201);
    created = ImportResponse.parse(res.body);
    expect(created).toMatchObject({ title: "Regional results", sourceKind: "docx" });

    expect(await documentRow(created.documentId)).toMatchObject({
      owner_id: owner.id,
      title: "Regional results",
      status: "active",
      is_sample: false,
      source_kind: "docx",
      source_url: null,
      active_version_id: null,
    });
    const version = await versionRow(created.versionId);
    expect(version).toMatchObject({
      document_id: created.documentId,
      owner_id: owner.id,
      version_no: 1,
      status: "queued",
      file_name: "Regional results.pdf",
      object_path: `${owner.id}/${created.documentId}/${created.versionId}.pdf`,
    });
    expect(version.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await ingestJob(created.versionId)).toEqual([
      expect.objectContaining({
        owner_id: owner.id,
        document_id: created.documentId,
        idempotency_key: `ingest:${created.versionId}`,
      }),
    ]);

    // The caller's library lists it with its source.
    const list = DocumentList.parse((await asOwner("GET", "/documents")).body);
    const listed = list.documents.find((d) => d.id === created.documentId);
    expect(listed).toMatchObject({ sourceKind: "docx", sourceUrl: null, isSample: false });
    expect(listed?.pendingVersion?.status).toBe("queued");
  });

  it("stores a PDF of the import in the caller's folder", async () => {
    const version = await versionRow(created.versionId);
    expect(version.object_path.startsWith(`${owner.id}/`)).toBe(true);
    const { data, error } = await admin().storage.from("documents").download(version.object_path);
    if (error) throw error;
    const bytes = new Uint8Array(await data.arrayBuffer());
    expect(Buffer.from(bytes.subarray(0, 5)).toString("latin1")).toBe("%PDF-");
    expect(bytes.byteLength).toBe(Number(version.byte_size));
    const { pages } = await extractPages(bytes, { maxPages: 10 });
    const text = pages.flatMap((p) => p.runs.map((r) => r.str)).join(" ");
    expect(text).toContain("Regional results");
    expect(text).toContain("Word document · Imported on");
    expect(text).toContain("the highest of the four regions.");
  });

  it("is invisible to another account", async () => {
    const list = DocumentList.parse((await asOther("GET", "/documents")).body);
    expect(list.documents.map((d) => d.id)).not.toContain(created.documentId);
    expectError(await asOther("GET", `/documents/${created.documentId}`), 404, "not_found");
    expectError(await asOther("GET", `/documents/${created.documentId}/file`), 404, "not_found");
    expectError(await asOther("DELETE", `/documents/${created.documentId}`), 404, "not_found");
    // And it is still there for its owner.
    const own = await asOwner("GET", `/documents/${created.documentId}`);
    expect(own.status).toBe(200);
    expect(DocumentDetail.parse(own.body).sourceKind).toBe("docx");
  });

  it("is indexed like an upload: ready, with passages that hold the imported text", async () => {
    // Today's shared page pools are reset so repeated local runs do not park (local stack only).
    const today = new Date().toISOString().slice(0, 10);
    await admin()
      .from("provider_quota")
      .delete()
      .in("scope", ["pages", "guest-pages", "workers-ai"])
      .eq("day_key", today);
    const [job] = await ingestJob(created.versionId);
    if (!job) throw new Error("The import enqueued no ingest job.");
    for (let i = 0; i < 60; i++) {
      const { data } = await admin().from("jobs").select("state").eq("id", job.id).single();
      if (data && ["done", "failed", "cancelled"].includes(data.state)) break;
      const result = await runSlice(
        { stopAt: Date.now() + 120_000, signal: new AbortController().signal },
        { kick: () => undefined },
      );
      if (result.jobs === 0) await new Promise((r) => setTimeout(r, 250));
    }
    const version = await versionRow(created.versionId);
    expect(version.status).toBe("ready");
    expect(version.page_count).toBe(1);
    expect((await documentRow(created.documentId)).active_version_id).toBe(created.versionId);

    const { data: passages, error } = await admin()
      .from("chunks")
      .select("content, kind")
      .eq("version_id", created.versionId)
      .eq("owner_id", owner.id);
    if (error) throw error;
    const content = (passages ?? []).map((p) => p.content).join("\n");
    expect(content).toContain("Revenue in the northern region rose to 1,200 thousand euros");
    expect(content).toContain("• Costs fell by three percent.");
    expect(content).toContain("Region: North; Revenue: 1,200; Growth: 4%");
    expect((passages ?? []).some((p) => p.kind === "table_rows")).toBe(true);
  });

  it("refuses a guest's document past the plan limit", async () => {
    const limit = PLAN_LIMITS.guest.maxDocuments;
    for (let i = 0; i < limit; i++) {
      const res = await asGuest("POST", "/imports/text", {
        title: `Guest note ${i + 1}`,
        sourceKind: "text",
        blocks: [{ type: "paragraph", text: `Guest note number ${i + 1}.` }],
      });
      expect(res.status).toBe(201);
    }
    const refused = await asGuest("POST", "/imports/text", {
      title: "One too many",
      sourceKind: "text",
      blocks: [{ type: "paragraph", text: "This one does not fit." }],
    });
    expectError(refused, 429, "quota_exceeded");
    const list = DocumentList.parse((await asGuest("GET", "/documents")).body);
    expect(list.documents.filter((d) => d.sourceKind === "text")).toHaveLength(limit);
  });

  it("answers 413 when the blocks hold more characters than an import may", async () => {
    const text = "a".repeat(20_000);
    const blocks = Array.from(
      { length: Math.ceil(IMPORT_LIMITS.maxChars / text.length) + 1 },
      () => ({
        type: "paragraph" as const,
        text,
      }),
    );
    expectError(
      await asOther("POST", "/imports/text", { title: "Too long", sourceKind: "text", blocks }),
      413,
      "too_large",
    );
  });

  it("accepts an import larger than the app-wide 64 KB JSON limit", async () => {
    // Needs create-app.ts to leave /imports/text to the route's own body parser.
    const paragraph = "Plain words for a long pasted note. ".repeat(100);
    const res = await asOther("POST", "/imports/text", {
      title: "Long note",
      sourceKind: "text",
      blocks: Array.from({ length: 30 }, () => ({ type: "paragraph", text: paragraph })),
    });
    expect(res.status).toBe(201);
    expect(ImportResponse.parse(res.body).sourceKind).toBe("text");
  });

  it("answers 415 when most characters cannot be drawn yet", async () => {
    const res = await asOther("POST", "/imports/text", {
      title: "Notes",
      sourceKind: "text",
      blocks: [{ type: "paragraph", text: "Привет, как дела? Всё хорошо." }],
    });
    expectError(res, 415, "unsupported_type");
    expect(ErrorBody.parse(res.body).error.message).toBe(
      "This document uses characters SourceLens cannot read yet.",
    );
  });

  it("answers 400 for an invalid body or blocks with no text", async () => {
    expectError(await asOther("POST", "/imports/text", {}), 400, "invalid_input");
    expectError(
      await asOther("POST", "/imports/text", { title: "x", sourceKind: "pdf", blocks: [] }),
      400,
      "invalid_input",
    );
    expectError(
      await asOther("POST", "/imports/text", {
        title: "x",
        sourceKind: "text",
        blocks: [{ type: "image", src: "https://example.com/a.png" }],
      }),
      400,
      "invalid_input",
    );
    expectError(
      await asOther("POST", "/imports/text", {
        title: "Blank",
        sourceKind: "text",
        blocks: [
          { type: "paragraph", text: "   " },
          { type: "pagebreak" },
          { type: "list", ordered: false, items: [" ", "\t"] },
        ],
      }),
      400,
      "invalid_input",
    );
    // Nothing was created for the other account by any of the refused requests.
    const list = DocumentList.parse((await asOther("GET", "/documents")).body);
    expect(list.documents.filter((d) => d.title === "Blank" || d.title === "x")).toEqual([]);
  });

  it("answers 401 without a token", async () => {
    expectError(await apiAs(api)("POST", "/imports/text", REPORT), 401, "unauthorized");
  });
});
