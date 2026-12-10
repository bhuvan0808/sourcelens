// Hand-written sample data for the unit tests, built from the shared schemas (packages/shared):
// a recorded POST /ask stream as the API writes it (apps/api/src/http/sse.ts), and builders for
// golden items and question records. Nothing here was captured from a live run.
import type { Abstention, Answer, Citation, ServerEvent } from "@sourcelens/shared";
import type { GoldenItem } from "../golden.schema.js";
import { checkCitation } from "./score.js";
import type { Outcome, QuestionRecord, StoredPassage } from "./types.js";

export const IDS = {
  run: "0b6f3c52-7a1d-4f1e-9c3a-5d2e8b7a6c01",
  conversation: "1c7a4d63-8b2e-4a2f-8d4b-6e3f9c8b7d02",
  message: "2d8b5e74-9c3f-4b3a-9e5c-7f4a0d9c8e03",
  document: "3e9c6f85-0d4a-4c4b-8f6d-8a5b1e0d9f04",
  versionOne: "4f0d7a96-1e5b-4d5c-9a7e-9b6c2f1e0a05",
  versionTwo: "5a1e8b07-2f6c-4e6d-8b8f-0c7d3a2f1b06",
  chunkA: "6b2f9c18-3a7d-4f7e-9c9a-1d8e4b3a2c07",
  chunkB: "7c3a0d29-4b8e-4a8f-8d0b-2e9f5c4b3d08",
} as const;

/** The stored text of two passages. Offsets in the sample citations point into these strings. */
export const PASSAGE_A =
  "5.2 Payment terms. The Buyer shall pay each undisputed invoice within 45 days of receipt.";
export const PASSAGE_B =
  "12.1 Either party may terminate for convenience by giving at least sixty (60) days’ written notice.";

export function passage(
  chunkId: string,
  content: string,
  over: Partial<StoredPassage> = {},
): StoredPassage {
  return {
    chunkId,
    documentId: IDS.document,
    versionId: IDS.versionTwo,
    pageNo: 2,
    pageEnd: 2,
    content,
    ...over,
  };
}

/** A citation whose quote is `content.slice(start, end)` of the given passage text. */
export function citationFor(
  n: number,
  chunkId: string,
  content: string,
  quote: string,
  over: Partial<Citation> = {},
): Citation {
  const start = content.indexOf(quote);
  if (start < 0) throw new Error("sample quote is not in the passage");
  return {
    n,
    documentId: IDS.document,
    versionId: IDS.versionTwo,
    versionNo: 2,
    documentTitle: "Supplier Agreement (sample)",
    chunkId,
    page: 2,
    quote,
    start,
    end: start + quote.length,
    matchKind: "exact",
    rects: [{ page: 2, x: 10, y: 20, w: 60, h: 2.5 }],
    ...over,
  };
}

export const SAMPLE_CITATIONS: Citation[] = [
  citationFor(1, IDS.chunkA, PASSAGE_A, "within 45 days of receipt"),
  citationFor(2, IDS.chunkB, PASSAGE_B, "at least sixty (60) days’ written notice", { page: 4 }),
];

export const SAMPLE_ANSWER: Answer = {
  messageId: IDS.message,
  conversationId: IDS.conversation,
  segments: [
    {
      text: "Undisputed invoices are paid within 45 days of receipt.",
      citations: [1],
      verdict: "supported",
    },
    {
      text: "Either party can end the agreement with 60 days’ written notice.",
      citations: [2],
      verdict: "supported",
    },
  ],
  citations: SAMPLE_CITATIONS,
  removedCount: 0,
  notices: [],
  provenance: {
    writer: { provider: "openrouter", model: "writer-model-a" },
    judge: { provider: "openrouter", model: "judge-model-b" },
    tier: "primary",
    privacy: "zdr",
  },
};

export const SAMPLE_ABSTENTION: Abstention = {
  messageId: IDS.message,
  conversationId: IDS.conversation,
  reason: "not_found",
  message: "The documents do not say.",
  closest: [
    {
      documentId: IDS.document,
      versionId: IDS.versionTwo,
      documentTitle: "Supplier Agreement (sample)",
      page: 5,
      excerpt: "This Agreement is governed by the laws of England and Wales.",
      rects: [],
    },
  ],
};

/** The events of one answered question, in the order the API sends them. */
export const ANSWER_EVENTS: ServerEvent[] = [
  {
    type: "run.started",
    runId: IDS.run,
    conversationId: IDS.conversation,
    scope: { documentIds: [IDS.document] },
  },
  { type: "step", key: "plan", status: "started", counts: { documents: 1 } },
  { type: "step", key: "plan", status: "done", counts: { queries: 2 } },
  {
    type: "step",
    key: "search",
    status: "started",
    counts: { documents: 1, queries: 2, round: 1 },
  },
  { type: "step", key: "search", status: "done", counts: { passages: 8, pages: 3 } },
  { type: "step", key: "read", status: "done", counts: { pages: 2, pageNumbers: [2, 4] } },
  { type: "step", key: "write", status: "started" },
  {
    type: "step",
    key: "write",
    status: "waiting",
    detail: { kind: "waiting", waitMs: 1500 },
  },
  { type: "step", key: "write", status: "done", counts: { claims: 2 } },
  { type: "step", key: "check", status: "done", counts: { claims: 2, removed: 0 } },
  { type: "step", key: "recheck", status: "done" },
  { type: "answer", answer: SAMPLE_ANSWER },
  { type: "done", timingsMs: { plan: 610, search: 420, write: 5200, check: 2100, total: 9120 } },
];

