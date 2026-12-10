import {
  type DocBlock,
  IMPORT_LIMITS,
  ImportResponse,
  ImportTextRequest,
  type TextSourceKind,
} from "@sourcelens/shared";
import express, { Router } from "express";
import { auth } from "../http/auth.js";
import { parseWith } from "../http/validate.js";
import { assertCanImport, createDocumentFromPdf } from "../imports/create.js";
import { buildPdf } from "../imports/pdf-builder.js";
import { visibleCharCount } from "../imports/winansi.js";
import { HttpError } from "../lib/errors.js";
import { log } from "../lib/log.js";

// POST /imports/text: a Word, PowerPoint, text, Markdown, CSV or HTML file the browser converted
// to blocks, or text the user pasted. The API lays the blocks out as a PDF and indexes it like an
// upload (imports/create.ts). Block text is untrusted document data: it is drawn on pages and
// never logged (CLAUDE.md invariants 11 and 15). The caller comes only from the verified token.
export const importsRouter: Router = Router();

/** The path that takes large bodies; the app's 64 KB JSON parser must leave it alone. */
export const IMPORT_TEXT_PATH = "/imports/text";

/**
 * Body limit of POST /imports/text: IMPORT_LIMITS.maxChars characters of JSON, within the 4.5 MB
 * a Vercel Function accepts.
 */
export const IMPORT_TEXT_BODY_LIMIT = "4500kb";

/** Share of the characters that may be replaced with "?" before an import is refused. */
const MAX_REPLACED_SHARE = 0.2;

const SOURCE_LABELS: Record<TextSourceKind, string> = {
  docx: "Word document",
  pptx: "PowerPoint slides",
  text: "Text",
  markdown: "Markdown",
  csv: "CSV",
  html: "HTML page",
};

const DATE = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** "Word document · Imported on 10 December 2026": the grey line under the title on page 1. */
export function sourceLine(kind: TextSourceKind, now = new Date()): string {
  return `${SOURCE_LABELS[kind]} · Imported on ${DATE.format(now)}`;
}

/** The text of a block, piece by piece (list items, table cells). */
function blockTexts(block: DocBlock): string[] {
  switch (block.type) {
    case "list":
      return block.items;
    case "table":
      return block.rows.flat();
    case "pagebreak":
      return [];
    default:
      return [block.text];
  }
}

/** Characters of text across the blocks, as IMPORT_LIMITS.maxChars counts them. */
export function textLength(blocks: DocBlock[]): number {
  let total = 0;
  for (const block of blocks) for (const text of blockTexts(block)) total += text.length;
  return total;
}

/** A line is blank when it holds only spaces and tabs. */
const LEADING_BLANK_LINES = /^(?:[ \t]*\r?\n)+/;

/**
 * The block with surrounding whitespace removed, or null when no text is left. Code keeps the
 * indentation of its first line; lists lose empty items and tables lose empty rows.
 */
export function trimBlock(block: DocBlock): DocBlock | null {
  switch (block.type) {
    case "heading":
    case "paragraph":
    case "quote": {
      const text = block.text.trim();
      return text === "" ? null : { ...block, text };
    }
    case "code": {
      const text = block.text.replace(LEADING_BLANK_LINES, "").trimEnd();
      return text.trim() === "" ? null : { ...block, text };
    }
    case "list": {
      const items = block.items.map((item) => item.trim()).filter((item) => item !== "");
      return items.length === 0 ? null : { ...block, items };
    }
    case "table": {
      const rows = block.rows
        .map((row) => row.map((cell) => cell.trim()))
        .filter((row) => row.some((cell) => cell !== ""));
      return rows.length === 0 ? null : { ...block, rows };
    }
    case "pagebreak":
      return block;
  }
}

importsRouter.use("/imports", (_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
});

importsRouter.post(
  IMPORT_TEXT_PATH,
  // Parsed here, after requireAuth, so only signed-in callers can send a large body.
  express.json({ limit: IMPORT_TEXT_BODY_LIMIT }),
  async (req, res) => {
    const { userId, isGuest } = auth(res);
    const started = Date.now();
    const body = parseWith(ImportTextRequest, req.body);
    const chars = textLength(body.blocks);
    if (chars > IMPORT_LIMITS.maxChars) {
      throw new HttpError(
        "too_large",
        `This document is too long to import. Imports can hold up to ${IMPORT_LIMITS.maxChars.toLocaleString("en-GB")} characters.`,
      );
    }
    const blocks = body.blocks.map(trimBlock).filter((b): b is DocBlock => b !== null);
    if (!blocks.some((b) => b.type !== "pagebreak")) {
      throw new HttpError("invalid_input", "There is no text to import.");
    }
    // Uploads open and room for one more document, before the work of laying out the PDF.
    await assertCanImport({ ownerId: userId, isGuest });

    const built = await buildPdf({
      title: body.title,
      sourceLine: sourceLine(body.sourceKind),
      blocks,
    });
    const visible =
      visibleCharCount(body.title) +
      blocks.reduce(
        (n, block) => n + blockTexts(block).reduce((m, text) => m + visibleCharCount(text), 0),
        0,
      );
    if (built.replacedChars > MAX_REPLACED_SHARE * visible) {
      log.info("import_refused", {
        reason: "characters",
        sourceKind: body.sourceKind,
        replaced: built.replacedChars,
        visible,
      });
      throw new HttpError(
        "unsupported_type",
        "This document uses characters SourceLens cannot read yet.",
      );
    }

    const created = await createDocumentFromPdf({
      ownerId: userId,
      isGuest,
      title: body.title,
      sourceKind: body.sourceKind,
      sourceUrl: null,
      bytes: built.bytes,
      pageCount: built.pageCount,
    });
    log.info("import_text", {
      documentId: created.documentId,
      versionId: created.versionId,
      sourceKind: body.sourceKind,
      blocks: blocks.length,
      chars,
      pages: built.pageCount,
      replaced: built.replacedChars,
      ms: Date.now() - started,
    });
    res.status(201).json(ImportResponse.parse(created));
  },
);
