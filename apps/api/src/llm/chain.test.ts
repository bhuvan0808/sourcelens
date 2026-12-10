import { APICallError } from "ai";
import { describe, expect, it } from "vitest";
import type { Captured, SlotCaller } from "./call.js";
import { createChain, orderFor } from "./chain.js";
import { buildLlmConfig } from "./config.js";
import { familyOf, writerFamilies } from "./models.js";
import { memoryStore } from "./store.js";
import {
  type BudgetGuard,
  type CallContext,
  ChainExhaustedError,
  type Eligibility,
  InvalidOutputError,
  type Role,
  type StructuredTask,
} from "./types.js";

const cfg = buildLlmConfig({
  OPENROUTER_API_KEY: "a",
  OPENROUTER_FREE_API_KEY: "b",
  GEMINI_API_KEY: "g",
  GROQ_API_KEY: "q",
});

const elig = (over: Partial<Eligibility> = {}): Eligibility => ({
  paidMode: "full",
  freeAllowed: true,
  geminiAllowed: true,
  excludeFamilies: [],
  ownerId: "u1",
  isGuest: false,
  ...over,
});

const budget = (afford = true): BudgetGuard & { rows: unknown[] } => {
  const rows: unknown[] = [];
  return {
    rows,
    paidMode: async () => "full",
    canAfford: async (slot) => slot.provider !== "openrouter" || afford,
    record: async (r) => {
      rows.push(r);
    },
    refresh: async () => undefined,
  };
};

function task(role: Role): StructuredTask<unknown, null> {
  return {
    role,
    build: (_slot, level, shrink) => ({
      instructions: "static",
      prompt: `level=${level} shrink=${shrink}`,
      schema: null,
      schemaName: "x",
      inputTokensEstimate: 100,
      context: null,
    }),
    parse: (raw) => {
      if (raw === "bad") throw new InvalidOutputError();
      return raw;
    },
  };
}

function ctx(over: Partial<CallContext> = {}): CallContext {
  return {
    documentIds: ["d1"],
    signal: new AbortController().signal,
    deadlineAt: Date.now() + 45_000,
    reserveAfterMs: 0,
    eligibility: elig(),
    consumeFreeAnswer: async () => true,
    ...over,
  };
}

const ok = (slotModel: string, upstream: string | null = null): Captured & { output: unknown } => ({
  output: { ok: true },
  finishReason: "stop",
  modelReported: slotModel,
  upstream,
  usage: { inputTokens: 10, outputTokens: 5, reasoningTokens: 0, costUsd: 0.0001 },
});

const http = (status: number, headers: Record<string, string> = {}) =>
  new APICallError({
    message: "x",
    url: "u",
    requestBodyValues: {},
    statusCode: status,
    responseHeaders: headers,
    responseBody: JSON.stringify({ error: { code: status, message: "m" } }),
  });

/** A caller scripted per slot ID: a function returning output or throwing. */
function scripted(
  script: Record<string, (n: number) => unknown>,
): SlotCaller & { calls: string[] } {
  const calls: string[] = [];
  const counts = new Map<string, number>();
  const fn = (async (slot, _role, _built, _signal, capture) => {
    calls.push(slot.id);
    const n = (counts.get(slot.id) ?? 0) + 1;
    counts.set(slot.id, n);
    const step = script[slot.id];
    if (!step) throw http(500);
    const out = step(n);
    if (out instanceof Error) throw out;
    const res = {
      ...ok(slot.model, slot.provider === "openrouter" ? "Google" : null),
      output: out,
    };
    capture(res);
    return res;
  }) as SlotCaller & { calls: string[] };
  fn.calls = calls;
  return fn;
}

const ids = (role: Role, e: Eligibility) =>
  orderFor(
    role,
    e,
    createChain({ cfg, store: memoryStore(), budget: budget(), call: scripted({}) }).allSlots,
  ).map((s) => s.id);

