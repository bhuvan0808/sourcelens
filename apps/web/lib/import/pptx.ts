// PowerPoint (.pptx) to DocBlocks, in the browser: slides in presentation order, each opening
// with a heading "Slide N: <title>", then its text as paragraphs or list items and its tables,
// then its speaker notes as a quote; a page break between slides. Pictures, charts and
// SmartArt are left out. Slide text is untrusted document data (invariant 11).
import type { DocBlock } from "@sourcelens/shared";
import type JSZip from "jszip";

import { BlockWriter, ImportFileError, nestPrefix } from "./blocks";
import {
  attr,
  childElements,
  findAll,
  findFirst,
  firstChild,
  isElement,
  localName,
  parseXml,
  type XmlElement,
} from "./xml";
import { loadZip, readPart, resolvePartPath } from "./zip";

export interface SlideParts {
  /** ppt/slides/slideN.xml */
  slide: string;
  /** Its notes slide, when it has one. */
  notes?: string | null;
}

function child(element: XmlElement | undefined, local: string): XmlElement | undefined {
  return element ? firstChild(element, local) : undefined;
}

/** Placeholders that carry no content of their own on a slide. */
const SKIPPED_PLACEHOLDERS = new Set(["sldNum", "dt", "ftr", "hdr", "sldImg"]);

interface Paragraph {
  text: string;
  level: number;
  bullet: "none" | "bullet" | "number" | "inherit";
}

function paragraphs(txBody: XmlElement | undefined): Paragraph[] {
  if (!txBody) return [];
  const out: Paragraph[] = [];
  for (const p of childElements(txBody, "p")) {
    let text = "";
    const visit = (node: XmlElement, depth: number) => {
      if (depth > 16) return;
      for (const part of node.children) {
        if (!isElement(part)) continue;
        const name = localName(part.name);
        if (name === "t") {
          for (const piece of part.children) if (typeof piece === "string") text += piece;
        } else if (name === "br") {
          text += "\n";
        } else if (name === "r" || name === "fld") {
          visit(part, depth + 1);
        }
      }
    };
    visit(p, 0);
    const pPr = child(p, "pPr");
    let bullet: Paragraph["bullet"] = "inherit";
    if (child(pPr, "buNone")) bullet = "none";
    else if (child(pPr, "buAutoNum")) bullet = "number";
    else if (child(pPr, "buChar") || child(pPr, "buBlip")) bullet = "bullet";
    const level = Math.min(8, Number(attr(pPr, "lvl") ?? 0) || 0);
    out.push({ text, level, bullet });
  }
  return out;
}

function placeholderType(shape: XmlElement): string | null {
  const nv = child(shape, "nvSpPr");
  const ph = child(child(nv, "nvPr"), "ph");
  if (!ph) return null;
  return attr(ph, "type") ?? "body";
}

function tableRows(table: XmlElement): string[][] {
  return childElements(table, "tr").map((row) =>
    childElements(row, "tc").map((cell) =>
      paragraphs(child(cell, "txBody"))
        .map((p) => p.text.replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .join(" "),
    ),
  );
}

type Item =
  | { kind: "title"; text: string }
  | { kind: "text"; paragraphs: Paragraph[]; bulletsByDefault: boolean }
  | { kind: "table"; rows: string[][] };

/** Shapes of a shape tree in drawing order, groups opened in place. */
function slideItems(tree: XmlElement): Item[] {
  const items: Item[] = [];
  const visit = (container: XmlElement, depth: number) => {
    if (depth > 16) return;
    for (const shape of childElements(container)) {
      const name = localName(shape.name);
      if (name === "grpSp") {
        visit(shape, depth + 1);
      } else if (name === "sp") {
        const type = placeholderType(shape);
        if (type && SKIPPED_PLACEHOLDERS.has(type)) continue;
        const paras = paragraphs(child(shape, "txBody"));
        if (type === "title" || type === "ctrTitle") {
          const text = paras
            .map((p) => p.text.replace(/\s+/g, " ").trim())
            .filter(Boolean)
            .join(" ");
          if (text) items.push({ kind: "title", text });
        } else if (paras.some((p) => p.text.trim())) {
          items.push({
            kind: "text",
            paragraphs: paras,
            bulletsByDefault: type === "body" || type === "obj",
          });
        }
      } else if (name === "graphicFrame") {
        for (const table of findAll(shape, "tbl"))
          items.push({ kind: "table", rows: tableRows(table) });
      } else if (name === "AlternateContent") {
        const choice = childElements(shape)[0];
        if (choice) visit(choice, depth + 1);
      }
    }
  };
  const spTree = findFirst(tree, "spTree");
  if (spTree) visit(spTree, 0);
  return items;
}

function writeText(writer: BlockWriter, item: Extract<Item, { kind: "text" }>): void {
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (list) writer.list(list.ordered, list.items);
    list = null;
  };
  for (const p of item.paragraphs) {
    if (!p.text.trim()) continue;
    const isItem =
      p.bullet === "bullet" ||
      p.bullet === "number" ||
      (p.bullet === "inherit" && item.bulletsByDefault);
    if (!isItem) {
      flush();
      writer.paragraph(p.text);
      continue;
    }
    const ordered = p.bullet === "number";
    if (list && p.level === 0 && list.ordered !== ordered) flush();
    if (!list) list = { ordered: p.level === 0 ? ordered : false, items: [] };
    list.items.push(`${nestPrefix(p.level)}${p.text}`);
  }
  flush();
}

