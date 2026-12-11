import type { BudgetState, PausedReason } from "@sourcelens/shared";

import type { StatusTone } from "@/components/common/status-line";
import { pausedReasonText } from "@/lib/api/errors";

// The free-provider consent notice itself comes from packages/shared (CONSENT_TEXT and
// GEMINI_CONSENT_TEXT, DECISIONS.md 3.7) and is rendered by components/consent.

export interface BudgetCopy {
  tone: StatusTone;
  title: string;
  detail: string;
}

/**
 * How answers are being written for this person today, in plain words (DECISIONS.md 3.4 and 3.7).
 * The reason comes from GET /usage (`budget.pausedReason`); only `daily_cap` and `user_quota`
 * promise a time, through the shared paused messages.
 */
export function budgetCopy(
  state: BudgetState,
  fallbackAllowed: boolean,
  pausedReason: PausedReason | null,
): BudgetCopy {
  const reason = pausedReason ? pausedReasonText(pausedReason) : "The paid quota is used up.";
  switch (state) {
    case "ok":
      // The project can pay, but this person has used today's paid questions.
      if (pausedReason === "user_quota") {
        return fallbackAllowed
          ? {
              tone: "caution",
              title: "Free providers are answering your questions",
              detail:
                "You have used today’s paid questions, so the free providers you allowed write and check your answers until 00:00 UTC. Each answer names the provider that wrote it and the one that checked it.",
            }
          : {
              tone: "caution",
              title: "You have used today’s paid questions",
              detail:
                "Asking resumes at 00:00 UTC, or allow free providers below to keep asking now. Reading and deleting still work.",
            };
      }
      return {
        tone: "verified",
        title: "Answering normally",
        detail: "Paid models, reached through OpenRouter, write and check every answer.",
      };
    case "primary_exhausted":
      return fallbackAllowed
        ? {
            tone: "caution",
            title: "Free providers are answering",
            detail:
              "The paid quota is used up, so the free providers you allowed write and check answers instead. Each answer names the provider that wrote it and the one that checked it.",
          }
        : {
            tone: "caution",
            title: "Questions about your documents are paused",
            detail: `${reason} Allow free providers below to keep asking. Questions about the sample documents can still be answered, and reading and deleting still work.`,
          };
    case "all_exhausted":
      return {
        tone: "danger",
        title: "Asking is paused",
        detail: `${reason} No free provider is available right now. Reading and deleting still work.`,
      };
  }
}