describe("fallback order (3.5)", () => {
  it("writer: paid, then Gemini (if allowed), or-free, groq", () => {
    expect(ids("writer", elig())).toEqual([
      "or-writer",
      "or-writer-fb1",
      "gemini-a",
      "gemini-b",
      "or-free",
      "groq-writer",
    ]);
    expect(ids("writer", elig({ geminiAllowed: false }))).toEqual([
      "or-writer",
      "or-writer-fb1",
      "or-free",
      "groq-writer",
    ]);
    expect(ids("writer", elig({ paidMode: "off", freeAllowed: false }))).toEqual([]);
  });
  it("planner", () => {
    expect(ids("planner", elig())).toEqual(["or-planner", "groq-planner"]);
    expect(ids("planner", elig({ paidMode: "off" }))).toEqual(["groq-planner"]);
  });
  it("judge, full and economy", () => {
    expect(ids("judge", elig())).toEqual([
      "or-judge",
      "or-judge-fb1",
      "or-judge-economy",
      "groq-judge",
      "groq-judge-alt",
      "or-free",
      "gemini-b",
    ]);
    expect(ids("judge", elig({ paidMode: "economy", freeAllowed: false }))).toEqual([
      "or-judge-economy",
      "or-judge-fb1",
    ]);
  });
  it("brief writer only in full mode; brief judge paid only", () => {
    expect(ids("brief_writer", elig())).toEqual(["or-brief"]);
    expect(ids("brief_writer", elig({ paidMode: "economy" }))).toEqual([]);
    expect(ids("brief_judge", elig())).toEqual(["or-judge", "or-judge-fb1", "or-judge-economy"]);
  });
  it("Gemini is off when GEMINI_FREE_ENABLED=false", () => {
    const off = buildLlmConfig({
      GEMINI_API_KEY: "g",
      GROQ_API_KEY: "q",
      GEMINI_FREE_ENABLED: "false",
    });
    const chain = createChain({
      cfg: off,
      store: memoryStore(),
      budget: budget(),
      call: scripted({}),
    });
    expect(chain.slotsFor("writer", elig()).map((s) => s.id)).toEqual(["groq-writer"]);
  });
  it("or-free is off without key B", () => {
    const noB = buildLlmConfig({ OPENROUTER_API_KEY: "a", GROQ_API_KEY: "q" });
    const chain = createChain({
      cfg: noB,
      store: memoryStore(),
      budget: budget(),
      call: scripted({}),
    });
    expect(chain.slotsFor("writer", elig({ geminiAllowed: false })).map((s) => s.id)).toEqual([
      "or-writer",
      "or-writer-fb1",
      "groq-writer",
    ]);
  });
});

describe("judge family rule on the day-1 reported IDs (day-1 5.15)", () => {
  const reported: Record<string, string> = {
    "or-writer": "openai/gpt-6-luna",
    "or-writer-fb1": "anthropic/claude-haiku-5.5",
    "gemini-a": "gemini-3.5-flash-lite",
    "gemini-b": "gemini-3.1-flash-lite",
    "groq-writer": "openai/gpt-oss-120b",
  };
  const chain = createChain({ cfg, store: memoryStore(), budget: budget(), call: scripted({}) });
  for (const [writerId, model] of Object.entries(reported)) {
    it(`no judge shares a family with ${writerId}`, () => {
      const writer = chain.allSlots.find((s) => s.id === writerId);
      if (!writer) throw new Error(writerId);
      const families = writerFamilies(writer, model);
      const judges = chain.slotsFor("judge", elig({ excludeFamilies: families }));
      expect(judges.length).toBeGreaterThan(0);
      for (const j of judges) {
        expect(families).not.toContain(j.family);
        expect(families).not.toContain(familyOf(j.model));
      }
    });
  }
  it("the groq gpt-oss writer is never judged by Luna or gpt-oss", () => {
    const writer = chain.allSlots.find((s) => s.id === "groq-writer");
    if (!writer) throw new Error("groq-writer");
    const judges = chain.slotsFor(
      "judge",
      elig({ excludeFamilies: writerFamilies(writer, "openai/gpt-oss-120b") }),
    );
    expect(judges.map((j) => j.id)).not.toContain("groq-judge-alt");
  });
  it("a reported ID of another family adds that family too", () => {
    const writer = chain.allSlots.find((s) => s.id === "or-free");
    if (!writer) throw new Error("or-free");
    expect(writerFamilies(writer, "google/gemini-x")).toEqual(["meta", "google"]);
    expect(writerFamilies(writer, "unknown-model")).toEqual(["meta"]);
  });
});

