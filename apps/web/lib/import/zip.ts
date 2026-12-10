// Reading Office files (zip archives) in the browser. jszip loads only when such a file is
// dropped (dynamic import), and each part is checked against a size cap before it is inflated,
// so a small "zip bomb" cannot fill the tab's memory.
import type JSZip from "jszip";

import { ImportFileError } from "./blocks";

/** The most bytes one part of an Office file may inflate to. */
const MAX_PART_BYTES = 60_000_000;

export async function loadZip(data: ArrayBuffer | Uint8Array, label: string): Promise<JSZip> {
  const { default: JSZipClass } = await import("jszip");
  try {
    return await JSZipClass.loadAsync(data);
  } catch {
    throw new ImportFileError(
      "unreadable",
      `This ${label} file could not be opened. Save it again, or upload it as a PDF.`,
    );
  }
}

/** A part of the archive as text, or null when it is missing. */
export async function readPart(zip: JSZip, path: string): Promise<string | null> {
  const entry = zip.file(path);
  if (!entry) return null;
  // jszip keeps the declared size on an internal field; read it when it is there.
  const declared = (entry as unknown as { _data?: { uncompressedSize?: number } })._data
    ?.uncompressedSize;
  if (typeof declared === "number" && declared > MAX_PART_BYTES) {
    throw new ImportFileError(
      "too_large",
      "This file holds more text than SourceLens can read in one document. Split it into smaller files.",
    );
  }
  return entry.async("string");
}

/** Resolves a relationship target against the folder of the part that names it. */
export function resolvePartPath(baseFolder: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = baseFolder.split("/").filter(Boolean);
  for (const piece of target.split("/")) {
    if (piece === "..") parts.pop();
    else if (piece !== "." && piece !== "") parts.push(piece);
  }
  return parts.join("/");
}
