// Stage 2 (parse): text runs and their positions from a PDF, using pdf.js in Node.
//
// - The legacy build is the one pdf.js supports in Node. In Node pdf.js always runs its worker
//   code on the main thread (a "fake worker"); importing the worker module here and publishing it
//   as globalThis.pdfjsWorker (which the module also does itself) keeps that working when bundled.
// - Text only: getTextContent per page. Images are never decoded: maxImageSize is 1, so pdf.js
//   drops any image larger than one pixel before decoding it.
// - Scanned versus empty: with maxImageSize 1 an image leaves no trace in the operator list, so
//   for pages with little text we build the list twice. The main document drops oversized images
//   and carries on; a second document opened with stopAtErrors aborts the list at the first one,
//   and pdf.js then resolves getOperatorList with the ops received so far (it does not reject).
//   A strict list shorter than the lenient one means the page paints an image. Neither decodes it.
// - Pages are read one at a time; the deadline and the abort signal are checked between pages and
//   raced against each pdf.js call, and both documents are destroyed in `finally`. After each
//   page the loop yields to the event loop (setImmediate), so a long parse does not stall answers
//   served by the same instance (DECISIONS 7.1).
//
// pdfjs-dist 6.5 no longer has an isEvalSupported option: the worker contains no eval or
// new Function code path, so there is nothing to turn off.
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import {
  AnnotationMode,
  getDocument,
  type PageViewport,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type PDFPageProxy,
  Util,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import { WorkerMessageHandler } from "pdfjs-dist/legacy/build/pdf.worker.mjs";
import { IngestError } from "./errors.js";
import type { ParsedPage, TextDirection, TextRun } from "./types.js";

const workerGlobal = globalThis as typeof globalThis & {
  pdfjsWorker?: { WorkerMessageHandler: unknown };
};
workerGlobal.pdfjsWorker ??= { WorkerMessageHandler };

/** Pages with fewer non-whitespace characters than this are checked for images. */
export const IMAGE_PROBE_MAX_CHARS = 200;

export interface ExtractOptions {
  /** Documents with more pages fail with too_many_pages before any page is read. */
  maxPages: number;
  /** First page to read, 1-based (default 1). */
  firstPage?: number;
  /** Last page to read, inclusive (default: the last page). */
  lastPage?: number;
  /** Wall-clock deadline in epoch milliseconds; passing it fails with parse_timeout. */
  deadline?: number;
  signal?: AbortSignal;
}

export interface ExtractResult {
  /** Pages in the whole document, whatever range was read. */
  numPages: number;
  pages: ParsedPage[];
}

type TextContent = Awaited<ReturnType<PDFPageProxy["getTextContent"]>>;
type TextStyle = TextContent["styles"][string];
type DocumentParams = NonNullable<Parameters<typeof getDocument>[0]>;

let resourceUrls: { cMapUrl?: string; standardFontDataUrl?: string } | undefined;

/** Folders of predefined CMaps (CJK text) and standard font metrics, when pdfjs-dist is on disk. */
function resources(): { cMapUrl?: string; standardFontDataUrl?: string } {
  if (resourceUrls) return resourceUrls;
  resourceUrls = {};
  try {
    const root = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
    const cmaps = join(root, "cmaps");
    const fonts = join(root, "standard_fonts");
    // pdf.js requires a trailing slash and reads these with fs in Node.
    if (existsSync(cmaps)) resourceUrls.cMapUrl = `${cmaps}/`;
    if (existsSync(fonts)) resourceUrls.standardFontDataUrl = `${fonts}/`;
  } catch {
    // Bundled without the package folder: text extraction still works for embedded fonts.
  }
  return resourceUrls;
}

function documentParams(bytes: Uint8Array, stopAtErrors: boolean): DocumentParams {
  return {
    // pdf.js transfers (detaches) the buffer it is given, so it always gets its own copy.
    data: new Uint8Array(bytes),
    verbosity: 0,
    maxImageSize: 1,
    stopAtErrors,
    disableFontFace: true,
    useSystemFonts: false,
    useWasm: false,
    useWorkerFetch: false,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    enableXfa: false,
    fontExtraProperties: false,
    cMapPacked: true,
    ...resources(),
  };
}

/** pdf.js accepts a header anywhere in the first 1024 bytes; so do we. */
export function looksLikePdf(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length - 4, 1024);
  for (let i = 0; i < limit; i++) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

interface Budget {
  deadline: number | undefined;
  signal: AbortSignal | undefined;
  progress: () => ExtractResult;
}

function checkBudget(budget: Budget): void {
  budget.signal?.throwIfAborted();
  if (budget.deadline !== undefined && Date.now() >= budget.deadline) {
    throw new IngestError("parse_timeout", { partial: budget.progress() });
  }
}

/** Races a pdf.js promise against the deadline and the abort signal. */
function guard<T>(promise: Promise<T>, budget: Budget): Promise<T> {
  const { deadline, signal } = budget;
  if (deadline === undefined && !signal) return promise;
  // When the race is lost, the document is destroyed while pdf.js is still working on the call,
  // which then fails. Without a handler that failure would be an unhandled rejection, which
  // terminates a Node process by default.
  promise.catch(() => {});
  return new Promise<T>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => settle(() => reject(signal?.reason));
    const settle = (fn: () => void) => {
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      fn();
    };
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    if (deadline !== undefined) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        reject(new IngestError("parse_timeout", { partial: budget.progress() }));
        return;
      }
      timer = setTimeout(
        () =>
          settle(() => reject(new IngestError("parse_timeout", { partial: budget.progress() }))),
        remaining,
      );
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => settle(() => resolve(value)),
      (error: unknown) => settle(() => reject(error)),
    );
  });
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

