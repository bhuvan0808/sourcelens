// Turns the HTML of a web page's article (already reduced by Readability) into DocBlocks: headings,
// paragraphs, lists, tables, quotes and code, in document order. Scripts, styles, navigation,
// asides, footers, forms, images and SVG are dropped; links keep their text and lose their
// address. Page text is untrusted document data: it is only copied into blocks, never interpreted
// (CLAUDE.md invariant 11). Pure apart from parsing; never logs anything.
import type { DocBlock } from "@sourcelens/shared";
import { parseHTML } from "linkedom";

// The API compiles without the DOM library, so the few node members used here are typed locally.
interface DomNode {
  nodeType: number;
  nodeName: string;
  textContent: string | null;
  childNodes: ArrayLike<DomNode>;
  getAttribute?: (name: string) => string | null;
  hasAttribute?: (name: string) => boolean;
}

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const CDATA_NODE = 4;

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

/** Elements whose content never becomes text. */
const DROPPED = new Set([
  "script",
  "style",
  "nav",
  "aside",
  "footer",
  "form",
  "svg",
  "img",
  "noscript",
  "template",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "canvas",
  "video",
  "audio",
  "picture",
  "source",
  "track",
  "map",
  "button",
  "input",
  "select",
  "textarea",
  "dialog",
  "head",
  "title",
  "meta",
  "link",
  "base",
]);

/** Elements that end the running paragraph before and after their content. */
const BLOCK_CONTAINERS = new Set([
  "address",
  "article",
  "body",
  "caption",
  "center",
  "dd",
  "details",
  "dl",
  "dt",
  "div",
  "fieldset",
  "figcaption",
  "figure",
  "header",
  "hgroup",
  "html",
  "legend",
  "li",
  "main",
  "p",
  "section",
  "summary",
  "td",
  "th",
  "tr",
]);

/** Nesting deeper than this is read as plain text, so a hostile page cannot exhaust the stack. */
const MAX_DEPTH = 256;

/**
 * Characters that draw as nothing (or as "?") and carry no meaning in a converted document: soft
 * hyphens, zero-width spaces and joiners, byte order marks and other default-ignorable ones.
 */
const INVISIBLE = /\p{Default_Ignorable_Code_Point}/gu;

function tagOf(node: DomNode): string {
  return node.nodeName.toLowerCase();
}

function isHidden(node: DomNode): boolean {
  if (!node.getAttribute) return false;
  if (node.hasAttribute?.("hidden")) return true;
  if (node.getAttribute("aria-hidden") === "true") return true;
  const style = node.getAttribute("style");
  return style !== null && /display\s*:\s*none|visibility\s*:\s*hidden/i.test(style);
}

/** HTML whitespace collapsing: any run of spaces, tabs or newlines becomes one space. */
function collapse(text: string): string {
  return text.replace(INVISIBLE, "").replace(/\s+/g, " ");
}

