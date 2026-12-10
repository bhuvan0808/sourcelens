// HTML (.html, .htm) to DocBlocks, with the same mapping the API uses for web pages
// (apps/api/src/imports/html-blocks.ts): h1 to h6, paragraphs, lists, tables, block quotes and
// preformatted code, in document order. Scripts, styles, navigation, forms, images, SVG and
// hidden elements are dropped; links keep their text and lose their address. The file is parsed
// with DOMParser into a detached document that is never inserted into the page, so nothing in it
// runs or loads. The walk (`nodeToBlocks`) works on any tree with the few node members below, so
// it is unit-tested without a browser DOM. Page text is untrusted data (invariant 11).
import type { DocBlock } from "@sourcelens/shared";

import { BlockWriter, cleanText, collapse, tidyLines } from "./blocks";

/** The node members the walk reads. DOM nodes have them; tests build plain objects. */
export interface HtmlNode {
  nodeType: number;
  nodeName: string;
  textContent: string | null;
  childNodes: ArrayLike<HtmlNode>;
  getAttribute?: (name: string) => string | null;
  hasAttribute?: (name: string) => boolean;
}

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const CDATA_NODE = 4;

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

function tagOf(node: HtmlNode): string {
  return node.nodeName.toLowerCase();
}

function isHidden(node: HtmlNode): boolean {
  if (!node.getAttribute) return false;
  if (node.hasAttribute?.("hidden")) return true;
  if (node.getAttribute("aria-hidden") === "true") return true;
  const style = node.getAttribute("style");
  return style !== null && /display\s*:\s*none|visibility\s*:\s*hidden/i.test(style);
}

/**
 * The visible text of a subtree. Line breaks (`br`) become "\n"; block boundaries become
 * `blockSeparator`. With `skipLists`, nested ul and ol elements add nothing (a list item's own text).
 */
function textOf(node: HtmlNode, blockSeparator: string, depth = 0, skipLists = false): string {
  let out = "";
  const children = node.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children[i] as HtmlNode;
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

/** Text for a one-line field (heading, list item, table cell). */
function lineText(node: HtmlNode): string {
  return textOf(node, " ").replace(/\s+/g, " ").trim();
}

/** The ul and ol elements inside a list item that are not inside another of them. */
function nestedLists(node: HtmlNode, depth: number, out: HtmlNode[]): void {
  const children = node.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children[i] as HtmlNode;
    if (child.nodeType !== ELEMENT_NODE || isHidden(child)) continue;
    const tag = tagOf(child);
    if (DROPPED.has(tag)) continue;
    if (tag === "ul" || tag === "ol") out.push(child);
    else if (depth < MAX_DEPTH) nestedLists(child, depth + 1, out);
  }
}

/** Items of a ul or ol; nested lists follow their parent item, marked with a dash per level. */
function listItems(list: HtmlNode, depth: number, out: string[], nesting = 0): void {
  if (depth >= MAX_DEPTH) return;
  const children = list.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children[i] as HtmlNode;
    if (child.nodeType !== ELEMENT_NODE || isHidden(child)) continue;
    const tag = tagOf(child);
    if (tag === "ul" || tag === "ol") {
      listItems(child, depth + 1, out, nesting + 1);
      continue;
    }
    if (tag !== "li") continue;
    const text = textOf(child, " ", depth + 1, true)
      .replace(/\s+/g, " ")
      .trim();
    if (text) out.push(nesting > 0 ? `${"– ".repeat(Math.min(nesting, 8))}${text}` : text);
    const nested: HtmlNode[] = [];
    nestedLists(child, depth + 1, nested);
    for (const sub of nested) listItems(sub, depth + 1, out, nesting + 1);
  }
}

/** Rows of a table (th and td text), from its own rows only: nested tables are cell text. */
function tableRows(table: HtmlNode): { caption: string; rows: string[][] } {
  let caption = "";
  const rows: string[][] = [];
  const readRow = (tr: HtmlNode) => {
    const cells: string[] = [];
    const parts = tr.childNodes;
    for (let i = 0; i < parts.length; i++) {
      const cell = parts[i] as HtmlNode;
      if (cell.nodeType !== ELEMENT_NODE || isHidden(cell)) continue;
      const tag = tagOf(cell);
      if (tag === "td" || tag === "th") cells.push(lineText(cell));
    }
    if (cells.some((c) => c.length > 0)) rows.push(cells);
  };
  const visit = (node: HtmlNode) => {
    const children = node.childNodes;
    for (let i = 0; i < children.length; i++) {
      const child = children[i] as HtmlNode;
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

class HtmlWriter extends BlockWriter {
  private inline = "";

  addInline(text: string): void {
    this.inline += text;
  }

  /** Ends the running paragraph, if it holds any text. */
  flush(): void {
    const text = tidyLines(this.inline);
    this.inline = "";
    if (text) this.paragraph(text);
  }
}

function walk(node: HtmlNode, writer: HtmlWriter, depth: number): void {
  const children = node.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children[i] as HtmlNode;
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
      writer.heading(Number(heading[1]), lineText(child));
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
      case "pre":
        writer.flush();
        writer.code(cleanText(child.textContent ?? ""));
        break;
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
export function nodeToBlocks(root: HtmlNode): DocBlock[] {
  const writer = new HtmlWriter();
  walk(root, writer, 0);
  return writer.done();
}

/**
 * Converts an HTML file's text to blocks, in the browser. DOMParser makes an inert document:
 * scripts do not run and nothing loads while it is read.
 */
export function htmlToBlocks(html: string): { blocks: DocBlock[]; title: string | null } {
  const document = new DOMParser().parseFromString(html, "text/html");
  const title = document.title.replace(/\s+/g, " ").trim() || null;
  const body = document.body as unknown as HtmlNode | null;
  return { blocks: body ? nodeToBlocks(body) : [], title };
}
