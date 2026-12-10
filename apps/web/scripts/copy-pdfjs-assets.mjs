// Copies pdf.js's image decoders, character maps, standard fonts and colour profiles into
// public/pdfjs/, where the reader asks for them (components/workspace/reader/pdfjs.ts). They are
// served from this origin, never from a CDN, so opening a document tells no third party.
// Runs before `dev` and `build`. The copy is git-ignored and always matches the pdfjs-dist
// version that apps/web resolves (the reader's, not another workspace's).
import { cpSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const webDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const packageJson = createRequire(join(webDir, "package.json")).resolve("pdfjs-dist/package.json");
const sourceDir = dirname(packageJson);
const { version } = JSON.parse(readFileSync(packageJson, "utf8"));
const targetDir = join(webDir, "public", "pdfjs");

/** The scripting sandbox: the reader never runs JavaScript from a PDF, so it is not served. */
const skip = (path) => basename(path).startsWith("quickjs");

rmSync(targetDir, { recursive: true, force: true });
for (const folder of ["wasm", "cmaps", "standard_fonts", "iccs"]) {
  cpSync(join(sourceDir, folder), join(targetDir, folder), {
    recursive: true,
    filter: (path) => !skip(path),
  });
}
process.stdout.write(`pdf.js ${version} assets copied to public/pdfjs\n`);
