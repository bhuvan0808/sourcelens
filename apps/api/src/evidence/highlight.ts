// Highlight rectangles and citations (docs/DECISIONS.md 5.7). Titles, pages and quotes come from
// the passages read from the database, never from model output (invariant 7).
import { rectsForRange } from "../ingest/rects.js";
import type { LayoutEntry } from "../ingest/types.js";
import type { CheckedSentence, EvidenceCitation, EvidencePassage, UnitSet } from "./types.js";

/** Rectangles covering [start, end) of a passage, and the page of the first one. */
export function highlight(
  passage: EvidencePassage,
  start: number,
  end: number,
): { page: number; rects: EvidenceCitation["rects"] } {
  const rects = rectsForRange(passage.layout as LayoutEntry[], start, end);
  return { page: rects[0]?.page ?? passage.pageNo, rects };
}

/** The citation for a kept sentence, numbered `n`, resolved from database text. */
export function citationFor(n: number, s: CheckedSentence, set: UnitSet): EvidenceCitation | null {
  const p = set.passages[s.passage];
  if (!p) return null;
  const { start, end, matchKind } = s.match;
  const { page, rects } = highlight(p, start, end);
  return {
    n,
    documentId: p.documentId,
    versionId: p.versionId,
    versionNo: p.versionNo,
    documentTitle: p.documentTitle,
    chunkId: p.chunkId,
    page,
    quote: p.content.slice(start, end),
    start,
    end,
    matchKind,
    rects,
  };
}

/**
 * Citations for kept sentences, one per distinct span, numbered from 1, and each sentence's
 * citation numbers: the matched span first, then each other cited unit it does not cover (as a
 * whole-unit citation). A sentence always has at least one citation (no citation, no sentence).
 */
export function citationsFor(
  sentences: readonly CheckedSentence[],
  set: UnitSet,
): { citations: EvidenceCitation[]; segments: Array<{ text: string; citations: number[] }> } {
  const citations: EvidenceCitation[] = [];
  const byKey = new Map<string, number>();
  const segments: Array<{ text: string; citations: number[] }> = [];
  const numberFor = (s: CheckedSentence): number | null => {
    const key = `${set.passages[s.passage]?.chunkId}:${s.match.start}:${s.match.end}`;
    const known = byKey.get(key);
    if (known !== undefined) return known;
    const c = citationFor(citations.length + 1, s, set);
    if (!c) return null;
    citations.push(c);
    byKey.set(key, c.n);
    return c.n;
  };
  for (const s of sentences) {
    const first = numberFor(s);
    if (first === null) continue;
    const ns = [first];
    for (const id of s.cite) {
      const e = set.idMap.get(id);
      if (!e) continue;
      const covered = e.passage === s.passage && e.start < s.match.end && e.end > s.match.start;
      if (covered) continue;
      const n = numberFor({
        ...s,
        passage: e.passage,
        match: { start: e.start, end: e.end, matchKind: "unit" },
      });
      if (n !== null && !ns.includes(n)) ns.push(n);
    }
    segments.push({ text: s.text, citations: ns });
  }
  return { citations, segments };
}
