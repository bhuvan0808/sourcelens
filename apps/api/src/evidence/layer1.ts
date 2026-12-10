// Layer 1: mechanical checks (docs/DECISIONS.md 5.4). Per sentence, in order: format, IDs, quote,
// numbers. A failure drops the sentence and counts toward `removed`. Pure code; no model.
import { type Canon, canonSlice, toOriginal } from "./canon.js";
import { approxSearch } from "./fuzzy.js";
import { numberMultiset, numbersSupported } from "./numbers.js";
import type {
  CheckedSentence,
  DropReason,
  IdMapEntry,
  Layer1Options,
  Layer1Result,
  MatchResult,
  UnitSet,
  WriterSentence,
} from "./types.js";

export const MAX_TEXT_CHARS = 400;
export const MAX_KEPT_SENTENCES = 10;
const MIN_QUOTE = 15;
const MAX_QUOTE = 300;
const MIN_ELLIPSIS_PART = 10;
const MAX_ELLIPSIS_GAP = 200;

const BAD_FORMAT = [
  /\[\d+\]/u, // [n] markers
  /https?:\/\//iu,
  /www\./iu,
  /\bP\d+(?:\.\d+)?\b/u, // unit labels
  /!?\[[^\]]*\]\([^)]*\)/u, // Markdown links and images
  /<\/?[a-z][^>]*>/iu, // HTML tags
];

// Bidirectional marks, embeddings, overrides and isolates: they make a browser draw characters in
// another order than the one that was checked ("1.25" drawn as "52.1").
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/u;

/**
 * Format check: trimmed length 1 to 400, no markers, URLs, labels, links or HTML. The patterns
 * also run on the text as it reads on screen (NFKC, invisible characters removed), so a zero-width
 * character inside a URL or a marker does not get it past the check. Text with a bidirectional
 * control character is refused outright.
 */
export function formatOk(text: string): boolean {
  const t = text.trim();
  if (t.length < 1 || t.length > MAX_TEXT_CHARS) return false;
  if (BIDI_CONTROLS.test(t)) return false;
  const visible = t.normalize("NFKC").replace(/\p{Cf}/gu, "");
  return !BAD_FORMAT.some((re) => re.test(t) || re.test(visible));
}

/** Deduplicated IDs, or null unless there are 1 to 3 and all are in the map. */
export function checkIds(cite: readonly string[], set: UnitSet): string[] | null {
  const ids = [...new Set(cite.map((c) => c.trim()))];
  if (ids.length < 1 || ids.length > 3) return null;
  return ids.every((id) => set.idMap.has(id)) ? ids : null;
}

interface Scope {
  passage: number;
  canon: Canon;
}

/** Search scopes: each cited unit, then the span from the first to the last cited unit per chunk. */
function scopesFor(ids: readonly string[], set: UnitSet): Scope[] {
  const entries = ids.map((id) => set.idMap.get(id)).filter((e): e is IdMapEntry => !!e);
  const scopes: Scope[] = [];
  for (const e of entries) {
    const p = set.passages[e.passage];
    if (p) scopes.push({ passage: e.passage, canon: canonSlice(p.content, e.start, e.end) });
  }
  const byPassage = new Map<number, { start: number; end: number; count: number }>();
  for (const e of entries) {
    const cur = byPassage.get(e.passage);
    if (!cur) byPassage.set(e.passage, { start: e.start, end: e.end, count: 1 });
    else {
      cur.start = Math.min(cur.start, e.start);
      cur.end = Math.max(cur.end, e.end);
      cur.count++;
    }
  }
  for (const [passage, span] of byPassage) {
    const p = set.passages[passage];
    if (p && span.count > 1)
      scopes.push({ passage, canon: canonSlice(p.content, span.start, span.end) });
  }
  return scopes;
}

const ALNUM = /[\p{L}\p{N}]/u;

/** Whether [a, b) of `s` starts and ends on word boundaries ("5 days" is not inside "15 days"). */
function onWordBoundaries(s: string, a: number, b: number): boolean {
  const startOk = a === 0 || !ALNUM.test(s[a] ?? "") || !ALNUM.test(s[a - 1] ?? "");
  const endOk = b >= s.length || !ALNUM.test(s[b - 1] ?? "") || !ALNUM.test(s[b] ?? "");
  return startOk && endOk;
}

function exactIn(hay: string, needle: string, from = 0): number {
  let at = hay.indexOf(needle, from);
  while (at >= 0) {
    if (onWordBoundaries(hay, at, at + needle.length)) return at;
    at = hay.indexOf(needle, at + 1);
  }
  return -1;
}

function ellipsisIn(hay: string, parts: readonly string[]): [number, number] | null {
  const first = parts[0];
  if (first === undefined) return null;
  let at = exactIn(hay, first);
  while (at >= 0) {
    let end = at + first.length;
    let ok = true;
    for (const part of parts.slice(1)) {
      const next = exactIn(hay, part, end);
      if (next < 0 || next - end > MAX_ELLIPSIS_GAP) {
        ok = false;
        break;
      }
      end = next + part.length;
    }
    if (ok) return [at, end];
    at = exactIn(hay, first, at + 1);
  }
  return null;
}

