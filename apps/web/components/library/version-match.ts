import type { DocumentSummary } from "@sourcelens/shared";

/**
 * New-version detection (IMPLEMENTATION.md 9.1). When a "new document" upload is named very like
 * an existing document, the library asks "Is this a new version of …?". It never replaces on its
 * own: a match only ever leads to a question.
 */

/** Words that mark a copy or a revision of a document rather than a different document. */
const REVISION_WORDS = new Set([
  "v",
  "ver",
  "version",
  "rev",
  "revision",
  "revised",
  "final",
  "draft",
  "copy",
  "updated",
  "update",
  "latest",
  "new",
  "old",
  "amended",
  "signed",
  "clean",
  "redline",
  "edited",
]);

/** A version or copy marker: "2", "v2", "r3", "rev4". Dates split into such numbers too. */
const NUMBER_MARKER = /^(?:v|r|rev)?\d+$/;

/** Anything that is not a letter or a digit, in any script. */
const SEPARATORS = /[^\p{L}\p{N}]+/u;
/** Accents left over once a name is decomposed (NFKD), so "Résumé" and "Resume" match. */
const COMBINING_MARKS = /\p{M}+/gu;

/** Keys shorter than this match too much ("a", "cv") to be worth a question. */
const MIN_KEY_LENGTH = 3;

/** Similarity at or above which the library asks. */
export const MATCH_THRESHOLD = 0.85;

/**
 * The part of a name that identifies the document: extension, accents, case, punctuation,
 * revision words and version numbers removed. "Supplier_Agreement v2 (final).pdf" and
 * "Supplier Agreement" both give "supplier agreement".
 */
export function nameKey(name: string): string {
  return name
    .trim()
    .replace(/\.pdf$/i, "")
    .normalize("NFKD")
    .replace(COMBINING_MARKS, "")
    .toLowerCase()
    .split(SEPARATORS)
    .filter((word) => word.length > 0 && !REVISION_WORDS.has(word) && !NUMBER_MARKER.test(word))
    .join(" ");
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
    }
    previous = current;
  }
  return previous[b.length];
}

/**
 * 1 for the same key, 0 for nothing in common. Every word of a two-word-or-longer name found in
 * a name with at most one extra word counts as 0.9 ("supplier agreement" in "acme supplier
 * agreement"); otherwise the edit distance decides.
 */
export function keySimilarity(a: string, b: string): number {
  if (a.length < MIN_KEY_LENGTH || b.length < MIN_KEY_LENGTH) return 0;
  if (a === b) return 1;
  const wordsA = a.split(" ");
  const wordsB = b.split(" ");
  const [shorter, longer] = wordsA.length <= wordsB.length ? [wordsA, wordsB] : [wordsB, wordsA];
  if (
    shorter.length >= 2 &&
    longer.length - shorter.length <= 1 &&
    shorter.every((word) => longer.includes(word))
  ) {
    return 0.9;
  }
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length);
}

export interface VersionMatch {
  document: DocumentSummary;
  score: number;
}

/**
 * The existing document whose title or file name is closest to `fileName`, when it is close
 * enough to ask about. Samples are left out: they cannot be replaced.
 */
export function findVersionMatch(
  fileName: string,
  documents: readonly DocumentSummary[],
): VersionMatch | null {
  const key = nameKey(fileName);
  if (key.length < MIN_KEY_LENGTH) return null;

  let best: VersionMatch | null = null;
  for (const document of documents) {
    if (document.isSample || document.status !== "active") continue;
    const names = [
      document.title,
      document.activeVersion?.fileName,
      document.pendingVersion?.fileName,
    ];
    let score = 0;
    for (const name of names) {
      if (name) score = Math.max(score, keySimilarity(key, nameKey(name)));
    }
    if (score >= MATCH_THRESHOLD && (!best || score > best.score)) best = { document, score };
  }
  return best;
}
