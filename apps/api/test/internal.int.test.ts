// Internal routes (DECISIONS.md 7.2, 9.1, 11): the job runner, the cron tick, the operator usage
// view and /ready. Each internal route is called with no secret, a wrong secret, a wrong-length
// secret, a secret meant for the other route, and the right one. The slice function is replaced
// by a stub, so these tests never claim jobs that other test files are using.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetEnvForTests } from "../src/config/env.js";
import { adminClient } from "../src/db/clients.js";
import type { SliceContext } from "../src/jobs/types.js";
import { setSliceRunnerForTests } from "../src/routes/internal.js";
import { apiAs, createTestUser, deleteTestUser, type RunningApi, startApi } from "./helpers.js";

const RUNNER_SECRET = randomBytes(32).toString("base64url");
const CRON_SECRET = randomBytes(32).toString("base64url");
const saved = {
  JOB_RUNNER_SECRET: process.env.JOB_RUNNER_SECRET,
  CRON_SECRET: process.env.CRON_SECRET,
  API_PUBLIC_URL: process.env.API_PUBLIC_URL,
};

function restore(key: keyof typeof saved) {
  if (saved[key] === undefined) delete process.env[key];
  else process.env[key] = saved[key];
}

let api: RunningApi;
const calls: SliceContext[] = [];
let release: (() => void) | undefined;

async function call(method: "GET" | "POST", path: string, authorization?: string) {
  const headers: Record<string, string> = {};
  if (authorization !== undefined) headers.Authorization = authorization;
  const res = await fetch(api.url + path, { method, headers });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as unknown) : undefined };
}

/** Every refused form of the secret. */
function wrongSecrets(right: string, other: string): (string | undefined)[] {
  return [
    undefined,
    "",
    "Bearer",
    `Bearer ${right.slice(0, -1)}${right.endsWith("A") ? "B" : "A"}`, // wrong, same length
    `Bearer ${right}x`, // wrong length
    "Bearer short",
    `Basic ${right}`,
    `Bearer ${other}`, // the other route's secret
  ];
}

beforeAll(async () => {
  api = await startApi();
  process.env.JOB_RUNNER_SECRET = RUNNER_SECRET;
  process.env.CRON_SECRET = CRON_SECRET;
  // The tick kicks the runner over HTTP: point it at this test server and its stub.
  process.env.API_PUBLIC_URL = api.url;
  resetEnvForTests();
});

beforeEach(() => {
  calls.length = 0;
  release = undefined;
  setSliceRunnerForTests(async (ctx) => {
    calls.push(ctx);
    await new Promise<void>((resolve) => {
      release = resolve;
      setTimeout(resolve, 2_000).unref();
    });
    return { ran: true, jobs: 0, chained: false };
  });
});

afterAll(async () => {
  release?.();
  setSliceRunnerForTests(null);
  restore("JOB_RUNNER_SECRET");
  restore("CRON_SECRET");
  restore("API_PUBLIC_URL");
  resetEnvForTests();
  await api?.close();
});

describe("POST /internal/jobs/run", () => {
  it("answers 401 to every wrong secret and runs nothing", async () => {
    for (const authorization of wrongSecrets(RUNNER_SECRET, CRON_SECRET)) {
      const res = await call("POST", "/internal/jobs/run", authorization);
      expect(res.status).toBe(401);
    }
    expect(calls).toHaveLength(0);
  });

  it("answers 401 when the secret is not configured, even to an empty bearer", async () => {
    delete process.env.JOB_RUNNER_SECRET;
    resetEnvForTests();
    try {
      expect((await call("POST", "/internal/jobs/run", "Bearer ")).status).toBe(401);
      expect((await call("POST", "/internal/jobs/run", "Bearer undefined")).status).toBe(401);
    } finally {
      process.env.JOB_RUNNER_SECRET = RUNNER_SECRET;
      resetEnvForTests();
    }
    expect(calls).toHaveLength(0);
  });

  it("answers 202 and runs one slice that stops about 270 s from now locally; 204 while it runs", async () => {
    const before = Date.now();
    const first = await call("POST", "/internal/jobs/run", `Bearer ${RUNNER_SECRET}`);
    expect(first.status).toBe(202);
    await new Promise((r) => setTimeout(r, 50));
    expect(calls).toHaveLength(1);
    const ctx = calls[0] as SliceContext;
    expect(ctx.stopAt).toBeGreaterThanOrEqual(before + 270_000);
    expect(ctx.stopAt).toBeLessThanOrEqual(Date.now() + 270_000);
    expect(ctx.signal.aborted).toBe(false);

    // Same instance, slice still running: 204, nothing claimed twice.
    const second = await call("POST", "/internal/jobs/run", `Bearer ${RUNNER_SECRET}`);
    expect(second.status).toBe(204);
    expect(calls).toHaveLength(1);

    // Once it ends, the next request runs a new slice.
    release?.();
    await new Promise((r) => setTimeout(r, 50));
    expect((await call("POST", "/internal/jobs/run", `Bearer ${RUNNER_SECRET}`)).status).toBe(202);
    await new Promise((r) => setTimeout(r, 50));
    expect(calls).toHaveLength(2);
    release?.();
  });
});

