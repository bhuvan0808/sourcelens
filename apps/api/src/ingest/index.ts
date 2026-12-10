// Ingestion as pure functions: no database, network or model calls. The job runner calls
// `extractPages` (pdf.js, async, page range and deadline aware) and then `analyseDocument`
// (synchronous) on all the pages, and stores what it returns.
//
// Callers that only need geometry or matching (the answer path) can import rects.ts or
// normalize.ts directly and avoid loading pdf.js.
import { chunkSections, type Section } from "./chunk.js";
import { buildCoverage, pageKind } from "./coverage.js";
import { IngestError } from "./errors.js";
import { detectInstructionsToAi } from "./flags.js";
import {
  assignLevels,
  buildParagraphs,
  countChars,
  detectRepeatedLines,
  documentStats,
  type Line,
  type Paragraph,
  pageLines,
} from "./layout.js";
import { addWords } from "./normalize.js";
import {
  continueTable,
  detectTables,
  dropRepeatedHeader,
  finalizeTable,
  formatRow,
  type Table,
  type TableDraft,
} from "./tables.js";
import type { DocumentAnalysis, PageSummary, ParsedPage } from "./types.js";

export {
  buildContext,
  estimateTokens,
  MAX_CHUNK_TOKENS,
  MAX_CONTEXT_TOKENS,
  MAX_PASSAGE_CHARS,
  MAX_PASSAGE_TOKENS,
  PROSE_OVERLAP,
  PROSE_TARGET_TOKENS,
  passageText,
  sentenceRanges,
} from "./chunk.js";
export { buildCoverage, LOW_TABLE_CONFIDENCE, MIN_TEXT_CHARS } from "./coverage.js";
export { IngestError, type IngestErrorCode, isIngestError } from "./errors.js";
export { detectInstructionsToAi } from "./flags.js";
export { locateQuote, type MatchForm, normalizeForMatch, normalizeText } from "./normalize.js";
export {
  type ExtractOptions,
  type ExtractResult,
  extractPages,
  IMAGE_PROBE_MAX_CHARS,
  looksLikePdf,
} from "./pdf.js";
export { rectsForRange, sliceEntry } from "./rects.js";
export type * from "./types.js";

/** Recorded on document_versions.parser_version; bump when output for the same file changes. */
export const PARSER_VERSION = "sourcelens-pdf/1";

export interface AnalyseOptions {
  /** Document title, as shown to the user; goes into every context header. */
  title: string;
  versionNo: number;
}

type FlowItem = { kind: "line"; line: Line } | { kind: "table"; draft: TableDraft };
type Item = { kind: "paragraph"; paragraph: Paragraph } | { kind: "table"; table: Table };

function groupLines(lines: Line[]): Line[][] {
  const groups: Line[][] = [];
  for (const line of lines) {
    const last = groups[groups.length - 1];
    if (last && last[0]?.group === line.group) last.push(line);
    else groups.push([line]);
  }
  return groups;
}

/** Lines ending a page that are read again with the next page, for a table that starts there. */
const TRAILING_LINES = 8;

/**
 * A table whose header and first rows end one page, too few to be found there, and continue at the
 * top of the next: found in the page's trailing lines read with the next page's first group. The
 * trailing lines are the last items of the flow; the ones the table takes are removed from it.
 * Returns the table and how many lines of `group` it took, or null when there is no such table.
 */
function joinAcrossBreak(
  flow: FlowItem[],
  trailing: Line[],
  group: Line[],
  vocabulary: ReadonlySet<string>,
): { draft: TableDraft; taken: number } | null {
  const joined = [...trailing, ...group];
  const first = detectTables(joined, vocabulary)[0];
  if (!first || first.start >= trailing.length || first.end <= trailing.length) return null;
  const removed = trailing.length - first.start;
  const items = flow.slice(flow.length - removed);
  const inFlow = items.every(
    (item, k) => item.kind === "line" && item.line === joined[first.start + k],
  );
  if (!inFlow) return null;
  flow.splice(flow.length - removed, removed);
  dropRepeatedHeader(first.draft);
  return { draft: first.draft, taken: first.end - trailing.length };
}

/** Lines and tables of the whole document in reading order, tables continued across pages. */
function buildFlow(pages: Line[][], vocabulary: ReadonlySet<string>): FlowItem[] {
  const flow: FlowItem[] = [];
  let open: TableDraft | null = null;
  let trailing: Line[] = [];
  for (const lines of pages) {
    let tail: TableDraft | null = null;
    let last: Line[] = [];
    for (const [index, group] of groupLines(lines).entries()) {
      let from = 0;
      if (index === 0 && open) {
        from = continueTable(open, group);
        if (from > 0) tail = open;
      }
      if (index === 0 && from === 0 && trailing.length > 0) {
        const joined = joinAcrossBreak(flow, trailing, group, vocabulary);
        if (joined) {
          flow.push({ kind: "table", draft: joined.draft });
          tail = joined.draft;
          from = joined.taken;
        }
      }
      const rest = group.slice(from);
      let cursor = 0;
      for (const found of detectTables(rest, vocabulary)) {
        for (let k = cursor; k < found.start; k++)
          flow.push({ kind: "line", line: rest[k] as Line });
        flow.push({ kind: "table", draft: found.draft });
        tail = found.draft;
        cursor = found.end;
      }
      last = rest.slice(cursor);
      for (const line of last) {
        flow.push({ kind: "line", line });
        tail = null;
      }
    }
    // Only a table that ends its page can continue on the next one; otherwise the page's last
    // lines may hold the start of a table that does.
    open = tail;
    trailing = tail ? [] : last.slice(-TRAILING_LINES);
  }
  return flow;
}

