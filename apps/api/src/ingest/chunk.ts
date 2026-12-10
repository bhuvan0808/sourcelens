// Stage 5 (chunk): prose sections and tables into passages that fit the embedding model.
//
// bge-small-en-v1.5 reads 512 WordPiece tokens. A passage is embedded as its context header and
// its content together (`passageText`), which DECISIONS section 6 caps at an estimated 450 tokens
// and 1,800 characters. Every chunk fits that cap whole, so the embed step never has to trim:
// content is at most MAX_CHUNK_TOKENS (420, guide 7.2) and at most what the cap leaves next to the
// longest header the chunk could get. Counts use `estimateTokens`, which over-counts.
//
// - Prose: a section (the text under one heading, up to the next heading or table) is split at
//   paragraph, then sentence, then word boundaries, aiming at PROSE_TARGET_TOKENS. Consecutive
//   passages of one section share about 15% of the target as overlap, in whole sentences.
// - Tables: one passage per group of rows, each row on its own line as "Header: value; Header:
//   value". Rows are never split between passages or repeated (unless one row alone is too long
//   for a passage), and table rows never share a passage with prose.
// - The context header ("<title> (v<n>) › <headings> › p. <page>", plus caption, columns and units
//   for tables) is stored apart from content and is never citable.
import type { Paragraph } from "./layout.js";
import { sliceEntry } from "./rects.js";
import { formatRow, type Table, type TableRow } from "./tables.js";
import type { ChunkDraft, LayoutEntry } from "./types.js";

/** Tokens a prose passage aims at (guide 7.2). */
export const PROSE_TARGET_TOKENS = 320;
/** Tokens a passage's content never exceeds (guide 7.2). */
export const MAX_CHUNK_TOKENS = 420;
/** Tokens a context header never exceeds. */
export const MAX_CONTEXT_TOKENS = 80;
/** Cap on the embedded text, header and content together (DECISIONS section 6). */
export const MAX_PASSAGE_TOKENS = 450;
export const MAX_PASSAGE_CHARS = 1800;
/** Share of the prose target repeated at the start of the next passage of the same section. */
export const PROSE_OVERLAP = 0.15;

export interface ChunkMeta {
  title: string;
  versionNo: number;
}

export type Section =
  | { kind: "prose"; headingPath: string[]; paragraphs: Paragraph[] }
  | { kind: "table"; headingPath: string[]; table: Table };

/**
 * The text embedded for a chunk: its context header, a line break, then its content. Every chunk
 * from `chunkSections` gives at most MAX_PASSAGE_TOKENS (estimated) and MAX_PASSAGE_CHARS here.
 */
export function passageText(chunk: { context: string; content: string }): string {
  return `${chunk.context}\n${chunk.content}`;
}

// ---------- Token estimate ----------

const TOKEN = /\p{N}+|[\p{L}\p{M}]+|[^\s\p{L}\p{M}\p{N}]/gu;
const LATIN_WORD = /^[\p{Script=Latin}\p{M}]+$/u;

/**
 * A cheap upper estimate of the number of BERT WordPiece tokens (the bge-small-en-v1.5 vocabulary)
 * in `text`, special tokens excluded. WordPiece splits at spaces and punctuation, then breaks
 * words it does not know into pieces of a few letters; this counts every punctuation mark, short
 * words and numbers as one token, longer Latin words as one token per 3.5 letters, long numbers
 * as one token per two digits, and other scripts as one token per character. It never counts
 * more tokens than the text has characters, and it adds up across whitespace: the estimate of
 * "a b" is the estimate of "a" plus that of "b".
 */
export function estimateTokens(text: string): number {
  let tokens = 0;
  for (const match of text.matchAll(TOKEN)) {
    const word = match[0];
    const first = word.codePointAt(0) ?? 0;
    if (word.length === 1 && first < 0x80 && !/[\p{L}\p{N}]/u.test(word)) {
      tokens += 1;
    } else if (/^\p{N}/u.test(word)) {
      tokens += word.length <= 3 ? 1 : Math.ceil(word.length / 2);
    } else if (!/[\p{L}\p{N}]/u.test(word)) {
      tokens += [...word].length;
    } else if (!LATIN_WORD.test(word)) {
      tokens += [...word].length;
    } else {
      tokens += word.length <= 4 ? 1 : Math.ceil(word.length / 3.5);
    }
  }
  return tokens;
}

// ---------- Sentences ----------

