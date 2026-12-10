// Word (.docx) to DocBlocks, in the browser: word/document.xml read with jszip and the small XML
// reader in ./xml, with word/styles.xml for heading levels and word/numbering.xml for bullets
// versus numbers. Paragraphs, Heading 1 to 3 (deeper levels read as 3), lists with nesting, and
// tables (merged cells keep their columns). Text boxes, comments, headers, footers, footnotes
// and deleted (tracked) text are left out. Document text is untrusted data (invariant 11).
import type { DocBlock } from "@sourcelens/shared";

import { BlockWriter, ImportFileError, nestPrefix } from "./blocks";
import {
  attr,
  childElements,
  findAll,
  firstChild,
  isElement,
  localName,
  parseXml,
  type XmlElement,
} from "./xml";
import { loadZip, readPart } from "./zip";

export interface DocxParts {
  document: string;
  styles?: string | null;
  numbering?: string | null;
}

function child(element: XmlElement | undefined, local: string): XmlElement | undefined {
  return element ? firstChild(element, local) : undefined;
}

interface StyleInfo {
  name: string;
  basedOn: string | null;
  outline: number | null;
  numId: string | null;
  ilvl: number;
}

/** Heading level (1 to 9) of a paragraph style, following "based on" links; null for body text. */
function headingResolver(stylesXml: string | null | undefined) {
  const styles = new Map<string, StyleInfo>();
  if (stylesXml) {
    const tree = parseXml(stylesXml);
    for (const style of findAll(tree, "style")) {
      if (attr(style, "type") !== "paragraph") continue;
      const id = attr(style, "styleId");
      if (!id) continue;
      const pPr = child(style, "pPr");
      const outline = attr(child(pPr, "outlineLvl"), "val");
      const numPr = child(pPr, "numPr");
      styles.set(id, {
        name: attr(child(style, "name"), "val") ?? id,
        basedOn: attr(child(style, "basedOn"), "val") ?? null,
        outline: outline !== undefined && /^\d$/.test(outline) ? Number(outline) : null,
        numId: attr(child(numPr, "numId"), "val") ?? null,
        ilvl: Number(attr(child(numPr, "ilvl"), "val") ?? 0) || 0,
      });
    }
  }

  const levelOf = (styleId: string | undefined): number | null => {
    let id = styleId;
    for (let hops = 0; id && hops < 10; hops++) {
      const style = styles.get(id);
      const name = (style?.name ?? id).trim();
      const heading = /^heading\s*([1-9])$/i.exec(name);
      if (heading) return Number(heading[1]);
      if (/^title$/i.test(name)) return 1;
      if (style?.outline !== null && style?.outline !== undefined && style.outline < 9) {
        return style.outline + 1;
      }
      id = style?.basedOn ?? undefined;
    }
    return null;
  };

  const numberingOf = (styleId: string | undefined): { numId: string; ilvl: number } | null => {
    let id = styleId;
    for (let hops = 0; id && hops < 10; hops++) {
      const style = styles.get(id);
      if (style?.numId) return { numId: style.numId, ilvl: style.ilvl };
      id = style?.basedOn ?? undefined;
    }
    return null;
  };

  return { levelOf, numberingOf };
}

/** Whether a list (numId) at a level (ilvl) is numbered (true) or bulleted (false). */
function orderedResolver(numberingXml: string | null | undefined) {
  const formats = new Map<string, Map<number, string>>();
  const abstractOf = new Map<string, string>();
  if (numberingXml) {
    const tree = parseXml(numberingXml);
    for (const abstract of findAll(tree, "abstractNum")) {
      const id = attr(abstract, "abstractNumId");
      if (id === undefined) continue;
      const levels = new Map<number, string>();
      for (const lvl of childElements(abstract, "lvl")) {
        const format = attr(child(lvl, "numFmt"), "val");
        if (format) levels.set(Number(attr(lvl, "ilvl") ?? 0) || 0, format);
      }
      formats.set(id, levels);
    }
    for (const num of findAll(tree, "num")) {
      const id = attr(num, "numId");
      const abstractId = attr(child(num, "abstractNumId"), "val");
      if (id !== undefined && abstractId !== undefined) abstractOf.set(id, abstractId);
    }
  }
  return (numId: string, ilvl: number): boolean => {
    const abstractId = abstractOf.get(numId);
    const format = abstractId ? formats.get(abstractId)?.get(ilvl) : undefined;
    // Without numbering.xml, bullets are the safer reading.
    return format !== undefined && format !== "bullet" && format !== "none";
  };
}

/** Run containers whose text is part of the paragraph. */
const RUN_CONTAINERS = new Set([
  "r",
  "hyperlink",
  "ins",
  "smartTag",
  "fldSimple",
  "customXml",
  "sdt",
  "sdtContent",
  "moveTo",
  "bdo",
  "dir",
]);

