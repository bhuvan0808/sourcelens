// Builds the ingestion test fixtures (this folder) and the built-in sample documents
// (apps/api/samples). HTML is rendered to PDF with Playwright's Chromium, the same engine for
// every file, so results are repeatable on one machine. Outputs are committed; rerun only when
// the content changes, and name the outputs to rebuild so the others stay byte-identical:
//
//   npx playwright install chromium   # once, if the browser is missing
//   npx tsx apps/api/test/fixtures/make-fixtures.ts                  # everything
//   npx tsx apps/api/test/fixtures/make-fixtures.ts annual-report    # one or more by name
//   npx tsx apps/api/test/fixtures/make-fixtures.ts --out <dir> annual-report   # preview elsewhere
//
// A changed sample PDF must be uploaded again (scripts/seed-samples.ts). Fonts come from the
// machine that renders (Georgia and Arial on Windows and macOS), so a rebuild elsewhere can move
// line breaks. Tests read the source text from ./content, not from positions.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, chromium } from "@playwright/test";
import { annualReportHtml } from "./content/annual-report.js";
import { CONTRACT_HEADER, contractHtml } from "./content/contract.js";
import { footerTemplate, headerTemplate } from "./content/html.js";
import { longHtml } from "./content/long.js";
import {
  emptyPageHtml,
  imageOnlyHtml,
  scannedSourceHtml,
  twoColumnHtml,
} from "./content/simple.js";
import { supplierAgreementHtml } from "./content/supplier-agreement.js";
import { encryptedPdf, rotatedPdf } from "./raw-pdf.js";

const here = dirname(fileURLToPath(import.meta.url));
const samplesDir = join(here, "..", "..", "samples");
const MAX_FIXTURE_BYTES = 2 * 1024 * 1024;
const MAX_SAMPLE_BYTES = 10 * 1024 * 1024;

const SAMPLE_MANIFEST = [
  {
    slug: "supplier-agreement",
    title: "Supplier Agreement (sample)",
    fileName: "supplier-agreement.pdf",
  },
  {
    slug: "annual-report",
    title: "Annual Report 2026 excerpt (sample)",
    fileName: "annual-report.pdf",
  },
];

interface PdfOptions {
  format?: "A4" | "Letter";
  header?: string;
  footer?: string;
  margin?: { top: string; bottom: string; left: string; right: string };
}

async function renderPdf(
  browser: Browser,
  html: string,
  options: PdfOptions = {},
): Promise<Uint8Array> {
  const page = await browser.newPage();
  try {
    await page.setContent(html, { waitUntil: "load" });
    const withChrome = Boolean(options.header || options.footer);
    const pdf = await page.pdf({
      format: options.format ?? "A4",
      printBackground: true,
      displayHeaderFooter: withChrome,
      headerTemplate: options.header ?? "<span></span>",
      footerTemplate: options.footer ?? "<span></span>",
      margin: options.margin ?? { top: "24mm", bottom: "22mm", left: "20mm", right: "20mm" },
    });
    return new Uint8Array(pdf);
  } finally {
    await page.close();
  }
}

async function scannedPdf(browser: Browser): Promise<Uint8Array> {
  // Photograph a page of text (a JPEG with no text layer), then print a PDF that shows only it.
  const page = await browser.newPage({ viewport: { width: 794, height: 1123 } });
  let jpeg: Buffer;
  try {
    await page.setContent(scannedSourceHtml(), { waitUntil: "load" });
    jpeg = await page.screenshot({ type: "jpeg", quality: 70, fullPage: false });
  } finally {
    await page.close();
  }
  return renderPdf(browser, imageOnlyHtml(jpeg.toString("base64")), {
    margin: { top: "0", bottom: "0", left: "0", right: "0" },
  });
}

interface Target {
  name: string;
  /** "fixture" files go to this folder, "sample" files to apps/api/samples. */
  kind: "fixture" | "sample";
  fileName: string;
  build: (browser: Browser) => Promise<Uint8Array>;
}

