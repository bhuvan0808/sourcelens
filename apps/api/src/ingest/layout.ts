// Stage 3 (layout): text runs → lines in reading order → paragraphs and headings.
//
// Every page is handled in a "reading frame": coordinates in points, rotated so that text advances
// along +x and lines stack along +y, whatever the page rotation or the text direction. Boxes keep
// their viewport percentages for highlighting.
//
// 1. Runs are clustered into rows by baseline, and each row is split into segments wherever two
//    runs are further apart than SEGMENT_GAP_EM (table cells, or text in different columns).
// 2. Column starts are x positions where many prose-like segments begin, with prose-like segments
//    to their left. Rows with a segment crossing a column start (titles, full-width paragraphs,
//    tables, including the lines of a wrapped cell) are full width; the rows between them form
//    bands that are read column by column.
//    A band is trimmed to the rows that support it, so a short heading after a two-column section
//    is not mistaken for a line of the left column.
// 3. Lines that repeat near the top or bottom of many pages (running headers, "Page n of N") are
//    found over the whole document and removed.
// 4. Lines are grouped into paragraphs (gaps, font and size changes, indents, list markers, short
//    last lines), merged across a column or page break when a sentence continues, and paragraphs
//    that look like headings (size, typeface, numbering) get a level for the heading path.
import { endsWithSoftHyphen, hyphenJoin, normalizeText } from "./normalize.js";
import type { Box, LayoutEntry, ParsedPage, TextDirection, TextRun } from "./types.js";

/** Runs further apart than this many ems start a new segment. */
export const SEGMENT_GAP_EM = 1.0;

/** A table caption line: "Table 2 — Payment schedule …", "Tab. IV". */
const CAPTION_LINE = /^(?:table|tab\.)\s*[\dIVXA-Z]+\b/i;

/** A run in reading-frame coordinates (points). */
export interface FrameRun {
  text: string;
  x0: number;
  x1: number;
  top: number;
  bottom: number;
  base: number;
  size: number;
  font: string;
  box: Box;
  softHyphen: boolean;
}

/** Runs of one row that sit close together: a stretch of text, a table cell or a column's line. */
export interface Segment {
  text: string;
  x0: number;
  x1: number;
  top: number;
  bottom: number;
  size: number;
  font: string;
  box: Box;
  runs: FrameRun[];
}

/** One line of text in reading order. Frame values are in points; `box` is in viewport percent. */
export interface Line {
  pageNo: number;
  /** Lines of one group are consecutive in reading order: a column of a band, or full-width rows. */
  group: number;
  text: string;
  segments: Segment[];
  x0: number;
  x1: number;
  top: number;
  bottom: number;
  base: number;
  /** Font size and face carrying most of the line's characters. */
  size: number;
  font: string;
  /** Share of the line's characters set in `font` (below 0.9: mixed, such as a bold lead-in). */
  fontShare: number;
  box: Box;
  dir: TextDirection;
  frameWidth: number;
  frameHeight: number;
  /** The line ended in a soft hyphen in the PDF. */
  softHyphen: boolean;
}

interface Row {
  runs: FrameRun[];
  base: number;
  size: number;
}

interface SegmentRow {
  base: number;
  size: number;
  segments: Segment[];
}

interface Frame {
  pageNo: number;
  dir: TextDirection;
  width: number;
  height: number;
}

// ---------- Small helpers ----------

export function unionBox(boxes: Box[]): Box {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const b of boxes) {
    x0 = Math.min(x0, b.x);
    y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.w);
    y1 = Math.max(y1, b.y + b.h);
  }
  if (!Number.isFinite(x0)) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: round3(x0), y: round3(y0), w: round3(x1 - x0), h: round3(y1 - y0) };
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/** The q-quantile (0..1) of `values`, interpolated between neighbours; 0 for an empty list. */
export function quantile(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const at = Math.min(1, Math.max(0, q)) * (sorted.length - 1);
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return (sorted[lo] ?? 0) + ((sorted[hi] ?? 0) - (sorted[lo] ?? 0)) * (at - lo);
}

export function countWords(text: string): number {
  return text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
}

/** Non-whitespace characters. */
export function countChars(text: string): number {
  let n = 0;
  for (const ch of text) if (ch.trim() !== "") n++;
  return n;
}

/** Font sizes are compared in half points. */
export function sizeKey(size: number): number {
  return Math.round(size * 2) / 2;
}

function dominant<K>(weights: Map<K, number>, fallback: K): K {
  let best = fallback;
  let bestWeight = -1;
  for (const [key, weight] of weights) {
    if (weight > bestWeight) {
      best = key;
      bestWeight = weight;
    }
  }
  return best;
}

// ---------- Runs to rows and segments ----------

function frameSize(dir: TextDirection, page: ParsedPage): { width: number; height: number } {
  return dir === 90 || dir === 270
    ? { width: page.height, height: page.width }
    : { width: page.width, height: page.height };
}

