// Abstention payloads (docs/DECISIONS.md 5.6 and 5.9). `not_verified`: passages were found but no
// independent judge could check an answer, so none is shown; verification is never weakened to
// produce one (invariant 10). The closest passages are shown instead, from database text.
import { highlight } from "./highlight.js";
import type { EvidencePassage } from "./types.js";

export const NOT_VERIFIED_MESSAGE =
  "I found passages but could not check an answer right now. Try again in a minute.";

const EXCERPT_CHARS = 300;

export interface ClosestPassageOut {
  documentId: string;
  versionId: string;
  documentTitle: string;
  page: number;
  excerpt: string;
  rects: Array<{ page: number; x: number; y: number; w: number; h: number }>;
}

/** The first passages in rank order, as excerpts of at most 300 characters with rectangles. */
export function closestPassages(
  passages: readonly EvidencePassage[],
  max = 3,
): ClosestPassageOut[] {
  return passages.slice(0, max).map((p) => {
    let end = Math.min(p.content.length, EXCERPT_CHARS);
    if (end < p.content.length) {
      const space = p.content.lastIndexOf(" ", end);
      if (space > EXCERPT_CHARS / 2) end = space;
    }
    const { page, rects } = highlight(p, 0, end);
    return {
      documentId: p.documentId,
      versionId: p.versionId,
      documentTitle: p.documentTitle,
      page,
      excerpt: p.content.slice(0, end),
      rects,
    };
  });
}

/** The `not_verified` abstention (5.9): no unverified sentence, the closest passages instead. */
export function notVerified(passages: readonly EvidencePassage[]): {
  reason: "not_verified";
  message: string;
  closest: ClosestPassageOut[];
} {
  return {
    reason: "not_verified",
    message: NOT_VERIFIED_MESSAGE,
    closest: closestPassages(passages),
  };
}
