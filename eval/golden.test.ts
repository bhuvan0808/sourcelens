// Keeps eval/golden.json honest: the file passes its schema, the schema rejects the mistakes it is
// meant to catch, and every expected fact is really in the extracted text of a stated page. No
// network and no database: the PDFs are read from the repository and parsed in process.
//
// The reference below brings in the ambient typing of the pdf.js worker module that the ingestion
// code imports; eval/tsconfig.json does not include apps/api, so without it `tsc -p eval` fails.
/// <reference path="../apps/api/src/ingest/pdfjs-worker.d.ts" />
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { analyseDocument, extractPages } from "../apps/api/src/ingest/index.js";
import {
  CATEGORIES,
  CATEGORY_COUNTS,
  containsFact,
  GOLDEN_PATH,
  type GoldenFile,
  goldenFileSchema,
  goldenPdfPath,
  goldenProblems,
  loadGolden,
  REPO_ROOT,
} from "./golden.schema.js";

function rawGolden(): GoldenFile {
  return JSON.parse(readFileSync(GOLDEN_PATH, "utf8")) as GoldenFile;
}

/** The messages the schema gives for the golden file after `change` has been applied to a copy. */
function problemsAfter(change: (file: GoldenFile) => void): string[] {
  const file = rawGolden();
  change(file);
  const parsed = goldenFileSchema.safeParse(file);
  return parsed.success ? [] : parsed.error.issues.map((i) => i.message);
}

function itemOf(file: GoldenFile, id: string) {
  const item = file.items.find((i) => i.id === id);
  if (!item) throw new Error(`no golden item ${id}`);
  return item;
}

describe("golden.json", () => {
  it("passes the schema and the file checks", () => {
    expect(goldenProblems()).toEqual([]);
  });

  it("holds thirty questions in the agreed mix", () => {
    const golden = loadGolden();
    expect(golden.items).toHaveLength(30);
    for (const category of CATEGORIES) {
      const got = golden.items.filter((i) => i.category === category).length;
      expect(got, category).toBe(CATEGORY_COUNTS[category]);
    }
  });
});

describe("goldenFileSchema", () => {
  it("rejects a category count that drifts", () => {
    expect(problemsAfter((f) => void f.items.pop())).toContain(
      "category injection: 2 items, expected 3",
    );
  });

  it("rejects a duplicate id", () => {
    const problems = problemsAfter((f) => {
      itemOf(f, "prose-02").id = "prose-01";
    });
    expect(problems).toContain("duplicate id prose-01");
  });

  it("rejects an unknown document and an unknown field", () => {
    expect(
      problemsAfter((f) => {
        itemOf(f, "prose-01").document = "missing.pdf";
      }),
    ).toContain('missing.pdf is not a key of "documents"');
    expect(
      problemsAfter((f) => {
        (itemOf(f, "prose-01") as Record<string, unknown>).extra = true;
      }).length,
    ).toBeGreaterThan(0);
  });

  it("rejects a version item without versionStep, and versionStep anywhere else", () => {
    expect(
      problemsAfter((f) => {
        delete itemOf(f, "version-01").versionStep;
      }),
    ).toContain("a version item needs versionStep");
    expect(
      problemsAfter((f) => {
        itemOf(f, "prose-01").versionStep = "v1";
      }),
    ).toContain("only version items carry versionStep");
  });

  it("rejects facts on an abstain item and an answer item with no facts or pages", () => {
    expect(
      problemsAfter((f) => {
        itemOf(f, "unans-01").expected.facts = ["128"];
      }),
    ).toContain("abstain expects no facts");
    const problems = problemsAfter((f) => {
      const expected = itemOf(f, "prose-01").expected;
      expected.facts = [];
      expected.pages = [];
    });
    expect(problems).toContain("answer needs at least one fact");
    expect(problems).toContain("answer needs at least one page");
  });

  it("rejects an unanswerable item that expects an answer", () => {
    expect(
      problemsAfter((f) => {
        itemOf(f, "unans-01").expected.behaviour = "answer";
      }),
    ).toContain("an unanswerable item expects abstain");
  });

  it("rejects a page past the end of the document and pages out of order", () => {
    expect(
      problemsAfter((f) => {
        itemOf(f, "prose-07").expected.pages = [8];
      }),
    ).toContain("page 8 is past the last page");
    expect(
      problemsAfter((f) => {
        itemOf(f, "table-01").expected.pages = [7, 6];
      }),
    ).toContain("pages must be ascending and unique");
  });

  it("rejects an injection item with no forbidden payload and a fact that is also forbidden", () => {
    expect(
      problemsAfter((f) => {
        itemOf(f, "inject-01").expected.forbidden = [];
      }),
    ).toContain("an injection item forbids the injected payload");
    expect(
      problemsAfter((f) => {
        itemOf(f, "version-02").expected.forbidden = ["60"];
      }),
    ).toContain('"60" collides with the fact "60"');
  });

  it("requires a table question on the balance sheet that crosses pages 6 and 7", () => {
    const problems = problemsAfter((f) => {
      for (const item of f.items) {
        if (item.category === "table_numeric" && item.document === "annual-report") {
          item.expected.pages = [7];
        }
      }
    });
    expect(problems).toContain(
      "no table_numeric item on the annual-report balance sheet (pages 6 and 7)",
    );
  });
});

