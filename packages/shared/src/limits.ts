// Plan limits and protocol constants shared by the web app and the API.
// Values from docs/DECISIONS.md 7.4 and 9.3.

export const PLAN_LIMITS = {
  user: {
    maxFileBytes: 50_000_000,
    maxPages: 500,
    maxDocuments: 10,
    maxStorageBytes: 150 * 1024 * 1024,
    questionsPerDay: 30,
    pagesPerDay: 1_000,
    paidQuestionsPerDay: 10,
    freeAnswersPerDay: 10,
    briefsPerDay: 5,
  },
  guest: {
    maxFileBytes: 20_000_000,
    maxPages: 150,
    maxDocuments: 3,
    maxStorageBytes: 40 * 1024 * 1024,
    questionsPerDay: 15,
    pagesPerDay: 300,
    paidQuestionsPerDay: 3,
    freeAnswersPerDay: 5,
    briefsPerDay: 1,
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

/** At most this many model calls per answer run. */
export const MAX_MODEL_CALLS = 8;

/** Embedding model recorded on every version; search scores only vectors from this model. */
export const EMBEDDING_MODEL_ID = "workers-ai:@cf/baai/bge-small-en-v1.5:cls";

// ---------- Free-provider consent (docs/DECISIONS.md 3.7) ----------

/**
 * Base consent version while Groq may keep text up to 30 days. Bumped when the text changes, so
 * everyone who allowed an earlier text is asked again. "2026-12-10.groq-30d" (and ".groq-zdr")
 * said the providers could be turned off "in Settings", a page that does not exist; ".r2" names
 * the Account page.
 */
export const CONSENT_VERSION_GROQ_30D = "2026-12-10.groq-30d.r2";
/** Base consent version once Groq zero data retention is confirmed (GROQ_ZDR_CONFIRMED=true). */
export const CONSENT_VERSION_GROQ_ZDR = "2026-12-10.groq-zdr.r2";
/**
 * Version of the separate Gemini free-tier consent. Bumped when its text changes, so everyone who
 * allowed an earlier text is asked again ("2026-12-10" did not mention YouTube links;
 * "2026-12-10.youtube" had the same words as ".r2" with a typewriter apostrophe).
 */
export const GEMINI_CONSENT_VERSION = "2026-12-10.youtube.r2";

/** The base consent version the server renders, given whether Groq zero data retention is confirmed. */
export function currentConsentVersion(groqZdrConfirmed: boolean): string {
  return groqZdrConfirmed ? CONSENT_VERSION_GROQ_ZDR : CONSENT_VERSION_GROQ_30D;
}

export const CONSENT_TEXT = {
  title: "Use free AI providers when the paid quota runs out?",
  intro:
    "SourceLens normally sends your question, recent turns of the conversation and the passages used to answer it, through OpenRouter, only to providers that do not train on them. Some may keep text to check for abuse; Google keeps text its safety checks flag for up to 90 days. When the paid quota is used up, SourceLens can use free providers instead:",
  groq30d:
    "Groq (free tier). Does not train on your text. May keep it for up to 30 days to investigate abuse.",
  groqZdr: "Groq (free tier). Does not train on your text, and zero data retention is on.",
  openrouterFree:
    "OpenRouter free models. Routed only to endpoints that do not train on your text; they may keep it to check for abuse (Google: flagged text, up to 90 days).",
  age: "I am 18 or older.",
  allow: "Allow these providers",
  notNow: "Not now",
  footer:
    "Every answer shows which provider wrote and checked it. You can turn these off at any time on the Account page.",
} as const;

export const GEMINI_CONSENT_TEXT = {
  title: "Also allow Google Gemini (free tier)?",
  body: "Your question and the document excerpts used to answer it are sent to Google. With this permission, Google Gemini’s free tier may also receive the links of YouTube videos you add, to transcribe them. Google may use what it receives to improve its products, and human reviewers may read it. Google asks that sensitive, confidential or personal information not be sent to its free tier, so do not allow this for such documents. Deleting a document in SourceLens does not delete what Google already received.",
  toggle: "Allow Google Gemini (free tier).",
  notOffered: "Google’s free tier is not offered in your region.",
} as const;

/** Paused messages per PausedReason (3.7). Each is followed by PAUSED_SUFFIX. */
export const PAUSED_MESSAGES = {
  daily_cap: "Today's paid quota is used up. Asking resumes at 00:00 UTC.",
  user_quota: "You have used today's paid questions. Asking resumes at 00:00 UTC.",
  floor: "This demo's paid quota is used up.",
  disabled: "Asking is paused.",
} as const;
export const PAUSED_SUFFIX = "Reading and deleting still work.";
