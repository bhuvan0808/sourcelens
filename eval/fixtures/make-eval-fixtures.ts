// Builds the evaluation-only fixtures in this folder from the ingestion fixture sources (read-only
// use of apps/api/test/fixtures). Same engine and options as make-fixtures.ts, so v2 differs from
// apps/api/test/fixtures/contract.pdf only where the edits below say:
//
//   npx tsx eval/fixtures/make-eval-fixtures.ts
//
// contract-v2.pdf is version 2 of contract.pdf for the golden set's version questions:
//   - clause 12.1 notice for termination for convenience: ninety (90) days -> sixty (60) days;
//   - Table 2 row 6 "Dashboard prototype": 38,000.00 -> 44,000.00, with the Schedule 2 total that
//     is derived from the table recomputed (EUR 1,238,000.00 -> EUR 1,244,000.00) so the document
//     stays consistent with itself.
// Everything else is byte-for-byte the same HTML.
import { writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import {
  CONTRACT_HEADER,
  contractHtml,
  PAYMENT_ROWS,
  paymentTotal,
} from "../../apps/api/test/fixtures/content/contract.js";
import { footerTemplate, headerTemplate } from "../../apps/api/test/fixtures/content/html.js";

const here = dirname(fileURLToPath(import.meta.url));
const MAX_FIXTURE_BYTES = 2 * 1024 * 1024;

const CHANGED_MILESTONE = "Dashboard prototype";
const V1_AMOUNT = "38,000.00";
const V2_AMOUNT = "44,000.00";

function formatEuro(cents: number): string {
  return (cents / 100).toLocaleString("en-GB", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function v2Total(): string {
  const cents = PAYMENT_ROWS.reduce((sum, [milestone, , amount]) => {
    const value = milestone === CHANGED_MILESTONE ? V2_AMOUNT : amount;
    return sum + Math.round(Number(value.replaceAll(",", "")) * 100);
  }, 0);
  return formatEuro(cents);
}

/** Replaces exactly one occurrence, or fails: an edit that misses or hits twice is a bug. */
function replaceOnce(html: string, from: string, to: string): string {
  const first = html.indexOf(from);
  if (first < 0) throw new Error(`v2 edit not found: ${from}`);
  if (html.indexOf(from, first + from.length) >= 0) throw new Error(`v2 edit not unique: ${from}`);
  return html.slice(0, first) + to + html.slice(first + from.length);
}

export function contractV2Html(): string {
  const row = PAYMENT_ROWS.find(([milestone]) => milestone === CHANGED_MILESTONE);
  if (!row || row[2] !== V1_AMOUNT) throw new Error("contract fixture changed: check row 6");
  let html = contractHtml();
  html = replaceOnce(
    html,
    "for convenience by giving the Supplier at least ninety (90) days’ written notice.",
    "for convenience by giving the Supplier at least sixty (60) days’ written notice.",
  );
  html = replaceOnce(
    html,
    `<td>${CHANGED_MILESTONE}</td><td>${row[1]}</td><td class="num">${V1_AMOUNT}</td>`,
    `<td>${CHANGED_MILESTONE}</td><td>${row[1]}</td><td class="num">${V2_AMOUNT}</td>`,
  );
  html = replaceOnce(
    html,
    `The total Charges for the initial term are EUR ${paymentTotal()}.`,
    `The total Charges for the initial term are EUR ${v2Total()}.`,
  );
  return html;
}

async function main(): Promise<void> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    try {
      await page.setContent(contractV2Html(), { waitUntil: "load" });
      const pdf = await page.pdf({
        format: "A4",
        printBackground: true,
        displayHeaderFooter: true,
        headerTemplate: headerTemplate(CONTRACT_HEADER),
        footerTemplate: footerTemplate(),
        margin: { top: "24mm", bottom: "22mm", left: "20mm", right: "20mm" },
      });
      if (pdf.byteLength > MAX_FIXTURE_BYTES) {
        throw new Error(`contract-v2.pdf is ${pdf.byteLength} bytes, over ${MAX_FIXTURE_BYTES}`);
      }
      await writeFile(join(here, "contract-v2.pdf"), new Uint8Array(pdf));
      console.log(`fixture contract-v2.pdf: ${pdf.byteLength} bytes (total EUR ${v2Total()})`);
    } finally {
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
