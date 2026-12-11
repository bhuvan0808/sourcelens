"use client";

import type { Abstention, ClosestPassage } from "@sourcelens/shared";
import { cn } from "cn";
import { TriangleAlertIcon } from "lucide-react";

import { closestJumpKey, closestTarget } from "@/components/answer/citation-numeral";
import { abstentionCopy } from "@/components/answer/copy";
import { HIT_AREA_ROW } from "@/components/answer/hit-area";
import { Button } from "@/components/ui/button";
import type { JumpTarget } from "@/lib/jump";

/** At most this many closest passages are shown (IMPLEMENTATION.md 8.5). */
const MAX_CLOSEST = 3;

/**
 * No answer was shown (IMPLEMENTATION.md 8.5 and 14.3 "Not found"; DESIGN.md section 8): a
 * neutral card with an icon, what happened in plain words, and up to three closest passages
 * labelled as not an answer, each opening its page in the reader. Tools use it too.
 */
export function AbstentionView({
  abstention,
  activeJumpKey,
  onJump,
  onAskAgain,
  againLabel = "Ask again",
}: {
  /** An answer's abstention, or a tool's with a "tool-" + run id as its messageId. */
  abstention: Pick<Abstention, "messageId" | "reason" | "closest">;
  activeJumpKey: string | null;
  onJump: (target: JumpTarget) => void;
  onAskAgain: () => void;
  /** The button's words: "Ask again" for a question, "Try again" for a tool. */
  againLabel?: string;
}) {
  const copy = abstentionCopy(abstention.reason);
  const closest = abstention.closest.slice(0, MAX_CLOSEST);

  return (
    <div className="max-w-measure rounded-2xl border border-status-border bg-status-warning-soft p-4">
      <p className="flex items-start gap-2 type-ui font-medium text-foreground">
        <TriangleAlertIcon
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-status-warning"
        />
        {copy.title}
      </p>
      <p className="mt-1 type-ui text-foreground-soft">{copy.message}</p>
      {copy.askAgain ? (
        <Button variant="outline" size="sm" className="mt-3" onClick={onAskAgain}>
          {againLabel}
        </Button>
      ) : null}

      {closest.length > 0 ? (
        <div className="mt-5">
          <h4 className="type-label text-muted-foreground">Closest passages, not an answer</h4>
          <ol className="mt-2 flex flex-col">
            {closest.map((passage, index) => {
              const key = closestJumpKey(abstention.messageId, index);
              return (
                <ClosestItem
                  key={key}
                  passage={passage}
                  position={index + 1}
                  active={activeJumpKey === key}
                  onJump={() => onJump(closestTarget(abstention.messageId, passage, index))}
                />
              );
            })}
          </ol>
        </div>
      ) : null}
    </div>
  );
}

function ClosestItem({
  passage,
  position,
  active,
  onJump,
}: {
  passage: ClosestPassage;
  position: number;
  active: boolean;
  onJump: () => void;
}) {
  return (
    <li
      data-active={active ? "" : undefined}
      className="rounded-lg border-t border-border px-2 py-3 first:border-t-0 data-active:bg-primary-soft"
    >
      <button
        type="button"
        aria-current={active ? "true" : undefined}
        aria-label={`Closest passage ${position}: ${passage.documentTitle}, page ${passage.page}`}
        onClick={onJump}
        className={cn(
          "max-w-full cursor-pointer text-left type-meta wrap-break-word text-primary underline decoration-1 underline-offset-3 hover:decoration-2",
          HIT_AREA_ROW,
        )}
      >
        {`${passage.documentTitle} · p. ${passage.page}`}
      </button>
      <p className="mt-1 line-clamp-4 type-ui-sm wrap-break-word text-foreground">
        {passage.excerpt}
      </p>
    </li>
  );
}
