// The /ask guard's consent and budget rule (DECISIONS.md 3.7, 9.1), as a pure function.
import type { PausedReason } from "../llm/types.js";

export interface GuardInput {
  paidMode: "full" | "economy" | "off";
  pausedReason: PausedReason | null;
  /** Free slots may run for this caller (consent, or the samples exception). */
  freeAllowed: boolean;
  /** The caller has current base consent. */
  consented: boolean;
  /** Some free writer slot could run now for this caller (kill switch on, key set, circuits closed). */
  freeOpen: boolean;
  /** The caller has free answers left today (3.5). Absent means yes. */
  freeQuotaLeft?: boolean;
}

export type GuardRefusal = {
  status: 409 | 503;
  code: "fallback_consent_required" | "budget_reached";
  pausedReason: PausedReason;
  /** Retry-After until 00:00 UTC: only for daily_cap and user_quota on 503. */
  retryAfterMidnight: boolean;
};

/** Null when the run may start; otherwise the JSON refusal to send before any stream opens. */
export function guardRefusal(i: GuardInput): GuardRefusal | null {
  if (i.paidMode !== "off") return null;
  const reason: PausedReason = i.pausedReason ?? "disabled";
  // No free answers left today means no free path (3.7 "quota gone"): the chain would skip every
  // free writer, so the run is refused here, before any stream and before a question is counted.
  const quotaGone = i.freeQuotaLeft === false;
  const freeOpen = i.freeOpen && !quotaGone;
  if (i.freeAllowed && freeOpen) return null;
  if (!i.freeAllowed && freeOpen && !i.consented) {
    return {
      status: 409,
      code: "fallback_consent_required",
      pausedReason: reason,
      retryAfterMidnight: false,
    };
  }
  return {
    status: 503,
    code: "budget_reached",
    pausedReason: reason,
    // The free allowance also resets at 00:00 UTC.
    retryAfterMidnight:
      reason === "daily_cap" || reason === "user_quota" || (i.freeOpen && quotaGone),
  };
}
