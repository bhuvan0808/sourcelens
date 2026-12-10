import { randomUUID } from "node:crypto";
import { type Abstention, type Answer, type Citation, Turn } from "@sourcelens/shared";
import { describe, expect, it } from "vitest";
import {
  type MessageRow,
  parseTurn,
  referencedSources,
  type SourceState,
  staleMark,
  toConversationSummary,
  toIso,
  toIsoOrNull,
  toTurn,
  withStaleMarks,
} from "./conversation-dto.js";

const conversationId = randomUUID();
const docA = randomUUID();
const docB = randomUUID();
const v1 = randomUUID();
const v2 = randomUUID();

function citation(n: number, documentId: string, versionId: string): Citation {
  return {
    n,
    documentId,
    versionId,
    versionNo: 1,
    documentTitle: "Supplier agreement",
    chunkId: randomUUID(),
    page: 3,
    quote: "a fee of 10 percent",
    start: 12,
    end: 31,
    matchKind: "exact",
    rects: [{ page: 3, x: 10, y: 20, w: 30, h: 2 }],
  };
}

function answer(messageId: string, citations: Citation[]): Answer {
  return {
    messageId,
    conversationId,
    segments: [{ text: "The fee is 10 percent.", citations: [1], verdict: "supported" }],
    citations,
    removedCount: 0,
    notices: [],
    provenance: {
      writer: { provider: "openrouter", model: "writer-model" },
      judge: { provider: "openrouter", model: "judge-model" },
      tier: "primary",
      privacy: "zdr",
    },
  };
}

function abstention(messageId: string, closestDocs: string[]): Abstention {
  return {
    messageId,
    conversationId,
    reason: "not_found",
    message: "The documents do not say.",
    closest: closestDocs.map((documentId) => ({
      documentId,
      versionId: v1,
      documentTitle: "Supplier agreement",
      page: 1,
      excerpt: "an excerpt",
      rects: [],
    })),
  };
}

function row(overrides: Partial<MessageRow>): MessageRow {
  return {
    id: randomUUID(),
    conversation_id: conversationId,
    question: "What is the fee?",
    status: "failed",
    answer: null,
    abstention: null,
    created_at: "2026-12-10T08:15:30.123456+00:00",
    ...overrides,
  };
}

const live: SourceState = {
  documents: new Map([
    [docA, { activeVersionId: v1 }],
    [docB, { activeVersionId: v2 }],
  ]),
  versions: new Map([
    [v1, { supersededAt: null }],
    [v2, { supersededAt: null }],
  ]),
};

describe("toIso", () => {
  it("turns Postgres timestamps with offsets into UTC ISO strings", () => {
    expect(toIso("2026-12-10T08:15:30.123456+00:00")).toBe("2026-12-10T08:15:30.123Z");
    expect(toIso("2026-12-10T08:15:30+05:30")).toBe("2026-12-10T02:45:30.000Z");
    expect(toIsoOrNull(null)).toBeNull();
    expect(toIsoOrNull(undefined)).toBeNull();
  });

  it("refuses a value that is not a timestamp", () => {
    expect(() => toIso("yesterday")).toThrow();
  });
});

describe("toConversationSummary", () => {
  it("maps the row to the shared shape", () => {
    const id = randomUUID();
    expect(
      toConversationSummary({
        id,
        title: "Fees",
        document_ids: [docA],
        created_at: "2026-12-01T10:00:00+00:00",
        updated_at: "2026-12-02T10:00:00.5+00:00",
      }),
    ).toEqual({
      id,
      title: "Fees",
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-02T10:00:00.500Z",
      documentIds: [docA],
    });
  });
});

describe("parseTurn", () => {
  it("accepts an answer that validates", () => {
    const id = randomUUID();
    const parsed = parseTurn(
      row({ id, status: "answered", answer: answer(id, [citation(1, docA, v1)]) }),
    );
    expect(parsed.status).toBe("answered");
  });

  it("turns an answer that does not validate into a failed turn", () => {
    const parsed = parseTurn(row({ status: "answered", answer: { segments: "nope" } }));
    expect(parsed).toMatchObject({ status: "failed", invalid: true });
    expect(parseTurn(row({ status: "answered", answer: null }))).toMatchObject({
      status: "failed",
      invalid: true,
    });
  });

  it("turns an answer with an uncited or unverified segment into a failed turn (invariant 7)", () => {
    const id = randomUUID();
    const stored = answer(id, [citation(1, docA, v1)]);
    const uncited = { ...stored, segments: [{ text: "Hi.", citations: [], verdict: "supported" }] };
    expect(parseTurn(row({ id, status: "answered", answer: uncited }))).toMatchObject({
      status: "failed",
      invalid: true,
    });
    const connective = {
      ...stored,
      segments: [{ text: "Also,", citations: [1], verdict: "not_factual" }],
    };
    expect(parseTurn(row({ id, status: "answered", answer: connective }))).toMatchObject({
      status: "failed",
      invalid: true,
    });
  });

  it("turns an abstention that does not validate into a failed turn", () => {
    const parsed = parseTurn(row({ status: "abstained", abstention: { reason: "bored" } }));
    expect(parsed).toMatchObject({ status: "failed", invalid: true });
  });

  it("keeps a failed message failed, and treats an unknown status as invalid", () => {
    expect(parseTurn(row({ status: "failed" }))).toMatchObject({
      status: "failed",
      invalid: false,
    });
    expect(parseTurn(row({ status: "pending" }))).toMatchObject({
      status: "failed",
      invalid: true,
    });
  });
});

