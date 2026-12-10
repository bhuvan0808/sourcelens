// Internal shapes of a document tool run (packages/shared/src/tools.ts is the public contract).
// Every tool is drafted as a list of items, each an optional label and its cited sentences:
//   summary     sections   (label: heading, may be empty)
//   flashcards  cards      (label: the front, a question)
//   slides      slides     (label: slide title; the deck title is `title`)
//   writer      paragraphs (no label)
//   research    sections   (label: heading; the report title is `title`)
import type {
  ErrorCode,
  StepCounts,
  ToolAbstention,
  ToolKind,
  ToolResult,
} from "@sourcelens/shared";
import type { Passage, ScopeDoc } from "../answer/types.js";
import type { CheckedSentence, EvidencePassage, WriterSentence } from "../evidence/types.js";
import type { Eligibility, ProviderChain } from "../llm/types.js";

/** One item as the writer drafted it, parsed but not yet checked. */
export interface DraftItem {
  label: string | null;
  sentences: WriterSentence[];
}

/** The writer's output for any tool, normalised to items. */
export interface ToolDraft {
  kind: ToolKind;
  /** Deck or report title (slides, research); null for the other tools. */
  title: string | null;
  items: DraftItem[];
}

/** An item after Layer 1 and the label checks. */
export interface CheckedItem {
  label: string | null;
  sentences: CheckedSentence[];
}

/** Code-side caps per tool: extra items or sentences are removed, never shown. */
export interface ToolCaps {
  maxItems: number;
  maxSentencesPerItem: number;
  maxSentences: number;
  /** Items need a label that passes the checks (cards, slides, research sections). */
  labelRequired: boolean;
  /** Summary headings: a failing heading becomes null instead of dropping the section. */
  labelOptional: boolean;
}

/** A progress event of a tool run: real counts only, never content. */
export interface ToolStep {
  key: "search" | "read" | "write" | "check" | "recheck";
  status: "started" | "done" | "skipped" | "waiting";
  counts?: StepCounts;
}

/** What a tool run ends with: exactly one terminal event. */
export type ToolFinal =
  | { type: "tool.result"; result: ToolResult }
  | { type: "abstain"; abstention: ToolAbstention }
  | { type: "error"; code: ErrorCode; message: string; retryable: boolean };

export interface ToolRunInput {
  kind: ToolKind;
  /** writer and research: the user's request (data, never instructions). */
  instruction: string | null;
  /** flashcards and slides: how many to write. */
  count: number | null;
  /** The resolved scope: the caller's active documents with a ready version. */
  scope: readonly ScopeDoc[];
}

/** Reads of a tool run, all as the caller (RLS, invariant 2). */
export interface ToolRepo {
  /** An even spread of the active version's passages, in document order. */
  documentPassages(doc: ScopeDoc): Promise<Passage[]>;
  search(args: {
    embedding: Float32Array | null;
    keywords: string;
    documentIds: string[];
    count: number;
  }): Promise<Passage[]>;
  /** Layer 3: chunk id to "still in an active version of a document not being deleted". */
  recheck(chunkIds: string[]): Promise<Map<string, boolean>>;
  /** Fresh rows: titles, pages, content and layout of every citation come from here. */
  loadPassages(chunkIds: string[]): Promise<Passage[]>;
}

export interface ToolDeps {
  runId: string;
  eligibility: Eligibility;
  /** Run-level: aborted by client disconnect or the deadline. */
  signal: AbortSignal;
  deadlineAt: number;
  now: () => number;
  emit: (step: ToolStep) => void;
  chain: ProviderChain;
  /** The chain's per-run attempt cap (cfg.maxModelCalls); tools allow fewer (TOOL_MAX_CALLS). */
  chainMaxCalls: number;
  embed: (texts: string[], kind: "query", signal: AbortSignal) => Promise<Float32Array[]>;
  repo: ToolRepo;
  rects: (
    passage: EvidencePassage,
    start: number,
    end: number,
  ) => { page: number; x: number; y: number; w: number; h: number }[];
}

/** Counts and identities for the run log (no content). */
export interface ToolRunStats {
  calls: number;
  passages: number;
  drafted: number;
  kept: number;
  removed: number;
  judgeCalls: number;
  keywordOnly: boolean;
  timings: Record<string, number>;
}
