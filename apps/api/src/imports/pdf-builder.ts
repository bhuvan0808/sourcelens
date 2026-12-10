// Lays converted document blocks out as a PDF (A4, standard fonts) so every source is indexed,
// read, cited and deleted like an uploaded PDF. Block text is untrusted document data: it is only
// drawn on pages, never interpreted (CLAUDE.md invariant 11).
//
// The layout is made for our own extractor (ingest/layout.ts and ingest/tables.ts) as much as for
// the eye:
// - every line is drawn as one text run per block, so lines come back whole and in order;
// - paragraphs are separated by more than 1.3 line pitches, so they come back as paragraphs;
// - list markers sit less than one em before their text, so a list item stays one line;
// - table cells are padded so the text of two neighbouring cells is always more than one em
//   apart (the extractor splits segments there), the cells of a row share a baseline, and rows
//   are close enough to be read as one table; the header row is repeated on every page;
// - table rows stay out of the top and bottom 15% of a page, where the extractor drops lines that
//   repeat across pages (rows that differ only in digits would look like page numbers);
// - a table too wide for the page becomes a list of "Header: value; Header: value" records;
// - "Page n of N" is drawn only on documents of two or more pages, where the extractor removes it
//   as a repeated line.
import { type DocBlock, PLAN_LIMITS } from "@sourcelens/shared";
import { PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from "pdf-lib";
import { HttpError } from "../lib/errors.js";
import { toWinAnsi } from "./winansi.js";

export interface BuiltPdf {
  bytes: Uint8Array;
  pageCount: number;
  /** Characters the standard fonts cannot draw, replaced with "?". */
  replacedChars: number;
}

// ---------- Page geometry and type (points) ----------

/**
 * No plan accepts more pages than this, so layout stops here (413 too_large) instead of building
 * a PDF nobody can add. Short lines (code, CSV) can turn 1.5 million characters into thousands.
 */
export const MAX_PAGES = Math.max(PLAN_LIMITS.user.maxPages, PLAN_LIMITS.guest.maxPages);

/** A4 portrait. */
export const PAGE_WIDTH = 595.28;
export const PAGE_HEIGHT = 841.89;
const MARGIN = 56;
const CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN;
const TOP = PAGE_HEIGHT - MARGIN;
const BOTTOM = MARGIN;
/**
 * The extractor takes text that repeats in the top or bottom 15% of many pages for running
 * headers and footers and drops it (ingest/layout.ts detectRepeatedLines, digits ignored). Table
 * rows often differ only in their digits, so table rows are kept out of those bands.
 */
const EDGE_BAND = Math.ceil(PAGE_HEIGHT * 0.15) + 2;
const TABLE_TOP = PAGE_HEIGHT - EDGE_BAND;
const TABLE_BOTTOM = EDGE_BAND;

interface TextStyle {
  size: number;
  leading: number;
}

const TITLE: TextStyle = { size: 20, leading: 26 };
const SOURCE: TextStyle = { size: 9, leading: 12.5 };
const BODY: TextStyle = { size: 10.5, leading: 15 };
const CODE: TextStyle = { size: 9.5, leading: 13 };
const HEADINGS: Record<1 | 2 | 3, TextStyle> = {
  1: { size: 18, leading: 23 },
  2: { size: 14, leading: 18.5 },
  3: { size: 12, leading: 16 },
};
const FOOTER_SIZE = 8;

/**
 * Space after a paragraph, list, quote, code block or table. The extractor starts a paragraph
 * where the baseline gap passes 1.3 times the usual line pitch, which list items (15 + 2 pt)
 * can raise to 17 pt: 15 + 10 = 25 pt clears 22.1 pt.
 */
const BLOCK_GAP = 10;
/** Space between two list items. */
const ITEM_GAP = 2;
/** A heading is kept on the page only if this many body lines fit under it. */
const KEEP_WITH_HEADING = 2;
/** Room a table needs under its heading: the header row and the first row. */
const TABLE_START = 48;

const QUOTE_INDENT = 16;
const CODE_PAD = 8;
/** A table whose cells would be narrower than this (and than their text) becomes a list. */
const MIN_CELL_TEXT_WIDTH = 36;
/** Horizontal cell padding: neighbouring cells' text is always 2 * CELL_PAD_X apart. */
const CELL_PAD_X = 6;
const CELL_PAD_Y = 4;
/** Courier glyphs are all 600 units wide. */
const COURIER_ADVANCE = 0.6;

const INK = rgb(0.11, 0.11, 0.13);
const MUTED = rgb(0.4, 0.4, 0.44);
const RULE = rgb(0.62, 0.62, 0.66);
const SHADE = rgb(0.95, 0.95, 0.96);

/** Distance from the top of a line box to its baseline, with the glyphs centred in the box. */
function baselineOffset(style: TextStyle): number {
  return (style.leading - style.size) / 2 + style.size * 0.8;
}

// ---------- Measuring and wrapping ----------

/**
 * Text widths from the font's glyph widths. pdf-lib's widthOfTextAtSize adds kerning, which
 * drawText does not apply, so widths are summed per character instead (and cached).
 */
class Metrics {
  private readonly unit = new Map<string, number>();

  constructor(readonly font: PDFFont) {}

  width(text: string, size: number): number {
    let total = 0;
    for (const ch of text) {
      let w = this.unit.get(ch);
      if (w === undefined) {
        w = this.font.widthOfTextAtSize(ch, 1000);
        this.unit.set(ch, w);
      }
      total += w;
    }
    return (total * size) / 1000;
  }
}

/** Splits a word that is wider than the line into pieces that fit, character by character. */
function breakWord(word: string, maxWidth: number, metrics: Metrics, size: number): string[] {
  const pieces: string[] = [];
  let piece = "";
  let width = 0;
  for (const ch of word) {
    const w = metrics.width(ch, size);
    if (piece !== "" && width + w > maxWidth) {
      pieces.push(piece);
      piece = "";
      width = 0;
    }
    piece += ch;
    width += w;
  }
  if (piece !== "") pieces.push(piece);
  return pieces;
}

/**
 * Wraps text to lines no wider than maxWidth. Line feeds are kept as line breaks; runs of spaces
 * and tabs become one space; a word wider than the line is broken. An empty line is "".
 */
function wrapText(text: string, maxWidth: number, metrics: Metrics, size: number): string[] {
  const lines: string[] = [];
  const space = metrics.width(" ", size);
  for (const hardLine of text.split("\n")) {
    const words = hardLine.split(/[ \t]+/).filter((w) => w !== "");
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let line = "";
    let width = 0;
    for (const word of words) {
      const w = metrics.width(word, size);
      if (line !== "" && width + space + w <= maxWidth) {
        line += ` ${word}`;
        width += space + w;
        continue;
      }
      if (line !== "") lines.push(line);
      if (w <= maxWidth) {
        line = word;
        width = w;
        continue;
      }
      const pieces = breakWord(word, maxWidth, metrics, size);
      lines.push(...pieces.slice(0, -1));
      line = pieces[pieces.length - 1] ?? "";
      width = metrics.width(line, size);
    }
    if (line !== "") lines.push(line);
  }
  return lines;
}

/** Expands tabs to stops every four columns. */
function expandTabs(line: string): string {
  if (!line.includes("\t")) return line;
  let out = "";
  for (const ch of line) {
    if (ch === "\t") out += " ".repeat(4 - (Array.from(out).length % 4));
    else out += ch;
  }
  return out;
}

/** Wraps code to a fixed number of characters per line, keeping its indentation. */
function wrapCode(text: string, maxChars: number): string[] {
  const lines: string[] = [];
  for (const raw of text.split("\n")) {
    const chars = Array.from(expandTabs(raw).trimEnd());
    if (chars.length === 0) {
      lines.push("");
      continue;
    }
    for (let i = 0; i < chars.length; i += maxChars) {
      lines.push(chars.slice(i, i + maxChars).join(""));
    }
  }
  return lines;
}

/** Trims a block's text and keeps at most one blank line in a row. */
function tidy(text: string): string {
  return text
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+|\n+$/g, "");
}