/** Trims each line, drops empty lines at the edges and squeezes runs of blank lines. */
function tidyLines(text: string): string {
  return text
    .split("\n")
    .map((line) => line.replace(/ {2,}/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function truncate(text: string, max: number): string {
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
  return out.filter((s) => s.length > 0);
}

/**
 * The visible text of a subtree. Line breaks (`br`) become "\n"; block boundaries become
 * `blockSeparator`. Dropped and hidden elements contribute nothing; with `skipLists`, neither do
 * nested ul and ol elements (a list item's own text).
 */
function textOf(node: DomNode, blockSeparator: string, depth = 0, skipLists = false): string {
  let out = "";
  const children = node.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children[i] as DomNode;
    if (child.nodeType === TEXT_NODE || child.nodeType === CDATA_NODE) {
      out += collapse(child.textContent ?? "");
      continue;
    }
    if (child.nodeType !== ELEMENT_NODE) continue;
    const tag = tagOf(child);
    if (DROPPED.has(tag) || isHidden(child)) continue;
    if (skipLists && (tag === "ul" || tag === "ol")) continue;
    if (tag === "br") {
      out += "\n";
      continue;
    }
    if (depth >= MAX_DEPTH) {
      out += collapse(child.textContent ?? "");
      continue;
    }
    const inner = textOf(child, blockSeparator, depth + 1, skipLists);
    const isBlock =
      BLOCK_CONTAINERS.has(tag) ||
      /^h[1-6]$/.test(tag) ||
      tag === "ul" ||
      tag === "ol" ||
      tag === "table" ||
      tag === "blockquote" ||
      tag === "pre";
    out += isBlock ? `${blockSeparator}${inner}${blockSeparator}` : inner;
  }
  return out;
}

/** Text for a one-line field (heading, list item, table cell): no line breaks, single spaces. */
function lineText(node: DomNode): string {
  return textOf(node, " ").replace(/\s+/g, " ").trim();
}

class BlockWriter {
  readonly blocks: DocBlock[] = [];
  private inline = "";

  /** Adds running inline text (already collapsed, with "\n" for line breaks). */
  addInline(text: string): void {
    this.inline += text;
  }

  /** Ends the running paragraph, if it holds any text. */
  flush(): void {
    const text = tidyLines(this.inline);
    this.inline = "";
    if (text) this.paragraph(text);
  }

  paragraph(text: string): void {
    for (const piece of splitText(text, BLOCK_LIMITS.textChars)) {
      this.blocks.push({ type: "paragraph", text: piece });
    }
  }

  heading(level: 1 | 2 | 3, text: string): void {
    if (!text) return;
    // A "heading" this long is not a heading; keep its text as a paragraph.
    if (text.length > BLOCK_LIMITS.headingChars) this.paragraph(text);
    else this.blocks.push({ type: "heading", level, text });
  }

  list(ordered: boolean, items: string[]): void {
    const kept = items
      .map((item) => truncate(item, BLOCK_LIMITS.listItemChars))
      .filter((item) => item.length > 0);
    for (let i = 0; i < kept.length; i += BLOCK_LIMITS.listItems) {
      this.blocks.push({ type: "list", ordered, items: kept.slice(i, i + BLOCK_LIMITS.listItems) });
    }
  }

  table(rows: string[][]): void {
    if (rows.length === 0) return;
    const width = Math.min(BLOCK_LIMITS.rowCells, Math.max(...rows.map((r) => r.length)));
    const padded = rows.map((r) => {
      const cells = r.slice(0, width).map((c) => truncate(c, BLOCK_LIMITS.cellChars));
      while (cells.length < width) cells.push("");
      return cells;
    });
    const [header, ...body] = padded;
    if (!header) return;
    // A very long table continues in more tables, each starting with the header row again.
    const perTable = BLOCK_LIMITS.tableRows - 1;
    if (body.length === 0) {
      this.blocks.push({ type: "table", rows: [header] });
      return;
    }
    for (let i = 0; i < body.length; i += perTable) {
      this.blocks.push({ type: "table", rows: [header, ...body.slice(i, i + perTable)] });
    }
  }

  quote(text: string): void {
    for (const piece of splitText(text, BLOCK_LIMITS.textChars)) {
      this.blocks.push({ type: "quote", text: piece });
    }
  }

  code(text: string): void {
    for (const piece of splitText(text, BLOCK_LIMITS.textChars)) {
      this.blocks.push({ type: "code", text: piece });
    }
  }
}

/** The ul and ol elements inside a list item that are not inside another of them. */
function nestedLists(node: DomNode, depth: number, out: DomNode[]): void {
  const children = node.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children[i] as DomNode;
    if (child.nodeType !== ELEMENT_NODE || isHidden(child)) continue;
    const tag = tagOf(child);
    if (DROPPED.has(tag)) continue;
    if (tag === "ul" || tag === "ol") out.push(child);
    else if (depth < MAX_DEPTH) nestedLists(child, depth + 1, out);
  }
}

/** Items of a ul or ol; nested lists follow their parent item, marked with a dash per level. */
function listItems(list: DomNode, depth: number, out: string[], nesting = 0): void {
  if (depth >= MAX_DEPTH) return;
  const children = list.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children[i] as DomNode;
    if (child.nodeType !== ELEMENT_NODE || isHidden(child)) continue;
    const tag = tagOf(child);
    if (tag === "ul" || tag === "ol") {
      listItems(child, depth + 1, out, nesting + 1);
      continue;
    }
    if (tag !== "li") continue;
    // The item's own text, then its nested lists.
    const text = textOf(child, " ", depth + 1, true)
      .replace(/\s+/g, " ")
      .trim();
    if (text) out.push(nesting > 0 ? `${"– ".repeat(nesting)}${text}` : text);
    const nested: DomNode[] = [];
    nestedLists(child, depth + 1, nested);
    for (const sub of nested) listItems(sub, depth + 1, out, nesting + 1);
  }
}

