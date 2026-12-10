// Layer 2: the independent judge (docs/DECISIONS.md 5.5 and 3.5). The judge must come from a
// different model family than the writer, by slot and by reported model. Same-family judging never
// happens: callers that cannot find an independent judge abstain with `not_verified`.
import { familyOf } from "../llm/models.js";
import type { Family } from "../llm/types.js";
import { JudgeOutputZ } from "./schema.js";
import type {
  AnswersQuestion,
  CheckedSentence,
  JudgeLabel,
  JudgeOutput,
  ModelIdentity,
} from "./types.js";

/** Family of a model ID by the 3.1 pattern table (llm/models.ts), or null when none matches. */
export function familyOfModel(modelId: string | null | undefined): Family | null {
  return modelId ? familyOf(modelId.trim()) : null;
}

/** Families a judge may not belong to: the writer slot's own and its reported model's. */
export function excludedJudgeFamilies(writer: ModelIdentity): Family[] {
  const out = new Set<Family>([writer.slotFamily]);
  const reported = familyOfModel(writer.reportedModel);
  if (reported) out.add(reported);
  return [...out];
}

/** Whether a judge is independent of the writer: neither its slot nor its reported family is excluded. */
export function isIndependentJudge(writer: ModelIdentity, judge: ModelIdentity): boolean {
  const excluded = new Set(excludedJudgeFamilies(writer));
  if (excluded.has(judge.slotFamily)) return false;
  const reported = familyOfModel(judge.reportedModel);
  return !(reported && excluded.has(reported));
}

/** Structural parse of the judge's output. Throws (a ZodError, no content) when it does not fit. */
export function parseJudgeOutput(raw: unknown): JudgeOutput {
  return JudgeOutputZ.parse(raw);
}

const RANK: Record<JudgeLabel, number> = {
  supported: 0,
  partially_supported: 1,
  unsupported: 2,
};

/**
 * Keeps the sentences the judge labelled `supported`. `partially_supported` counts as
 * unsupported, a missing `n` is unsupported, and a duplicated `n` takes its worst label.
 * Verdicts for an `n` outside 1..count are ignored. `reason` is never kept.
 */
export function applyVerdicts<S extends CheckedSentence>(
  sentences: readonly S[],
  judge: JudgeOutput,
): { kept: S[]; removed: number; answersQuestion: AnswersQuestion; keptIndexes: number[] } {
  const worst = new Map<number, JudgeLabel>();
  for (const v of judge.verdicts) {
    const cur = worst.get(v.n);
    if (cur === undefined || RANK[v.label] > RANK[cur]) worst.set(v.n, v.label);
  }
  const kept: S[] = [];
  const keptIndexes: number[] = [];
  sentences.forEach((s, k) => {
    if (worst.get(k + 1) === "supported") {
      kept.push(s);
      keptIndexes.push(k);
    }
  });
  return {
    kept,
    removed: sentences.length - kept.length,
    answersQuestion: judge.answers_question,
    keptIndexes,
  };
}
