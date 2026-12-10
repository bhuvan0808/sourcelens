import { DocBlock } from "@sourcelens/shared";
import { describe, expect, it } from "vitest";

import { markdownToBlocks, splitTableRow, stripInline } from "./markdown";

describe("markdownToBlocks", () => {
  it("reads headings, paragraphs, quotes and code in order", () => {
    const source = [
      "---",
      "title: Front matter",
      "---",
      "# Report title #",
      "",
      "Intro with **bold**, *emphasis*, `code` and a [link](https://example.com).",
      "Same paragraph.",
      "",
      "Setext heading",
      "--------------",
      "",
      "> Quoted line one",
      "> continues here",
      "",
      "```ts",
      "const a = 1;",
      "",
      "  indented();",
      "```",
      "",
      "#### Deep heading",
    ].join("\n");
    expect(markdownToBlocks(source)).toEqual([
      { type: "heading", level: 1, text: "Report title" },
      {
        type: "paragraph",
        text: "Intro with bold, emphasis, code and a link. Same paragraph.",
      },
      { type: "heading", level: 2, text: "Setext heading" },
      { type: "quote", text: "Quoted line one continues here" },
      { type: "code", text: "const a = 1;\n\n  indented();" },
      { type: "heading", level: 3, text: "Deep heading" },
    ]);
  });

  it("reads nested and numbered lists", () => {
    const source = [
      "- First",
      "- Second",
      "  - Nested",
      "    more of nested",
      "- Third",
      "",
      "1. One",
      "2. Two",
      "",
      "After",
    ].join("\n");
    expect(markdownToBlocks(source)).toEqual([
      {
        type: "list",
        ordered: false,
        items: ["First", "Second", "– Nested more of nested", "Third"],
      },
      { type: "list", ordered: true, items: ["One", "Two"] },
      { type: "paragraph", text: "After" },
    ]);
  });

  it("reads pipe tables, with escaped pipes and inline markup in cells", () => {
    const source = [
      "| Name | Amount |",
      "| :--- | ---: |",
      "| **A** | 1 \\| 2 |",
      "| B | 3 |",
    ].join("\n");
    expect(markdownToBlocks(source)).toEqual([
      {
        type: "table",
        rows: [
          ["Name", "Amount"],
          ["A", "1 | 2"],
          ["B", "3"],
        ],
      },
    ]);
  });

  it("does not read a setext underline as a table", () => {
    expect(markdownToBlocks("Costs | income\n---")).toEqual([
      { type: "heading", level: 2, text: "Costs | income" },
    ]);
  });

  it("keeps hard line breaks and drops HTML tags", () => {
    expect(markdownToBlocks("Line one  \nline <b>two</b><!-- note -->")).toEqual([
      { type: "paragraph", text: "Line one\nline two" },
    ]);
  });

  it("produces blocks the API accepts", () => {
    const blocks = markdownToBlocks("# T\n\n- a\n- b\n\n| x |\n| - |\n| y |\n\n    code\n");
    for (const block of blocks) expect(DocBlock.safeParse(block).success).toBe(true);
    expect(blocks.at(-1)).toEqual({ type: "code", text: "code" });
  });
});

describe("stripInline", () => {
  it("keeps image alt text and snake_case words", () => {
    expect(stripInline("![Chart](c.png) for snake_case_name and _it_")).toBe(
      "Chart for snake_case_name and it",
    );
  });
});

describe("splitTableRow", () => {
  it("splits cells without the outer pipes", () => {
    expect(splitTableRow("| a | b |")).toEqual(["a", "b"]);
    expect(splitTableRow("a|b")).toEqual(["a", "b"]);
  });
});
