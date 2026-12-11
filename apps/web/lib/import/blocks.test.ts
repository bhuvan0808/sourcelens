import { DocBlock, IMPORT_LIMITS } from "@sourcelens/shared";
import { describe, expect, it } from "vitest";

import {
  BLOCK_LIMITS,
  BlockWriter,
  blockChars,
  checkImportBlocks,
  cleanText,
  ImportFileError,
  splitText,
  textToBlocks,
} from "./blocks";

function valid(blocks: unknown[]) {
  for (const block of blocks) expect(DocBlock.safeParse(block).success).toBe(true);
}

describe("cleanText", () => {
  it("removes invisible and control characters and normalises line endings", () => {
    expect(cleanText("a­b​c\r\nd\re\u0000f\u0007g\tz")).toBe("abc\nd\nefg\tz");
  });
});

describe("textToBlocks", () => {
  it("splits paragraphs on blank lines and keeps line breaks inside one", () => {
    const blocks = textToBlocks("First line\nsecond line\n\n  \n\nNext paragraph\r\n\r\nLast");
    expect(blocks).toEqual([
      { type: "paragraph", text: "First line\nsecond line" },
      { type: "paragraph", text: "Next paragraph" },
      { type: "paragraph", text: "Last" },
    ]);
  });

  it("splits a very long paragraph into pieces within the block limit", () => {
    const blocks = textToBlocks("word ".repeat(9_000));
    expect(blocks.length).toBe(3);
    valid(blocks);
  });
});

describe("BlockWriter", () => {
  it("caps heading levels at 3 and turns an over-long heading into a paragraph", () => {
    const writer = new BlockWriter();
    writer.heading(5, "Deep");
    writer.heading(1, "x".repeat(BLOCK_LIMITS.headingChars + 1));
    writer.heading(2, "   ");
    expect(writer.done()).toEqual([
      { type: "heading", level: 3, text: "Deep" },
      { type: "paragraph", text: "x".repeat(BLOCK_LIMITS.headingChars + 1) },
    ]);
  });

  it("pads table rows to one width, drops empty rows and repeats the header", () => {
    const writer = new BlockWriter();
    const body = Array.from({ length: BLOCK_LIMITS.tableRows + 10 }, (_, i) => [`r${i}`]);
    writer.table([["A", "B"], ["", ""], ...body]);
    const blocks = writer.done();
    expect(blocks).toHaveLength(2);
    const [first, second] = blocks as Extract<DocBlock, { type: "table" }>[];
    expect(first?.rows[0]).toEqual(["A", "B"]);
    expect(first?.rows[1]).toEqual(["r0", ""]);
    expect(first?.rows).toHaveLength(BLOCK_LIMITS.tableRows);
    expect(second?.rows[0]).toEqual(["A", "B"]);
    valid(blocks);
  });

  it("keeps lists within 1,000 items per block and drops empty items", () => {
    const writer = new BlockWriter();
    writer.list(true, ["", ...Array.from({ length: 1_500 }, (_, i) => `item ${i}`), "– "]);
    const blocks = writer.done();
    expect(blocks.map((b) => (b.type === "list" ? b.items.length : 0))).toEqual([1_000, 500]);
    valid(blocks);
  });

  it("never ends with a page break", () => {
    const writer = new BlockWriter();
    writer.pagebreak();
    writer.paragraph("a");
    writer.pagebreak();
    writer.pagebreak();
    expect(writer.done()).toEqual([{ type: "paragraph", text: "a" }]);
  });
});

describe("splitText", () => {
  it("cuts at a space near the limit", () => {
    expect(splitText("aaaa bbbb cccc", 10)).toEqual(["aaaa bbbb", "cccc"]);
  });
});

describe("checkImportBlocks", () => {
  it("refuses an import with no text", () => {
    expect(() => checkImportBlocks([{ type: "pagebreak" }])).toThrow(ImportFileError);
  });

  it("refuses an import over the character limit", () => {
    const blocks = Array.from({ length: 80 }, () => ({
      type: "paragraph" as const,
      text: "x".repeat(20_000),
    }));
    expect(blockChars(blocks)).toBeGreaterThan(IMPORT_LIMITS.maxChars);
    expect(() => checkImportBlocks(blocks)).toThrow(/too long/);
    expect(() => checkImportBlocks(blocks)).toThrow(/split it into smaller files.$/);
    // Pasted text is not a file: the next step is to paste less.
    expect(() => checkImportBlocks(blocks, "text")).toThrow(
      /^This text is too long .* paste it in smaller parts.$/,
    );
  });

  it("gives a file and pasted text their own next step when there is no text", () => {
    expect(() => checkImportBlocks([{ type: "pagebreak" }])).toThrow(
      "This file has no text SourceLens can read. Try another file, or paste the text.",
    );
    expect(() => checkImportBlocks([{ type: "pagebreak" }], "text")).toThrow(
      "There is nothing to read in what you pasted. Paste the text again, or add it as a file.",
    );
  });
});
