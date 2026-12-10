import { describe, expect, it } from "vitest";
import {
  buildContext,
  type ChunkMeta,
  chunkSections,
  estimateTokens,
  MAX_CHUNK_TOKENS,
  MAX_CONTEXT_TOKENS,
  MAX_PASSAGE_CHARS,
  MAX_PASSAGE_TOKENS,
  PROSE_OVERLAP,
  PROSE_TARGET_TOKENS,
  passageText,
  type Section,
  sentenceRanges,
} from "./chunk.js";
import type { Paragraph } from "./layout.js";
import { formatRow, type Table, type TableRow } from "./tables.js";
import type { ChunkDraft, LayoutEntry } from "./types.js";

const META: ChunkMeta = { title: "Site operations manual", versionNo: 2 };

/** A deterministic pseudo-random generator, so the synthetic text is the same on every run. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const NOUNS = ["loading bay", "cold store", "forklift", "dispatch desk", "pallet register", "gate"];
const VERBS = ["inspects", "records", "approves", "reports", "checks", "updates"];

function sentence(i: number): string {
  return `The duty team ${VERBS[i % VERBS.length]} the ${NOUNS[i % NOUNS.length]} log before shift ${i + 1} and files the result in register ${100 + i}.`;
}

/** A body paragraph with one layout entry per line of at most 80 characters. */
function paragraph(text: string, pageNo = 1, extra: Partial<Paragraph> = {}): Paragraph {
  const entries: LayoutEntry[] = [];
  let s = 0;
  let row = 0;
  while (s < text.length) {
    let e = Math.min(text.length, s + 80);
    const space = text.lastIndexOf(" ", e);
    if (e < text.length && space > s) e = space;
    entries.push({ s, e, p: pageNo, x: 10, y: 10 + row * 2.5, w: 75, h: 2 });
    s = e;
    while (text[s] === " ") s++;
    row++;
  }
  return {
    text,
    entries,
    lines: [],
    pageNo,
    pageEnd: pageNo,
    size: 11,
    font: "body",
    heading: false,
    caption: false,
    title: false,
    level: 0,
    ...extra,
  };
}

function heading(text: string, pageNo = 1): Paragraph {
  return paragraph(text, pageNo, { heading: true, level: 1, size: 14, font: "bold" });
}

function row(cells: string[], pageNo: number, index: number): TableRow {
  return { cells, pageNo, box: { x: 10, y: 10 + index * 2.5, w: 80, h: 2 }, dir: 0, lines: [] };
}

function table(header: string[], rows: string[][], extra: Partial<Table> = {}): Table {
  return {
    columns: header.map((_, j) => ({ x0: j * 100, x1: j * 100 + 80 })),
    header,
    hasHeader: true,
    rows: rows.map((cells, i) => row(cells, 1 + Math.floor(i / 30), i % 30)),
    caption: null,
    units: null,
    confidence: 0.95,
    pageNo: 1,
    pageEnd: 1 + Math.floor((rows.length - 1) / 30),
    lines: [],
    ...extra,
  };
}

/** Every chunk fits the embedding cap, header and content together (DECISIONS section 6). */
function expectWithinCaps(chunks: ChunkDraft[]): void {
  for (const chunk of chunks) {
    const passage = passageText(chunk);
    expect(chunk.tokenCount).toBe(estimateTokens(chunk.content));
    expect(chunk.tokenCount).toBeLessThanOrEqual(MAX_CHUNK_TOKENS);
    expect(estimateTokens(chunk.context)).toBeLessThanOrEqual(MAX_CONTEXT_TOKENS);
    expect(estimateTokens(passage)).toBeLessThanOrEqual(MAX_PASSAGE_TOKENS);
    expect(passage.length).toBeLessThanOrEqual(MAX_PASSAGE_CHARS);
  }
}

/** Layout entries lie inside the content, do not overlap, and cover every visible character. */
function expectLayoutCoversContent(chunk: ChunkDraft): void {
  const entries = [...chunk.layout].sort((a, b) => a.s - b.s);
  let covered = 0;
  for (const entry of entries) {
    expect(entry.s).toBeGreaterThanOrEqual(covered);
    expect(entry.e).toBeGreaterThan(entry.s);
    expect(entry.e).toBeLessThanOrEqual(chunk.content.length);
    expect(chunk.content.slice(covered, entry.s).trim()).toBe("");
    covered = entry.e;
  }
  expect(chunk.content.slice(covered).trim()).toBe("");
}

