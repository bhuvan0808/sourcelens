// POST /imports/url, the work after the guards: fetch a public web page or a public link to a PDF
// through safe-fetch, then turn it into PDF bytes ready for createDocumentFromPdf. A PDF is kept as
// it is; a web page is reduced to its article (Readability over linkedom) and laid out as a PDF;
// plain text becomes paragraphs. Page text is untrusted data, never instructions (invariant 11),
// and neither the address nor any text is ever logged (invariant 15).
import { Readability } from "@mozilla/readability";
import { type DocBlock, IMPORT_LIMITS, type SourceKind } from "@sourcelens/shared";
import { parseHTML } from "linkedom";
import { HttpError } from "../lib/errors.js";
import { blockChars, htmlToBlocks, nodeToBlocks, plainTextToBlocks } from "./html-blocks.js";
import { type BuiltPdf, buildPdf } from "./pdf-builder.js";
import {
  SafeFetchError,
  type SafeFetchOptions,
  type SafeFetchResult,
  safeFetch,
} from "./safe-fetch.js";
import { visibleCharCount } from "./winansi.js";

/** Fewer readable characters than this: the page is a shell that needs JavaScript or a sign-in. */
export const MIN_READABLE_CHARS = 200;

/** Readability gives up on pages with more elements than this; the whole body is read instead. */
const MAX_ELEMENTS = 60_000;

const ACCEPT =
  "text/html,application/xhtml+xml;q=0.9,application/pdf;q=0.9,text/plain;q=0.8,*/*;q=0.1";

export const NO_READABLE_TEXT =
  "This page has no readable text. It may need JavaScript or a sign-in.";

export interface UrlImport {
  title: string;
  sourceKind: Extract<SourceKind, "pdf" | "web">;
  /** The address that answered, after redirects (http or https, at most 2048 characters). */
  sourceUrl: string;
  bytes: Uint8Array;
  /** Pages of a built PDF; null for a linked PDF (ingest validates and counts it). */
  pageCount: number | null;
  /** What the fetch returned, for logs: counts only. */
  stats: { status: number; fetchedBytes: number; redirects: number; blocks: number; chars: number };
}

export type Fetcher = (url: string, options: SafeFetchOptions) => Promise<SafeFetchResult>;

// ---------------------------------------------------------------------------------------------
// Small pure helpers (url.test.ts).

