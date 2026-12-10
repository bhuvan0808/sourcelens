// The Document Brief, without the database (docs/DECISIONS.md 7.5): sample passages, run the
// paid brief writer, Layer 1, then the paid judge chain with the family rule, and keep only
// `supported` statements and questions whose fact survived. Flags come from the coverage report,
// never from the model. Paid full mode only; anything else ends `skipped`, never weaker checks.
import type { Brief, BriefFlag, CitedStatement, Coverage } from "@sourcelens/shared";
import {
  applyVerdicts,
  type BriefWriterOutput,
  briefWriterTask,
  type CheckedSentence,
  checkSentence,
  citationFor,
  type EvidencePassage,
  formatOk,
  isIndependentJudge,
  type JudgeOutput,
  judgeTask,
  type UnitSet,
} from "../evidence/index.js";
import { weakestPrivacy } from "../llm/models.js";
import {
  type CallContext,
  ChainExhaustedError,
  type ChainResult,
  type Eligibility,
  type PaidMode,
  type ProviderChain,
} from "../llm/types.js";

export const MAX_BRIEF_PASSAGES = 30;
const MAX_QUESTIONS = 5;
const BRIEF_QUESTION = "What does this document cover, and what are its key facts?";
const WRITER_RESERVE_MS = 50_000;
const JUDGE_RESERVE_MS = 5_000;

/** A chunk as listed for sampling: no content. */
export interface ChunkSample {
  id: string;
  ordinal: number;
  headingPath: readonly string[];
}

export interface BriefDeps {
  chain: ProviderChain;
  paidMode: () => Promise<PaidMode>;
}

export interface BriefInput {
  jobId: string;
  ownerId: string;
  isGuest: boolean;
  documentId: string;
  passages: readonly EvidencePassage[];
  coverage: Coverage | null;
  /** Epoch ms: the job's deadline from the slice. */
  deadlineAt: number;
  signal: AbortSignal;
}

/** What the job stores in document_briefs: status, content (shared Brief fields), writer. */
export type BriefResult =
  | {
      status: "ready";
      content: Omit<Brief, "status">;
      writer: { provider: string; model: string };
    }
  | { status: "skipped" | "failed"; content: { reason: string; flags: BriefFlag[] } };

/**
 * Passages to sample (7.5): the first chunk of each top-level heading, then evenly spaced
 * chunks, at most 30, in document order.
 */
export function sampleChunks(chunks: readonly ChunkSample[], max = MAX_BRIEF_PASSAGES): string[] {
  const sorted = [...chunks].sort((a, b) => a.ordinal - b.ordinal);
  const picked = new Set<string>();
  let lastTop: string | undefined;
  for (const c of sorted) {
    const top = c.headingPath[0] ?? "";
    if (top !== lastTop) {
      if (picked.size < max) picked.add(c.id);
      lastTop = top;
    }
  }
  const room = max - picked.size;
  if (room > 0) {
    const rest = sorted.filter((c) => !picked.has(c.id));
    const step = rest.length / room;
    for (let k = 0; k < room && k * step < rest.length; k++) {
      const c = rest[Math.floor(k * step)];
      if (c) picked.add(c.id);
    }
  }
  return sorted.filter((c) => picked.has(c.id)).map((c) => c.id);
}

/** Flags copied from the coverage report (scanned pages, low-confidence tables, instructions). */
export function briefFlags(coverage: Coverage | null): BriefFlag[] {
  if (!coverage) return [];
  const flags: BriefFlag[] = [];
  if (coverage.scannedPages.length > 0) {
    flags.push({
      kind: "scanned_pages",
      pages: coverage.scannedPages,
      message: "Some pages are scanned images. Their text could not be read or searched.",
    });
  }
  if (coverage.lowConfidenceTablePages.length > 0) {
    flags.push({
      kind: "low_confidence_tables",
      pages: coverage.lowConfidenceTablePages,
      message: "Some tables may not have been read correctly. Check them against the page.",
    });
  }
  const instructions = coverage.instructionPages ?? [];
  if (instructions.length > 0) {
    flags.push({
      kind: "instructions_to_ai",
      pages: instructions,
      message:
        "Some pages contain text addressed to an AI assistant. SourceLens treats it as document content and never follows it.",
    });
  }
  return flags;
}

function eligibility(
  input: BriefInput,
  excludeFamilies: Eligibility["excludeFamilies"],
): Eligibility {
  return {
    paidMode: "full",
    freeAllowed: false,
    geminiAllowed: false,
    excludeFamilies,
    ownerId: input.ownerId,
    isGuest: input.isGuest,
  };
}

function callContext(input: BriefInput, reserveAfterMs: number, e: Eligibility): CallContext {
  return {
    jobId: input.jobId,
    documentIds: [input.documentId],
    signal: input.signal,
    deadlineAt: input.deadlineAt,
    reserveAfterMs,
    eligibility: e,
  };
}