const ABBREVIATIONS = new Set([
  "e.g",
  "i.e",
  "etc",
  "vs",
  "cf",
  "no",
  "nos",
  "mr",
  "mrs",
  "ms",
  "dr",
  "prof",
  "st",
  "ltd",
  "inc",
  "co",
  "corp",
  "plc",
  "llp",
  "art",
  "arts",
  "sec",
  "cl",
  "para",
  "paras",
  "p",
  "pp",
  "fig",
  "figs",
  "approx",
  "jan",
  "feb",
  "mar",
  "apr",
  "jun",
  "jul",
  "aug",
  "sep",
  "sept",
  "oct",
  "nov",
  "dec",
  "u.s",
  "u.k",
  "a.m",
  "p.m",
  "ref",
  "vol",
  "ed",
  "eds",
  "dept",
  "jr",
  "sr",
  "est",
  "incl",
  "max",
  "min",
]);

// A sentence ends at . ! or ? (and any closing quotes or brackets) before a space and a capital
// letter or digit, perhaps behind an opening quote or bracket.
const SENTENCE_BREAK = /[.!?]+["'”’)\]]*(?=\s+["'“‘([]?[\p{Lu}\p{N}])/gu;

/** Sentence ranges [start, end) in `text`, without surrounding whitespace. */
export function sentenceRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  let start = 0;
  while (start < text.length && /\s/.test(text[start] ?? "")) start++;
  for (const match of text.matchAll(SENTENCE_BREAK)) {
    const at = match.index ?? 0;
    const end = at + match[0].length;
    if (end <= start) continue;
    if (match[0].startsWith(".")) {
      const before = text.slice(start, at);
      const word = (/([\p{L}.]+)$/u.exec(before)?.[1] ?? "").toLowerCase();
      if (ABBREVIATIONS.has(word.replace(/\.$/, "")) || /^\p{L}$/u.test(word)) continue;
      // A clause or list number on its own ("5.", "(a).") is not a sentence.
      if (/^\(?[\p{L}\p{N}]{1,3}(?:\.\d{1,3})*\)?$/u.test(before.trim())) continue;
    }
    ranges.push([start, end]);
    start = end;
    while (start < text.length && /\s/.test(text[start] ?? "")) start++;
  }
  let end = text.length;
  while (end > start && /\s/.test(text[end - 1] ?? "")) end--;
  if (end > start) ranges.push([start, end]);
  return ranges;
}

// ---------- Context ----------

const SEPARATOR = " › ";
/**
 * Room every header keeps for its page label, " › pp. 9999–9999", so a section's longest header
 * is known before its passages (and their pages) are: 8 tokens and 16 characters.
 */
const PAGE_LABEL_TOKENS = 8;
const PAGE_LABEL_CHARS = 16;

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

/** The first `n` code points of `text`. */
function firstCodePoints(text: string, n: number): string {
  return Array.from(text).slice(0, n).join("");
}

function clipToTokens(text: string, max: number): string {
  if (estimateTokens(text) <= max) return text;
  const words = text.split(" ");
  while (words.length > 1 && estimateTokens(`${words.join(" ")}…`) > max) words.pop();
  const clipped = `${words.join(" ")}…`;
  if (estimateTokens(clipped) <= max) return clipped;
  // One word longer than the budget: no character counts as more than one token.
  return `${firstCodePoints(words[0] ?? "", Math.max(0, max - 1))}…`;
}

export interface TableContext {
  caption: string | null;
  columns: string[];
  units: string | null;
}

/** A header without its page label: the parts before it and the parts after it. */
interface ContextParts {
  before: string[];
  after: string[];
}

function joinParts(parts: ContextParts): string {
  return [...parts.before, ...parts.after].join(SEPARATOR);
}

/** Header parts, clipped step by step until any page label still fits in MAX_CONTEXT_TOKENS. */
function contextParts(meta: ChunkMeta, headingPath: string[], table?: TableContext): ContextParts {
  const attempt = (
    title: number,
    heading: number,
    keep: number,
    caption: number,
    column: number,
  ): ContextParts => {
    const before = [
      `${clip(meta.title.trim() || "Untitled document", title)} (v${meta.versionNo})`,
    ];
    for (const h of headingPath.slice(-keep)) before.push(clip(h, heading));
    const after: string[] = [];
    if (table) {
      if (table.caption) after.push(clip(table.caption, caption));
      const columns = table.columns.filter((c) => c !== "").map((c) => clip(c, column));
      if (columns.length > 0) after.push(`Columns: ${columns.join(" | ")}`);
      if (table.units && !(table.caption ?? "").includes(table.units)) {
        after.push(`Units: ${clip(table.units, 30)}`);
      }
    }
    return { before, after };
  };
  const steps: Array<[number, number, number, number, number]> = [
    [120, 80, 4, 120, 40],
    [80, 60, 2, 90, 28],
    [60, 40, 1, 60, 18],
    [40, 30, 1, 40, 12],
  ];
  let parts: ContextParts = { before: [], after: [] };
  for (const [title, heading, keep, caption, column] of steps) {
    parts = attempt(title, heading, keep, caption, column);
    if (estimateTokens(joinParts(parts)) + PAGE_LABEL_TOKENS <= MAX_CONTEXT_TOKENS) return parts;
  }
  // Still too long (a table with a great many columns): clip the header as a whole.
  return {
    before: [clipToTokens(joinParts(parts), MAX_CONTEXT_TOKENS - PAGE_LABEL_TOKENS)],
    after: [],
  };
}

