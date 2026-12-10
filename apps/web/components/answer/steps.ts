import type { ServerEvent, StepCounts, StepKey } from "@sourcelens/shared";

/** One `step` event from POST /ask (IMPLEMENTATION.md 8.6). */
export type StepEvent = Extract<ServerEvent, { type: "step" }>;

/** A line of the progress trace: one step of one retrieval round, as the server reported it. */
export interface StepLine {
  /** `${key}:${round}`, unique within a run. */
  id: string;
  key: StepKey;
  round: number;
  status: "running" | "done";
  /** Counts from the step's `started` and `done` events, the later value winning. */
  counts: StepCounts;
}

export interface StepState {
  /** The retrieval round of the most recent step. */
  round: number;
  lines: readonly StepLine[];
}

export const EMPTY_STEPS: StepState = { round: 1, lines: [] };

function lineId(key: StepKey, round: number): string {
  return `${key}:${round}`;
}

/**
 * Folds one step event into the trace. Only steps the server reported appear: nothing is
 * predicted or invented. A step that starts again after it finished, without a round number,
 * is the next round. A skipped step is removed. Steps run one after another, so a step that
 * starts finishes any step still marked running.
 */
export function applyStep(state: StepState, event: StepEvent): StepState {
  let round = Math.max(1, event.counts?.round ?? state.round);
  if (event.counts?.round === undefined && event.status === "started") {
    const current = state.lines.find((line) => line.id === lineId(event.key, round));
    if (current?.status === "done") round += 1;
  }
  const id = lineId(event.key, round);
  const nextRound = Math.max(state.round, round);

  if (event.status === "skipped") {
    return { round: nextRound, lines: state.lines.filter((line) => line.id !== id) };
  }

  const status = event.status === "started" ? "running" : "done";
  const lines = state.lines.map((line) =>
    status === "running" && line.id !== id && line.status === "running"
      ? { ...line, status: "done" as const }
      : line,
  );
  const index = lines.findIndex((line) => line.id === id);
  if (index === -1) {
    lines.push({ id, key: event.key, round, status, counts: { ...event.counts } });
  } else {
    const line = lines[index];
    lines[index] = { ...line, status, counts: { ...line.counts, ...event.counts } };
  }
  return { round: nextRound, lines };
}

/** The trace once the run has ended: nothing is still running. */
export function finishSteps(state: StepState): readonly StepLine[] {
  return state.lines.map((line) =>
    line.status === "running" ? { ...line, status: "done" as const } : line,
  );
}

/** The per-step time from the `done` event, shown on the last line of each step. */
export function stepTimingMs(
  lines: readonly StepLine[],
  line: StepLine,
  timingsMs: Readonly<Record<string, number>> | null,
): number | null {
  if (!timingsMs || !Object.hasOwn(timingsMs, line.key)) return null;
  const last = lines.findLast((candidate) => candidate.key === line.key);
  if (last?.id !== line.id) return null;
  const value = timingsMs[line.key];
  return Number.isFinite(value) && value >= 0 ? value : null;
}