// ---------- Layout ----------

interface Fonts {
  regular: Metrics;
  bold: Metrics;
  mono: Metrics;
}

class Layout {
  private page: PDFPage | null = null;
  /** Top of the next line box. */
  private y = TOP;
  /** Whether anything from a block (not the title) is on the current page. */
  private pageHasBlocks = false;
  /** A page break waiting for the next thing drawn, so no page is left empty. */
  private breakPending = false;
  replaced = 0;

  constructor(
    private readonly doc: PDFDocument,
    private readonly fonts: Fonts,
  ) {}

  /** Text the standard fonts can draw; unknown characters are counted. */
  private clean(text: string): string {
    const result = toWinAnsi(text);
    this.replaced += result.replaced;
    return result.text;
  }

  /** The page to draw on: called right before drawing, so a pending page break starts here. */
  private current(): PDFPage {
    if (!this.page || this.breakPending) this.newPage();
    return this.page as PDFPage;
  }

  private newPage(): void {
    if (this.doc.getPageCount() >= MAX_PAGES) {
      throw new HttpError(
        "too_large",
        `This document is too long to import: it would have more than ${MAX_PAGES} pages.`,
      );
    }
    this.page = this.doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    this.y = TOP;
    this.pageHasBlocks = false;
    this.breakPending = false;
  }

