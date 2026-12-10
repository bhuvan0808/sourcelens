// One document tool run (summary, flashcards, slides, writer, research) as plain code: passages,
// one writer call, Layer 1 and the label checks, one judge call (two only when the judge slot's
// input limit requires it), the lifecycle recheck, then citations from fresh database rows
// (invariants 6 and 7). Bounds are code (invariant 9): the run signal carries the 45 s deadline
// and the client's disconnect, at most TOOL_MAX_CALLS model attempts, one retrieval round. With no
// independent judge the run abstains `not_verified`; no check is ever weakened (invariant 10).
// Nothing is saved; model_usage rows are written by the chain with the run id and document ids.
import {
  type AbstainReason,
  type ErrorCode,
  type Notice,
  SINGLE_DOCUMENT_TOOLS,
  type ToolKind,
  ToolResult,
} from "@sourcelens/shared";
import {
  CLOSEST_COUNT,
  EVIDENCE_TOKENS,
  isDeadline,
  MATCH_COUNT,
  MAX_EVIDENCE_PASSAGES,
  RESERVE_AFTER_MS,
} from "../answer/bounds.js";
import { record } from "../answer/nodes.js";
import type { CallRecord, Passage } from "../answer/types.js";
import { closestPassages } from "../evidence/abstain.js";
import { applyVerdicts, familyOfModel } from "../evidence/judge.js";
import { buildJudgePrompt } from "../evidence/prompts.js";
import { judgeTask } from "../evidence/tasks.js";
import type { CheckedSentence, UnitSet } from "../evidence/types.js";
import { log } from "../lib/log.js";
import { weakestPrivacy } from "../llm/models.js";
import {
  type CallContext,
  ChainExhaustedError,
  type ChainResult,
  type Family,
  type SlotSpec,
} from "../llm/types.js";
import {
  applyJudgement,
  buildOutput,
  checkDraft,
  citedChunkIds,
  FALLBACK_RESEARCH_TITLE,
  flatten,
  toolCaps,
} from "./check.js";
import { pageNumbers, rankCandidates, selectEvidence } from "./passages.js";
import { toolWriterTask } from "./tasks.js";
import type {
  ToolDeps,
  ToolDraft,
  ToolFinal,
  ToolRunInput,
  ToolRunStats,
  ToolStep,
} from "./types.js";

/** At most this many model attempts per tool run, retries and fallbacks included. */
export const TOOL_MAX_CALLS = 4;
/** The writer may use at most this many, so the judge always has at least one. */
export const WRITER_MAX_CALLS = 3;
/** Characters of the instruction embedded as the search query (the model reads 512 tokens). */
const QUERY_CHARS = 500;

/** What the judge reads as the question for single-document tools (no user text). */
const JUDGE_QUESTIONS: Record<ToolKind, string> = {
  summary: "Summarise the document.",
  flashcards: "Write flashcards about the document.",
  slides: "Write a slide deck about the document.",
  writer: "Write what the user asked for.",
  research: "Research the user's topic.",
};

const ABSTAIN_MESSAGES: Record<AbstainReason, string> = {
  not_found: "I could not find anything in your documents to write this from.",
  insufficient_evidence:
    "Nothing I wrote could be checked against your documents, so none of it is shown.",
  not_verified: "I wrote a draft but could not check it right now. Try again in a minute.",
  refused: "The model declined to process this request.",
  documents_changed: "The document changed while the tool was running. Try again.",
  no_documents: "There are no ready documents to use yet. Upload a document or add a sample.",
};

const ERROR_MESSAGES: Partial<Record<ErrorCode, string>> = {
  conflict: "The document changed while the tool was running. Try again.",
  deadline_exceeded: "This took too long. Try again.",
  provider_unavailable: "The writing service is unavailable right now. Try again in a minute.",
  budget_reached: "Asking is paused for now. Reading and deleting still work.",
};

export function toolErrorMessage(code: ErrorCode): string {
  return ERROR_MESSAGES[code] ?? "Something went wrong. Try again.";
}

export function toolError(code: ErrorCode, retryable = true): ToolFinal {
  return { type: "error", code, message: toolErrorMessage(code), retryable };
}

function attemptsOf(err: unknown): number {
  return err instanceof ChainExhaustedError ? err.attempts.length : 0;
}

