import { describe, expect, it } from "vitest";
import type { Passage } from "../answer/types.js";
import {
  pageNumbers,
  passageCost,
  rankCandidates,
  selectEvidence,
  spreadIndexes,
  spreadWithin,
} from "./passages.js";

function passage(ordinal: number, chars = 400, score = 0): Passage {
  const content = `Passage ${ordinal} `.padEnd(chars, "x");
  return {
    chunkId: `00000000-0000-4000-8000-${String(ordinal).padStart(12, "0")}`,
    documentId: "22222222-2222-4222-8222-222222222222",
    versionId: "33333333-3333-4333-8333-333333333333",
    versionNo: 1,
    documentTitle: "Handbook",
    kind: "prose",
    content,
    context: `Handbook (v1) > Part > p. ${ordinal + 1}`,
    headingPath: ["Part"],
    pageNo: ordinal + 1,
    pageEnd: ordinal + 1,
    ordinal,
    layout: [],
    tokenCount: Math.ceil(chars / 4),
    tableConfidence: null,
    score,
  };
}

describe("spreadIndexes", () => {
  it("returns every index when k covers n", () => {
    expect(spreadIndexes(4, 4)).toEqual([0, 1, 2, 3]);
    expect(spreadIndexes(3, 10)).toEqual([0, 1, 2]);
  });

  it("spreads k picks over the whole range, ascending and distinct", () => {
    const picks = spreadIndexes(100, 5);
    expect(picks).toEqual([10, 30, 50, 70, 90]);
    expect(spreadIndexes(1000, 40).at(-1)).toBeGreaterThan(950);
    expect(spreadIndexes(0, 5)).toEqual([]);
    expect(spreadIndexes(5, 0)).toEqual([]);
  });
});

describe("spreadWithin", () => {
  const doc = Array.from({ length: 60 }, (_, i) => passage(i));

  it("keeps every passage when they all fit", () => {
    const few = doc.slice(0, 3);
    expect(spreadWithin(few, 10_000)).toEqual(few);
  });

  it("covers the end of the document as well as the start, within the budget", () => {
    const budget = 1_500;
    const picked = spreadWithin(doc, budget);
    const cost = picked.reduce((s, p) => s + passageCost(p), 0);
    expect(cost).toBeLessThanOrEqual(budget);
    expect(picked.length).toBeGreaterThan(5);
    const ordinals = picked.map((p) => p.ordinal);
    expect(ordinals).toEqual([...ordinals].sort((a, b) => a - b));
    expect(Math.min(...ordinals)).toBeLessThan(10);
    expect(Math.max(...ordinals)).toBeGreaterThan(50);
  });

  it("fits a smaller budget (a shrink retry, Groq's 3.5 characters a token)", () => {
    const picked = spreadWithin(doc, 600, 3.5);
    const cost = picked.reduce((s, p) => s + passageCost(p, 3.5), 0);
    expect(cost).toBeLessThanOrEqual(600);
    expect(picked.length).toBeGreaterThan(0);
  });

  it("returns nothing when no single passage fits", () => {
    expect(spreadWithin(doc, 10)).toEqual([]);
  });
});

describe("search selection", () => {
  it("merges scores by chunk and ranks best first", () => {
    const a = passage(1, 100, 0.2);
    const b = passage(2, 100, 0.5);
    const ranked = rankCandidates([a, b, { ...a, score: 0.4 }]);
    expect(ranked.map((p) => p.ordinal)).toEqual([1, 2]);
    expect(ranked[0]?.score).toBeCloseTo(0.6);
  });

  it("keeps rank order within the token budget and the passage cap", () => {
    const ranked = [passage(5, 400), passage(1, 4_000), passage(9, 400), passage(3, 400)];
    const picked = selectEvidence(ranked, 350, 2);
    expect(picked.map((p) => p.ordinal)).toEqual([5, 9]);
  });

  it("lists distinct pages in order", () => {
    expect(pageNumbers([passage(4), passage(1), passage(4)])).toEqual([2, 5]);
  });
});