  private atTop(): boolean {
    return this.y >= TOP;
  }

  /** Starts a new page unless `height` still fits on this one (or this page is still empty). */
  private ensure(height: number): void {
    if (this.y - height < BOTTOM && !this.atTop()) this.newPage();
  }

  private space(gap: number): void {
    if (!this.atTop()) this.y = Math.max(BOTTOM, this.y - gap);
  }

  private drawLine(text: string, x: number, style: TextStyle, metrics: Metrics, color = INK) {
    if (text.trim() !== "") {
      this.current().drawText(text, {
        x,
        y: this.y - baselineOffset(style),
        size: style.size,
        font: metrics.font,
        color,
      });
    }
    this.y -= style.leading;
  }

  /** Draws wrapped lines at x, moving to a new page whenever the next line does not fit. */
  private drawLines(
    lines: string[],
    x: number,
    style: TextStyle,
    metrics: Metrics,
    opts: { color?: ReturnType<typeof rgb>; beforeLine?: (top: number) => void } = {},
  ): void {
    for (const line of lines) {
      this.ensure(style.leading);
      this.current();
      opts.beforeLine?.(this.y);
      this.drawLine(line, x, style, metrics, opts.color);
      this.pageHasBlocks = true;
    }
  }

  title(title: string, sourceLine: string | null): void {
    const text = this.clean(title).replace(/\s+/g, " ").trim();
    if (text !== "") {
      const lines = wrapText(text, CONTENT_WIDTH, this.fonts.bold, TITLE.size);
      for (const line of lines) this.drawLine(line, MARGIN, TITLE, this.fonts.bold);
    }
    const source = sourceLine ? this.clean(sourceLine).replace(/\s+/g, " ").trim() : "";
    if (source !== "") {
      this.y -= 2;
      const lines = wrapText(source, CONTENT_WIDTH, this.fonts.regular, SOURCE.size);
      for (const line of lines) this.drawLine(line, MARGIN, SOURCE, this.fonts.regular, MUTED);
    }
    this.current();
    this.y -= 14;
  }

  /** Lays out one block; `next` is the block after it, which a heading is kept with. */
  block(block: DocBlock, next?: DocBlock): void {
    switch (block.type) {
      case "heading":
        this.heading(block.level, block.text, next);
        break;
      case "paragraph":
        this.paragraph(block.text);
        break;
      case "list":
        this.list(block.ordered, block.items);
        break;
      case "quote":
        this.quote(block.text);
        break;
      case "code":
        this.code(block.text);
        break;
      case "table":
        this.table(block.rows);
        break;
      case "pagebreak":
        // Taken when something is drawn next: a break before anything, after another break or
        // at the end would leave a page empty.
        if (this.pageHasBlocks) this.breakPending = true;
        break;
    }
  }

  private heading(level: 1 | 2 | 3, raw: string, next?: DocBlock): void {
    const text = this.clean(raw).replace(/\s+/g, " ").trim();
    if (text === "") return;
    const style = HEADINGS[level];
    const lines = wrapText(text, CONTENT_WIDTH, this.fonts.bold, style.size);
    this.space(style.size * 0.6);
    // Keep the heading with the start of what follows it: two lines of text, or the first rows
    // of a table, which cannot start in the bottom band.
    const keep =
      next?.type === "table"
        ? TABLE_BOTTOM - BOTTOM + TABLE_START
        : KEEP_WITH_HEADING * BODY.leading;
    this.ensure(lines.length * style.leading + 4 + keep);
    this.drawLines(lines, MARGIN, style, this.fonts.bold);
    this.y -= 4;
  }

  private paragraph(raw: string): void {
    const text = tidy(this.clean(raw));
    if (text.trim() === "") return;
    this.drawLines(
      wrapText(text, CONTENT_WIDTH, this.fonts.regular, BODY.size),
      MARGIN,
      BODY,
      this.fonts.regular,
    );
    this.space(BLOCK_GAP);
  }

