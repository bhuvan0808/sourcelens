// pdfjs-dist ships no typings for its worker module. pdf.ts imports it so the "fake worker" that
// pdf.js uses in Node is part of the module graph (and of any bundle), instead of being loaded
// through a relative dynamic import that bundlers cannot follow.
declare module "pdfjs-dist/legacy/build/pdf.worker.mjs" {
  export const WorkerMessageHandler: unknown;
}
