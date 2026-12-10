// Character ranges to highlight rectangles. A chunk's layout has one entry per line of its content;
// a range covering part of a line gets the matching share of the line's box, measured along the
// direction the text runs in, and pieces on one visual line are merged.
import type { Rect } from "@sourcelens/shared";
import type { Box, LayoutEntry } from "./types.js";

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function cutBox(b: Box, f0: number, f1: number, d: number): Box {
  switch (d) {
    case 90:
      return { x: b.x, y: round3(b.y + b.h * f0), w: b.w, h: round3(b.h * (f1 - f0)) };
    case 180:
      return { x: round3(b.x + b.w * (1 - f1)), y: b.y, w: round3(b.w * (f1 - f0)), h: b.h };
    case 270:
      return { x: b.x, y: round3(b.y + b.h * (1 - f1)), w: b.w, h: round3(b.h * (f1 - f0)) };
    default:
      return { x: round3(b.x + b.w * f0), y: b.y, w: round3(b.w * (f1 - f0)), h: b.h };
  }
}

/**
 * The part of an entry covering [a, b) (same offsets as the entry's s and e), with the box cut in
 * proportion to the characters. An entry entirely inside the range is returned unchanged.
 */
export function sliceEntry(entry: LayoutEntry, a: number, b: number): LayoutEntry {
  const s = Math.max(entry.s, a);
  const e = Math.min(entry.e, b);
  const length = entry.e - entry.s;
  if (length <= 0 || (s === entry.s && e === entry.e)) return { ...entry, s, e };
  const box = cutBox(entry, (s - entry.s) / length, (e - entry.s) / length, entry.d ?? 0);
  return { ...entry, s, e, ...box };
}

function vertical(d: number | undefined): boolean {
  return d === 90 || d === 270;
}

/** Same visual line: overlapping across the text direction, touching along it. */
function sameLine(a: Rect, b: Rect, isVertical: boolean): boolean {
  if (a.page !== b.page) return false;
  const [a0, a1, b0, b1] = isVertical
    ? [a.x, a.x + a.w, b.x, b.x + b.w]
    : [a.y, a.y + a.h, b.y, b.y + b.h];
  const overlap = Math.min(a1, b1) - Math.max(a0, b0);
  if (overlap < 0.5 * Math.min(a1 - a0, b1 - b0)) return false;
  const [c0, c1, d0, d1] = isVertical
    ? [a.y, a.y + a.h, b.y, b.y + b.h]
    : [a.x, a.x + a.w, b.x, b.x + b.w];
  return Math.max(c0, d0) - Math.min(c1, d1) <= 1.5;
}

function merge(a: Rect, b: Rect): Rect {
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x + a.w, b.x + b.w);
  const y1 = Math.max(a.y + a.h, b.y + b.h);
  return { page: a.page, x: round3(x0), y: round3(y0), w: round3(x1 - x0), h: round3(y1 - y0) };
}

/**
 * Rectangles (viewport percent, top-left origin) covering the characters [start, end) of a chunk's
 * content, in reading order, at most one per visual line.
 */
export function rectsForRange(layout: LayoutEntry[], start: number, end: number): Rect[] {
  const rects: Rect[] = [];
  if (!(end > start)) return rects;
  let lastVertical = false;
  const entries = [...layout].sort((a, b) => a.s - b.s);
  for (const entry of entries) {
    if (entry.e <= start || entry.s >= end) continue;
    const piece = sliceEntry(entry, start, end);
    if (piece.e <= piece.s) continue;
    const rect: Rect = { page: piece.p, x: piece.x, y: piece.y, w: piece.w, h: piece.h };
    const isVertical = vertical(entry.d);
    const last = rects[rects.length - 1];
    if (last && isVertical === lastVertical && sameLine(last, rect, isVertical)) {
      rects[rects.length - 1] = merge(last, rect);
    } else {
      rects.push(rect);
    }
    lastVertical = isVertical;
  }
  return rects;
}
