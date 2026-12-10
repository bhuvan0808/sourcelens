import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildAnswerGraph } from "./graph.js";
import { guardRefusal } from "./policy.js";

const base = {
  paidMode: "off" as const,
  pausedReason: "daily_cap" as const,
  freeAllowed: false,
  consented: false,
  freeOpen: true,
};

describe("guardRefusal (3.7, 9.1)", () => {
  it("lets paid runs through", () => {
    expect(guardRefusal({ ...base, paidMode: "full" })).toBeNull();
    expect(guardRefusal({ ...base, paidMode: "economy" })).toBeNull();
  });
  it("asks for consent when a free writer is open and the user has not consented", () => {
    expect(guardRefusal(base)).toEqual({
      status: 409,
      code: "fallback_consent_required",
      pausedReason: "daily_cap",
      retryAfterMidnight: false,
    });
  });
  it("runs on free slots when allowed and open", () => {
    expect(guardRefusal({ ...base, freeAllowed: true, consented: true })).toBeNull();
  });
  it("503 budget_reached with Retry-After for daily_cap and user_quota only", () => {
    expect(guardRefusal({ ...base, freeOpen: false })).toMatchObject({
      status: 503,
      code: "budget_reached",
      retryAfterMidnight: true,
    });
    expect(guardRefusal({ ...base, freeOpen: false, pausedReason: "user_quota" })).toMatchObject({
      retryAfterMidnight: true,
    });
    expect(guardRefusal({ ...base, freeOpen: false, pausedReason: "floor" })).toMatchObject({
      status: 503,
      retryAfterMidnight: false,
    });
  });
  it("503 when the user declined (consented but free is closed) or free is allowed but closed", () => {
    expect(
      guardRefusal({ ...base, consented: true, freeAllowed: true, freeOpen: false }),
    ).toMatchObject({
      status: 503,
    });
  });
  it("defaults a missing reason to disabled", () => {
    expect(guardRefusal({ ...base, pausedReason: null, freeOpen: false })).toMatchObject({
      pausedReason: "disabled",
      retryAfterMidnight: false,
    });
  });
});

describe("answer graph shape", () => {
  it("has the documented nodes and edges", () => {
    const mermaid = buildAnswerGraph().getGraph().drawMermaid();
    for (const node of [
      "guard",
      "plan",
      "retrieve",
      "select",
      "write",
      "check",
      "judge",
      "decide",
      "recheck",
      "reveal",
    ]) {
      expect(mermaid).toContain(node);
    }
    expect(mermaid).toMatchSnapshot();
  });
});

describe("LangGraph boundary", () => {
  it("imports no LangChain package besides @langchain/langgraph", () => {
    const root = join(import.meta.dirname, "..");
    const banned = /from\s+["'](langchain|@langchain\/(?!langgraph)[^"']+)/;
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory()
          ? walk(join(dir, e.name))
          : e.name.endsWith(".ts")
            ? [join(dir, e.name)]
            : [],
      );
    const offenders = walk(root).filter((f) => banned.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});
