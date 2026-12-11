// Which files the home and the library accept, and how each becomes an import: PDFs keep the
// upload flow (lib/api/upload.ts); Word, PowerPoint, text, Markdown, CSV and HTML files are
// converted to blocks here, in the browser, and sent to POST /imports/text. The heavy converters
// (jszip for Office files) load only when such a file is dropped. Nothing here logs anything.
import {
  type DocBlock,
  IMPORT_LIMITS,
  type ImportTextRequest,
  PDF_MIME_TYPE,
  type TextSourceKind,
  youtubeVideoId,
} from "@sourcelens/shared";

import {
  checkImportBlocks,
  ImportFileError,
  type ImportSubject,
  MAX_BODY_BYTES,
  textToBlocks,
} from "./blocks";

export type FileImportKind = "pdf" | TextSourceKind;

/** What a pasted value is: a YouTube video, another http(s) link (a web page or a PDF), or text. */
export function classifyPaste(raw: string): "youtube" | "web" | "text" | null {
  const value = raw.trim();
  if (!value) return null;
  if (youtubeVideoId(value)) return "youtube";
  if (!/\s/.test(value) && value.length <= IMPORT_LIMITS.maxUrlLength) {
    try {
      const url = new URL(value);
      if (url.protocol === "https:" || url.protocol === "http:") return "web";
    } catch {
      // Not a link: text.
    }
  }
  return "text";
}

const KIND_LABELS: Record<FileImportKind, string> = {
  pdf: "PDF",
  docx: "Word",
  pptx: "PowerPoint",
  text: "text",
  markdown: "Markdown",
  csv: "CSV",
  html: "HTML",
};

export function fileExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot + 1).toLowerCase();
}

/** The import kind of a file, by its extension (and the PDF type); null when it is not accepted. */
export function fileImportKind(file: Pick<File, "name" | "type">): FileImportKind | null {
  const extension = fileExtension(file.name);
  if (extension === "pdf" || (file.type === PDF_MIME_TYPE && extension === "")) return "pdf";
  for (const [kind, extensions] of Object.entries(IMPORT_LIMITS.fileExtensions)) {
    if ((extensions as readonly string[]).includes(extension)) return kind as TextSourceKind;
  }
  return null;
}

/** A document title from a file name: no extension, single spaces, at most 200 characters. */
export function titleFromFileName(name: string): string {
  const base = name
    .replace(/^.*[\\/]/, "")
    .replace(/\.[^.]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
  const title = base || "Untitled document";
  return title.length <= IMPORT_LIMITS.maxTitleLength
    ? title
    : `${title.slice(0, IMPORT_LIMITS.maxTitleLength - 1).trimEnd()}…`;
}

/** A title from pasted text: its first line, at most 60 characters. */
export function titleFromText(text: string): string {
  const first =
    text
      .split(/\r?\n/)
      .map((line) => line.replace(/\s+/g, " ").trim())
      .find((line) => line.length > 0) ?? "";
  if (!first) return "Pasted text";
  if (first.length <= 60) return first;
  const cut = first.slice(0, 59);
  const space = cut.lastIndexOf(" ");
  return `${(space > 30 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Reads a text file as UTF-8, or as Windows-1252 when it is not valid UTF-8. */
export async function readTextFile(file: Blob): Promise<string> {
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

export interface ConvertedFile {
  request: ImportTextRequest;
  /** Shown to the person after the import, such as "Only the first 5,000 rows were imported." */
  note: string | null;
}

/** Checks the size of an import request body against the API's limit. */
export function checkRequestSize(
  request: ImportTextRequest,
  subject: ImportSubject = "file",
): void {
  const bytes = new TextEncoder().encode(JSON.stringify(request)).length;
  if (bytes > MAX_BODY_BYTES) {
    throw new ImportFileError(
      "too_large",
      subject === "text"
        ? "This text is too large to send in one piece. Paste it in smaller parts."
        : "This file is too large to send in one piece. Split it into smaller files.",
    );
  }
}

/** A file over the plan's size limit: the limit (the unit never wraps away from it), then a way on. */
export function fileTooLargeMessage(kind: TextSourceKind, maxBytes: number): string {
  const step =
    kind === "docx" || kind === "pptx"
      ? "Compress or remove its images, or split it into smaller files."
      : "Split it into smaller files.";
  return `This ${KIND_LABELS[kind]} file is larger than your limit of ${Math.round(maxBytes / 1_000_000)}\u00A0MB. ${step}`;
}

/**
 * Converts an accepted non-PDF file to an import request. Throws ImportFileError with a message
 * for the person (an unreadable, empty or oversized file).
 */
export async function convertFile(
  file: File,
  kind: TextSourceKind,
  maxBytes: number,
): Promise<ConvertedFile> {
  if (file.size === 0) {
    throw new ImportFileError("empty", "This file is empty. Choose another file.");
  }
  if (file.size > maxBytes) {
    throw new ImportFileError("too_large", fileTooLargeMessage(kind, maxBytes));
  }

  let blocks: DocBlock[];
  let note: string | null = null;
  switch (kind) {
    case "text":
      blocks = textToBlocks(await readTextFile(file));
      break;
    case "markdown": {
      const { markdownToBlocks } = await import("./markdown");
      blocks = markdownToBlocks(await readTextFile(file));
      break;
    }
    case "csv": {
      const { csvToBlocks } = await import("./csv");
      const converted = csvToBlocks(await readTextFile(file));
      blocks = converted.blocks;
      note = converted.note;
      break;
    }
    case "html": {
      const { htmlToBlocks } = await import("./html");
      blocks = htmlToBlocks(await readTextFile(file)).blocks;
      break;
    }
    case "docx": {
      const { docxToBlocks } = await import("./docx");
      blocks = await docxToBlocks(await file.arrayBuffer());
      break;
    }
    case "pptx": {
      const { pptxToBlocks } = await import("./pptx");
      blocks = await pptxToBlocks(await file.arrayBuffer());
      break;
    }
  }

  checkImportBlocks(blocks);
  const request: ImportTextRequest = {
    title: titleFromFileName(file.name),
    sourceKind: kind,
    blocks,
  };
  checkRequestSize(request);
  return { request, note };
}

/** Pasted text as an import request: paragraphs, titled by its first line. */
export function convertPastedText(text: string): ImportTextRequest {
  const blocks = textToBlocks(text);
  checkImportBlocks(blocks, "text");
  const request: ImportTextRequest = { title: titleFromText(text), sourceKind: "text", blocks };
  checkRequestSize(request, "text");
  return request;
}