describe("GET /internal/cron/tick", () => {
  it("answers 401 to every wrong secret and touches nothing", async () => {
    const { data: before } = await adminClient().from("heartbeats").select("at").eq("id", 1);
    for (const authorization of wrongSecrets(CRON_SECRET, RUNNER_SECRET)) {
      expect((await call("GET", "/internal/cron/tick", authorization)).status).toBe(401);
    }
    const { data: after } = await adminClient().from("heartbeats").select("at").eq("id", 1);
    expect(after).toEqual(before);
  });

  it("touches the heartbeat, kicks the runner and prunes old rows", async () => {
    const db = adminClient();
    const old = new Date(Date.now() - 40 * 86_400_000).toISOString();
    const scope = `test:${randomBytes(6).toString("hex")}`;
    // Old quota counters go; a fresh one stays. A circuit closed for over 7 days goes; an open one stays.
    // Every row names the same columns: a bulk insert sends null, not the default, for a missing one.
    const seeded = await db.from("provider_quota").insert([
      { scope, day_key: "2026-11-01", updated_at: old },
      { scope, day_key: "2026-12-10", updated_at: new Date().toISOString() },
    ]);
    expect(seeded.error).toBeNull();
    await db.from("provider_circuits").insert([
      { scope: `${scope}:closed`, open_until: null, updated_at: old },
      {
        scope: `${scope}:open`,
        open_until: new Date(Date.now() + 3_600_000).toISOString(),
        updated_at: old,
      },
    ]);

    // model_usage over 30 days goes only when it names no document (8.7): a document's recipients
    // stay on record until its own purge.
    const usageRow = {
      provider: "openrouter",
      role: "writer",
      model: scope,
      slot: "or-writer",
      model_requested: scope,
      outcome: "ok",
      created_at: old,
    };
    const docId = "00000000-0000-4000-8000-000000000001";
    const usageSeed = await db.from("model_usage").insert([
      { ...usageRow, document_ids: [] },
      { ...usageRow, document_ids: [docId] },
    ]);
    expect(usageSeed.error).toBeNull();

    const started = Date.now();
    const res = await call("GET", "/internal/cron/tick", `Bearer ${CRON_SECRET}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });

    const { data: beat } = await db.from("heartbeats").select("at").eq("id", 1).single();
    expect(Date.parse(beat?.at ?? "")).toBeGreaterThanOrEqual(started - 5_000);

    const { data: quota } = await db.from("provider_quota").select("day_key").eq("scope", scope);
    expect(quota?.map((q) => q.day_key)).toEqual(["2026-12-10"]);
    const { data: circuits } = await db
      .from("provider_circuits")
      .select("scope")
      .like("scope", `${scope}:%`);
    expect(circuits?.map((c) => c.scope)).toEqual([`${scope}:open`]);
    const { data: usage } = await db.from("model_usage").select("document_ids").eq("model", scope);
    expect(usage).toEqual([{ document_ids: [docId] }]);
    await db.from("model_usage").delete().eq("model", scope);

    // The kick reached this server's runner route (stub).
    await new Promise((r) => setTimeout(r, 300));
    expect(calls.length).toBeGreaterThanOrEqual(1);
    release?.();

    await db.from("provider_quota").delete().eq("scope", scope);
    await db.from("provider_circuits").delete().like("scope", `${scope}:%`);
  });
});

describe("GET /internal/usage", () => {
  it("answers 401 to every wrong secret", async () => {
    for (const authorization of wrongSecrets(CRON_SECRET, RUNNER_SECRET)) {
      expect((await call("GET", "/internal/usage", authorization)).status).toBe(401);
    }
  });

  it("returns operator JSON without content or user ids", async () => {
    // A user with a queued job: the report counts it but never names the user or the document.
    const user = await createTestUser("user");
    try {
      const { data: job } = await adminClient()
        .from("jobs")
        .insert({ kind: "purge_document", owner_id: user.id, state: "cancelled" })
        .select("id")
        .single();
      const res = await call("GET", "/internal/usage", `Bearer ${CRON_SECRET}`);
      expect(res.status).toBe(200);
      const body = res.body as Record<string, unknown>;
      expect(Object.keys(body).sort()).toEqual(
        ["at", "budgetState", "openCircuits", "project", "queue", "spendToday"].sort(),
      );
      expect(body.queue).toMatchObject({ runnable: expect.any(Number) });
      const text = JSON.stringify(body);
      expect(text).not.toContain(user.id);
      if (job) expect(text).not.toContain(job.id);
      await adminClient().from("jobs").delete().eq("owner_id", user.id);
    } finally {
      await deleteTestUser(user);
    }
  });

  it("is not reachable with a user's access token", async () => {
    const user = await createTestUser("user");
    try {
      const res = await apiAs(api, user.token)("GET", "/internal/usage");
      expect(res.status).toBe(401);
    } finally {
      await deleteTestUser(user);
    }
  });
});

describe("GET /ready", () => {
  it("checks the database and configuration without a token", async () => {
    const res = await call("GET", "/ready");
    expect([200, 503]).toContain(res.status);
    const body = res.body as { ok: boolean; database: string; config: string; paid: string };
    expect(body.database).toBe("ok");
    expect(["enabled", "disabled_no_key", "disabled_no_cap"]).toContain(body.paid);
    expect(body.ok).toBe(res.status === 200);
    // Names of missing variables go to the log, not to this public response.
    expect(Object.keys(body).sort()).toEqual(["config", "database", "ok", "paid"]);
  });
});