/** The visible text of a paragraph: tabs become spaces, line breaks stay. */
function paragraphText(paragraph: XmlElement): string {
  let out = "";
  const visit = (node: XmlElement, depth: number) => {
    if (depth > 64) return;
    for (const part of node.children) {
      if (!isElement(part)) continue;
      const name = localName(part.name);
      if (name === "t") {
        for (const text of part.children) if (typeof text === "string") out += text;
      } else if (name === "tab" || name === "ptab") {
        out += " ";
      } else if (name === "br" || name === "cr") {
        out += "\n";
      } else if (name === "noBreakHyphen") {
        out += "-";
      } else if (RUN_CONTAINERS.has(name)) {
        visit(part, depth + 1);
      }
      // Everything else (properties, drawings, deleted text, field codes) adds no text.
    }
  };
  visit(paragraph, 0);
  return out;
}

function tableRows(table: XmlElement): string[][] {
  const rows: string[][] = [];
  for (const row of childElements(table, "tr")) {
    const cells: string[] = [];
    for (const cell of childElements(row, "tc")) {
      const text = findAll(cell, "p")
        .map(paragraphText)
        .map((t) => t.replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .join(" ");
      cells.push(text);
      const span = Number(attr(child(child(cell, "tcPr"), "gridSpan"), "val") ?? 1);
      for (let extra = 1; extra < Math.min(span, 30); extra++) cells.push("");
    }
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

/** Converts the XML parts of a Word document to blocks. Pure: no zip, no DOM. */
export function docxPartsToBlocks(parts: DocxParts): DocBlock[] {
  const tree = parseXml(parts.document);
  const body = findAll(tree, "body")[0];
  if (!body) return [];
  const styles = headingResolver(parts.styles);
  const isOrdered = orderedResolver(parts.numbering);
  const writer = new BlockWriter();

  let list: { ordered: boolean; items: string[] } | null = null;
  const flushList = () => {
    if (list) writer.list(list.ordered, list.items);
    list = null;
  };

  const paragraph = (p: XmlElement) => {
    const pPr = child(p, "pPr");
    const styleId = attr(child(pPr, "pStyle"), "val");
    const text = paragraphText(p);
    const outline = attr(child(pPr, "outlineLvl"), "val");
    const level =
      outline !== undefined && /^[0-8]$/.test(outline)
        ? Number(outline) + 1
        : styles.levelOf(styleId);

    const numPr = child(pPr, "numPr");
    const ownNumId = attr(child(numPr, "numId"), "val");
    const styleNumbering = styles.numberingOf(styleId);
    const numId = ownNumId ?? styleNumbering?.numId;
    const ilvl = Number(attr(child(numPr, "ilvl"), "val") ?? styleNumbering?.ilvl ?? 0) || 0;

    if (level !== null) {
      flushList();
      writer.heading(level, text);
      return;
    }
    if (numId && numId !== "0") {
      if (!text.trim()) return;
      const ordered = isOrdered(numId, ilvl);
      if (list && ilvl === 0 && list.ordered !== ordered) flushList();
      if (!list) list = { ordered: ilvl === 0 ? ordered : false, items: [] };
      list.items.push(`${nestPrefix(Math.min(ilvl, 8))}${text}`);
      return;
    }
    flushList();
    if (text.trim()) writer.paragraph(text);
  };

  const walk = (container: XmlElement, depth: number) => {
    if (depth > 32) return;
    for (const node of childElements(container)) {
      const name = localName(node.name);
      if (name === "p") paragraph(node);
      else if (name === "tbl") {
        flushList();
        writer.table(tableRows(node));
      } else if (name === "sdt") {
        const content = child(node, "sdtContent");
        if (content) walk(content, depth + 1);
      } else if (name === "customXml" || name === "ins" || name === "moveTo") {
        walk(node, depth + 1);
      } else if (name === "AlternateContent") {
        const choice = childElements(node)[0];
        if (choice) walk(choice, depth + 1);
      }
    }
  };
  walk(body, 0);
  flushList();

  // A document whose text lives only in text boxes: read the boxes, once each. Word writes every
  // box twice (a DrawingML choice and a VML fallback), so fallbacks are skipped.
  if (writer.blocks.length === 0) {
    const boxes: XmlElement[] = [];
    const findBoxes = (node: XmlElement, depth: number) => {
      if (depth > 64) return;
      for (const part of childElements(node)) {
        const name = localName(part.name);
        if (name === "Fallback") continue;
        if (name === "txbxContent") boxes.push(part);
        else findBoxes(part, depth + 1);
      }
    };
    findBoxes(body, 0);
    for (const box of boxes) walk(box, 0);
    flushList();
  }
  return writer.done();
}

/** Reads a .docx file's bytes and converts it to blocks. Throws ImportFileError. */
export async function docxToBlocks(data: ArrayBuffer | Uint8Array): Promise<DocBlock[]> {
  const zip = await loadZip(data, "Word");
  const document = await readPart(zip, "word/document.xml");
  if (!document) {
    throw new ImportFileError(
      "unreadable",
      "This Word file could not be read. Save it again as .docx, or upload it as a PDF.",
    );
  }
  const [styles, numbering] = await Promise.all([
    readPart(zip, "word/styles.xml"),
    readPart(zip, "word/numbering.xml"),
  ]);
  return docxPartsToBlocks({ document, styles, numbering });
}
