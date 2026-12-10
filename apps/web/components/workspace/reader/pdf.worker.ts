/**
 * The pdf.js worker entry. Turbopack bundles this file because pdfjs.ts starts it with
 * `new Worker(new URL("./pdf.worker.ts", import.meta.url))`, so it is served from this origin
 * (CSP `worker-src 'self'`) and its version always matches the pdf.js that Lector imports.
 * On load, pdf.js installs its message handler on the worker's global scope.
 */
import "pdfjs-dist/legacy/build/pdf.worker.min.mjs";