/** The longest end of `a` that `b` starts with. */
function overlapOf(a: string, b: string): string {
  for (let n = Math.min(a.length, b.length); n > 0; n--) {
    if (a.endsWith(b.slice(0, n))) return b.slice(0, n);
  }
  return "";
}

describe("estimateTokens", () => {
  it("counts punctuation, short words and short numbers as one token each", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("   ")).toBe(0);
    expect(estimateTokens("a cat sat.")).toBe(4);
    expect(estimateTokens("48,000.00")).toBe(5);
  });

  it("over-counts longer words, long numbers and other scripts", () => {
    // WordPiece reads "hello , world ." as four tokens; the estimate gives two per long word.
    expect(estimateTokens("Hello, world.")).toBe(6);
    expect(estimateTokens("2026")).toBe(2);
    expect(estimateTokens("internationalisation")).toBe(6);
    expect(estimateTokens("日本語")).toBe(3);
    expect(estimateTokens("Привет")).toBe(6);
  });

  it("adds up across whitespace and never exceeds the number of characters", () => {
    const next = random(7);
    const alphabet = "abcdefghij KLMNOP 0123456789 .,;:()£€%-– éü日本\n";
    for (let k = 0; k < 200; k++) {
      let a = "";
      let b = "";
      for (let i = 0; i < 40; i++) a += alphabet[Math.floor(next() * alphabet.length)];
      for (let i = 0; i < 40; i++) b += alphabet[Math.floor(next() * alphabet.length)];
      expect(estimateTokens(`${a} ${b}`)).toBe(estimateTokens(a) + estimateTokens(b));
      expect(estimateTokens(a)).toBeLessThanOrEqual([...a.replace(/\s/g, "")].length);
    }
  });
});

describe("sentenceRanges", () => {
  it("splits at sentence ends but not after abbreviations or clause numbers", () => {
    const text =
      "  The fee is EUR 5. It is due on 1 May. See cl. 4.2, e.g. the Annex. 5. Payment follows.  ";
    const sentences = sentenceRanges(text).map(([s, e]) => text.slice(s, e));
    expect(sentences).toEqual([
      "The fee is EUR 5.",
      "It is due on 1 May.",
      "See cl. 4.2, e.g. the Annex.",
      "5. Payment follows.",
    ]);
  });

  it("returns one range for text without a sentence end", () => {
    expect(sentenceRanges("Schedule 2 — Charges")).toEqual([[0, 20]]);
    expect(sentenceRanges("   ")).toEqual([]);
  });
});

describe("buildContext", () => {
  it("names the document, version, headings and page", () => {
    expect(buildContext(META, ["5. Charges", "5.2 Invoices"], 3, 3)).toBe(
      "Site operations manual (v2) › 5. Charges › 5.2 Invoices › p. 3",
    );
    expect(
      buildContext(META, [], 7, 8, {
        caption: "Table 2 — Payment schedule (amounts in EUR)",
        columns: ["No.", "Milestone", "", "Amount"],
        units: "EUR",
      }),
    ).toBe(
      "Site operations manual (v2) › pp. 7–8 › Table 2 — Payment schedule (amounts in EUR) › Columns: No. | Milestone | Amount",
    );
  });

  it("stays within its token budget whatever the title, headings or columns", () => {
    const long = "Interdepartmental ".repeat(40);
    const word = "x".repeat(400);
    const cases: Array<Parameters<typeof buildContext>> = [
      [{ title: long, versionNo: 12 }, [long, long, long, long, long, long], 9999, 9999],
      [{ title: word, versionNo: 1 }, [word, word], 1, 2],
      [
        { title: long, versionNo: 3 },
        [long],
        4,
        5,
        {
          caption: long,
          columns: Array.from({ length: 60 }, (_, j) => `Quarterly measure ${j}`),
          units: long,
        },
      ],
    ];
    for (const args of cases) {
      expect(estimateTokens(buildContext(...args))).toBeLessThanOrEqual(MAX_CONTEXT_TOKENS);
    }
  });
});

