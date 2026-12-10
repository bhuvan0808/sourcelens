// Adversarial unit probes: budget states, consent, Gemini geography, key B and the usage rows
// (DECISIONS.md 3.1, 3.5 to 3.7, 4.5, 8.7, 9.1; CLAUDE.md invariants 10, 15 and 16). Pure: no
// network and no database. A failing test here is a finding; the passing ones document what holds.
import { currentConsentVersion, GEMINI_CONSENT_VERSION } from "@sourcelens/shared";
import { describe, expect, it } from "vitest";
import { guardRefusal } from "../answer/policy.js";
import { anyFreeWriterOpen, createBudgetGuard } from "./budget.js";
import { decidePaidMode } from "./budget-math.js";
import type { SlotCaller } from "./call.js";
import { createChain, orderFor } from "./chain.js";
import { buildLlmConfig } from "./config.js";
import {
  type ConsentProfile,
  type EligibilityInput,
  eligibility,
  GEMINI_ALLOWED_COUNTRIES,
  geminiCountryAllowed,
} from "./eligibility.js";
import { buildSlots, modelScope, openrouterPrivacy, privacyFor, weakestPrivacy } from "./models.js";
import { memoryStore } from "./store.js";
import {
  type BudgetGuard,
  type CallContext,
  ChainExhaustedError,
  type Eligibility,
  type PaidMode,
  type PausedReason,
  type Role,
  type SlotSpec,
  type StructuredTask,
} from "./types.js";

const CANARY = "ZZ-CANARY-UNIT-7f3a91";
const ALL_KEYS = {
  OPENROUTER_API_KEY: "a",
  OPENROUTER_FREE_API_KEY: "b",
  GEMINI_API_KEY: "g",
  GROQ_API_KEY: "q",
};
const cfgAll = buildLlmConfig(ALL_KEYS);
const ROLES: Role[] = ["planner", "writer", "judge", "brief_writer", "brief_judge"];
const MODES: PaidMode[] = ["full", "economy", "off"];
const ON = { asking: true, ingest: true, paid: true, free: true };

const elig = (over: Partial<Eligibility> = {}): Eligibility => ({
  paidMode: "full",
  freeAllowed: true,
  geminiAllowed: true,
  excludeFamilies: [],
  ownerId: "u1",
  isGuest: false,
  ...over,
});

const consented = (over: Partial<ConsentProfile> = {}): ConsentProfile => ({
  allow_free_fallback: true,
  free_fallback_consent_version: currentConsentVersion(false),
  age_confirmed_at: "2026-12-10T00:00:00.000Z",
  allow_gemini_free: true,
  gemini_consent_version: GEMINI_CONSENT_VERSION,
  ...over,
});

const input = (over: Partial<EligibilityInput> = {}): EligibilityInput => ({
  ownerId: "u1",
  isGuest: false,
  profile: null,
  allSamples: false,
  country: "US",
  paid: { mode: "off", pausedReason: "daily_cap" },
  switches: ON,
  cfg: cfgAll,
  ...over,
});

function task(role: Role, prompt = `QUESTION: ${CANARY}`): StructuredTask<unknown, null> {
  return {
    role,
    build: () => ({
      instructions: "static",
      prompt,
      schema: null,
      schemaName: "x",
      inputTokensEstimate: 100,
      context: null,
    }),
    parse: (raw) => raw,
  };
}

const ctx = (e: Eligibility): CallContext => ({
  runId: "00000000-0000-4000-8000-000000000001",
  documentIds: ["00000000-0000-4000-8000-0000000000d1"],
  signal: new AbortController().signal,
  deadlineAt: Date.now() + 60_000,
  reserveAfterMs: 0,
  eligibility: e,
});

const freeBudget: BudgetGuard = {
  paidMode: async () => "full",
  canAfford: async () => true,
  record: async () => undefined,
  refresh: async () => undefined,
};

function recordingCaller(): { caller: SlotCaller; called: SlotSpec[] } {
  const called: SlotSpec[] = [];
  const caller: SlotCaller = async (slot, _role, _built, _signal, capture) => {
    called.push(slot);
    const res = {
      output: { answer: CANARY },
      finishReason: "stop",
      modelReported: slot.model,
      upstream: null,
      usage: { inputTokens: 10, outputTokens: 5, reasoningTokens: 0, costUsd: 0 },
    };
    capture(res);
    return res;
  };
  return { caller, called };
}