/** A deadline abort becomes its error; a client abort is rethrown (nothing more is sent). */
function aborted(deps: ToolDeps): ToolFinal | null {
  if (!deps.signal.aborted) return null;
  if (isDeadline(deps.signal)) return toolError("deadline_exceeded");
  throw deps.signal.reason ?? new Error("aborted");
}

function charsPerToken(slot: SlotSpec): number {
  return slot.provider === "groq" ? 3.5 : 4;
}

/**
 * The judge batches: every sentence in one call, unless the first eligible judge slot's input
 * limit cannot take them; then two halves, one call each.
 */
export function judgeBatches(
  sentences: readonly CheckedSentence[],
  set: UnitSet,
  question: string,
  judgeSlot: SlotSpec | undefined,
): CheckedSentence[][] {
  if (!judgeSlot || sentences.length < 2) return [[...sentences]];
  const fits = (batch: readonly CheckedSentence[]) =>
    buildJudgePrompt({
      question,
      set,
      sentences: batch,
      level: 2,
      charsPerToken: charsPerToken(judgeSlot),
    }).inputTokensEstimate <= judgeSlot.maxInputTokens;
  if (fits(sentences)) return [[...sentences]];
  const half = Math.ceil(sentences.length / 2);
  return [sentences.slice(0, half), sentences.slice(half)];
}

/** The answer path's family rule: the judge's slot and reported families never meet the writer's. */
function independent(writer: CallRecord, judge: ChainResult<unknown, unknown>): boolean {
  const families = new Set<Family>([judge.slot.family, ...judge.families]);
  const reported = familyOfModel(judge.modelReported);
  if (reported) families.add(reported);
  return !writer.families.some((f) => families.has(f));
}

