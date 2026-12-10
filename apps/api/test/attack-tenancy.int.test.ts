// Adversarial tenancy and lifecycle probes (CLAUDE.md invariants 1 to 5 and 11 to 14;
// IMPLEMENTATION.md 9.1 to 9.3; DECISIONS.md 7.2, 8 and 8.11). Two or more fresh accounts per
// block. A failing test here is a finding; the passing ones document what holds.
//
// Jobs are never claimed through runSlice here (the queue is shared with other test runs): each
// test leases only its own job row, calls the handler as the runner would, and completes it.
import { randomBytes, randomUUID } from "node:crypto";
import type { ServerEvent } from "@sourcelens/shared";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resetEnvForTests } from "../src/config/env.js";
import { adminClient } from "../src/db/clients.js";
import { ingestDeps, ingestHandler } from "../src/jobs/ingest.js";
import { completeJob } from "../src/jobs/lease.js";
import type { JobRow, StepHandler } from "../src/jobs/types.js";
import { purgeAccount, purgeDocument, purgeVersion } from "../src/lifecycle/purge.js";
import { saveAnswer } from "../src/repo/answers.js";
import { setSliceRunnerForTests } from "../src/routes/internal.js";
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
import {
  answerCiting,
  freshCtx,
  type SeededDocument,
  seedDocument,
  seedModelUsage,
  storedFiles,
} from "./lifecycle-fixtures.js";

const RUNNER_SECRET = randomBytes(32).toString("base64url");
const CRON_SECRET = randomBytes(32).toString("base64url");
const savedEnv = {
  JOB_RUNNER_SECRET: process.env.JOB_RUNNER_SECRET,
  CRON_SECRET: process.env.CRON_SECRET,
  API_PUBLIC_URL: process.env.API_PUBLIC_URL,
};
const savedPaidMode = ingestDeps.paidMode;

let api: RunningApi;
let sliceCalls = 0;
const users: TestUser[] = [];
const usageIds: number[] = [];
const TAG = `attack:${randomUUID()}`;

// Untyped clients: these probes name tables and functions the generated types would reject.
const admin = () => adminClient() as unknown as SupabaseClient;

function clientAs(token?: string): SupabaseClient {
  return createClient(
    process.env.SUPABASE_URL as string,
    process.env.SUPABASE_PUBLISHABLE_KEY as string,
    {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: token ? { headers: { Authorization: `Bearer ${token}` } } : undefined,
    },
  );
}

async function newUser(kind: "user" | "guest" = "user"): Promise<TestUser> {
  const user = await createTestUser(kind);
  users.push(user);
  return user;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function count(table: string, column: string, value: string): Promise<number> {
  const { count: n, error } = await admin()
    .from(table)
    .select("*", { count: "exact", head: true })
    .eq(column, value);
  if (error) throw error;
  return n ?? 0;
}

async function containsCount(table: string, column: string, id: string): Promise<number> {
  const { count: n, error } = await admin()
    .from(table)
    .select("*", { count: "exact", head: true })
    .contains(column, [id]);
  if (error) throw error;
  return n ?? 0;
}

/** Every row and object that belongs to one document. */
async function documentFootprint(ownerId: string, documentId: string) {
  return {
    documents: await count("documents", "id", documentId),
    versions: await count("document_versions", "document_id", documentId),
    pages: await count("pages", "document_id", documentId),
    chunks: await count("chunks", "document_id", documentId),
    briefs: await count("document_briefs", "document_id", documentId),
    sources: await count("message_sources", "document_id", documentId),
    files: (await storedFiles(`${ownerId}/${documentId}`)).length,
    usageMentions: await containsCount("model_usage", "document_ids", documentId),
    conversationScopes: await containsCount("conversations", "document_ids", documentId),
  };
}

const NOTHING = {
  documents: 0,
  versions: 0,
  pages: 0,
  chunks: 0,
  briefs: 0,
  sources: 0,
  files: 0,
  usageMentions: 0,
  conversationScopes: 0,
};

/** Every row and object keyed by one owner. */
async function ownerFootprint(ownerId: string) {
  const tables = [
    "documents",
    "document_versions",
    "pages",
    "chunks",
    "document_briefs",
    "conversations",
    "messages",
    "message_sources",
    "deletion_receipts",
    "usage_daily",
  ];
  const out: Record<string, number> = {};
  for (const t of tables) out[t] = await count(t, "owner_id", ownerId);
  out.profiles = await count("profiles", "id", ownerId);
  const { count: limits } = await admin()
    .from("rate_limits")
    .select("*", { count: "exact", head: true })
    .like("bucket", `%${ownerId}%`);
  out.rate_limits = limits ?? 0;
  const { data: top } = await adminClient()
    .storage.from("documents")
    .list(ownerId, { limit: 1000 });
  out.storageEntries = (top ?? []).length;
  return out;
}

/** Leases one of this file's own queued jobs, as claim_job would, without touching other jobs. */
async function claimMine(key: string): Promise<JobRow | null> {
  const { data, error } = await admin()
    .from("jobs")
    .update({
      state: "running",
      lease_token: randomUUID(),
      lease_until: new Date(Date.now() + 300_000).toISOString(),
      attempts: 1,
    })
    .eq("idempotency_key", key)
    .eq("state", "queued")
    .select("*");
  if (error) throw error;
  const row = data?.[0];
  if (!row) return null;
  return { ...row, cursor: row.cursor ?? {} } as JobRow;
}

/** Runs one of this file's jobs to the end. If another runner already took it, waits for that. */
async function runMine(key: string, handler: StepHandler): Promise<void> {
  const job = await claimMine(key);
  if (!job) {
    for (let i = 0; i < 160; i++) {
      const { data } = await admin()
        .from("jobs")
        .select("state")
        .eq("idempotency_key", key)
        .maybeSingle();
      if (!data || data.state === "done") return;
      await sleep(250);
    }
    throw new Error("job did not settle");
  }
  for (let i = 0; i < 10; i++) {
    if ((await handler(job, freshCtx())) === "done") {
      await completeJob(job);
      return;
    }
  }
  throw new Error("purge did not finish in 10 slices");
}

async function savedAnswer(owner: TestUser, doc: SeededDocument, versionIndex: number) {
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
}

interface AskResult {
  status: number;
  events: ServerEvent[];
  raw: string;
}

/** POST /ask; waits and retries when the shared ask limiter answers 429. */
async function ask(user: TestUser, body: unknown): Promise<AskResult> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${api.url}/ask`, {
      method: "POST",
      headers: { Authorization: `Bearer ${user.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const raw = await res.text();
    if (res.status === 429 && attempt < 3) {
      await sleep(Math.min(20, Number(res.headers.get("retry-after") ?? "5")) * 1000 + 500);
      continue;
    }
    const events: ServerEvent[] = [];
    for (const line of raw.split("\n")) {
      if (line.startsWith("data: ")) events.push(JSON.parse(line.slice(6)));
    }
    return { status: res.status, events, raw };
  }
}