/** Rows of a table (th and td text), from its own rows only: nested tables are cell text. */
function tableRows(table: DomNode): { caption: string; rows: string[][] } {
  let caption = "";
  const rows: string[][] = [];
  const readRow = (tr: DomNode) => {
    const cells: string[] = [];
    const parts = tr.childNodes;
    for (let i = 0; i < parts.length; i++) {
      const cell = parts[i] as DomNode;
      if (cell.nodeType !== ELEMENT_NODE || isHidden(cell)) continue;
      const tag = tagOf(cell);
      if (tag === "td" || tag === "th") cells.push(lineText(cell));
    }
    if (cells.some((c) => c.length > 0)) rows.push(cells);
  };
  const visit = (node: DomNode) => {
    const children = node.childNodes;
    for (let i = 0; i < children.length; i++) {
      const child = children[i] as DomNode;
      if (child.nodeType !== ELEMENT_NODE || isHidden(child)) continue;
      const tag = tagOf(child);
      if (tag === "caption") caption = lineText(child);
      else if (tag === "tr") readRow(child);
      else if (tag === "thead" || tag === "tbody" || tag === "tfoot") visit(child);
    }
  };
  visit(table);
  return { caption, rows };
}

function walk(node: DomNode, writer: BlockWriter, depth: number): void {
  const children = node.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children[i] as DomNode;
    if (child.nodeType === TEXT_NODE || child.nodeType === CDATA_NODE) {
      writer.addInline(collapse(child.textContent ?? ""));
      continue;
    }
    if (child.nodeType !== ELEMENT_NODE) continue;
    const tag = tagOf(child);
    if (DROPPED.has(tag) || isHidden(child)) continue;

    if (depth >= MAX_DEPTH) {
      writer.addInline(collapse(child.textContent ?? ""));
      continue;
    }
    const heading = /^h([1-6])$/.exec(tag);
    if (heading) {
      writer.flush();
      const level = Math.min(3, Number(heading[1])) as 1 | 2 | 3;
      writer.heading(level, lineText(child));
      continue;
    }
    switch (tag) {
      case "br":
        writer.addInline("\n");
        break;
      case "hr":
        writer.flush();
        break;
      case "ul":
      case "ol": {
        writer.flush();
        const items: string[] = [];
        listItems(child, depth + 1, items);
        writer.list(tag === "ol", items);
        break;
      }
      case "table": {
        writer.flush();
        const { caption, rows } = tableRows(child);
        if (caption) writer.paragraph(caption);
        writer.table(rows);
        break;
      }
      case "blockquote": {
        writer.flush();
        const text = tidyLines(textOf(child, "\n", depth + 1));
        if (text) writer.quote(text);
        break;
      }
      case "pre": {
        writer.flush();
        // Code keeps its own spacing; only trailing spaces and blank edges go.
        const text = (child.textContent ?? "")
          .replace(INVISIBLE, "")
          .replace(/\r\n?/g, "\n")
          .split("\n")
          .map((line) => line.replace(/[ \t]+$/, ""))
          .join("\n")
          .replace(/^\n+|\n+$/g, "");
        if (text.trim()) writer.code(text);
        break;
      }
      default:
        if (BLOCK_CONTAINERS.has(tag)) {
          writer.flush();
          walk(child, writer, depth + 1);
          writer.flush();
        } else {
          walk(child, writer, depth + 1);
        }
    }
  }
  if (depth === 0) writer.flush();
}

/** Converts a parsed element (or document body) to blocks. */
export function nodeToBlocks(root: unknown): DocBlock[] {
  const writer = new BlockWriter();
  walk(root as DomNode, writer, 0);
  return writer.blocks;
}

/** Converts an HTML fragment or document to blocks. */
export function htmlToBlocks(html: string): DocBlock[] {
  const { document } = parseHTML(
    /<html[\s>]/i.test(html)
      ? html
      : `<!doctype html><html><head></head><body>${html}</body></html>`,
  );
  const body = (document as unknown as { body: DomNode | null }).body;
  return body ? nodeToBlocks(body) : [];
}

/** Characters of text the blocks carry (what a reader would read). */
export function blockChars(blocks: readonly DocBlock[]): number {
  let total = 0;
  for (const block of blocks) {
    switch (block.type) {
      case "heading":
      case "paragraph":
      case "quote":
      case "code":
        total += block.text.length;
        break;
      case "list":
        for (const item of block.items) total += item.length;
        break;
      case "table":
        for (const row of block.rows) for (const cell of row) total += cell.length;
        break;
      case "pagebreak":
        break;
    }
  }
  return total;
}

/** Plain text (text/plain) as paragraphs: blank lines separate them, line breaks are kept. */
export function plainTextToBlocks(text: string): DocBlock[] {
  const writer = new BlockWriter();
  const normalised = text.replace(INVISIBLE, "").replace(/\r\n?/g, "\n").replace(/\t/g, "    ");
  for (const part of normalised.split(/\n[^\S\n]*\n/)) {
    const tidy = part
      .split("\n")
      .map((line) => line.replace(/\s+$/, ""))
      .join("\n")
      .replace(/^\n+|\n+$/g, "");
    if (tidy.trim()) writer.paragraph(tidy);
  }
  return writer.blocks;
}