/** Pages of a paragraph whose own text addresses an AI (all its pages if only the whole does). */
function flaggedPagesOf(paragraph: Paragraph): number[] {
  if (!detectInstructionsToAi(paragraph.text)) return [];
  const pages = [...new Set(paragraph.lines.map((l) => l.pageNo))];
  if (pages.length === 1) return pages;
  const own = pages.filter((page) =>
    detectInstructionsToAi(
      paragraph.lines
        .filter((l) => l.pageNo === page)
        .map((l) => l.text)
        .join(" "),
    ),
  );
  return own.length > 0 ? own : pages;
}

/**
 * Layout, tables, chunks, page kinds, coverage and flags for a parsed document. Pure and
 * synchronous. Throws IngestError("no_text"), with the coverage, when nothing can be indexed
 * (every page scanned or empty).
 */
export function analyseDocument(pages: ParsedPage[], options: AnalyseOptions): DocumentAnalysis {
  const sorted = [...pages].sort((a, b) => a.pageNo - b.pageNo);
  const linesByPage = sorted.map(pageLines);
  const repeated = detectRepeatedLines(linesByPage);
  const kept = linesByPage.map((lines) => lines.filter((line) => !repeated.has(line)));
  const vocabulary = new Set<string>();
  for (const lines of kept) for (const line of lines) addWords(vocabulary, line.text);

  const flow = buildFlow(kept, vocabulary);
  const tables = new Map<TableDraft, Table>();
  for (const item of flow) {
    if (item.kind === "table") tables.set(item.draft, finalizeTable(item.draft, vocabulary));
  }
  const proseLines = flow.flatMap((item) => (item.kind === "line" ? [item.line] : []));
  const stats = documentStats(proseLines);

  // Paragraphs are built from each run of lines between tables.
  const items: Item[] = [];
  let run: Line[] = [];
  const flush = () => {
    for (const paragraph of buildParagraphs(run, stats, vocabulary)) {
      items.push({ kind: "paragraph", paragraph });
    }
    run = [];
  };
  for (const item of flow) {
    if (item.kind === "line") {
      run.push(item.line);
      continue;
    }
    flush();
    const table = tables.get(item.draft);
    if (table && table.rows.length > 0) items.push({ kind: "table", table });
  }
  flush();
  assignLevels(items.flatMap((i) => (i.kind === "paragraph" ? [i.paragraph] : [])));

  const sections: Section[] = [];
  const stack: Array<{ level: number; text: string }> = [];
  let prose: Extract<Section, { kind: "prose" }> | null = null;
  for (const item of items) {
    const path = stack.map((h) => h.text);
    if (item.kind === "table") {
      sections.push({ kind: "table", headingPath: path, table: item.table });
      prose = null;
      continue;
    }
    const p = item.paragraph;
    if (p.heading && !p.title) {
      while (stack.length > 0 && (stack[stack.length - 1]?.level ?? 0) >= p.level) stack.pop();
      stack.push({ level: p.level, text: p.text });
      // A section holding only the document's title (a cover line) joins the section that
      // follows, so the title is indexed with the text it introduces.
      const carried: Paragraph[] = prose?.paragraphs.every((q) => q.title) ? prose.paragraphs : [];
      if (carried.length > 0) sections.pop();
      prose = { kind: "prose", headingPath: stack.map((h) => h.text), paragraphs: [...carried, p] };
      sections.push(prose);
      continue;
    }
    if (!prose) {
      prose = { kind: "prose", headingPath: path, paragraphs: [] };
      sections.push(prose);
    }
    prose.paragraphs.push(p);
  }
  const chunks = chunkSections(sections, options);

  // Page kinds and counts. Running headers and footers are not counted as text.
  const textChars = new Map<number, number>();
  const tableChars = new Map<number, number>();
  const tableConfidence = new Map<number, number>();
  for (const line of proseLines) {
    textChars.set(line.pageNo, (textChars.get(line.pageNo) ?? 0) + countChars(line.text));
  }
  for (const item of items) {
    if (item.kind !== "table") continue;
    const { table } = item;
    for (const line of table.lines) {
      tableChars.set(line.pageNo, (tableChars.get(line.pageNo) ?? 0) + countChars(line.text));
      const current = tableConfidence.get(line.pageNo);
      tableConfidence.set(
        line.pageNo,
        current === undefined ? table.confidence : Math.min(current, table.confidence),
      );
    }
  }
  const summaries: PageSummary[] = sorted.map((page) => {
    const text = textChars.get(page.pageNo) ?? 0;
    const inTables = tableChars.get(page.pageNo) ?? 0;
    return {
      pageNo: page.pageNo,
      width: page.width,
      height: page.height,
      rotation: page.rotation,
      kind: pageKind({ textChars: text, tableChars: inTables, hasImage: page.hasImage }),
      charCount: text + inTables,
      tableConfidence: tableConfidence.get(page.pageNo) ?? null,
    };
  });
  if (chunks.length === 0) throw new IngestError("no_text", { coverage: buildCoverage(summaries) });

  const flagged = new Set<number>();
  for (const item of items) {
    if (item.kind === "paragraph") {
      for (const page of flaggedPagesOf(item.paragraph)) flagged.add(page);
    } else {
      for (const row of item.table.rows) {
        if (detectInstructionsToAi(formatRow(item.table.header, row.cells)))
          flagged.add(row.pageNo);
      }
    }
  }

  const flaggedPages = [...flagged].sort((a, b) => a - b);
  return {
    pages: summaries,
    chunks,
    coverage: buildCoverage(summaries, flaggedPages),
    flaggedPages,
  };
}
