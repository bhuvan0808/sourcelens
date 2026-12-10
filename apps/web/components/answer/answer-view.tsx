"use client";

import type { Answer } from "@sourcelens/shared";

import { AnswerNotices } from "@/components/answer/answer-notices";
import { AnswerText, shownSegments } from "@/components/answer/answer-text";
import { provenanceText, staleSummary } from "@/components/answer/copy";
import { type AnswerRunRecord, RecordLine } from "@/components/answer/record-line";
import { SourceList } from "@/components/answer/source-list";
import { StatusLine } from "@/components/common/status-line";
import { Button } from "@/components/ui/button";
import type { JumpTarget } from "@/lib/jump";

/**
 * A verified answer (IMPLEMENTATION.md 14.3 "Answer", DESIGN.md section 5): the text with its
 * numerals, any notices, the numbered sources with their quotes, the record line and the
 * provenance line naming the models that wrote and checked it.
 */
export function AnswerView({
  answer,
  run,
  activeJumpKey,
  onJump,
  onAskAgain,
}: {
  answer: Answer;
  /** What this browser saw while the answer was written, when it did. */
  run: AnswerRunRecord | null;
  activeJumpKey: string | null;
  onJump: (target: JumpTarget) => void;
  /** Asks the same question again, for an answer whose sources have changed. */
  onAskAgain: () => void;
}) {
  const staleCount = answer.citations.filter((citation) => citation.stale).length;
  const hasText = shownSegments(answer).some((segment) => segment.text.trim().length > 0);

  return (
    <div className="flex flex-col gap-6">
      {hasText ? (
        <AnswerText answer={answer} activeJumpKey={activeJumpKey} onJump={onJump} />
      ) : (
        <StatusLine tone="caution">No statement in this answer could be shown.</StatusLine>
      )}

      <AnswerNotices notices={answer.notices} />

      {staleCount > 0 ? (
        <div className="flex max-w-measure flex-wrap items-center gap-x-3 gap-y-1">
          <StatusLine tone="caution">{staleSummary(staleCount)}</StatusLine>
          <Button variant="link" size="xs" onClick={onAskAgain}>
            Ask again
          </Button>
        </div>
      ) : null}

      <SourceList answer={answer} activeJumpKey={activeJumpKey} onJump={onJump} />

      <div className="flex max-w-measure flex-col gap-1.5">
        <RecordLine answer={answer} run={run} />
        <p className="type-meta wrap-break-word text-muted-foreground">
          {provenanceText(answer.provenance)}
        </p>
      </div>
    </div>
  );
}
