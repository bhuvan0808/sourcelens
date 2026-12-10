import type { Turn } from "@sourcelens/shared";

import type { LiveRun } from "@/components/conversation/run-store";

/**
 * Whether the panel showing `conversationId` should show this run: in its own conversation, or
 * still in the view where it was asked until the panel has moved to the run's new conversation.
 */
export function runIsVisible(run: LiveRun, conversationId: string | null): boolean {
  if (run.conversationId !== null && conversationId === run.conversationId) return true;
  return !run.detached && !run.acknowledged && conversationId === run.originConversationId;
}

/** The saved message the run produced, once its answer or abstention has arrived. */
export function runMessageId(run: LiveRun): string | null {
  return run.answer?.messageId ?? run.abstention?.messageId ?? null;
}

export type TurnItem =
  | { key: string; kind: "saved"; turn: Turn }
  | { key: string; kind: "live"; run: LiveRun };

/**
 * The turns to show, oldest first: the saved turns, then the live run until the saved
 * conversation contains what it produced. A saved turn keeps the React key of the live turn that
 * showed it, so the element (and any focus inside it) survives the hand-over. While a run is live
 * or has just failed, a failed copy of the same question saved after it started is shown by the
 * live turn instead, which says what went wrong.
 */
export function turnItems(
  saved: readonly Turn[],
  run: LiveRun | null,
  keyFor: (messageId: string) => string | undefined,
): TurnItem[] {
  const messageId = run ? runMessageId(run) : null;
  const settled = messageId !== null && saved.some((turn) => turn.id === messageId);

  let hidden: string | null = null;
  if (run && !settled && run.phase !== "answered" && run.phase !== "abstained") {
    hidden =
      saved
        .slice(run.baseCount)
        .find((turn) => turn.status === "failed" && turn.question === run.question)?.id ?? null;
  }

  const items: TurnItem[] = saved
    .filter((turn) => turn.id !== hidden)
    .map((turn) => ({ key: keyFor(turn.id) ?? turn.id, kind: "saved", turn }));
  if (run && !settled) items.push({ key: run.key, kind: "live", run });
  return items;
}
