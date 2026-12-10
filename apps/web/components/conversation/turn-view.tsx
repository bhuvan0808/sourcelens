"use client";

import { type Abstention, type Answer, PAUSED_SUFFIX, type PausedReason } from "@sourcelens/shared";
import { CircleSlashIcon, ShieldAlertIcon } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { type ReactNode, useId } from "react";

import { AbstentionView } from "@/components/answer/abstention-view";
import { AnswerView } from "@/components/answer/answer-view";
import { ProgressTrace } from "@/components/answer/progress-trace";
import type { AnswerRunRecord } from "@/components/answer/record-line";
import type { StepLine } from "@/components/answer/steps";
import { ErrorState } from "@/components/common/error-state";
import { Button } from "@/components/ui/button";
import { pausedReasonText } from "@/lib/api/errors";
import type { JumpTarget } from "@/lib/jump";
import { DURATION, EASE } from "@/lib/motion";

/** What a turn shows under its question. */
export type TurnBody =
  | { kind: "running"; steps: readonly StepLine[] }
  | { kind: "answer"; answer: Answer; run: AnswerRunRecord | null }
  | { kind: "abstention"; abstention: Abstention }
  | { kind: "error"; error: unknown }
  | { kind: "consent"; pausedReason: PausedReason | null }
  | { kind: "stopped" }
  | { kind: "unanswered" };

/**
 * One question and what came of it: the question in a soft bubble on the right, the answer on
 * the left with its citation numerals, sources, verification and provenance lines. Below the
 * question, the live progress trace, which the result replaces when it arrives.
 */
export function TurnView({
  question,
  body,
  animateResult,
  paused,
  activeJumpKey,
  onJump,
  onAskAgain,
  onReviewConsent,
}: {
  question: string;
  body: TurnBody;
  /** Fade the result in: it replaced the trace just now, in front of the reader. */
  animateResult: boolean;
  /** The tab is hidden: stop the trace's shimmer. */
  paused: boolean;
  activeJumpKey: string | null;
  onJump: (target: JumpTarget) => void;
  onAskAgain: () => void;
  onReviewConsent: (pausedReason: PausedReason | null) => void;
}) {
  const headingId = useId();
  // IMPLEMENTATION.md 14.2: nothing moves at all for people who ask for reduced motion.
  const reduceMotion = useReducedMotion() === true;
  const fade = animateResult && !reduceMotion;

  return (
    <article aria-labelledby={headingId} className="flex flex-col gap-4">
      <h3 id={headingId} className="flex justify-end">
        <span className="sr-only">You asked: </span>
        <span className="max-w-[85%] rounded-2xl rounded-br-md bg-primary-soft px-4 py-2.5 type-ui font-medium whitespace-pre-wrap wrap-break-word text-foreground">
          {question}
        </span>
      </h3>
      {body.kind === "running" ? (
        <ProgressTrace lines={body.steps} paused={paused} />
      ) : (
        <motion.div
          initial={fade ? { opacity: 0 } : false}
          animate={{ opacity: 1 }}
          transition={{ duration: DURATION.small, ease: EASE }}
        >
          <TurnResult
            body={body}
            activeJumpKey={activeJumpKey}
            onJump={onJump}
            onAskAgain={onAskAgain}
            onReviewConsent={onReviewConsent}
          />
        </motion.div>
      )}
    </article>
  );
}

function TurnResult({
  body,
  activeJumpKey,
  onJump,
  onAskAgain,
  onReviewConsent,
}: {
  body: Exclude<TurnBody, { kind: "running" }>;
  activeJumpKey: string | null;
  onJump: (target: JumpTarget) => void;
  onAskAgain: () => void;
  onReviewConsent: (pausedReason: PausedReason | null) => void;
}) {
  switch (body.kind) {
    case "answer":
      return (
        <AnswerView
          answer={body.answer}
          run={body.run}
          activeJumpKey={activeJumpKey}
          onJump={onJump}
          onAskAgain={onAskAgain}
        />
      );
    case "abstention":
      return (
        <AbstentionView
          abstention={body.abstention}
          activeJumpKey={activeJumpKey}
          onJump={onJump}
          onAskAgain={onAskAgain}
        />
      );
    case "error":
      return <ErrorState error={body.error} onRetry={onAskAgain} className="max-w-measure" />;
    case "consent":
      return (
        <RuledNote
          tone="caution"
          icon={
            <ShieldAlertIcon
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-status-warning"
            />
          }
          title="Free providers need your permission"
          action={
            <Button variant="outline" size="sm" onClick={() => onReviewConsent(body.pausedReason)}>
              Review free providers
            </Button>
          }
        >
          {/* DECISIONS.md 3.7: "Not now" shows the paused message for the reason. */}
          {pausedReasonText(body.pausedReason)} This question was not sent to any AI provider. Free
          providers can answer instead if you allow them, but they may keep or review the text they
          receive. {PAUSED_SUFFIX}
        </RuledNote>
      );
    case "stopped":
      return (
        <RuledNote
          tone="neutral"
          icon={
            <CircleSlashIcon
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            />
          }
          title="Stopped"
          action={
            <Button variant="outline" size="sm" onClick={onAskAgain}>
              Ask again
            </Button>
          }
        >
          You stopped this question, so no answer was shown.
        </RuledNote>
      );
    default:
      return (
        <RuledNote
          tone="neutral"
          icon={
            <CircleSlashIcon
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            />
          }
          title="No saved answer"
          action={
            <Button variant="outline" size="sm" onClick={onAskAgain}>
              Ask again
            </Button>
          }
        >
          This question was stopped, or something went wrong before an answer could be checked.
        </RuledNote>
      );
  }
}

/** A block with a 2 px rule on the left: a title with an icon, one or two sentences, an action. */
function RuledNote({
  tone,
  icon,
  title,
  children,
  action,
}: {
  tone: "caution" | "neutral";
  icon: ReactNode;
  title: string;
  children: ReactNode;
  action: ReactNode;
}) {
  return (
    <div
      className={
        tone === "caution"
          ? "max-w-measure rounded-2xl border border-status-border bg-status-warning-soft p-4"
          : "max-w-measure rounded-2xl border border-border bg-card p-4"
      }
    >
      <p className="flex items-start gap-2 type-ui font-medium text-foreground">
        {icon}
        {title}
      </p>
      <p className="mt-1 type-ui text-muted-foreground">{children}</p>
      <div className="mt-3">{action}</div>
    </div>
  );
}
