// CSV (.csv) to one table block: an RFC 4180 reader (quoted fields may hold commas, quotes and
// line breaks), with the delimiter guessed between comma, semicolon and tab from the first line.
// At most 5,000 rows (the header included) and 30 columns are kept, and the document says so
// when it was cut. Cell text is untrusted document data (invariant 11).
import { type DocBlock, IMPORT_LIMITS } from "@sourcelens/shared";

import { BLOCK_LIMITS, BlockWriter, cleanText } from "./blocks";

export const CSV_LIMITS = {
  rows: BLOCK_LIMITS.tableRows,
  columns: BLOCK_LIMITS.rowCells,
  /** Characters of cell text kept, under the import limit with room for the note. */
  chars: Math.floor(IMPORT_LIMITS.maxChars * 0.95),
} as const;

export interface CsvTable {
  /** Kept rows, the header first, each at most `CSV_LIMITS.columns` cells. */
  rows: string[][];
  /** Rows in the file (the header included), blank lines left out. */
  totalRows: number;
  /** The widest row in the file. */
  totalColumns: number;
  /** Rows were left out (the row or character limit). */
  rowsCut: boolean;
  columnsCut: boolean;
}

/** The delimiter used most often outside quotes on the first line; a comma when none is. */
export function guessDelimiter(text: string): string {
  const counts = new Map<string, number>([
    [",", 0],
    [";", 0],
    ["\t", 0],
  ]);
  let quoted = false;
  for (let i = 0; i < text.length && i < 10_000; i++) {
    const ch = text[i] as string;
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === "\n" || ch === "\r")) break;
    else if (!quoted && counts.has(ch)) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let best = ",";
  let bestCount = 0;
  for (const [delimiter, count] of counts) {
    if (count > bestCount) {
      best = delimiter;
      bestCount = count;
    }
  }
  return best;
}

/**
 * Reads CSV text. Keeps at most `maxRows` rows and `maxColumns` cells per row (and `maxChars`
 * characters of cell text) while counting the whole file.
 */
export function parseCsv(
  source: string,
  {
    maxRows = CSV_LIMITS.rows,
    maxColumns = CSV_LIMITS.columns,
    maxChars = CSV_LIMITS.chars,
    delimiter,
  }: { maxRows?: number; maxColumns?: number; maxChars?: number; delimiter?: string } = {},
): CsvTable {
  const text = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
  const sep = delimiter ?? guessDelimiter(text);
  const rows: string[][] = [];
  let totalRows = 0;
  let totalColumns = 0;
  let chars = 0;
  let rowsCut = false;
  let columnsCut = false;

  let row: string[] = [];
  let field = "";
  let quoted = false;
  let fieldStarted = false;

  const endField = () => {
    row.push(field);
    field = "";
    fieldStarted = false;
  };
  const endRow = () => {
    endField();
    const blank = row.length === 1 && row[0]?.trim() === "";
    if (!blank) {
      totalRows += 1;
      totalColumns = Math.max(totalColumns, row.length);
      if (row.length > maxColumns) columnsCut = true;
      const kept = row.slice(0, maxColumns);
      const size = kept.reduce((n, cell) => n + cell.length, 0);
      if (rows.length < maxRows && !rowsCut && chars + size <= maxChars) {
        rows.push(kept);
        chars += size;
      } else {
        rowsCut = true;
      }
    }
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && !fieldStarted) {
      quoted = true;
      fieldStarted = true;
    } else if (ch === sep) {
      endField();
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else {
      field += ch;
      fieldStarted = true;
    }
  }
  if (field.length > 0 || row.length > 0 || quoted) endRow();

  return { rows, totalRows, totalColumns, rowsCut, columnsCut };
}

/** The note a cut table carries, in the document and on screen. */
export function csvCutNote(table: CsvTable): string | null {
  if (!table.rowsCut && !table.columnsCut) return null;
  const parts: string[] = [];
  if (table.rowsCut) {
    parts.push(
      `the first ${table.rows.length.toLocaleString("en-GB")} of ${table.totalRows.toLocaleString("en-GB")} rows`,
    );
  }
  if (table.columnsCut) {
    parts.push(
      `the first ${CSV_LIMITS.columns} of ${table.totalColumns.toLocaleString("en-GB")} columns`,
    );
  }
  return `Only ${parts.join(" and ")} of this file were imported.`;
}

export interface CsvImport {
  blocks: DocBlock[];
  /** Set when rows or columns were left out. */
  note: string | null;
}

export function csvToBlocks(source: string): CsvImport {
  const table = parseCsv(cleanText(source));
  const writer = new BlockWriter();
  const note = csvCutNote(table);
  if (note) writer.paragraph(note);
  writer.table(table.rows);
  return { blocks: writer.done(), note };
}
