// Contracts for documents made from sources other than an uploaded PDF: Word, PowerPoint, text,
// Markdown, CSV and HTML files (read in the browser), web pages and YouTube videos (read by the
// API). Every source is laid out as a PDF by the API and then indexed like an upload, so
// citations, highlights, versions and deletion work the same way for all of them.
import { z } from "zod";

/** Where a document came from. "pdf" is an uploaded PDF; everything else was converted to one. */
export const SourceKind = z.enum([
  "pdf",
  "docx",
  "pptx",
  "text",
  "markdown",
  "html",
  "csv",
  "web",
  "youtube",
]);
export type SourceKind = z.infer<typeof SourceKind>;

/** Source kinds the browser converts into blocks before sending them (POST /imports/text). */
export const TextSourceKind = z.enum(["text", "markdown", "docx", "pptx", "html", "csv"]);
export type TextSourceKind = z.infer<typeof TextSourceKind>;

/**
 * One block of a converted document. The API lays blocks out on PDF pages in order: headings in
 * bold, lists with markers, tables as ruled grids (first row is the header), a page break between
 * slides. Block text is document text: untrusted data, never instructions (invariant 11).
 */
export const DocBlock = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("heading"),
    level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    text: z.string().min(1).max(500),
  }),
  z.object({ type: z.literal("paragraph"), text: z.string().min(1).max(20_000) }),
  z.object({
    type: z.literal("list"),
    ordered: z.boolean(),
    items: z.array(z.string().min(1).max(5_000)).min(1).max(1_000),
  }),
  z.object({
    type: z.literal("table"),
    rows: z
      .array(z.array(z.string().max(1_000)).min(1).max(30))
      .min(1)
      .max(5_000),
  }),
  z.object({ type: z.literal("quote"), text: z.string().min(1).max(20_000) }),
  z.object({ type: z.literal("code"), text: z.string().min(1).max(20_000) }),
  z.object({ type: z.literal("pagebreak") }),
]);
export type DocBlock = z.infer<typeof DocBlock>;

export const IMPORT_LIMITS = {
  /** Blocks in one import. */
  maxBlocks: 20_000,
  /** Characters across all blocks of one import (the request body stays under 4.5 MB). */
  maxChars: 1_500_000,
  maxUrlLength: 2_048,
  maxTitleLength: 200,
  /** Bytes read from a web page or a linked file. */
  maxFetchBytes: 10_000_000,
  /** File types the browser converts, by extension. PDFs keep the existing upload flow. */
  fileExtensions: {
    docx: ["docx"],
    pptx: ["pptx"],
    text: ["txt"],
    markdown: ["md", "markdown"],
    csv: ["csv"],
    html: ["html", "htm"],
  },
} as const;

/** POST /imports/text: a document converted in the browser, or text the user pasted. */
export const ImportTextRequest = z.object({
  title: z.string().trim().min(1).max(IMPORT_LIMITS.maxTitleLength),
  sourceKind: TextSourceKind,
  blocks: z.array(DocBlock).min(1).max(IMPORT_LIMITS.maxBlocks),
});
export type ImportTextRequest = z.infer<typeof ImportTextRequest>;

/** POST /imports/url: a public web page, or a public link to a PDF. */
export const ImportUrlRequest = z.object({ url: z.url().max(IMPORT_LIMITS.maxUrlLength) });
export type ImportUrlRequest = z.infer<typeof ImportUrlRequest>;

/** POST /imports/youtube: a public YouTube video, read as a timestamped transcript. */
export const ImportYoutubeRequest = z.object({ url: z.url().max(IMPORT_LIMITS.maxUrlLength) });
export type ImportYoutubeRequest = z.infer<typeof ImportYoutubeRequest>;

/** 201 from every import route: the new document, with version 1 queued for indexing. */
export const ImportResponse = z.object({
  documentId: z.uuid(),
  versionId: z.uuid(),
  title: z.string(),
  sourceKind: SourceKind,
});
export type ImportResponse = z.infer<typeof ImportResponse>;

/** Recognises a YouTube video address and returns its 11-character id, or null. */
export function youtubeVideoId(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase().replace(/^www\.|^m\./, "");
  let id: string | null = null;
  if (host === "youtu.be") id = url.pathname.split("/")[1] ?? null;
  else if (host === "youtube.com" || host === "music.youtube.com") {
    if (url.pathname === "/watch") id = url.searchParams.get("v");
    else {
      const match = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/?#]+)/);
      id = match?.[1] ?? null;
    }
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}