export async function runTool(
  input: ToolRunInput,
  deps: ToolDeps,
): Promise<{ final: ToolFinal; stats: ToolRunStats }> {
  const stats: ToolRunStats = {
    calls: 0,
    passages: 0,
    drafted: 0,
    kept: 0,
    removed: 0,
    judgeCalls: 0,
    keywordOnly: false,
    timings: {},
  };
  const time = (key: string, started: number) => {
    stats.timings[key] = (stats.timings[key] ?? 0) + Math.max(0, deps.now() - started);
  };
  const emit = (step: ToolStep) => deps.emit(step);
  const documentIds = input.scope.map((d) => d.documentId);
  const single = SINGLE_DOCUMENT_TOOLS.includes(input.kind);
  let closest: Passage[] = [];

  const end = (final: ToolFinal) => ({ final, stats });
  const abstain = async (reason: AbstainReason) => {
    // Closest passages are shown only while their document is still live (Layer 3 applies).
    let live: Passage[] = [];
    if (closest.length > 0 && reason !== "no_documents") {
      const status = await deps.repo.recheck(closest.map((p) => p.chunkId));
      live = closest.filter((p) => status.get(p.chunkId) === true);
    }
    return end({
      type: "abstain",
      abstention: {
        reason,
        message: ABSTAIN_MESSAGES[reason],
        closest: closestPassages(live, CLOSEST_COUNT),
      },
    });
  };
  const callContext = (
    role: "writer" | "judge",
    allowed: number,
    excludeFamilies: readonly Family[],
  ): CallContext => {
    const key = role === "writer" ? "write" : "check";
    return {
      runId: deps.runId,
      documentIds,
      signal: deps.signal,
      deadlineAt: deps.deadlineAt,
      reserveAfterMs: RESERVE_AFTER_MS[role],
      eligibility: { ...deps.eligibility, excludeFamilies },
      // The chain stops at its per-run cap (cfg.maxModelCalls); starting the count this far in
      // leaves exactly `allowed` attempts for this call.
      callsSoFar: Math.max(0, deps.chainMaxCalls - allowed),
      onFallback: () => emit({ key, status: "waiting" }),
      onWait: () => emit({ key, status: "waiting" }),
    };
  };

  // ---------- Passages ----------
  let passages: Passage[];
  const readStarted = deps.now();
  if (single) {
    const doc = input.scope[0];
    if (!doc) return abstain("no_documents");
    emit({ key: "read", status: "started", counts: { documents: 1 } });
    passages = await deps.repo.documentPassages(doc);
    closest = passages.slice(0, CLOSEST_COUNT);
    time("read", readStarted);
  } else {
    const instruction = (input.instruction ?? "").replace(/\s+/gu, " ").trim();
    emit({
      key: "search",
      status: "started",
      counts: { documents: input.scope.length, queries: 1, round: 1 },
    });
    let vector: Float32Array | null = null;
    try {
      vector =
        (await deps.embed([instruction.slice(0, QUERY_CHARS)], "query", deps.signal))[0] ?? null;
    } catch {
      const stop = aborted(deps);
      if (stop) return end(stop);
      // Keyword fallback: the vector branch is skipped, the keyword branches still run.
      stats.keywordOnly = true;
    }
    const candidates = rankCandidates(
      await deps.repo.search({
        embedding: vector,
        keywords: instruction,
        documentIds,
        count: MATCH_COUNT,
      }),
    );
    emit({ key: "search", status: "done", counts: { passages: candidates.length, round: 1 } });
    passages = selectEvidence(candidates, EVIDENCE_TOKENS, MAX_EVIDENCE_PASSAGES);
    closest = candidates.slice(0, CLOSEST_COUNT);
    time("search", readStarted);
  }
  stats.passages = passages.length;
  const pages = pageNumbers(passages);
  emit({
    key: "read",
    status: passages.length > 0 ? "done" : "skipped",
    counts: { passages: passages.length, pages: pages.length, pageNumbers: pages },
  });
  if (passages.length === 0) return abstain("not_found");
  const beforeWrite = aborted(deps);
  if (beforeWrite) return end(beforeWrite);

  // ---------- Write ----------
  const writeStarted = deps.now();
  emit({ key: "write", status: "started", counts: { passages: passages.length } });
  let writer: ChainResult<ToolDraft, UnitSet>;
  try {
    writer = await deps.chain.run(
      toolWriterTask({
        kind: input.kind,
        order: single ? "spread" : "rank",
        passages,
        instruction: single ? null : input.instruction,
        count: input.count,
      }),
      callContext("writer", Math.min(WRITER_MAX_CALLS, TOOL_MAX_CALLS - stats.calls), []),
    );
  } catch (err) {
    stats.calls += attemptsOf(err);
    const stop = aborted(deps);
    if (stop) return end(stop);
    if (!(err instanceof ChainExhaustedError)) throw err;
    switch (err.reason) {
      case "refused":
        return abstain("refused");
      case "deadline":
        return end(toolError("deadline_exceeded"));
      case "budget_reached":
        return end(toolError("budget_reached", false));
      case "aborted":
        throw deps.signal.reason ?? err;
      default:
        return end(toolError("provider_unavailable"));
    }
  }
  stats.calls += writer.attempts.length;
  time("write", writeStarted);
  const writerCall = record(writer as ChainResult<unknown, unknown>);
  const set = writer.built.context;
  const drafted = writer.value.items.reduce((n, i) => n + i.sentences.length, 0);
  emit({ key: "write", status: "done", counts: { claims: drafted } });

  // ---------- Check (Layer 1 and labels) ----------
  const checkStarted = deps.now();
  emit({ key: "check", status: "started", counts: { claims: drafted } });
  const caps = toolCaps(input.kind, input.count);
  const layer1 = checkDraft(writer.value, set, {
    strictQuotes: writerCall.tier === "free",
    caps,
  });
  stats.drafted = layer1.drafted;
  let removed = layer1.removed;
  const sentences = flatten(layer1.items);
  time("check", checkStarted);
  if (sentences.length === 0) {
    stats.removed = removed;
    emit({ key: "check", status: "done", counts: { claims: 0, removed } });
    return abstain(layer1.drafted === 0 ? "not_found" : "insufficient_evidence");
  }

  // ---------- Judge (Layer 2) ----------
  const judgeStarted = deps.now();
  const question = single
    ? JUDGE_QUESTIONS[input.kind]
    : (input.instruction ?? JUDGE_QUESTIONS[input.kind]);
  const judgeSlot = deps.chain.slotsFor("judge", {
    ...deps.eligibility,
    excludeFamilies: writerCall.families,
  })[0];
  const batches = judgeBatches(sentences, set, question, judgeSlot);
  const supported: boolean[] = sentences.map(() => false);
  const judges: CallRecord[] = [];
  let offset = 0;
  for (const [b, batch] of batches.entries()) {
    // Keep one attempt for each batch still to come; a batch with none left is not judged, and
    // its sentences are removed (never shown unchecked).
    const allowed = TOOL_MAX_CALLS - stats.calls - (batches.length - b - 1);
    if (allowed < 1) {
      offset += batch.length;
      continue;
    }
    try {
      const result = await deps.chain.run(
        judgeTask("judge", question, set, batch),
        callContext("judge", allowed, writerCall.families),
      );
      stats.calls += result.attempts.length;
      stats.judgeCalls++;
      // Same-family judging never counts (DR 3.5, 5.5): the chain filters judge slots by family
      // and this checks the model that actually answered. Its verdicts are discarded.
      if (!independent(writerCall, result as ChainResult<unknown, unknown>)) {
        emit({ key: "check", status: "done", counts: { claims: 0, removed } });
        return abstain("not_verified");
      }
      for (const k of applyVerdicts(batch, result.value).keptIndexes) supported[offset + k] = true;
      judges.push(record(result as ChainResult<unknown, unknown>));
    } catch (err) {
      stats.calls += attemptsOf(err);
      const stop = aborted(deps);
      if (stop) return end(stop);
      if (!(err instanceof ChainExhaustedError)) throw err;
      if (err.reason === "deadline") return end(toolError("deadline_exceeded"));
      if (err.reason === "aborted") throw deps.signal.reason ?? err;
      emit({ key: "check", status: "done", counts: { claims: 0, removed } });
      return abstain(err.reason === "refused" ? "refused" : "not_verified");
    }
    offset += batch.length;
  }
  time("judge", judgeStarted);
  const judged = applyJudgement(layer1.items, supported, set, caps);
  removed += judged.removed;
  stats.kept = flatten(judged.items).length;
  stats.removed = removed;
  emit({ key: "check", status: "done", counts: { claims: stats.kept, removed } });
  const judgeCall = judges.find((j) => j.tier === "free") ?? judges[0];
  if (!judgeCall) return abstain("not_verified");
  if (judged.items.length === 0) return abstain("insufficient_evidence");
  const beforeRecheck = aborted(deps);
  if (beforeRecheck) return end(beforeRecheck);

  // ---------- Recheck (Layer 3) and citations from fresh rows ----------
  const recheckStarted = deps.now();
  emit({ key: "recheck", status: "started" });
  const ids = citedChunkIds(judged.items, set);
  const live = await deps.repo.recheck(ids);
  const current = ids.length > 0 && ids.every((id) => live.get(id) === true);
  emit({ key: "recheck", status: "done", counts: { passages: ids.length } });
  if (!current) return end(toolError("conflict"));
  const fresh = new Map((await deps.repo.loadPassages(ids)).map((p) => [p.chunkId, p]));
  if (ids.some((id) => !fresh.has(id))) return end(toolError("conflict"));
  time("recheck", recheckStarted);

  const built = buildOutput({
    kind: input.kind,
    title: writer.value.title,
    fallbackTitle:
      input.kind === "slides" ? (input.scope[0]?.title ?? "Slides") : FALLBACK_RESEARCH_TITLE,
    items: judged.items,
    set,
    fresh,
    rects: deps.rects,
  });
  removed += built.dropped;
  stats.removed = removed;
  if (!built.output) return abstain("insufficient_evidence");

  const calls = [writerCall, ...judges];
  const free = calls.find((c) => c.tier === "free");
  const notices: Notice[] = [];
  if (removed > 0) notices.push({ code: "statements_removed", count: removed });
  if (free) notices.push({ code: "fallback_provider", provider: free.provider });
  if (stats.keywordOnly) notices.push({ code: "keyword_only_search" });
  const result = ToolResult.safeParse({
    output: built.output,
    removedCount: removed,
    notices,
    provenance: {
      writer: { provider: writerCall.provider, model: writerCall.modelReported },
      judge: { provider: judgeCall.provider, model: judgeCall.modelReported },
      tier: free ? "fallback" : "primary",
      privacy: weakestPrivacy(calls.map((c) => c.privacy)),
    },
  });
  if (!result.success) {
    // Field paths only, never values (invariant 15).
    const paths = [...new Set(result.error.issues.map((i) => i.path.join(".")))].slice(0, 3);
    log.error("tool_result_invalid", {
      runId: deps.runId,
      kind: input.kind,
      paths: paths.join(","),
    });
    return end(toolError("internal"));
  }
  return end({ type: "tool.result", result: result.data });
}
