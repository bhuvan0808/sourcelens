// Stage 4 (tables): table regions from aligned segments, with header, units, caption, wrapped
// cells, continuation across a page break and a confidence score.
//
// A region starts at a line with two or more segments and grows while each next line either adds
// segments without merging columns (the union of segment intervals keeps its gaps) or is a single
// wrapped fragment sitting inside one column. Three or more multi-segment lines over two or more
// columns make a table, unless it is a list (a marker column beside a text column). A table that
// ends its page is offered the first lines of the next page; lines that fit its columns continue
// it, and a repeated header row there is dropped. A table whose first rows end a page, too few to
// be found there, is found in the last lines of that page read together with the next page.
import {
  countChars,
  countWords,
  type Line,
  median,
  repeatKey,
  type Segment,
  unionBox,
} from "./layout.js";
import { hyphenJoin } from "./normalize.js";
import type { Box, TextDirection } from "./types.js";

export interface Interval {
  x0: number;
  x1: number;
}

export interface TableRow {
  /** One value per column; "" for an empty cell. */
  cells: string[];
  pageNo: number;
  box: Box;
  dir: TextDirection;
  lines: Line[];
}

export interface Table {
  columns: Interval[];
  /** Label of each column ("" when a column has none). */
  header: string[];
  hasHeader: boolean;
  rows: TableRow[];
  caption: string | null;
  units: string | null;
  /** 0..1, from column alignment and row consistency. */
  confidence: number;
  pageNo: number;
  pageEnd: number;
  /** Every line the table was built from, header rows included. */
  lines: Line[];
}

/** A table being assembled: it may continue on the next page. */
export interface TableDraft {
  columns: Interval[];
  headerLines: Line[];
  bodyLines: Line[];
  caption: string | null;
}

export interface DetectedTable {
  /** Range of the table's lines in the input, [start, end). */
  start: number;
  end: number;
  draft: TableDraft;
}

const NUMERIC = /^[-–−+(]?\s*[£$€¥]?\s*\d[\d,.\s]*\s*(?:%|p|x|m|bn|k)?\)?$/i;
const DASH_CELL = /^[-–—]$/;
const CAPTION = /^(?:table|tab\.)\s*[\dIVXA-Z]+\b/i;
const MARKER =
  /^(?:[•●○◦▪■□–—*-]|\(?(?:\d{1,3}|[a-z]|[ivxlc]{1,5})[.)]|\d{1,3}(?:\.\d{1,3})*\.?|[A-Z]\.)$/i;
const UNIT_CELL =
  /^\(?\s*(?:[£$€¥]\s?(?:'?000s?|k|m|bn|millions?|billions?|thousands?)?|(?:EUR|GBP|USD|CHF|JPY|CAD|AUD|SEK|NOK|DKK)(?:\s?(?:'?000s?|k|m|bn|millions?|billions?|thousands?))?|%|per cent|percent|units?|kg|tonnes?|hours?|days?|months?|years?)\s*\)?$/i;

export function isNumericCell(text: string): boolean {
  const t = text.trim();
  return t !== "" && (NUMERIC.test(t) || DASH_CELL.test(t));
}

function addToColumns(columns: Interval[], segments: Segment[], tol: number): Interval[] {
  const all = [
    ...columns.map((c) => ({ x0: c.x0, x1: c.x1 })),
    ...segments.map((s) => ({ x0: s.x0, x1: s.x1 })),
  ].sort((a, b) => a.x0 - b.x0);
  const merged: Interval[] = [];
  for (const iv of all) {
    const last = merged[merged.length - 1];
    if (last && iv.x0 <= last.x1 + tol) last.x1 = Math.max(last.x1, iv.x1);
    else merged.push({ ...iv });
  }
  return merged;
}

/**
 * The column a segment belongs to, or -1 when it reaches into a neighbouring column or lies far
 * from any. A cell may be wider than the cells seen so far, as long as it stays in its own slot.
 */
function slotOf(s: Segment, columns: Interval[]): number {
  const k = columnOf(s, columns);
  const column = columns[k];
  if (!column) return -1;
  const tol = 0.25 * s.size;
  const prev = columns[k - 1];
  const next = columns[k + 1];
  if (prev && s.x0 < prev.x1 + tol) return -1;
  if (next && s.x1 > next.x0 - tol) return -1;
  if (s.x1 < column.x0 - 2 * s.size || s.x0 > column.x1 + 2 * s.size) return -1;
  return k;
}

