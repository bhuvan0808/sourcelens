// Shared pieces of the browser-side converters (lib/import/*): DocBlock limits, a writer that
// keeps every block inside them, and the import-wide checks. Block text is document text:
// untrusted data that is only copied, never interpreted (CLAUDE.md invariant 11). Nothing here
// logs anything (invariant 15). Mirrors apps/api/src/imports/html-blocks.ts, which apps/web may
// not import.
import { type DocBlock, IMPORT_LIMITS } from "@sourcelens/shared";

/** DocBlock limits (packages/shared/src/imports.ts). */
export const BLOCK_LIMITS = {
  headingChars: 500,
  textChars: 20_000,
  listItemChars: 5_000,
  listItems: 1_000,
  cellChars: 1_000,
  rowCells: 30,
  tableRows: 5_000,
} as const;

/**
 * The POST /imports/text body limit is 4,500 KB (apps/api/src/routes/imports.ts); stay under it
 * with room for the request's own JSON.
 */
export const MAX_BODY_BYTES = 4_400_000;

/**
 * A problem with a file or pasted text, found before anything is sent. The message is written for
 * the person (what happened and what to do) and never contains document text.
 */
export class ImportFileError extends Error {
  override readonly name = "ImportFileError";
  constructor(
    readonly code: "unsupported_type" | "too_large" | "empty" | "unreadable",
    message: string,
  ) {
    super(message);
  }
}

/**
 * Soft hyphens, zero-width spaces and joiners, byte order marks and other characters that draw as
 * nothing. Built with the constructor because the web app's TypeScript target predates `\p{}`.
 */
const INVISIBLE = /\p{Default_Ignorable_Code_Point}/gu;

