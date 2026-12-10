"use client";

import type { Answer } from "@sourcelens/shared";
import { CircleCheckIcon } from "lucide-react";

import { shownSegments } from "@/components/answer/answer-text";
import { StepList } from "@/components/answer/progress-trace";
import {
  answerRecord,
  recordSentence,
  recordText,
  runDurationMs,
} from "@/components/answer/record";
import type { StepLine } from "@/components/answer/steps";
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
} from "@/components/ui/trace";

/** What this browser saw while the answer was being written: its steps and the `done` timings. */
export interface AnswerRunRecord {
  steps: readonly StepLine[];
  timingsMs: Readonly<Record<string, number>> | null;
}

/**
 * DESIGN.md section 5, "Answer", item 4: one muted `meta` line with a check icon,
 * "5 statements checked against 4 passages · 0 removed · 8.2 s". When this browser watched the
 * run, the line opens the step trace. A saved answer opened later has no steps or time to show,
 * so its line states only what the answer itself records.
 */
export function RecordLine({ answer, run }: { answer: Answer; run: AnswerRunRecord | null }) {
  const record = answerRecord({ ...answer, segments: shownSegments(answer) });
  const durationMs = run?.timingsMs ? runDurationMs(run.timingsMs) : null;
  const text = recordText(record, durationMs);
  const sentence = recordSentence(record, durationMs);
  const icon = (
    <CircleCheckIcon aria-hidden="true" className="mt-px size-3.5 shrink-0 text-verified" />
  );

  if (!run || run.steps.length === 0) {
    return (
      <p className="flex items-start gap-1.5 type-meta text-muted-foreground">
        {icon}
        <span aria-hidden="true">{text}</span>
        <span className="sr-only">{sentence}</span>
      </p>
    );
  }

  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger className="items-start gap-1.5 type-meta">
        {icon}
        <span aria-hidden="true">{text}</span>
        <span className="sr-only">{`Steps: ${sentence}`}</span>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent>
        <StepList lines={run.steps} timingsMs={run.timingsMs} />
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}
