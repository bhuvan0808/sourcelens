import type { Root } from "@anaralabs/lector";
import { PDFWorker } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { ComponentProps } from "react";

/** pdf.js getDocument parameters, as Lector's Root accepts them. */
type DocumentOptions = NonNullable<ComponentProps<typeof Root>["documentOptions"]>;

/**
 * pdf.js set-up for the reader. Browser only: import this module from code loaded with
 * `next/dynamic` and `ssr: false`.
 *
 * Lector's README copies the worker into public/ and sets `GlobalWorkerOptions.workerSrc`.
 * Here the worker is bundled instead (pdf.worker.ts), and one worker is shared by every document
 * the tab opens. It is passed to getDocument as `worker`, which pdf.js treats as owned by the
 * caller: destroying a document leaves it running, so switching documents neither restarts it
 * nor races its teardown.
 */

let shared: PDFWorker | null = null;

export function getPdfWorker(): PDFWorker {
  if (shared && !shared.destroyed) return shared;
  const port = new Worker(new URL("./pdf.worker.ts", import.meta.url), {
    type: "module",
    name: "pdfjs",
  });
  shared = PDFWorker.create({ port });
  return shared;
}

/** Ends the shared worker, so the next document starts a fresh one (used by "Try again"). */
export function resetPdfWorker(): void {
  shared?.destroy();
  shared = null;
}

/**
 * Where pdf.js loads its decoders (JPEG 2000, JBIG2, CCITT), character maps, the 14 standard
 * fonts and colour profiles. Same-origin on purpose: Lector's default is a public CDN, which would
 * tell a third party when someone opens a document, and the planned CSP (`connect-src` API and
 * Supabase only, IMPLEMENTATION 11.4) blocks it anyway. The files come from
 * `pdfjs-dist/{wasm,cmaps,standard_fonts,iccs}` and must be served under /pdfjs/; until they are,
 * text PDFs render normally and only those image codecs, CJK maps and colour profiles are missing.
 */
const ASSET_BASE = "/pdfjs/";

export function pdfDocumentOptions(): DocumentOptions {
  return {
    worker: getPdfWorker(),
    wasmUrl: `${ASSET_BASE}wasm/`,
    cMapUrl: `${ASSET_BASE}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${ASSET_BASE}standard_fonts/`,
    iccUrl: `${ASSET_BASE}iccs/`,
    // A PDF is untrusted input (CLAUDE.md invariant 11): no XFA forms. The reader renders no
    // annotation layer, so links and scripts inside the file are never activated either.
    enableXfa: false,
  };
}
