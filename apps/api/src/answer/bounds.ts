// Per-run bounds in code (invariant 9; DECISIONS.md 4.4 and 5.8).
import { ANSWER_DEADLINE_MS, MAX_MODEL_CALLS } from "@sourcelens/shared";

export { ANSWER_DEADLINE_MS, MAX_MODEL_CALLS };

/** Time kept back for later steps when a role's attempt is sized (4.4). */
export const RESERVE_AFTER_MS = { planner: 30_000, writer: 12_000, judge: 2_000 } as const;

/** Round 2 needs about 30 s (5.6). */
export const ROUND_TWO_MIN_MS = 30_000;

/** Evidence handed to the writer task; each slot then fits its own budget (5.8). */
export const EVIDENCE_TOKENS = 6_000;
export const MAX_EVIDENCE_PASSAGES = 10;
/** Passages asked of match_passages per query. */
export const MATCH_COUNT = 12;
/** Closest passages shown with an abstention. */
export const CLOSEST_COUNT = 3;
export const EXCERPT_CHARS = 300;
/** Questions up to this length on a first turn skip the planner: the question is the query. */
export const PLAN_SKIP_CHARS = 200;
/** LangGraph super-steps: guard, plan, two rounds of six nodes, reveal, with headroom. */
export const RECURSION_LIMIT = 25;

/** The reason the run controller aborts with when the deadline passes. */
export class DeadlineError extends Error {
  constructor() {
    super("deadline_exceeded");
    this.name = "DeadlineError";
  }
}

/**
 * The run signal: aborts with the client's reason when the client goes away, or with a
 * DeadlineError when the deadline passes. `dispose` clears the timer.
 */
export function runSignal(
  client: AbortSignal,
  deadlineAt: number,
  now: number = Date.now(),
): { signal: AbortSignal; dispose: () => void } {
  const controller = new AbortController();
  const onClient = () => controller.abort(client.reason);
  if (client.aborted) onClient();
  else client.addEventListener("abort", onClient, { once: true });
  const timer = setTimeout(
    () => controller.abort(new DeadlineError()),
    Math.max(0, deadlineAt - now),
  );
  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timer);
      client.removeEventListener("abort", onClient);
    },
  };
}

export function isDeadline(signal: AbortSignal): boolean {
  return signal.aborted && signal.reason instanceof DeadlineError;
}
