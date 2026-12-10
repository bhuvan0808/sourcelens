// The answer graph's nodes (IMPLEMENTATION.md 8.2, DECISIONS.md 5.6 to 5.9). Each node is a plain
// function `(state, deps) => Partial<AnswerState>` with no framework imports. Code decides every
// path; model output is parsed into typed data and never chooses a user, a scope or a next step.
import type {
  AbstainReason,
  Abstention,
  Answer,
  Citation,
  ClosestPassage,
  ErrorCode,
  Notice,
} from "@sourcelens/shared";
import { familyOfModel } from "../evidence/judge.js";
import type { CheckedSentence, UnitSet } from "../evidence/types.js";
import { weakestPrivacy } from "../llm/models.js";
import {
  type CallContext,
  ChainExhaustedError,
  type ChainResult,
  type Family,
  type Role,
} from "../llm/types.js";
import type { TurnResult } from "../repo/answers.js";
import {
  CLOSEST_COUNT,
  EVIDENCE_TOKENS,
  EXCERPT_CHARS,
  isDeadline,
  MATCH_COUNT,
  MAX_EVIDENCE_PASSAGES,
  MAX_MODEL_CALLS,
  PLAN_SKIP_CHARS,
  RESERVE_AFTER_MS,
  ROUND_TWO_MIN_MS,
} from "./bounds.js";
import { cleanQueries, plannerTask } from "./prompts.js";
import type {
  AnswerDeps,
  AnswerState,
  CallRecord,
  EvidencePort,
  Passage,
  Pending,
} from "./types.js";

export type Node = (state: AnswerState, deps: AnswerDeps) => Promise<Partial<AnswerState>>;

// ---------- Shared helpers ----------

function callContext(
  state: AnswerState,
  deps: AnswerDeps,
  role: Extract<Role, "planner" | "writer" | "judge">,
  excludeFamilies: readonly Family[] = [],
): CallContext {
  const stepKey = role === "planner" ? "plan" : role === "writer" ? "write" : "check";
  return {
    runId: deps.runId,
    documentIds: (state.scope ?? []).map((d) => d.documentId),
    signal: deps.signal,
    deadlineAt: deps.deadlineAt,
    reserveAfterMs: RESERVE_AFTER_MS[role],
    eligibility: { ...deps.eligibility, excludeFamilies },
    callsSoFar: state.calls,
    onFallback: (slot) =>
      deps.emit({
        key: stepKey,
        status: "waiting",
        detail: { kind: "fallback", provider: slot.provider },
      }),
    onWait: (waitMs) =>
      deps.emit({
        key: stepKey,
        status: "waiting",
        detail: { kind: "waiting", waitMs: Math.max(0, Math.round(waitMs)) },
      }),
    ...(deps.consumeFreeAnswer ? { consumeFreeAnswer: deps.consumeFreeAnswer } : {}),
  };
}

/** Writer or judge identity of one chain result, for provenance and the run log (no content). */
export function record(result: ChainResult<unknown, unknown>): CallRecord {
  return {
    slotId: result.slot.id,
    provider: result.slot.provider,
    modelRequested: result.slot.model,
    modelReported: result.modelReported || result.slot.model,
    upstream: result.upstream,
    tier: result.slot.tier,
    privacy: result.privacy,
    families: result.families,
    inputTokens: result.usage.inputTokens,
    outputTokens: result.usage.outputTokens,
    costUsd: result.usage.costUsd,
  };
}

/** Rethrows a client abort (nothing more is sent); maps the deadline to its error. */
function abortCheck(deps: AnswerDeps): Pending | null {
  if (!deps.signal.aborted) return null;
  if (isDeadline(deps.signal)) return { kind: "error", code: "deadline_exceeded", retryable: true };
  throw deps.signal.reason ?? new Error("aborted");
}

function error(code: ErrorCode, retryable = true): Pending {
  return { kind: "error", code, retryable };
}

function abstain(reason: AbstainReason): Pending {
  return { kind: "abstain", reason };
}

function attemptsOf(err: unknown): number {
  return err instanceof ChainExhaustedError ? err.attempts.length : 0;
}

function msLeft(deps: AnswerDeps): number {
  return deps.deadlineAt - deps.now();
}

function pageNumbers(passages: readonly Passage[]): number[] {
  return [...new Set(passages.map((p) => p.pageNo))].sort((a, b) => a - b).slice(0, 20);
}

function timed(state: AnswerState, key: string, started: number, now: number) {
  return { ...state.timings, [key]: (state.timings[key] ?? 0) + Math.max(0, now - started) };
}