function toFrame(run: TextRun, text: string, page: ParsedPage): FrameRun {
  const W = page.width;
  const H = page.height;
  const X0 = (run.x / 100) * W;
  const X1 = ((run.x + run.w) / 100) * W;
  const Y0 = (run.y / 100) * H;
  const Y1 = ((run.y + run.h) / 100) * H;
  const BX = (run.bx / 100) * W;
  const BY = (run.by / 100) * H;
  let f: { x0: number; x1: number; top: number; bottom: number; base: number };
  switch (run.dir) {
    case 90: // advancing down the page; lines stack leftwards
      f = { x0: Y0, x1: Y1, top: W - X1, bottom: W - X0, base: W - BX };
      break;
    case 180:
      f = { x0: W - X1, x1: W - X0, top: H - Y1, bottom: H - Y0, base: H - BY };
      break;
    case 270: // advancing up the page; lines stack rightwards
      f = { x0: H - Y1, x1: H - Y0, top: X0, bottom: X1, base: BX };
      break;
    default:
      f = { x0: X0, x1: X1, top: Y0, bottom: Y1, base: BY };
  }
  return {
    text,
    ...f,
    size: run.size > 0 ? run.size : 10,
    font: run.font,
    box: { x: run.x, y: run.y, w: run.w, h: run.h },
    softHyphen: endsWithSoftHyphen(run.str),
  };
}

/** Drops text drawn twice in the same place (a common way of faking bold). */
function dedupe(runs: FrameRun[]): FrameRun[] {
  const byText = new Map<string, FrameRun[]>();
  const out: FrameRun[] = [];
  for (const run of runs) {
    const same = byText.get(run.text);
    const tol = 0.25 * run.size;
    if (same?.some((o) => Math.abs(o.x0 - run.x0) < tol && Math.abs(o.base - run.base) < tol)) {
      continue;
    }
    if (same) same.push(run);
    else byText.set(run.text, [run]);
    out.push(run);
  }
  return out;
}

function clusterRows(runs: FrameRun[]): Row[] {
  const sorted = [...runs].sort((a, b) => a.base - b.base || a.x0 - b.x0);
  const rows: Row[] = [];
  let current: Row | undefined;
  for (const run of sorted) {
    if (current && run.base - current.base <= 0.5 * Math.max(current.size, run.size)) {
      current.runs.push(run);
      // The row's baseline follows its largest text, so superscripts do not drag it.
      if (run.size > current.size) {
        current.size = run.size;
        current.base = run.base;
      }
    } else {
      current = { runs: [run], base: run.base, size: run.size };
      rows.push(current);
    }
  }
  return rows;
}

/** Joins the runs of one segment, adding a space where the gap between them is a word space. */
function joinRuns(runs: FrameRun[]): string {
  let text = "";
  let prev: FrameRun | undefined;
  for (const run of runs) {
    if (prev) {
      const size = Math.max(prev.size, run.size);
      const gap = run.x0 - prev.x1;
      // A superscript or subscript (footnote marker, exponent) is kept apart from its neighbour,
      // so "5,000" and a raised "1" never read as "5,0001".
      const script =
        Math.abs(run.base - prev.base) > 0.15 * size && Math.min(run.size, prev.size) < 0.85 * size;
      if (/\s$/.test(text) || /^\s/.test(run.text) || gap > 0.12 * size || script) text += " ";
    }
    text += run.text;
    prev = run;
  }
  return text.replace(/ {2,}/g, " ").trim();
}

function makeSegment(runs: FrameRun[]): Segment {
  const fonts = new Map<string, number>();
  const sizes = new Map<number, number>();
  let x0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const run of runs) {
    const n = countChars(run.text);
    fonts.set(run.font, (fonts.get(run.font) ?? 0) + n);
    sizes.set(sizeKey(run.size), (sizes.get(sizeKey(run.size)) ?? 0) + n);
    x0 = Math.min(x0, run.x0);
    x1 = Math.max(x1, run.x1);
    top = Math.min(top, run.top);
    bottom = Math.max(bottom, run.bottom);
  }
  const first = runs[0];
  return {
    text: joinRuns(runs),
    x0,
    x1,
    top,
    bottom,
    size: dominant(sizes, first?.size ?? 10),
    font: dominant(fonts, first?.font ?? ""),
    box: unionBox(runs.map((r) => r.box)),
    runs,
  };
}

function splitSegments(runs: FrameRun[]): Segment[] {
  const sorted = [...runs].sort((a, b) => a.x0 - b.x0);
  const segments: Segment[] = [];
  let current: FrameRun[] = [];
  let currentX1 = Number.NEGATIVE_INFINITY;
  let currentSize = 0;
  for (const run of sorted) {
    const em = Math.max(run.size, currentSize);
    if (current.length > 0 && run.x0 - currentX1 > SEGMENT_GAP_EM * em) {
      segments.push(makeSegment(current));
      current = [];
      currentX1 = Number.NEGATIVE_INFINITY;
      currentSize = 0;
    }
    current.push(run);
    currentX1 = Math.max(currentX1, run.x1);
    currentSize = Math.max(currentSize, run.size);
  }
  if (current.length > 0) segments.push(makeSegment(current));
  return segments.filter((s) => s.text !== "");
}