describe("referencedSources", () => {
  it("collects cited documents and versions and abstention documents, once each", () => {
    const m1 = randomUUID();
    const m2 = randomUUID();
    const turns = [
      parseTurn(
        row({
          id: m1,
          status: "answered",
          answer: answer(m1, [citation(1, docA, v1), citation(2, docA, v1)]),
        }),
      ),
      parseTurn(row({ id: m2, status: "abstained", abstention: abstention(m2, [docB]) })),
      parseTurn(row({ status: "failed" })),
    ];
    const refs = referencedSources(turns);
    expect(refs.documentIds.sort()).toEqual([docA, docB].sort());
    expect(refs.versionIds).toEqual([v1]);
  });
});

describe("staleMark", () => {
  it("leaves a citation of the active version unmarked", () => {
    expect(staleMark({ documentId: docA, versionId: v1 }, live)).toBeUndefined();
  });

  it("marks a replaced version with the time it was superseded", () => {
    const state: SourceState = {
      documents: new Map([[docA, { activeVersionId: v2 }]]),
      versions: new Map([[v1, { supersededAt: "2026-12-09T14:02:00.000001+00:00" }]]),
    };
    expect(staleMark({ documentId: docA, versionId: v1 }, state)).toEqual({
      reason: "replaced",
      at: "2026-12-09T14:02:00.000Z",
    });
  });

  it("marks a replaced version with no known time with a null time", () => {
    const state: SourceState = {
      documents: new Map([[docA, { activeVersionId: null }]]),
      versions: new Map(),
    };
    expect(staleMark({ documentId: docA, versionId: v1 }, state)).toEqual({
      reason: "replaced",
      at: null,
    });
  });

  it("marks a document that is being deleted or gone as deleted, before any replacement", () => {
    const state: SourceState = {
      documents: new Map(),
      versions: new Map([[v1, { supersededAt: "2026-12-09T14:02:00+00:00" }]]),
    };
    expect(staleMark({ documentId: docA, versionId: v1 }, state)).toEqual({
      reason: "deleted",
      at: null,
    });
  });
});

describe("withStaleMarks", () => {
  it("recomputes marks and drops a stale mark the stored answer carried", () => {
    const id = randomUUID();
    const stored = answer(id, [
      { ...citation(1, docA, v1), stale: { reason: "deleted", at: null } },
      citation(2, docB, v1),
    ]);
    const marked = withStaleMarks(stored, live);
    expect(marked.citations[0]).not.toHaveProperty("stale");
    expect(marked.citations[1]?.stale).toEqual({ reason: "replaced", at: null });
  });
});

describe("toTurn", () => {
  it("returns an answered turn with ids taken from the row", () => {
    const id = randomUUID();
    const stored = { ...answer(randomUUID(), [citation(1, docA, v1)]), conversationId: docB };
    const turn = toTurn(parseTurn(row({ id, status: "answered", answer: stored })), live);
    expect(Turn.parse(turn)).toEqual(turn);
    expect(turn).toMatchObject({
      id,
      status: "answered",
      abstention: null,
      createdAt: "2026-12-10T08:15:30.123Z",
    });
    expect(turn.answer?.messageId).toBe(id);
    expect(turn.answer?.conversationId).toBe(conversationId);
  });

  it("returns an abstained turn without closest passages from deleted documents", () => {
    const id = randomUUID();
    const gone = randomUUID();
    const turn = toTurn(
      parseTurn(row({ id, status: "abstained", abstention: abstention(id, [docA, gone]) })),
      live,
    );
    expect(Turn.parse(turn)).toEqual(turn);
    expect(turn.status).toBe("abstained");
    expect(turn.answer).toBeNull();
    expect(turn.abstention?.closest.map((p) => p.documentId)).toEqual([docA]);
  });

  it("returns a failed turn with nulls when the stored answer does not validate", () => {
    const id = randomUUID();
    const turn = toTurn(parseTurn(row({ id, status: "answered", answer: { bad: true } })), live);
    expect(Turn.parse(turn)).toEqual(turn);
    expect(turn).toMatchObject({ id, status: "failed", answer: null, abstention: null });
  });
});
