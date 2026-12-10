"use client";

import type { Citation, ClosestPassage } from "@sourcelens/shared";

import type { JumpTarget } from "@/lib/jump";

/** The jump key of an answer citation (lib/jump.ts): messageId + ":" + n. */
export function citationJumpKey(messageId: string, n: number): string {
  return `${messageId}:${n}`;
}

/** The jump key of a closest passage (lib/jump.ts): messageId + ":closest:" + index. */
export function closestJumpKey(messageId: string, index: number): string {
  return `${messageId}:closest:${index}`;
}

/** Where a citation points. Every field comes from the API's resolved citation, never the model. */
export function citationTarget(messageId: string, citation: Citation): JumpTarget {
  return {
    documentId: citation.documentId,
    versionId: citation.versionId,
    page: citation.page,
    rects: citation.rects,
    key: citationJumpKey(messageId, citation.n),
  };
}

export function closestTarget(
  messageId: string,
  passage: ClosestPassage,
  index: number,
): JumpTarget {
  return {
    documentId: passage.documentId,
    versionId: passage.versionId,
    page: passage.page,
    rects: passage.rects,
    key: closestJumpKey(messageId, index),
  };
}

/**
 * DESIGN.md section 5, "Citation numeral": a superscript indigo numeral that is a real button,
 * named "Source 2: Supplier Agreement, page 14". The pseudo-element widens the hit area to about
 * 24 by 24 px without moving the text. A source that changed since the answer was written
 * cannot be jumped to: its numeral is plain ink and the Sources list says why.
 */
export function CitationNumeral({
  citation,
  messageId,
  active,
  onJump,
}: {
  citation: Citation;
  messageId: string;
  active: boolean;
  onJump: (target: JumpTarget) => void;
}) {
  if (citation.stale) {
    return (
      <span className="px-0.5 type-cite text-muted-foreground">
        <span aria-hidden="true">{citation.n}</span>
        <span className="sr-only">{`Source ${citation.n}, no longer current`}</span>
      </span>
    );
  }

  return (
    <button
      type="button"
      data-cite=""
      data-jump-key={citationJumpKey(messageId, citation.n)}
      data-active={active ? "" : undefined}
      aria-current={active ? "true" : undefined}
      aria-label={`Source ${citation.n}: ${citation.documentTitle}, page ${citation.page}`}
      onClick={() => onJump(citationTarget(messageId, citation))}
      className="relative inline-block cursor-pointer px-0.5 type-cite text-primary after:absolute after:-inset-x-1.5 after:-inset-y-2 after:content-[''] hover:bg-accent focus-visible:bg-accent data-active:bg-accent"
    >
      {citation.n}
    </button>
  );
}
