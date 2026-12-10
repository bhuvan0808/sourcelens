// What was and was not read: a kind for every page, and the version's coverage report.
import type { Coverage } from "@sourcelens/shared";
import type { PageKind, PageSummary } from "./types.js";

/** Tables scoring below this are reported as low confidence. */
export const LOW_TABLE_CONFIDENCE = 0.6;
/** Pages with fewer indexed characters than this are scanned (if they paint an image) or empty. */
export const MIN_TEXT_CHARS = 20;
/** Share of a page's characters inside tables above which the page is a table page. */
const TABLE_PAGE_SHARE = 0.7;

export interface PageCounts {
  /** Indexed characters outside tables (running headers and footers excluded). */
  textChars: number;
  /** Characters inside tables, header rows included. */
  tableChars: number;
  /** From the parser: whether the page paints an image; null when not inspected. */
  hasImage: boolean | null;
}

export function pageKind({ textChars, tableChars, hasImage }: PageCounts): PageKind {
  const total = textChars + tableChars;
  if (total < MIN_TEXT_CHARS) return hasImage === true ? "scanned" : "empty";
  if (tableChars === 0) return "text";
  return tableChars >= TABLE_PAGE_SHARE * total ? "table" : "mixed";
}

/**
 * The coverage report. `instructionPages` are the pages flagged by detectInstructionsToAi (set by
 * analyseDocument); `keywordOnlyPassages` starts at 0 and is set by the embed step.
 */
export function buildCoverage(pages: PageSummary[], instructionPages: number[] = []): Coverage {
  const sorted = [...pages].sort((a, b) => a.pageNo - b.pageNo);
  return {
    pagesTotal: sorted.length,
    pagesWithText: sorted.filter(
      (p) => p.kind === "text" || p.kind === "table" || p.kind === "mixed",
    ).length,
    tablePages: sorted.filter((p) => p.tableConfidence !== null).map((p) => p.pageNo),
    lowConfidenceTablePages: sorted
      .filter((p) => p.tableConfidence !== null && p.tableConfidence < LOW_TABLE_CONFIDENCE)
      .map((p) => p.pageNo),
    scannedPages: sorted.filter((p) => p.kind === "scanned").map((p) => p.pageNo),
    emptyPages: sorted.filter((p) => p.kind === "empty").map((p) => p.pageNo),
    instructionPages: [...new Set(instructionPages)].sort((a, b) => a - b),
    keywordOnlyPassages: 0,
  };
}
