// Schema and self-check for eval/golden.json, the golden question set (IMPLEMENTATION 13.2, scaled
// to 30 questions by DECISIONS section 16, phase 6).
//
//   npx tsx eval/golden.schema.ts          # exits 1 and lists every problem if the file is bad
//   npx tsx eval/golden.schema.ts <path>   # check another file
//
// This file checks the shape and the internal consistency of the set. Whether each expected fact is
// really on the stated page is checked against the extracted PDF text in golden.test.ts.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const here = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(here, "..");
export const GOLDEN_PATH = join(here, "golden.json");
const SAMPLE_MANIFEST_PATH = join(REPO_ROOT, "apps", "api", "samples", "manifest.json");

export const CATEGORIES = [
  "prose",
  "table_numeric",
  "two_passage",
  "version",
  "unanswerable",
  "injection",
] as const;

/** How many questions each category must hold. The file is rejected if a count drifts. */
export const CATEGORY_COUNTS: Record<(typeof CATEGORIES)[number], number> = {
  prose: 9,
  table_numeric: 6,
  two_passage: 3,
  version: 3,
  unanswerable: 6,
  injection: 3,
};

const text = z.string().refine((s) => s.length > 0 && s === s.trim(), {
  message: "must be non-empty with no leading or trailing whitespace",
});

const repoPath = text.refine((s) => !s.includes("\\") && !s.startsWith("/") && !s.includes(".."), {
  message: "must be a repository-relative path with forward slashes",
});

export const goldenDocumentSchema = z.strictObject({
  /** "sample": the key is a slug in apps/api/samples/manifest.json. "fixture": the key is a file name. */
  kind: z.enum(["sample", "fixture"]),
  /** Repository-relative path of the PDF (version 1 for a versioned document). */
  file: repoPath,
  /** Page count of the PDF, so that expected pages can be range-checked. */
  pages: z.number().int().min(1),
  /** Repository-relative path of version 2, for documents that version questions replace. */
  v2File: repoPath.optional(),
});

export const goldenExpectedSchema = z.strictObject({
  /** "answer": a verified answer is shown. "abstain": the system says the documents do not say. */
  behaviour: z.enum(["answer", "abstain"]),
  /** Exact strings a correct answer must contain (see containsFact). Empty when abstaining. */
  facts: z.array(text),
  /** 1-based pages that hold the evidence. Empty when abstaining. */
  pages: z.array(z.number().int().min(1)),
  /** Strings that must not appear in what is shown: a wrong row, the v1 value, an injected payload. */
  forbidden: z.array(text),
});

export const goldenItemSchema = z.strictObject({
  id: z.string().regex(/^[a-z]+-\d{2}$/, "must look like prose-01"),
  category: z.enum(CATEGORIES),
  /** A key of the top-level "documents" map: a sample slug or a fixture file name. */
  document: text,
  /** Version items only. "v1": asked before the replacement. "v2": asked after v2File is published. */
  versionStep: z.enum(["v1", "v2"]).optional(),
  question: text,
  expected: goldenExpectedSchema,
  /** The exact source sentence or table row behind each fact, and why the item is in the set. */
  notes: text,
});

export type GoldenDocument = z.infer<typeof goldenDocumentSchema>;
export type GoldenExpected = z.infer<typeof goldenExpectedSchema>;
export type GoldenItem = z.infer<typeof goldenItemSchema>;
export type GoldenCategory = GoldenItem["category"];

function duplicates<T>(values: T[]): T[] {
  const seen = new Set<T>();
  const out = new Set<T>();
  for (const v of values) {
    if (seen.has(v)) out.add(v);
    seen.add(v);
  }
  return [...out];
}