describe("slot order: tiers, consent and geography (3.5)", () => {
  it("never lists a free slot without freeAllowed, a Gemini slot without geminiAllowed, or a paid slot when paid is off", () => {
    const all = buildSlots(cfgAll);
    for (const role of ROLES) {
      for (const paidMode of MODES) {
        for (const freeAllowed of [true, false]) {
          for (const geminiAllowed of [true, false]) {
            const slots = orderFor(role, elig({ paidMode, freeAllowed, geminiAllowed }), all);
            const label = `${role}/${paidMode}/free=${freeAllowed}/gemini=${geminiAllowed}`;
            if (!freeAllowed) {
              expect(
                slots.filter((s) => s.tier === "free").map((s) => s.id),
                label,
              ).toEqual([]);
            }
            if (!geminiAllowed) {
              expect(
                slots.filter((s) => s.provider === "gemini").map((s) => s.id),
                label,
              ).toEqual([]);
            }
            if (paidMode === "off") {
              expect(
                slots.filter((s) => s.tier === "paid").map((s) => s.id),
                label,
              ).toEqual([]);
            }
          }
        }
      }
    }
  });

  it("geminiAllowed alone never unlocks Gemini: it also needs freeAllowed", () => {
    const all = buildSlots(cfgAll);
    for (const role of ROLES) {
      const slots = orderFor(role, elig({ freeAllowed: false, geminiAllowed: true }), all);
      expect(slots.some((s) => s.provider === "gemini")).toBe(false);
    }
  });

  it("economy mode judges with the economy slot first and never with Hydrogen", () => {
    const all = buildSlots(cfgAll);
    const judges = orderFor("judge", elig({ paidMode: "economy", freeAllowed: false }), all);
    expect(judges.map((s) => s.id)).toEqual(["or-judge-economy", "or-judge-fb1"]);
    expect(judges.some((s) => s.id === "or-judge")).toBe(false);
    const full = orderFor("judge", elig({ paidMode: "full", freeAllowed: false }), all);
    expect(full.map((s) => s.id)).toEqual(["or-judge", "or-judge-fb1", "or-judge-economy"]);
  });

  it("the brief writer runs only in full mode, and brief judges are paid slots only", () => {
    const all = buildSlots(cfgAll);
    expect(orderFor("brief_writer", elig({ paidMode: "economy" }), all)).toEqual([]);
    expect(orderFor("brief_writer", elig({ paidMode: "off" }), all)).toEqual([]);
    for (const paidMode of MODES) {
      const judges = orderFor("brief_judge", elig({ paidMode }), all);
      expect(judges.every((s) => s.tier === "paid")).toBe(true);
    }
  });

  it("a same-family judge is never listed", () => {
    const all = buildSlots(cfgAll);
    for (const family of ["openai", "google", "anthropic", "alibaba", "meta"] as const) {
      const judges = orderFor("judge", elig({ excludeFamilies: [family] }), all);
      expect(judges.some((s) => s.family === family)).toBe(false);
    }
  });
});

describe("GEMINI_FREE_ENABLED=false (3.5, section 12)", () => {
  const cfgOff = buildLlmConfig({ ...ALL_KEYS, GEMINI_FREE_ENABLED: "false" });

  it("eligibility refuses Gemini even with full consent in an allowed country", () => {
    const e = eligibility(input({ profile: consented(), country: "US", cfg: cfgOff }));
    expect(e.freeAllowed).toBe(true);
    expect(e.geminiAllowed).toBe(false);
  });

  it("the chain drops Gemini slots even if a caller wrongly claims geminiAllowed", async () => {
    const { caller, called } = recordingCaller();
    const chain = createChain({
      cfg: cfgOff,
      store: memoryStore(),
      budget: freeBudget,
      call: caller,
    });
    const e = elig({ paidMode: "off", freeAllowed: true, geminiAllowed: true });
    expect(chain.slotsFor("writer", e).some((s) => s.provider === "gemini")).toBe(false);
    expect(chain.slotsFor("judge", e).some((s) => s.provider === "gemini")).toBe(false);
    await chain.run(task("writer"), ctx(e));
    expect(called.some((s) => s.provider === "gemini")).toBe(false);
  });

  it("a missing Gemini key also blocks Gemini", () => {
    const noKey = buildLlmConfig({ ...ALL_KEYS, GEMINI_API_KEY: "" });
    expect(eligibility(input({ profile: consented(), cfg: noKey })).geminiAllowed).toBe(false);
  });

  it("anyFreeWriterOpen does not count Gemini when it is switched off and it is the only free key", async () => {
    const onlyGemini = buildLlmConfig({ GEMINI_API_KEY: "g", GEMINI_FREE_ENABLED: "false" });
    expect(await anyFreeWriterOpen(memoryStore(), onlyGemini)).toBe(false);
  });
});

