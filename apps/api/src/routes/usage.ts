import { type BudgetState, type PausedReason, Usage } from "@sourcelens/shared";
import { Router } from "express";
import { auth } from "../http/auth.js";
import { getAppConfig } from "../lib/app-config.js";
import { getBudgetStatus } from "../llm/budget.js";
import { type DailyUsage, effectiveConsent, getConsent, getDailyUsage } from "../repo/profiles.js";
import { getOwnerUsage, type OwnerUsage, planFor, uploadsPaused } from "../repo/quota.js";
import { serverConsentVersion } from "./settings.js";

// GET /usage (DECISIONS.md 9.1, 9.3). Mounted by create-app.ts; see packages/shared/src/routes.ts.
export const usageRouter: Router = Router();

export interface BudgetView {
  state: BudgetState;
  pausedReason: PausedReason | null;
}

usageRouter.get("/usage", async (_req, res) => {
  const { userId, isGuest, db } = auth(res);
  const date = utcDay(new Date());
  const [daily, owned, consent, budget, paused, config] = await Promise.all([
    getDailyUsage(db, userId, date),
    getOwnerUsage(userId),
    getConsent(db, userId),
    getBudgetStatus(),
    uploadsPaused(),
    getAppConfig(),
  ]);
  const usage = toUsage({
    date,
    isGuest,
    daily,
    owned,
    budget,
    paidEnabled: config.paid_enabled,
    fallbackAllowed: consent
      ? effectiveConsent(consent, serverConsentVersion()).freeFallback
      : false,
    uploadsPaused: paused,
  });
  res.json(Usage.parse(usage));
});

/** The UTC calendar day, yyyy-mm-dd: the day quotas count against (consume_usage uses UTC too). */
export function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export interface UsageInput {
  date: string;
  isGuest: boolean;
  daily: DailyUsage;
  owned: OwnerUsage;
  budget: BudgetView;
  /** app_config.paid_enabled: false pauses paid answering for everyone ("disabled"). */
  paidEnabled: boolean;
  fallbackAllowed: boolean;
  uploadsPaused: boolean;
}

/**
 * Why this caller's paid answering is paused, if it is: the project-wide reason first (kill switch,
 * then the budget's own reason), else the caller's own paid allowance for today. Pure.
 */
export function pausedReasonFor(input: UsageInput): PausedReason | null {
  if (!input.paidEnabled) return "disabled";
  if (input.budget.pausedReason) return input.budget.pausedReason;
  const plan = planFor(input.isGuest);
  return input.daily.paidQuestions >= plan.paidQuestionsPerDay ? "user_quota" : null;
}

/** Today's use against the caller's plan (guest or signed-in user). */
export function toUsage(input: UsageInput): Usage {
  const plan = planFor(input.isGuest);
  return {
    date: input.date,
    isGuest: input.isGuest,
    questionsUsed: input.daily.questions,
    questionsLimit: plan.questionsPerDay,
    documents: input.owned.documents,
    documentsLimit: plan.maxDocuments,
    storageBytes: input.owned.storageBytes,
    storageLimit: plan.maxStorageBytes,
    paidQuestionsUsed: input.daily.paidQuestions,
    paidQuestionsLimit: plan.paidQuestionsPerDay,
    freeAnswersUsed: input.daily.freeAnswers,
    freeAnswersLimit: plan.freeAnswersPerDay,
    pagesIngestedToday: input.daily.pagesIngested,
    pagesPerDayLimit: plan.pagesPerDay,
    briefsUsed: input.daily.briefs,
    briefsLimit: plan.briefsPerDay,
    budget: {
      state: input.budget.state,
      fallbackAllowed: input.fallbackAllowed,
      pausedReason: pausedReasonFor(input),
    },
    uploadsPaused: input.uploadsPaused,
  };
}
