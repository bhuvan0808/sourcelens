// The pure parts of POST /imports/text: what counts toward the character limit, how blocks are
// trimmed, and the source line under the title. The route itself is tested against the local
// stack in test/imports-text.int.test.ts.
import { describe, expect, it } from "vitest";
import { sourceLine, textLength, trimBlock } from "./imports.js";

describe("textLength", () => {
  it("counts the text of every block, list item and table cell", () => {
    expect(
      textLength([
        { type: "heading", level: 1, text: "Title" },
        { type: "paragraph", text: "Hello" },
        { type: "list", ordered: false, items: ["ab", "c"] },
        {
          type: "table",
          rows: [
            ["x", "yz"],
            ["", "w"],
          ],
        },
        { type: "quote", text: "q" },
        { type: "code", text: "  c" },
        { type: "pagebreak" },
      ]),
    ).toBe(5 + 5 + 3 + 4 + 1 + 3);
  });
});

describe("trimBlock", () => {
  it("trims text and drops a block with none left", () => {
    expect(trimBlock({ type: "paragraph", text: "  Hi  " })).toEqual({
      type: "paragraph",
      text: "Hi",
    });
    expect(trimBlock({ type: "heading", level: 2, text: " \n " })).toBeNull();
    expect(trimBlock({ type: "quote", text: "\t" })).toBeNull();
  });

  it("keeps the indentation of code but not blank lines around it", () => {
    expect(trimBlock({ type: "code", text: "\n  \n    indented()\n  done()\n\n" })).toEqual({
      type: "code",
      text: "    indented()\n  done()",
    });
    expect(trimBlock({ type: "code", text: " \n \n" })).toBeNull();
  });

  it("drops empty list items and empty table rows", () => {
    expect(trimBlock({ type: "list", ordered: true, items: [" a ", "  ", "b"] })).toEqual({
      type: "list",
      ordered: true,
      items: ["a", "b"],
    });
    expect(trimBlock({ type: "list", ordered: false, items: [" "] })).toBeNull();
    expect(
      trimBlock({
        type: "table",
        rows: [
          [" Name ", " Age "],
          ["", " "],
          ["Ann", ""],
        ],
      }),
    ).toEqual({
      type: "table",
      rows: [
        ["Name", "Age"],
        ["Ann", ""],
      ],
    });
    expect(trimBlock({ type: "table", rows: [[" "]] })).toBeNull();
  });

  it("keeps page breaks", () => {
    expect(trimBlock({ type: "pagebreak" })).toEqual({ type: "pagebreak" });
  });
});

describe("sourceLine", () => {
  it("names the kind of file and the day it was imported", () => {
    const day = new Date("2026-12-10T22:30:00Z");
    expect(sourceLine("docx", day)).toBe("Word document · Imported on 10 December 2026");
    expect(sourceLine("pptx", day)).toBe("PowerPoint slides · Imported on 10 December 2026");
    expect(sourceLine("text", day)).toBe("Text · Imported on 10 December 2026");
    expect(sourceLine("markdown", day)).toBe("Markdown · Imported on 10 December 2026");
    expect(sourceLine("csv", day)).toBe("CSV · Imported on 10 December 2026");
    expect(sourceLine("html", day)).toBe("HTML page · Imported on 10 December 2026");
  });
});
