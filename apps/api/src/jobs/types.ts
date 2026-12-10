// Job runner contracts (DECISIONS.md section 16, frozen). The runner claims a job, hands it to the
// handler registered for its kind, and turns the handler's result into one of the 8.4 job
// functions. Handlers never set the job's state themselves.

export type JobKind = "ingest" | "brief" | "purge_version" | "purge_document" | "purge_account";

/** Claim lanes (8.4): purges run on the light lane; ingest and brief share the one heavy slot. */
export type Lane = "light" | "heavy";

export const LANE_KINDS: Record<Lane, readonly JobKind[]> = {
  light: ["purge_version", "purge_document", "purge_account"],
  heavy: ["ingest", "brief"],
};

export interface SliceContext {
  /** Epoch milliseconds. No new block of work starts with under 20 s left before it (7.1). */
  stopAt: number;
  /** Aborted when the invocation is shutting down; handlers pass it to every network call. */
  signal: AbortSignal;
}

export type JobState = "queued" | "running" | "done" | "failed" | "cancelled";

/** A claimed row of public.jobs (init migration plus `slices`, 8.3). */
export interface JobRow {
  id: string;
  kind: JobKind;
  state: JobState;
  owner_id: string | null;
  document_id: string | null;
  version_id: string | null;
  /** The handler's current step; the runner saves it with the cursor when the job yields. */
  step: string | null;
  cursor: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
  run_after: string;
  lease_until: string | null;
  lease_token: string | null;
  last_error_code: string | null;
  idempotency_key: string | null;
  slices: number;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
}

/**
 * What a step handler asks the runner to do next:
 * - "done": complete_job;
 * - "yield": yield_job with `job.step` and `job.cursor` (out of time; resume in the next slice);
 * - park: park_job until the given time, for a quota wait (refunds the attempt).
 * A thrown JobError fails the job (permanent) or retries it with backoff; any other thrown error
 * retries it.
 */
export type StepResult = "done" | "yield" | { park: Date; reason: string };

export type StepHandler = (job: JobRow, ctx: SliceContext) => Promise<StepResult>;

/** A job failure with a machine-readable code (never content). */
export class JobError extends Error {
  readonly code: string;
  /** True: fail now, no retry. False: retry_job with backoff (counts an attempt). */
  readonly permanent: boolean;

  constructor(code: string, permanent: boolean) {
    super(`Job failed: ${code}`);
    this.name = "JobError";
    this.code = code;
    this.permanent = permanent;
  }
}

/** Thrown by checkpoint helpers when touch_lease reports the lease lost (cancelled or reclaimed). */
export class LeaseLostError extends Error {
  constructor() {
    super("Job lease lost.");
    this.name = "LeaseLostError";
  }
}

/** Lease length for claim_job and touch_lease, in seconds: longer than the 300 s function limit. */
export const LEASE_SECONDS = 330;

/** No new block (25 pages, one embed batch) starts with less than this left before stopAt. */
export const BLOCK_MARGIN_MS = 20_000;
