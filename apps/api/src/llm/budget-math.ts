import type { PaidMode, PausedReason, SlotSpec } from "./types.js";

// Pure budget maths (docs/DECISIONS.md 3.3, 4.5; day-1 results 5.5). No I/O.

/** /key lags the reported cost by minutes (day-1 1.3): subtract calls from this window too. */
export const KEY_LAG_OVERLAP_MS = 10 * 60_000;
/** canAfford margin over list price (4.5). */
export const ESTIMATE_MARGIN = 1.1;

export interface BudgetLimits {
  dailyBudgetUsd: number;
  paidFloorUsd: number;
  economyBelowUsd: number;
}

/**
 * Remaining key A budget between refreshes: `limit_remaining` minus every key A cost recorded
 * since `refreshed_at − 10 min`. Counting a call twice fails closed. Null when unknown.
 */
export function remainingUsd(
  limitRemainingUsd: number | null,
  costSinceOverlapUsd: number,
): number | null {
  if (limitRemainingUsd === null) return null;
  return limitRemainingUsd - costSinceOverlapUsd;
}

/** The start of the window whose costs are subtracted from the last /key reading. */
export function overlapStart(refreshedAt: Date): Date {
  return new Date(refreshedAt.getTime() - KEY_LAG_OVERLAP_MS);
}

export interface PaidModeInput {
  paidEnabled: boolean;
  limitUsd: number | null;
  keyCircuitOpen: boolean;
  remainingUsd: number | null;
  dailySpendUsd: number;
}

export interface PaidModeDecision {
  mode: PaidMode;
  pausedReason: PausedReason | null;
}

/** 4.5 "Paid mode". */
export function decidePaidMode(i: PaidModeInput, l: BudgetLimits): PaidModeDecision {
  if (!i.paidEnabled || i.limitUsd === null || i.remainingUsd === null) {
    return { mode: "off", pausedReason: "disabled" };
  }
  if (i.keyCircuitOpen || i.remainingUsd < l.paidFloorUsd) {
    return { mode: "off", pausedReason: "floor" };
  }
  if (i.dailySpendUsd >= l.dailyBudgetUsd) return { mode: "off", pausedReason: "daily_cap" };
  if (i.remainingUsd < l.economyBelowUsd) return { mode: "economy", pausedReason: null };
  return { mode: "full", pausedReason: null };
}

/** Worst-case cost of one call at list price plus the margin (4.5). Free slots cost 0. */
export function estimateUsd(slot: SlotSpec, inputTokens: number, maxOutputTokens: number): number {
  if (!slot.price) return 0;
  return (
    ((inputTokens * slot.price.inPerM + maxOutputTokens * slot.price.outPerM) / 1e6) *
    ESTIMATE_MARGIN
  );
}

/** 4.5 "Pre-call check". */
export function affordable(
  estimate: number,
  remaining: number | null,
  dailySpendUsd: number,
  l: BudgetLimits,
): boolean {
  if (estimate === 0) return true;
  if (remaining === null) return false;
  return estimate <= remaining - l.paidFloorUsd && dailySpendUsd + estimate <= l.dailyBudgetUsd;
}

/** Per-user paid allowance (3.3, 7.4): signed-in 10 a day, guests 3, all guests together 25. */
export const PAID_QUESTIONS_PER_DAY = { user: 10, guest: 3, allGuests: 25 } as const;
/** Free answers a day (9.3 limits): signed-in 10, guests 5. */
export const FREE_ANSWERS_PER_DAY = { user: 10, guest: 5 } as const;

export interface KeyReading {
  limitUsd: number | null;
  limitRemainingUsd: number | null;
  usageUsd: number | null;
  freeRequestsLimit: number | null;
  freeRequestsRemaining: number | null;
}

/** Parses GET /api/v1/key. Reads numbers only; never the label. */
export function parseKeyResponse(body: unknown): KeyReading | null {
  const root = body !== null && typeof body === "object" ? (body as Record<string, unknown>) : null;
  const d = root?.data;
  if (d === null || typeof d !== "object") return null;
  const r = d as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const free =
    r.free_model_daily_requests !== null && typeof r.free_model_daily_requests === "object"
      ? (r.free_model_daily_requests as Record<string, unknown>)
      : {};
  return {
    limitUsd: n(r.limit),
    limitRemainingUsd: n(r.limit_remaining),
    usageUsd: n(r.usage),
    freeRequestsLimit: n(free.limit),
    freeRequestsRemaining: n(free.remaining),
  };
}