// ---------- Columns and reading order ----------

interface ColumnLayout {
  starts: number[];
  isProse: (s: Segment) => boolean;
}

/** Finds x positions where text columns start (see the header comment). */
function findColumns(rows: SegmentRow[]): ColumnLayout {
  const all = rows.flatMap((r) => r.segments);
  let left = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  for (const s of all) {
    left = Math.min(left, s.x0);
    right = Math.max(right, s.x1);
  }
  const width = right - left;
  const isProse = (s: Segment) => {
    const w = s.x1 - s.x0;
    return w >= 0.18 * width && w <= 0.7 * width && countWords(s.text) >= 3;
  };
  if (all.length < 8 || !(width > 100)) return { starts: [], isProse };

  const xs = all
    .filter((s) => isProse(s) && s.x0 > left + 0.15 * width)
    .map((s) => s.x0)
    .sort((a, b) => a - b);
  const clusters: number[][] = [];
  for (const x of xs) {
    const last = clusters[clusters.length - 1];
    if (last && x - (last[last.length - 1] ?? x) <= 3) last.push(x);
    else clusters.push([x]);
  }

  const accepted: Array<{ x: number; support: number }> = [];
  for (const cluster of clusters) {
    if (cluster.length < 3) continue;
    const c = median(cluster);
    const supportRows = rows.filter((r) =>
      r.segments.some((s) => isProse(s) && Math.abs(s.x0 - c) <= 3),
    );
    if (supportRows.length < 3) continue;
    // Tables with long text cells also line up; a column layout has at most two segments a row.
    const tableLike = supportRows.filter((r) => r.segments.length >= 3).length;
    if (tableLike >= 0.5 * supportRows.length) continue;
    const top = Math.min(...supportRows.map((r) => r.base));
    const bottom = Math.max(...supportRows.map((r) => r.base));
    let leftSupport = 0;
    for (const r of rows) {
      if (r.base < top - 3 * r.size || r.base > bottom + 3 * r.size) continue;
      for (const s of r.segments) if (isProse(s) && s.x1 <= c - 2) leftSupport++;
    }
    if (leftSupport < 3) continue;
    accepted.push({ x: c, support: supportRows.length });
  }
  // Two candidates close together are the same gutter: keep the better supported one.
  accepted.sort((a, b) => a.x - b.x);
  const starts: number[] = [];
  let lastSupport = 0;
  for (const a of accepted) {
    const prev = starts[starts.length - 1];
    if (prev !== undefined && a.x - prev < 0.15 * width) {
      if (a.support > lastSupport) {
        starts[starts.length - 1] = a.x;
        lastSupport = a.support;
      }
    } else {
      starts.push(a.x);
      lastSupport = a.support;
    }
  }
  return { starts, isProse };
}

function columnIndex(s: Segment, starts: number[]): number {
  let k = 0;
  for (const c of starts) if (s.x0 >= c - 3) k++;
  return k;
}

