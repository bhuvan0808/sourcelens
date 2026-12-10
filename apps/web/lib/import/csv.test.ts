import { DocBlock } from "@sourcelens/shared";
import { describe, expect, it } from "vitest";

import { csvToBlocks, guessDelimiter, parseCsv } from "./csv";

describe("parseCsv", () => {
  it("reads quoted commas, quotes and line breaks (RFC 4180)", () => {
    const table = parseCsv('name,notes\r\n"Smith, J.","said ""yes""\r\nthen left"\r\nLee,ok\r\n');
    expect(table.rows).toEqual([
      ["name", "notes"],
      ["Smith, J.", 'said "yes"\r\nthen left'],
      ["Lee", "ok"],
    ]);
    expect(table.totalRows).toBe(3);
    expect(table.rowsCut).toBe(false);
  });

  it("reads a last row without a line break, skips blank lines and a byte order mark", () => {
    const table = parseCsv("﻿a,b\n\n1,2");
    expect(table.rows).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("guesses semicolons and tabs", () => {
    expect(guessDelimiter('a;b;"c,d"\n1;2;3')).toBe(";");
    expect(guessDelimiter("a\tb\tc")).toBe("\t");
    expect(guessDelimiter("single")).toBe(",");
    expect(parseCsv("a;b\n1;2").rows).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("keeps at most the row and column limits while counting the whole file", () => {
    const lines = Array.from({ length: 12 }, (_, r) =>
      Array.from({ length: 5 }, (_, c) => `r${r}c${c}`).join(","),
    );
    const table = parseCsv(lines.join("\n"), { maxRows: 4, maxColumns: 3 });
    expect(table.rows).toHaveLength(4);
    expect(table.rows[0]).toEqual(["r0c0", "r0c1", "r0c2"]);
    expect(table.totalRows).toBe(12);
    expect(table.totalColumns).toBe(5);
    expect(table.rowsCut).toBe(true);
    expect(table.columnsCut).toBe(true);
  });
});

describe("csvToBlocks", () => {
  it("makes one table with the header first", () => {
    const { blocks, note } = csvToBlocks("a,b\n1,2\n3,4");
    expect(note).toBeNull();
    expect(blocks).toEqual([
      {
        type: "table",
        rows: [
          ["a", "b"],
          ["1", "2"],
          ["3", "4"],
        ],
      },
    ]);
  });

  it("says so in the document when rows or columns were cut", () => {
    const wide = Array.from({ length: 35 }, (_, c) => `h${c}`).join(",");
    const body = Array.from({ length: 5_100 }, (_, r) => `${r}`).join("\n");
    const { blocks, note } = csvToBlocks(`${wide}\n${body}`);
    expect(note).toBe(
      "Only the first 5,000 of 5,101 rows and the first 30 of 35 columns of this file were imported.",
    );
    expect(blocks[0]).toEqual({ type: "paragraph", text: note });
    const table = blocks[1] as Extract<DocBlock, { type: "table" }>;
    expect(table.rows).toHaveLength(5_000);
    expect(table.rows[0]).toHaveLength(30);
    for (const block of blocks) expect(DocBlock.safeParse(block).success).toBe(true);
  });
});