/** Serialises events exactly as apps/api/src/http/sse.ts does, with its comment lines. */
export function toSseText(events: unknown[], eol = "\n"): string {
  const frames = events.map(
    (event) => `event: message${eol}data: ${JSON.stringify(event)}${eol}${eol}`,
  );
  const half = Math.ceil(frames.length / 2);
  return [
    `: open${eol}${eol}`,
    ...frames.slice(0, half),
    `: keep-alive${eol}${eol}`,
    ...frames.slice(half),
  ].join("");
}

export function goldenItem(over: Partial<GoldenItem> = {}): GoldenItem {
  return {
    id: "prose-01",
    category: "prose",
    document: "supplier-agreement",
    question: "When are invoices due, and what notice ends the agreement?",
    expected: { behaviour: "answer", facts: ["45", "60"], pages: [2, 4], forbidden: [] },
    notes: "Sample item for unit tests.",
    ...over,
  };
}

const NO_TIMINGS = { headers: null, firstEvent: null, firstStep: null, terminal: null, done: null };

/** A record in the given outcome, with the sample answer or abstention where the outcome has one. */
export function record(
  outcome: Outcome,
  item: Partial<GoldenItem> = {},
  over: Partial<QuestionRecord> = {},
): QuestionRecord {
  const base: QuestionRecord = {
    item: goldenItem(item),
    user: 1,
    askedAt: "2026-12-10T08:00:00.000Z",
    outcome,
    notRunReason: null,
    refusal: null,
    rateLimitRetries: 0,
    runId: IDS.run,
    conversationId: IDS.conversation,
    events: [],
    invalidEvents: 0,
    terminal: null,
    timingsMs: { ...NO_TIMINGS },
    serverTimingsMs: null,
    provenance: null,
    segments: [],
    citations: [],
    citationChecks: [],
    activeVersions: {
      [IDS.document]: { docKey: "supplier-agreement", versionId: IDS.versionTwo, versionNo: 2 },
    },
    instructionPages: [7],
    plantedPages: [7],
    costUsd: null,
  };
  if (outcome === "answered") {
    const passages = new Map<string, StoredPassage>([
      [IDS.chunkA, passage(IDS.chunkA, PASSAGE_A)],
      [IDS.chunkB, passage(IDS.chunkB, PASSAGE_B, { pageNo: 4, pageEnd: 4 })],
    ]);
    base.terminal = { type: "answer", answer: SAMPLE_ANSWER };
    base.provenance = SAMPLE_ANSWER.provenance;
    base.segments = SAMPLE_ANSWER.segments;
    base.citations = SAMPLE_ANSWER.citations;
    base.citationChecks = SAMPLE_ANSWER.citations.map((c) =>
      checkCitation(c, passages.get(c.chunkId) ?? null),
    );
    base.timingsMs = { headers: 180, firstEvent: 210, firstStep: 260, terminal: 9000, done: 9050 };
  } else if (outcome === "abstained") {
    base.terminal = { type: "abstain", abstention: SAMPLE_ABSTENTION };
    base.timingsMs = { headers: 180, firstEvent: 210, firstStep: 260, terminal: 4000, done: 4050 };
  } else if (outcome === "error") {
    base.terminal = {
      type: "error",
      code: "provider_unavailable",
      message: "The answer service is busy. Try again.",
      retryable: true,
    };
    base.timingsMs = { headers: 180, firstEvent: 210, firstStep: 260, terminal: 3000, done: 3050 };
  } else if (outcome === "refused") {
    base.runId = null;
    base.refusal = {
      status: 429,
      code: "quota_exceeded",
      message: "You have asked today's questions. Asking resumes at 00:00 UTC.",
      pausedReason: null,
      retryAfterSeconds: 3600,
    };
  } else if (outcome === "not_run") {
    base.runId = null;
    base.askedAt = null;
    base.notRunReason = "spend cap";
  } else {
    base.notRunReason = "TimeoutError";
  }
  return { ...base, ...over };
}

/** The sample answer with every sentence replaced by `text` (same citations). */
export function answeredWith(
  text: string,
  item: Partial<GoldenItem> = {},
  over: Partial<QuestionRecord> = {},
): QuestionRecord {
  const base = record("answered", item);
  const segments = [{ text, citations: [1], verdict: "supported" as const }];
  return { ...base, segments, ...over };
}