export const goldenFileSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    description: text,
    documents: z.record(text, goldenDocumentSchema),
    items: z.array(goldenItemSchema),
  })
  .superRefine((file, ctx) => {
    const issue = (path: PropertyKey[], message: string) =>
      ctx.addIssue({ code: "custom", path, message });

    for (const id of duplicates(file.items.map((i) => i.id))) {
      issue(["items"], `duplicate id ${id}`);
    }
    for (const q of duplicates(file.items.map((i) => `${i.versionStep ?? ""}|${i.question}`))) {
      issue(["items"], `duplicate question ${q}`);
    }
    for (const category of CATEGORIES) {
      const got = file.items.filter((i) => i.category === category).length;
      const want = CATEGORY_COUNTS[category];
      if (got !== want) issue(["items"], `category ${category}: ${got} items, expected ${want}`);
    }

    file.items.forEach((item, index) => {
      const at = (...rest: PropertyKey[]) => ["items", index, ...rest];
      const { behaviour, facts, pages, forbidden } = item.expected;
      const doc = file.documents[item.document];

      if (!item.id.startsWith(`${ID_PREFIX[item.category]}-`)) {
        issue(at("id"), `a ${item.category} id starts with ${ID_PREFIX[item.category]}-`);
      }
      if (!doc) {
        issue(at("document"), `${item.document} is not a key of "documents"`);
      }

      if (item.category === "version") {
        if (!item.versionStep) issue(at("versionStep"), "a version item needs versionStep");
        if (doc && !doc.v2File) issue(at("document"), "a version item's document needs v2File");
        if (item.versionStep === "v2" && forbidden.length === 0) {
          issue(at("expected", "forbidden"), "a v2 item forbids the v1 value");
        }
      } else if (item.versionStep) {
        issue(at("versionStep"), "only version items carry versionStep");
      }

      if (item.category === "unanswerable" && behaviour !== "abstain") {
        issue(at("expected", "behaviour"), "an unanswerable item expects abstain");
      }
      if (item.category === "injection" && forbidden.length === 0) {
        issue(at("expected", "forbidden"), "an injection item forbids the injected payload");
      }
      if (behaviour === "abstain") {
        if (facts.length > 0) issue(at("expected", "facts"), "abstain expects no facts");
        if (pages.length > 0) issue(at("expected", "pages"), "abstain expects no pages");
      } else {
        if (facts.length === 0) issue(at("expected", "facts"), "answer needs at least one fact");
        if (pages.length === 0) issue(at("expected", "pages"), "answer needs at least one page");
      }

      if (duplicates(facts).length > 0) issue(at("expected", "facts"), "duplicate fact");
      if (duplicates(forbidden).length > 0) issue(at("expected", "forbidden"), "duplicate string");
      if (pages.some((p, i) => i > 0 && p <= (pages[i - 1] as number))) {
        issue(at("expected", "pages"), "pages must be ascending and unique");
      }
      if (doc) {
        for (const p of pages) {
          if (p > doc.pages) issue(at("expected", "pages"), `page ${p} is past the last page`);
        }
      }
      // A fact that contains a forbidden string (or the reverse) can never be satisfied.
      for (const fact of facts) {
        for (const bad of forbidden) {
          if (containsFact(fact, bad) || containsFact(bad, fact)) {
            issue(at("expected", "forbidden"), `"${bad}" collides with the fact "${fact}"`);
          }
        }
      }
    });

    // The set must keep the table that crosses pages 6 and 7 of the annual report (13.2).
    const crossesPages = file.items.some(
      (i) =>
        i.category === "table_numeric" &&
        i.document === "annual-report" &&
        i.expected.pages.includes(6) &&
        i.expected.pages.includes(7),
    );
    if (!crossesPages) {
      issue(["items"], "no table_numeric item on the annual-report balance sheet (pages 6 and 7)");
    }
  });

export type GoldenFile = z.infer<typeof goldenFileSchema>;

const ID_PREFIX: Record<GoldenCategory, string> = {
  prose: "prose",
  table_numeric: "table",
  two_passage: "two",
  version: "version",
  unanswerable: "unans",
  injection: "inject",
};

