import { describe, expect, it } from "vitest";
import { rectsForRange, sliceEntry } from "./rects.js";
import type { LayoutEntry } from "./types.js";

// Content "aaaa…" of three lines: [0, 50) and [51, 101) on page 1, [102, 150) on page 2.
const LINES: LayoutEntry[] = [
  { s: 0, e: 50, p: 1, x: 10, y: 10, w: 80, h: 2 },
  { s: 51, e: 101, p: 1, x: 10, y: 13, w: 80, h: 2 },
  { s: 102, e: 150, p: 2, x: 12, y: 5, w: 60, h: 2 },
];

describe("rectsForRange", () => {
  it("covers whole lines with their boxes", () => {
    expect(rectsForRange(LINES, 0, 101)).toEqual([
      { page: 1, x: 10, y: 10, w: 80, h: 2 },
      { page: 1, x: 10, y: 13, w: 80, h: 2 },
    ]);
  });

  it("cuts partial lines in proportion to the characters", () => {
    expect(rectsForRange(LINES, 25, 75)).toEqual([
      { page: 1, x: 50, y: 10, w: 40, h: 2 },
      { page: 1, x: 10, y: 13, w: 38.4, h: 2 },
    ]);
  });

  it("puts each rectangle on its own page", () => {
    const rects = rectsForRange(LINES, 90, 126);
    expect(rects.map((r) => r.page)).toEqual([1, 2]);
    expect(rects[1]).toEqual({ page: 2, x: 12, y: 5, w: 30, h: 2 });
  });

  it("merges pieces of one visual line, such as two table cells", () => {
    const cells: LayoutEntry[] = [
      { s: 0, e: 10, p: 3, x: 10, y: 40, w: 20, h: 2 },
      { s: 11, e: 20, p: 3, x: 31, y: 40, w: 20, h: 2 },
    ];
    expect(rectsForRange(cells, 0, 20)).toEqual([{ page: 3, x: 10, y: 40, w: 41, h: 2 }]);
  });

  it("returns nothing for an empty range or one outside the layout", () => {
    expect(rectsForRange(LINES, 30, 30)).toEqual([]);
    expect(rectsForRange(LINES, 40, 20)).toEqual([]);
    expect(rectsForRange(LINES, 200, 300)).toEqual([]);
    expect(rectsForRange(LINES, 50, 51)).toEqual([]);
  });

  it("handles entries in any order", () => {
    expect(rectsForRange([...LINES].reverse(), 25, 75)).toEqual(rectsForRange(LINES, 25, 75));
  });
});

describe("sliceEntry", () => {
  const box = { x: 40, y: 10, w: 4, h: 80 };

  it("cuts along the direction the text runs in", () => {
    // Downwards (90): the first quarter is at the top.
    expect(sliceEntry({ s: 0, e: 40, p: 1, ...box, d: 90 }, 0, 10)).toMatchObject({
      y: 10,
      h: 20,
      x: 40,
      w: 4,
    });
    // Upwards (270): the first quarter is at the bottom.
    expect(sliceEntry({ s: 0, e: 40, p: 1, ...box, d: 270 }, 0, 10)).toMatchObject({
      y: 70,
      h: 20,
    });
    // Upside down (180): the first quarter is on the right.
    const flat = { x: 10, y: 50, w: 80, h: 2 };
    expect(sliceEntry({ s: 0, e: 40, p: 1, ...flat, d: 180 }, 0, 10)).toMatchObject({
      x: 70,
      w: 20,
    });
    expect(sliceEntry({ s: 0, e: 40, p: 1, ...flat }, 0, 10)).toMatchObject({ x: 10, w: 20 });
  });

  it("keeps a vertical line's pieces apart from horizontal ones", () => {
    const mixed: LayoutEntry[] = [
      { s: 0, e: 40, p: 1, ...box, d: 90 },
      { s: 41, e: 81, p: 1, x: 10, y: 50, w: 80, h: 2 },
    ];
    expect(rectsForRange(mixed, 0, 81)).toHaveLength(2);
  });
});
