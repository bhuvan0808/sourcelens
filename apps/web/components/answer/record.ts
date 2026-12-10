import type { Answer } from "@sourcelens/shared";

import { formatCount, formatDuration, pluralize } from "@/lib/format";

/** What the record line under an answer counts (DESIGN.md section 5, "Answer", item 4). */
export interface AnswerRecord {
  /** Statements shown: segments the independent judge marked supported. */
  statements: number;
  /** Distinct passages (chunks) the shown statements cite. */
  passages: number;
  /** Statements the checks removed before the answer was shown. */
  removed: number;
}

export function answerRecord(
  answer: Pick<Answer, "segments" | "citations" | "removedCount">,
): AnswerRecord {
  const chunkByNumber = new Map(answer.citations.map((c) => [c.n, c.chunkId]));
  const cited = new Set<string>();
  for (const segment of answer.segments) {
    for (const n of segment.citations) {
      const chunkId = chunkByNumber.get(n);
      if (chunkId) cited.add(chunkId);
    }
  }
  return {
    statements: answer.segments.filter((segment) => segment.verdict === "supported").length,
    passages: cited.size,
    removed: answer.removedCount,
  };
}

/** "5 statements checked against 4 passages · 0 removed · 8.2 s" (the time only when known). */
export function recordText(record: AnswerRecord, durationMs: number | null): string {
  const parts = [
    `${pluralize(record.statements, "statement")} checked against ${pluralize(record.passages, "passage")}`,
    `${formatCount(record.removed)} removed`,
  ];
  // A no-break space keeps "3.6 s" on one line when the record line wraps.
  if (durationMs !== null) parts.push(formatDuration(durationMs).replaceAll(" ", "\u00a0"));
  return parts.join(" · ");
}

/** The same facts as one sentence, for screen readers (no "·" separators to read aloud). */
export function recordSentence(record: AnswerRecord, durationMs: number | null = null): string {
  const time = durationMs === null ? "" : `, in ${formatDuration(durationMs)}`;
  return `${pluralize(record.statements, "statement")} checked against ${pluralize(record.passages, "passage")}, ${formatCount(record.removed)} removed${time}.`;
}

function usable(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/**
 * The run's total time from the `done` event's per-step timings: the `total` entry when the API
 * sends one, otherwise the sum of the steps. Null when there is nothing usable.
 */
export function runDurationMs(timingsMs: Readonly<Record<string, number>>): number | null {
  for (const key of ["total", "totalMs"]) {
    if (Object.hasOwn(timingsMs, key) && usable(timingsMs[key])) return timingsMs[key];
  }
  const values = Object.values(timingsMs).filter(usable);
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0);
}