  private list(ordered: boolean, rawItems: string[]): void {
    const items = rawItems
      .map((item) => tidy(this.clean(item)))
      .filter((item) => item.trim() !== "");
    if (items.length === 0) return;
    const markers = items.map((_, i) => (ordered ? `${i + 1}.` : "•"));
    const markerWidth = Math.max(...markers.map((m) => this.fonts.regular.width(m, BODY.size)));
    // The marker ends 5 pt before the text: less than one em, so the item stays one segment.
    const textX = MARGIN + 8 + markerWidth + 5;
    const width = CONTENT_WIDTH - (textX - MARGIN);
    items.forEach((item, i) => {
      const lines = wrapText(item, width, this.fonts.regular, BODY.size);
      const marker = markers[i] as string;
      const markerX = textX - 5 - this.fonts.regular.width(marker, BODY.size);
      lines.forEach((line, k) => {
        this.ensure(BODY.leading);
        if (k === 0) {
          this.current().drawText(marker, {
            x: markerX,
            y: this.y - baselineOffset(BODY),
            size: BODY.size,
            font: this.fonts.regular.font,
            color: INK,
          });
        }
        this.drawLine(line, textX, BODY, this.fonts.regular);
        this.pageHasBlocks = true;
      });
      if (i < items.length - 1) this.space(ITEM_GAP);
    });
    this.space(BLOCK_GAP);
  }

  private quote(raw: string): void {
    const text = tidy(this.clean(raw));
    if (text.trim() === "") return;
    const lines = wrapText(text, CONTENT_WIDTH - QUOTE_INDENT, this.fonts.regular, BODY.size);
    this.drawLines(lines, MARGIN + QUOTE_INDENT, BODY, this.fonts.regular, {
      color: MUTED,
      beforeLine: (top) => {
        this.current().drawRectangle({
          x: MARGIN + 3,
          y: top - BODY.leading,
          width: 2,
          height: BODY.leading,
          color: RULE,
        });
      },
    });
    this.space(BLOCK_GAP);
  }

  private code(raw: string): void {
    const text = this.clean(raw).replace(/^\n+|\n+$/g, "");
    if (text.trim() === "") return;
    const maxChars = Math.max(
      1,
      Math.floor((CONTENT_WIDTH - 2 * CODE_PAD) / (COURIER_ADVANCE * CODE.size)),
    );
    const lines = wrapCode(text, maxChars);
    this.drawLines(lines, MARGIN + CODE_PAD, CODE, this.fonts.mono, {
      beforeLine: (top) => {
        this.current().drawRectangle({
          x: MARGIN,
          y: top - CODE.leading,
          width: CONTENT_WIDTH,
          height: CODE.leading,
          color: SHADE,
        });
      },
    });
    this.space(BLOCK_GAP);
  }

  /** Starts a new page when `height` does not fit above TABLE_BOTTOM; never above TABLE_TOP. */
  private enterTableArea(height: number): void {
    if (!this.atTop() && Math.min(this.y, TABLE_TOP) - height < TABLE_BOTTOM) this.newPage();
    this.current();
    this.y = Math.min(this.y, TABLE_TOP);
  }

  /**
   * A table too wide for the page, as a list with one item per row: "Header: value; Header:
   * value", the form the extractor gives table rows (empty cells are left out). Items stay out
   * of the edge bands like table rows, since they too often differ only in their digits.
   */
  private records(rows: string[][]): void {
    const header = rows.length > 1 ? (rows[0] as string[]) : [];
    const body = rows.length > 1 ? rows.slice(1) : rows;
    const marker = "•";
    const textX = MARGIN + 8 + this.fonts.regular.width(marker, BODY.size) + 5;
    const width = CONTENT_WIDTH - (textX - MARGIN);
    for (const row of body) {
      const text = row
        .map((cell, c) => {
          const value = cell.trim();
          const label = header[c]?.trim();
          return value === "" ? "" : label ? `${label}: ${value}` : value;
        })
        .filter((part) => part !== "")
        .join("; ");
      if (text === "") continue;
      wrapText(text, width, this.fonts.regular, BODY.size).forEach((line, k) => {
        this.enterTableArea(BODY.leading);
        const page = this.current();
        if (k === 0) {
          page.drawText(marker, {
            x: textX - 5 - this.fonts.regular.width(marker, BODY.size),
            y: this.y - baselineOffset(BODY),
            size: BODY.size,
            font: this.fonts.regular.font,
            color: INK,
          });
        }
        this.drawLine(line, textX, BODY, this.fonts.regular);
        this.pageHasBlocks = true;
      });
      this.space(ITEM_GAP);
    }
    this.space(BLOCK_GAP);
  }