/** Marks the rows that are read column by column. */
function bandRows(rows: SegmentRow[], layout: ColumnLayout): boolean[] {
  const { starts, isProse } = layout;
  const crossing = rows.map((r) =>
    r.segments.some((s) => starts.some((c) => s.x0 < c - 3 && s.x1 > c + 3)),
  );
  const contiguous = (a: SegmentRow, b: SegmentRow) =>
    b.base - a.base <= 2.2 * Math.max(a.size, b.size);
  const columnsUsed = (r: SegmentRow) =>
    new Set(r.segments.map((s) => columnIndex(s, starts))).size;
  // A table laid across the gutter has rows of cells on both sides of it: three or more segments,
  // or two short ones. Two or more such rows in a row are read across the page.
  const tableRow = rows.map((r) => {
    if (columnsUsed(r) < 2) return false;
    if (r.segments.length >= 3) return true;
    return r.segments.length === 2 && r.segments.every((s) => !isProse(s));
  });
  // A cell that wraps puts a line with text in one column only between two table rows; up to three
  // such lines, tight between table rows, belong to the table.
  for (let i = 0; i < rows.length; i++) {
    if (!tableRow[i]) continue;
    let j = i + 1;
    while (
      j < rows.length &&
      j - i <= 3 &&
      !tableRow[j] &&
      columnsUsed(rows[j] as SegmentRow) === 1 &&
      contiguous(rows[j - 1] as SegmentRow, rows[j] as SegmentRow)
    ) {
      j++;
    }
    if (j > i + 1 && tableRow[j] && contiguous(rows[j - 1] as SegmentRow, rows[j] as SegmentRow)) {
      for (let k = i + 1; k < j; k++) tableRow[k] = true;
    }
  }
  for (let i = 0; i < rows.length; ) {
    if (!tableRow[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < rows.length && tableRow[j]) j++;
    if (j - i >= 2) for (let k = i; k < j; k++) crossing[k] = true;
    i = j;
  }
  const supporting = rows.map((r, i) => !crossing[i] && r.segments.some(isProse));
  const inBand = rows.map(() => false);
  let i = 0;
  while (i < rows.length) {
    if (crossing[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < rows.length && !crossing[j]) j++;
    let first = -1;
    let last = -1;
    for (let k = i; k < j; k++) {
      if (supporting[k]) {
        if (first < 0) first = k;
        last = k;
      }
    }
    if (first >= 0) {
      let a = first;
      while (a > i && contiguous(rows[a - 1] as SegmentRow, rows[a] as SegmentRow)) a--;
      let b = last;
      while (b < j - 1 && contiguous(rows[b] as SegmentRow, rows[b + 1] as SegmentRow)) b++;
      // A caption ending the band introduces the full-width table right below it, so it is read
      // after both columns, next to its table.
      const end = rows[b] as SegmentRow;
      if (b > a && b === j - 1 && j < rows.length) {
        if (CAPTION_LINE.test(end.segments.map((s) => s.text).join(" "))) b--;
      }
      // Only text that actually reaches a second column makes a band; a lone short line between
      // full-width elements stays with them.
      let columnar = false;
      for (let k = a; k <= b && !columnar; k++) {
        columnar = (rows[k] as SegmentRow).segments.some((s) => columnIndex(s, starts) > 0);
      }
      if (columnar) for (let k = a; k <= b; k++) inBand[k] = true;
    }
    i = j;
  }
  splitAtSectionHeadings(rows, starts, inBand);
  return inBand;
}

/** Rows of [from, to) whose segments sit in column `k`, as vertical extents. */
function columnExtents(
  rows: SegmentRow[],
  from: number,
  to: number,
  starts: number[],
  k: number,
): Array<{ top: number; bottom: number }> {
  const out: Array<{ top: number; bottom: number }> = [];
  for (let q = from; q < to; q++) {
    for (const s of (rows[q] as SegmentRow).segments) {
      if (columnIndex(s, starts) === k) out.push({ top: s.top, bottom: s.bottom });
    }
  }
  return out;
}

/**
 * A band can hold two column sections one after the other with a full-width heading between them
 * (a statement in two columns, then "Chief Executive's review" and two more columns), or end with
 * a full-width heading that introduces full-width text. The heading is short, so it sits where a
 * line of the left column would, and reading the band column by column would put it in the wrong
 * place. Such a heading is recognised by its style (larger than the band's text, or in another
 * face) and by its surroundings: every other column has text above it and is empty beside it, and
 * either the columns of a new section start level with each other shortly below it, or (for the
 * band's last row) full-width text follows shortly below it. That row is taken out of the band,
 * which splits the band in two or ends it before the heading. A heading inside the left column has
 * text beside it in the right column, or columns below it that do not start level, so it stays.
 */
function splitAtSectionHeadings(rows: SegmentRow[], starts: number[], inBand: boolean[]): void {
  let i = 0;
  while (i < rows.length) {
    if (!inBand[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < rows.length && inBand[j]) j++;
    const sizes: number[] = [];
    const fonts = new Map<string, number>();
    for (let q = i; q < j; q++) {
      for (const s of (rows[q] as SegmentRow).segments) {
        sizes.push(s.size);
        fonts.set(s.font, (fonts.get(s.font) ?? 0) + countChars(s.text));
      }
    }
    const bodySize = median(sizes);
    const bodyFont = dominant(fonts, "");
    const columns = [0, ...starts].map((_, k) => columnExtents(rows, i, j, starts, k));
    const after = rows[j];
    const afterTop = after ? Math.min(...after.segments.map((s) => s.top)) : undefined;
    for (let r = i + 1; r < j; r++) {
      const row = rows[r] as SegmentRow;
      if (row.segments.some((s) => columnIndex(s, starts) > 0)) continue;
      const text = row.segments.map((s) => s.text).join(" ");
      const words = countWords(text);
      if (words === 0 || words > 15 || /[.,;]$/.test(text)) continue;
      const larger = row.size >= 1.1 * bodySize;
      const otherFace = row.segments.every((s) => s.font !== bodyFont);
      if (!larger && !otherFace) continue;
      const top = Math.min(...row.segments.map((s) => s.top));
      const bottom = Math.max(...row.segments.map((s) => s.bottom));
      const margin = 0.5 * row.size;
      const near = 3 * row.size;
      const others = columns.slice(1);
      const clear = others.every(
        (extents) =>
          extents.some((e) => e.bottom <= top - margin) &&
          !extents.some((e) => e.bottom > top - margin && e.top < bottom + margin),
      );
      if (!clear) continue;
      let separates: boolean;
      if (r === j - 1) {
        separates = afterTop !== undefined && afterTop >= bottom && afterTop - bottom <= near;
      } else {
        const firstBelow = (extents: Array<{ top: number }>) => {
          const tops = extents.map((e) => e.top).filter((t) => t >= bottom);
          return tops.length > 0 ? Math.min(...tops) : undefined;
        };
        const left = firstBelow(columns[0] ?? []);
        separates =
          left !== undefined &&
          left - bottom <= near &&
          others.every((extents) => {
            const t = firstBelow(extents);
            return t !== undefined && Math.abs(t - left) <= margin;
          });
      }
      if (separates) inBand[r] = false;
    }
    i = j;
  }
}

function makeLine(segments: Segment[], frame: Frame, group: number): Line {
  const sorted = [...segments].sort((a, b) => a.x0 - b.x0);
  const fonts = new Map<string, number>();
  const sizes = new Map<number, number>();
  let x0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const s of sorted) {
    for (const run of s.runs) {
      const n = countChars(run.text);
      fonts.set(run.font, (fonts.get(run.font) ?? 0) + n);
      sizes.set(sizeKey(run.size), (sizes.get(sizeKey(run.size)) ?? 0) + n);
    }
    x0 = Math.min(x0, s.x0);
    x1 = Math.max(x1, s.x1);
    top = Math.min(top, s.top);
    bottom = Math.max(bottom, s.bottom);
  }
  const first = sorted[0]?.runs[0];
  const size = dominant(sizes, first?.size ?? 10);
  const runs = sorted.flatMap((s) => s.runs);
  const baseRun = runs.find((r) => sizeKey(r.size) === size) ?? first;
  const lastRun = sorted[sorted.length - 1]?.runs.at(-1);
  const font = dominant(fonts, first?.font ?? "");
  let total = 0;
  for (const n of fonts.values()) total += n;
  return {
    pageNo: frame.pageNo,
    group,
    text: sorted.map((s) => s.text).join(" "),
    segments: sorted,
    x0,
    x1,
    top,
    bottom,
    base: baseRun?.base ?? bottom,
    size,
    font,
    fontShare: total > 0 ? (fonts.get(font) ?? 0) / total : 1,
    box: unionBox(sorted.map((s) => s.box)),
    dir: frame.dir,
    frameWidth: frame.width,
    frameHeight: frame.height,
    softHyphen: lastRun?.softHyphen ?? false,
  };
}

function orderRows(rows: SegmentRow[], frame: Frame, out: Line[], firstGroup: number): number {
  let group = firstGroup;
  const layout = findColumns(rows);
  if (layout.starts.length === 0) {
    for (const row of rows) out.push(makeLine(row.segments, frame, group));
    return rows.length > 0 ? group + 1 : group;
  }
  const inBand = bandRows(rows, layout);
  let i = 0;
  while (i < rows.length) {
    if (!inBand[i]) {
      while (i < rows.length && !inBand[i]) {
        out.push(makeLine((rows[i] as SegmentRow).segments, frame, group));
        i++;
      }
      group++;
      continue;
    }
    const columns: Segment[][][] = layout.starts.map(() => []);
    columns.push([]);
    while (i < rows.length && inBand[i]) {
      const byColumn = new Map<number, Segment[]>();
      for (const s of (rows[i] as SegmentRow).segments) {
        const k = columnIndex(s, layout.starts);
        const list = byColumn.get(k);
        if (list) list.push(s);
        else byColumn.set(k, [s]);
      }
      for (const [k, segments] of byColumn) columns[k]?.push(segments);
      i++;
    }
    for (const column of columns) {
      if (column.length === 0) continue;
      for (const segments of column) out.push(makeLine(segments, frame, group));
      group++;
    }
  }
  return group;
}

/** The lines of one page in reading order, running headers and footers included. */
export function pageLines(page: ParsedPage): Line[] {
  const byDir = new Map<TextDirection, FrameRun[]>();
  const chars = new Map<TextDirection, number>();
  for (const run of page.runs) {
    const text = normalizeText(run.str);
    if (text.trim() === "") continue;
    const list = byDir.get(run.dir);
    const fr = toFrame(run, text, page);
    if (list) list.push(fr);
    else byDir.set(run.dir, [fr]);
    chars.set(run.dir, (chars.get(run.dir) ?? 0) + text.length);
  }
  // The direction most of the page's text runs in is read first.
  const dirs = [...byDir.keys()].sort((a, b) => (chars.get(b) ?? 0) - (chars.get(a) ?? 0));
  const lines: Line[] = [];
  let group = 0;
  for (const dir of dirs) {
    const size = frameSize(dir, page);
    const frame: Frame = { pageNo: page.pageNo, dir, ...size };
    const rows: SegmentRow[] = clusterRows(dedupe(byDir.get(dir) ?? [])).map((r) => ({
      base: r.base,
      size: r.size,
      segments: splitSegments(r.runs),
    }));
    group = orderRows(
      rows.filter((r) => r.segments.length > 0),
      frame,
      lines,
      group,
    );
  }
  return lines;
}

// ---------- Running headers and footers ----------

/** Text with digits masked, so "Page 3 of 9" and "Page 4 of 9" compare equal. */
export function repeatKey(text: string): string {
  return text.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
}

/**
 * Lines that repeat near the top or bottom edge of many pages: running headers, footers and page
 * numbers. A line counts when it is among the first or last three lines of its page and lies in
 * the top or bottom 15% of the page; a text (digits masked) found on at least 40% of the pages
 * with text, and on at least two, is repeated.
 */
export function detectRepeatedLines(pages: Line[][]): Set<Line> {
  const counts = new Map<string, number>();
  const candidates: Array<{ line: Line; key: string }> = [];
  let pagesWithText = 0;
  for (const lines of pages) {
    if (lines.length === 0) continue;
    pagesWithText++;
    const byTop = [...lines].sort((a, b) => a.top - b.top);
    const edge = new Set([...byTop.slice(0, 3), ...byTop.slice(-3)]);
    const seen = new Set<string>();
    for (const line of edge) {
      const nearTop = line.bottom <= 0.15 * line.frameHeight;
      const nearBottom = line.top >= 0.85 * line.frameHeight;
      if (!nearTop && !nearBottom) continue;
      const key = `${nearTop ? "t" : "b"}|${repeatKey(line.text)}`;
      candidates.push({ line, key });
      if (!seen.has(key)) {
        seen.add(key);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
  }
  const threshold = Math.max(2, Math.ceil(0.4 * pagesWithText));
  const repeated = new Set<Line>();
  for (const { line, key } of candidates) {
    if ((counts.get(key) ?? 0) >= threshold) repeated.add(line);
  }
  return repeated;
}

// ---------- Paragraphs and headings ----------

export interface DocumentStats {
  /** Font size (half points) carrying most of the text. */
  bodySize: number;
  /** Faces carrying a large share of the text. */
  bodyFonts: Set<string>;
  /**
   * Usual distance between baselines inside a paragraph, by font size: the lower quartile of the
   * gaps between consecutive lines, because the gaps between paragraphs are larger and, in a short
   * document of short paragraphs, can be nearly as common as the line pitch itself.
   */
  pitch: Map<number, number>;
}

export function documentStats(lines: Line[]): DocumentStats {
  const sizes = new Map<number, number>();
  const fonts = new Map<string, number>();
  const gaps = new Map<number, number[]>();
  let total = 0;
  let prev: Line | undefined;
  for (const line of lines) {
    const n = countChars(line.text);
    total += n;
    sizes.set(sizeKey(line.size), (sizes.get(sizeKey(line.size)) ?? 0) + n);
    fonts.set(line.font, (fonts.get(line.font) ?? 0) + n);
    if (
      prev &&
      prev.pageNo === line.pageNo &&
      prev.group === line.group &&
      sizeKey(prev.size) === sizeKey(line.size)
    ) {
      const gap = line.base - prev.base;
      if (gap > 0.8 * line.size && gap < 3 * line.size) {
        const list = gaps.get(sizeKey(line.size));
        if (list) list.push(gap);
        else gaps.set(sizeKey(line.size), [gap]);
      }
    }
    prev = line;
  }
  const bodyFont = dominant(fonts, "");
  const bodyFonts = new Set<string>([bodyFont]);
  for (const [font, n] of fonts) if (total > 0 && n >= 0.2 * total) bodyFonts.add(font);
  const pitch = new Map<number, number>();
  for (const [size, list] of gaps) pitch.set(size, quantile(list, 0.25));
  return { bodySize: dominant(sizes, 10), bodyFonts, pitch };
}

/** A paragraph or heading: lines joined, with one layout entry per line. */
export interface Paragraph {
  text: string;
  /** One entry per line; offsets into `text`. */
  entries: LayoutEntry[];
  lines: Line[];
  pageNo: number;
  pageEnd: number;
  size: number;
  font: string;
  heading: boolean;
  /** A table caption ("Table 2 — Payment schedule …"); tables carry it in their context. */
  caption: boolean;
  /** The document's own title (the one heading in the largest size on the first page). */
  title: boolean;
  /** Heading level: lower is higher in the outline. 0 for body text. */
  level: number;
}

const TERMINAL = /[.!?:;]["'”’)\]]*$/;
const SENTENCE_END = /[.!?]["'”’)\]]*$/;
const LIST_START =
  /^(?:[•●○◦▪■□–—*-]\s|\(?(?:\d{1,3}|[a-z]|[ivxlc]{1,5})\)\s|(?:\d{1,3}(?:\.\d{1,3})*\.?|[A-Z]\.)\s+(?=[\p{Lu}(“"'‘]))/u;
const CAPS_HEADING =
  /^(?:\d{1,3}(?:\.\d{1,3})*\.?|[A-Z]\.|[IVXLC]+\.|(?:section|article|part|chapter|schedule|annex|appendix|exhibit)\s+[\dA-Z]+\.?)\s+[^a-z]{3,}$/i;
const CAPTION = /^(?:table|tab\.|figure|fig\.|chart|exhibit|graph|source|sources|note|notes)\b/i;

export function isListStart(text: string): boolean {
  return LIST_START.test(text);
}

/** "5. PAYMENT", "SCHEDULE 2 — CHARGES": numbered and set in capitals. */
function isCapsHeading(text: string): boolean {
  if (!CAPS_HEADING.test(text) || countWords(text) > 14) return false;
  const letters = text.replace(/[^\p{L}]/gu, "");
  return letters.length >= 3 && letters === letters.toUpperCase();
}

/** Depth of a heading's numbering: "5" → 1, "5.2" → 2, "Schedule 1" → 1, none → 0. */
export function numberingDepth(text: string): number {
  const numbered = /^(\d{1,3}(?:\.\d{1,3})*)\.?\s/.exec(text);
  if (numbered) return (numbered[1] ?? "").split(".").length;
  if (
    /^(?:section|article|part|chapter|schedule|annex|appendix|exhibit)\s+[\dA-Z]+\b/i.test(text)
  ) {
    return 1;
  }
  if (/^(?:[A-Z]|[IVXLC]+)\.\s/.test(text)) return 1;
  return 0;
}

interface GroupExtent {
  x0: number;
  x1: number;
}

function extents(lines: Line[]): Map<string, GroupExtent> {
  const map = new Map<string, GroupExtent>();
  for (const line of lines) {
    const key = `${line.pageNo}:${line.group}`;
    const e = map.get(key);
    if (e) {
      e.x0 = Math.min(e.x0, line.x0);
      e.x1 = Math.max(e.x1, line.x1);
    } else {
      map.set(key, { x0: line.x0, x1: line.x1 });
    }
  }
  return map;
}

function isShort(line: Line, groups: Map<string, GroupExtent>): boolean {
  const e = groups.get(`${line.pageNo}:${line.group}`);
  if (!e) return false;
  return line.x1 < e.x1 - 0.12 * (e.x1 - e.x0);
}

/** Set (almost) entirely in one face; a line with a bold lead-in is not. */
function pure(line: Line): boolean {
  return line.fontShare >= 0.9;
}

/**
 * Same size, and the same face unless one of the lines mixes faces: a paragraph that opens with
 * a bold lead-in ("Supply chain disruption. Most of our…") is still one paragraph.
 */
function sameStyle(a: Line, b: Line): boolean {
  if (Math.abs(a.size - b.size) > 0.1 * Math.max(a.size, b.size)) return false;
  return a.font === b.font || !pure(a) || !pure(b);
}

/** Whether `next`, the first line of a new column or page, continues the paragraph of `prev`. */
function continuesAcrossBreak(prev: Line, next: Line, groups: Map<string, GroupExtent>): boolean {
  if (!sameStyle(prev, next)) return false;
  if (/:$/.test(prev.text)) return false;
  if (isListStart(next.text) || isCapsHeading(next.text)) return false;
  if (SENTENCE_END.test(prev.text)) {
    // Balanced columns break a paragraph after any line, so at a column break (the next line is
    // at the top of a column to the right, on the same page) a full line that ends a sentence
    // usually runs on; a paragraph's own last line is usually short, and a new paragraph may be
    // indented. Across a page break nothing tells the two apart, so a sentence end ends it there.
    const columnBreak = prev.pageNo === next.pageNo && next.top < prev.top && next.x0 > prev.x0;
    if (!columnBreak || isShort(prev, groups)) return false;
    const extent = groups.get(`${next.pageNo}:${next.group}`);
    return extent === undefined || next.x0 - extent.x0 <= 0.8 * next.size;
  }
  return /^\p{Ll}/u.test(next.text) || /[,\-\u2010(]$/.test(prev.text);
}

function startsBlock(
  prev: Line,
  line: Line,
  stats: DocumentStats,
  groups: Map<string, GroupExtent>,
): boolean {
  if (prev.pageNo !== line.pageNo || prev.group !== line.group) {
    return !continuesAcrossBreak(prev, line, groups);
  }
  if (!sameStyle(prev, line)) return true;
  if (isCapsHeading(line.text) || isCapsHeading(prev.text)) return true;
  const pitch = stats.pitch.get(sizeKey(prev.size)) ?? 1.25 * prev.size;
  const gap = line.base - prev.base;
  if (gap > 1.3 * pitch || gap < 0.5 * prev.size) return true;
  const prevEnds = TERMINAL.test(prev.text);
  if (isListStart(line.text) && (prevEnds || isShort(prev, groups))) return true;
  // A first-line indent after a finished sentence starts a paragraph.
  if (prevEnds && line.x0 - prev.x0 > 0.8 * line.size) return true;
  // So does a short last line, in documents without paragraph spacing.
  if (prevEnds && isShort(prev, groups) && /^["“‘(]?[\p{Lu}\p{N}]/u.test(line.text)) return true;
  return false;
}

/** Joins lines into one string, recording each line's span. */
function assemble(
  lines: Line[],
  vocabulary: ReadonlySet<string>,
): {
  text: string;
  entries: LayoutEntry[];
} {
  let text = "";
  const entries: LayoutEntry[] = [];
  let prev: Line | undefined;
  for (const line of lines) {
    const lineText = line.text.trim();
    if (lineText === "") continue;
    if (prev) {
      const join = hyphenJoin(text, lineText, vocabulary, prev.softHyphen);
      const last = entries[entries.length - 1];
      if (join === "drop") {
        if (/[-\u2010]$/.test(text) && last && last.e - last.s > 1) {
          text = text.slice(0, -1);
          last.e -= 1;
        }
      } else if (join === "space") {
        text += " ";
      }
    }
    const s = text.length;
    text += lineText;
    entries.push(entryFor(line, s, text.length));
    prev = line;
  }
  return { text, entries };
}

export function entryFor(line: Line, s: number, e: number): LayoutEntry {
  const entry: LayoutEntry = { s, e, p: line.pageNo, ...line.box };
  if (line.dir !== 0) entry.d = line.dir;
  return entry;
}

function isHeading(p: Paragraph, stats: DocumentStats): boolean {
  const text = p.text;
  const words = countWords(text);
  if (words === 0 || words > 20 || p.lines.length > 3) return false;
  if (CAPTION.test(text) || /[,;]$/.test(text)) return false;
  const endsWithPeriod = /[.!?]["'”’)]*$/.test(text);
  if (endsWithPeriod) return false;
  if (p.size >= stats.bodySize * 1.12) return true;
  // Set apart by its face alone: every line entirely in a face the body text does not use.
  const ownFace = p.lines.every((l) => pure(l) && !stats.bodyFonts.has(l.font));
  if (ownFace && p.size >= stats.bodySize * 0.95 && words <= 15) return true;
  return isCapsHeading(text);
}

/**
 * Groups lines (in reading order, tables already taken out) into paragraphs and headings. Lines
 * are separated by a space, or joined across a line-end hyphen as `hyphenJoin` decides.
 */
export function buildParagraphs(
  lines: Line[],
  stats: DocumentStats,
  vocabulary: ReadonlySet<string>,
): Paragraph[] {
  const groups = extents(lines);
  const blocks: Line[][] = [];
  let current: Line[] = [];
  for (const line of lines) {
    const prev = current[current.length - 1];
    if (prev && startsBlock(prev, line, stats, groups)) {
      blocks.push(current);
      current = [];
    }
    current.push(line);
  }
  if (current.length > 0) blocks.push(current);

  const paragraphs: Paragraph[] = [];
  for (const block of blocks) {
    const { text, entries } = assemble(block, vocabulary);
    if (text === "") continue;
    const sizes = new Map<number, number>();
    const fonts = new Map<string, number>();
    for (const line of block) {
      const n = countChars(line.text);
      sizes.set(sizeKey(line.size), (sizes.get(sizeKey(line.size)) ?? 0) + n);
      fonts.set(line.font, (fonts.get(line.font) ?? 0) + n);
    }
    const first = block[0] as Line;
    const paragraph: Paragraph = {
      text,
      entries,
      lines: block,
      pageNo: first.pageNo,
      pageEnd: (block[block.length - 1] as Line).pageNo,
      size: dominant(sizes, first.size),
      font: dominant(fonts, first.font),
      heading: false,
      caption: CAPTION_LINE.test(text) && countWords(text) <= 30,
      title: false,
      level: 0,
    };
    paragraph.heading = isHeading(paragraph, stats);
    paragraphs.push(paragraph);
  }
  return paragraphs;
}

/**
 * Heading levels over all of a document's paragraphs: rank of the heading's size among heading
 * sizes (largest first), then numbering depth, so "5.2" sits under "5." of the same size. The one
 * heading set in the largest size, when it is on the first page, is the document's title and
 * stays out of heading paths.
 */
export function assignLevels(paragraphs: Paragraph[]): void {
  const headings = paragraphs.filter((p) => p.heading);
  if (headings.length === 0) return;
  const sizes = [...new Set(headings.map((h) => sizeKey(h.size)))].sort((a, b) => b - a);
  for (const h of headings) {
    h.level = sizes.indexOf(sizeKey(h.size)) * 10 + Math.max(1, numberingDepth(h.text));
  }
  const largest = sizes[0];
  const inLargest = headings.filter((h) => sizeKey(h.size) === largest);
  const firstPage = paragraphs[0]?.pageNo;
  const only = inLargest[0];
  if (inLargest.length === 1 && only && only.pageNo === firstPage && headings.length > 1) {
    only.title = true;
  }
}