/** The text of a notes slide: its body placeholder, line by line. */
function notesText(xml: string): string {
  const tree = parseXml(xml);
  const lines: string[] = [];
  for (const shape of findAll(tree, "sp")) {
    if (placeholderType(shape) !== "body") continue;
    for (const p of paragraphs(child(shape, "txBody"))) {
      const line = p.text.trim();
      if (line) lines.push(line);
    }
  }
  return lines.join("\n");
}

/** Converts the XML of each slide (in order) to blocks. Pure: no zip, no DOM. */
export function pptxSlidesToBlocks(slides: readonly SlideParts[]): DocBlock[] {
  const writer = new BlockWriter();
  slides.forEach((slide, index) => {
    if (index > 0) writer.pagebreak();
    const items = slideItems(parseXml(slide.slide));
    const title = items.find((item) => item.kind === "title");
    const number = index + 1;
    writer.heading(
      1,
      title?.kind === "title" ? `Slide ${number}: ${title.text}` : `Slide ${number}`,
    );
    for (const item of items) {
      if (item === title) continue;
      if (item.kind === "title") writer.paragraph(item.text);
      else if (item.kind === "text") writeText(writer, item);
      else writer.table(item.rows);
    }
    const notes = slide.notes ? notesText(slide.notes) : "";
    if (notes) writer.quote(`Speaker notes: ${notes}`);
  });
  return writer.done();
}

interface Relationship {
  id: string;
  type: string;
  target: string;
}

function relationships(xml: string | null): Relationship[] {
  if (!xml) return [];
  return findAll(parseXml(xml), "Relationship").map((rel) => ({
    id: attr(rel, "Id") ?? "",
    type: attr(rel, "Type") ?? "",
    target: attr(rel, "Target") ?? "",
  }));
}

/** Slide part paths in presentation order (presentation.xml), or by number when that fails. */
async function slideOrder(zip: JSZip): Promise<string[]> {
  const presentation = await readPart(zip, "ppt/presentation.xml");
  const rels = relationships(await readPart(zip, "ppt/_rels/presentation.xml.rels"));
  const byId = new Map(rels.map((rel) => [rel.id, rel.target]));
  const ordered: string[] = [];
  if (presentation) {
    for (const slideId of findAll(parseXml(presentation), "sldId")) {
      // The relationship id is the namespaced "r:id"; the plain "id" is the slide's number.
      const relId = Object.entries(slideId.attrs).find(([name]) => /:id$/.test(name))?.[1];
      const target = relId ? byId.get(relId) : undefined;
      if (target) {
        const path = resolvePartPath("ppt", target);
        if (zip.file(path)) ordered.push(path);
      }
    }
  }
  if (ordered.length > 0) return ordered;
  return Object.keys(zip.files)
    .filter((path) => /^ppt\/slides\/slide\d+\.xml$/.test(path))
    .sort((a, b) => Number(/(\d+)\.xml$/.exec(a)?.[1]) - Number(/(\d+)\.xml$/.exec(b)?.[1]));
}

/** Reads a .pptx file's bytes and converts it to blocks. Throws ImportFileError. */
export async function pptxToBlocks(data: ArrayBuffer | Uint8Array): Promise<DocBlock[]> {
  const zip = await loadZip(data, "PowerPoint");
  const paths = await slideOrder(zip);
  if (paths.length === 0) {
    throw new ImportFileError(
      "unreadable",
      "This PowerPoint file has no slides SourceLens can read. Save it again as .pptx, or upload it as a PDF.",
    );
  }
  const slides: SlideParts[] = [];
  for (const path of paths) {
    const slide = await readPart(zip, path);
    if (!slide) continue;
    const folder = path.slice(0, path.lastIndexOf("/"));
    const name = path.slice(path.lastIndexOf("/") + 1);
    const notesRel = relationships(await readPart(zip, `${folder}/_rels/${name}.rels`)).find(
      (rel) => rel.type.endsWith("/notesSlide"),
    );
    const notes = notesRel ? await readPart(zip, resolvePartPath(folder, notesRel.target)) : null;
    slides.push({ slide, notes });
  }
  return pptxSlidesToBlocks(slides);
}