  private table(rawRows: string[][]): void {
    const columnCount = Math.max(...rawRows.map((r) => r.length));
    const rows = rawRows.map((r) =>
      Array.from({ length: columnCount }, (_, c) =>
        tidy(this.clean(r[c] ?? "")).replace(/\n+/g, " "),
      ),
    );
    if (columnCount === 0 || rows.every((r) => r.every((cell) => cell.trim() === ""))) return;

    const size = columnCount <= 4 ? 9.5 : columnCount <= 8 ? 8.5 : 7.5;
    const style: TextStyle = { size, leading: Math.round(size * 1.35 * 10) / 10 };
    // Neighbouring cells' text must stay more than one em apart; narrow the padding only when
    // the columns cannot fit otherwise.
    const padX = Math.max(2, Math.min(CELL_PAD_X, (CONTENT_WIDTH / columnCount - size) / 2));
    const fontOf = (r: number) => (r === 0 ? this.fonts.bold : this.fonts.regular);

    const { widths, natural } = columnWidths(rows, columnCount, size, padX, fontOf);
    // Too many columns for the page: a column narrower than its text and than a few characters
    // would stack its text a few letters per line. Such a table becomes a list of records.
    const cramped = widths.some(
      (w, c) => w - 2 * padX < Math.min(natural[c] as number, MIN_CELL_TEXT_WIDTH),
    );
    if (cramped) {
      this.records(rows);
      return;
    }
    const xs = [MARGIN];
    for (const w of widths) xs.push((xs[xs.length - 1] as number) + w);
    const cellLines = rows.map((row, r) =>
      row.map((cell, c) =>
        cell.trim() === "" ? [] : wrapText(cell, (widths[c] as number) - 2 * padX, fontOf(r), size),
      ),
    );
    const lineCount = cellLines.map((cells) => Math.max(1, ...cells.map((l) => l.length)));
    const hasHeader = rows.length > 1;
    const headerHeight = (lineCount[0] as number) * style.leading + 2 * CELL_PAD_Y;

    // Grid of the table part on the current page: the y of every row boundary.
    let bounds: number[] = [];
    const startPart = () => {
      bounds = [this.y];
    };
    const finishPart = () => {
      if (bounds.length < 2) return;
      const page = this.current();
      const top = bounds[0] as number;
      const bottom = bounds[bounds.length - 1] as number;
      for (const y of bounds) {
        page.drawLine({
          start: { x: MARGIN, y },
          end: { x: xs[xs.length - 1] as number, y },
          thickness: 0.5,
          color: RULE,
        });
      }
      for (const x of xs) {
        page.drawLine({
          start: { x, y: top },
          end: { x, y: bottom },
          thickness: 0.5,
          color: RULE,
        });
      }
    };
    const drawRowPart = (r: number, first: number, count: number) => {
      const page = this.current();
      const top = this.y;
      const font = fontOf(r);
      (cellLines[r] as string[][]).forEach((lines, c) => {
        lines.slice(first, first + count).forEach((line, k) => {
          if (line.trim() === "") return;
          page.drawText(line, {
            x: (xs[c] as number) + padX,
            y: top - CELL_PAD_Y - k * style.leading - baselineOffset(style),
            size,
            font: font.font,
            color: INK,
          });
        });
      });
      this.y = top - CELL_PAD_Y * 2 - count * style.leading;
      bounds.push(this.y);
      this.pageHasBlocks = true;
    };
    // Rows stay between TABLE_TOP and TABLE_BOTTOM (see EDGE_BAND).
    const roomFrom = (y: number) => Math.floor((y - TABLE_BOTTOM - 2 * CELL_PAD_Y) / style.leading);
    const headerLines = lineCount[0] as number;
    /** Top of the first body row on a page the table continues on, under the repeated header. */
    const continuedTop = hasHeader ? Math.min(TABLE_TOP, TOP - headerHeight) : TABLE_TOP;
    const continueOnNewPage = (r: number) => {
      finishPart();
      this.newPage();
      if (hasHeader && r > 0 && roomFrom(continuedTop) >= 1) {
        // The repeated header may sit in the top band: it is a copy, dropped on extraction.
        this.y = continuedTop + headerHeight;
        startPart();
        drawRowPart(0, 0, headerLines);
      } else {
        this.y = TABLE_TOP;
        startPart();
      }
    };

    // The table starts below the top band, with room for its header and a line of the next row.
    this.enterTableArea((hasHeader ? headerHeight : 0) + style.leading + 2 * CELL_PAD_Y);
    startPart();
    rows.forEach((_, r) => {
      const total = lineCount[r] as number;
      let first = 0;
      while (first < total) {
        const need = total - first;
        const room = roomFrom(this.y);
        if (room < need) {
          // Move the row whole when it fits on a fresh page; split only rows taller than a page.
          // A part holding nothing but the header keeps the row, so the header is never alone.
          const partEmpty = bounds.length < 2 || (hasHeader && r > 0 && bounds.length === 2);
          if (room < 1 || (need <= roomFrom(continuedTop) && !partEmpty)) {
            continueOnNewPage(r);
            continue;
          }
        }
        const count = Math.min(need, room);
        drawRowPart(r, first, count);
        first += count;
      }
    });
    finishPart();
    this.space(BLOCK_GAP + 5);
  }