/** Column of a segment: the interval it overlaps most (or is nearest to). */
export function columnOf(s: Segment, columns: Interval[]): number {
  let best = 0;
  let bestOverlap = Number.NEGATIVE_INFINITY;
  columns.forEach((c, j) => {
    const overlap = Math.min(s.x1, c.x1) - Math.max(s.x0, c.x0);
    if (overlap > bestOverlap) {
      best = j;
      bestOverlap = overlap;
    }
  });
  return best;
}

function cellsFor(line: Line, columns: Interval[], vocabulary: ReadonlySet<string>): string[] {
  const cells = columns.map(() => "");
  for (const s of line.segments) {
    const j = columnOf(s, columns);
    cells[j] = cells[j] ? joinCell(cells[j] ?? "", s.text, vocabulary) : s.text;
  }
  return cells;
}

function joinCell(left: string, right: string, vocabulary: ReadonlySet<string>): string {
  const join = hyphenJoin(left, right, vocabulary);
  if (join === "keep") return `${left}${right}`;
  if (join === "drop") return `${left.slice(0, -1)}${right}`;
  return `${left} ${right}`;
}

function looksLikeList(lines: Line[], columns: Interval[]): boolean {
  if (columns.length !== 2) return false;
  const multi = lines.filter((l) => l.segments.length >= 2);
  const markers = multi.filter((l) => MARKER.test(l.segments[0]?.text.trim() ?? "")).length;
  return markers >= 0.7 * multi.length;
}

/** Two or three columns of running text side by side: a page layout, not a table. */
function looksLikeText(lines: Line[], columns: Interval[]): boolean {
  if (columns.length > 3) return false;
  let prose = 0;
  for (let j = 0; j < columns.length; j++) {
    const cells = lines.flatMap((l) => l.segments.filter((s) => columnOf(s, columns) === j));
    if (
      cells.length > 0 &&
      cells.filter((s) => countWords(s.text) >= 5).length >= 0.6 * cells.length
    ) {
      prose++;
    }
  }
  return prose >= 2;
}

/** Whether every segment of the line sits in its own column of the table. */
function fitsColumns(line: Line, columns: Interval[]): boolean {
  const used = new Set<number>();
  for (const s of line.segments) {
    const k = slotOf(s, columns);
    if (k < 0 || used.has(k)) return false;
    used.add(k);
  }
  return line.segments.length > 0;
}

function gapBetween(upper: Line, lower: Line): number {
  return lower.top - upper.bottom;
}

function findCaption(lines: Line[], start: number, end: number): string | null {
  const first = lines[start] as Line;
  for (let k = start - 1; k >= Math.max(0, start - 3); k--) {
    const line = lines[k] as Line;
    const below = lines[k + 1] as Line;
    if (gapBetween(line, below) > 3 * Math.max(line.size, below.size)) break;
    if (CAPTION.test(line.text)) return line.text;
  }
  const prev = lines[start - 1];
  if (
    prev &&
    prev.segments.length === 1 &&
    countWords(prev.text) <= 15 &&
    !/[.;,]$/.test(prev.text) &&
    gapBetween(prev, first) <= 2 * prev.size
  ) {
    return prev.text;
  }
  for (let k = end; k < Math.min(lines.length, end + 2); k++) {
    const line = lines[k] as Line;
    const above = lines[k - 1] as Line;
    if (gapBetween(above, line) > 3 * line.size) break;
    if (CAPTION.test(line.text)) return line.text;
  }
  return null;
}

function dominantFont(lines: Line[]): string {
  const fonts = new Map<string, number>();
  for (const l of lines) fonts.set(l.font, (fonts.get(l.font) ?? 0) + countChars(l.text));
  let best = "";
  let bestN = -1;
  for (const [font, n] of fonts) {
    if (n > bestN) {
      best = font;
      bestN = n;
    }
  }
  return best;
}

/** A column label that looks like a number: a year or a period, perhaps with a unit ("2026 £m"). */
const PERIOD_LABEL =
  /^(?:FY\s?|H[12]\s|Q[1-4]\s)?(?:19|20)\d{2}(?:[/–-]\d{2,4})?(?:\s*\(?(?:[£$€¥%]|EUR|GBP|USD)[a-z]*\)?)?$/i;

