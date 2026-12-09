// Uploads the built-in sample PDFs listed in apps/api/samples/manifest.json to the private
// "documents" bucket at samples/<fileName>, replacing any earlier copy. Run once per environment
// (POST /samples copies from there into each workspace). Prints only file names and sizes.
//
//   npx tsx --env-file-if-exists=.env --env-file-if-exists=.env.local scripts/seed-samples.ts
//
// The secret key is used only through adminClient(), inside the repository module.
import { readFile } from "node:fs/promises";
import { readSampleManifest, samplesDir } from "../apps/api/src/repo/documents.js";
import { uploadSampleObject } from "../apps/api/src/repo/versions.js";

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

/** Error class and code only: never a URL, a key or a response body. */
function describeError(err: unknown): string {
  if (!err || typeof err !== "object") return "unknown error";
  const e = err as { name?: unknown; status?: unknown; code?: unknown };
  return [e.name, e.status, e.code].filter((part) => part !== undefined && part !== "").join(" ");
}

const manifest = await readSampleManifest();
if (!manifest) {
  console.error("apps/api/samples/manifest.json is missing or not valid. Nothing was uploaded.");
  process.exit(1);
}

let failed = 0;
for (const sample of manifest) {
  let bytes: Buffer;
  try {
    bytes = await readFile(new URL(sample.fileName, samplesDir()));
  } catch {
    console.error(`${sample.fileName}: not found in apps/api/samples`);
    failed += 1;
    continue;
  }
  if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") {
    console.error(`${sample.fileName}: not a PDF`);
    failed += 1;
    continue;
  }
  try {
    await uploadSampleObject(sample.fileName, bytes);
  } catch (err) {
    console.error(`${sample.fileName}: upload failed (${describeError(err)})`);
    failed += 1;
    continue;
  }
  console.log(`${sample.fileName}  ${formatSize(bytes.byteLength)}`);
}

if (failed > 0) {
  console.error(`${failed} of ${manifest.length} sample files were not uploaded.`);
  process.exitCode = 1;
} else {
  console.log(`${manifest.length} sample file(s) uploaded to samples/ in the documents bucket.`);
}
