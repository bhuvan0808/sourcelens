import { describe, expect, it } from "vitest";
import {
  affordable,
  decidePaidMode,
  estimateUsd,
  overlapStart,
  parseKeyResponse,
  remainingUsd,
} from "./budget-math.js";
import { buildLlmConfig } from "./config.js";
import { buildSlots } from "./models.js";

const L = { dailyBudgetUsd: 1, paidFloorUsd: 0.25, economyBelowUsd: 1 };
const base = {
  paidEnabled: true,
  limitUsd: 5,
  keyCircuitOpen: false,
  remainingUsd: 4,
  dailySpendUsd: 0,
};
const slots = buildSlots(buildLlmConfig({}));
const slot = (id: string) => slots.find((s) => s.id === id) as (typeof slots)[number];

describe("paid mode (4.5)", () => {
  it("full above the economy line", () => {
    expect(decidePaidMode(base, L)).toEqual({ mode: "full", pausedReason: null });
  });
  it("economy below $1.00", () => {
    expect(decidePaidMode({ ...base, remainingUsd: 0.99 }, L).mode).toBe("economy");
  });
  it("off at the floor", () => {
    expect(decidePaidMode({ ...base, remainingUsd: 0.24 }, L)).toEqual({
      mode: "off",
      pausedReason: "floor",
    });
  });
  it("off when the key circuit is open", () => {
    expect(decidePaidMode({ ...base, keyCircuitOpen: true }, L).pausedReason).toBe("floor");
  });
  it("off at the daily cap", () => {
    expect(decidePaidMode({ ...base, dailySpendUsd: 1 }, L)).toEqual({
      mode: "off",
      pausedReason: "daily_cap",
    });
  });
  it("disabled by the kill switch or a missing cap (fail closed)", () => {
    expect(decidePaidMode({ ...base, paidEnabled: false }, L).pausedReason).toBe("disabled");
    expect(decidePaidMode({ ...base, limitUsd: null }, L).pausedReason).toBe("disabled");
    expect(decidePaidMode({ ...base, remainingUsd: null }, L).pausedReason).toBe("disabled");
  });
});

describe("remaining with the /key lag overlap (day-1 5.5)", () => {
  it("subtracts costs since refreshed_at minus 10 minutes", () => {
    expect(remainingUsd(4.995695, 0.000284)).toBeCloseTo(4.995411, 6);
    expect(overlapStart(new Date("2026-12-10T05:51:00Z")).toISOString()).toBe(
      "2026-12-10T05:41:00.000Z",
    );
    expect(remainingUsd(null, 0)).toBeNull();
  });
});

describe("canAfford (4.5)", () => {
  it("estimates at list price with a 10% margin", () => {
    // Hydrogen judge: 3,000 in and 2,000 max out = (3000*1.5 + 2000*7.5)/1e6 * 1.1
    expect(estimateUsd(slot("or-judge"), 3_000, 2_000)).toBeCloseTo(0.02145, 6);
    expect(estimateUsd(slot("groq-writer"), 3_000, 2_000)).toBe(0);
  });
  it("needs room above the floor and under the daily cap", () => {
    expect(affordable(0.02, 0.3, 0, L)).toBe(true);
    expect(affordable(0.06, 0.3, 0, L)).toBe(false);
    expect(affordable(0.02, 4, 0.99, L)).toBe(false);
    expect(affordable(0.02, null, 0, L)).toBe(false);
    expect(affordable(0, null, 5, L)).toBe(true);
  });
});

describe("GET /api/v1/key parsing", () => {
  it("reads limits and free requests, never the label", () => {
    const r = parseKeyResponse({
      data: {
        label: "secret-ish",
        limit: 5,
        limit_remaining: 4.995411,
        usage: 0.004589,
        free_model_daily_requests: { limit: 1000, remaining: 1000 },
      },
    });
    expect(r).toEqual({
      limitUsd: 5,
      limitRemainingUsd: 4.995411,
      usageUsd: 0.004589,
      freeRequestsLimit: 1000,
      freeRequestsRemaining: 1000,
    });
    expect(parseKeyResponse({ nope: 1 })).toBeNull();
    expect(parseKeyResponse({ data: { limit: null } })?.limitUsd).toBeNull();
  });
});