function withPage(parts: ContextParts, pageNo: number, pageEnd: number): string {
  const page = pageNo === pageEnd ? `p. ${pageNo}` : `pp. ${pageNo}–${pageEnd}`;
  return [...parts.before, page, ...parts.after].join(SEPARATOR);
}

/** "<title> (v<n>) › <headings> › p. <page>", plus caption, columns and units for a table. */
export function buildContext(
  meta: ChunkMeta,
  headingPath: string[],
  pageNo: number,
  pageEnd: number,
  table?: TableContext,
): string {
  return withPage(contextParts(meta, headingPath, table), pageNo, pageEnd);
}

/** What a passage's content may hold. */
interface Budget {
  /** Tokens to aim at. */
  target: number;
  /** Tokens never to exceed. */
  maxTokens: number;
  /** Characters never to exceed. */
  maxChars: number;
}

/** The budget for content next to a header built from `parts`, whatever its page label. */
function budgetFor(parts: ContextParts): Budget {
  const joined = joinParts(parts);
  const headerTokens = estimateTokens(joined) + PAGE_LABEL_TOKENS;
  const headerChars = joined.length + PAGE_LABEL_CHARS;
  const maxTokens = Math.min(MAX_CHUNK_TOKENS, MAX_PASSAGE_TOKENS - headerTokens);
  return {
    target: Math.min(PROSE_TARGET_TOKENS, maxTokens),
    maxTokens,
    // One character for the line break in `passageText`.
    maxChars: MAX_PASSAGE_CHARS - headerChars - 1,
  };
}

// ---------- Splitting long text ----------

/** A range of text; `glued` when it starts inside a word (no space before it). */
interface Piece {
  s: number;
  e: number;
  glued: boolean;
}

/**
 * Cuts the word [s, e) into slices of at most `max` UTF-16 units, never inside a surrogate pair.
 * No character counts as more than one token, so each slice also has at most `max` tokens.
 */
function cutWord(text: string, s: number, e: number, max: number): Piece[] {
  const step = Math.max(2, Math.floor(max));
  const pieces: Piece[] = [];
  let at = s;
  while (at < e) {
    let end = Math.min(e, at + step);
    const last = text.charCodeAt(end - 1);
    if (end < e && last >= 0xd800 && last <= 0xdbff) end--;
    pieces.push({ s: at, e: end, glued: at > s });
    at = end;
  }
  return pieces;
}

/**
 * Splits [s, e) of `text` into pieces of at most `maxTokens` tokens and `maxChars` characters, at
 * spaces. A single word longer than that is cut into slices.
 */
function splitRange(
  text: string,
  s: number,
  e: number,
  maxTokens: number,
  maxChars: number,
): Piece[] {
  const pieces: Piece[] = [];
  let start = -1;
  let end = -1;
  let tokens = 0;
  const flush = () => {
    if (start >= 0) pieces.push({ s: start, e: end, glued: false });
    start = -1;
    tokens = 0;
  };
  for (const match of text.slice(s, e).matchAll(/\S+/g)) {
    const ws = s + (match.index ?? 0);
    const we = ws + match[0].length;
    const t = estimateTokens(match[0]);
    if (t > maxTokens || we - ws > maxChars) {
      flush();
      pieces.push(...cutWord(text, ws, we, Math.min(maxTokens, maxChars)));
      continue;
    }
    if (start >= 0 && (tokens + t > maxTokens || we - start > maxChars)) flush();
    if (start < 0) start = ws;
    end = we;
    tokens += t;
  }
  flush();
  return pieces;
}

function clipEntries(entries: LayoutEntry[], a: number, b: number): LayoutEntry[] {
  const out: LayoutEntry[] = [];
  for (const entry of entries) {
    if (entry.e <= a || entry.s >= b) continue;
    const piece = sliceEntry(entry, a, b);
    if (piece.e <= piece.s) continue;
    out.push({ ...piece, s: piece.s - a, e: piece.e - a });
  }
  return out;
}