describe("chunkSections: prose", () => {
  const paragraphs = Array.from({ length: 14 }, (_, p) =>
    paragraph(
      Array.from({ length: 4 }, (_, k) => sentence(p * 4 + k)).join(" "),
      1 + Math.floor(p / 5),
    ),
  );
  const section: Section = {
    kind: "prose",
    headingPath: ["3. Receiving goods"],
    paragraphs: [heading("3. Receiving goods"), ...paragraphs],
  };
  const chunks = chunkSections([section], META);

  it("splits a long section into passages near the target size", () => {
    expect(chunks.length).toBeGreaterThan(2);
    expectWithinCaps(chunks);
    for (const chunk of chunks) {
      expect(chunk.kind).toBe("prose");
      expect(chunk.tableConfidence).toBeNull();
    }
    // Every passage but the last is between half the target and the target; the last may take in
    // a small remainder, up to the cap.
    for (const chunk of chunks.slice(0, -1)) {
      expect(chunk.tokenCount).toBeGreaterThanOrEqual(PROSE_TARGET_TOKENS / 2);
      expect(chunk.tokenCount).toBeLessThanOrEqual(PROSE_TARGET_TOKENS);
    }
    expect(chunks.map((c) => c.ordinal)).toEqual(chunks.map((_, i) => i));
  });

  it("repeats about 15% of the target, in whole sentences, at the start of the next passage", () => {
    for (let k = 1; k < chunks.length; k++) {
      const overlap = overlapOf(chunks[k - 1]?.content ?? "", chunks[k]?.content ?? "");
      expect(overlap.length).toBeGreaterThan(0);
      expect(estimateTokens(overlap)).toBeLessThanOrEqual(0.25 * PROSE_TARGET_TOKENS);
      expect(sentenceRanges(overlap).length).toBeGreaterThanOrEqual(1);
      expect(overlap.trimEnd()).toMatch(/\.$/);
    }
    expect(PROSE_OVERLAP).toBe(0.15);
  });

  it("loses no text and keeps the heading", () => {
    expect(chunks[0]?.content.startsWith("3. Receiving goods\n\n")).toBe(true);
    const all = chunks.map((c) => c.content).join("\n");
    for (const p of paragraphs) {
      for (const [s, e] of sentenceRanges(p.text)) expect(all).toContain(p.text.slice(s, e));
    }
  });

  it("gives each passage its heading path, pages and a layout that covers the content", () => {
    for (const chunk of chunks) {
      expect(chunk.headingPath).toEqual(["3. Receiving goods"]);
      expect(chunk.context).toMatch(
        /^Site operations manual \(v2\) › 3\. Receiving goods › pp?\. /,
      );
      expectLayoutCoversContent(chunk);
      const pages = chunk.layout.map((l) => l.p);
      expect(chunk.pageNo).toBe(Math.min(...pages));
      expect(chunk.pageEnd).toBe(Math.max(...pages));
    }
    expect(chunks[chunks.length - 1]?.pageEnd).toBe(3);
  });

  it("keeps a short section whole", () => {
    const short = chunkSections(
      [
        {
          kind: "prose",
          headingPath: [],
          paragraphs: [paragraph(sentence(1)), paragraph(sentence(2))],
        },
      ],
      META,
    );
    expect(short).toHaveLength(1);
    expect(short[0]?.content).toBe(`${sentence(1)}\n\n${sentence(2)}`);
    expect(short[0]?.context).toBe("Site operations manual (v2) › p. 1");
  });

  it("drops a heading that has only a table caption under it", () => {
    const captionOnly = chunkSections(
      [
        {
          kind: "prose",
          headingPath: ["Schedule 2"],
          paragraphs: [
            heading("Schedule 2"),
            paragraph("Table 2 — Payment schedule", 1, { caption: true }),
          ],
        },
      ],
      META,
    );
    expect(captionOnly).toEqual([]);
  });
});

