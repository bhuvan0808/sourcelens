"use client";

import type { Citation, CitedStatement } from "@sourcelens/shared";
import { Fragment } from "react";

import { CitationNumeral, citationJumpKey } from "@/components/answer/citation-numeral";
import type { JumpTarget } from "@/lib/jump";

/**
 * The coral mark under a sentence while one of its numerals is hovered, focused or pinned
 * (DESIGN.md section 11): coral as an underline on evidence, never as text colour.
 */
const SENTENCE_MARK =
  "decoration-citation decoration-2 underline-offset-[0.28em] [text-decoration-skip-ink:none] group-has-[[data-cite]:hover]/segment:underline group-has-[[data-cite]:focus-visible]/segment:underline group-has-[[data-cite][data-active]]/segment:underline";

export interface CitationProps {
  /** "tool-" + run id: the prefix of every jump key in this result (lib/jump.ts). */
  messageId: string;
  activeJumpKey: string | null;
  onJump: (target: JumpTarget) => void;
}

/** A statement's citations, each number once, in the order the statement gives them. */
function distinct(citations: readonly Citation[]): Citation[] {
  const seen = new Set<number>();
  return citations.filter((citation) => {
    if (seen.has(citation.n)) return false;
    seen.add(citation.n);
    return true;
  });
}

/**
 * One verified statement and its numerals. The text is rendered as plain text: no Markdown, no
 * links, no images, no HTML (invariant 18). The numerals open the cited lines in the reader;
 * titles and pages behind them are the API's resolved citations (invariant 7).
 */
export function CitedSentence({
  statement,
  messageId,
  activeJumpKey,
  onJump,
}: CitationProps & { statement: CitedStatement }) {
  return (
    <span className="group/segment">
      <span className={SENTENCE_MARK}>{statement.text.trim()}</span>
      {distinct(statement.citations).map((citation) => (
        <CitationNumeral
          key={citation.n}
          citation={citation}
          messageId={messageId}
          active={activeJumpKey === citationJumpKey(messageId, citation.n)}
          onJump={onJump}
        />
      ))}
    </span>
  );
}

/** Statements run together as one paragraph. */
export function CitedParagraph({
  statements,
  className,
  ...props
}: CitationProps & { statements: readonly CitedStatement[]; className?: string }) {
  return (
    <p className={className}>
      {statements.map((statement, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a tool result is fixed once shown and never reordered.
        <Fragment key={index}>
          {index > 0 ? " " : null}
          <CitedSentence statement={statement} {...props} />
        </Fragment>
      ))}
    </p>
  );
}