function wordCount(s: string): number {
  return s.split(" ").filter((w) => ALNUM.test(w)).length;
}

/** Canonical quote if it is long enough to search for (15 to 300 characters, 3 words), else null. */
export function usableQuote(quote: string): string | null {
  const q = canonSlice(quote, 0, quote.length).s;
  if (q.length < MIN_QUOTE || q.length > MAX_QUOTE || wordCount(q) < 3) return null;
  return q;
}

/**
 * The quote cascade over the cited units: exact, then ellipsis, then fuzzy with the number lock.
 * Returns the matched span in the passage's `content` offsets, or null when nothing matches.
 */
export function matchQuote(
  quote: string,
  ids: readonly string[],
  set: UnitSet,
): { match: MatchResult; passage: number } | null {
  const q = usableQuote(quote);
  if (q === null) return null;
  const scopes = scopesFor(ids, set);
  const found = (sc: Scope, a: number, b: number, kind: "exact" | "fuzzy") => ({
    match: { ...toOriginal(sc.canon, a, b), matchKind: kind },
    passage: sc.passage,
  });

  for (const sc of scopes) {
    const at = exactIn(sc.canon.s, q);
    if (at >= 0) return found(sc, at, at + q.length, "exact");
  }

  if (q.includes("...")) {
    const parts = q
      .split("...")
      .map((p) => p.trim())
      .filter((p) => p.length >= MIN_ELLIPSIS_PART);
    if (parts.length > 0) {
      for (const sc of scopes) {
        const span = ellipsisIn(sc.canon.s, parts);
        if (span) return found(sc, span[0], span[1], "exact");
      }
    }
  }

  const maxErr = Math.min(20, Math.floor(0.1 * q.length));
  const lock = numberMultiset(q);
  let best: { sc: Scope; start: number; end: number; errors: number } | null = null;
  for (const sc of scopes) {
    const m = approxSearch(sc.canon.s, q, maxErr);
    if (!m || m.end <= m.start) continue;
    if (numberMultiset(sc.canon.s.slice(m.start, m.end)) !== lock) continue;
    if (!best || m.errors < best.errors) best = { sc, ...m };
  }
  return best ? found(best.sc, best.start, best.end, "fuzzy") : null;
}

/** The whole first cited unit, for paid writers whose quote is missing or unmatched. */
function unitMatch(id: string, set: UnitSet): { match: MatchResult; passage: number } | null {
  const e = set.idMap.get(id);
  return e
    ? { match: { start: e.start, end: e.end, matchKind: "unit" }, passage: e.passage }
    : null;
}

/** Numeric guard: every number of `text` appears in the cited units or their chunks' headings. */
export function numbersOk(text: string, ids: readonly string[], set: UnitSet): boolean {
  const cited: string[] = [];
  const passages = new Set<number>();
  for (const id of ids) {
    const e = set.idMap.get(id);
    const p = e ? set.passages[e.passage] : undefined;
    if (!e || !p) continue;
    cited.push(p.content.slice(e.start, e.end));
    passages.add(e.passage);
  }
  for (const i of passages) cited.push(...(set.passages[i]?.headingPath ?? []));
  return numbersSupported(text, cited);
}

/** One sentence through Layer 1: the kept sentence or the reason it was dropped. */
export function checkSentence(
  s: WriterSentence,
  set: UnitSet,
  opts: Layer1Options,
): CheckedSentence | DropReason {
  if (!formatOk(s.text)) return "format";
  const ids = checkIds(s.cite, set);
  if (!ids) return "bad_citation";
  const first = ids[0] as string;
  const matched = s.quote.trim() === "" ? null : matchQuote(s.quote, ids, set);
  const resolved = matched ?? (opts.strictQuotes ? null : unitMatch(first, set));
  if (!resolved) return "quote_unmatched";
  const text = s.text.trim();
  if (!numbersOk(text, ids, set)) return "number_mismatch";
  return { text, cite: ids, match: resolved.match, passage: resolved.passage };
}

/** Layer 1 over a writer's sentences. At most 10 are kept; extras count as removed. */
export function runLayer1(
  sentences: readonly WriterSentence[],
  set: UnitSet,
  opts: Layer1Options,
): Layer1Result {
  const kept: CheckedSentence[] = [];
  const reasons: Partial<Record<DropReason, number>> = {};
  let removed = 0;
  for (const s of sentences) {
    const r = checkSentence(s, set, opts);
    if (typeof r === "string") {
      reasons[r] = (reasons[r] ?? 0) + 1;
      removed++;
    } else if (kept.length >= MAX_KEPT_SENTENCES) {
      removed++;
    } else kept.push(r);
  }
  return { kept, removed, reasons };
}