describe("Gemini country allow-list (3.7)", () => {
  const BLOCKED =
    "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO CH GB AX GF GP MQ RE YT MF GI GG JE IM".split(
      " ",
    );

  it("blocks the EEA, Switzerland, the UK and their territories, in any letter case", () => {
    for (const c of BLOCKED) {
      expect(GEMINI_ALLOWED_COUNTRIES.has(c), c).toBe(false);
      expect(geminiCountryAllowed(c), c).toBe(false);
      expect(geminiCountryAllowed(c.toLowerCase()), c).toBe(false);
      expect(eligibility(input({ profile: consented(), country: c })).geminiAllowed, c).toBe(false);
    }
  });

  it("blocks an unknown, empty or malformed country", () => {
    for (const c of [null, undefined, "", "  ", "XX", "ZZ", "USA", "U", "EU", "T1", "*"]) {
      expect(geminiCountryAllowed(c as string | null), String(c)).toBe(false);
    }
    expect(eligibility(input({ profile: consented(), country: null })).geminiAllowed).toBe(false);
  });

  it("allows IN and US with current consent", () => {
    expect(eligibility(input({ profile: consented(), country: "IN" })).geminiAllowed).toBe(true);
    expect(eligibility(input({ profile: consented(), country: "US" })).geminiAllowed).toBe(true);
  });

  it("FREE_TIER_GEO_OVERRIDE is ignored in production", () => {
    const prod = buildLlmConfig({
      ...ALL_KEYS,
      NODE_ENV: "production",
      VERCEL_ENV: "production",
      FREE_TIER_GEO_OVERRIDE: "US",
    });
    expect(prod.geoOverride).toBeNull();
  });

  it("FREE_TIER_GEO_OVERRIDE is ignored whenever VERCEL_ENV is production (3.7 wording)", () => {
    const odd = buildLlmConfig({
      ...ALL_KEYS,
      NODE_ENV: "development",
      VERCEL_ENV: "production",
      FREE_TIER_GEO_OVERRIDE: "US",
    });
    expect(odd.geoOverride).toBeNull();
  });
});

