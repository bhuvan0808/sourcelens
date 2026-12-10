// Layout on synthetic pages: runs placed by hand, so each rule is tested on its own.
import { describe, expect, it } from "vitest";
import { analyseDocument } from "./index.js";
import { detectRepeatedLines, pageLines } from "./layout.js";
import type { ParsedPage, TextRun } from "./types.js";

const W = 612;
const H = 792;

interface Spec {
  text: string;
  /** Left edge and top, in points. */
  x: number;
  top: number;
  size?: number;
  font?: string;
}

const pct = (value: number, total: number) => (value / total) * 100;

/** One run per spec; glyphs are taken to be half an em wide. */
function page(pageNo: number, specs: Spec[]): ParsedPage {
  const runs: TextRun[] = specs.map((spec) => {
    const size = spec.size ?? 10;
    return {
      str: spec.text,
      x: pct(spec.x, W),
      y: pct(spec.top, H),
      w: pct(spec.text.length * 0.5 * size, W),
      h: pct(size, H),
      bx: pct(spec.x, W),
      by: pct(spec.top + 0.8 * size, H),
      size,
      font: spec.font ?? "body",
      dir: 0,
      eol: true,
    };
  });
  const charCount = specs.reduce((n, s) => n + s.text.replace(/\s/g, "").length, 0);
  return { pageNo, width: W, height: H, rotation: 0, runs, charCount, hasImage: null };
}

/** Lines of running text from `top`, 14 pt apart. */
function prose(lines: string[], top: number): Spec[] {
  return lines.map((text, i) => ({ text, x: 72, top: top + i * 14 }));
}

/** A table row: one run per cell, at the columns' left edges. */
function cells(values: string[], top: number, font = "body"): Spec[] {
  const columns = [72, 360, 460];
  return values.flatMap((text, j) => (text ? [{ text, x: columns[j] ?? 0, top, font }] : []));
}

describe("detectRepeatedLines", () => {
  it("finds running headers and page numbers, and nothing else", () => {
    const pages = [1, 2, 3, 4, 5].map((n) =>
      page(n, [
        { text: "ACME Ltd — Supply review", x: 72, top: 40, size: 8 },
        ...(n === 3 ? [{ text: "Draft for discussion", x: 72, top: 55, size: 8 }] : []),
        ...prose(
          [
            `Section ${n} sets out the delivery terms agreed for the period.`,
            "Each delivery is checked against the order before it is accepted.",
          ],
          120,
        ),
        { text: "Signed for and on behalf of the Buyer", x: 72, top: 300 },
        { text: `Page ${n} of 5`, x: 280, top: 760, size: 8 },
      ]),
    );
    const repeated = detectRepeatedLines(pages.map(pageLines));
    expect([...repeated].map((l) => l.text).sort()).toEqual(
      [
        ...Array.from({ length: 5 }, () => "ACME Ltd — Supply review"),
        ...[1, 2, 3, 4, 5].map((n) => `Page ${n} of 5`),
      ].sort(),
    );
  });
});

describe("pageLines", () => {
  it("reads two columns one after the other, below a full-width title", () => {
    const left = Array.from(
      { length: 12 },
      (_, i) => `Left column line ${i + 1} on sediment cores.`,
    );
    const right = Array.from(
      { length: 12 },
      (_, i) => `Right column line ${i + 1} on carbon stores.`,
    );
    const specs: Spec[] = [{ text: "Field notes on marsh restoration", x: 72, top: 60, size: 16 }];
    for (let i = 0; i < 12; i++) {
      specs.push({ text: left[i] ?? "", x: 72, top: 100 + i * 14 });
      specs.push({ text: right[i] ?? "", x: 320, top: 100 + i * 14 });
    }
    const lines = pageLines(page(1, specs));
    expect(lines.map((l) => l.text)).toEqual([
      "Field notes on marsh restoration",
      ...left,
      ...right,
    ]);
    // Boxes are in percent of the page.
    for (const line of lines) {
      expect(line.box.x).toBeGreaterThanOrEqual(0);
      expect(line.box.x + line.box.w).toBeLessThanOrEqual(100);
    }
  });
});

describe("analyseDocument: a table that starts at the foot of a page", () => {
  const sentences = [
    "Trading in the quarter was ahead of the plan agreed at the start of the year,",
    "with sales up in every region and costs held at the level of the prior year.",
    "Stock levels fell as the new ordering system reduced the lines held in reserve.",
    "The board expects the second half to follow the same pattern as the first.",
  ];
  const first = page(1, [
    { text: "Quarterly trading report", x: 72, top: 60, size: 18, font: "bold" },
    ...prose([...sentences, ...sentences, ...sentences], 110),
    { text: "Table 1 — Regional sales (£m)", x: 72, top: 690, font: "bold" },
    ...cells(["Region", "2026", "2025"], 708, "bold"),
    ...cells(["Northern division"], 724),
  ]);
  const second = page(2, [
    // The header row repeated at the top of the page, as browsers and word processors print it.
    ...cells(["Region", "2026", "2025"], 60, "bold"),
    ...cells(["North East", "12.4", "11.9"], 78),
    ...cells(["North West", "15.1", "14.2"], 94),
    ...cells(["Yorkshire", "9.8", "9.1"], 110),
    ...cells(["Southern division"], 126),
    ...cells(["South East", "21.7", "20.3"], 142),
    ...prose(["Sales grew in every region. The strongest growth was in the South East."], 200),
  ]);
  const analysis = analyseDocument([first, second], { title: "Q3 report", versionNo: 1 });

  it("joins the header and first row at the foot of page 1 to the rows on page 2", () => {
    const tables = analysis.chunks.filter((c) => c.kind === "table_rows");
    expect(tables).toHaveLength(1);
    const [table] = tables;
    expect(table?.pageNo).toBe(1);
    expect(table?.pageEnd).toBe(2);
    // The one heading is a section heading, not the title: a title needs other headings to stand
    // above.
    expect(table?.context).toBe(
      "Q3 report (v1) › Quarterly trading report › pp. 1–2 › Table 1 — Regional sales (£m) › Columns: Region | 2026 | 2025",
    );
    expect(table?.content.split("\n")).toEqual([
      "Region: Northern division",
      "Region: North East; 2026: 12.4; 2025: 11.9",
      "Region: North West; 2026: 15.1; 2025: 14.2",
      "Region: Yorkshire; 2026: 9.8; 2025: 9.1",
      "Region: Southern division",
      "Region: South East; 2026: 21.7; 2025: 20.3",
    ]);
    expect(table?.layout.map((l) => l.p)).toEqual([1, 2, 2, 2, 2, 2]);
    expect(analysis.coverage.tablePages).toEqual([1, 2]);
  });

  it("keeps the text around the table, caption included, as prose", () => {
    const text = analysis.chunks
      .filter((c) => c.kind === "prose")
      .map((c) => c.content)
      .join("\n");
    expect(text).toContain("Quarterly trading report");
    expect(text).toContain("Table 1 — Regional sales (£m)");
    expect(text).toContain("Sales grew in every region.");
    expect(text).not.toContain("Northern division");
    expect(text).not.toMatch(/Region 2026 2025|Region: /);
  });
});