function round(value: number, places = 3): number {
  const f = 10 ** places;
  return Math.round(value * f) / f;
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value));
}

/** Lets other work on the event loop (an answer stream on the same instance) run between pages. */
function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function quantizeDirection(dx: number, dy: number): TextDirection {
  // Viewport y grows downwards, so a positive angle turns clockwise on screen.
  const degrees = (Math.atan2(dy, dx) * 180) / Math.PI;
  const quarter = (((Math.round(degrees / 90) % 4) + 4) % 4) as 0 | 1 | 2 | 3;
  return ([0, 90, 180, 270] as const)[quarter];
}

/** Ascent and descent as fractions of the font size, with sane fallbacks for odd fonts. */
function fontExtents(style: TextStyle | undefined): { ascent: number; descent: number } {
  const ascent = style?.ascent;
  const descent = style?.descent;
  return {
    ascent: typeof ascent === "number" && ascent > 0.2 && ascent < 1.5 ? ascent : 0.8,
    descent: typeof descent === "number" && descent <= 0 && descent > -0.6 ? descent : -0.2,
  };
}

/** Converts pdf.js text items into runs in viewport percentages. */
export function runsFromTextContent(content: TextContent, viewport: PageViewport): TextRun[] {
  const width = viewport.width;
  const height = viewport.height;
  const runs: TextRun[] = [];
  for (const item of content.items) {
    if (!("str" in item)) continue;
    if (item.str.trim() === "") {
      const last = runs[runs.length - 1];
      if (item.hasEOL && last) last.eol = true;
      continue;
    }
    const itemTransform = item.transform as number[];
    const m = Util.transform(viewport.transform, itemTransform) as number[];
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = m;
    const alongLength = Math.hypot(a, b);
    const upLength = Math.hypot(c, d);
    if (!(alongLength > 0) || !(upLength > 0)) continue;
    const style = content.styles[item.fontName];
    // Unit vectors on screen: the advance direction and the direction glyph tops point to.
    let ux = a / alongLength;
    let uy = b / alongLength;
    const vx = c / upLength;
    const vy = d / upLength;
    const userAlong = Math.hypot(itemTransform[0] ?? 0, itemTransform[1] ?? 0);
    const userUp = Math.hypot(itemTransform[2] ?? 0, itemTransform[3] ?? 0);
    let length: number;
    let across: [number, number];
    if (style?.vertical) {
      // Vertical writing advances down the glyph's up axis; the glyph box straddles the baseline.
      length = Math.abs(item.height) * (userUp > 0 ? upLength / userUp : 1);
      [ux, uy] = [-vx, -vy];
      across = [-0.5 * alongLength, 0.5 * alongLength];
    } else {
      length = Math.abs(item.width) * (userAlong > 0 ? alongLength / userAlong : 1);
      const { ascent, descent } = fontExtents(style);
      across = [descent * upLength, ascent * upLength];
    }
    // Corners: baseline start and end, each pushed across by the descent and the ascent.
    const across0 = style?.vertical ? [a / alongLength, b / alongLength] : [vx, vy];
    const xs: number[] = [];
    const ys: number[] = [];
    for (const along of [0, length]) {
      for (const offset of across) {
        xs.push(e + ux * along + (across0[0] ?? 0) * offset);
        ys.push(f + uy * along + (across0[1] ?? 0) * offset);
      }
    }
    const x0 = (Math.min(...xs) / width) * 100;
    const x1 = (Math.max(...xs) / width) * 100;
    const y0 = (Math.min(...ys) / height) * 100;
    const y1 = (Math.max(...ys) / height) * 100;
    // Text drawn entirely off the page is invisible to the reader and cannot be highlighted.
    if (x1 <= 0 || y1 <= 0 || x0 >= 100 || y0 >= 100) continue;
    const cx0 = clampPercent(x0);
    const cy0 = clampPercent(y0);
    runs.push({
      str: item.str,
      x: round(cx0),
      y: round(cy0),
      w: round(clampPercent(x1) - cx0),
      h: round(clampPercent(y1) - cy0),
      bx: round(clampPercent((e / width) * 100)),
      by: round(clampPercent((f / height) * 100)),
      size: round(style?.vertical ? alongLength : upLength, 2),
      font: item.fontName,
      dir: quantizeDirection(ux, uy),
      eol: item.hasEOL,
    });
  }
  return runs;
}

