import type {
  ErrorCode,
  ToolAbstention,
  ToolEvent,
  ToolKind,
  ToolOutput,
  ToolResult,
} from "@sourcelens/shared";

import {
  applyStep,
  EMPTY_STEPS,
  finishSteps,
  type StepLine,
  type StepState,
} from "@/components/answer/steps";

/**
 * The state of one tool run in this browser (packages/shared tools.ts). Pure: no fetch, no React,
 * so it is unit-tested on its own. Nothing here is saved anywhere; it lives in memory until the
 * person leaves the workspace or regenerates.
 */

/** An `error` event from the stream: the server's own verdict, not a lost connection. */
export interface StreamFailure {
  source: "stream";
  code: ErrorCode;
  message: string;
  retryable: boolean;
}

export type ToolRunState =
  | { phase: "running"; runId: string | null; steps: StepState }
  | {
      phase: "done";
      runId: string;
      result: ToolResult;
      steps: readonly StepLine[];
      timingsMs: Readonly<Record<string, number>> | null;
    }
  | { phase: "abstained"; runId: string; abstention: ToolAbstention; steps: readonly StepLine[] }
  /** `error` is a StreamFailure or whatever the request threw (an ApiError, a network error). */
  | { phase: "failed"; error: StreamFailure | unknown }
  | { phase: "stopped" };

export const RUNNING: ToolRunState = { phase: "running", runId: null, steps: EMPTY_STEPS };

/** A run id for results whose stream never named one (only possible if the server skipped it). */
const UNNAMED_RUN = "unnamed";

/** Whether the run has reached its result, abstention or failure. */
export function isSettled(state: ToolRunState): boolean {
  return state.phase !== "running";
}

/**
 * Folds one stream event into the run. Only what the server reported appears: steps with their
 * real counts, then exactly one of result, abstention or error. Events after the run settled are
 * ignored, except `done`, whose timings are kept with a result.
 */
export function applyToolEvent(state: ToolRunState, event: ToolEvent): ToolRunState {
  if (event.type === "done") {
    if (state.phase === "done") return { ...state, timingsMs: event.timingsMs };
    if (state.phase === "running") {
      // The stream ended without a result: say so instead of waiting forever.
      return {
        phase: "failed",
        error: {
          source: "stream",
          code: "internal",
          message: "The run ended without a result.",
          retryable: true,
        } satisfies StreamFailure,
      };
    }
    return state;
  }
  if (state.phase !== "running") return state;

  switch (event.type) {
    case "tool.started":
      return { ...state, runId: event.runId };
    case "step":
      return { ...state, steps: applyStep(state.steps, event) };
    case "tool.result":
      return {
        phase: "done",
        runId: state.runId ?? UNNAMED_RUN,
        result: event.result,
        steps: finishSteps(state.steps),
        timingsMs: null,
      };
    case "abstain":
      return {
        phase: "abstained",
        runId: state.runId ?? UNNAMED_RUN,
        abstention: event.abstention,
        steps: finishSteps(state.steps),
      };
    case "error":
      return {
        phase: "failed",
        error: {
          source: "stream",
          code: event.code,
          message: event.message,
          retryable: event.retryable,
        } satisfies StreamFailure,
      };
  }
}

export function isStreamFailure(error: unknown): error is StreamFailure {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { source?: unknown }).source === "stream" &&
    typeof (error as { code?: unknown }).code === "string"
  );
}

/** The key under which a run's result is kept: one per tool and per version (or scope). */
export function toolRunKey(kind: ToolKind, scopeKey: string): string {
  return `${kind}:${scopeKey}`;
}

/** The jump-key prefix of a result's citations (lib/jump.ts): "tool-" + run id. */
export function toolMessageId(runId: string): string {
  return `tool-${runId}`;
}

/** How many statements a result shows, for the screen-reader announcement. */
export function statementCount(output: ToolOutput): number {
  switch (output.kind) {
    case "summary":
    case "research":
      return output.sections.reduce((sum, section) => sum + section.statements.length, 0);
    case "flashcards":
      return output.cards.reduce((sum, card) => sum + card.back.length, 0);
    case "slides":
      return output.slides.reduce((sum, slide) => sum + slide.bullets.length, 0);
    case "writer":
      return output.paragraphs.reduce((sum, paragraph) => sum + paragraph.length, 0);
  }
}