  /** "Page n of N" on every page, only when there are two or more. */
  footers(): void {
    const pages = this.doc.getPages();
    if (pages.length < 2) return;
    pages.forEach((page, i) => {
      const text = `Page ${i + 1} of ${pages.length}`;
      const width = this.fonts.regular.width(text, FOOTER_SIZE);
      page.drawText(text, {
        x: (PAGE_WIDTH - width) / 2,
        y: BOTTOM / 2 - FOOTER_SIZE / 2,
        size: FOOTER_SIZE,
        font: this.fonts.regular.font,
        color: MUTED,
      });
    });
  }
}

/**
 * Column widths that fill the content width. Narrowest first, a column whose cells all fit on one
 * line within an even share of the width left gets exactly that, so short columns (labels,
 * numbers, dates) never wrap: a wrapped first cell would read as a row of its own. The wider
 * columns share what is left evenly. When every column fits, all are widened in proportion.
 */
function columnWidths(
  rows: string[][],
  columnCount: number,
  size: number,
  padX: number,
  fontOf: (row: number) => Metrics,
): { widths: number[]; natural: number[] } {
  const natural = new Array<number>(columnCount).fill(size);
  rows.forEach((row, r) => {
    const metrics = fontOf(r);
    row.forEach((cell, c) => {
      natural[c] = Math.max(natural[c] as number, metrics.width(cell, size));
    });
  });
  const want = natural.map((w) => w + 2 * padX);
  const order = want.map((_, c) => c).sort((a, b) => (want[a] as number) - (want[b] as number));
  const widths = new Array<number>(columnCount).fill(0);
  let remaining = CONTENT_WIDTH;
  for (const [i, c] of order.entries()) {
    const share = remaining / (columnCount - i);
    if ((want[c] as number) > share) {
      for (const wide of order.slice(i)) widths[wide] = share;
      return { widths, natural };
    }
    widths[c] = want[c] as number;
    remaining -= want[c] as number;
  }
  const total = want.reduce((a, b) => a + b, 0);
  return { widths: want.map((w) => (w / total) * CONTENT_WIDTH), natural };
}

/**
 * Lays the blocks out as an A4 PDF: the title (and an optional source line) on page 1, then the
 * blocks in order. Text the standard fonts cannot draw becomes "?" and is counted.
 */
export async function buildPdf(input: {
  title: string;
  sourceLine?: string | null;
  blocks: DocBlock[];
}): Promise<BuiltPdf> {
  const doc = await PDFDocument.create();
  const [regular, bold, mono] = await Promise.all([
    doc.embedFont(StandardFonts.Helvetica),
    doc.embedFont(StandardFonts.HelveticaBold),
    doc.embedFont(StandardFonts.Courier),
  ]);
  const layout = new Layout(doc, {
    regular: new Metrics(regular),
    bold: new Metrics(bold),
    mono: new Metrics(mono),
  });
  layout.title(input.title, input.sourceLine ?? null);
  input.blocks.forEach((block, i) => {
    layout.block(block, input.blocks[i + 1]);
  });
  layout.footers();

  // Metadata is stored as UTF-16 strings, so it keeps the title as written.
  doc.setTitle(Array.from(input.title).slice(0, 200).join(""));
  doc.setProducer("SourceLens");
  doc.setCreator("SourceLens");

  const bytes = await doc.save();
  return { bytes, pageCount: doc.getPageCount(), replacedChars: layout.replaced };
}
