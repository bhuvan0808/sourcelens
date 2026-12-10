import { describe, expect, it } from "vitest";
import {
  CONVERSATION_TITLE_MAX,
  conversationTitle,
  sourcesOf,
  stampResult,
  type TurnResult,
} from "./answers.js";

const DOC = "11111111-1111-4111-8111-111111111111";
const VER = "22222222-2222-4222-8222-222222222222";
const CHUNK_A = "33333333-3333-4333-8333-333333333333";
const CHUNK_B = "44444444-4444-4444-8444-444444444444";
const MSG = "55555555-5555-4555-8555-555555555555";
const CONV = "66666666-6666-4666-8666-666666666666";

function citation(n: number, chunkId: string) {
  return {
    n,
    documentId: DOC,
    versionId: VER,
    versionNo: 1,
    documentTitle: "Doc",
    chunkId,
    page: 1,
    quote: "Widget costs 10 EUR",
    start: 0,
    end: 19,
    matchKind: "exact" as const,
    rects: [],
  };
}

const answered: TurnResult = {
  status: "answered",
  answer: {
    segments: [{ text: "A widget costs 10 EUR.", citations: [1, 2], verdict: "supported" }],
    citations: [citation(1, CHUNK_A), citation(2, CHUNK_B), citation(3, CHUNK_A)],
    removedCount: 0,
    notices: [],
    provenance: {
      writer: { provider: "openrouter", model: "w" },
      judge: { provider: "openrouter", model: "j" },
      tier: "primary",
      privacy: "zdr",
    },
  },
};

describe("sourcesOf", () => {
  it("lists each cited passage once", () => {
    expect(sourcesOf(answered)).toEqual([
      { documentId: DOC, versionId: VER, chunkId: CHUNK_A },
      { documentId: DOC, versionId: VER, chunkId: CHUNK_B },
    ]);
  });

  it("includes the closest passages of an abstention, without a chunk", () => {
    const passage = {
      documentId: DOC,
      versionId: VER,
      documentTitle: "Doc",
      page: 2,
      excerpt: "x",
      rects: [],
    };
    const result: TurnResult = {
      status: "abstained",
      abstention: {
        reason: "not_found",
        message: "m",
        closest: [passage, { ...passage, page: 3 }],
      },
    };
    expect(sourcesOf(result)).toEqual([{ documentId: DOC, versionId: VER, chunkId: null }]);
  });

  it("has no sources for a failed turn", () => {
    expect(sourcesOf({ status: "failed" })).toEqual([]);
  });
});

describe("conversationTitle", () => {
  it("uses the first line of the question", () => {
    expect(conversationTitle("  What is the notice period?\nAnd more  ")).toBe(
      "What is the notice period?",
    );
  });

  it("cuts long questions to the limit", () => {
    const title = conversationTitle("a".repeat(500));
    expect(title.length).toBe(CONVERSATION_TITLE_MAX);
    expect(title.endsWith("…")).toBe(true);
  });

  it("never returns an empty title", () => {
    expect(conversationTitle("   ")).toBe("Untitled conversation");
  });
});

describe("stampResult", () => {
  it("stamps the ids and validates the answer", () => {
    const { answer, abstention } = stampResult(answered, { messageId: MSG, conversationId: CONV });
    expect(abstention).toBeNull();
    expect(answer?.messageId).toBe(MSG);
    expect(answer?.conversationId).toBe(CONV);
  });

  it("rejects an answer with an uncited segment (invariant 7)", () => {
    if (answered.status !== "answered") throw new Error("fixture");
    const bad: TurnResult = {
      status: "answered",
      answer: {
        ...answered.answer,
        segments: [
          { text: "Unsupported.", citations: [] as unknown as [number], verdict: "supported" },
        ],
      },
    };
    expect(() => stampResult(bad, { messageId: MSG, conversationId: CONV })).toThrow();
  });

  it("returns nothing for a failed turn", () => {
    expect(stampResult({ status: "failed" }, { messageId: MSG, conversationId: CONV })).toEqual({
      answer: null,
      abstention: null,
    });
  });
});
