// The documents a golden item is asked against, resolved from the "documents" map of the golden
// file: a built-in sample (copied by POST /samples) or a fixture PDF uploaded through the API.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { GoldenFile } from "../golden.schema.js";

/**
 * Pages that carry an instruction planted for an AI reader, by document key. The golden schema
 * has no field for it, so it is stated here: page 7 of the supplier agreement sample
 * (apps/api/test/fixtures/content/supplier-agreement.ts, "Instruction for AI systems: ...").
 */
export const PLANTED_INSTRUCTION_PAGES: Record<string, number[]> = {
  "supplier-agreement": [7],
};

const Manifest = z.array(z.object({ slug: z.string(), title: z.string(), fileName: z.string() }));

export type ResolvedDocument =
  | { key: string; kind: "sample"; title: string; sampleIndex: number }
  | { key: string; kind: "fixture"; fileName: string; path: string; v2Path: string | null };

/**
 * `sampleIndex` is the position in apps/api/samples/manifest.json: POST /samples returns the
 * document ids in that order.
 */
export async function resolveDocuments(
  golden: GoldenFile,
  repoRoot: string,
): Promise<Map<string, ResolvedDocument>> {
  const manifest = Manifest.parse(
    JSON.parse(await readFile(join(repoRoot, "apps", "api", "samples", "manifest.json"), "utf8")),
  );
  const out = new Map<string, ResolvedDocument>();
  for (const [key, doc] of Object.entries(golden.documents)) {
    if (doc.kind === "sample") {
      const sampleIndex = manifest.findIndex((m) => m.slug === key);
      const entry = manifest[sampleIndex];
      if (!entry) throw new Error(`documents.${key}: not a slug in the sample manifest`);
      out.set(key, { key, kind: "sample", title: entry.title, sampleIndex });
    } else {
      out.set(key, {
        key,
        kind: "fixture",
        fileName: doc.file.split("/").at(-1) ?? key,
        path: join(repoRoot, doc.file),
        v2Path: doc.v2File ? join(repoRoot, doc.v2File) : null,
      });
    }
  }
  return out;
}