/** "text/html; charset=utf-8" → "text/html". */
export function mediaTypeOf(contentType: string | null): string {
  return (contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

/**
 * True when the bytes start with the PDF signature (some servers send PDFs as octet-stream). The
 * signature must come first, as createDocumentFromPdf and the upload check require.
 */
export function looksLikePdf(bytes: Uint8Array): boolean {
  return Buffer.from(bytes.subarray(0, 5)).toString("latin1") === "%PDF-";
}

function looksLikeHtml(bytes: Uint8Array): boolean {
  const head = Buffer.from(bytes.subarray(0, 512)).toString("latin1").trimStart().toLowerCase();
  return head.startsWith("<!doctype html") || head.startsWith("<html") || head.startsWith("<head");
}

function charsetFrom(contentType: string | null): string | null {
  const match = /;\s*charset\s*=\s*"?([\w.:-]+)"?/i.exec(contentType ?? "");
  return match?.[1] ?? null;
}

/** The charset a page declares in a meta tag within its first 2 KB, if any. */
function metaCharset(bytes: Uint8Array): string | null {
  const head = Buffer.from(bytes.subarray(0, 2048)).toString("latin1");
  const direct = /<meta[^>]+charset\s*=\s*["']?\s*([\w.:-]+)/i.exec(head);
  return direct?.[1] ?? null;
}

/** Decodes a body by its declared charset (header, then BOM, then meta tag), else UTF-8. */
export function decodeBody(bytes: Uint8Array, contentType: string | null, html: boolean): string {
  let label = charsetFrom(contentType);
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) label = "utf-8";
  else if (bytes[0] === 0xff && bytes[1] === 0xfe) label = "utf-16le";
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) label = "utf-16be";
  if (!label && html) label = metaCharset(bytes);
  try {
    return new TextDecoder(label ?? "utf-8").decode(bytes);
  } catch {
    // An unknown label: read it as UTF-8 (unknown bytes become U+FFFD, nothing is executed).
    return new TextDecoder("utf-8").decode(bytes);
  }
}

/** One line of text for a title, at most IMPORT_LIMITS.maxTitleLength characters. */
export function cleanTitle(raw: string | null | undefined): string {
  const text = (raw ?? "")
    .replace(/[\p{Cc}\p{Default_Ignorable_Code_Point}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const max = IMPORT_LIMITS.maxTitleLength;
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** The host, without "www.". */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return "Web page";
  }
}

/** A title from the address's last path segment ("report-2026.pdf" → "report-2026"), else the host. */
export function titleFromUrl(url: string, stripExtension: RegExp | null): string {
  try {
    const segments = new URL(url).pathname.split("/").filter(Boolean);
    let last = segments[segments.length - 1] ?? "";
    try {
      last = decodeURIComponent(last);
    } catch {
      // keep it as it is
    }
    if (stripExtension) last = last.replace(stripExtension, "");
    const title = cleanTitle(last.replace(/[_+]+/g, " "));
    if (title) return title;
  } catch {
    // fall through to the host
  }
  return cleanTitle(hostOf(url)) || "Web page";
}

/** Share of the characters that may be drawn as "?" before an import is refused (as /imports/text). */
const MAX_REPLACED_SHARE = 0.2;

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

/**
 * Refuses a built PDF when the standard fonts could not draw much of its text (a script other than
 * Latin): such a document would be mostly question marks, useless to read or to cite.
 */
export function assertDrawable(
  built: BuiltPdf,
  title: string,
  blocks: readonly DocBlock[],
  message: string,
): void {
  let visible = visibleCharCount(title);
  for (const block of blocks)
    for (const text of blockTexts(block)) visible += visibleCharCount(text);
  if (built.replacedChars > MAX_REPLACED_SHARE * visible) {
    throw new HttpError("unsupported_type", message);
  }
}

/** "10 December 2026" (UTC), for the source line. */
export function readOnDate(now: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(now);
}

export function webSourceLine(finalUrl: string, now: Date): string {
  return `Web page: ${finalUrl} · Read on ${readOnDate(now)}`;
}

// ---------------------------------------------------------------------------------------------
// Reading a page.

/** The article of a page (Readability), or its whole body when Readability finds none. */
export function readWebPage(html: string, finalUrl: string): { title: string; blocks: DocBlock[] } {
  type ParsedDoc = { title?: string; body: unknown };
  const parse = () => parseHTML(html).document as unknown as ParsedDoc;
  const doc = parse();
  const pageTitle = cleanTitle(doc.title);
  let articleTitle = "";
  let blocks: DocBlock[] = [];
  try {
    const article = new Readability(doc as ConstructorParameters<typeof Readability>[0], {
      maxElemsToParse: MAX_ELEMENTS,
      keepClasses: false,
    }).parse();
    if (article?.content) {
      articleTitle = cleanTitle(article.title);
      blocks = htmlToBlocks(article.content);
    }
  } catch {
    // Too many elements, or a page Readability cannot handle: the whole body is read below.
  }
  if (blockChars(blocks) < MIN_READABLE_CHARS) {
    // Readability changed the document it read, so the fallback parses the page again.
    const body = parse().body;
    const whole = body ? nodeToBlocks(body) : [];
    if (blockChars(whole) > blockChars(blocks)) blocks = whole;
  }
  const title = articleTitle || pageTitle || cleanTitle(hostOf(finalUrl)) || "Web page";
  return { title, blocks };
}

// ---------------------------------------------------------------------------------------------
// Errors as user-facing answers. Messages never repeat the address or any page text.

const CANNOT_REACH =
  "SourceLens cannot reach this address. Only public web pages and links to PDF files can be read.";

/** A refused or failed fetch as the HTTP error the caller sees. */
export function fetchErrorToHttp(err: SafeFetchError): HttpError {
  switch (err.reason) {
    case "invalid_url":
      switch (err.detail) {
        case "credentials":
          return new HttpError(
            "invalid_input",
            "Remove the user name and password from the address, then try again.",
          );
        case "port":
          return new HttpError(
            "invalid_input",
            "Only addresses on the standard web ports (80 and 443) can be read.",
          );
        case "length":
          return new HttpError(
            "invalid_input",
            `Addresses can be up to ${IMPORT_LIMITS.maxUrlLength} characters.`,
          );
        default:
          return new HttpError(
            "invalid_input",
            "Enter a public web address that starts with http:// or https://.",
          );
      }
    // A private address and a name that does not resolve get the same answer, so the import cannot
    // be used to learn which internal names exist.
    case "blocked_address":
    case "not_found":
      return new HttpError("invalid_input", CANNOT_REACH);
    case "unreachable":
      return new HttpError(
        "invalid_input",
        "SourceLens could not connect to this site. Check the address, or try again later.",
        { retryable: true },
      );
    case "timeout":
      return new HttpError("deadline_exceeded", "The site took too long to answer. Try again.", {
        retryable: true,
      });
    case "too_many_redirects":
      return new HttpError("invalid_input", "This address redirects too many times to follow.");
    case "too_large":
      return new HttpError(
        "too_large",
        `This page is larger than ${IMPORT_LIMITS.maxFetchBytes / 1_000_000} MB, the most SourceLens reads from a link.`,
      );
    case "aborted":
      return new HttpError("invalid_input", "The request was cancelled.");
  }
}

/** A non-2xx answer from the site as the HTTP error the caller sees. */
export function statusToHttp(status: number): HttpError {
  if (status === 401 || status === 403 || status === 407) {
    return new HttpError(
      "invalid_input",
      "This page needs a sign-in or does not allow automated readers, so SourceLens cannot read it.",
    );
  }
  if (status === 404 || status === 410) {
    return new HttpError(
      "invalid_input",
      "The site says this page does not exist. Check the address.",
    );
  }
  if (status === 429) {
    return new HttpError(
      "invalid_input",
      "The site is refusing requests right now. Try again later.",
      {
        retryable: true,
      },
    );
  }
  if (status >= 500) {
    return new HttpError(
      "invalid_input",
      `The site answered with an error (${status}). Try again later.`,
      { retryable: true },
    );
  }
  if (status >= 300 && status < 400) {
    return new HttpError(
      "invalid_input",
      "The site answered with a redirect SourceLens cannot follow.",
    );
  }
  return new HttpError("invalid_input", `The site refused the request (${status}).`);
}

const notSupported = () =>
  new HttpError(
    "unsupported_type",
    "SourceLens can read web pages, links to PDF files and plain text. This link is something else.",
  );

// ---------------------------------------------------------------------------------------------
// The import.

export interface UrlImportOptions {
  signal?: AbortSignal;
  now?: Date;
  /** Replaces safeFetch (tests). */
  fetcher?: Fetcher;
}

/**
 * Fetches `rawUrl` and returns the PDF to store. Throws HttpError with a user-safe message for
 * every refusal (bad address, private address, too large, unsupported type, no readable text).
 */
export async function importFromUrl(
  rawUrl: string,
  options: UrlImportOptions = {},
): Promise<UrlImport> {
  const fetcher = options.fetcher ?? safeFetch;
  let fetched: SafeFetchResult;
  try {
    fetched = await fetcher(rawUrl, {
      accept: ACCEPT,
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch (err) {
    if (err instanceof SafeFetchError) throw fetchErrorToHttp(err);
    throw err;
  }
  if (fetched.status < 200 || fetched.status >= 300) throw statusToHttp(fetched.status);

  const { bytes, finalUrl } = fetched;
  if (finalUrl.length > IMPORT_LIMITS.maxUrlLength || !/^https?:\/\//i.test(finalUrl)) {
    throw fetchErrorToHttp(new SafeFetchError("invalid_url", "length"));
  }
  const type = mediaTypeOf(fetched.contentType);
  const stats = (blocks: number, chars: number) => ({
    status: fetched.status,
    fetchedBytes: bytes.byteLength,
    redirects: fetched.redirects,
    blocks,
    chars,
  });

  // A PDF is stored as it is: ingest validates it and counts its pages, like an upload.
  if (type === "application/pdf" || looksLikePdf(bytes)) {
    if (!looksLikePdf(bytes)) {
      throw new HttpError(
        "unsupported_type",
        "This link says it is a PDF, but the file is not one.",
      );
    }
    return {
      title: titleFromUrl(finalUrl, /\.pdf$/i),
      sourceKind: "pdf",
      sourceUrl: finalUrl,
      bytes,
      pageCount: null,
      stats: stats(0, 0),
    };
  }

  let title: string;
  let blocks: DocBlock[];
  if (
    type === "text/html" ||
    type === "application/xhtml+xml" ||
    (type === "" && looksLikeHtml(bytes))
  ) {
    const page = readWebPage(decodeBody(bytes, fetched.contentType, true), finalUrl);
    title = page.title;
    blocks = page.blocks;
  } else if (type === "text/plain" || type === "text/markdown" || type === "text/x-markdown") {
    // Markdown links (a raw README) read well enough as plain paragraphs.
    title = titleFromUrl(finalUrl, null);
    blocks = plainTextToBlocks(decodeBody(bytes, fetched.contentType, false));
  } else {
    throw notSupported();
  }

  const chars = blockChars(blocks);
  if (chars < MIN_READABLE_CHARS) throw new HttpError("invalid_input", NO_READABLE_TEXT);
  if (blocks.length > IMPORT_LIMITS.maxBlocks || chars > IMPORT_LIMITS.maxChars) {
    throw new HttpError(
      "too_large",
      "This page holds more text than SourceLens can import from one link.",
    );
  }

  const pdf = await buildPdf({
    title,
    sourceLine: webSourceLine(finalUrl, options.now ?? new Date()),
    blocks,
  });
  assertDrawable(pdf, title, blocks, "This page uses characters SourceLens cannot read yet.");
  return {
    title,
    sourceKind: "web",
    sourceUrl: finalUrl,
    bytes: pdf.bytes,
    pageCount: pdf.pageCount,
    stats: stats(blocks.length, chars),
  };
}