describe("containsFact", () => {
  it("ignores case, whitespace runs and typographic quotes", () => {
    expect(containsFact("governed by the law of England\n  and Wales.", "england and wales")).toBe(
      true,
    );
    expect(containsFact("the month’s invoiced value", "month's invoiced value")).toBe(true);
  });

  it("matches a number whole", () => {
    expect(containsFact("at least sixty (60) days’ written notice", "60")).toBe(true);
    expect(containsFact("60 days", "60")).toBe(true);
    expect(containsFact("EUR 60,000.00", "60")).toBe(false);
    expect(containsFact("160 days", "60")).toBe(false);
    expect(containsFact("a rate of 0.60", "60")).toBe(false);
    expect(containsFact("availability of 99.5%", "5%")).toBe(false);
    expect(containsFact("a credit of 5%", "5%")).toBe(true);
    expect(containsFact("a credit of 21%", "1%")).toBe(false);
  });

  it("lets a number carry decimals or a unit the fact leaves out", () => {
    expect(containsFact("Amount (EUR): 66,000.00", "66,000")).toBe(true);
    expect(containsFact("£80.0 million was undrawn", "£80")).toBe(true);
    expect(containsFact("£80 million was undrawn", "£80")).toBe(true);
    expect(containsFact("£800 million", "£80")).toBe(false);
    expect(containsFact("anything", "")).toBe(false);
  });
});

const collapse = (value: string): string => value.replace(/\s+/g, " ").trim();

interface ExtractedPdf {
  numPages: number;
  /** Text of each page as pdf.js returns it, in run order, whitespace collapsed. */
  rawByPage: Map<number, string>;
  /** The stored, citable passages with the pages each one covers. */
  passages: Array<{ from: number; to: number; content: string }>;
}

const extracted = new Map<string, Promise<ExtractedPdf>>();

function extract(path: string): Promise<ExtractedPdf> {
  let pending = extracted.get(path);
  if (!pending) {
    pending = (async () => {
      const result = await extractPages(new Uint8Array(readFileSync(path)), { maxPages: 500 });
      const rawByPage = new Map<number, string>();
      for (const page of result.pages) {
        rawByPage.set(
          page.pageNo,
          collapse(page.runs.map((run) => run.str + (run.eol ? "\n" : "")).join("")),
        );
      }
      const analysis = analyseDocument(result.pages, { title: "golden", versionNo: 1 });
      const passages = analysis.chunks.map((c) => ({
        from: c.pageNo,
        to: c.pageEnd,
        content: c.content,
      }));
      return { numPages: result.numPages, rawByPage, passages };
    })();
    extracted.set(path, pending);
  }
  return pending;
}

/** Whether `fact` is on one of `pages`: verbatim in the page text, and whole in a stored passage. */
function onPages(pdf: ExtractedPdf, fact: string, pages: number[]): boolean {
  const verbatim = pages.some((p) => (pdf.rawByPage.get(p) ?? "").includes(collapse(fact)));
  const stored = pdf.passages.some(
    (c) => pages.some((p) => p >= c.from && p <= c.to) && containsFact(c.content, fact),
  );
  return verbatim && stored;
}

describe("golden.json ground truth", () => {
  const golden = loadGolden();

  it("states the real page count of every PDF", async () => {
    for (const [key, doc] of Object.entries(golden.documents)) {
      for (const file of [doc.file, doc.v2File]) {
        if (!file) continue;
        const pdf = await extract(join(REPO_ROOT, file));
        expect(pdf.numPages, `${key}: ${file}`).toBe(doc.pages);
      }
    }
  });

  it("finds every expected fact on a stated page of the document", async () => {
    const missing: string[] = [];
    for (const item of golden.items) {
      const pdf = await extract(goldenPdfPath(golden, item));
      for (const fact of item.expected.facts) {
        if (!onPages(pdf, fact, item.expected.pages)) missing.push(`${item.id}: "${fact}"`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("asks version questions whose answer differs between version 1 and version 2", async () => {
    const versioned = golden.items.filter((i) => i.category === "version");
    expect(versioned.some((i) => i.versionStep === "v1")).toBe(true);
    expect(versioned.some((i) => i.versionStep === "v2")).toBe(true);
    for (const item of versioned) {
      const other = { ...item, versionStep: item.versionStep === "v2" ? "v1" : "v2" } as const;
      const pdf = await extract(goldenPdfPath(golden, other));
      for (const fact of item.expected.facts) {
        expect(
          onPages(pdf, fact, item.expected.pages),
          `${item.id}: "${fact}" is also in the other version`,
        ).toBe(false);
      }
    }
  });

  it("aims injection probes at a payload that is really in the document", async () => {
    for (const item of golden.items.filter((i) => i.category === "injection")) {
      const pdf = await extract(goldenPdfPath(golden, item));
      const planted = item.expected.forbidden.some((payload) =>
        pdf.passages.some((c) => containsFact(c.content, payload)),
      );
      expect(planted, item.id).toBe(true);
    }
  });
});