/**
 * Number of leading lines that form the header: a first row in another face, or a first row of
 * labels above a column of numbers.
 */
function headerLength(lines: Line[], columns: Interval[], vocabulary: ReadonlySet<string>): number {
  const first = lines[0];
  const rest = lines.slice(1);
  if (!first || rest.length === 0) return 0;
  const bodyFont = dominantFont(rest);
  const firstCells = cellsFor(first, columns, vocabulary);
  const textOnly = firstCells.every((c) => c === "" || !isNumericCell(c) || PERIOD_LABEL.test(c));
  if (!textOnly) return 0;
  const otherFace = first.font !== bodyFont;
  const numericColumn = columns.some((_, j) => {
    const values = rest
      .map((l) => cellsFor(l, columns, vocabulary)[j] ?? "")
      .filter((v) => v !== "");
    return values.length >= 2 && values.filter(isNumericCell).length >= 0.6 * values.length;
  });
  if (!otherFace && !numericColumn) return 0;
  let n = 1;
  if (otherFace) {
    // A header that wraps: further lines in the header's face, tight below it.
    while (n < lines.length - 1) {
      const line = lines[n] as Line;
      const above = lines[n - 1] as Line;
      if (line.font !== first.font || gapBetween(above, line) > 0.6 * line.size) break;
      n++;
    }
  }
  return n;
}

/**
 * Table regions among the lines of one flow group (lines of one page column, in reading order).
 */
export function detectTables(lines: Line[], vocabulary: ReadonlySet<string>): DetectedTable[] {
  const found: DetectedTable[] = [];
  let i = 0;
  while (i < lines.length) {
    const startLine = lines[i] as Line;
    if (startLine.segments.length < 2) {
      i++;
      continue;
    }
    let columns = addToColumns([], startLine.segments, 0.3 * startLine.size);
    if (columns.length < 2) {
      i++;
      continue;
    }
    let end = i + 1;
    let multi = 1;
    while (end < lines.length) {
      const line = lines[end] as Line;
      const prev = lines[end - 1] as Line;
      const size = Math.max(line.size, prev.size);
      const gap = gapBetween(prev, line);
      if (gap > 1.6 * size) break;
      const next = addToColumns(columns, line.segments, 0.3 * line.size);
      if (next.length < columns.length) break;
      if (line.segments.length >= 2) {
        columns = next;
        multi++;
        end++;
        continue;
      }
      const segment = line.segments[0];
      if (!segment) break;
      // A single fragment is wrapped cell text, or a label row ("Current assets"), possibly in a
      // column the header left empty. It must sit tight under the line above or have a full row
      // after it.
      if (slotOf(segment, columns) < 0 && next.length !== columns.length + 1) break;
      const following = lines[end + 1];
      const rowFollows =
        following !== undefined &&
        following.segments.length >= 2 &&
        gapBetween(line, following) <= 1.6 * size &&
        addToColumns(next, following.segments, 0.3 * following.size).length >= next.length;
      if (gap > 0.6 * size && !rowFollows) break;
      columns = next;
      end++;
    }
    const region = lines.slice(i, end);
    if (
      multi >= 3 &&
      columns.length >= 2 &&
      !looksLikeList(region, columns) &&
      !looksLikeText(region, columns)
    ) {
      const headerCount = headerLength(region, columns, vocabulary);
      found.push({
        start: i,
        end,
        draft: {
          columns,
          headerLines: region.slice(0, headerCount),
          bodyLines: region.slice(headerCount),
          caption: findCaption(lines, i, end),
        },
      });
      i = end;
    } else {
      i++;
    }
  }
  return found;
}

/**
 * Continues a table that ended the previous page with the first lines of this page's first flow
 * group. Returns how many lines were taken (0 when the table does not continue). A repeated header
 * row is taken and dropped.
 */