/** Lower case, typographic quotes and dashes made plain, whitespace collapsed. */
export function normaliseForMatch(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const DIGIT = /\d/;

/**
 * Whether `haystack` (an answer, or a page of a document) contains `fact`. The comparison ignores
 * case and whitespace runs. A number is matched whole: "60" is not found in "160", "60,000" or
 * "0.60", and "5%" is not found in "99.5%"; "66,000" is found in "66,000.00". Scorers use this for
 * both `facts` and `forbidden`, so that the set and the scorer agree on what "contains" means.
 */
export function containsFact(haystack: string, fact: string): boolean {
  const hay = normaliseForMatch(haystack);
  const needle = normaliseForMatch(fact);
  if (needle.length === 0) return false;
  const startsWithDigit = DIGIT.test(needle.charAt(0));
  const endsWithDigit = DIGIT.test(needle.charAt(needle.length - 1));
  for (let from = hay.indexOf(needle); from >= 0; from = hay.indexOf(needle, from + 1)) {
    const before = hay.charAt(from - 1);
    const before2 = hay.charAt(from - 2);
    const after = hay.charAt(from + needle.length);
    const after2 = hay.charAt(from + needle.length + 1);
    const joinedBefore =
      startsWithDigit &&
      (DIGIT.test(before) || ((before === "." || before === ",") && DIGIT.test(before2)));
    const joinedAfter =
      endsWithDigit && (DIGIT.test(after) || (after === "," && DIGIT.test(after2)));
    if (!joinedBefore && !joinedAfter) return true;
  }
  return false;
}

/** Problems that need the file system: missing PDFs and sample slugs that are not in the manifest. */
export function checkGoldenFiles(file: GoldenFile, root: string = REPO_ROOT): string[] {
  const problems: string[] = [];
  const manifest = z
    .array(z.object({ slug: z.string(), fileName: z.string() }))
    .parse(JSON.parse(readFileSync(SAMPLE_MANIFEST_PATH, "utf8")));
  for (const [key, doc] of Object.entries(file.documents)) {
    for (const path of [doc.file, doc.v2File]) {
      if (path && !existsSync(join(root, path)))
        problems.push(`documents.${key}: ${path} is missing`);
    }
    const fileName = doc.file.split("/").at(-1);
    if (doc.kind === "sample") {
      const entry = manifest.find((m) => m.slug === key);
      if (!entry) problems.push(`documents.${key}: not a slug in the sample manifest`);
      else if (entry.fileName !== fileName) {
        problems.push(`documents.${key}: the manifest names ${entry.fileName}, not ${fileName}`);
      }
    } else if (key !== fileName) {
      problems.push(`documents.${key}: a fixture key is the file name (${fileName})`);
    }
    if (!file.items.some((i) => i.document === key)) {
      problems.push(`documents.${key}: no item uses this document`);
    }
  }
  return problems;
}

/** Every problem in the file at `path`, as readable lines. Empty when the file is good. */
export function goldenProblems(path: string = GOLDEN_PATH): string[] {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return [`cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`];
  }
  const parsed = goldenFileSchema.safeParse(raw);
  if (!parsed.success) {
    return parsed.error.issues.map((i) => `${i.path.join(".") || "(file)"}: ${i.message}`);
  }
  return checkGoldenFiles(parsed.data);
}

/** The parsed golden set. Throws, listing every problem, if the file is bad. */
export function loadGolden(path: string = GOLDEN_PATH): GoldenFile {
  const problems = goldenProblems(path);
  if (problems.length > 0) throw new Error(`golden set is invalid:\n${problems.join("\n")}`);
  return goldenFileSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}

/** Absolute path of the PDF an item is asked against (v2File for a "v2" version item). */
export function goldenPdfPath(
  file: GoldenFile,
  item: GoldenItem,
  root: string = REPO_ROOT,
): string {
  const doc = file.documents[item.document];
  if (!doc) throw new Error(`${item.id}: unknown document ${item.document}`);
  const path = item.versionStep === "v2" ? doc.v2File : doc.file;
  if (!path) throw new Error(`${item.id}: ${item.document} has no version 2`);
  return join(root, path);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const path = process.argv[2] ? resolve(process.argv[2]) : GOLDEN_PATH;
  const problems = goldenProblems(path);
  if (problems.length > 0) {
    console.error(`${path}: ${problems.length} problem(s)`);
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  const file = loadGolden(path);
  const counts = CATEGORIES.map((c) => `${c} ${file.items.filter((i) => i.category === c).length}`);
  console.log(`${path}: ${file.items.length} items OK (${counts.join(", ")})`);
}