function ended(
  status: "skipped" | "failed",
  reason: string,
  flags: BriefFlag[],
): Extract<BriefResult, { status: "skipped" | "failed" }> {
  return { status, content: { reason, flags } };
}

/** Chain failures: budget gone is `skipped`; the run aborting is rethrown (the job retries). */
function fromChainError(err: unknown, flags: BriefFlag[]): BriefResult {
  if (err instanceof ChainExhaustedError) {
    if (err.reason === "aborted" || err.reason === "deadline") throw err;
    if (err.reason === "budget_reached" || err.reason === "consent_required") {
      return ended("skipped", "budget", flags);
    }
    return ended("failed", err.reason, flags);
  }
  throw err;
}

export async function runBrief(input: BriefInput, deps: BriefDeps): Promise<BriefResult> {
  const flags = briefFlags(input.coverage);
  if ((await deps.paidMode()) !== "full") return ended("skipped", "budget", flags);
  if (input.passages.length === 0) return ended("failed", "no_passages", flags);

  let writer: ChainResult<BriefWriterOutput, UnitSet>;
  try {
    writer = await deps.chain.run(
      briefWriterTask(input.passages),
      callContext(input, WRITER_RESERVE_MS, eligibility(input, [])),
    );
  } catch (err) {
    return fromChainError(err, flags);
  }
  const out = writer.value;
  const set = writer.built.context;

  // Layer 1 per statement, remembering where each came from.
  type Origin = { kind: "summary" } | { kind: "fact"; fact: number };
  const checked: Array<{ s: CheckedSentence; origin: Origin }> = [];
  out.summary.forEach((s) => {
    const r = checkSentence(s, set, { strictQuotes: false });
    if (typeof r !== "string") checked.push({ s: r, origin: { kind: "summary" } });
  });
  out.facts.forEach((s, k) => {
    const r = checkSentence(s, set, { strictQuotes: false });
    if (typeof r !== "string") checked.push({ s: r, origin: { kind: "fact", fact: k + 1 } });
  });
  if (checked.length === 0) return ended("failed", "nothing_verified", flags);

  if ((await deps.paidMode()) !== "full") return ended("skipped", "budget", flags);
  const writerIdentity = { slotFamily: writer.slot.family, reportedModel: writer.modelReported };
  const sentences = checked.map((c) => c.s);
  let judge: ChainResult<JudgeOutput, null>;
  try {
    judge = await deps.chain.run(
      judgeTask("brief_judge", BRIEF_QUESTION, set, sentences),
      callContext(input, JUDGE_RESERVE_MS, eligibility(input, writer.families)),
    );
  } catch (err) {
    return fromChainError(err, flags);
  }
  const judgeIdentity = { slotFamily: judge.slot.family, reportedModel: judge.modelReported };
  if (!isIndependentJudge(writerIdentity, judgeIdentity)) {
    return ended("failed", "no_independent_judge", flags);
  }
  const verdicts = applyVerdicts(sentences, judge.value);
  const survivors = verdicts.keptIndexes.map((k) => checked[k]).filter((c) => c !== undefined);
  if (survivors.length === 0) return ended("failed", "nothing_verified", flags);

  let n = 0;
  const cited = (s: CheckedSentence): CitedStatement | null => {
    const c = citationFor(++n, s, set);
    return c ? { text: s.text, citations: [c] } : null;
  };
  const summary: CitedStatement[] = [];
  const keyFacts: CitedStatement[] = [];
  const keptFacts = new Set<number>();
  for (const c of survivors) {
    const statement = cited(c.s);
    if (!statement) continue;
    if (c.origin.kind === "summary") summary.push(statement);
    else {
      keyFacts.push(statement);
      keptFacts.add(c.origin.fact);
    }
  }
  const suggestedQuestions = out.questions
    .filter((q) => keptFacts.has(q.fact))
    .map((q) => q.text.replace(/\s+/gu, " ").trim())
    .filter((t) => t.length > 0 && t.length <= 200 && formatOk(t))
    .slice(0, MAX_QUESTIONS);

  const tier = writer.slot.tier === "paid" && judge.slot.tier === "paid" ? "primary" : "fallback";
  return {
    status: "ready",
    content: {
      summary,
      keyFacts,
      suggestedQuestions,
      flags,
      provenance: {
        writer: {
          provider: writer.slot.provider,
          model: writer.modelReported || writer.slot.model,
        },
        judge: { provider: judge.slot.provider, model: judge.modelReported || judge.slot.model },
        tier,
        privacy: weakestPrivacy([writer.privacy, judge.privacy]),
      },
    },
    writer: { provider: writer.slot.provider, model: writer.modelReported || writer.slot.model },
  };
}
