import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient } from "../src/db/clients.js";
import { dbStore } from "../src/llm/store.js";
import { createTestUser, deleteTestUser, type TestUser } from "./helpers.js";

// The model layer's Postgres store (DECISIONS 3.6, 8.7 to 8.9) against local Supabase:
// circuits keep the later open_until, quotas stop at their limits, kill switches read
// app_config, usage rows carry no owner, and the free-answer allowance is per account.

const tag = randomUUID().slice(0, 8);
const scope = (s: string) => `test:${tag}:${s}`;

let a: TestUser;
let b: TestUser;

beforeAll(async () => {
  a = await createTestUser("user");
  b = await createTestUser("guest");
});

afterAll(async () => {
  const db = adminClient();
  await db.from("provider_circuits").delete().like("scope", `test:${tag}:%`);
  await db.from("provider_quota").delete().like("scope", `test:${tag}:%`);
  await db.from("model_usage").delete().eq("slot", `test-${tag}`);
  await deleteTestUser(a);
  await deleteTestUser(b);
});

describe("dbStore", () => {
  it("opens a circuit, keeps the later open_until, counts failures, and closes on success", async () => {
    const s = dbStore();
    const c = scope("model");
    expect(await s.isOpen(c)).toBe(false);
    await s.open(c, "unavailable", new Date(Date.now() + 120_000));
    await s.open(c, "unavailable", new Date(Date.now() + 30_000));
    expect(await s.isOpen(c)).toBe(true);
    expect(await s.failures(c)).toBe(2);
    const { data } = await adminClient()
      .from("provider_circuits")
      .select("open_until, reason")
      .eq("scope", c)
      .single();
    expect(Date.parse(data?.open_until ?? "") - Date.now()).toBeGreaterThan(100_000);
    expect(data?.reason).toBe("unavailable");
    await s.success(c);
    expect(await s.isOpen(c)).toBe(false);
    expect(await dbStore().failures(c)).toBe(0);
  });

  it("reserve_quota stops at max requests and max tokens", async () => {
    const s = dbStore();
    const q = scope("groq");
    expect(await s.reserveWithLimits(q, "2026-12-10", 1, 4_000, 2, 7_000)).toBe(true);
    expect(await s.reserveWithLimits(q, "2026-12-10", 1, 4_000, 2, 7_000)).toBe(false); // tokens
    expect(await s.reserveWithLimits(q, "2026-12-10", 1, 1_000, 2, 7_000)).toBe(true);
    expect(await s.reserveWithLimits(q, "2026-12-10", 1, 0, 2, null)).toBe(false); // requests
    expect(await s.reserveWithLimits(q, "2026-12-11", 1, 0, 2, null)).toBe(true); // new day
    expect(await s.reserveWithLimits(scope("free"), "2026-12-10", 1, 0, null, null)).toBe(true);
  });

  it("reads the kill switches from app_config", async () => {
    const k = await dbStore().killSwitches();
    expect(k).toEqual({ asking: true, ingest: true, paid: true, free: true });
  });

  it("writes a model_usage row with no owner column and the document IDs", async () => {
    const doc = randomUUID();
    await dbStore().recordUsage({
      provider: "groq",
      slot: `test-${tag}`,
      modelRequested: "openai/gpt-oss-120b",
      model: "openai/gpt-oss-120b",
      upstream: null,
      privacy: "retained",
      role: "writer",
      inputTokens: 10,
      outputTokens: 5,
      reasoningTokens: 1,
      costUsd: 0,
      latencyMs: 12.4,
      outcome: "ok",
      httpStatus: 200,
      limitSource: null,
      runId: null,
      jobId: null,
      documentIds: [doc],
    });
    const { data } = await adminClient()
      .from("model_usage")
      .select("*")
      .eq("slot", `test-${tag}`)
      .single();
    expect(data).toMatchObject({ outcome: "ok", privacy: "retained", document_ids: [doc] });
    expect(Object.keys(data ?? {})).not.toContain("owner_id");
  });

  it("free answers are counted per account", async () => {
    const s = dbStore();
    expect(await s.consumeFreeAnswer(a.id, 2)).toBe(true);
    expect(await s.consumeFreeAnswer(a.id, 2)).toBe(true);
    expect(await s.consumeFreeAnswer(a.id, 2)).toBe(false);
    expect(await s.consumeFreeAnswer(b.id, 2)).toBe(true);
  });

  it("the budget refresh lease is taken once per window", async () => {
    const s = dbStore();
    const db = adminClient();
    const { data: before } = await db
      .from("budget_state")
      .select("refresh_lease_until")
      .eq("provider", "openrouter_free")
      .maybeSingle();
    await db
      .from("budget_state")
      .upsert({ provider: "openrouter_free", refresh_lease_until: null });
    expect(await s.takeRefreshLease("openrouter_free", 60_000)).toBe(true);
    expect(await s.takeRefreshLease("openrouter_free", 60_000)).toBe(false);
    await db
      .from("budget_state")
      .update({ refresh_lease_until: before?.refresh_lease_until ?? null })
      .eq("provider", "openrouter_free");
  });
});
