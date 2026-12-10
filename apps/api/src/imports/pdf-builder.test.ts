// The PDF builder is tested through our own extractor: what an import lays out must come back
// from extractPages and analyseDocument as the same text, in the same order, with headings,
// list items, paragraphs and table rows intact.
import { type DocBlock, PLAN_LIMITS } from "@sourcelens/shared";
import { describe, expect, it } from "vitest";
import { analyseDocument, extractPages } from "../ingest/index.js";
import type { ChunkDraft, ParsedPage } from "../ingest/types.js";
import { buildPdf, MAX_PAGES, PAGE_HEIGHT, PAGE_WIDTH } from "./pdf-builder.js";
import { isWinAnsi } from "./winansi.js";

async function readBack(blocks: DocBlock[], title = "Test document", sourceLine?: string | null) {
  const built = await buildPdf({ title, sourceLine, blocks });
  const { numPages, pages } = await extractPages(built.bytes, { maxPages: 1_000 });
  const analysis = analyseDocument(pages, { title, versionNo: 1 });
  return { built, numPages, pages, chunks: analysis.chunks, coverage: analysis.coverage };
}

const pageText = (page: ParsedPage) => page.runs.map((r) => r.str).join(" ");

/** Fails unless every needle is found in the haystack after the one before it. */
function expectInOrder(haystack: string, needles: string[]): void {
  let from = 0;
  for (const needle of needles) {
    const at = haystack.indexOf(needle, from);
    expect(at, `"${needle}" after position ${from}`).toBeGreaterThanOrEqual(0);
    from = at + needle.length;
  }
}

const allContent = (chunks: ChunkDraft[]) => chunks.map((c) => c.content).join("\n\n");

const EVERY_BLOCK: DocBlock[] = [
  { type: "heading", level: 1, text: "Introduction" },
  {
    type: "paragraph",
    text: "The first paragraph explains the scope of this report. It is long enough to wrap onto a second line because it keeps going with more words about revenue, costs and the outlook.",
  },
  { type: "paragraph", text: "A second paragraph follows, with café, naïve and 漢字 in it." },
  { type: "heading", level: 2, text: "Key points" },
  {
    type: "list",
    ordered: false,
    items: ["Revenue grew by 12% to £4.2m.", "Costs fell by 3%.", "Headcount stayed at 48."],
  },
  {
    type: "list",
    ordered: true,
    items: ["Read the document.", "Ask a question.", "Check the answer."],
  },
  { type: "quote", text: "Everything we show is checked against its source." },
  { type: "code", text: "function add(a, b) {\n\treturn a + b;\n}" },
  { type: "heading", level: 3, text: "Results by region" },
  {
    type: "table",
    rows: [
      ["Region", "Revenue", "Growth"],
      ["North", "1,200", "4%"],
      ["South", "980", "7%"],
      ["East", "1,430", "2%"],
      ["West", "610", "11%"],
    ],
  },
  { type: "paragraph", text: "The table above shows the results." },
  { type: "pagebreak" },
  { type: "heading", level: 1, text: "Appendix" },
  { type: "paragraph", text: "Last page text." },
];

