"use client";

import type { Answer, Citation, Segment } from "@sourcelens/shared";
import { Fragment } from "react";

import { answerBlocks, type BlockItem } from "@/components/answer/blocks";
import { CitationNumeral, citationJumpKey } from "@/components/answer/citation-numeral";
import { SafeMarkdown } from "@/components/answer/safe-markdown";
import type { JumpTarget } from "@/lib/jump";

/**
 * Statements that may be shown (CLAUDE.md invariant 7, "no citation, no sentence"): those with at
 * least one citation the answer resolves. The API already guarantees this (every segment is
 * `supported` and cites at least once); the check here keeps it true even if a payload were
 * inconsistent.
 */
export function shownSegments(answer: Pick<Answer, "segments" | "citations">): Segment[] {
  const numbers = new Set(answer.citations.map((citation) => citation.n));
  return answer.segments.filter((segment) => segment.citations.some((n) => numbers.has(n)));
}

/**
 * The coral mark under a sentence while one of its numerals is hovered, focused or pinned
 * (DESIGN.md section 5): coral as an underline on evidence, never as text colour.
 */
const SENTENCE_MARK =
  "decoration-coral decoration-2 underline-offset-[0.28em] [text-decoration-skip-ink:none] group-has-[[data-cite]:hover]/segment:underline group-has-[[data-cite]:focus-visible]/segment:underline group-has-[[data-cite][data-active]]/segment:underline";

/**
 * The answer in Newsreader at the reading measure: each statement through the allow-listed
 * Markdown renderer, followed by its citation numerals.
 */
export function AnswerText({
  answer,
  activeJumpKey,
  onJump,
}: {
  answer: Answer;
  activeJumpKey: string | null;
  onJump: (target: JumpTarget) => void;
}) {
  const byNumber = new Map<number, Citation>(
    answer.citations.map((citation) => [citation.n, citation]),
  );
  const blocks = answerBlocks(shownSegments(answer));

  const statement = (item: BlockItem) => {
    const citations = [...new Set(item.segment.citations)].flatMap((n) => {
      const citation = byNumber.get(n);
      return citation ? [citation] : [];
    });
    return (
      <span className="group/segment">
        <span className={SENTENCE_MARK}>
          <SafeMarkdown inline>{item.text}</SafeMarkdown>
        </span>
        {citations.map((citation) => (
          <CitationNumeral
            key={citation.n}
            citation={citation}
            messageId={answer.messageId}
            active={activeJumpKey === citationJumpKey(answer.messageId, citation.n)}
            onJump={onJump}
          />
        ))}
      </span>
    );
  };

  return (
    <div className="typeset-answer">
      {blocks.map((block) => {
        if (block.kind === "paragraph") {
          return (
            <p key={block.id}>
              {block.items.map((item, position) => (
                <Fragment key={item.index}>
                  {position > 0 ? " " : null}
                  {statement(item)}
                </Fragment>
              ))}
            </p>
          );
        }
        const items = block.items.map((item) => <li key={item.index}>{statement(item)}</li>);
        return block.ordered ? (
          <ol key={block.id} start={block.start === 1 ? undefined : block.start}>
            {items}
          </ol>
        ) : (
          <ul key={block.id}>{items}</ul>
        );
      })}
    </div>
  );
}