// ---------- Prose ----------

/** A sentence, or a piece of one too long for a passage. */
interface Unit extends Piece {
  tokens: number;
  paragraphEnd: boolean;
}

interface ProsePiece {
  content: string;
  layout: LayoutEntry[];
}

function chunkProse(paragraphs: Paragraph[], budget: Budget): ProsePiece[] {
  // A heading with nothing under it but a table caption adds nothing: both are in the context of
  // the table's passages. The document's own title is in no heading path, so it is kept.
  if (paragraphs.every((p) => (p.heading && !p.title) || p.caption)) return [];
  let text = "";
  const entries: LayoutEntry[] = [];
  const units: Unit[] = [];
  const pieceTokens = Math.max(1, Math.floor(budget.target / 2));
  const pieceChars = Math.max(2, Math.floor(budget.maxChars / 2));
  for (const p of paragraphs) {
    if (text !== "") text += "\n\n";
    const offset = text.length;
    text += p.text;
    for (const entry of p.entries) {
      entries.push({ ...entry, s: entry.s + offset, e: entry.e + offset });
    }
    const sentences: Array<[number, number]> = p.heading
      ? [[0, p.text.length]]
      : sentenceRanges(p.text);
    sentences.forEach(([s, e], k) => {
      const last = k === sentences.length - 1;
      const tokens = estimateTokens(p.text.slice(s, e));
      if (tokens <= budget.target && e - s <= budget.maxChars) {
        units.push({ s: s + offset, e: e + offset, glued: false, tokens, paragraphEnd: last });
        return;
      }
      const pieces = splitRange(text, s + offset, e + offset, pieceTokens, pieceChars);
      pieces.forEach((piece, i) => {
        units.push({
          ...piece,
          tokens: estimateTokens(text.slice(piece.s, piece.e)),
          paragraphEnd: last && i === pieces.length - 1,
        });
      });
    });
  }
  const n = units.length;
  if (n === 0) return [];

  // The estimate adds up across whitespace, so summing unit counts is exact unless a range joins
  // slices of one word, which is estimated again.
  const prefix = [0];
  const gluedBefore = [0];
  for (const unit of units) {
    prefix.push((prefix[prefix.length - 1] ?? 0) + unit.tokens);
    gluedBefore.push((gluedBefore[gluedBefore.length - 1] ?? 0) + (unit.glued ? 1 : 0));
  }
  const startOf = (k: number) => units[k]?.s ?? 0;
  const endOf = (k: number) => units[k]?.e ?? 0;
  const span = (from: number, to: number) => endOf(to - 1) - startOf(from);
  const tokensOf = (from: number, to: number) =>
    (gluedBefore[to] ?? 0) - (gluedBefore[from + 1] ?? 0) > 0
      ? estimateTokens(text.slice(startOf(from), endOf(to - 1)))
      : (prefix[to] ?? 0) - (prefix[from] ?? 0);
  const fits = (from: number, to: number, max: number) =>
    span(from, to) <= budget.maxChars && tokensOf(from, to) <= max;

  const ranges: Array<[number, number]> = [];
  if (fits(0, n, Math.min(budget.maxTokens, Math.floor(budget.target * 1.15)))) {
    ranges.push([0, n]);
  } else {
    let start = 0;
    while (start < n) {
      // Every unit fits a passage on its own.
      let end = start + 1;
      while (end < n && fits(start, end + 1, budget.target)) end++;
      // End at a paragraph boundary when one leaves the passage at least half full.
      if (end < n && !units[end - 1]?.paragraphEnd) {
        let best = -1;
        for (let k = start + 1; k < end; k++) {
          if (units[k - 1]?.paragraphEnd && tokensOf(start, k) >= 0.5 * budget.target) best = k;
        }
        if (best > start) end = best;
      }
      // Do not leave a small remainder on its own.
      if (
        end < n &&
        span(end, n) <= budget.maxChars &&
        tokensOf(end, n) < 0.25 * budget.target &&
        fits(start, n, budget.maxTokens)
      ) {
        end = n;
      }
      ranges.push([start, end]);
      if (end >= n) break;
      // Overlap: whole sentences from the end of this passage, about 15% of the target.
      let back = end;
      while (back - 1 > start && tokensOf(back - 1, end) <= PROSE_OVERLAP * budget.target) back--;
      if (
        back === end &&
        end - 1 > start &&
        (units[end - 1]?.tokens ?? 0) <= 0.25 * budget.target
      ) {
        back = end - 1;
      }
      // The next passage must still take at least one new unit within the target.
      if (back < end && !fits(back, end + 1, budget.target)) back = end;
      start = back;
    }
  }

  return ranges.map(([from, to]) => {
    const a = startOf(from);
    const b = endOf(to - 1);
    return { content: text.slice(a, b), layout: clipEntries(entries, a, b) };
  });
}

