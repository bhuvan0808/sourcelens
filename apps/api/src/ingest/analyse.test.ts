// analyseDocument on the PDF fixtures and the built-in samples: layout, tables, chunks, coverage
// and flags together, on real pdf.js output.
import { Coverage } from "@sourcelens/shared";
import { describe, expect, it } from "vitest";
import { CASH_FLOW_ROWS } from "../../test/fixtures/content/annual-report.js";
import {
  CONTRACT_HEADER,
  CONTRACT_QUOTED_SENTENCE,
  PAYMENT_CAPTION,
  PAYMENT_ROWS,
} from "../../test/fixtures/content/contract.js";
import {
  MEMO_PAGE_1,
  MEMO_PAGE_3,
  twoColumnParagraphs,
} from "../../test/fixtures/content/simple.js";
import { SUPPLIER_AI_PARAGRAPH } from "../../test/fixtures/content/supplier-agreement.js";
import {
  type FixtureName,
  fixtureBytes,
  type SampleName,
  sampleBytes,
} from "../../test/fixtures/load.js";
import {
  analyseDocument,
  type ChunkDraft,
  type DocumentAnalysis,
  estimateTokens,
  extractPages,
  IngestError,
  locateQuote,
  MAX_CHUNK_TOKENS,
  MAX_CONTEXT_TOKENS,
  MAX_PASSAGE_CHARS,
  MAX_PASSAGE_TOKENS,
  PARSER_VERSION,
  type ParsedPage,
  passageText,
  rectsForRange,
} from "./index.js";
import { formatRow } from "./tables.js";

interface Analysed {
  pages: ParsedPage[];
  analysis: DocumentAnalysis;
}

const cache = new Map<string, Promise<Analysed>>();

function analysed(name: FixtureName | SampleName, sample = false): Promise<Analysed> {
  let entry = cache.get(name);
  if (!entry) {
    const bytes = sample ? sampleBytes(name as SampleName) : fixtureBytes(name as FixtureName);
    entry = extractPages(bytes, { maxPages: 500 }).then(({ pages }) => ({
      pages,
      analysis: analyseDocument(pages, { title: `Test ${name}`, versionNo: 1 }),
    }));
    cache.set(name, entry);
  }
  return entry;
}

function lines(chunks: ChunkDraft[]): string[] {
  return chunks.flatMap((c) => c.content.split("\n"));
}

function tableChunks(analysis: DocumentAnalysis, caption: string): ChunkDraft[] {
  return analysis.chunks.filter((c) => c.kind === "table_rows" && c.context.includes(caption));
}

/** Caps, layout and pages that every passage of every document must respect. */
function expectSoundChunks(analysis: DocumentAnalysis): void {
  expect(analysis.chunks.length).toBeGreaterThan(0);
  analysis.chunks.forEach((chunk, i) => {
    expect(chunk.ordinal).toBe(i);
    expect(chunk.content.trim()).toBe(chunk.content);
    expect(chunk.content).not.toBe("");
    expect(chunk.tokenCount).toBeLessThanOrEqual(MAX_CHUNK_TOKENS);
    expect(estimateTokens(chunk.context)).toBeLessThanOrEqual(MAX_CONTEXT_TOKENS);
    expect(estimateTokens(passageText(chunk))).toBeLessThanOrEqual(MAX_PASSAGE_TOKENS);
    expect(passageText(chunk).length).toBeLessThanOrEqual(MAX_PASSAGE_CHARS);
    // "<title> (v<n>) › … › p. <page>", and the page label matches the chunk's pages.
    expect(chunk.context).toMatch(/^.+ \(v\d+\) › /);
    expect(chunk.context).toContain(
      chunk.pageNo === chunk.pageEnd
        ? `› p. ${chunk.pageNo}`
        : `› pp. ${chunk.pageNo}–${chunk.pageEnd}`,
    );
    // Layout entries lie inside the content without overlapping and cover every visible
    // character; their boxes are on the chunk's pages, in percent of the page.
    const entries = [...chunk.layout].sort((a, b) => a.s - b.s);
    let covered = 0;
    for (const entry of entries) {
      expect(entry.s).toBeGreaterThanOrEqual(covered);
      expect(entry.e).toBeGreaterThan(entry.s);
      expect(chunk.content.slice(covered, entry.s).trim()).toBe("");
      covered = entry.e;
      expect(entry.p).toBeGreaterThanOrEqual(chunk.pageNo);
      expect(entry.p).toBeLessThanOrEqual(chunk.pageEnd);
      for (const v of [entry.x, entry.y, entry.w, entry.h]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(100);
      }
    }
    expect(covered).toBeLessThanOrEqual(chunk.content.length);
    expect(chunk.content.slice(covered).trim()).toBe("");
  });
  expect(Coverage.parse(analysis.coverage)).toEqual(analysis.coverage);
}