// ---------- guard ----------

/** Resolves the scope as the caller: their documents, active, with an active version. */
export const guard: Node = async (state, deps) => {
  if (state.scope) {
    return state.scope.length === 0 ? { pending: abstain("no_documents") } : {};
  }
  const result = await deps.repo.resolveScope(state.requestedDocumentIds);
  if (result.kind === "not_found") return { scope: [], pending: abstain("documents_changed") };
  if (result.docs.length === 0) return { scope: [], pending: abstain("no_documents") };
  return { scope: result.docs };
};

// ---------- plan ----------

export const plan: Node = async (state, deps) => {
  const started = deps.now();
  if (state.history.length === 0 && state.question.length <= PLAN_SKIP_CHARS) {
    deps.emit({ key: "plan", status: "skipped" });
    return { standalone: state.question, queries: cleanQueries([state.question], state.question) };
  }
  deps.emit({ key: "plan", status: "started" });
  try {
    const result = await deps.chain.run(
      plannerTask({ question: state.question, history: state.history, nonce: deps.nonce() }),
      callContext(state, deps, "planner"),
    );
    const standalone = result.value.standalone.trim() || state.question;
    const queries = cleanQueries(result.value.queries, standalone);
    deps.emit({ key: "plan", status: "done", counts: { queries: queries.length } });
    return {
      planner: record(result as ChainResult<unknown, unknown>),
      standalone,
      queries,
      calls: state.calls + result.attempts.length,
      timings: timed(state, "plan", started, deps.now()),
    };
  } catch (err) {
    const aborted = abortCheck(deps);
    const calls = state.calls + attemptsOf(err);
    if (aborted) return { pending: aborted, calls };
    if (!(err instanceof ChainExhaustedError)) throw err;
    if (err.reason === "refused") return { pending: abstain("refused"), calls };
    if (err.reason === "deadline") return { pending: error("deadline_exceeded"), calls };
    // The planner only rewrites the question; without it the question itself is the query.
    // No check is skipped: the writer and judge still decide everything shown.
    deps.emit({ key: "plan", status: "skipped" });
    return {
      standalone: state.question,
      queries: cleanQueries([state.question], state.question),
      calls,
    };
  }
};

// ---------- retrieve ----------

/** Embeds the queries, runs match_passages as the caller, merges across queries. */
export const retrieve: Node = async (state, deps) => {
  const started = deps.now();
  const scope = state.scope ?? [];
  const documentIds = scope.map((d) => d.documentId);
  const queries = state.queries.length > 0 ? state.queries : [state.standalone];
  deps.emit({
    key: "search",
    status: "started",
    counts: { documents: scope.length, queries: queries.length, round: state.round },
  });

  let vectors: (Float32Array | null)[];
  let keywordOnly = false;
  try {
    vectors = await deps.embed(queries, "query", deps.signal);
  } catch {
    const aborted = abortCheck(deps);
    if (aborted) return { pending: aborted };
    // Keyword fallback: the vector branch is skipped, the keyword branches still run (section 6).
    vectors = queries.map(() => null);
    keywordOnly = true;
  }

  const results = await Promise.all(
    queries.map((q, i) =>
      deps.repo.search({
        embedding: vectors[i] ?? null,
        keywords: q,
        documentIds,
        count: MATCH_COUNT,
      }),
    ),
  );
  const seen = new Set(state.seenChunkIds);
  const merged = new Map<string, Passage>();
  for (const rows of results) {
    for (const row of rows) {
      if (seen.has(row.chunkId)) continue;
      const prev = merged.get(row.chunkId);
      if (!prev) merged.set(row.chunkId, row);
      else merged.set(row.chunkId, { ...prev, score: prev.score + row.score });
    }
  }
  const candidates = [...merged.values()].sort((a, b) => b.score - a.score);
  deps.emit({
    key: "search",
    status: "done",
    counts: { passages: candidates.length, round: state.round },
  });
  return {
    candidates,
    keywordOnly: state.keywordOnly || keywordOnly,
    closest: state.round === 1 ? candidates.slice(0, CLOSEST_COUNT) : state.closest,
    timings: timed(state, "retrieve", started, deps.now()),
  };
};

// ---------- select ----------

