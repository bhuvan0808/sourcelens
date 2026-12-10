import { describe, expect, it } from "vitest";
import { createBudgetGuard } from "./budget.js";
import { buildLlmConfig } from "./config.js";
import { buildSlots } from "./models.js";
import { memoryStore } from "./store.js";
import type { ModelUsageRow } from "./types.js";

const cfg = buildLlmConfig({ OPENROUTER_API_KEY: "a" });
const judge = buildSlots(cfg).find((s) => s.id === "or-judge");

function keyFetch(limitRemaining: number, status = 200) {
  const calls: string[] = [];
  const f = (async (url: string | URL | Request) => {
    calls.push(String(url));
    return new Response(
      JSON.stringify({
        data: { limit: 5, limit_remaining: limitRemaining, usage: 5 - limitRemaining },
      }),
      { status },
    );
  }) as typeof fetch;
  return { f, calls };
}

const row = (costUsd: number): ModelUsageRow => ({
  provider: "openrouter",
  slot: "or-judge",
  modelRequested: "m",
  model: "m",
  upstream: "Google",
  privacy: "safety_retention",
  role: "judge",
  inputTokens: 1,
  outputTokens: 1,
  reasoningTokens: 0,
  costUsd,
  latencyMs: 1,
  outcome: "ok",
  httpStatus: 200,
  limitSource: null,
  runId: null,
  jobId: null,
  documentIds: [],
});

describe("budget guard", () => {
  it("refreshes from /key when no reading exists, then decides the mode", async () => {
    const store = memoryStore();
    const { f, calls } = keyFetch(4);
    const g = createBudgetGuard({ store, cfg, fetch: f });
    expect(await g.paidModeDetail()).toEqual({ mode: "full", pausedReason: null });
    expect(calls).toEqual(["https://openrouter.ai/api/v1/key"]);
  });

  it("recorded costs since the reading lower the remaining budget (economy, then floor)", async () => {
    const store = memoryStore();
    const g = createBudgetGuard({ store, cfg, fetch: keyFetch(1.2).f });
    expect((await g.paidModeDetail()).mode).toBe("full");
    await g.record(row(0.3)); // remaining 0.9
    expect((await g.paidModeDetail()).mode).toBe("economy");
    await g.record(row(0.66)); // remaining 0.24
    expect(await g.paidModeDetail()).toEqual({ mode: "off", pausedReason: "floor" });
  });

  it("the daily cap turns paid mode off until 00:00 UTC", async () => {
    const store = memoryStore();
    const g = createBudgetGuard({ store, cfg, fetch: keyFetch(4).f });
    await g.refresh();
    await g.record(row(1));
    expect(await g.paidModeDetail()).toEqual({ mode: "off", pausedReason: "daily_cap" });
  });

  it("no key A: disabled", async () => {
    const g = createBudgetGuard({
      store: memoryStore(),
      cfg: buildLlmConfig({}),
      fetch: keyFetch(4).f,
    });
    expect(await g.paidModeDetail()).toEqual({ mode: "off", pausedReason: "disabled" });
  });

  it("a failed /key read leaves no cap: disabled (fail closed)", async () => {
    const g = createBudgetGuard({ store: memoryStore(), cfg, fetch: keyFetch(4, 500).f });
    expect((await g.paidModeDetail()).pausedReason).toBe("disabled");
  });

  it("the paid kill switch turns paid mode off", async () => {
    const store = memoryStore();
    store.setSwitches({ paid: false });
    const g = createBudgetGuard({ store, cfg, fetch: keyFetch(4).f });
    expect((await g.paidModeDetail()).pausedReason).toBe("disabled");
  });

  it("canAfford: free slots always; paid slots against the remaining budget", async () => {
    if (!judge) throw new Error("or-judge");
    const store = memoryStore();
    const g = createBudgetGuard({ store, cfg, fetch: keyFetch(0.27).f });
    await g.refresh();
    expect(await g.canAfford(judge, 3_000, 2_000)).toBe(false); // 0.021 > 0.27 - 0.25
    const g2 = createBudgetGuard({ store: memoryStore(), cfg, fetch: keyFetch(4).f });
    await g2.refresh();
    expect(await g2.canAfford(judge, 3_000, 2_000)).toBe(true);
  });
});
