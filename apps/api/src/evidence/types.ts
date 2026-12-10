// Evidence contract (docs/DECISIONS.md 5.1 to 5.7 and section 16). Units are the citable
// sentences or table rows of the passages given to one writer attempt; the IdMap resolves a label
// such as "P2.3" to a stored chunk and UTF-16 offsets into its `content`. Everything shown to the
// user is resolved through this map from database text, never from model output (invariant 7).
import type { Family } from "../llm/types.js";

/** Where a unit came from: a prose sentence or one table row. */
export type UnitKind = "sentence" | "row";

/** One retrieved passage (a chunk), as read from the database for this attempt, in rank order. */
export interface EvidencePassage {
  chunkId: string;
  documentId: string;
  versionId: string;
  versionNo: number;
  documentTitle: string;
  kind: "prose" | "table_rows";
  /** The only citable text. */
  content: string;
  /** Context header ("<title> (vN) \> <headings> \> p. N"); shown to the model, never cited. */
  context: string;
  headingPath: readonly string[];
  pageNo: number;
  /** One entry per line of `content`: [s, e) offsets, page and a percentage box. */
  layout: ReadonlyArray<{
    s: number;
    e: number;
    p: number;
    x: number;
    y: number;
    w: number;
    h: number;
    d?: 90 | 180 | 270;
  }>;
  tableConfidence?: number | null;
}

/** A citable unit. `start` and `end` are UTF-16 offsets into the passage's `content`. */
export interface Unit {
  /** "P{i}.{j}", both from 1: i is the passage rank in this prompt, j the unit index. */
  id: string;
  /** Index into the attempt's passages (0-based; the label's i is this plus 1). */
  passage: number;
  chunkId: string;
  documentId: string;
  versionId: string;
  start: number;
  end: number;
  kind: UnitKind;
}

export interface IdMapEntry {
  chunkId: string;
  documentId: string;
  versionId: string;
  start: number;
  end: number;
  kind: UnitKind;
  /** Index into the attempt's passages. */
  passage: number;
}

/** Label to unit, built per writer attempt (5.1). */
export type IdMap = ReadonlyMap<string, IdMapEntry>;

/** The units, map and passages of one writer attempt. */
export interface UnitSet {
  passages: readonly EvidencePassage[];
  units: readonly Unit[];
  idMap: IdMap;
}

export type MatchKind = "exact" | "fuzzy" | "unit";

/** A verified span: UTF-16 offsets into the passage's `content`. */
export interface MatchResult {
  start: number;
  end: number;
  matchKind: MatchKind;
}

// ---------- Writer output (5.2) ----------

export type WriterStatus = "answered" | "partial" | "insufficient_evidence";

export interface WriterSentence {
  cite: string[];
  quote: string;
  text: string;
}

export interface WriterOutput {
  status: WriterStatus;
  missing: string;
  sentences: WriterSentence[];
}

export interface BriefWriterOutput {
  summary: WriterSentence[];
  facts: WriterSentence[];
  questions: Array<{ fact: number; text: string }>;
}

// ---------- Layer 1 (5.4) ----------

export type DropReason = "format" | "bad_citation" | "quote_unmatched" | "number_mismatch";

/** A sentence that passed Layer 1. */
export interface CheckedSentence {
  text: string;
  /** Deduplicated labels, 1 to 3, all in the IdMap. */
  cite: string[];
  /** The verified span in the first cited unit's passage. */
  match: MatchResult;
  /** Index of the passage `match` refers to. */
  passage: number;
}

export interface Layer1Result {
  kept: CheckedSentence[];
  removed: number;
  /** Counts per drop reason, for logs (no content). */
  reasons: Partial<Record<DropReason, number>>;
}

export interface Layer1Options {
  /** Free writer slots: no `unit` fallback; a sentence needs an exact or fuzzy quote match. */
  strictQuotes: boolean;
}

// ---------- Layer 2 (5.5) ----------

export type JudgeLabel = "supported" | "partially_supported" | "unsupported";
export type AnswersQuestion = "yes" | "partly" | "no";

export interface JudgeOutput {
  verdicts: Array<{ n: number; label: JudgeLabel; reason: string }>;
  answers_question: AnswersQuestion;
}

/** The writer and judge identities the family rule compares (3.5). */
export interface ModelIdentity {
  slotFamily: Family;
  /** finalStep.response.modelId; null when the provider reported none. */
  reportedModel: string | null;
}

// ---------- Decide (5.6) ----------

export type JudgeState =
  | { kind: "ok"; answersQuestion: AnswersQuestion }
  /** Layer 1 kept nothing, or the writer said insufficient_evidence: the judge was not called. */
  | { kind: "not_run" }
  /** No eligible independent judge, or every judge slot failed. */
  | { kind: "unavailable" }
  | { kind: "refused" };

export interface DecideInput {
  question: string;
  writerStatus: WriterStatus;
  missing: string;
  /** Sentences that passed Layer 1 and the judge. */
  kept: CheckedSentence[];
  /** Sentences dropped by Layer 1 and by the judge. */
  removed: number;
  judge: JudgeState;
  round: 1 | 2;
  writerTier: "paid" | "free";
  msLeft: number;
  calls: number;
  maxModelCalls: number;
}

export type AbstainCode = "not_found" | "insufficient_evidence" | "not_verified" | "refused";

export type Decision =
  | {
      kind: "reveal";
      sentences: CheckedSentence[];
      answersQuestion: "yes" | "partly";
      /** Count for the `statements_removed` notice; 0 means no notice. */
      removed: number;
    }
  | { kind: "retry"; queries: string[] }
  | { kind: "abstain"; reason: AbstainCode };

/** Citation payload as in shared 9.3 (start, end, matchKind added). */
export interface EvidenceCitation {
  n: number;
  documentId: string;
  versionId: string;
  versionNo: number;
  documentTitle: string;
  chunkId: string;
  page: number;
  quote: string;
  start: number;
  end: number;
  matchKind: MatchKind;
  rects: Array<{ page: number; x: number; y: number; w: number; h: number }>;
}