/** Rank order, no duplicates, within the evidence budget. */
export const select: Node = async (state, deps) => {
  const evidence: Passage[] = [];
  const keys = new Set<string>();
  let tokens = 0;
  for (const p of state.candidates) {
    if (evidence.length >= MAX_EVIDENCE_PASSAGES) break;
    const key = `${p.versionId}:${p.ordinal}`;
    if (keys.has(key)) continue;
    if (tokens + p.tokenCount > EVIDENCE_TOKENS) continue;
    keys.add(key);
    evidence.push(p);
    tokens += p.tokenCount;
  }
  const pages = pageNumbers(evidence);
  deps.emit({
    key: "read",
    status: evidence.length > 0 ? "done" : "skipped",
    counts: { passages: evidence.length, pages: pages.length, pageNumbers: pages },
  });
  if (evidence.length === 0) {
    return {
      evidence,
      pending: abstain(
        state.round === 1
          ? "not_found"
          : state.sourcesChanged
            ? "documents_changed"
            : // DR 5.6: not_found when the round-1 writer said insufficient_evidence.
              state.roundOneInsufficient
              ? "not_found"
              : "insufficient_evidence",
      ),
    };
  }
  return { evidence };
};

// ---------- write ----------

export const write: Node = async (state, deps) => {
  const started = deps.now();
  if (state.calls >= MAX_MODEL_CALLS) return { pending: error("provider_unavailable") };
  deps.emit({
    key: "write",
    status: "started",
    counts: { passages: state.evidence.length, round: state.round },
  });
  const seenChunkIds = [...state.seenChunkIds, ...state.evidence.map((p) => p.chunkId)];
  try {
    const result = await deps.chain.run(
      deps.evidence.writerTask(state.standalone, state.evidence),
      callContext(state, deps, "writer"),
    );
    deps.emit({
      key: "write",
      status: "done",
      counts: { claims: result.value.sentences.length, round: state.round },
    });
    return {
      draft: result.value,
      units: result.built.context,
      writer: record(result as ChainResult<unknown, unknown>),
      seenChunkIds,
      calls: state.calls + result.attempts.length,
      timings: timed(state, "write", started, deps.now()),
    };
  } catch (err) {
    const calls = state.calls + attemptsOf(err);
    const aborted = abortCheck(deps);
    if (aborted) return { pending: aborted, calls };
    if (!(err instanceof ChainExhaustedError)) throw err;
    switch (err.reason) {
      case "refused":
        return { pending: abstain("refused"), calls, seenChunkIds };
      case "deadline":
        return { pending: error("deadline_exceeded"), calls };
      case "budget_reached":
        return { pending: error("budget_reached", false), calls };
      case "aborted":
        throw deps.signal.reason ?? err;
      default:
        return { pending: error("provider_unavailable"), calls };
    }
  }
};

// ---------- check (Layer 1) ----------

export const check: Node = async (state, deps) => {
  const draft = state.draft;
  const units = state.units;
  if (!draft || !units || !state.writer) return { pending: error("internal", false) };
  const claims = draft.sentences.length;
  deps.emit({ key: "check", status: "started", counts: { claims } });
  if (draft.status === "insufficient_evidence" || claims === 0) {
    return { kept: [], removed: 0, judgeState: "not_run" };
  }
  const result = deps.evidence.layer1(draft, units, {
    strictQuotes: state.writer.tier === "free",
    question: state.question,
  });
  return { kept: result.kept, removed: result.removed };
};

// ---------- judge (Layer 2) ----------

export const judge: Node = async (state, deps) => {
  const started = deps.now();
  const units = state.units;
  if (state.kept.length === 0 || !units || !state.writer) {
    deps.emit({ key: "check", status: "done", counts: { claims: 0, removed: state.removed } });
    return { judgeState: "not_run" };
  }
  if (state.calls >= MAX_MODEL_CALLS) return { judgeState: "unavailable" };
  try {
    const out = await deps.evidence.judge(
      deps.chain,
      { question: state.standalone, kept: state.kept, units },
      callContext(state, deps, "judge", state.writer.families),
    );
    const judgeCall = record(out.result);
    const callsNow = state.calls + out.result.attempts.length;
    // Same-family judging never happens (DR 3.5, 5.5): the chain filters judge slots by family,
    // and this checks the model that actually answered. Its verdicts are discarded, not trusted.
    const judgeFamilies = new Set<Family>([out.result.slot.family, ...out.result.families]);
    const reported = familyOfModel(out.result.modelReported);
    if (reported) judgeFamilies.add(reported);
    if (state.writer.families.some((f) => judgeFamilies.has(f))) {
      deps.emit({ key: "check", status: "done", counts: { claims: 0, removed: state.removed } });
      return {
        judgeCall,
        judgeState: "unavailable",
        calls: callsNow,
        timings: timed(state, "judge", started, deps.now()),
      };
    }
    const kept = state.kept.filter((_, i) => out.supported[i] === true);
    const removed = state.removed + (state.kept.length - kept.length);
    deps.emit({ key: "check", status: "done", counts: { claims: kept.length, removed } });
    return {
      kept,
      removed,
      judgeCall,
      judgeState: "ok",
      answersQuestion: out.answersQuestion,
      calls: callsNow,
      timings: timed(state, "judge", started, deps.now()),
    };
  } catch (err) {
    const calls = state.calls + attemptsOf(err);
    const aborted = abortCheck(deps);
    if (aborted) return { pending: aborted, calls };
    if (!(err instanceof ChainExhaustedError)) throw err;
    if (err.reason === "deadline") return { pending: error("deadline_exceeded"), calls };
    if (err.reason === "aborted") throw deps.signal.reason ?? err;
    // Never weaken verification: no judge means no answer (invariant 10).
    return { judgeState: err.reason === "refused" ? "refused" : "unavailable", calls };
  }
};

