// Answer graph contract (docs/DECISIONS.md 5.6 to 5.9, IMPLEMENTATION.md 8). The graph is a
// LangGraph StateGraph used only as a runtime: nodes are plain functions `(state, deps) =>
// Partial<State>`, code decides every edge, the model has no tools (invariant 8).
import type { AbstainReason, Abstention, Answer, ErrorCode, StepCounts } from "@sourcelens/shared";
import type {
  CheckedSentence,
  DecideInput,
  Decision,
  EvidencePassage,
  UnitSet,
  WriterOutput,
} from "../evidence/types.js";
import type {
  CallContext,
  ChainResult,
  Eligibility,
  Family,
  PrivacyClass,
  ProviderChain,
  SlotSpec,
  StructuredTask,
} from "../llm/types.js";
import type { SaveAnswerResult, TurnResult } from "../repo/answers.js";

/** One row of `match_passages`, read as the caller (RLS applies). */
export interface Passage extends EvidencePassage {
  ordinal: number;
  pageEnd: number;
  tokenCount: number;
  score: number;
}

/** A document in the resolved scope: the caller's, active, with an active version. */
export interface ScopeDoc {
  documentId: string;
  versionId: string;
  title: string;
  isSample: boolean;
}

export type ScopeResult =
  | { kind: "ok"; docs: ScopeDoc[] }
  /** A requested id is not the caller's, is being deleted, or has no ready version. */
  | { kind: "not_found" };

/** One earlier turn, for the planner only (the last 6, 10.9). */
export interface HistoryTurn {
  question: string;
  answer: string;
}

/** Writer and judge identity for provenance and the run record (no content). */
export interface CallRecord {
  slotId: string;
  provider: SlotSpec["provider"];
  modelRequested: string;
  modelReported: string;
  upstream: string | null;
  tier: SlotSpec["tier"];
  privacy: PrivacyClass;
  families: readonly Family[];
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

/** What the run ends with, before it is resolved from the database and saved. */
export type Pending =
  | { kind: "reveal"; sentences: CheckedSentence[]; removed: number }
  | { kind: "abstain"; reason: AbstainReason }
  | { kind: "error"; code: ErrorCode; retryable: boolean };

/** The terminal SSE payload, exactly one per run. */
export type Final =
  | { type: "answer"; answer: Answer }
  | { type: "abstain"; abstention: Abstention }
  | { type: "error"; code: ErrorCode; message: string; retryable: boolean };

export interface AnswerState {
  // Input
  question: string;
  conversationId: string;
  requestedDocumentIds: string[] | null;
  history: HistoryTurn[];
  // Guard
  scope: ScopeDoc[] | null;
  // Plan
  standalone: string;
  queries: string[];
  planner: CallRecord | null;
  // Retrieval
  round: 1 | 2;
  /** Chunk ids already given to the writer; round 2 excludes them. */
  seenChunkIds: string[];
  candidates: Passage[];
  /** Up to 3 passages from round 1, shown with an abstention ("closest passages, not an answer"). */
  closest: Passage[];
  keywordOnly: boolean;
  // Select
  evidence: Passage[];
  // Write
  units: UnitSet | null;
  draft: WriterOutput | null;
  writer: CallRecord | null;
  // Check and judge
  kept: CheckedSentence[];
  removed: number;
  judgeCall: CallRecord | null;
  judgeState: "ok" | "not_run" | "unavailable" | "refused";
  answersQuestion: "yes" | "partly" | "no" | null;
  // Bounds
  calls: number;
  // Routing set by decide and recheck
  route: "recheck" | "retrieve" | null;
  /** Round 2 started because cited sources changed (Layer 3), not because evidence was missing. */
  sourcesChanged: boolean;
  /** The round-1 writer said insufficient_evidence (DR 5.6: an empty round 2 is then not_found). */
  roundOneInsufficient: boolean;
  // Outcome
  pending: Pending | null;
  final: Final | null;
  timings: Record<string, number>;
}

export type StepKey = "plan" | "search" | "read" | "write" | "check" | "recheck";

/** A progress event: real counts only, never content. */
export interface StepEmit {
  key: StepKey;
  status: "started" | "done" | "skipped" | "waiting";
  counts?: StepCounts;
  detail?:
    | { kind: "fallback"; provider: SlotSpec["provider"] }
    | { kind: "waiting"; waitMs: number };
}

/** Database access for one run. Reads go through the caller's RLS client (invariant 2). */
export interface AnswerRepo {
  resolveScope(documentIds: string[] | null): Promise<ScopeResult>;
  search(args: {
    embedding: Float32Array | null;
    keywords: string;
    documentIds: string[];
    count: number;
  }): Promise<Passage[]>;
  /** Layer 3: chunk id to "still in an active version of a document not being deleted". */
  recheck(chunkIds: string[]): Promise<Map<string, boolean>>;
  /** Fresh rows for reveal: titles, pages, content and layout come from here (invariant 7). */
  loadPassages(chunkIds: string[]): Promise<Passage[]>;
  /** Saves the turn and its sources (A3's saveAnswer, bound to this run's owner and ids). */
  save(result: TurnResult, runRecord: Record<string, unknown>): Promise<SaveAnswerResult>;
}

/** C2's evidence layer as the graph uses it (bound in wiring.ts). */
export interface EvidencePort {
  /** The writer task (5.1 to 5.3): units, IdMap and prompt built per slot and attempt. */
  writerTask(
    question: string,
    passages: readonly EvidencePassage[],
  ): StructuredTask<WriterOutput, UnitSet>;
  /** Layer 1 (5.4). */
  layer1(
    output: WriterOutput,
    units: UnitSet,
    opts: { strictQuotes: boolean; question: string },
  ): {
    kept: CheckedSentence[];
    removed: number;
  };
  /** Layer 2 (5.5): runs the judge through the chain. Throws ChainExhaustedError. */
  judge(
    chain: ProviderChain,
    args: { question: string; kept: CheckedSentence[]; units: UnitSet },
    ctx: CallContext,
  ): Promise<{
    result: ChainResult<unknown, unknown>;
    /** Per kept sentence (same order): true when the judge said `supported`. */
    supported: boolean[];
    answersQuestion: "yes" | "partly" | "no";
  }>;
  /** The 5.6 table. */
  decide(input: DecideInput): Decision;
  /** Highlight rectangles for a span (5.7). */
  rects(
    passage: EvidencePassage,
    start: number,
    end: number,
  ): { page: number; x: number; y: number; w: number; h: number }[];
}

export interface AnswerDeps {
  runId: string;
  ownerId: string;
  eligibility: Eligibility;
  /** Run-level: aborted by client disconnect or the deadline. */
  signal: AbortSignal;
  deadlineAt: number;
  now: () => number;
  emit: (step: StepEmit) => void;
  chain: ProviderChain;
  embed: (texts: string[], kind: "query", signal: AbortSignal) => Promise<Float32Array[]>;
  repo: AnswerRepo;
  evidence: EvidencePort;
  nonce: () => string;
  consumeFreeAnswer?: () => Promise<boolean>;
}
