import type { ToolEvent } from "@sourcelens/shared";
import { describe, expect, it } from "vitest";

import { resultOf, SUMMARY_OUTPUT } from "@/components/tools/fixtures";
import {
  applyToolEvent,
  isSettled,
  isStreamFailure,
  RUNNING,
  statementCount,
  type ToolRunState,
  toolMessageId,
  toolRunKey,
} from "@/components/tools/tool-run";

const RUN_ID = "0b7c3a52-9d0e-4f7a-8b1c-2d3e4f5a6b7c";

function fold(events: ToolEvent[], start: ToolRunState = RUNNING): ToolRunState {
  return events.reduce(applyToolEvent, start);
}

describe("applyToolEvent", () => {
  it("records the run id and the steps the server reported", () => {
    const state = fold([
      { type: "tool.started", runId: RUN_ID, kind: "summary", scope: { documentIds: [] } },
      { type: "step", key: "read", status: "started", counts: { passages: 12 } },
      { type: "step", key: "read", status: "done" },
      { type: "step", key: "write", status: "started" },
    ]);
    expect(state.phase).toBe("running");
    if (state.phase !== "running") return;
    expect(state.runId).toBe(RUN_ID);
    expect(state.steps.lines.map((line) => [line.key, line.status])).toEqual([
      ["read", "done"],
      ["write", "running"],
    ]);
    expect(state.steps.lines[0].counts.passages).toBe(12);
  });

  it("settles on the result, finishes the steps and keeps the timings from done", () => {
    const result = resultOf(SUMMARY_OUTPUT);
    const state = fold([
      { type: "tool.started", runId: RUN_ID, kind: "summary", scope: { documentIds: [] } },
      { type: "step", key: "check", status: "started", counts: { claims: 3 } },
      { type: "tool.result", result },
      { type: "done", timingsMs: { total: 1200 } },
    ]);
    expect(state.phase).toBe("done");
    if (state.phase !== "done") return;
    expect(state.runId).toBe(RUN_ID);
    expect(state.result).toBe(result);
    expect(state.steps.every((line) => line.status === "done")).toBe(true);
    expect(state.timingsMs).toEqual({ total: 1200 });
    expect(isSettled(state)).toBe(true);
  });

  it("settles on an abstention", () => {
    const state = fold([
      { type: "tool.started", runId: RUN_ID, kind: "research", scope: { documentIds: [] } },
      {
        type: "abstain",
        abstention: { reason: "not_found", message: "Nothing relevant.", closest: [] },
      },
      { type: "done", timingsMs: {} },
    ]);
    expect(state.phase).toBe("abstained");
    if (state.phase !== "abstained") return;
    expect(state.abstention.reason).toBe("not_found");
  });

  it("turns an error event into a stream failure", () => {
    const state = fold([
      { type: "error", code: "deadline_exceeded", message: "Too slow.", retryable: true },
      { type: "done", timingsMs: {} },
    ]);
    expect(state.phase).toBe("failed");
    if (state.phase !== "failed") return;
    expect(isStreamFailure(state.error)).toBe(true);
    expect(state.error).toMatchObject({ code: "deadline_exceeded", retryable: true });
  });

  it("fails a run whose stream ends without a result", () => {
    const state = fold([
      { type: "step", key: "plan", status: "started" },
      { type: "done", timingsMs: {} },
    ]);
    expect(state.phase).toBe("failed");
  });

  it("ignores events after the run settled", () => {
    const result = resultOf(SUMMARY_OUTPUT);
    const settled = fold([{ type: "tool.result", result }]);
    const after = fold(
      [
        { type: "error", code: "internal", message: "late", retryable: true },
        { type: "step", key: "write", status: "started" },
      ],
      settled,
    );
    expect(after).toBe(settled);
  });
});

describe("helpers", () => {
  it("builds keys", () => {
    expect(toolRunKey("slides", "v1")).toBe("slides:v1");
    expect(toolMessageId(RUN_ID)).toBe(`tool-${RUN_ID}`);
  });

  it("counts statements", () => {
    expect(statementCount(SUMMARY_OUTPUT)).toBe(3);
  });

  it("recognises only stream failures", () => {
    expect(isStreamFailure(new Error("x"))).toBe(false);
    expect(isStreamFailure({ source: "stream", code: "internal" })).toBe(true);
    expect(isStreamFailure(null)).toBe(false);
  });
});