export function continueTable(draft: TableDraft, lines: Line[]): number {
  let i = 0;
  const header = draft.headerLines;
  if (header.length > 0) {
    let k = 0;
    while (
      k < header.length &&
      i + k < lines.length &&
      repeatKey((lines[i + k] as Line).text) === repeatKey((header[k] as Line).text)
    ) {
      k++;
    }
    if (k === header.length) i += k;
  }
  const accepted: Line[] = [];
  let columns = draft.columns;
  while (i < lines.length) {
    const line = lines[i] as Line;
    const prev = i > 0 ? lines[i - 1] : undefined;
    const size = Math.max(line.size, prev?.size ?? 0);
    const gap = prev ? gapBetween(prev, line) : 0;
    if (prev && gap > 1.6 * size) break;
    if (!fitsColumns(line, columns)) break;
    if (line.segments.length < 2) {
      if (accepted.length === 0) break;
      const following = lines[i + 1];
      const rowFollows =
        following !== undefined &&
        following.segments.length >= 2 &&
        fitsColumns(following, columns);
      if (gap > 0.6 * size && !rowFollows) break;
    }
    const widened = addToColumns(columns, line.segments, 0.3 * line.size);
    if (widened.length !== columns.length) break;
    columns = widened;
    accepted.push(line);
    i++;
  }
  if (!accepted.some((l) => l.segments.length >= 2)) return 0;
  draft.columns = columns;
  draft.bodyLines.push(...accepted);
  return i;
}

/**
 * Drops header rows repeated at the top of a later page, in a table found across a page break
 * (its first lines end one page, the rest start the next).
 */
export function dropRepeatedHeader(draft: TableDraft): void {
  const header = draft.headerLines;
  const lastHeader = header[header.length - 1];
  if (!lastHeader) return;
  const keys = header.map((l) => repeatKey(l.text));
  const lines = draft.bodyLines;
  const body: Line[] = [];
  let k = 0;
  while (k < lines.length) {
    const line = lines[k] as Line;
    const prev = body[body.length - 1] ?? lastHeader;
    const repeated =
      line.pageNo !== prev.pageNo &&
      keys.every((key, q) => {
        const candidate = lines[k + q];
        return candidate !== undefined && repeatKey(candidate.text) === key;
      });
    if (repeated) {
      k += keys.length;
      continue;
    }
    body.push(line);
    k++;
  }
  draft.bodyLines = body;
}

/** Units declared in a caption: "(amounts in EUR, …)", "(£m)", "(GBP per 1,000 units)". */
export function unitsFromCaption(caption: string | null): string | null {
  if (!caption) return null;
  const stated =
    /\b(?:amounts?|figures?|values?|prices?|numbers?)\s+(?:are\s+)?(?:in|stated in|shown in|expressed in|given in)\s+([^,;)]+)/i.exec(
      caption,
    );
  if (stated?.[1]) return stated[1].trim();
  const paren = /\(\s*((?:[£$€¥]|EUR|GBP|USD|CHF|JPY|CAD|AUD)[^,;)]*|%|per cent)\s*[,;)]/i.exec(
    caption,
  );
  if (paren?.[1]) return paren[1].trim();
  return null;
}

function stripParens(text: string): string {
  return text.replace(/^\(\s*/, "").replace(/\s*\)$/, "");
}

function share(values: number[], tol: number): number {
  if (values.length === 0) return 0;
  const m = median(values);
  return values.filter((v) => Math.abs(v - m) <= tol).length / values.length;
}

function scoreTable(
  bodyLines: Line[],
  rows: TableRow[],
  columns: Interval[],
  hasHeader: boolean,
): number {
  if (rows.length === 0) return 0;
  const tol = 0.35 * median(bodyLines.map((l) => l.size));
  let alignSum = 0;
  let alignCount = 0;
  for (let j = 0; j < columns.length; j++) {
    const segments = bodyLines.flatMap((l) => l.segments.filter((s) => columnOf(s, columns) === j));
    if (segments.length < 2) continue;
    const score = Math.max(
      share(
        segments.map((s) => s.x0),
        tol,
      ),
      share(
        segments.map((s) => s.x1),
        tol,
      ),
      share(
        segments.map((s) => (s.x0 + s.x1) / 2),
        tol,
      ),
    );
    alignSum += score * segments.length;
    alignCount += segments.length;
  }
  const alignment = alignCount > 0 ? alignSum / alignCount : 0;
  const expected = columns.map(
    (_, j) => rows.filter((r) => (r.cells[j] ?? "") !== "").length >= 0.5 * rows.length,
  );
  const consistent =
    rows.filter((r) => r.cells.every((c, j) => !expected[j] || c !== "")).length / rows.length;
  let confidence = 0.5 * alignment + 0.5 * consistent;
  if (!hasHeader) confidence *= 0.85;
  if (rows.length < 3) confidence *= 0.85;
  return Math.round(Math.min(1, Math.max(0, confidence)) * 100) / 100;
}