// ---------- decide ----------

export const decide: Node = async (state, deps) => {
  if (!state.draft || !state.writer) return { pending: error("internal", false) };
  const decision = deps.evidence.decide({
    question: state.standalone,
    writerStatus: state.draft.status,
    missing: state.draft.missing,
    kept: state.kept,
    removed: state.removed,
    judge:
      state.judgeState === "ok"
        ? { kind: "ok", answersQuestion: state.answersQuestion ?? "no" }
        : { kind: state.judgeState },
    round: state.round,
    writerTier: state.writer.tier,
    msLeft: msLeft(deps),
    calls: state.calls,
    maxModelCalls: MAX_MODEL_CALLS,
  });
  if (decision.kind === "reveal") {
    return { kept: decision.sentences, removed: decision.removed, route: "recheck" };
  }
  if (decision.kind === "retry" && state.round === 1) {
    return {
      ...nextRound(state),
      queries: cleanQueries(decision.queries, state.standalone),
      roundOneInsufficient: state.draft.status === "insufficient_evidence",
    };
  }
  if (decision.kind === "abstain") return { pending: abstain(decision.reason), route: null };
  return { pending: abstain("insufficient_evidence"), route: null };
};

/** Clears one round's working state for round 2 (no planner call, 5.6). */
function nextRound(state: AnswerState): Partial<AnswerState> {
  return {
    round: 2,
    route: "retrieve",
    candidates: [],
    evidence: [],
    units: null,
    draft: null,
    kept: [],
    removed: 0,
    judgeState: "not_run",
    answersQuestion: null,
    pending: null,
    seenChunkIds: state.seenChunkIds,
  };
}

// ---------- recheck (Layer 3) ----------

function citedChunkIds(state: AnswerState): string[] {
  const ids = new Set<string>();
  for (const s of state.kept) {
    for (const label of s.cite) {
      const entry = state.units?.idMap.get(label);
      if (entry) ids.add(entry.chunkId);
    }
  }
  return [...ids];
}

export const recheck: Node = async (state, deps) => {
  deps.emit({ key: "recheck", status: "started" });
  const ids = citedChunkIds(state);
  const status = await deps.repo.recheck(ids);
  const ok = ids.length > 0 && ids.every((id) => status.get(id) === true);
  deps.emit({ key: "recheck", status: "done", counts: { passages: ids.length } });
  if (ok) {
    return {
      route: null,
      pending: { kind: "reveal", sentences: state.kept, removed: state.removed },
    };
  }
  const roundTwo =
    state.round === 1 &&
    state.writer?.tier === "paid" &&
    msLeft(deps) >= ROUND_TWO_MIN_MS &&
    state.calls <= MAX_MODEL_CALLS - 2;
  if (roundTwo) return { ...nextRound(state), queries: state.queries, sourcesChanged: true };
  return { route: null, pending: abstain("documents_changed") };
};

// ---------- reveal ----------

const ABSTAIN_MESSAGES: Record<string, string> = {
  not_found: "I could not find this in your documents.",
  insufficient_evidence: "Your documents do not say enough to answer this.",
  not_verified: "I found passages but could not check an answer right now. Try again in a minute.",
  refused: "The model declined to process this request.",
  documents_changed: "Your documents changed while I was answering. Ask again.",
  no_documents: "There are no ready documents to search yet. Upload a PDF or add a sample.",
};

