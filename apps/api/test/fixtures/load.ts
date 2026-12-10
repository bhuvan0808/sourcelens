// Reads the PDF fixtures and the built-in samples for tests. Rebuild them with make-fixtures.ts.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export type FixtureName =
  | "contract"
  | "two-column"
  | "scanned"
  | "with-empty-page"
  | "long"
  | "rotated"
  | "encrypted";

export type SampleName = "supplier-agreement" | "annual-report";

function read(relative: string): Uint8Array {
  return new Uint8Array(readFileSync(fileURLToPath(new URL(relative, import.meta.url))));
}

export function fixtureBytes(name: FixtureName): Uint8Array {
  return read(`./${name}.pdf`);
}

/** A text file renamed to .pdf would pass an extension check; this one has no %PDF- header. */
export function notAPdfBytes(): Uint8Array {
  return read("./not-a-pdf.bin");
}

export function sampleBytes(name: SampleName): Uint8Array {
  return read(`../../samples/${name}.pdf`);
}
