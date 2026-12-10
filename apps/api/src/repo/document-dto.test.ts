import { Brief, Coverage, IngestProgress } from "@sourcelens/shared";
import { describe, expect, it } from "vitest";
import { toBrief, toCoverage, toIngestProgress } from "./document-dto.js";

const coverage = {
  pagesTotal: 3,
  pagesWithText: 3,
  tablePages: [2],
  lowConfidenceTablePages: [],
  scannedPages: [],
  emptyPages: [],
  instructionPages: [3],
  keywordOnlyPassages: 4,
};

describe("toIngestProgress", () => {
  it("reads the wait fields and normalises the time", () => {
    const p = toIngestProgress({
      stage: "embed",
      pagesDone: 10,
      pagesTotal: 10,
      waitingUntil: "2026-12-11T00:00:00+00:00",
      waitReason: "embedding_quota",
    });
    expect(IngestProgress.parse(p)).toEqual(p);
    expect(p).toMatchObject({
      waitingUntil: "2026-12-11T00:00:00.000Z",
      waitReason: "embedding_quota",
    });
  });

  it("reads a progress row without wait fields as not waiting", () => {
    expect(toIngestProgress({ stage: "parse", pagesDone: 2, pagesTotal: null })).toEqual({
      stage: "parse",
      pagesDone: 2,
      pagesTotal: null,
      waitingUntil: null,
      waitReason: null,
    });
  });

  it("returns null for anything that is not a progress object", () => {
    expect(toIngestProgress(null)).toBeNull();
    expect(toIngestProgress([])).toBeNull();
    expect(toIngestProgress({ stage: "dance", pagesDone: 1, pagesTotal: 1 })).toBeNull();
    expect(
      toIngestProgress({ stage: "embed", pagesDone: 1, pagesTotal: 1, waitReason: "nap" }),
    ).toBeNull();
  });
});

describe("toCoverage", () => {
  it("reads the instruction pages and keyword-only passages", () => {
    const c = toCoverage(coverage);
    expect(Coverage.parse(c)).toEqual(c);
    expect(c).toEqual(coverage);
  });

  it("counts keyword-only passages as 0 before the embed step adds them", () => {
    const { keywordOnlyPassages: _k, ...beforeEmbed } = coverage;
    expect(toCoverage(beforeEmbed)?.keywordOnlyPassages).toBe(0);
  });

  it("does not show a report that was never checked for instructions to an AI", () => {
    const { instructionPages: _i, ...unchecked } = coverage;
    expect(toCoverage(unchecked)).toBeNull();
  });
});

describe("toBrief", () => {
  const provenance = {
    writer: { provider: "openrouter", model: "w" },
    judge: { provider: "openrouter", model: "j" },
    tier: "primary",
    privacy: "zdr",
  };

  it("takes the writer and judge provenance from the content", () => {
    const b = toBrief({
      status: "ready",
      content: { summary: [], keyFacts: [], suggestedQuestions: ["Q?"], flags: [], provenance },
      provider: "openrouter",
      model: "w",
    });
    expect(Brief.parse(b)).toEqual(b);
    expect(b?.provenance).toEqual(provenance);
  });

  it("has a null provenance while pending or when the content does not carry a valid one", () => {
    const pending = toBrief({ status: "pending", content: {}, provider: null, model: null });
    expect(Brief.parse(pending)).toEqual(pending);
    expect(pending?.provenance).toBeNull();
    const writerOnly = toBrief({
      status: "ready",
      content: { provenance: { writer: provenance.writer } },
      provider: "openrouter",
      model: "w",
    });
    expect(writerOnly?.provenance).toBeNull();
  });
});
