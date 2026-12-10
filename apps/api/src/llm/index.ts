import { getDeadline } from "@vercel/functions";
import { budgetGuard } from "./budget.js";
import { createSlotCaller } from "./call.js";
import { createChain } from "./chain.js";
import { llmConfig } from "./config.js";
import { type EligibilityInput, type EligibilityResult, eligibility } from "./eligibility.js";
import { createMockChain } from "./mock.js";
import { type KillSwitches, llmStore } from "./store.js";
import type { ProviderChain, SlotSpec } from "./types.js";

// Entry point of the model layer. The answer graph (C3), the brief job (C2) and the evaluation
// harness call getChain().run(task, ctx). With AI_MOCK=1 (refused in production by getEnv) the
// chain is the deterministic mock of mock.ts.

export {
  anyFreeWriterOpen,
  budgetGuard,
  getBudgetState,
  getBudgetStatus,
  refresh,
} from "./budget.js";
export { ROLE_CAP_MS } from "./chain.js";
export { classify } from "./classify.js";
export type { ConsentProfile, EligibilityInput, EligibilityResult } from "./eligibility.js";
export {
  eligibility,
  GEMINI_ALLOWED_COUNTRIES,
  geminiCountryAllowed,
  hasBaseConsent,
  hasGeminiConsent,
} from "./eligibility.js";
export { MOCK_HOOKS } from "./mock.js";
export { familyOf, weakestPrivacy, writerFamilies } from "./models.js";
export { reportWriterQuality } from "./quality.js";
export { type KillSwitches, llmStore } from "./store.js";
export { secondsUntilUtcMidnight } from "./time.js";
export * from "./types.js";

let chain: (ProviderChain & { allSlots: SlotSpec[] }) | undefined;

export function getChain(): ProviderChain & { allSlots: SlotSpec[] } {
  if (!chain) {
    const cfg = llmConfig();
    chain = cfg.aiMock
      ? createMockChain(cfg)
      : createChain({ cfg, store: llmStore(), budget: budgetGuard(), call: createSlotCaller(cfg) });
  }
  return chain;
}

const ALL_ON: KillSwitches = { asking: true, ingest: true, paid: true, free: true };

/** app_config kill switches through the 15 s cache (10, item 8). Fails closed on a read error. */
export async function killSwitches(): Promise<KillSwitches> {
  try {
    return await llmStore().killSwitches();
  } catch {
    return llmConfig().aiMock ? ALL_ON : { asking: false, ingest: false, paid: false, free: false };
  }
}

/**
 * Eligibility for one run (3.5, 3.7): reads the budget's paid mode and the kill switches, then
 * applies the caller's consent profile (repo/profiles.ts getConsent), samples flag, country
 * (http/country.ts callerCountry) and paid-allowance result.
 */
export async function loadEligibility(
  input: Omit<EligibilityInput, "paid" | "switches" | "cfg">,
): Promise<EligibilityResult> {
  const cfg = llmConfig();
  const [paid, switches] = await Promise.all([budgetGuard().paidModeDetail(), killSwitches()]);
  return eligibility({ ...input, paid, switches, cfg });
}

/** Test hook. */
export function resetChainForTests(): void {
  chain = undefined;
}

/**
 * Run deadline (4.4): min(start + ANSWER_DEADLINE_MS, getDeadline() − 30 s). Jobs pass
 * `deadlineMs` = undefined and get only the platform bound.
 */
export function runDeadline(
  startMs: number,
  deadlineMs: number | undefined = llmConfig().answerDeadlineMs,
): number {
  const platform = getDeadline();
  const bound = platform ? platform.getTime() - 30_000 : Number.POSITIVE_INFINITY;
  const own = deadlineMs === undefined ? Number.POSITIVE_INFINITY : startMs + deadlineMs;
  const at = Math.min(own, bound);
  return Number.isFinite(at) ? at : startMs + llmConfig().answerDeadlineMs;
}
