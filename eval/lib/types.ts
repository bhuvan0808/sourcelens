// Shapes written to eval/results/<timestamp>.json. Everything the scorer needs is in the record,
// so a results file can be scored again without the API or the database.
import type { Citation, PausedReason, Provenance, Segment } from "@sourcelens/shared";
import type { GoldenItem } from "../golden.schema.js";
import type { EventTrace, TerminalEvent } from "./sse.js";

/**
 * How one question ended.
 * - answered, abstained: the stream delivered that terminal event.
 * - error: the stream delivered an `error` event.
 * - refused: the API answered with a JSON error before the stream opened (rate limit, quota,
 *   consent, budget, not found).
 * - no_terminal: the stream ended, or the client timed out, without a terminal event.
 * - not_run: never asked (spend cap reached, the document did not become ready, interrupted).
 * Only answered and abstained are measurements. The other four are reported as errors.
 */
export type Outcome = "answered" | "abstained" | "error" | "refused" | "no_terminal" | "not_run";

/** The stored passage a citation points at, loaded with the admin client (`chunks` row). */
export interface StoredPassage {
  chunkId: string;
  documentId: string;
  versionId: string;
  pageNo: number;
  pageEnd: number;
  content: string;
}

export interface CitationCheck {
  n: number;
  chunkId: string;
  /** The chunk row exists and belongs to the test user. */
  found: boolean;
  /** The row's document and version ids equal the ones the citation carries. */
  idsMatch: boolean;
  /** The citation's page lies in the passage's page range. */
  pageInRange: boolean;
  /** `content.slice(start, end) === quote`, compared with no normalisation. */
  quoteMatches: boolean;
  /** What is stored at the cited offsets; null when the row was not found. */
  storedSlice: string | null;
  valid: boolean;
}

export interface Refusal {
  status: number;
  code: string | null;
  message: string | null;
  pausedReason: PausedReason | null;
  retryAfterSeconds: number | null;
}

export interface ActiveVersion {
  docKey: string;
  versionId: string;
  versionNo: number;
}

export interface QuestionRecord {
  item: GoldenItem;
  /** 1-based index of the test user that asked. Null when the question was never assigned. */
  user: number | null;
  askedAt: string | null;
  outcome: Outcome;
  notRunReason: string | null;
  refusal: Refusal | null;
  /** 429 rate_limited responses waited out before this attempt. */
  rateLimitRetries: number;
  runId: string | null;
  conversationId: string | null;
  events: EventTrace[];
  /** Data payloads the shared ServerEvent schema rejected. Any makes the record an error. */
  invalidEvents: number;
  terminal: TerminalEvent | null;
  /** Client-side times from sending the request, in milliseconds. */
  timingsMs: {
    headers: number | null;
    firstEvent: number | null;
    firstStep: number | null;
    terminal: number | null;
    done: number | null;
  };
  /** `timingsMs` from the server's `done` event. */
  serverTimingsMs: Record<string, number> | null;
  provenance: Provenance | null;
  segments: Segment[];
  citations: Citation[];
  citationChecks: CitationCheck[];
  /** The active version of each of the user's documents when the question was sent, by document id. */
  activeVersions: Record<string, ActiveVersion>;
  /** `coverage.instructionPages` of the item's document when the question was sent. */
  instructionPages: number[] | null;
  /** Pages of the item's document known to carry a planted instruction (eval/lib/documents.ts). */
  plantedPages: number[];
  /** Sum of model_usage.cost_usd for this run id; null when it could not be read. */
  costUsd: number | null;
}

export interface SpendReport {
  windowStart: string;
  windowEnd: string | null;
  /** Sum of model_usage.cost_usd for the UTC day, before the first request and after the last. */
  dayTotalBeforeUsd: number | null;
  dayTotalAfterUsd: number | null;
  /** Every model_usage row created in the window, whoever caused it. An upper bound for the run. */
  windowTotalUsd: number | null;
  /**
   * The figure held to --max-usd at the last check: the larger of the window total and the growth
   * of the UTC day total since the run started.
   */
  runningTotalUsd: number | null;
  /** Rows whose run_id is one of this run's questions. */
  questionsUsd: number | null;
  maxUsd: number;
  stoppedByCap: boolean;
}

export interface UserReport {
  user: number;
  userId: string | null;
  documents: { docKey: string; documentId: string; versionId: string; versionNo: number }[];
  ingestMs: number | null;
  /** How the user was removed: DELETE /account (the API purge), the admin API, or not at all. */
  cleanup: "api" | "admin" | "failed" | "pending";
  /** The auth user is gone. False: the purge was accepted but had not finished when the run ended. */
  purged: boolean | null;
  receiptId: string | null;
  error: string | null;
}

export interface RunResults {
  schema: 1;
  startedAt: string;
  finishedAt: string | null;
  target: "prod" | "local";
  api: string;
  goldenPath: string;
  selected: number;
  interrupted: boolean;
  users: UserReport[];
  spend: SpendReport;
  records: QuestionRecord[];
}