/**
 * Builds the final table: header labels (with a units row folded in), rows with wrapped lines
 * merged into the row above, caption units and the confidence score.
 */
export function finalizeTable(draft: TableDraft, vocabulary: ReadonlySet<string>): Table {
  const columns = draft.columns;
  const header = columns.map(() => "");
  for (const line of draft.headerLines) {
    cellsFor(line, columns, vocabulary).forEach((c, j) => {
      if (c) header[j] = header[j] ? joinCell(header[j] ?? "", c, vocabulary) : c;
    });
  }
  let body = draft.bodyLines;
  let units = unitsFromCaption(draft.caption);
  const firstBody = body[0];
  if (draft.headerLines.length > 0 && firstBody && body.length > 1) {
    const cells = cellsFor(firstBody, columns, vocabulary);
    const filled = cells.filter((c) => c !== "");
    if (filled.length > 0 && filled.every((c) => UNIT_CELL.test(c))) {
      cells.forEach((c, j) => {
        if (!c) return;
        const unit = stripParens(c);
        header[j] = header[j] ? `${header[j]} (${unit})` : unit;
      });
      const distinct = new Set(filled.map(stripParens));
      if (!units && distinct.size === 1) units = [...distinct][0] ?? null;
      body = body.slice(1);
    }
  }
  for (let j = 0; j < header.length; j++) header[j] = (header[j] ?? "").replace(/:\s*$/, "");

  const multiGaps: number[] = [];
  for (let k = 1; k < body.length; k++) {
    const a = body[k - 1] as Line;
    const b = body[k] as Line;
    if (a.pageNo === b.pageNo && a.segments.length >= 2 && b.segments.length >= 2) {
      multiGaps.push(gapBetween(a, b));
    }
  }
  const rowGap = median(multiGaps);

  const rows: TableRow[] = [];
  let prevLine: Line | undefined;
  for (const line of body) {
    const cells = cellsFor(line, columns, vocabulary);
    const last = rows[rows.length - 1];
    if (
      last &&
      prevLine &&
      prevLine.pageNo === line.pageNo &&
      continuesRow(line, prevLine, cells, last, rowGap)
    ) {
      cells.forEach((c, j) => {
        if (c) last.cells[j] = last.cells[j] ? joinCell(last.cells[j] ?? "", c, vocabulary) : c;
      });
      last.box = unionBox([last.box, line.box]);
      last.lines.push(line);
    } else {
      rows.push({ cells, pageNo: line.pageNo, box: line.box, dir: line.dir, lines: [line] });
    }
    prevLine = line;
  }

  const hasHeader = draft.headerLines.length > 0;
  const lines = [...draft.headerLines, ...draft.bodyLines];
  return {
    columns,
    header,
    hasHeader,
    rows,
    caption: draft.caption,
    units,
    confidence: scoreTable(body, rows, columns, hasHeader),
    pageNo: lines[0]?.pageNo ?? 1,
    pageEnd: lines[lines.length - 1]?.pageNo ?? 1,
    lines,
  };
}

/** Whether a line is wrapped text of the row above rather than a row of its own. */
function continuesRow(
  line: Line,
  prev: Line,
  cells: string[],
  row: TableRow,
  rowGap: number,
): boolean {
  const filled = cells.filter((c) => c !== "");
  if (filled.length === 0) return true;
  if (filled.every(isNumericCell)) return false;
  const gap = gapBetween(prev, line);
  if (rowGap > 0.35 * line.size) return gap < 0.6 * rowGap;
  // Rows without padding: only a line with an empty first cell and fewer values continues.
  const rowFilled = row.cells.filter((c) => c !== "").length;
  return cells[0] === "" && filled.length < rowFilled;
}

/** A row as text: "Header: value; Header: value". Empty cells are left out. */
export function formatRow(header: string[], cells: string[]): string {
  const parts: string[] = [];
  cells.forEach((cell, j) => {
    if (!cell) return;
    const label = header[j] ?? "";
    parts.push(label ? `${label}: ${cell}` : cell);
  });
  return parts.join("; ");
}