describe("consent and age (3.7)", () => {
  const cases: Array<[string, ConsentProfile | null]> = [
    ["no profile", null],
    ["toggle off", consented({ allow_free_fallback: false })],
    ["stale version", consented({ free_fallback_consent_version: "2026-01-01.groq-30d" })],
    ["null version", consented({ free_fallback_consent_version: null })],
    [
      "the other Groq text",
      consented({ free_fallback_consent_version: currentConsentVersion(true) }),
    ],
    ["no age confirmation", consented({ age_confirmed_at: null })],
  ];

  it.each(cases)("no free provider for a private document: %s", (_name, profile) => {
    const e = eligibility(input({ profile }));
    expect(e.freeAllowed).toBe(false);
    expect(e.geminiAllowed).toBe(false);
    expect(e.consented).toBe(false);
    const all = buildSlots(cfgAll);
    for (const role of ROLES) expect(orderFor(role, e, all)).toEqual([]);
  });

  it("flipping GROQ_ZDR_CONFIRMED asks everyone again", () => {
    const zdr = buildLlmConfig({ ...ALL_KEYS, GROQ_ZDR_CONFIRMED: "true" });
    expect(eligibility(input({ profile: consented(), cfg: zdr })).freeAllowed).toBe(false);
  });

  it("Gemini needs its own current consent on top of base consent", () => {
    const base = { paid: { mode: "off" as const, pausedReason: "floor" as const } };
    for (const profile of [
      consented({ allow_gemini_free: false }),
      consented({ gemini_consent_version: null }),
      consented({ gemini_consent_version: "2026-01-01" }),
    ]) {
      const e = eligibility(input({ ...base, profile }));
      expect(e.freeAllowed).toBe(true);
      expect(e.geminiAllowed).toBe(false);
    }
  });

  it("samples exception: free slots without consent, Gemini only with age and an allowed country", () => {
    const none = eligibility(input({ allSamples: true, profile: null }));
    expect(none.freeAllowed).toBe(true);
    expect(none.samplesException).toBe(true);
    expect(none.geminiAllowed).toBe(false);

    const noAge = eligibility(
      input({
        allSamples: true,
        profile: consented({ allow_free_fallback: false, age_confirmed_at: null }),
      }),
    );
    expect(noAge.geminiAllowed).toBe(false);

    const aged = consented({
      allow_free_fallback: false,
      allow_gemini_free: false,
      gemini_consent_version: null,
    });
    expect(
      eligibility(input({ allSamples: true, profile: aged, country: "US" })).geminiAllowed,
    ).toBe(true);
    expect(
      eligibility(input({ allSamples: true, profile: aged, country: "DE" })).geminiAllowed,
    ).toBe(false);
    expect(
      eligibility(input({ allSamples: true, profile: aged, country: null })).geminiAllowed,
    ).toBe(false);
  });

  it("the free kill switch beats consent and the samples exception", () => {
    const off = { ...ON, free: false };
    expect(eligibility(input({ profile: consented(), switches: off })).freeAllowed).toBe(false);
    expect(eligibility(input({ allSamples: true, switches: off })).freeAllowed).toBe(false);
    expect(eligibility(input({ profile: consented(), switches: off })).geminiAllowed).toBe(false);
  });

  it("a user past the paid allowance gets off with user_quota", () => {
    const e = eligibility(
      input({ paid: { mode: "full", pausedReason: null }, userQuotaExceeded: true }),
    );
    expect(e.paidMode).toBe("off");
    expect(e.pausedReason).toBe("user_quota");
  });
});

describe("key B and the :free slot (0.1 item 14, 3.2, section 12)", () => {
  it("without OPENROUTER_FREE_API_KEY the or-free slot never runs", async () => {
    const noB = buildLlmConfig({ ...ALL_KEYS, OPENROUTER_FREE_API_KEY: "" });
    expect(noB.openrouterFreeKey).toBeUndefined();
    const { caller, called } = recordingCaller();
    const chain = createChain({ cfg: noB, store: memoryStore(), budget: freeBudget, call: caller });
    const e = elig({ paidMode: "off" });
    for (const role of ["writer", "judge"] as const) {
      expect(chain.slotsFor(role, e).some((s) => s.provider === "openrouter_free")).toBe(false);
      await chain.run(task(role), ctx(e));
    }
    expect(called.some((s) => s.provider === "openrouter_free")).toBe(false);
  });

  it("a key B model ID that does not end in :free is never called", async () => {
    const paidOnB = buildLlmConfig({ ...ALL_KEYS, OR_FREE_MODEL: "meta/muse-ember-1.1" });
    const { caller, called } = recordingCaller();
    const chain = createChain({
      cfg: paidOnB,
      store: memoryStore(),
      budget: freeBudget,
      call: caller,
    });
    const e = elig({ paidMode: "off" });
    expect(chain.slotsFor("writer", e).some((s) => s.provider === "openrouter_free")).toBe(false);
    await chain.run(task("writer"), ctx(e));
    expect(called.some((s) => s.provider === "openrouter_free")).toBe(false);
  });

  it("only key B set with a non-:free model: no free writer counts as open", async () => {
    const onlyB = buildLlmConfig({
      OPENROUTER_FREE_API_KEY: "b",
      OR_FREE_MODEL: "meta/muse-ember-1.1",
    });
    // The chain would never call this slot (previous test), so the guard must not treat it as a
    // free path: otherwise /ask answers 409 "allow free providers" for a path that cannot run.
    expect(await anyFreeWriterOpen(memoryStore(), onlyB)).toBe(false);
  });

  it("key A unset and key B unset: no OpenRouter slot at all", () => {
    const none = buildLlmConfig({ GROQ_API_KEY: "q" });
    const chain = createChain({
      cfg: none,
      store: memoryStore(),
      budget: freeBudget,
      call: recordingCaller().caller,
    });
    for (const role of ROLES) {
      const slots = chain.slotsFor(role, elig());
      expect(slots.every((s) => s.provider === "groq")).toBe(true);
    }
  });
});