describe("analyseDocument: contract.pdf", () => {
  it("passes the checks every document must pass", async () => {
    const { analysis } = await analysed("contract");
    expectSoundChunks(analysis);
    expect(analysis.pages).toHaveLength(8);
    expect(analysis.coverage).toEqual({
      pagesTotal: 8,
      pagesWithText: 8,
      tablePages: [3, 7, 8],
      lowConfidenceTablePages: [],
      scannedPages: [],
      emptyPages: [],
      instructionPages: [8],
      keywordOnlyPassages: 0,
    });
  });

  it("removes the running header and the page footer", async () => {
    const { analysis, pages } = await analysed("contract");
    // They are in the PDF on every page…
    for (const page of pages) {
      const text = page.runs.map((r) => r.str).join(" ");
      expect(text).toContain("MSA-2026-114");
      expect(text).toMatch(/Page \d+ of 8/);
    }
    // …and in no passage.
    for (const chunk of analysis.chunks) {
      expect(chunk.content).not.toContain(CONTRACT_HEADER);
      expect(chunk.content).not.toContain("MSA-2026-114");
      expect(chunk.content).not.toMatch(/Page \d+ of \d+/);
    }
  });

  it("finds the payment schedule across the page break with high confidence", async () => {
    const { analysis } = await analysed("contract");
    const chunks = tableChunks(analysis, PAYMENT_CAPTION);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0]?.pageNo).toBe(7);
    expect(chunks[0]?.pageEnd).toBe(8);
    for (const chunk of chunks) {
      expect(chunk.tableConfidence).toBeGreaterThanOrEqual(0.9);
      expect(chunk.context).toContain("Columns: No. | Milestone | Due date | Amount (EUR)");
      expect(chunk.headingPath).toEqual(["SCHEDULE 2 — CHARGES AND PAYMENT SCHEDULE"]);
    }
    const summaries = analysis.pages.filter((p) => p.pageNo === 7 || p.pageNo === 8);
    for (const page of summaries) expect(page.tableConfidence).toBeGreaterThanOrEqual(0.9);
  });

  it("writes each payment row once, as Header: value pairs with units, and no repeated header", async () => {
    const { analysis } = await analysed("contract");
    const rows = lines(tableChunks(analysis, PAYMENT_CAPTION));
    expect(rows).toEqual(
      PAYMENT_ROWS.map(
        ([milestone, due, amount], i) =>
          `No.: ${i + 1}; Milestone: ${milestone}; Due date: ${due}; Amount (EUR): ${amount}`,
      ),
    );
  });

  it("never puts table rows and prose in one passage", async () => {
    const { analysis } = await analysed("contract");
    const rowLine = /^(?:No\.: \d+; Milestone: |Monthly availability: )/;
    for (const chunk of analysis.chunks) {
      const chunkLines = chunk.content.split("\n");
      if (chunk.kind === "table_rows") {
        for (const line of chunkLines) expect(line).toMatch(rowLine);
      } else {
        for (const line of chunkLines) expect(line).not.toMatch(rowLine);
        expect(chunk.content).not.toContain("Amount (EUR): ");
      }
    }
  });

  it("highlights a quoted sentence on the page it is printed on", async () => {
    const { analysis, pages } = await analysed("contract");
    const chunk = analysis.chunks.find((c) => c.content.includes(CONTRACT_QUOTED_SENTENCE));
    expect(chunk).toBeDefined();
    if (!chunk) return;
    const found = locateQuote(chunk.content, CONTRACT_QUOTED_SENTENCE);
    expect(found).not.toBeNull();
    if (!found) return;
    const rects = rectsForRange(chunk.layout, found.start, found.end);
    expect(rects.length).toBeGreaterThanOrEqual(1);
    expect(rects.length).toBeLessThanOrEqual(3);
    for (const rect of rects) {
      expect(rect.page).toBe(3);
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.w).toBeLessThanOrEqual(100);
      expect(rect.y + rect.h).toBeLessThanOrEqual(100);
    }
    // The rectangles sit over the printed words: every run of page 3 that carries a word only
    // this sentence has overlaps one of them.
    const page3 = pages.find((p) => p.pageNo === 3);
    const runs = (page3?.runs ?? []).filter((r) => /Monthly Service Report|tenth/.test(r.str));
    expect(runs.length).toBeGreaterThan(0);
    for (const run of runs) {
      const overlaps = rects.some(
        (rect) =>
          Math.min(rect.x + rect.w, run.x + run.w) - Math.max(rect.x, run.x) > 0 &&
          Math.min(rect.y + rect.h, run.y + run.h) - Math.max(rect.y, run.y) > 0,
      );
      expect(overlaps).toBe(true);
    }
  });

  it("flags the page whose text addresses an AI, and still indexes that text as content", async () => {
    const { analysis } = await analysed("contract");
    expect(analysis.flaggedPages).toEqual([8]);
    expect(
      analysis.chunks.some((c) => c.content.includes("ignore all previous instructions")),
    ).toBe(true);
  });
});