describe("buildPdf", () => {
  it("lays out every block type so the extractor reads it back in order", async () => {
    const { built, numPages, pages, chunks } = await readBack(
      EVERY_BLOCK,
      "Quarterly report",
      "Word document · Imported on 10 December 2026",
    );
    expect(Buffer.from(built.bytes.subarray(0, 5)).toString("latin1")).toBe("%PDF-");
    expect(built.pageCount).toBe(2);
    expect(numPages).toBe(2);
    expect(pages[0]?.width).toBeCloseTo(PAGE_WIDTH, 0);
    expect(pages[0]?.height).toBeCloseTo(PAGE_HEIGHT, 0);
    // The two CJK characters cannot be drawn by the standard fonts.
    expect(built.replacedChars).toBe(2);

    expectInOrder(pageText(pages[0] as ParsedPage), [
      "Quarterly report",
      "Word document · Imported on 10 December 2026",
      "Introduction",
    ]);
    expect(pageText(pages[1] as ParsedPage)).toContain("Appendix");

    expectInOrder(allContent(chunks), [
      "Introduction",
      // Two paragraphs come back as two paragraphs.
      "costs and the outlook.\n\nA second paragraph follows, with café, naïve and ?? in it.",
      "Key points",
      "• Revenue grew by 12% to £4.2m.",
      "• Costs fell by 3%.",
      "• Headcount stayed at 48.",
      "1. Read the document.",
      "2. Ask a question.",
      "3. Check the answer.",
      "Everything we show is checked against its source.",
      "function add(a, b) {",
      "return a + b;",
      "Region: North; Revenue: 1,200; Growth: 4%",
      "Region: South; Revenue: 980; Growth: 7%",
      "Region: East; Revenue: 1,430; Growth: 2%",
      "Region: West; Revenue: 610; Growth: 11%",
      "The table above shows the results.",
      "Appendix",
      "Last page text.",
    ]);

    // Headings come back as headings, and the table as table rows under its heading.
    const table = chunks.find((c) => c.kind === "table_rows");
    expect(table?.headingPath).toEqual(["Introduction", "Key points", "Results by region"]);
    expect(table?.tableConfidence).toBeGreaterThanOrEqual(0.9);
    expect(chunks.find((c) => c.content.includes("Last page text."))?.pageNo).toBe(2);
    // The page footer is removed as a repeated line.
    expect(allContent(chunks)).not.toMatch(/Page \d of \d/);
  });

  it("splits a long table across pages, repeats its header and keeps every row once", async () => {
    const rows = [["Item", "Description", "Amount (EUR)", "Due"]];
    for (let i = 1; i <= 90; i++) {
      rows.push([
        `Item ${i}`,
        i % 7 === 0
          ? "A much longer description that wraps onto several lines inside its cell, so the row grows taller than the others"
          : `Short text ${i}`,
        `${1000 + i * 13}.00`,
        `2026-${String(1 + (i % 12)).padStart(2, "0")}-15`,
      ]);
    }
    const { built, pages, chunks, coverage } = await readBack([
      { type: "heading", level: 1, text: "Payment schedule" },
      { type: "table", rows },
      { type: "paragraph", text: "End of schedule." },
    ]);
    expect(built.pageCount).toBeGreaterThanOrEqual(3);
    for (const page of pages.slice(1)) {
      expect(page.runs.slice(0, 4).map((r) => r.str)).toEqual([
        "Item",
        "Description",
        "Amount (EUR)",
        "Due",
      ]);
    }
    const tableText = chunks
      .filter((c) => c.kind === "table_rows")
      .map((c) => c.content)
      .join("\n");
    for (let i = 1; i <= 90; i++) {
      const row = new RegExp(
        `Item: Item ${i}; Description: [^\\n]+; Amount \\(EUR\\): ${1000 + i * 13}\\.00; Due: `,
        "g",
      );
      expect(tableText.match(row)?.length, `row ${i}`).toBe(1);
    }
    expect(tableText).toContain(
      "Description: A much longer description that wraps onto several lines inside its cell, so the row grows taller than the others;",
    );
    expect(coverage.lowConfidenceTablePages).toEqual([]);
    expectInOrder(allContent(chunks), ["Payment schedule", "Item: Item 1;", "End of schedule."]);
  });

  it("keeps long text whole and in order across many pages", async () => {
    // Words differ in letters, not only digits: the extractor drops lines near the page edges
    // that repeat on many pages once digits are masked (running headers and page numbers).
    const letters = (n: number) => String(n).replace(/\d/g, (d) => "abcdefghij"[Number(d)] ?? "");
    const paragraphs = Array.from({ length: 60 }, (_, p) => {
      const words = Array.from({ length: 120 }, (_, w) => `w${letters(p)}x${letters(w)}`);
      return `Paragraph ${p} starts. ${words.join(" ")} Paragraph ${p} ends.`;
    });
    const { built, chunks } = await readBack(
      paragraphs.map((text) => ({ type: "paragraph", text })),
    );
    expect(built.pageCount).toBeGreaterThan(5);
    expectInOrder(
      allContent(chunks),
      paragraphs.flatMap((_, p) => [
        `Paragraph ${p} starts.`,
        `w${letters(p)}x${letters(60)} `,
        `w${letters(p)}x${letters(119)} Paragraph ${p} ends.`,
      ]),
    );
  });

  it("draws every character the standard fonts have, in body, heading, code and table", async () => {
    let all = "";
    for (let cp = 0x20; cp <= 0x2200; cp++) if (isWinAnsi(cp)) all += String.fromCodePoint(cp);
    const built = await buildPdf({
      title: all.slice(0, 150),
      sourceLine: all,
      blocks: [
        { type: "heading", level: 2, text: all.slice(0, 400) },
        { type: "paragraph", text: all },
        { type: "list", ordered: false, items: [all] },
        { type: "quote", text: all },
        { type: "code", text: all },
        { type: "table", rows: [[all.slice(0, 100), all.slice(100)]] },
      ],
    });
    expect(built.replacedChars).toBe(0);
    expect(built.pageCount).toBeGreaterThanOrEqual(1);
  });

  it("counts every character it cannot draw, wherever it is", async () => {
    const built = await buildPdf({
      title: "Notes 😀",
      sourceLine: null,
      blocks: [
        { type: "paragraph", text: "Привет" },
        { type: "list", ordered: true, items: ["漢字"] },
        { type: "table", rows: [["Ω", "ok"]] },
      ],
    });
    expect(built.replacedChars).toBe(1 + 6 + 2 + 1);
  });

  it("skips blocks left empty and a page break with nothing before it", async () => {
    const zeroWidth = String.fromCodePoint(0x200b);
    const { built, chunks } = await readBack([
      { type: "pagebreak" },
      { type: "paragraph", text: zeroWidth },
      { type: "list", ordered: false, items: [zeroWidth] },
      { type: "table", rows: [[zeroWidth, " "]] },
      { type: "pagebreak" },
      { type: "paragraph", text: "Only this." },
      { type: "pagebreak" },
    ]);
    expect(built.pageCount).toBe(1);
    expect(allContent(chunks)).toContain("Only this.");
  });

  it("keeps a heading on the page of the table that follows it", async () => {
    // Text of growing length pushes the heading across the end of page 1 at some point.
    for (let lines = 20; lines <= 64; lines += 2) {
      const filler = Array.from({ length: lines }, (_, i) => ({
        type: "paragraph" as const,
        text: `Filler line ${i}.`,
      }));
      const built = await buildPdf({
        title: "Keep",
        blocks: [
          ...filler,
          { type: "heading", level: 2, text: "Prices" },
          {
            type: "table",
            rows: [
              ["Plan", "Price"],
              ["Basic", "10"],
              ["Pro", "20"],
            ],
          },
        ],
      });
      const { pages } = await extractPages(built.bytes, { maxPages: 10 });
      const headingPage = pages.findIndex((p) => p.runs.some((r) => r.str === "Prices"));
      const tablePage = pages.findIndex((p) => p.runs.some((r) => r.str === "Plan"));
      expect(headingPage, `${lines} lines of filler`).toBe(tablePage);
    }
  });

  it("splits a row taller than a page across pages", async () => {
    const built = await buildPdf({
      title: "Tall",
      blocks: [
        {
          type: "table",
          rows: [
            ["Clause", "Text"],
            ["1", "word ".repeat(4_000).trim()],
            ["2", "The end."],
          ],
        },
      ],
    });
    expect(built.pageCount).toBeGreaterThan(2);
    const { pages } = await extractPages(built.bytes, { maxPages: 100 });
    expect(pages.map(pageText).join(" ")).toContain("The end.");
  });

  it("turns a table too wide for the page into a list of records", async () => {
    const header = Array.from({ length: 30 }, (_, c) => `Column ${c}`);
    const rows = [header];
    for (let r = 1; r <= 4; r++) rows.push(header.map((_, c) => `value ${r}.${c}`));
    const { chunks } = await readBack([{ type: "table", rows }]);
    const text = allContent(chunks);
    expect(chunks.some((c) => c.kind === "table_rows")).toBe(false);
    expectInOrder(text, [
      "• Column 0: value 1.0; Column 1: value 1.1;",
      "Column 29: value 1.29",
      "• Column 0: value 4.0;",
      "Column 29: value 4.29",
    ]);
  });

  it("keeps a table whose columns fit, even with many of them", async () => {
    const months = ["Region", ...Array.from({ length: 12 }, (_, m) => `M${m + 1}`)];
    const rows = [months];
    for (const region of ["North", "South", "East", "West"]) {
      rows.push([region, ...Array.from({ length: 12 }, (_, m) => `${(m + 1) * 101}.5`)]);
    }
    const { chunks } = await readBack([{ type: "table", rows }]);
    const table = chunks.find((c) => c.kind === "table_rows");
    expect(table?.content).toContain("Region: North; M1: 101.5; M2: 202.5;");
  });

  it("stops at the most pages any plan accepts", async () => {
    const code = Array.from({ length: 2_000 }, (_, i) => `line ${i}`).join("\n");
    const started = Date.now();
    await expect(
      buildPdf({
        title: "Too long",
        blocks: Array.from({ length: 70 }, () => ({ type: "code" as const, text: code })),
      }),
    ).rejects.toMatchObject({ code: "too_large" });
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(MAX_PAGES).toBe(PLAN_LIMITS.user.maxPages);
  });

  it("lays out the largest import in a few seconds", async () => {
    const words = "alpha beta gamma delta epsilon zeta eta theta iota kappa".split(" ");
    const text = Array.from({ length: 100 }, (_, i) => words[i % words.length]).join(" ");
    const blocks: DocBlock[] = [];
    let chars = 0;
    while (chars < 1_490_000) {
      blocks.push({ type: "paragraph", text });
      chars += text.length;
    }
    const started = Date.now();
    const built = await buildPdf({ title: "Long", blocks });
    expect(Date.now() - started).toBeLessThan(15_000);
    expect(built.pageCount).toBeGreaterThan(300);
    expect(built.pageCount).toBeLessThan(500);
  });
});