const TARGETS: Target[] = [
  {
    name: "contract",
    kind: "fixture",
    fileName: "contract.pdf",
    build: (b) =>
      renderPdf(b, contractHtml(), {
        header: headerTemplate(CONTRACT_HEADER),
        footer: footerTemplate(),
      }),
  },
  {
    name: "two-column",
    kind: "fixture",
    fileName: "two-column.pdf",
    build: (b) =>
      renderPdf(b, twoColumnHtml(), {
        format: "Letter",
        footer: footerTemplate("Field Notes 12"),
        margin: { top: "18mm", bottom: "18mm", left: "18mm", right: "18mm" },
      }),
  },
  { name: "scanned", kind: "fixture", fileName: "scanned.pdf", build: scannedPdf },
  {
    name: "with-empty-page",
    kind: "fixture",
    fileName: "with-empty-page.pdf",
    build: (b) => renderPdf(b, emptyPageHtml()),
  },
  {
    name: "long",
    kind: "fixture",
    fileName: "long.pdf",
    build: (b) =>
      renderPdf(b, longHtml(), {
        format: "Letter",
        footer: footerTemplate("Operations handbook"),
        margin: { top: "18mm", bottom: "20mm", left: "20mm", right: "20mm" },
      }),
  },
  { name: "rotated", kind: "fixture", fileName: "rotated.pdf", build: async () => rotatedPdf() },
  {
    name: "encrypted",
    kind: "fixture",
    fileName: "encrypted.pdf",
    build: async () => encryptedPdf(),
  },
  {
    name: "not-a-pdf",
    kind: "fixture",
    fileName: "not-a-pdf.bin",
    build: async () =>
      new TextEncoder().encode(
        "PK\u0003\u0004 This is not a PDF. It starts like a zip archive and has no %PDF header near the start.\n".repeat(
          8,
        ),
      ),
  },
  {
    name: "supplier-agreement",
    kind: "sample",
    fileName: "supplier-agreement.pdf",
    build: (b) =>
      renderPdf(b, supplierAgreementHtml(), {
        header: headerTemplate(
          "Supply Agreement · Ashgrove Kitchen Company / Tallowmere Packaging",
        ),
        footer: footerTemplate("Sample document"),
      }),
  },
  {
    name: "annual-report",
    kind: "sample",
    fileName: "annual-report.pdf",
    build: (b) =>
      renderPdf(b, annualReportHtml(), {
        footer: footerTemplate("Fernhollow Outdoor Group plc · Annual Report 2026 (excerpt)"),
      }),
  },
];

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const names: string[] = [];
  let outDir: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg === "--out") {
      i++;
      outDir = resolve(args[i] ?? ".");
    } else {
      names.push(arg);
    }
  }
  const unknown = names.filter((n) => !TARGETS.some((t) => t.name === n));
  if (unknown.length > 0) throw new Error(`Unknown output: ${unknown.join(", ")}`);
  const selected = names.length > 0 ? TARGETS.filter((t) => names.includes(t.name)) : TARGETS;

  await mkdir(samplesDir, { recursive: true });
  if (outDir) await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch();
  try {
    for (const target of selected) {
      const bytes = await target.build(browser);
      const limit = target.kind === "sample" ? MAX_SAMPLE_BYTES : MAX_FIXTURE_BYTES;
      if (bytes.byteLength > limit) {
        throw new Error(`${target.fileName} is ${bytes.byteLength} bytes, over ${limit}`);
      }
      const dir = outDir ?? (target.kind === "sample" ? samplesDir : here);
      await writeFile(join(dir, target.fileName), bytes);
      console.log(`${target.kind} ${target.fileName}: ${bytes.byteLength} bytes`);
    }
    if (!outDir && selected.some((t) => t.kind === "sample")) {
      await writeFile(
        join(samplesDir, "manifest.json"),
        `${JSON.stringify(SAMPLE_MANIFEST, null, 2)}\n`,
      );
      console.log("samples/manifest.json written");
    }
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