export function abstainMessage(reason: string): string {
  return ABSTAIN_MESSAGES[reason] ?? "I could not answer this from your documents.";
}

const ERROR_MESSAGES: Partial<Record<ErrorCode, string>> = {
  deadline_exceeded: "This took too long to answer. Try again.",
  provider_unavailable: "The answer service is unavailable right now. Try again in a minute.",
  budget_reached: "Asking is paused for now. Reading and deleting still work.",
};

export function errorMessage(code: ErrorCode): string {
  return ERROR_MESSAGES[code] ?? "Something went wrong. Try again.";
}

function runRecord(state: AnswerState, deps: AnswerDeps, outcome: string): Record<string, unknown> {
  const call = (c: CallRecord | null) =>
    c && {
      provider: c.provider,
      slot: c.slotId,
      modelRequested: c.modelRequested,
      model: c.modelReported,
      upstream: c.upstream,
      tier: c.tier,
      privacy: c.privacy,
      inputTokens: c.inputTokens,
      outputTokens: c.outputTokens,
      costUsd: c.costUsd,
    };
  return {
    runId: deps.runId,
    outcome,
    rounds: state.round,
    calls: state.calls,
    documents: (state.scope ?? []).length,
    passages: state.evidence.length,
    kept: state.kept.length,
    removed: state.removed,
    keywordOnly: state.keywordOnly,
    planner: call(state.planner),
    writer: call(state.writer),
    judge: call(state.judgeCall),
    timingsMs: state.timings,
  };
}

function closestPassages(state: AnswerState, deps: AnswerDeps): ClosestPassage[] {
  return state.closest.map((p) => {
    const end = Math.min(p.content.length, EXCERPT_CHARS);
    const rects = deps.evidence.rects(p, 0, end);
    return {
      documentId: p.documentId,
      versionId: p.versionId,
      documentTitle: p.documentTitle,
      page: rects[0]?.page ?? p.pageNo,
      excerpt: p.content.slice(0, end),
      rects,
    };
  });
}

/**
 * Resolves the verified sentences into citations from fresh database rows (invariant 7), builds
 * the shared payload and saves the turn. Titles, pages and quotes never come from model output.
 */
export const reveal: Node = async (state, deps) => {
  const pending = state.pending ?? error("internal", false);
  if (pending.kind === "error") {
    return {
      final: {
        type: "error",
        code: pending.code,
        message: errorMessage(pending.code),
        retryable: pending.retryable,
      },
    };
  }

  if (pending.kind === "abstain") {
    // Closest passages are shown only while their document is still active (Layer 3 applies to
    // them too): a document deleted mid-answer never shows its text.
    let closest: Passage[] = [];
    if (pending.reason !== "no_documents" && state.closest.length > 0) {
      const live = await deps.repo.recheck(state.closest.map((p) => p.chunkId));
      closest = state.closest.filter((p) => live.get(p.chunkId) === true);
    }
    const abstention = {
      reason: pending.reason,
      message: abstainMessage(pending.reason),
      closest: closestPassages({ ...state, closest }, deps),
    } as Omit<Abstention, "messageId" | "conversationId">;
    return save(state, deps, { status: "abstained", abstention }, `abstain:${pending.reason}`);
  }

  const built = await buildAnswer(state, deps, pending.sentences, pending.removed);
  if (!built) {
    return reveal({ ...state, pending: abstain("documents_changed") }, deps);
  }
  return save(state, deps, { status: "answered", answer: built }, "answer");
};

async function save(
  state: AnswerState,
  deps: AnswerDeps,
  result: TurnResult,
  outcome: string,
): Promise<Partial<AnswerState>> {
  const saved = await deps.repo.save(result, runRecord(state, deps, outcome));
  if (!saved.ok) {
    if (result.status === "abstained") {
      // A closest passage's document started deleting during the save: abstain without them.
      if (result.abstention.closest.length === 0) return { final: errorFinal("internal") };
      return save(
        state,
        deps,
        { status: "abstained", abstention: { ...result.abstention, closest: [] } },
        outcome,
      );
    }
    // A cited document started deleting while the answer was saved.
    return reveal({ ...state, pending: abstain("documents_changed") }, deps);
  }
  if (saved.answer) return { final: { type: "answer", answer: saved.answer } };
  if (saved.abstention) return { final: { type: "abstain", abstention: saved.abstention } };
  return { final: errorFinal("internal") };
}

function errorFinal(code: ErrorCode) {
  return { type: "error" as const, code, message: errorMessage(code), retryable: true };
}