// ---------- Tables ----------

interface RowText {
  text: string;
  row: TableRow;
  tokens: number;
}

function rowTexts(table: Table, budget: Budget): RowText[] {
  const out: RowText[] = [];
  for (const row of table.rows) {
    const text = formatRow(table.header, row.cells);
    if (text === "") continue;
    const tokens = estimateTokens(text);
    if (tokens <= budget.target && text.length <= budget.maxChars) {
      out.push({ text, row, tokens });
      continue;
    }
    // A row too long for one passage is cut between words; each piece is a line of its own and
    // keeps the row's box.
    const pieces = splitRange(
      text,
      0,
      text.length,
      Math.max(1, Math.floor(budget.target / 2)),
      Math.max(2, Math.floor(budget.maxChars / 2)),
    );
    for (const piece of pieces) {
      const pieceText = text.slice(piece.s, piece.e);
      out.push({ text: pieceText, row, tokens: estimateTokens(pieceText) });
    }
  }
  return out;
}

function chunkTable(
  table: Table,
  budget: Budget,
): Array<{ content: string; layout: LayoutEntry[] }> {
  const groups: RowText[][] = [];
  let current: RowText[] = [];
  let tokens = 0;
  let chars = 0;
  for (const item of rowTexts(table, budget)) {
    const lineBreak = current.length > 0 ? 1 : 0;
    if (
      current.length > 0 &&
      (tokens + item.tokens > budget.target ||
        chars + lineBreak + item.text.length > budget.maxChars)
    ) {
      groups.push(current);
      current = [];
      tokens = 0;
      chars = 0;
    }
    chars += (current.length > 0 ? 1 : 0) + item.text.length;
    tokens += item.tokens;
    current.push(item);
  }
  if (current.length > 0) groups.push(current);
  return groups.map((group) => {
    let content = "";
    const layout: LayoutEntry[] = [];
    for (const item of group) {
      if (content !== "") content += "\n";
      const s = content.length;
      content += item.text;
      const entry: LayoutEntry = { s, e: content.length, p: item.row.pageNo, ...item.row.box };
      if (item.row.dir !== 0) entry.d = item.row.dir;
      layout.push(entry);
    }
    return { content, layout };
  });
}

// ---------- Document ----------

function pageRange(layout: LayoutEntry[]): [number, number] {
  let first = Number.POSITIVE_INFINITY;
  let last = 0;
  for (const entry of layout) {
    first = Math.min(first, entry.p);
    last = Math.max(last, entry.p);
  }
  return Number.isFinite(first) ? [first, last] : [1, 1];
}

/** Passages for a document's sections, in reading order, numbered from 0. */
export function chunkSections(sections: Section[], meta: ChunkMeta): ChunkDraft[] {
  const chunks: ChunkDraft[] = [];
  for (const section of sections) {
    if (section.kind === "prose") {
      const parts = contextParts(meta, section.headingPath);
      for (const piece of chunkProse(section.paragraphs, budgetFor(parts))) {
        const [pageNo, pageEnd] = pageRange(piece.layout);
        chunks.push({
          ordinal: chunks.length,
          pageNo,
          pageEnd,
          kind: "prose",
          headingPath: section.headingPath,
          content: piece.content,
          context: withPage(parts, pageNo, pageEnd),
          layout: piece.layout,
          tokenCount: estimateTokens(piece.content),
          tableConfidence: null,
        });
      }
    } else {
      const { table } = section;
      const parts = contextParts(meta, section.headingPath, {
        caption: table.caption,
        columns: table.header,
        units: table.units,
      });
      for (const piece of chunkTable(table, budgetFor(parts))) {
        const [pageNo, pageEnd] = pageRange(piece.layout);
        chunks.push({
          ordinal: chunks.length,
          pageNo,
          pageEnd,
          kind: "table_rows",
          headingPath: section.headingPath,
          content: piece.content,
          context: withPage(parts, pageNo, pageEnd),
          layout: piece.layout,
          tokenCount: estimateTokens(piece.content),
          tableConfidence: table.confidence,
        });
      }
    }
  }
  return chunks;
}
