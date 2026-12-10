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
export function citationTarget(messageId: string, citation: Citation, key?: string): JumpTarget {
  return {
    documentId: citation.documentId,
    versionId: citation.versionId,
    page: citation.page,
    rects: citation.rects,
    key: key ?? citationJumpKey(messageId, citation.n),
    quote: citation.quote,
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
    quote: passage.excerpt,
  };
}

/**
 * The citation numeral (BRAND.md, DESIGN.md section 11): a small coral chip with a night numeral
 * (never white on coral), raised like a superscript. It is a real button named "Source 2:
 * Supplier Agreement, page 14"; the pseudo-element widens the hit area to about 24 by 24 px
 * without moving the text. The pinned one gets a ring. A source that changed since the answer
 * was written cannot be jumped to: its numeral is a plain outlined chip and the Sources list
 * says why.
 */
export function CitationNumeral({
  citation,
  messageId,
  jumpKey,
  active,
  onJump,
}: {
  citation: Citation;
  messageId: string;
  /** Overrides messageId + ":" + n (brief citations use "brief:i:n"). */
  jumpKey?: string;
  active: boolean;
  onJump: (target: JumpTarget) => void;
}) {
  if (citation.stale) {
    return (
      <span className="mx-px inline-flex h-4 min-w-4 items-center justify-center rounded-full border border-border-strong px-1 align-super type-cite text-muted-foreground">
        <span aria-hidden="true">{citation.n}</span>
        <span className="sr-only">{`Source ${citation.n}, no longer current`}</span>
      </span>
    );
  }

  const key = jumpKey ?? citationJumpKey(messageId, citation.n);
  return (
    <button
      type="button"
      data-cite=""
      data-jump-key={key}
      data-active={active ? "" : undefined}
      aria-current={active ? "true" : undefined}
      aria-label={`Source ${citation.n}: ${citation.documentTitle}, page ${citation.page}`}
      onClick={() => onJump(citationTarget(messageId, citation, key))}
      className="relative mx-px inline-flex h-4 min-w-4 cursor-pointer items-center justify-center rounded-full bg-citation px-1 align-super type-cite text-citation-foreground transition-shadow after:absolute after:-inset-x-1.5 after:-inset-y-2 after:content-[''] hover:shadow-[0_0_0_2px_var(--ring)] data-active:shadow-[0_0_0_2px_var(--ring)]"
    >
      {citation.n}
    </button>
  );
}
