// Decide (docs/DECISIONS.md 5.6): reveal, run a second retrieval round, or abstain. Code decides;
// no model output chooses the next step (invariant 8). Writer-chain exhaustion and the deadline
// are errors the caller raises (`provider_unavailable`, `deadline_exceeded`), not decisions.
import type { DecideInput, Decision } from "./types.js";

export const ROUND2_MIN_MS = 30_000;
const MAX_QUERIES = 3;
const MAX_QUERY_CHARS = 200;

/** Up to 3 queries of at most 200 characters from the writer's `missing` text, else the question. */
export function round2Queries(missing: string, question: string): string[] {
  const parts = missing
    .split(/[.;\n]+/u)
    .map((p) => p.replace(/\s+/gu, " ").trim())
    .filter((p) => p.length >= 3)
    .slice(0, MAX_QUERIES)
    .map((p) => p.slice(0, MAX_QUERY_CHARS));
  if (parts.length > 0) return parts;
  const q = question.replace(/\s+/gu, " ").trim().slice(0, MAX_QUERY_CHARS);
  return q ? [q] : [];
}

export function decide(input: DecideInput): Decision {
  if (input.judge.kind === "refused") return { kind: "abstain", reason: "refused" };
  if (input.judge.kind === "unavailable") return { kind: "abstain", reason: "not_verified" };

  const answers = input.judge.kind === "ok" ? input.judge.answersQuestion : "no";
  const insufficient = input.writerStatus === "insufficient_evidence";
  if (!insufficient && input.kept.length > 0 && input.judge.kind === "ok" && answers !== "no") {
    return {
      kind: "reveal",
      sentences: input.kept.slice(0, 10),
      answersQuestion: input.removed > 0 ? "partly" : answers,
      removed: input.removed,
    };
  }

  const canRetry =
    input.round === 1 &&
    input.writerTier === "paid" &&
    input.msLeft >= ROUND2_MIN_MS &&
    input.calls <= input.maxModelCalls - 2;
  if (canRetry) {
    const queries = round2Queries(input.missing, input.question);
    if (queries.length > 0) return { kind: "retry", queries };
  }
  return { kind: "abstain", reason: insufficient ? "not_found" : "insufficient_evidence" };
}