describe("chunkSections: oversized text", () => {
  it("cuts a word longer than a passage into slices that fit", () => {
    const next = random(11);
    let word = "";
    for (let i = 0; i < 5000; i++) word += String.fromCharCode(97 + Math.floor(next() * 26));
    const text = `${sentence(0)} ${word} ${sentence(1)}`;
    const chunks = chunkSections(
      [{ kind: "prose", headingPath: ["Appendix"], paragraphs: [paragraph(text)] }],
      META,
    );
    expect(chunks.length).toBeGreaterThan(1);
    expectWithinCaps(chunks);
    // Each passage is a slice of the paragraph, and together they cover all of it.
    const covered = new Array<boolean>(text.length).fill(false);
    for (const chunk of chunks) {
      const at = text.indexOf(chunk.content);
      expect(at).toBeGreaterThanOrEqual(0);
      for (let i = at; i < at + chunk.content.length; i++) covered[i] = true;
      expectLayoutCoversContent(chunk);
    }
    expect(covered.every((c, i) => c || text[i] === " ")).toBe(true);
  });

  it("fits text with no spaces in a non-Latin script", () => {
    const text = "日本語の文章".repeat(600);
    const chunks = chunkSections(
      [{ kind: "prose", headingPath: [], paragraphs: [paragraph(text)] }],
      META,
    );
    expect(chunks.length).toBeGreaterThan(5);
    expectWithinCaps(chunks);
  });

  it("fits a long title and deep headings next to the content", () => {
    const long = "Quarterly operational compliance review ".repeat(12);
    const chunks = chunkSections(
      [
        {
          kind: "prose",
          headingPath: [long, long, long, long, long],
          paragraphs: Array.from({ length: 12 }, (_, i) => paragraph(sentence(i).repeat(3))),
        },
      ],
      { title: long, versionNo: 41 },
    );
    expect(chunks.length).toBeGreaterThan(1);
    expectWithinCaps(chunks);
  });
});

describe("chunkSections: tables", () => {
  const header = ["No.", "Milestone", "Due date", "Amount (EUR)"];
  const rows = Array.from({ length: 45 }, (_, i) => [
    String(i + 1),
    `Milestone ${i + 1}: ${NOUNS[i % NOUNS.length]} acceptance`,
    `${(i % 28) + 1} March 2027`,
    `${(40 + i).toLocaleString("en-GB")},000.00`,
  ]);
  const payment = table(header, rows, {
    caption: "Table 2 — Payment schedule (amounts in EUR, excluding VAT)",
    units: "EUR",
  });
  const chunks = chunkSections(
    [{ kind: "table", headingPath: ["Schedule 2 — Charges"], table: payment }],
    META,
  );

  it("writes each row on its own line as Header: value pairs", () => {
    expect(chunks.length).toBeGreaterThan(1);
    const lines = chunks.flatMap((c) => c.content.split("\n"));
    expect(lines).toEqual(rows.map((cells) => formatRow(header, cells)));
    expect(lines[0]).toBe(
      "No.: 1; Milestone: Milestone 1: loading bay acceptance; Due date: 1 March 2027; Amount (EUR): 40,000.00",
    );
  });

  it("puts the caption and the column names in every passage's context, never in its content", () => {
    for (const chunk of chunks) {
      expect(chunk.kind).toBe("table_rows");
      expect(chunk.tableConfidence).toBe(0.95);
      expect(chunk.context).toContain("Table 2 — Payment schedule (amounts in EUR, excluding VAT)");
      expect(chunk.context).toContain("Columns: No. | Milestone | Due date | Amount (EUR)");
      expect(chunk.context).not.toContain("Units:");
      expect(chunk.content).not.toContain("Table 2");
    }
  });

  it("keeps passages within the target and gives every row line its row's box", () => {
    expectWithinCaps(chunks);
    for (const chunk of chunks) {
      expect(chunk.tokenCount).toBeLessThanOrEqual(PROSE_TARGET_TOKENS);
      expectLayoutCoversContent(chunk);
      expect(chunk.layout).toHaveLength(chunk.content.split("\n").length);
    }
    expect(chunks[0]?.pageNo).toBe(1);
    expect(chunks[chunks.length - 1]?.pageEnd).toBe(2);
  });

  it("splits a row too long for one passage into lines, each with the row's box", () => {
    const longCell = Array.from({ length: 700 }, (_, i) => sentence(i).split(" ")[i % 10]).join(
      " ",
    );
    const wide = table(
      ["Clause", "Text"],
      [
        ["1", "Short."],
        ["2", longCell],
        ["3", "Short again."],
      ],
    );
    const out = chunkSections([{ kind: "table", headingPath: [], table: wide }], META);
    expectWithinCaps(out);
    const lines = out.flatMap((c) => c.content.split("\n"));
    expect(lines[0]).toBe("Clause: 1; Text: Short.");
    expect(lines[lines.length - 1]).toBe("Clause: 3; Text: Short again.");
    expect(lines.length).toBeGreaterThan(3);
    const box = wide.rows[1]?.box;
    const middle = out.flatMap((c) => c.layout).slice(1, -1);
    for (const entry of middle)
      expect({ x: entry.x, y: entry.y, w: entry.w, h: entry.h }).toEqual(box);
  });
});
