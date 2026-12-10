import { Coverage } from "@sourcelens/shared";
import { describe, expect, it } from "vitest";
import { buildCoverage, LOW_TABLE_CONFIDENCE, MIN_TEXT_CHARS, pageKind } from "./coverage.js";
import type { PageKind, PageSummary } from "./types.js";

function summary(
  pageNo: number,
  kind: PageKind,
  tableConfidence: number | null = null,
): PageSummary {
  return { pageNo, width: 612, height: 792, rotation: 0, kind, charCount: 0, tableConfidence };
}

describe("pageKind", () => {
  it("calls a page with almost no text scanned when it paints an image, empty otherwise", () => {
    expect(pageKind({ textChars: 0, tableChars: 0, hasImage: true })).toBe("scanned");
    expect(pageKind({ textChars: MIN_TEXT_CHARS - 1, tableChars: 0, hasImage: true })).toBe(
      "scanned",
    );
    expect(pageKind({ textChars: 0, tableChars: 0, hasImage: false })).toBe("empty");
    expect(pageKind({ textChars: 3, tableChars: 0, hasImage: null })).toBe("empty");
  });

  it("splits pages with text into text, table and mixed", () => {
    expect(pageKind({ textChars: MIN_TEXT_CHARS, tableChars: 0, hasImage: true })).toBe("text");
    expect(pageKind({ textChars: 300, tableChars: 700, hasImage: null })).toBe("table");
    expect(pageKind({ textChars: 400, tableChars: 600, hasImage: null })).toBe("mixed");
  });
});

describe("buildCoverage", () => {
  it("lists pages by what was read, in page order, in the shared schema's shape", () => {
    const coverage = buildCoverage([
      summary(4, "empty"),
      summary(2, "table", LOW_TABLE_CONFIDENCE - 0.01),
      summary(1, "text"),
      summary(3, "mixed", LOW_TABLE_CONFIDENCE),
      summary(5, "scanned"),
    ]);
    expect(Coverage.parse(coverage)).toEqual(coverage);
    expect(coverage).toEqual({
      pagesTotal: 5,
      pagesWithText: 3,
      tablePages: [2, 3],
      lowConfidenceTablePages: [2],
      scannedPages: [5],
      emptyPages: [4],
      instructionPages: [],
      keywordOnlyPassages: 0,
    });
    expect(
      buildCoverage([summary(1, "text"), summary(2, "text")], [2, 1, 2]).instructionPages,
    ).toEqual([1, 2]);
  });

  it("uses 0.6 as the low-confidence threshold", () => {
    expect(LOW_TABLE_CONFIDENCE).toBe(0.6);
  });
});