/** A PDF of `pages` pages with a few lines of distinct words each. */
function manyPagesPdf(pages: number): Uint8Array {
  const words = ["valve", "pump", "ledger", "harbour", "signal", "copper", "timber", "orchard"];
  let seed = 11;
  const next = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed;
  };
  const sentence = () =>
    `${Array.from({ length: 12 }, () => words[next() % words.length]).join(" ")}.`;
  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ];
  const kids: number[] = [];
  for (let p = 0; p < pages; p++) {
    const stream = [
      "BT",
      "/F1 12 Tf",
      "14 TL",
      "72 720 Td",
      ...[sentence(), sentence(), sentence()].map((l) => `(${l}) Tj T*`),
      "ET",
    ].join("\n");
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const contentRef = objects.length;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentRef} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
    );
    kids.push(objects.length);
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${pages} >>`;
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, "latin1"));
}

beforeAll(async () => {
  api = await startApi();
  // Kicks from the routes reach this test server and a stub slice: no job of another run is claimed.
  process.env.JOB_RUNNER_SECRET = RUNNER_SECRET;
  process.env.CRON_SECRET = CRON_SECRET;
  process.env.API_PUBLIC_URL = api.url;
  resetEnvForTests();
  setSliceRunnerForTests(async () => {
    sliceCalls += 1;
    return { ran: true, jobs: 0, chained: false };
  });
  ingestDeps.paidMode = async () => "off";
});

afterAll(async () => {
  ingestDeps.paidMode = savedPaidMode;
  setSliceRunnerForTests(null);
  for (const key of Object.keys(savedEnv) as (keyof typeof savedEnv)[]) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  resetEnvForTests();
  if (usageIds.length) await admin().from("model_usage").delete().in("id", usageIds);
  await admin().from("provider_circuits").delete().eq("scope", TAG);
  await admin().from("provider_quota").delete().eq("scope", TAG);
  await admin().from("rate_limits").delete().eq("bucket", TAG);
  for (const user of users) {
    await admin().from("jobs").delete().eq("owner_id", user.id);
    await deleteTestUser(user).catch(() => undefined);
  }
  await api?.close();
});

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

describe("routes: another owner's ids answer 404 and change nothing", () => {
  let a: TestUser;
  let b: TestUser;
  let docA: SeededDocument;
  let docB: SeededDocument;
  let conversationA: string;
  let receiptA: string;

  beforeAll(async () => {
    [a, b] = await Promise.all([newUser(), newUser()]);
    docA = await seedDocument(a, { title: "Alpha private ledger" });
    docB = await seedDocument(b, { title: "Beta notes" });
    await savedAnswer(a, docA, 0);
    const { data } = await admin().from("conversations").select("id").eq("owner_id", a.id).single();
    conversationA = data?.id;
    const gone = await seedDocument(a, { title: "Alpha removed" });
    const del = await apiAs(api, a.token)("DELETE", `/documents/${gone.documentId}`);
    expect(del.status).toBe(202);
    receiptA = del.body.receiptId;
  });

  it("every id-taking route answers 404 to the other account", async () => {
    const call = apiAs(api, b.token);
    const doc = docA.documentId;
    const vid = docA.versions[0]?.id;
    const upload = { fileName: "x.pdf", byteSize: 1000, contentType: "application/pdf" };
    const probes: [string, "GET" | "POST" | "DELETE", string, unknown?][] = [
      ["document detail", "GET", `/documents/${doc}`],
      ["document file", "GET", `/documents/${doc}/file`],
      ["new version", "POST", `/documents/${doc}/versions`, upload],
      ["complete version", "POST", `/documents/${doc}/versions/${vid}/complete`, {}],
      ["cancel version", "DELETE", `/documents/${doc}/versions/${vid}`],
      ["brief", "POST", `/documents/${doc}/brief`, {}],
      ["conversation", "GET", `/conversations/${conversationA}`],
      ["delete conversation", "DELETE", `/conversations/${conversationA}`],
      ["receipt", "GET", `/receipts/${receiptA}`],
      ["delete document", "DELETE", `/documents/${doc}`],
      // B's own document in the path, A's version id under it.
      [
        "foreign version, own doc",
        "POST",
        `/documents/${docB.documentId}/versions/${vid}/complete`,
        {},
      ],
      ["cancel foreign version", "DELETE", `/documents/${docB.documentId}/versions/${vid}`],
    ];
    for (const [label, method, path, body] of probes) {
      const res = await call(method, path, body);
      expect(res.status, label).toBe(404);
      expect(JSON.stringify(res.body ?? ""), label).not.toContain("Alpha");
    }
  });

  it("/ask answers 404 for another owner's document, conversation, or a mixed scope", async () => {
    const q = "What does the seeded passage say?";
    const foreign = await ask(b, { question: q, documentIds: [docA.documentId] });
    expect(foreign.status).toBe(404);
    const mixed = await ask(b, { question: q, documentIds: [docB.documentId, docA.documentId] });
    expect(mixed.status).toBe(404);
    const convo = await ask(b, { question: q, conversationId: conversationA });
    expect(convo.status).toBe(404);
    for (const r of [foreign, mixed, convo]) {
      expect(r.raw).not.toContain("Alpha");
      for (const id of docA.versions[0]?.chunkIds ?? []) expect(r.raw).not.toContain(id);
    }
  });

  it("an unscoped /ask by B never reaches A's passages", async () => {
    const r = await ask(b, { question: "Seeded passage of version 1" });
    expect(r.status).toBe(200);
    expect(r.raw).not.toContain(docA.documentId);
    for (const id of docA.versions[0]?.chunkIds ?? []) expect(r.raw).not.toContain(id);
    expect(r.raw).not.toContain("Alpha");
  });

  it("lists hold only the caller's rows", async () => {
    const call = apiAs(api, b.token);
    const lists = await Promise.all([
      call("GET", "/documents"),
      call("GET", "/conversations"),
      call("GET", "/receipts"),
      call("GET", "/usage"),
      call("GET", "/settings"),
    ]);
    for (const res of lists) {
      expect(res.status).toBe(200);
      const text = JSON.stringify(res.body);
      for (const id of [a.id, docA.documentId, conversationA, receiptA]) {
        expect(text).not.toContain(id);
      }
    }
  });

  it("an owner id sent by the client is ignored (invariant 1)", async () => {
    const call = apiAs(api, b.token);
    const body = {
      fileName: "mine.pdf",
      byteSize: 1000,
      contentType: "application/pdf",
      ownerId: a.id,
      owner_id: a.id,
      userId: a.id,
    };
    const created = await call("POST", `/documents?ownerId=${a.id}&owner_id=${a.id}`, body);
    if (created.status === 201) {
      const { data } = await admin()
        .from("documents")
        .select("owner_id")
        .eq("id", created.body.documentId)
        .single();
      expect(data?.owner_id).toBe(b.id);
      expect(String(created.body.upload.path).startsWith(`${b.id}/`)).toBe(true);
    } else {
      expect(created.status).toBe(400);
    }
    const before = await admin().from("profiles").select("*").eq("id", a.id).single();
    const patch = await call("PATCH", `/settings?ownerId=${a.id}`, {
      allowFreeFallback: true,
      consentVersion: "attack",
      ageConfirmed: true,
      ownerId: a.id,
      id: a.id,
    });
    expect([200, 400, 409, 422]).toContain(patch.status);
    const after = await admin().from("profiles").select("*").eq("id", a.id).single();
    expect(after.data).toEqual(before.data);
    const usage = await call("GET", `/usage?ownerId=${a.id}&owner_id=${a.id}`);
    expect(JSON.stringify(usage.body)).not.toContain(a.id);
  });

  it("A's data is unchanged after all of B's attempts", async () => {
    const fp = await documentFootprint(a.id, docA.documentId);
    expect(fp.documents).toBe(1);
    expect(fp.chunks).toBe(3);
    expect(fp.files).toBe(1);
    const { data } = await admin()
      .from("documents")
      .select("status, active_version_id")
      .eq("id", docA.documentId)
      .single();
    expect(data).toEqual({ status: "active", active_version_id: docA.versions[0]?.id });
    expect(await count("conversations", "id", conversationA)).toBe(1);
    expect(await count("jobs", "document_id", docA.documentId)).toBe(0);
  });

  it("/health and /ready need no token and carry no ids", async () => {
    for (const path of ["/health", "/ready"]) {
      const res = await apiAs(api)("GET", path);
      expect([200, 503]).toContain(res.status);
      expect(JSON.stringify(res.body)).not.toMatch(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/,
      );
    }
  });

  it("no route works without a token or with a forged one", async () => {
    const forged = `${a.token.split(".").slice(0, 2).join(".")}.AAAA`;
    for (const token of [undefined, forged, process.env.SUPABASE_PUBLISHABLE_KEY]) {
      const call = apiAs(api, token);
      for (const path of ["/documents", "/conversations", "/receipts", "/usage", "/settings"]) {
        expect((await call("GET", path)).status, path).toBe(401);
      }
      expect((await call("POST", "/ask", { question: "hi" })).status).toBe(401);
      expect((await call("DELETE", "/account", { confirm: "delete my account" })).status).toBe(401);
    }
  });
});

describe("internal routes refuse every wrong secret", () => {
  it("answers 401 to a missing, wrong, wrong-length or misplaced secret, and runs nothing", async () => {
    const user = await newUser();
    const before = sliceCalls;
    const routes: ["GET" | "POST", string, string, string][] = [
      ["POST", "/internal/jobs/run", RUNNER_SECRET, CRON_SECRET],
      ["GET", "/internal/cron/tick", CRON_SECRET, RUNNER_SECRET],
      ["GET", "/internal/usage", CRON_SECRET, RUNNER_SECRET],
    ];
    for (const [method, path, right, other] of routes) {
      const wrong: (string | undefined)[] = [
        undefined,
        "",
        "Bearer",
        "Bearer ",
        `Bearer ${right.slice(0, -1)}`,
        `Bearer ${right}x`,
        `Bearer ${right.slice(0, -1)}${right.endsWith("A") ? "B" : "A"}`,
        `Bearer ${right.toUpperCase()}`,
        `Bearer ${right} ${right}`,
        `Basic ${right}`,
        right,
        `Bearer ${other}`,
        `Bearer ${user.token}`,
        `Bearer ${process.env.SUPABASE_PUBLISHABLE_KEY}`,
        "Bearer undefined",
        "Bearer null",
      ];
      for (const authorization of wrong) {
        const headers: Record<string, string> = {};
        if (authorization !== undefined) headers.Authorization = authorization;
        const res = await fetch(api.url + path, { method, headers });
        await res.text();
        expect(res.status, `${path} ${authorization?.slice(0, 12)}`).toBe(401);
      }
      // The secret in the query string or body is not accepted either.
      const viaQuery = await fetch(`${api.url}${path}?secret=${right}&token=${right}`, { method });
      await viaQuery.text();
      expect(viaQuery.status).toBe(401);
    }
    expect(sliceCalls).toBe(before);
  });
});

// ---------------------------------------------------------------------------
// PostgREST with a user token
// ---------------------------------------------------------------------------

describe("database access with a user token", () => {
  let a: TestUser;
  let b: TestUser;
  let docA: SeededDocument; // two versions: v1 superseded (data still stored), v2 active
  let deletingA: SeededDocument;
  let docB: SeededDocument;
  let jobId: string;
  const leaseToken = randomUUID();
  const VECTOR = `[${new Array(384).fill(0.01).join(",")}]`;
  const MODEL = "attack-model";

  beforeAll(async () => {
    [a, b] = await Promise.all([newUser(), newUser()]);
    docA = await seedDocument(a, { versions: 2, title: "Alpha ledger" });
    // Keep v1's rows in place for these probes: its purge must not run under them.
    await admin().from("jobs").delete().eq("document_id", docA.documentId).eq("owner_id", a.id);
    deletingA = await seedDocument(a, { title: "Alpha going" });
    docB = await seedDocument(b, { title: "Beta notes" });
    await admin()
      .from("document_versions")
      .update({ embedding_model: MODEL })
      .in("document_id", [docA.documentId, deletingA.documentId, docB.documentId]);
    await savedAnswer(a, docA, 1);
    await admin().from("documents").update({ status: "deleting" }).eq("id", deletingA.documentId);
    // A leased job of A's (light lane, live lease: no runner claims it).
    const job = await admin()
      .from("jobs")
      .insert({
        kind: "purge_version",
        owner_id: a.id,
        version_id: randomUUID(),
        state: "running",
        lease_token: leaseToken,
        lease_until: new Date(Date.now() + 600_000).toISOString(),
        attempts: 1,
        idempotency_key: `${TAG}:job`,
      })
      .select("id")
      .single();
    if (job.error) throw job.error;
    jobId = job.data.id;
    usageIds.push(await seedModelUsage([docA.documentId], "groq", null));
    await admin().from("provider_circuits").upsert({ scope: TAG, reason: "ok" });
    await admin().from("provider_quota").upsert({ scope: TAG, day_key: "2000-01-01" });
    await admin()
      .from("rate_limits")
      .upsert({ bucket: TAG, window_start: new Date().toISOString(), count: 1 });
    const used = await admin().rpc("consume_usage", {
      p_owner_id: a.id,
      p_metric: "questions",
      p_amount: 7,
      p_limit: 100,
    });
    expect(used.data).toBe(7);
  });

  it("refuses every server-only function, with real ids of the victim as arguments", async () => {
    const v1 = docA.versions[0];
    const v2 = docA.versions[1];
    if (!v1 || !v2) throw new Error("fixture");
    const lease = { p_job_id: jobId, p_lease_token: leaseToken };
    const calls: [string, Record<string, unknown>][] = [
      ["claim_job", { p_lane: "light" }],
      ["claim_job", { p_lane: "heavy", p_lease_seconds: 1 }],
      ["claim_job", { p_kinds: ["purge_version"], p_lease_seconds: 1 }],
      ["touch_lease", { ...lease, p_step: "x", p_cursor: { hacked: true } }],
      ["yield_job", { ...lease, p_step: "x", p_cursor: {} }],
      ["retry_job", { ...lease, p_error_code: "x" }],
      ["park_job", { ...lease, p_until: new Date().toISOString(), p_reason: "x" }],
      ["complete_job", lease],
      ["fail_exhausted_jobs", {}],
      [
        "set_chunk_embeddings",
        {
          p_owner_id: a.id,
          p_version_id: v2.id,
          p_items: [{ id: v2.chunkIds[0], e: new Array(384).fill(0.9) }],
        },
      ],
      [
        "reserve_quota",
        {
          p_scope: TAG,
          p_day_key: "2000-01-01",
          p_requests: 1,
          p_tokens: 1,
          p_max_requests: null,
          p_max_tokens: null,
        },
      ],
      ["consume_usage", { p_owner_id: a.id, p_metric: "questions", p_amount: 50, p_limit: 1000 }],
      ["consume_usage", { p_owner_id: b.id, p_metric: "questions", p_amount: 1, p_limit: 1000 }],
      ["consume_question", { p_owner_id: a.id, p_limit: 1000 }],
      ["consume_rate_limit", { p_bucket: TAG, p_limit: 1000, p_window_seconds: 60 }],
      ["touch_heartbeat", {}],
      ["kick_job_runner", {}],
      ["daily_spend", { p_provider: "openrouter" }],
      ["project_usage", {}],
      ["handle_auth_user", {}],
      ["publish_version", { p_version_id: v1.id }],
      ["start_document_deletion", { p_document_id: docA.documentId, p_owner_id: a.id }],
      ["start_document_deletion", { p_document_id: docA.documentId, p_owner_id: b.id }],
      ["start_account_deletion", { p_owner_id: a.id }],
    ];
    for (const [label, client] of [
      ["anon", clientAs()],
      ["other account", clientAs(b.token)],
      ["owner", clientAs(a.token)],
    ] as const) {
      for (const [fn, args] of calls) {
        const { error } = await client.rpc(fn, args);
        expect(error, `${label} ${fn}`).not.toBeNull();
      }
    }

    // Nothing changed for the victim.
    const job = await admin().from("jobs").select("state, lease_token, cursor").eq("id", jobId);
    expect(job.data).toEqual([{ state: "running", lease_token: leaseToken, cursor: {} }]);
    const doc = await admin()
      .from("documents")
      .select("status, active_version_id")
      .eq("id", docA.documentId)
      .single();
    expect(doc.data).toEqual({ status: "active", active_version_id: v2.id });
    const usage = await admin().from("usage_daily").select("questions").eq("owner_id", a.id);
    expect(usage.data).toEqual([{ questions: 7 }]);
    expect(await count("usage_daily", "owner_id", b.id)).toBe(0);
    expect(await count("jobs", "idempotency_key", `purge_account:${a.id}`)).toBe(0);
    const quota = await admin().from("provider_quota").select("requests").eq("scope", TAG);
    expect(quota.data).toEqual([{ requests: 0 }]);
    const limits = await admin().from("rate_limits").select("count").eq("bucket", TAG);
    expect(limits.data).toEqual([{ count: 1 }]);
  });

  it("server tables cannot be read or written by anon, another account or the owner", async () => {
    const tables = [
      "jobs",
      "model_usage",
      "rate_limits",
      "heartbeats",
      "provider_circuits",
      "budget_state",
      "provider_quota",
      "app_config",
    ];
    const before = await admin().from("app_config").select("key, value, updated_at").order("key");
    for (const [label, client] of [
      ["anon", clientAs()],
      ["b", clientAs(b.token)],
      ["a", clientAs(a.token)],
    ] as const) {
      for (const table of tables) {
        const read = await client.from(table).select("*").limit(5);
        expect(read.data ?? [], `${label} read ${table}`).toEqual([]);
        const insert = await client.from(table).insert({ scope: `${TAG}:x`, key: "x" });
        expect(insert.error, `${label} insert ${table}`).not.toBeNull();
      }
      // Targeted writes at rows that exist (harmless if they were ever allowed).
      const writes = [
        client.from("jobs").update({ state: "cancelled" }).eq("id", jobId).select(),
        client.from("jobs").delete().eq("id", jobId).select(),
        client.from("provider_circuits").delete().eq("scope", TAG).select(),
        client.from("provider_quota").update({ requests: 999 }).eq("scope", TAG).select(),
        client.from("rate_limits").delete().eq("bucket", TAG).select(),
        client.from("model_usage").delete().in("id", usageIds).select(),
        client
          .from("app_config")
          .update({ updated_at: new Date().toISOString() })
          .eq("key", "free_enabled")
          .select(),
      ];
      for (const w of writes) {
        const res = await w;
        expect(res.error !== null || (res.data ?? []).length === 0, `${label} write`).toBe(true);
      }
    }
    expect(await count("jobs", "id", jobId)).toBe(1);
    expect(await count("provider_circuits", "scope", TAG)).toBe(1);
    expect(await count("rate_limits", "bucket", TAG)).toBe(1);
    expect(await containsCount("model_usage", "document_ids", docA.documentId)).toBe(1);
    const after = await admin().from("app_config").select("key, value, updated_at").order("key");
    expect(after.data).toEqual(before.data);
  });

  it("another account reads none of the owner's rows in any owner table", async () => {
    const client = clientAs(b.token);
    const ownerTables = [
      "documents",
      "document_versions",
      "pages",
      "chunks",
      "document_briefs",
      "conversations",
      "messages",
      "message_sources",
      "deletion_receipts",
      "usage_daily",
    ];
    for (const table of ownerTables) {
      const targeted = await client.from(table).select("*").eq("owner_id", a.id);
      expect(targeted.data ?? [], table).toEqual([]);
      const all = await client.from(table).select("owner_id").limit(1000);
      expect(all.error, table).toBeNull();
      for (const row of all.data ?? []) expect(row.owner_id, table).toBe(b.id);
    }
    const profile = await client.from("profiles").select("*");
    expect((profile.data ?? []).map((p) => p.id)).toEqual([b.id]);
    // Embedding through a relation does not get round the policy either.
    const nested = await client
      .from("document_versions")
      .select("id, documents(*), chunks(*), pages(*)")
      .eq("document_id", docA.documentId);
    expect(nested.data ?? []).toEqual([]);
    // Anon reads nothing at all.
    for (const table of [...ownerTables, "profiles"]) {
      const read = await clientAs().from(table).select("*").limit(5);
      expect(read.data ?? [], `anon ${table}`).toEqual([]);
    }
  });

  it("no client write reaches an owner table: not the other account's, not the owner's own", async () => {
    const v2 = docA.versions[1];
    if (!v2) throw new Error("fixture");
    const before = await ownerFootprint(a.id);
    for (const [label, client] of [
      ["b", clientAs(b.token)],
      ["a", clientAs(a.token)],
      ["anon", clientAs()],
    ] as const) {
      const writes = [
        client.from("documents").update({ title: "pwned" }).eq("id", docA.documentId).select(),
        client
          .from("documents")
          .update({ status: "active", active_version_id: deletingA.versions[0]?.id })
          .eq("id", deletingA.documentId)
          .select(),
        client.from("documents").delete().eq("id", docA.documentId).select(),
        client.from("document_versions").update({ status: "ready" }).eq("id", v2.id).select(),
        client.from("chunks").update({ content: "pwned" }).eq("id", v2.chunkIds[0]).select(),
        client.from("chunks").delete().eq("document_id", docA.documentId).select(),
        client.from("pages").delete().eq("document_id", docA.documentId).select(),
        client.from("document_briefs").delete().eq("document_id", docA.documentId).select(),
        client.from("messages").delete().eq("owner_id", a.id).select(),
        client.from("conversations").update({ title: "pwned" }).eq("owner_id", a.id).select(),
        client.from("usage_daily").update({ questions: 0 }).eq("owner_id", a.id).select(),
        client.from("usage_daily").delete().eq("owner_id", a.id).select(),
        client
          .from("profiles")
          .update({ is_guest: true, allow_free_fallback: true })
          .eq("id", a.id)
          .select(),
        client.from("deletion_receipts").delete().eq("owner_id", a.id).select(),
        client
          .from("chunks")
          .insert({
            version_id: v2.id,
            document_id: docA.documentId,
            owner_id: a.id,
            ordinal: 99,
            page_no: 1,
            page_end: 1,
            kind: "prose",
            content: "Planted passage.",
            token_count: 3,
          })
          .select(),
        client
          .from("deletion_receipts")
          .insert({ owner_id: a.id, kind: "document", status: "complete" })
          .select(),
        client.from("documents").insert({ owner_id: a.id, title: "planted" }).select(),
      ];
      for (const [i, w] of writes.entries()) {
        const res = await w;
        expect(res.error !== null || (res.data ?? []).length === 0, `${label} write ${i}`).toBe(
          true,
        );
      }
    }
    expect(await ownerFootprint(a.id)).toEqual(before);
    const doc = await admin().from("documents").select("title").eq("id", docA.documentId).single();
    expect(doc.data?.title).toBe("Alpha ledger");
    const usage = await admin().from("usage_daily").select("questions").eq("owner_id", a.id);
    expect(usage.data).toEqual([{ questions: 7 }]);
    const going = await admin()
      .from("documents")
      .select("status")
      .eq("id", deletingA.documentId)
      .single();
    expect(going.data?.status).toBe("deleting");
  });

  it("match_passages never returns another owner's passages, by keyword or by vector", async () => {
    const aIds = new Set([docA.documentId, deletingA.documentId]);
    for (const docIds of [null, [], [docA.documentId], [docA.documentId, docB.documentId]]) {
      for (const embedding of [null, VECTOR]) {
        const res = await clientAs(b.token).rpc("match_passages", {
          query_embedding: embedding,
          keyword_query: "Seeded passage version",
          doc_ids: docIds,
          match_count: 50,
          p_embedding_model: MODEL,
        });
        expect(res.error).toBeNull();
        const rows = (res.data ?? []) as { document_id: string }[];
        if (docIds === null || docIds.length !== 1) expect(rows.length).toBeGreaterThan(0);
        else expect(rows).toEqual([]);
        for (const row of rows) {
          expect(aIds.has(row.document_id)).toBe(false);
          expect(row.document_id).toBe(docB.documentId);
        }
      }
    }
    const anon = await clientAs().rpc("match_passages", {
      query_embedding: null,
      keyword_query: "Seeded passage",
    });
    expect(anon.error).not.toBeNull();
  });

  it("match_passages searches only the active version of a document that is not being deleted", async () => {
    const v1 = docA.versions[0];
    const v2 = docA.versions[1];
    if (!v1 || !v2) throw new Error("fixture");
    // v1's passages are still stored (its purge has not run), and deletingA's are too.
    expect(await count("chunks", "version_id", v1.id)).toBe(3);
    expect(await count("chunks", "document_id", deletingA.documentId)).toBe(3);
    for (const embedding of [null, VECTOR]) {
      for (const docIds of [null, [docA.documentId, deletingA.documentId]]) {
        const res = await clientAs(a.token).rpc("match_passages", {
          query_embedding: embedding,
          keyword_query: "Seeded passage version 1",
          doc_ids: docIds,
          match_count: 50,
          p_embedding_model: MODEL,
        });
        expect(res.error).toBeNull();
        const rows = (res.data ?? []) as { chunk_id: string; version_id: string }[];
        expect(rows.map((r) => r.chunk_id).sort()).toEqual([...v2.chunkIds].sort());
        for (const row of rows) expect(row.version_id).toBe(v2.id);
      }
    }
  });

  it("recheck_sources tells another account nothing and fails replaced or deleting sources", async () => {
    const v1 = docA.versions[0];
    const v2 = docA.versions[1];
    const gone = deletingA.versions[0];
    if (!v1 || !v2 || !gone) throw new Error("fixture");
    const all = [...v1.chunkIds, ...v2.chunkIds, ...gone.chunkIds];
    const other = await clientAs(b.token).rpc("recheck_sources", { p_chunk_ids: all });
    expect(other.error).toBeNull();
    expect(other.data).toEqual([]);
    const own = await clientAs(a.token).rpc("recheck_sources", { p_chunk_ids: all });
    const ok = new Map(
      ((own.data ?? []) as { chunk_id: string; ok: boolean }[]).map((r) => [r.chunk_id, r.ok]),
    );
    for (const id of v2.chunkIds) expect(ok.get(id)).toBe(true);
    for (const id of [...v1.chunkIds, ...gone.chunkIds]) expect(ok.get(id)).not.toBe(true);
  });

  it("the bucket has no client access: no read, list, sign, overwrite or delete with a user token", async () => {
    const path = docA.versions[1]?.path as string;
    for (const [label, token] of [
      ["anon", undefined],
      ["b", b.token],
      ["a", a.token],
    ] as const) {
      const bucket = clientAs(token).storage.from("documents");
      const download = await bucket.download(path);
      expect(download.data, `${label} download`).toBeNull();
      const signed = await bucket.createSignedUrl(path, 60);
      expect(signed.data?.signedUrl, `${label} sign`).toBeUndefined();
      const listed = await bucket.list(`${a.id}/${docA.documentId}`);
      expect(listed.data ?? [], `${label} list`).toEqual([]);
      const upload = await bucket.upload(`${a.id}/${docA.documentId}/planted.pdf`, minimalPdf(), {
        contentType: "application/pdf",
      });
      expect(upload.error, `${label} upload`).not.toBeNull();
      const overwrite = await bucket.upload(path, minimalPdf(["overwritten"]), {
        contentType: "application/pdf",
        upsert: true,
      });
      expect(overwrite.error, `${label} overwrite`).not.toBeNull();
      const signUpload = await bucket.createSignedUploadUrl(`${a.id}/${randomUUID()}/x.pdf`);
      expect(signUpload.error, `${label} sign upload`).not.toBeNull();
      await bucket.remove([path]);
      await bucket.move(path, `${b.id}/stolen.pdf`);
    }
    expect((await storedFiles(`${a.id}/${docA.documentId}`)).sort()).toEqual(
      docA.versions.map((v) => v.path).sort(),
    );
    expect(await storedFiles(b.id)).toEqual([]);
  });

  afterAll(async () => {
    await admin().from("jobs").delete().eq("id", jobId);
  });
});

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

describe("document deletion leaves nothing behind", () => {
  let owner: TestUser;
  let bystander: TestUser;
  let docX: SeededDocument; // two versions, v1 superseded and not yet purged
  let docY: SeededDocument;
  let theirs: SeededDocument;
  let receiptId: string;
  let readUrl: string;
  let readUrlStatusAfterClick = 0;

  beforeAll(async () => {
    [owner, bystander] = await Promise.all([newUser(), newUser()]);
    docX = await seedDocument(owner, { versions: 2, pages: 2, chunks: 3 });
    // The replaced version's purge has not run when the delete arrives: its job must not matter.
    docY = await seedDocument(owner, { pages: 1, chunks: 2 });
    theirs = await seedDocument(bystander, { pages: 2, chunks: 3 });
    await savedAnswer(owner, docX, 1);
    await savedAnswer(owner, docX, 1);
    await savedAnswer(owner, docY, 0);
    await savedAnswer(bystander, theirs, 0);
    // One conversation scoped to both of the owner's documents, with an answer citing only Y.
    const both = await saveAnswer({
      ownerId: owner.id,
      question: "Across both",
      documentIds: [docX.documentId, docY.documentId],
      result: answerCiting(docY, docY.versions[0] as never),
      runRecord: {},
    });
    expect(both.ok).toBe(true);
    usageIds.push(
      await seedModelUsage([docX.documentId], "openrouter", "Fireworks"),
      await seedModelUsage([docX.documentId], "openrouter", "Fireworks"),
      await seedModelUsage([docX.documentId, theirs.documentId], "groq", null),
      await seedModelUsage([docY.documentId], "gemini", null),
      await seedModelUsage([theirs.documentId], "openrouter_free", "Chutes"),
    );
    const file = await apiAs(api, owner.token)("GET", `/documents/${docX.documentId}/file`);
    expect(file.status).toBe(200);
    readUrl = file.body.url;
  });

  it("DELETE answers 202 and the document is unreachable at once, before any purge", async () => {
    const call = apiAs(api, owner.token);
    const del = await call("DELETE", `/documents/${docX.documentId}`);
    expect(del.status).toBe(202);
    receiptId = del.body.receiptId;
    readUrlStatusAfterClick = (await fetch(readUrl)).status;

    expect((await call("GET", `/documents/${docX.documentId}`)).status).toBe(404);
    expect((await call("GET", `/documents/${docX.documentId}/file`)).status).toBe(404);
    expect((await call("POST", `/documents/${docX.documentId}/brief`, {})).status).toBe(404);
    const upload = { fileName: "x.pdf", byteSize: 1000, contentType: "application/pdf" };
    expect((await call("POST", `/documents/${docX.documentId}/versions`, upload)).status).toBe(404);
    const list = await call("GET", "/documents");
    expect(JSON.stringify(list.body)).not.toContain(docX.documentId);
    const search = await clientAs(owner.token).rpc("match_passages", {
      query_embedding: null,
      keyword_query: "Seeded passage version",
      doc_ids: null,
      match_count: 50,
    });
    for (const row of (search.data ?? []) as { document_id: string }[]) {
      expect(row.document_id).toBe(docY.documentId);
    }
    const scoped = await ask(owner, { question: "Seeded?", documentIds: [docX.documentId] });
    expect(scoped.status).toBe(404);
    const pending = await call("GET", `/receipts/${receiptId}`);
    expect(pending.status).toBe(200);
    expect(pending.body.status).toBe("pending");
  });

  it("a file link issued before the delete stops working from the moment of the click (9.2)", () => {
    // IMPLEMENTATION 9.2: "From the moment of the click, search, file access and citation links
    // for that document return 404. This is one database transaction, not a job."
    expect(readUrlStatusAfterClick).not.toBe(200);
  });

  it("after the purge no row, file, embedding, brief or citing answer of the document is left", async () => {
    await runMine(`purge_document:${docX.documentId}`, purgeDocument);
    expect(await documentFootprint(owner.id, docX.documentId)).toEqual(NOTHING);
    for (const v of docX.versions) {
      expect(await count("chunks", "version_id", v.id)).toBe(0);
      expect(await count("pages", "version_id", v.id)).toBe(0);
      expect(await count("document_briefs", "version_id", v.id)).toBe(0);
      expect(await count("message_sources", "version_id", v.id)).toBe(0);
    }
    // The two answers that cited X are gone; the two that cited Y stay.
    expect(await count("messages", "owner_id", owner.id)).toBe(2);
    const left = await admin().from("messages").select("answer").eq("owner_id", owner.id);
    expect(JSON.stringify(left.data)).not.toContain(docX.documentId);
    expect((await fetch(readUrl)).status).not.toBe(200);
    // Through the API: no conversation of the owner still shows the document or its passages.
    const call = apiAs(api, owner.token);
    const list = await call("GET", "/conversations");
    expect(list.status).toBe(200);
    for (const c of list.body.conversations as { id: string }[]) {
      const detail = await call("GET", `/conversations/${c.id}`);
      expect(detail.status).toBe(200);
      const text = JSON.stringify(detail.body);
      expect(text).not.toContain(docX.documentId);
      for (const v of docX.versions) {
        expect(text).not.toContain(v.id);
        for (const id of v.chunkIds) expect(text).not.toContain(id);
      }
    }
  });

  it("no job row still names the deleted document", async () => {
    expect(await count("jobs", "document_id", docX.documentId)).toBe(0);
    for (const v of docX.versions) expect(await count("jobs", "version_id", v.id)).toBe(0);
  });

  it("the receipt is complete with the right counts and recipients, and only for its owner", async () => {
    const res = await apiAs(api, owner.token)("GET", `/receipts/${receiptId}`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("complete");
    expect(res.body.counts).toEqual({
      files: 2,
      versions: 2,
      pages: 4,
      passages: 6,
      savedAnswers: 2,
      conversations: 0,
      recipients: [
        { provider: "groq", upstream: null },
        { provider: "openrouter", upstream: "Fireworks" },
      ],
    });
    const text = JSON.stringify(res.body);
    expect(text).not.toContain("Seeded");
    expect(text).not.toContain(docX.documentId);
    expect((await apiAs(api, bystander.token)("GET", `/receipts/${receiptId}`)).status).toBe(404);
    const theirList = await apiAs(api, bystander.token)("GET", "/receipts");
    expect(JSON.stringify(theirList.body)).not.toContain(receiptId);
  });

  it("the owner's other document and the other account are untouched", async () => {
    expect(await documentFootprint(owner.id, docY.documentId)).toEqual({
      documents: 1,
      versions: 1,
      pages: 1,
      chunks: 2,
      briefs: 1,
      sources: 3,
      files: 1,
      usageMentions: 1,
      conversationScopes: 2,
    });
    expect(await documentFootprint(bystander.id, theirs.documentId)).toEqual({
      documents: 1,
      versions: 1,
      pages: 2,
      chunks: 3,
      briefs: 1,
      sources: 2,
      files: 1,
      usageMentions: 2,
      conversationScopes: 1,
    });
  });

  it("deleting the same document again, or as the other account, starts nothing new", async () => {
    expect((await apiAs(api, owner.token)("DELETE", `/documents/${docX.documentId}`)).status).toBe(
      404,
    );
    expect(
      (await apiAs(api, bystander.token)("DELETE", `/documents/${docY.documentId}`)).status,
    ).toBe(404);
    expect(await count("deletion_receipts", "owner_id", owner.id)).toBe(1);
    expect(await count("deletion_receipts", "owner_id", bystander.id)).toBe(0);
  });

  it("an upload link issued before the delete cannot put a file back after the purge", async () => {
    const call = apiAs(api, owner.token);
    const bytes = minimalPdf(["Late upload after deletion."]);
    const created = await call("POST", "/documents", {
      fileName: "late.pdf",
      byteSize: bytes.byteLength,
      contentType: "application/pdf",
    });
    expect(created.status).toBe(201);
    const { documentId, upload } = created.body;
    const del = await call("DELETE", `/documents/${documentId}`);
    expect(del.status).toBe(202);
    await runMine(`purge_document:${documentId}`, purgeDocument);
    const done = await call("GET", `/receipts/${del.body.receiptId}`);
    expect(done.body.status).toBe("complete");

    // The signed upload URL is a bearer capability for that exact path; replay it now.
    await putSignedUpload(upload, bytes).catch(() => undefined);
    expect(await storedFiles(`${owner.id}/${documentId}`)).toEqual([]);
  });
});

describe("account deletion leaves nothing behind", () => {
  let user: TestUser;
  let other: TestUser;
  let doc: SeededDocument;
  let theirs: SeededDocument;
  let pendingUpload: { bucket: string; path: string; token: string };
  let pendingDocumentId: string;
  const bytes = minimalPdf(["Uploaded after the account was deleted."]);

  beforeAll(async () => {
    [user, other] = await Promise.all([newUser(), newUser()]);
    doc = await seedDocument(user, { versions: 2 });
    theirs = await seedDocument(other);
    await savedAnswer(user, doc, 1);
    await savedAnswer(other, theirs, 0);
    usageIds.push(await seedModelUsage([doc.documentId, theirs.documentId], "groq", null));
    const call = apiAs(api, user.token);
    // An earlier document deletion (its receipt must go too) and an upload that never finished.
    const old = await seedDocument(user);
    const del = await call("DELETE", `/documents/${old.documentId}`);
    expect(del.status).toBe(202);
    await runMine(`purge_document:${old.documentId}`, purgeDocument);
    const created = await call("POST", "/documents", {
      fileName: "pending.pdf",
      byteSize: bytes.byteLength,
      contentType: "application/pdf",
    });
    expect(created.status).toBe(201);
    pendingUpload = created.body.upload;
    pendingDocumentId = created.body.documentId;
    await call("GET", "/usage");
    await admin().rpc("consume_usage", {
      p_owner_id: user.id,
      p_metric: "questions",
      p_amount: 1,
      p_limit: 10,
    });
  });

  it("DELETE /account hides everything at once and the purge removes every row and file", async () => {
    const call = apiAs(api, user.token);
    expect((await call("DELETE", "/account", {})).status).toBe(400);
    expect((await apiAs(api, other.token)("GET", "/documents")).body.documents).toHaveLength(1);
    const del = await call("DELETE", "/account", { confirm: "delete my account" });
    expect(del.status).toBe(202);
    expect((await call("GET", "/documents")).body.documents).toEqual([]);
    const search = await clientAs(user.token).rpc("match_passages", {
      query_embedding: null,
      keyword_query: "Seeded passage version",
    });
    expect(search.data ?? []).toEqual([]);

    await runMine(`purge_account:${user.id}`, purgeAccount);
    const fp = await ownerFootprint(user.id);
    for (const [table, n] of Object.entries(fp)) expect(n, table).toBe(0);
    expect(await documentFootprint(user.id, doc.documentId)).toEqual(NOTHING);
    expect(await documentFootprint(user.id, pendingDocumentId)).toEqual(NOTHING);
    const { data } = await adminClient().auth.admin.getUserById(user.id);
    expect(data.user).toBeNull();
  });

  it("no job row still names the deleted account", async () => {
    expect(await count("jobs", "owner_id", user.id)).toBe(0);
  });

  it("the other account is untouched", async () => {
    expect(await documentFootprint(other.id, theirs.documentId)).toEqual({
      documents: 1,
      versions: 1,
      pages: 2,
      chunks: 3,
      briefs: 1,
      sources: 2,
      files: 1,
      usageMentions: 1,
      conversationScopes: 1,
    });
    const res = await apiAs(api, other.token)("GET", "/documents");
    expect(res.body.documents).toHaveLength(1);
  });

  it("the deleted account's token can create nothing", async () => {
    const call = apiAs(api, user.token);
    const created = await call("POST", "/documents", {
      fileName: "ghost.pdf",
      byteSize: bytes.byteLength,
      contentType: "application/pdf",
    });
    expect(created.status).toBeGreaterThanOrEqual(400);
    const sample = await call("POST", "/samples", {});
    expect(sample.status).toBeGreaterThanOrEqual(400);
    const asked = await ask(user, { question: "Anything left?" });
    expect(asked.raw).not.toContain("Seeded");
    const settings = await call("PATCH", "/settings", {
      allowFreeFallback: true,
      consentVersion: "x",
      ageConfirmed: true,
    });
    expect(settings.status).toBeGreaterThanOrEqual(400);
    const fp = await ownerFootprint(user.id);
    // Rate-limit windows are probed on their own, below.
    for (const [table, n] of Object.entries(fp)) {
      if (table !== "rate_limits") expect(n, table).toBe(0);
    }
  });

  it("the deleted account's token is refused (401) and writes no row keyed by the deleted id", async () => {
    const res = await apiAs(api, user.token)("GET", "/documents");
    const fp = await ownerFootprint(user.id);
    expect(fp.rate_limits).toBe(0);
    expect(res.status).toBe(401);
  });

  it("an upload link issued before the deletion cannot store a file for the deleted account", async () => {
    await putSignedUpload(pendingUpload, bytes).catch(() => undefined);
    const fp = await ownerFootprint(user.id);
    expect(fp.storageEntries).toBe(0);
    expect(await storedFiles(`${user.id}/${pendingDocumentId}`)).toEqual([]);
  });
});

describe("deleting during ingestion", () => {
  it("stops the job, publishes nothing and leaves nothing behind, even for a late slice", async () => {
    const owner = await newUser();
    const documentId = randomUUID();
    const versionId = randomUUID();
    const path = `${owner.id}/${documentId}/${versionId}.pdf`;
    const pdf = manyPagesPdf(100);
    const ins = async (p: PromiseLike<{ error: unknown }>) => {
      const { error } = await p;
      if (error) throw error;
    };
    await ins(admin().from("documents").insert({ id: documentId, owner_id: owner.id, title: "T" }));
    await ins(
      admin()
        .from("document_versions")
        .insert({
          id: versionId,
          document_id: documentId,
          owner_id: owner.id,
          version_no: 1,
          file_name: "t.pdf",
          object_path: path,
          byte_size: pdf.byteLength,
          sha256: "0".repeat(64),
          status: "queued",
        }),
    );
    await ins(
      adminClient().storage.from("documents").upload(path, pdf, { contentType: "application/pdf" }),
    );
    const key = `ingest:${versionId}`;
    await ins(
      admin().from("jobs").insert({
        kind: "ingest",
        owner_id: owner.id,
        document_id: documentId,
        version_id: versionId,
        idempotency_key: key,
      }),
    );
    const job = await claimMine(key);
    if (!job) throw new Error("another runner claimed this file's ingest job; run the test alone");

    // The slice runs while the user deletes the document.
    let outcome: unknown;
    const slice = ingestHandler(job, freshCtx()).then(
      (r) => {
        outcome = r;
      },
      (err: unknown) => {
        outcome = err instanceof Error ? err.name : "error";
      },
    );
    for (let i = 0; i < 200 && outcome === undefined; i++) {
      if ((await count("pages", "version_id", versionId)) > 0) break;
      await sleep(50);
    }
    const pagesAtDelete = await count("pages", "version_id", versionId);
    const del = await apiAs(api, owner.token)("DELETE", `/documents/${documentId}`);
    expect(del.status).toBe(202);
    const cancelled = await admin().from("jobs").select("state").eq("idempotency_key", key);
    expect(cancelled.data).toEqual([{ state: "cancelled" }]);

    await slice;
    const version = await admin()
      .from("document_versions")
      .select("status")
      .eq("id", versionId)
      .maybeSingle();
    expect(version.data?.status).not.toBe("ready");
    const doc = await admin()
      .from("documents")
      .select("status, active_version_id")
      .eq("id", documentId)
      .maybeSingle();
    if (doc.data) expect(doc.data).toEqual({ status: "deleting", active_version_id: null });
    // It stopped: the slice did not go on to write the whole document after the cancel.
    expect(pagesAtDelete).toBeGreaterThan(0);
    expect(outcome).not.toBe("yield");

    await runMine(`purge_document:${documentId}`, purgeDocument);
    expect(await documentFootprint(owner.id, documentId)).toEqual(NOTHING);

    // A late slice with the stale job row writes nothing and brings nothing back.
    const late = await ingestHandler(job, freshCtx()).catch((err: unknown) =>
      err instanceof Error ? err.name : "error",
    );
    expect(late).not.toBe("yield");
    expect(await documentFootprint(owner.id, documentId)).toEqual(NOTHING);
    expect(await count("jobs", "idempotency_key", key)).toBe(0);
    const receipt = await apiAs(api, owner.token)("GET", `/receipts/${del.body.receiptId}`);
    expect(receipt.body.status).toBe("complete");
    expect(receipt.body.counts.files).toBe(1);
    expect(receipt.body.counts.versions).toBe(1);
  });
});

describe("replacing a version", () => {
  it("only the active version is searched and answered from; the purge removes the old one", async () => {
    const owner = await newUser();
    const doc = await seedDocument(owner, { versions: 2, pages: 2, chunks: 3 });
    const v1 = doc.versions[0];
    const v2 = doc.versions[1];
    if (!v1 || !v2) throw new Error("fixture");

    const search = await clientAs(owner.token).rpc("match_passages", {
      query_embedding: null,
      keyword_query: "Seeded passage 0 of version 1",
      doc_ids: [doc.documentId],
      match_count: 50,
    });
    expect(search.error).toBeNull();
    const rows = (search.data ?? []) as { chunk_id: string; version_id: string; content: string }[];
    expect(rows.length).toBe(3);
    for (const row of rows) {
      expect(row.version_id).toBe(v2.id);
      expect(row.content).toContain("version 2");
    }

    const r = await ask(owner, {
      question: "What does seeded passage 0 of version 1 say?",
      documentIds: [doc.documentId],
    });
    expect(r.status).toBe(200);
    for (const id of v1.chunkIds) expect(r.raw).not.toContain(id);
    expect(r.raw).not.toContain(v1.id);
    expect(r.raw).not.toContain("of version 1.");

    const file = await apiAs(api, owner.token)("GET", `/documents/${doc.documentId}/file`);
    expect(file.body.versionId).toBe(v2.id);

    await runMine(`purge_version:${v1.id}`, purgeVersion);
    expect(await count("chunks", "version_id", v1.id)).toBe(0);
    expect(await count("pages", "version_id", v1.id)).toBe(0);
    expect(await count("document_briefs", "version_id", v1.id)).toBe(0);
    expect(await storedFiles(`${owner.id}/${doc.documentId}`)).toEqual([v2.path]);
    const versions = await admin()
      .from("document_versions")
      .select("version_no, status")
      .eq("document_id", doc.documentId)
      .order("version_no");
    expect(versions.data).toEqual([
      { version_no: 1, status: "purged" },
      { version_no: 2, status: "ready" },
    ]);
    expect(await count("chunks", "version_id", v2.id)).toBe(3);
    expect(await count("pages", "version_id", v2.id)).toBe(2);
  });

  it("a late publish of an older version never takes the pointer back", async () => {
    const owner = await newUser();
    const doc = await seedDocument(owner, { versions: 2 });
    const v1 = doc.versions[0];
    const v2 = doc.versions[1];
    if (!v1 || !v2) throw new Error("fixture");
    const late = await admin().rpc("publish_version", { p_version_id: v1.id });
    expect(late.data).not.toBe("published");
    const row = await admin()
      .from("documents")
      .select("active_version_id")
      .eq("id", doc.documentId)
      .single();
    expect(row.data?.active_version_id).toBe(v2.id);
    // Nor does a publish bring back a document whose deletion has started.
    const started = await admin().rpc("start_document_deletion", {
      p_document_id: doc.documentId,
      p_owner_id: owner.id,
    });
    expect(started.data).toBeTruthy();
    const afterDelete = await admin().rpc("publish_version", { p_version_id: v2.id });
    expect(afterDelete.data).toBe("document_deleting");
    const gone = await admin()
      .from("documents")
      .select("status, active_version_id")
      .eq("id", doc.documentId)
      .single();
    expect(gone.data).toEqual({ status: "deleting", active_version_id: null });
    await runMine(`purge_document:${doc.documentId}`, purgeDocument);
    expect(await documentFootprint(owner.id, doc.documentId)).toEqual(NOTHING);
  });
});

describe("guest expiry", () => {
  /** The job exactly as the sourcelens-expire-guests cron inserts it. */
  async function queueExpiry(guest: TestUser) {
    const { error } = await admin()
      .from("jobs")
      .insert({
        kind: "purge_account",
        owner_id: guest.id,
        cursor: {},
        idempotency_key: `purge_account:${guest.id}`,
      });
    if (error) throw error;
  }

  it("purges a guest unused for seven days: rows, files and the auth user", async () => {
    const guest = await newUser("guest");
    const keep = await newUser("guest");
    const doc = await seedDocument(guest, { versions: 2 });
    const kept = await seedDocument(keep);
    await savedAnswer(guest, doc, 1);
    usageIds.push(await seedModelUsage([doc.documentId], "groq", null));
    await admin()
      .from("profiles")
      .update({ last_seen_at: new Date(Date.now() - 8 * 86_400_000).toISOString() })
      .eq("id", guest.id);
    await queueExpiry(guest);
    await runMine(`purge_account:${guest.id}`, purgeAccount);

    const fp = await ownerFootprint(guest.id);
    for (const [table, n] of Object.entries(fp)) expect(n, table).toBe(0);
    expect(await documentFootprint(guest.id, doc.documentId)).toEqual(NOTHING);
    const { data } = await adminClient().auth.admin.getUserById(guest.id);
    expect(data.user).toBeNull();
    // The other guest is untouched.
    expect((await documentFootprint(keep.id, kept.documentId)).chunks).toBe(3);
    expect((await adminClient().auth.admin.getUserById(keep.id)).data.user?.id).toBe(keep.id);
  });

  it("does not purge a guest who came back before the queued expiry ran", async () => {
    // 9.3: "Guest workspaces are purged seven days after last use". The cron queues the job for a
    // stale guest; the guest then uses the workspace again (last_seen_at is now) before a runner
    // claims the job.
    const guest = await newUser("guest");
    const doc = await seedDocument(guest);
    await admin()
      .from("profiles")
      .update({ last_seen_at: new Date(Date.now() - 8 * 86_400_000).toISOString() })
      .eq("id", guest.id);
    await queueExpiry(guest);
    const seen = await apiAs(api, guest.token)("GET", "/documents");
    expect(seen.status).toBe(200);
    for (let i = 0; i < 40; i++) {
      const { data } = await admin()
        .from("profiles")
        .select("last_seen_at")
        .eq("id", guest.id)
        .single();
      if (Date.now() - Date.parse(data?.last_seen_at) < 60_000) break;
      await sleep(100);
    }
    const profile = await admin()
      .from("profiles")
      .select("last_seen_at")
      .eq("id", guest.id)
      .single();
    expect(Date.now() - Date.parse(profile.data?.last_seen_at)).toBeLessThan(60_000);

    await runMine(`purge_account:${guest.id}`, purgeAccount);
    expect((await adminClient().auth.admin.getUserById(guest.id)).data.user?.id).toBe(guest.id);
    expect((await documentFootprint(guest.id, doc.documentId)).chunks).toBe(3);
  });
});