/** The citations of one result, numbered from 1: one per distinct span (chunk, start, end). */
export interface CitationBook {
  citations: Citation[];
  byKey: Map<string, number>;
}

export function newCitationBook(): CitationBook {
  return { citations: [], byKey: new Map() };
}

/**
 * Resolves one verified sentence into citation numbers, adding each new span to `book` from the
 * fresh database rows (invariant 7): document title, version, page, quote and rectangles never
 * come from model output. An empty result means the sentence has no citation and is not shown.
 */
export function citeSentence(
  s: CheckedSentence,
  units: UnitSet,
  fresh: ReadonlyMap<string, Passage>,
  book: CitationBook,
  rects: EvidencePort["rects"],
): number[] {
  const ns: number[] = [];
  // The verified span belongs to the chunk Layer 1 matched it in (s.passage), never to another
  // cited chunk: its offsets mean nothing there. It goes to the first cited unit of that chunk
  // that it overlaps; every other cited unit cites its whole unit.
  const inMatchChunk = (label: string) => units.idMap.get(label)?.passage === s.passage;
  const overlapsMatch = (label: string) => {
    const e = units.idMap.get(label);
    return !!e && e.passage === s.passage && e.start < s.match.end && s.match.start < e.end;
  };
  let matchAt = s.cite.findIndex(overlapsMatch);
  if (matchAt < 0) matchAt = s.cite.findIndex(inMatchChunk);
  s.cite.forEach((label, i) => {
    const entry = units.idMap.get(label);
    if (!entry) return;
    const p = fresh.get(entry.chunkId);
    if (!p) return;
    const span =
      i === matchAt ? s.match : { start: entry.start, end: entry.end, matchKind: "unit" as const };
    if (span.start < 0 || span.end > p.content.length || span.end <= span.start) return;
    const key = `${p.chunkId}:${span.start}:${span.end}`;
    let n = book.byKey.get(key);
    if (n === undefined) {
      n = book.citations.length + 1;
      book.byKey.set(key, n);
      const boxes = rects(p, span.start, span.end);
      book.citations.push({
        n,
        documentId: p.documentId,
        versionId: p.versionId,
        versionNo: p.versionNo,
        documentTitle: p.documentTitle,
        chunkId: p.chunkId,
        page: boxes[0]?.page ?? p.pageNo,
        quote: p.content.slice(span.start, span.end),
        rects: boxes,
        start: span.start,
        end: span.end,
        matchKind: span.matchKind,
      });
    }
    if (!ns.includes(n)) ns.push(n);
  });
  return ns;
}

async function buildAnswer(
  state: AnswerState,
  deps: AnswerDeps,
  sentences: CheckedSentence[],
  removed: number,
): Promise<Omit<Answer, "messageId" | "conversationId"> | null> {
  const units = state.units;
  if (!units || !state.writer || !state.judgeCall) return null;
  const ids = citedChunkIds({ ...state, kept: sentences });
  const fresh = new Map((await deps.repo.loadPassages(ids)).map((p) => [p.chunkId, p]));
  if (ids.some((id) => !fresh.has(id))) return null;

  const book = newCitationBook();
  const segments: Answer["segments"] = [];
  for (const s of sentences) {
    const ns = citeSentence(s, units, fresh, book, deps.evidence.rects);
    // No citation, no sentence (invariant 7).
    if (ns.length > 0) segments.push({ text: s.text, citations: ns, verdict: "supported" });
  }
  const citations = book.citations;
  if (segments.length === 0) return null;

  const notices: Notice[] = [];
  const dropped = removed + (sentences.length - segments.length);
  if (dropped > 0) notices.push({ code: "statements_removed", count: dropped });
  const fallback = [state.writer, state.judgeCall].find((c) => c.tier === "free");
  if (fallback) notices.push({ code: "fallback_provider", provider: fallback.provider });
  if (state.keywordOnly) notices.push({ code: "keyword_only_search" });

  const answer = {
    segments,
    citations,
    removedCount: dropped,
    notices,
    provenance: {
      writer: { provider: state.writer.provider, model: state.writer.modelReported },
      judge: { provider: state.judgeCall.provider, model: state.judgeCall.modelReported },
      tier: fallback ? "fallback" : "primary",
      privacy: weakestPrivacy(
        [state.planner, state.writer, state.judgeCall].flatMap((c) => (c ? [c.privacy] : [])),
      ),
    },
  };
  return answer as Omit<Answer, "messageId" | "conversationId">;
}