describe("chain.run", () => {
  it("returns the first success with provenance and families; one usage row per attempt", async () => {
    const b = budget();
    const call = scripted({ "or-writer": () => http(503), "or-writer-fb1": () => "fine" });
    const store = memoryStore();
    const chain = createChain({ cfg, store, budget: b, call });
    const r = await chain.run(task("writer"), ctx());
    expect(r.slot.id).toBe("or-writer-fb1");
    expect(r.attempts.map((a) => [a.slotId, a.outcome])).toEqual([
      ["or-writer", "config"],
      ["or-writer-fb1", "ok"],
    ]);
    expect(r.privacy).toBe("zdr"); // Haiku served by Google
    expect(r.families).toEqual(["anthropic"]);
    expect(b.rows).toHaveLength(2);
    expect(await store.isOpen("model:openrouter:openai/gpt-6-luna")).toBe(true);
  });

  it("an open circuit skips the slot", async () => {
    const store = memoryStore();
    await store.open(
      "model:openrouter:openai/gpt-6-luna",
      "unavailable",
      new Date(Date.now() + 60_000),
    );
    const call = scripted({ "or-writer-fb1": () => "fine" });
    const r = await createChain({ cfg, store, budget: budget(), call }).run(task("writer"), ctx());
    expect(call.calls).toEqual(["or-writer-fb1"]);
    expect(r.slot.id).toBe("or-writer-fb1");
  });

  it("refused stops the chain", async () => {
    const call = scripted({ "or-writer": () => http(403) });
    const chain = createChain({ cfg, store: memoryStore(), budget: budget(), call });
    await expect(chain.run(task("writer"), ctx())).rejects.toMatchObject({ reason: "refused" });
    expect(call.calls).toEqual(["or-writer"]);
  });

  it("invalid output moves on without a circuit", async () => {
    const store = memoryStore();
    const call = scripted({ "or-writer": () => "bad", "or-writer-fb1": () => "fine" });
    const r = await createChain({ cfg, store, budget: budget(), call }).run(task("writer"), ctx());
    expect(r.attempts[0]?.outcome).toBe("invalid_output");
    expect(store.circuits.size).toBe(0);
  });

  it("schema_rejected retries once one level down", async () => {
    const levels: string[] = [];
    const call = (async (slot, _r, built, _s, capture) => {
      levels.push(`${slot.id}:${built.prompt}`);
      if (built.prompt.startsWith("level=0")) throw http(400);
      const res = ok(slot.model, "OpenAI");
      capture(res);
      return { ...res, output: "fine" };
    }) as SlotCaller;
    const r = await createChain({ cfg, store: memoryStore(), budget: budget(), call }).run(
      task("writer"),
      ctx(),
    );
    expect(levels).toEqual(["or-writer:level=0 shrink=false", "or-writer:level=1 shrink=false"]);
    expect(r.slot.id).toBe("or-writer");
  });

  it("too_large (Groq 413) retries once with shrink, then moves on", async () => {
    const seen: string[] = [];
    const call = (async (slot, _r, built) => {
      seen.push(`${slot.id}:${built.prompt}`);
      throw http(413);
    }) as SlotCaller;
    const chain = createChain({ cfg, store: memoryStore(), budget: budget(), call });
    await expect(
      chain.run(
        task("writer"),
        ctx({ eligibility: elig({ paidMode: "off", geminiAllowed: false }) }),
      ),
    ).rejects.toBeInstanceOf(ChainExhaustedError);
    expect(seen.filter((s) => s.startsWith("groq-writer"))).toEqual([
      "groq-writer:level=0 shrink=false",
      "groq-writer:level=0 shrink=true",
    ]);
  });

  it("wait: sleeps retry-after (≤5 s) once on Groq, then succeeds", async () => {
    const waits: number[] = [];
    const call = scripted({
      "groq-writer": (n) =>
        n === 1
          ? http(429, { "retry-after": "2", "x-ratelimit-remaining-requests": "969" })
          : "fine",
    });
    const chain = createChain({
      cfg,
      store: memoryStore(),
      budget: budget(),
      call,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    const r = await chain.run(
      task("writer"),
      ctx({
        eligibility: elig({ paidMode: "off", geminiAllowed: false }),
        onWait: (ms) => waits.push(-ms),
      }),
    );
    expect(r.slot.id).toBe("groq-writer");
    expect(waits).toEqual([-2000, 2000]);
  });

  it("Gemini 429 without details: first a 60 s wait circuit, the second that day quota_exhausted", async () => {
    const store = memoryStore();
    const bare = () =>
      new APICallError({
        message: "x",
        url: "u",
        requestBodyValues: {},
        statusCode: 429,
        responseBody: JSON.stringify({ error: { code: 429, status: "RESOURCE_EXHAUSTED" } }),
      });
    const call = scripted({ "gemini-a": bare, "gemini-b": () => "fine" });
    const chain = createChain({ cfg, store, budget: budget(), call });
    const e = ctx({ eligibility: elig({ paidMode: "off" }) });
    const first = await chain.run(task("writer"), e);
    expect(first.attempts[0]).toMatchObject({ slotId: "gemini-a", outcome: "wait" });
    await store.success("model:gemini:gemini-3.5-flash-lite");
    const second = await chain.run(task("writer"), e);
    expect(second.attempts[0]).toMatchObject({ slotId: "gemini-a", outcome: "quota_exhausted" });
    expect(store.circuits.get("model:gemini:gemini-3.5-flash-lite")?.reason).toBe(
      "quota_exhausted",
    );
  });

  it("budget: a slot it cannot afford is skipped as budget_exhausted, no call made", async () => {
    const call = scripted({ "groq-writer": () => "fine" });
    const r = await createChain({ cfg, store: memoryStore(), budget: budget(false), call }).run(
      task("writer"),
      ctx({ eligibility: elig({ geminiAllowed: false }) }),
    );
    expect(call.calls).toEqual(["or-free", "groq-writer"]);
    expect(r.attempts.slice(0, 2).map((a) => a.outcome)).toEqual([
      "budget_exhausted",
      "budget_exhausted",
    ]);
  });

  it("free answer quota: when used up, free slots are skipped", async () => {
    const call = scripted({});
    const chain = createChain({ cfg, store: memoryStore(), budget: budget(), call });
    await expect(
      chain.run(
        task("writer"),
        ctx({ eligibility: elig({ paidMode: "off" }), consumeFreeAnswer: async () => false }),
      ),
    ).rejects.toMatchObject({ reason: "provider_unavailable" });
    expect(call.calls).toEqual([]);
  });

  it("no judge left after the family rule: no_independent_judge", async () => {
    const chain = createChain({ cfg, store: memoryStore(), budget: budget(), call: scripted({}) });
    await expect(
      chain.run(
        task("judge"),
        ctx({
          eligibility: elig({ freeAllowed: false, excludeFamilies: ["google", "anthropic"] }),
        }),
      ),
    ).rejects.toMatchObject({ reason: "no_independent_judge" });
  });

  it("paid off and no consent: consent_required", async () => {
    const chain = createChain({ cfg, store: memoryStore(), budget: budget(), call: scripted({}) });
    await expect(
      chain.run(
        task("writer"),
        ctx({ eligibility: elig({ paidMode: "off", freeAllowed: false }) }),
      ),
    ).rejects.toMatchObject({ reason: "consent_required" });
  });

  it("abort propagates: the run stops with aborted and opens no circuit", async () => {
    const ac = new AbortController();
    const store = memoryStore();
    const call = (async (_slot, _r, _b, signal) => {
      ac.abort();
      await Promise.resolve();
      if (signal.aborted) throw new DOMException("aborted", "AbortError");
      return ok("x") as never;
    }) as SlotCaller;
    await expect(
      createChain({ cfg, store, budget: budget(), call }).run(
        task("writer"),
        ctx({ signal: ac.signal }),
      ),
    ).rejects.toMatchObject({ reason: "aborted" });
    expect(store.circuits.size).toBe(0);
  });

  it("deadline: under 5 s left fails with deadline before calling", async () => {
    const call = scripted({ "or-writer": () => "fine" });
    await expect(
      createChain({ cfg, store: memoryStore(), budget: budget(), call }).run(
        task("writer"),
        ctx({ deadlineAt: Date.now() + 4_000 }),
      ),
    ).rejects.toMatchObject({ reason: "deadline" });
    expect(call.calls).toEqual([]);
  });

  it("MAX_MODEL_CALLS bounds attempts across the run", async () => {
    const call = scripted({});
    await expect(
      createChain({ cfg, store: memoryStore(), budget: budget(), call }).run(
        task("writer"),
        ctx({ callsSoFar: 7 }),
      ),
    ).rejects.toBeInstanceOf(ChainExhaustedError);
    expect(call.calls).toHaveLength(1);
  });
});