/** Control characters other than tab, line feed and carriage return. */
function isStrayControl(code: number): boolean {
  return (code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127;
}

/** Removes invisible and control characters and normalises line endings to "\n". */
export function cleanText(text: string): string {
  let out = text.replace(INVISIBLE, "").replace(/\r\n?/g, "\n");
  for (let i = 0; i < out.length; i++) {
    if (isStrayControl(out.charCodeAt(i))) {
      let clean = "";
      for (const ch of out) if (!isStrayControl(ch.charCodeAt(0))) clean += ch;
      out = clean;
      break;
    }
  }
  return out;
}

/** HTML-style whitespace collapsing: any run of spaces, tabs or newlines becomes one space. */
export function collapse(text: string): string {
  return cleanText(text).replace(/\s+/g, " ");
}

/** One line: no line breaks, single spaces, trimmed. */
export function oneLine(text: string): string {
  return collapse(text).trim();
}

/** Trims each line, drops empty lines at the edges and squeezes runs of blank lines. */
export function tidyLines(text: string): string {
  return text
    .split("\n")
    .map((line) => line.replace(/[ \t]{2,}/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** Splits text into pieces of at most `max` characters, at a line break or space when one is near. */
export function splitText(text: string, max: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const window = rest.slice(0, max);
    let cut = window.lastIndexOf("\n");
    if (cut < max * 0.5) cut = window.lastIndexOf(" ");
    if (cut < max * 0.5) cut = max;
    out.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest.length > 0) out.push(rest);
  return out.filter((piece) => piece.length > 0);
}

/** "– " per nesting level, the prefix a nested list item carries (as the API's web pages do). */
export function nestPrefix(level: number): string {
  return level > 0 ? "– ".repeat(Math.min(level, 8)) : "";
}

/** Collects blocks, keeping each inside the DocBlock limits and dropping empty ones. */
export class BlockWriter {
  readonly blocks: DocBlock[] = [];

  heading(level: number, text: string): void {
    const clean = oneLine(text);
    if (!clean) return;
    // A "heading" this long is not a heading; keep its text as a paragraph.
    if (clean.length > BLOCK_LIMITS.headingChars) {
      this.paragraph(clean);
      return;
    }
    const capped = (level <= 1 ? 1 : level === 2 ? 2 : 3) as 1 | 2 | 3;
    this.blocks.push({ type: "heading", level: capped, text: clean });
  }

  paragraph(text: string): void {
    const clean = tidyLines(cleanText(text));
    for (const piece of splitText(clean, BLOCK_LIMITS.textChars)) {
      this.blocks.push({ type: "paragraph", text: piece });
    }
  }

  quote(text: string): void {
    const clean = tidyLines(cleanText(text));
    for (const piece of splitText(clean, BLOCK_LIMITS.textChars)) {
      this.blocks.push({ type: "quote", text: piece });
    }
  }

  /** Code keeps its own spacing; only trailing spaces and blank edges go. */
  code(text: string): void {
    const clean = cleanText(text)
      .split("\n")
      .map((line) => line.replace(/[ \t]+$/, ""))
      .join("\n")
      .replace(/^\n+|\n+$/g, "");
    if (!clean.trim()) return;
    for (const piece of splitText(clean, BLOCK_LIMITS.textChars)) {
      this.blocks.push({ type: "code", text: piece });
    }
  }

  list(ordered: boolean, items: readonly string[]): void {
    const kept = items
      .map((item) => truncate(oneLine(item), BLOCK_LIMITS.listItemChars))
      // Drop empty items, and nesting dashes with no text after them.
      .filter((item) => !/^(?:–\s*)*$/.test(item));
    for (let i = 0; i < kept.length; i += BLOCK_LIMITS.listItems) {
      this.blocks.push({ type: "list", ordered, items: kept.slice(i, i + BLOCK_LIMITS.listItems) });
    }
  }

  /**
   * A table: the first row is the header. Rows are padded to one width (at most 30 cells); a very
   * long table continues in more tables, each starting with the header row again.
   */
  table(rows: readonly (readonly string[])[]): void {
    const cleaned = rows
      .map((row) => row.map((cell) => truncate(oneLine(cell), BLOCK_LIMITS.cellChars)))
      .filter((row) => row.some((cell) => cell.length > 0));
    if (cleaned.length === 0) return;
    const width = Math.max(
      1,
      Math.min(BLOCK_LIMITS.rowCells, Math.max(...cleaned.map((row) => row.length))),
    );
    const padded = cleaned.map((row) => {
      const cells = row.slice(0, width);
      while (cells.length < width) cells.push("");
      return cells;
    });
    const [header, ...body] = padded;
    if (!header) return;
    if (body.length === 0) {
      this.blocks.push({ type: "table", rows: [header] });
      return;
    }
    const perTable = BLOCK_LIMITS.tableRows - 1;
    for (let i = 0; i < body.length; i += perTable) {
      this.blocks.push({ type: "table", rows: [header, ...body.slice(i, i + perTable)] });
    }
  }

  pagebreak(): void {
    const last = this.blocks[this.blocks.length - 1];
    if (last && last.type !== "pagebreak") this.blocks.push({ type: "pagebreak" });
  }

  /** The blocks, without a page break at the end. */
  done(): DocBlock[] {
    while (this.blocks[this.blocks.length - 1]?.type === "pagebreak") this.blocks.pop();
    return this.blocks;
  }
}

/** Characters of text across the blocks, counted as the API counts IMPORT_LIMITS.maxChars. */
export function blockChars(blocks: readonly DocBlock[]): number {
  let total = 0;
  for (const block of blocks) {
    switch (block.type) {
      case "list":
        for (const item of block.items) total += item.length;
        break;
      case "table":
        for (const row of block.rows) for (const cell of row) total += cell.length;
        break;
      case "pagebreak":
        break;
      default:
        total += block.text.length;
    }
  }
  return total;
}

/** Plain text as paragraphs: blank lines separate them, line breaks inside one are kept. */
export function textToBlocks(text: string): DocBlock[] {
  const writer = new BlockWriter();
  const normalised = cleanText(text).replace(/\t/g, "    ");
  for (const part of normalised.split(/\n[^\S\n]*\n/)) {
    if (part.trim()) writer.paragraph(part);
  }
  return writer.done();
}

/** What is being imported: a file, or text pasted into the box. The next step differs. */
export type ImportSubject = "file" | "text";

const NO_TEXT: Record<ImportSubject, string> = {
  file: "This file has no text SourceLens can read. Try another file, or paste the text.",
  text: "There is nothing to read in what you pasted. Paste the text again, or add it as a file.",
};

const TOO_LONG: Record<ImportSubject, { name: string; step: string }> = {
  file: { name: "This file", step: "split it into smaller files" },
  text: { name: "This text", step: "paste it in smaller parts" },
};

/**
 * The import-wide checks the API makes, made first: some text, at most 20,000 blocks and
 * 1,500,000 characters. Throws ImportFileError with the next step for a file or for pasted text.
 */
export function checkImportBlocks(
  blocks: readonly DocBlock[],
  subject: ImportSubject = "file",
): void {
  if (!blocks.some((block) => block.type !== "pagebreak")) {
    throw new ImportFileError("empty", NO_TEXT[subject]);
  }
  if (blocks.length > IMPORT_LIMITS.maxBlocks || blockChars(blocks) > IMPORT_LIMITS.maxChars) {
    const { name, step } = TOO_LONG[subject];
    throw new ImportFileError(
      "too_large",
      `${name} is too long for one document. Imports can hold up to ${IMPORT_LIMITS.maxChars.toLocaleString("en-GB")} characters: ${step}.`,
    );
  }
}