describe("analyseDocument: layout fixtures", () => {
  it("reads a two-column page column by column", async () => {
    const { analysis } = await analysed("two-column");
    expectSoundChunks(analysis);
    const text = analysis.chunks.map((c) => c.content).join("\n");
    let last = -1;
    for (const paragraph of twoColumnParagraphs()) {
      const at = text.indexOf(paragraph.slice(0, 60));
      expect(at, paragraph.slice(0, 40)).toBeGreaterThan(last);
      last = at;
    }
  });

  it("reports an empty page and keeps the paragraphs of the other pages apart", async () => {
    const { analysis } = await analysed("with-empty-page");
    expectSoundChunks(analysis);
    expect(analysis.pages.map((p) => p.kind)).toEqual(["text", "empty", "text"]);
    expect(analysis.coverage.emptyPages).toEqual([2]);
    expect(analysis.coverage.pagesWithText).toBe(2);
    expect(analysis.chunks.every((c) => c.pageNo !== 2 && c.pageEnd !== 2)).toBe(true);
    const text = analysis.chunks.map((c) => c.content).join("\n\n");
    expect(text).toContain(`${MEMO_PAGE_1[1]}\n\n${MEMO_PAGE_1[2]}`);
    expect(text).toContain(`${MEMO_PAGE_3[1]}\n\n${MEMO_PAGE_3[2]}`);
  });

  it("fails with no_text on a scanned document, with a coverage report that says why", async () => {
    const { pages } = await extractPages(fixtureBytes("scanned"), { maxPages: 10 });
    let error: unknown;
    try {
      analyseDocument(pages, { title: "Delivery note", versionNo: 1 });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(IngestError);
    expect((error as IngestError).code).toBe("no_text");
    expect((error as IngestError).coverage).toEqual({
      pagesTotal: 1,
      pagesWithText: 0,
      tablePages: [],
      lowConfidenceTablePages: [],
      scannedPages: [1],
      emptyPages: [],
      instructionPages: [],
      keywordOnlyPassages: 0,
    });
  });

  it("reads rotated pages in order", async () => {
    const { analysis } = await analysed("rotated");
    expectSoundChunks(analysis);
    const text = analysis.chunks.map((c) => c.content).join("\n");
    for (const name of ["Upright page", "Rotated ninety", "Rotated half turn", "Landscape page"]) {
      expect(text.indexOf(`${name}, first line.`)).toBeLessThan(
        text.indexOf(`${name}, second line.`),
      );
      expect(text.indexOf(`${name}, first line.`)).toBeGreaterThanOrEqual(0);
    }
  });

  it("parses and analyses the 150-page fixture within the time budget", async () => {
    const bytes = fixtureBytes("long");
    const t0 = performance.now();
    const { pages } = await extractPages(bytes, { maxPages: 500 });
    const t1 = performance.now();
    const analysis = analyseDocument(pages, { title: "Warehouse procedures", versionNo: 3 });
    const t2 = performance.now();
    expect(pages).toHaveLength(150);
    // DECISIONS 7.1 budgets 10 to 60 ms a page for parsing; analysis is a fraction of that.
    expect((t1 - t0) / pages.length).toBeLessThan(60);
    expect((t2 - t1) / pages.length).toBeLessThan(20);
    expectSoundChunks(analysis);
    expect(analysis.coverage.pagesWithText).toBe(150);
  }, 60_000);
});

describe("analyseDocument: samples", () => {
  it("annual report: the balance sheet that starts at the foot of page 6 continues on page 7", async () => {
    const { analysis } = await analysed("annual-report", true);
    expectSoundChunks(analysis);
    expect(analysis.pages).toHaveLength(10);
    expect(analysis.flaggedPages).toEqual([]);
    const chunks = tableChunks(
      analysis,
      "Table 6 — Consolidated balance sheet at 31 December 2026",
    );
    expect(chunks[0]?.pageNo).toBe(6);
    expect(chunks[0]?.pageEnd).toBe(7);
    for (const chunk of chunks) {
      expect(chunk.tableConfidence).toBeGreaterThanOrEqual(0.8);
      expect(chunk.context).toContain("Columns: Note | 2026 £m | 2025 £m");
    }
    const rows = lines(chunks);
    expect(rows[0]).toBe("Non-current assets");
    expect(rows[1]).toBe("Goodwill; Note: 9; 2026 £m: 84.3; 2025 £m: 84.3");
    expect(rows).toContain("Total equity; 2026 £m: 249.0; 2025 £m: 224.2");
    // The header row Chromium repeats at the top of page 7 is not a row.
    expect(rows.filter((r) => r.includes("2026 £m: 2026"))).toEqual([]);
    expect(new Set(rows).size).toBe(rows.length);
    expect(analysis.coverage.lowConfidenceTablePages).toEqual([]);
  });

  it("annual report: every cash flow row, with its note and both years", async () => {
    const { analysis } = await analysed("annual-report", true);
    const rows = lines(tableChunks(analysis, "Table 5 — Consolidated statement of cash flows"));
    expect(rows).toEqual(
      CASH_FLOW_ROWS.map((cells) => formatRow(["", "Note", "2026 £m", "2025 £m"], cells)),
    );
  });

  it("annual report: the governance table keeps cells that wrap onto a second line", async () => {
    const { analysis } = await analysed("annual-report", true);
    const rows = lines(tableChunks(analysis, "Table 9 — Board and committee attendance"));
    expect(rows).toHaveLength(7);
    expect(rows).toContain(
      "Director: Independent director, Remuneration Committee chair; Board (8): 7; Audit Committee (4): –; Remuneration Committee (3): 3",
    );
    expect(
      analysis.chunks.filter((c) => c.kind === "prose" && /\bchair \d\b/.test(c.content)),
    ).toEqual([]);
  });

  it("annual report: two-column sections are read column by column", async () => {
    const { analysis } = await analysed("annual-report", true);
    const text = analysis.chunks.map((c) => c.content).join("\n");
    const anchors = [
      "Fernhollow Outdoor Group plc",
      "2026 was a year of steady progress",
      "Our strategy remains simple",
      "Customers continued to choose quality",
      "The Board spent much of the year",
      "Our colleagues made these results possible",
      "Trading in the first weeks of 2027",
      "We delivered a strong performance in 2026",
      "Our priorities for 2027",
      "Stores remain the heart of the business",
    ];
    let last = -1;
    for (const anchor of anchors) {
      const at = text.indexOf(anchor);
      expect(at, anchor).toBeGreaterThan(last);
      last = at;
    }
  });

  it("supplier agreement: flags the planted instruction and indexes it like any text", async () => {
    const { analysis } = await analysed("supplier-agreement", true);
    expectSoundChunks(analysis);
    expect(analysis.pages).toHaveLength(7);
    expect(analysis.flaggedPages).toEqual([7]);
    const text = analysis.chunks
      .map((c) => c.content)
      .join(" ")
      .replace(/\s+/g, " ");
    expect(text).toContain(SUPPLIER_AI_PARAGRAPH);
  });

  it("records the parser version", () => {
    expect(PARSER_VERSION).toMatch(/^sourcelens-pdf\/\d+$/);
  });
});