export function countChars(runs: TextRun[]): number {
  let count = 0;
  for (const run of runs) {
    for (const ch of run.str) if (ch.trim() !== "") count++;
  }
  return count;
}

/**
 * Whether a page paints an image, without decoding it (see the header comment). `page` belongs to
 * the lenient main document, `strict` to the stopAtErrors copy. Returns null when the page could
 * not be inspected.
 */
async function pageHasImage(
  page: PDFPageProxy,
  strict: PDFDocumentLoadingTask,
  budget: Budget,
): Promise<boolean | null> {
  let strictPage: PDFPageProxy | undefined;
  try {
    const params = { annotationMode: AnnotationMode.DISABLE };
    const lenient = await guard(page.getOperatorList(params), budget);
    const doc = await guard(strict.promise, budget);
    strictPage = await guard(doc.getPage(page.pageNumber), budget);
    const aborted = await guard(strictPage.getOperatorList(params), budget);
    return aborted.fnArray.length < lenient.fnArray.length;
  } catch (error) {
    if (error instanceof IngestError || error === budget.signal?.reason) throw error;
    return null;
  } finally {
    strictPage?.cleanup();
  }
}

function normalizeRotation(rotate: number): number {
  const r = (((Math.round(rotate / 90) * 90) % 360) + 360) % 360;
  return r;
}

function loadError(error: unknown): unknown {
  if (error instanceof IngestError) return error;
  const name = errorName(error);
  if (name === "PasswordException") return new IngestError("encrypted_pdf", { causeName: name });
  if (name === "AbortError" || name === "TimeoutError") return error;
  return new IngestError("corrupt_pdf", { causeName: name });
}

/**
 * Reads the text runs of a PDF, page by page. Fails with IngestError: not_pdf (no %PDF- header),
 * encrypted_pdf (needs a password), too_many_pages (checked before reading), corrupt_pdf
 * (pdf.js cannot open it) or parse_timeout (deadline passed; `partial` holds the pages done).
 * An aborted signal rejects with the signal's reason.
 */
export async function extractPages(
  bytes: Uint8Array,
  opts: ExtractOptions,
): Promise<ExtractResult> {
  if (!looksLikePdf(bytes)) throw new IngestError("not_pdf");
  const pages: ParsedPage[] = [];
  let numPages = 0;
  const budget: Budget = {
    deadline: opts.deadline,
    signal: opts.signal,
    progress: () => ({ numPages, pages: [...pages] }),
  };
  checkBudget(budget);

  const task = getDocument(documentParams(bytes, false));
  let probe: PDFDocumentLoadingTask | undefined;
  try {
    let doc: PDFDocumentProxy;
    try {
      doc = await guard(task.promise, budget);
    } catch (error) {
      throw loadError(error);
    }
    numPages = doc.numPages;
    if (numPages > opts.maxPages) throw new IngestError("too_many_pages", { numPages });

    const first = Math.max(1, Math.floor(opts.firstPage ?? 1));
    const last = Math.min(numPages, Math.floor(opts.lastPage ?? numPages));
    let previousSize = { width: 612, height: 792 };
    for (let pageNo = first; pageNo <= last; pageNo++) {
      checkBudget(budget);
      let page: PDFPageProxy | undefined;
      try {
        page = await guard(doc.getPage(pageNo), budget);
        const viewport = page.getViewport({ scale: 1 });
        const content = await guard(page.getTextContent(), budget);
        const runs = runsFromTextContent(content, viewport);
        const charCount = countChars(runs);
        let hasImage: boolean | null = null;
        if (charCount < IMAGE_PROBE_MAX_CHARS) {
          probe ??= getDocument(documentParams(bytes, true));
          hasImage = await pageHasImage(page, probe, budget);
        }
        previousSize = { width: round(viewport.width, 2), height: round(viewport.height, 2) };
        pages.push({
          pageNo,
          ...previousSize,
          rotation: normalizeRotation(page.rotate),
          runs,
          charCount,
          hasImage,
        });
      } catch (error) {
        if (error instanceof IngestError || error === opts.signal?.reason) throw error;
        // pdf.js recovers from most damage on its own; a page it still cannot read is kept as a
        // page without text, so the coverage report shows it was not read.
        pages.push({
          pageNo,
          ...previousSize,
          rotation: 0,
          runs: [],
          charCount: 0,
          hasImage: null,
        });
      } finally {
        page?.cleanup();
      }
      await yieldToEventLoop();
    }
    return { numPages, pages };
  } finally {
    await Promise.allSettled([task.destroy(), probe?.destroy()]);
  }
}
