// Units and labels (docs/DECISIONS.md 5.1). Built per writer attempt from the passages that fit
// the slot's evidence budget, in rank order.
import type { EvidencePassage, IdMapEntry, Unit, UnitSet } from "./types.js";

const MAX_UNIT_CHARS = 600;
const MIN_UNIT_CHARS = 20;
const ABBREVIATION =
  /(?:^|[\s(])(?:e\.g\.|i\.e\.|mr\.|mrs\.|dr\.|no\.|fig\.|p\.|pp\.|vs\.|etc\.|inc\.|ltd\.|co\.|u\.s\.|cf\.|approx\.)$/iu;

const sentences = new Intl.Segmenter("en", { granularity: "sentence" });

type Range = [number, number];

function trimRange(text: string, s: number, e: number): Range {
  let a = s;
  let b = e;
  while (a < b && /\s/u.test(text[a] ?? "")) a++;
  while (b > a && /\s/u.test(text[b - 1] ?? "")) b--;
  return [a, b];
}

/** Splits a range over 600 characters at the ";" or "," nearest its middle, recursively. */
function splitLong(text: string, [s, e]: Range): Range[] {
  if (e - s <= MAX_UNIT_CHARS) return [[s, e]];
  const middle = (s + e) / 2;
  let cut = -1;
  for (let k = s + 1; k < e - 1; k++) {
    const c = text[k];
    if ((c === ";" || c === ",") && (cut < 0 || Math.abs(k - middle) < Math.abs(cut - middle))) {
      cut = k;
    }
  }
  if (cut < 0) return [[s, e]];
  const left = trimRange(text, s, cut + 1);
  const right = trimRange(text, cut + 1, e);
  return [...splitLong(text, left), ...splitLong(text, right)].filter(([a, b]) => b > a);
}

/** Sentence ranges of a prose passage, merged and split per 5.1. */
export function proseUnitRanges(text: string): Range[] {
  const raw: Range[] = [];
  for (const seg of sentences.segment(text)) {
    const r = trimRange(text, seg.index, seg.index + seg.segment.length);
    if (r[1] > r[0]) raw.push(r);
  }
  const merged: Range[] = [];
  let pending: Range | null = null;
  for (const r of raw) {
    const cur: Range = pending ? [pending[0], r[1]] : r;
    const body = text.slice(cur[0], cur[1]);
    if (cur[1] - cur[0] < MIN_UNIT_CHARS || ABBREVIATION.test(body)) {
      pending = cur;
      continue;
    }
    merged.push(cur);
    pending = null;
  }
  if (pending) {
    const last = merged.pop();
    merged.push(last ? [last[0], pending[1]] : pending);
  }
  return merged.flatMap((r) => splitLong(text, r));
}

/** One range per non-empty line (one table row each). */
export function tableUnitRanges(text: string): Range[] {
  const out: Range[] = [];
  let s = 0;
  for (const line of text.split("\n")) {
    const r = trimRange(text, s, s + line.length);
    if (r[1] > r[0]) out.push(r);
    s += line.length + 1;
  }
  return out;
}

/** Units and the IdMap for the passages of one writer attempt, in rank order. */
export function buildUnits(passages: readonly EvidencePassage[]): UnitSet {
  const units: Unit[] = [];
  const idMap = new Map<string, IdMapEntry>();
  passages.forEach((p, i) => {
    const ranges =
      p.kind === "table_rows" ? tableUnitRanges(p.content) : proseUnitRanges(p.content);
    ranges.forEach(([start, end], j) => {
      const unit: Unit = {
        id: `P${i + 1}.${j + 1}`,
        passage: i,
        chunkId: p.chunkId,
        documentId: p.documentId,
        versionId: p.versionId,
        start,
        end,
        kind: p.kind === "table_rows" ? "row" : "sentence",
      };
      units.push(unit);
      idMap.set(unit.id, {
        chunkId: unit.chunkId,
        documentId: unit.documentId,
        versionId: unit.versionId,
        start,
        end,
        kind: unit.kind,
        passage: i,
      });
    });
  });
  return { passages, units, idMap };
}

/** Text of a unit, from the passage content (database text). */
export function unitText(set: UnitSet, id: string): string | null {
  const entry = set.idMap.get(id);
  const passage = entry ? set.passages[entry.passage] : undefined;
  return entry && passage ? passage.content.slice(entry.start, entry.end) : null;
}

/**
 * The passages that fit an evidence budget, in rank order. Tokens are estimated as characters
 * divided by `charsPerToken` (4, or 3.5 for Groq), counting the content and the context header.
 */
export function selectPassages<P extends EvidencePassage>(
  passages: readonly P[],
  budgetTokens: number,
  charsPerToken = 4,
): P[] {
  const out: P[] = [];
  let used = 0;
  for (const p of passages) {
    const cost = Math.ceil((p.content.length + p.context.length + 16) / charsPerToken);
    if (used + cost > budgetTokens) continue;
    out.push(p);
    used += cost;
  }
  return out;
}

/**
 * IDs for the level-0 writer schema enum, or null when there are more units than the slot's
 * `maxEnumIds` (128 paid, 64 free): the schema then uses plain strings (level 1).
 */
export function enumIds(set: UnitSet, maxEnumIds: number): string[] | null {
  if (set.units.length === 0 || set.units.length > maxEnumIds) return null;
  return set.units.map((u) => u.id);
}
