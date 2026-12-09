// Plan limits and protocol constants shared by the web app and the API.
// Starting values from docs/IMPLEMENTATION.md section 7.6; docs/DECISIONS.md may tighten them for free tiers.

export const PLAN_LIMITS = {
  user: {
    maxFileBytes: 50 * 1024 * 1024,
    maxPages: 500,
    maxDocuments: 20,
    maxStorageBytes: 150 * 1024 * 1024,
    questionsPerDay: 100,
  },
  guest: {
    maxFileBytes: 20 * 1024 * 1024,
    maxPages: 150,
    maxDocuments: 3,
    maxStorageBytes: 40 * 1024 * 1024,
    questionsPerDay: 30,
    workspaceDays: 7,
  },
} as const;

export type PlanKind = keyof typeof PLAN_LIMITS;

/** Longest question accepted, in characters. */
export const QUESTION_MAX_CHARS = 2000;

/** Interval of SSE comment lines that keep proxies from closing the stream. */
export const SSE_HEARTBEAT_MS = 15_000;

/** Hard deadline for one answer run, end to end. */
export const ANSWER_DEADLINE_MS = 45_000;

/** At most this many retrieval rounds per answer. */
export const MAX_RETRIEVAL_ROUNDS = 2;

/** Upload pauses for everyone when the project passes this share of a free-plan quota. */
export const PROJECT_QUOTA_GUARD = 0.8;

export const PDF_MIME_TYPE = "application/pdf";