describe("paid mode decisions (4.5)", () => {
  const L = { dailyBudgetUsd: 1, paidFloorUsd: 0.25, economyBelowUsd: 1 };
  const ok = {
    paidEnabled: true,
    limitUsd: 5,
    keyCircuitOpen: false,
    remainingUsd: 4,
    dailySpendUsd: 0,
  };
  const cases: Array<
    [
      string,
      Partial<typeof ok> | { limitUsd: null } | { remainingUsd: null },
      PaidMode,
      PausedReason | null,
    ]
  > = [
    ["healthy", {}, "full", null],
    ["paid switch off", { paidEnabled: false }, "off", "disabled"],
    ["no cap set", { limitUsd: null }, "off", "disabled"],
    ["no reading", { remainingUsd: null }, "off", "disabled"],
    ["key circuit open", { keyCircuitOpen: true }, "off", "floor"],
    ["below the floor", { remainingUsd: 0.2499 }, "off", "floor"],
    ["negative remaining", { remainingUsd: -1 }, "off", "floor"],
    ["at the daily cap", { dailySpendUsd: 1 }, "off", "daily_cap"],
    ["past the daily cap", { dailySpendUsd: 1.5 }, "off", "daily_cap"],
    ["just under the daily cap", { dailySpendUsd: 0.9999 }, "full", null],
    ["below the economy line", { remainingUsd: 0.9999 }, "economy", null],
    ["at the economy line", { remainingUsd: 1 }, "full", null],
    ["at the floor", { remainingUsd: 0.25 }, "economy", null],
    ["economy and at the daily cap", { remainingUsd: 0.5, dailySpendUsd: 1 }, "off", "daily_cap"],
    ["floor wins over the daily cap", { remainingUsd: 0.1, dailySpendUsd: 2 }, "off", "floor"],
    [
      "switch wins over everything",
      { paidEnabled: false, remainingUsd: 0.1, dailySpendUsd: 2 },
      "off",
      "disabled",
    ],
  ];
  it.each(cases)("%s", (_name, over, mode, pausedReason) => {
    expect(decidePaidMode({ ...ok, ...over } as typeof ok, L)).toEqual({ mode, pausedReason });
  });

  it("the guard reports the same states from stored rows, and fails closed without a reading", async () => {
    const cfg = { ...cfgAll, aiMock: false };
    const row = (limitRemainingUsd: number | null, limitUsd: number | null = 5) => ({
      provider: "openrouter" as const,
      limitUsd,
      limitRemainingUsd,
      usageUsd: 0,
      freeRequestsLimit: null,
      freeRequestsRemaining: null,
      refreshedAt: new Date(),
    });
    const guard = (budget: ReturnType<typeof row>[]) =>
      createBudgetGuard({
        store: memoryStore({ budget }),
        cfg,
        fetch: async () => new Response("{}", { status: 500 }),
      });
    expect(await guard([row(4)]).paidModeDetail()).toEqual({ mode: "full", pausedReason: null });
    expect(await guard([row(0.9)]).paidModeDetail()).toEqual({
      mode: "economy",
      pausedReason: null,
    });
    expect(await guard([row(0.2)]).paidModeDetail()).toEqual({
      mode: "off",
      pausedReason: "floor",
    });
    expect(await guard([row(4, null)]).paidModeDetail()).toEqual({
      mode: "off",
      pausedReason: "disabled",
    });
    expect(await guard([]).paidModeDetail()).toEqual({ mode: "off", pausedReason: "disabled" });
  });

  it("recorded spend moves the guard to economy, the floor and the daily cap", async () => {
    const cfg = { ...cfgAll, aiMock: false };
    const store = memoryStore({
      budget: [
        {
          provider: "openrouter",
          limitUsd: 5,
          limitRemainingUsd: 1.2,
          usageUsd: 0,
          freeRequestsLimit: null,
          freeRequestsRemaining: null,
          refreshedAt: new Date(),
        },
      ],
    });
    const guard = createBudgetGuard({ store, cfg });
    const spend = (costUsd: number) =>
      store.recordUsage({
        provider: "openrouter",
        slot: "or-writer",
        modelRequested: "m",
        model: "m",
        upstream: null,
        privacy: "zdr",
        role: "writer",
        inputTokens: 0,
        outputTokens: 0,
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
    expect((await guard.paidModeDetail()).mode).toBe("full");
    await spend(0.3);
    expect((await guard.paidModeDetail()).mode).toBe("economy");
    // Free-provider rows cost 0 and never move the paid budget.
    await store.recordUsage({
      provider: "groq",
      slot: "groq-writer",
      modelRequested: "m",
      model: "m",
      upstream: null,
      privacy: "retained",
      role: "writer",
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      costUsd: 0,
      latencyMs: 1,
      outcome: "ok",
      httpStatus: 200,
      limitSource: null,
      runId: null,
      jobId: null,
      documentIds: [],
    });
    expect((await guard.paidModeDetail()).mode).toBe("economy");
    await spend(0.7);
    expect(await guard.paidModeDetail()).toEqual({ mode: "off", pausedReason: "floor" });
  });

  it("canAfford refuses a paid call that would cross the floor or the daily cap, and always allows free slots", async () => {
    const cfg = { ...cfgAll, aiMock: false };
    const slots = buildSlots(cfg);
    const judge = slots.find((s) => s.id === "or-judge") as SlotSpec;
    const groq = slots.find((s) => s.id === "groq-writer") as SlotSpec;
    const mk = (limitRemainingUsd: number | null) =>
      createBudgetGuard({
        store: memoryStore({
          budget: [
            {
              provider: "openrouter",
              limitUsd: 5,
              limitRemainingUsd,
              usageUsd: 0,
              freeRequestsLimit: null,
              freeRequestsRemaining: null,
              refreshedAt: new Date(),
            },
          ],
        }),
        cfg,
      });
    // Estimate: (8000 * 1.5 + 2000 * 7.5) / 1e6 * 1.1 = 0.0297.
    expect(await mk(4).canAfford(judge, 8_000, 2_000)).toBe(true);
    expect(await mk(0.27).canAfford(judge, 8_000, 2_000)).toBe(false);
    expect(await mk(null).canAfford(judge, 8_000, 2_000)).toBe(false);
    expect(await mk(null).canAfford(groq, 8_000, 2_000)).toBe(true);
  });
});

describe("the /ask guard: codes, pausedReason and Retry-After (3.7, 9.1)", () => {
  const reasons: PausedReason[] = ["daily_cap", "floor", "disabled", "user_quota"];

  it("paid on: never refuses", () => {
    for (const paidMode of ["full", "economy"] as const) {
      for (const freeAllowed of [true, false]) {
        expect(
          guardRefusal({
            paidMode,
            pausedReason: null,
            freeAllowed,
            consented: false,
            freeOpen: false,
          }),
        ).toBeNull();
      }
    }
  });

  it.each(reasons)(
    "off (%s), no consent, a free writer open: 409 with the reason and no Retry-After",
    (reason) => {
      const r = guardRefusal({
        paidMode: "off",
        pausedReason: reason,
        freeAllowed: false,
        consented: false,
        freeOpen: true,
      });
      expect(r).toMatchObject({
        status: 409,
        code: "fallback_consent_required",
        pausedReason: reason,
      });
      expect(r?.retryAfterMidnight).toBe(false);
    },
  );

  it.each(reasons)(
    "off (%s), no free path: 503 budget_reached; Retry-After only for the daily reasons",
    (reason) => {
      for (const consentedNow of [true, false]) {
        const r = guardRefusal({
          paidMode: "off",
          pausedReason: reason,
          freeAllowed: consentedNow,
          consented: consentedNow,
          freeOpen: false,
        });
        expect(r).toMatchObject({ status: 503, code: "budget_reached", pausedReason: reason });
        expect(r?.retryAfterMidnight).toBe(reason === "daily_cap" || reason === "user_quota");
      }
    },
  );

  it("consented but the free kill switch is off: 503, never a consent prompt", () => {
    const r = guardRefusal({
      paidMode: "off",
      pausedReason: "floor",
      freeAllowed: false,
      consented: true,
      freeOpen: true,
    });
    expect(r?.code).toBe("budget_reached");
  });

  it("off with consent and an open free writer: the run may start", () => {
    expect(
      guardRefusal({
        paidMode: "off",
        pausedReason: "daily_cap",
        freeAllowed: true,
        consented: true,
        freeOpen: true,
      }),
    ).toBeNull();
  });
});

describe("the guard's idea of a free path matches what the chain can run for this caller (3.7)", () => {
  // Today's real configuration: key B unset (or-free off), so the free writers are Gemini and Groq.
  const cfgToday = buildLlmConfig({
    OPENROUTER_API_KEY: "a",
    GEMINI_API_KEY: "g",
    GROQ_API_KEY: "q",
  });

  it("Groq's writer circuit open, caller consented but not eligible for Gemini: 503 budget_reached, not a run with no slot", async () => {
    const store = memoryStore();
    const groqWriter = buildSlots(cfgToday).find((x) => x.id === "groq-writer") as SlotSpec;
    await store.open(modelScope(groqWriter), "quota_exhausted", new Date(Date.now() + 3_600_000));
    // Base consent, no Gemini consent, and a country where Gemini is not offered.
    const e = eligibility(
      input({
        profile: consented({ allow_gemini_free: false, gemini_consent_version: null }),
        country: "DE",
        cfg: cfgToday,
        paid: { mode: "off", pausedReason: "daily_cap" },
      }),
    );
    expect(e.freeAllowed).toBe(true);
    expect(e.geminiAllowed).toBe(false);
    // What the chain could actually run for this caller: nothing.
    const chain = createChain({
      cfg: cfgToday,
      store,
      budget: freeBudget,
      call: recordingCaller().caller,
    });
    const runnable: string[] = [];
    for (const slot of chain.slotsFor("writer", e)) {
      if (!(await store.isOpen(modelScope(slot)))) runnable.push(slot.id);
    }
    expect(runnable).toEqual([]);
    // The /ask guard, composed as routes/ask.ts composes it.
    const refusal = guardRefusal({
      paidMode: e.paidMode,
      pausedReason: e.pausedReason,
      freeAllowed: e.freeAllowed,
      consented: e.consented,
      freeOpen: e.paidMode === "off" && (await anyFreeWriterOpen(store, cfgToday)),
    });
    expect(refusal).toMatchObject({
      status: 503,
      code: "budget_reached",
      pausedReason: "daily_cap",
    });
  });
});

describe("the chain under a paused budget and per-user free allowance (3.5, 3.6)", () => {
  it("paid off with consent: only free providers are called, and no usage row has an owner or content", async () => {
    const store = memoryStore();
    const { caller, called } = recordingCaller();
    const budget: BudgetGuard = { ...freeBudget, record: (row) => store.recordUsage(row) };
    const chain = createChain({ cfg: cfgAll, store, budget, call: caller });
    const e = elig({ paidMode: "off", geminiAllowed: false, ownerId: "owner-secret-id" });
    const w = await chain.run(task("writer"), ctx(e));
    const j = await chain.run(task("judge"), ctx({ ...e, excludeFamilies: w.families }));
    expect(called.every((s) => s.tier === "free")).toBe(true);
    expect(called.some((s) => s.provider === "openrouter" || s.provider === "gemini")).toBe(false);
    expect(j.slot.family).not.toBe(w.slot.family);
    expect(store.usage.length).toBe(2);
    for (const row of store.usage) {
      const text = JSON.stringify(row);
      expect(text).not.toContain(CANARY);
      expect(text).not.toContain("owner-secret-id");
      expect(
        Object.keys(row).filter((k) =>
          /owner|user|prompt|question|text|content|quote|^reason$|message/i.test(k),
        ),
      ).toEqual([]);
      expect(row.privacy).not.toBeNull();
      expect(row.provider).toBeTruthy();
      expect(row.model).toBeTruthy();
    }
  });

  it("paid off without consent: nothing is called and the chain reports consent_required", async () => {
    const { caller, called } = recordingCaller();
    const chain = createChain({
      cfg: cfgAll,
      store: memoryStore(),
      budget: freeBudget,
      call: caller,
    });
    const e = elig({ paidMode: "off", freeAllowed: false, geminiAllowed: false });
    await expect(chain.run(task("writer"), ctx(e))).rejects.toMatchObject({
      name: "ChainExhaustedError",
      reason: "consent_required",
    });
    expect(called).toEqual([]);
  });

  it("free answers: 10 a day signed in, 5 as a guest, counted per owner, then free slots are skipped", async () => {
    const store = memoryStore();
    const { caller, called } = recordingCaller();
    const chain = createChain({ cfg: cfgAll, store, budget: freeBudget, call: caller });
    const run = (ownerId: string, isGuest: boolean) =>
      chain.run(
        task("writer"),
        ctx(elig({ paidMode: "off", geminiAllowed: false, ownerId, isGuest })),
      );
    for (let i = 0; i < 10; i++) await run("user-a", false);
    const before = called.length;
    const err = await run("user-a", false).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ChainExhaustedError);
    expect(called.length).toBe(before); // no provider saw the 11th question
    for (let i = 0; i < 5; i++) await run("guest-a", true);
    await expect(run("guest-a", true)).rejects.toBeInstanceOf(ChainExhaustedError);
    // Another account is untouched.
    await expect(run("user-b", false)).resolves.toBeTruthy();
  });

  it("a paid writer does not use up a free answer", async () => {
    const store = memoryStore();
    let consumed = 0;
    const counting = {
      ...store,
      consumeFreeAnswer: async (o: string, l: number) => {
        consumed += 1;
        return store.consumeFreeAnswer(o, l);
      },
    };
    const chain = createChain({
      cfg: cfgAll,
      store: counting,
      budget: freeBudget,
      call: recordingCaller().caller,
    });
    const w = await chain.run(task("writer"), ctx(elig({ paidMode: "full" })));
    expect(w.slot.tier).toBe("paid");
    expect(consumed).toBe(0);
  });

  it("an open key circuit on key A stops every paid slot", async () => {
    const store = memoryStore();
    await store.open("key:openrouter", "budget_exhausted", new Date(Date.now() + 60_000));
    const { caller, called } = recordingCaller();
    const chain = createChain({ cfg: cfgAll, store, budget: freeBudget, call: caller });
    await chain.run(task("writer"), ctx(elig({ paidMode: "full", geminiAllowed: false })));
    expect(called.some((s) => s.provider === "openrouter")).toBe(false);
  });

  it("a paid slot the budget cannot afford is skipped without a provider call", async () => {
    const { caller, called } = recordingCaller();
    const poor: BudgetGuard = {
      ...freeBudget,
      canAfford: async (s) => s.provider !== "openrouter",
    };
    const chain = createChain({ cfg: cfgAll, store: memoryStore(), budget: poor, call: caller });
    const e = elig({ paidMode: "full", freeAllowed: false, geminiAllowed: false });
    await expect(chain.run(task("writer"), ctx(e))).rejects.toMatchObject({
      reason: "budget_reached",
    });
    expect(called).toEqual([]);
  });
});

describe("privacy classes (3.1)", () => {
  it("Gemini free is may_train, Groq is retained unless ZDR is confirmed, unknown OpenRouter pairs are safety_retention", () => {
    const slots = buildSlots(cfgAll);
    const by = (id: string) => slots.find((s) => s.id === id) as SlotSpec;
    expect(privacyFor(by("gemini-a"), null, false)).toBe("may_train");
    expect(privacyFor(by("gemini-b"), "Google", true)).toBe("may_train");
    expect(privacyFor(by("groq-writer"), null, false)).toBe("retained");
    expect(privacyFor(by("groq-writer"), null, true)).toBe("zdr");
    expect(openrouterPrivacy("openai/gpt-6-luna", "SomeNewHost")).toBe("safety_retention");
    expect(openrouterPrivacy("unknown/model", "Azure")).toBe("safety_retention");
    expect(openrouterPrivacy("openai/gpt-6-luna", null)).toBe("safety_retention");
    expect(privacyFor(by("or-free"), "Google", false)).toBe("safety_retention");
  });

  it("the answer's class is the weakest of its calls", () => {
    expect(weakestPrivacy(["zdr", "safety_retention"])).toBe("safety_retention");
    expect(weakestPrivacy(["zdr", "retained", "safety_retention"])).toBe("retained");
    expect(weakestPrivacy(["retained", "may_train", "zdr"])).toBe("may_train");
  });

  it("every configured slot has a privacy class, a provider and a model", () => {
    for (const s of buildSlots(cfgAll)) {
      expect(["zdr", "safety_retention", "retained", "may_train"]).toContain(s.privacy);
      expect(s.model.length).toBeGreaterThan(0);
      if (s.provider === "gemini") expect(s.privacy).toBe("may_train");
      if (s.provider === "openrouter_free") expect(s.model.endsWith(":free")).toBe(true);
    }
  });
});
