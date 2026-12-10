// The guard shared by POST /ask and POST /tools/:kind (DECISIONS.md 3.5, 3.7, 8.10, 9.1). Before
// any stream opens it answers with JSON errors: the kill switch, then consent and budget, then the
// daily question quota and the paid allowance (counted last, so a refused run uses up no
// question). A document tool run counts as one question, exactly like an answer.
import { PAUSED_MESSAGES, PAUSED_SUFFIX } from "@sourcelens/shared";
import type { Db } from "../db/clients.js";
import { HttpError } from "../lib/errors.js";
import { log } from "../lib/log.js";
import { anyFreeWriterOpen, budgetGuard } from "../llm/budget.js";
import type { PaidModeDecision } from "../llm/budget-math.js";
import { llmConfig } from "../llm/config.js";
import { type EligibilityResult, eligibility } from "../llm/eligibility.js";
import { type KillSwitches, llmStore } from "../llm/store.js";
import { secondsUntilUtcMidnight, utcDate } from "../llm/time.js";
import { consumeUsage, readConsent } from "../repo/ask.js";
import { getDailyUsage } from "../repo/profiles.js";
import { planFor } from "../repo/quota.js";
import { type GuardRefusal, guardRefusal } from "./policy.js";
import type { ScopeDoc } from "./types.js";

/** Guests together get 25 paid questions a day (8.10). */
const GUEST_PAID_POOL = 25;

/** The kill switches, or 503 when asking is switched off (reading and deleting still work). */
export async function assertAskingOn(): Promise<KillSwitches> {
  const switches = await llmStore().killSwitches();
  if (!switches.asking) {
    throw new HttpError(
      "provider_unavailable",
      "Asking is paused. Reading and deleting still work.",
      {
        retryable: true,
      },
    );
  }
  return switches;
}

/** 409 and 503 refusals carry pausedReason (9.1, 9.3); Retry-After only for the daily reasons. */
function refusalError(r: GuardRefusal): HttpError {
  return new HttpError(r.code, `${PAUSED_MESSAGES[r.pausedReason]} ${PAUSED_SUFFIX}`, {
    retryable: r.code === "budget_reached",
    pausedReason: r.pausedReason,
    retryAfterSeconds: r.retryAfterMidnight ? secondsUntilUtcMidnight(new Date()) : undefined,
  });
}

export interface AdmitArgs {
  /** The verified caller (invariant 1) and their request-scoped client. */
  caller: { userId: string; isGuest: boolean; db: Db };
  /** The resolved scope: the caller's active documents with a ready version. */
  docs: readonly ScopeDoc[];
  country: string | null;
  switches: KillSwitches;
  /** Test hook: the budget decision to use instead of the live one. */
  paidOverride?: PaidModeDecision;
  /** Log event for a refusal, for example "ask_refused". */
  refusedEvent: string;
}

/**
 * Admits one question run (an answer or a document tool) or throws its JSON refusal. Refusals
 * that do not depend on counting are decided first, so a refused run never uses up one of the
 * caller's questions; then the daily question and, while paid mode is on, the paid allowance.
 */
export async function admitQuestion(args: AdmitArgs): Promise<EligibilityResult> {
  const { caller, docs, country, switches } = args;
  const cfg = llmConfig();
  const store = llmStore();
  const paid = args.paidOverride ?? (await budgetGuard().paidModeDetail());
  const profile = await readConsent(caller.db, caller.userId);
  const plan = planFor(caller.isGuest);
  // Read only when paid mode is off for this caller: the free allowance then decides (3.5, 3.7).
  let freeLeft: boolean | undefined;
  const freeQuotaLeft = async () => {
    if (freeLeft === undefined) {
      const used = await getDailyUsage(caller.db, caller.userId, utcDate(new Date()));
      freeLeft = used.freeAnswers < plan.freeAnswersPerDay;
    }
    return freeLeft;
  };
  const decide = async (userQuotaExceeded: boolean) => {
    const elig = eligibility({
      ownerId: caller.userId,
      isGuest: caller.isGuest,
      profile,
      allSamples: docs.length > 0 && docs.every((d) => d.isSample),
      country,
      paid: { mode: paid.mode, pausedReason: paid.pausedReason },
      userQuotaExceeded,
      switches,
      cfg,
    });
    const off = elig.paidMode === "off";
    const refusal = guardRefusal({
      paidMode: elig.paidMode,
      pausedReason: elig.pausedReason,
      freeAllowed: elig.freeAllowed,
      consented: elig.consented,
      // Gemini counts only for a caller who may use it; a caller without consent cannot.
      freeOpen:
        off &&
        switches.free &&
        (await anyFreeWriterOpen(store, cfg, { geminiAllowed: elig.geminiAllowed })),
      freeQuotaLeft: off ? await freeQuotaLeft() : true,
    });
    return { elig, refusal };
  };
  const refuse = (refusal: GuardRefusal): never => {
    log.info(args.refusedEvent, { code: refusal.code, pausedReason: refusal.pausedReason });
    throw refusalError(refusal);
  };

  let decision = await decide(false);
  if (decision.refusal) refuse(decision.refusal);

  if (!(await consumeUsage(caller.userId, "questions", plan.questionsPerDay))) {
    throw new HttpError(
      "quota_exceeded",
      "You have asked today's questions. Asking resumes at 00:00 UTC.",
      {
        retryable: true,
        retryAfterSeconds: secondsUntilUtcMidnight(new Date()),
      },
    );
  }

  // Paid allowance (8.10): consumed once per question whenever paid mode is not off. Only this
  // refusal depends on a counter, so it is the one decided after the question was counted.
  if (paid.mode !== "off") {
    let ok = await consumeUsage(caller.userId, "paid_questions", plan.paidQuestionsPerDay);
    if (ok && caller.isGuest) {
      ok = await store.reserveWithLimits(
        "guest-paid-questions",
        utcDate(new Date()),
        1,
        0,
        GUEST_PAID_POOL,
        null,
      );
    }
    if (!ok) {
      decision = await decide(true);
      if (decision.refusal) refuse(decision.refusal);
    }
  }
  return decision.elig;
}
