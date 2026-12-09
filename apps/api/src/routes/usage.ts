import { type BudgetState, Usage } from "@sourcelens/shared";
import { Router } from "express";
import { auth } from "../http/auth.js";
import { getBudgetState } from "../llm/budget.js";
import { getQuestionsUsed, getSettings } from "../repo/profiles.js";
import { getOwnerUsage, type OwnerUsage, planFor, uploadsPaused } from "../repo/quota.js";

// GET /usage. Mounted by app.ts; see packages/shared/src/routes.ts for the contract.
export const usageRouter: Router = Router();

usageRouter.get("/usage", async (_req, res) => {
  const { userId, isGuest, db } = auth(res);
  const date = utcDay(new Date());
  const [questionsUsed, owned, settings, budgetState, paused] = await Promise.all([
    getQuestionsUsed(db, userId, date),
    getOwnerUsage(userId),
    getSettings(db, userId),
    getBudgetState(),
    uploadsPaused(),
  ]);
  const usage = toUsage({
    date,
    isGuest,
    questionsUsed,
    owned,
    budgetState,
    fallbackAllowed: settings?.allowFreeFallback ?? false,
    uploadsPaused: paused,
  });
  res.json(Usage.parse(usage));
});

/** The UTC calendar day, yyyy-mm-dd: the day quotas count against (consume_question uses UTC too). */
export function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export interface UsageInput {
  date: string;
  isGuest: boolean;
  questionsUsed: number;
  owned: OwnerUsage;
  budgetState: BudgetState;
  fallbackAllowed: boolean;
  uploadsPaused: boolean;
}

/** Today's use against the caller's plan (guest or signed-in user). */
export function toUsage(input: UsageInput): Usage {
  const plan = planFor(input.isGuest);
  return {
    date: input.date,
    isGuest: input.isGuest,
    questionsUsed: input.questionsUsed,
    questionsLimit: plan.questionsPerDay,
    documents: input.owned.documents,
    documentsLimit: plan.maxDocuments,
    storageBytes: input.owned.storageBytes,
    storageLimit: plan.maxStorageBytes,
    budget: { state: input.budgetState, fallbackAllowed: input.fallbackAllowed },
    uploadsPaused: input.uploadsPaused,
  };
}
