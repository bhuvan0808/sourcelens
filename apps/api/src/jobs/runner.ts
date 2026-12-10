// One runner slice (DECISIONS.md 7.2 and 7.3): purges on the light lane until none is left, then
// one heavy job (ingest or brief), then chain the next slice if work remains. The handler's
// result becomes one of the 8.4 job functions; each is guarded by the lease token and state
// 'running', so a job cancelled meanwhile is never overwritten.
import { log } from "../lib/log.js";
import { markIngestFailed } from "./ingest-store.js";
import {
  claimJob,
  completeJob,
  failJob,
  parkJob,
  retryJob,
  runnableWorkExists,
  yieldJob,
} from "./lease.js";
import { kickRunner } from "./queue.js";
import {
  BLOCK_MARGIN_MS,
  JobError,
  type JobKind,
  type JobRow,
  LeaseLostError,
  type SliceContext,
  type StepHandler,
} from "./types.js";

/** Jobs fail with too_many_slices at their 40th yield (yield_job). */
const MAX_SLICES = 40;

export interface SliceResult {
  /** False when another slice was already running on this instance. */
  ran: boolean;
  /** Jobs claimed in this slice. */
  jobs: number;
  /** Whether the next slice was chained through kickRunner. */
  chained: boolean;
}

export interface SliceOptions {
  /** Test hook: handlers instead of the registry. */
  handlers?: Partial<Record<JobKind, StepHandler>>;
  /** Test hook: what to call instead of kickRunner when work remains. */
  kick?: () => void;
}

type Outcome = "done" | "yield" | "park" | "retry" | "failed" | "lost";

let running = false;

/** True while this instance runs a slice; the runner route answers 204 then (7.2). */
export function isSliceRunning(): boolean {
  return running;
}

async function loadHandlers(): Promise<Partial<Record<JobKind, StepHandler>>> {
  // Loaded lazily so importing the runner does not load pdf.js and the model layer.
  return (await import("./registry.js")).handlers;
}

function errorCode(err: unknown): string {
  if (err instanceof JobError) return err.code;
  return "internal_error";
}

/** What happens to a job whose retries are spent or that failed for good. */
async function onFailed(job: JobRow, code: string): Promise<void> {
  if (job.kind === "ingest" && job.owner_id && job.version_id) {
    await markIngestFailed(job.owner_id, job.version_id, code);
  }
}

/** Kinds whose handler deletes its own job row when it is done (lifecycle/purge.ts). */
const SELF_REMOVING: ReadonlySet<JobKind> = new Set(["purge_document", "purge_account"]);

async function runJob(
  job: JobRow,
  ctx: SliceContext,
  handlers: Partial<Record<JobKind, StepHandler>>,
): Promise<Outcome> {
  const started = Date.now();
  const handler = handlers[job.kind];
  let outcome: Outcome;
  let code: string | undefined;
  try {
    if (!handler) throw new JobError("unknown_job_kind", true);
    const result = await handler(job, ctx);
    if (result === "done") {
      // A finished purge removes its own row (it names what was deleted), so there is nothing
      // left to complete.
      outcome = (await completeJob(job)) || SELF_REMOVING.has(job.kind) ? "done" : "lost";
    } else if (result === "yield") {
      outcome = (await yieldJob(job)) ? "yield" : "lost";
      if (outcome === "yield" && job.slices + 1 >= MAX_SLICES) {
        await onFailed(job, "too_many_slices");
      }
    } else {
      code = result.reason;
      outcome = (await parkJob(job, result.park, result.reason)) ? "park" : "lost";
    }
  } catch (err) {
    if (err instanceof LeaseLostError) {
      outcome = "lost";
    } else if (ctx.signal.aborted && !(err instanceof JobError)) {
      // Shutting down: give the job back without charging an attempt.
      outcome = (await yieldJob(job).catch(() => false)) ? "yield" : "lost";
    } else if (err instanceof JobError && err.permanent) {
      code = err.code;
      outcome = (await failJob(job, code)) ? "failed" : "lost";
      if (outcome === "failed") await onFailed(job, code);
    } else {
      code = errorCode(err);
      log.warn("job_error", {
        jobId: job.id,
        kind: job.kind,
        code,
        errorName: err instanceof Error ? err.name : "unknown",
        dbCode:
          err && typeof err === "object" && "code" in err && typeof err.code === "string"
            ? err.code
            : undefined,
      });
      outcome = (await retryJob(job, code)) ? "retry" : "lost";
      if (outcome === "retry" && job.attempts >= job.max_attempts) {
        outcome = "failed";
        await onFailed(job, code);
      }
    }
  }
  log.info("job_slice", {
    jobId: job.id,
    kind: job.kind,
    outcome,
    code,
    attempts: job.attempts,
    slices: job.slices,
    ms: Date.now() - started,
  });
  return outcome;
}

/**
 * Runs one slice until `ctx.stopAt`. Never throws for a job's failure; database errors while
 * claiming are logged and end the slice (the pump retries within 30 s).
 */
export async function runSlice(
  ctx: SliceContext,
  options: SliceOptions = {},
): Promise<SliceResult> {
  if (running) return { ran: false, jobs: 0, chained: false };
  running = true;
  let jobs = 0;
  let again = false;
  try {
    const handlers = options.handlers ?? (await loadHandlers());

    // 1. Light lane: purges until none is left or time runs short.
    while (!ctx.signal.aborted && Date.now() < ctx.stopAt - BLOCK_MARGIN_MS) {
      const job = await claimJob("light");
      if (!job) break;
      jobs += 1;
      if ((await runJob(job, ctx, handlers)) === "yield") again = true;
    }
    if (Date.now() >= ctx.stopAt - BLOCK_MARGIN_MS) again = true;

    // 2. Heavy lane: one job (ingest or brief).
    if (!ctx.signal.aborted && Date.now() < ctx.stopAt - BLOCK_MARGIN_MS) {
      const job = await claimJob("heavy");
      if (job) {
        jobs += 1;
        if ((await runJob(job, ctx, handlers)) === "yield") again = true;
      }
    }

    if (!again && !ctx.signal.aborted) again = await runnableWorkExists();
  } catch (err) {
    log.error("slice_failed", { errorName: err instanceof Error ? err.name : "unknown" });
  } finally {
    // Clear the flag before chaining: the next request may land on this same instance (7.2).
    running = false;
  }
  const chained = again && !ctx.signal.aborted;
  if (chained) (options.kick ?? kickRunner)();
  return { ran: true, jobs, chained };
}
