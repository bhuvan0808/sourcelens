import { describe, expect, it } from "vitest";
import type { Env } from "../config/env.js";
import { missingRequired, paidReadiness } from "./health.js";
import { sliceWindow, summariseSpend } from "./internal.js";

describe("sliceWindow", () => {
  it("stops 30 s before the platform deadline and aborts 5 s before it", () => {
    const deadline = new Date(1_000_000);
    expect(sliceWindow(700_000, deadline)).toEqual({ stopAt: 970_000, abortAt: 995_000 });
  });

  it("without a deadline (local), stops 270 s from now", () => {
    expect(sliceWindow(0, undefined)).toEqual({ stopAt: 270_000, abortAt: 295_000 });
  });
});

describe("summariseSpend", () => {
  it("sums today's cost by provider and by provider and slot", () => {
    expect(
      summariseSpend([
        { provider: "openrouter", slot: "or-writer", cost_usd: 0.01 },
        { provider: "openrouter", slot: "or-judge", cost_usd: "0.02" },
        { provider: "openrouter", slot: "or-writer", cost_usd: 0.03 },
        { provider: "groq", slot: null, cost_usd: null },
      ]),
    ).toEqual({
      byProvider: { openrouter: 0.06, groq: 0 },
      bySlot: { "openrouter:or-writer": 0.04, "openrouter:or-judge": 0.02, "groq:unknown": 0 },
      totalUsd: 0.06,
    });
  });
});

describe("readiness", () => {
  const base = { AI_MOCK: false } as Env;

  it("names missing Workers AI variables, and the secrets only in production", () => {
    expect(missingRequired(base, false)).toEqual(["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"]);
    expect(missingRequired({ ...base, AI_MOCK: true }, false)).toEqual([]);
    expect(
      missingRequired(
        { ...base, CLOUDFLARE_ACCOUNT_ID: "a", CLOUDFLARE_API_TOKEN: "t" } as Env,
        true,
      ),
    ).toEqual(["JOB_RUNNER_SECRET", "CRON_SECRET"]);
  });

  it("reports paid calls disabled without key A or without a known key limit", () => {
    expect(paidReadiness(false, 5)).toBe("disabled_no_key");
    expect(paidReadiness(true, null)).toBe("disabled_no_cap");
    expect(paidReadiness(true, "5.000000")).toBe("enabled");
  });
});
