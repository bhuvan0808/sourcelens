import { describe, expect, it } from "vitest";
import { buildLlmConfig } from "./config.js";
import { createMockChain, MOCK_HOOKS, mockCaller, unitsFromPrompt } from "./mock.js";
import type { CallContext, ModelUsageRow, Role, StructuredTask } from "./types.js";

const cfg = buildLlmConfig({ AI_MOCK: "1", NODE_ENV: "test" });

const PASSAGES = [
  "=====BEGIN PASSAGES 7f3a9c1e2b4d=====",
  "[P1] Club Handbook (v2) › Fees › p. 3",
  "[P1.1] Annual membership of the Harbor Lane Gardening Club costs 40 credits.",
  "[P1.2] Members may borrow up to three tools at a time from the east shed.",
  "=====END PASSAGES 7f3a9c1e2b4d=====",
].join("\n");

function task(role: Role, prompt: string): StructuredTask<Record<string, unknown>, null> {
  return {
    role,
    build: () => ({
      instructions: "static",
      prompt,
      schema: null,
      schemaName: "x",
      inputTokensEstimate: 100,
      context: null,
    }),
    parse: (raw) => raw as Record<string, unknown>,
  };
}

function ctx(over: Partial<CallContext> = {}): CallContext {
  return {
    documentIds: ["00000000-0000-0000-0000-000000000001"],
    signal: new AbortController().signal,
    deadlineAt: Date.now() + 45_000,
    reserveAfterMs: 0,
    eligibility: {
      paidMode: "full",
      freeAllowed: false,
      geminiAllowed: false,
      excludeFamilies: [],
      ownerId: "u1",
      isGuest: false,
    },
    ...over,
  };
}

function chain() {
  const rows: ModelUsageRow[] = [];
  const c = createMockChain(cfg, {
    recordUsage: async (r) => {
      rows.push(r);
    },
  });
  return { c, rows };
}

type Sentence = { cite: string[]; quote: string; text: string };

describe("AI_MOCK chain", () => {
  it("writer: schema-shaped answer whose quotes are verbatim from the cited units", async () => {
    const { c, rows } = chain();
    const r = await c.run(task("writer", `${PASSAGES}\nQUESTION: How much is membership?`), ctx());
    const units = new Map(unitsFromPrompt(PASSAGES).map((u) => [u.id, u.text]));
    expect(r.value.status).toBe("answered");
    const sentences = r.value.sentences as Sentence[];
    expect(sentences.length).toBeGreaterThan(0);
    for (const s of sentences) {
      expect(s.cite).toHaveLength(1);
      expect(units.get(s.cite[0] as string)).toContain(s.quote);
      expect(s.quote.length).toBeGreaterThanOrEqual(15);
    }
    expect(r.slot.id).toBe("or-writer");
    expect(r.families).toEqual(["openai"]);
    expect(r.privacy).toBe("safety_retention");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      slot: "or-writer",
      outcome: "ok",
      costUsd: 0,
      upstream: "OpenAI",
    });
  });

  it("writer with no passages: insufficient_evidence", async () => {
    const { c } = chain();
    const r = await c.run(task("writer", "QUESTION: Anything?"), ctx());
    expect(r.value).toMatchObject({ status: "insufficient_evidence", sentences: [] });
  });

  it("planner: the question as the only query", async () => {
    const { c } = chain();
    const r = await c.run(
      task("planner", "CONVERSATION:\nUSER: hi\nUSER: What does it cost?"),
      ctx(),
    );
    expect(r.value).toEqual({
      standalone: "What does it cost?",
      intent: "lookup",
      queries: ["What does it cost?"],
    });
  });

  it("judge: supported when the statement is in its cited text; a different family judges", async () => {
    const { c } = chain();
    const prompt = [
      "QUESTION: cost?",
      "[1] STATEMENT: Annual membership of the Harbor Lane Gardening Club costs 40 credits.",
      "[1] CITED TEXT: Annual membership of the Harbor Lane Gardening Club costs 40 credits.",
      "[2] STATEMENT: The club meets every Sunday.",
      "[2] CITED TEXT: The club meets on the first Saturday of each month.",
    ].join("\n");
    const r = await c.run(
      task("judge", prompt),
      ctx({ eligibility: { ...ctx().eligibility, excludeFamilies: ["openai"] } }),
    );
    expect(r.slot.family).not.toBe("openai");
    expect(r.value.verdicts).toEqual([
      { n: 1, label: "supported", reason: "mock" },
      { n: 2, label: "unsupported", reason: "mock" },
    ]);
  });

  it("[mock:unsupported]: the writer cites a quote that is in no passage, and the judge rejects it", async () => {
    const { c } = chain();
    const w = await c.run(
      task("writer", `${PASSAGES}\nQUESTION: cost? ${MOCK_HOOKS.unsupported}`),
      ctx(),
    );
    const s = (w.value.sentences as Sentence[])[0] as Sentence;
    expect(PASSAGES.toLowerCase()).not.toContain(s.quote.toLowerCase());
    const j = await c.run(
      task(
        "judge",
        `QUESTION: cost? ${MOCK_HOOKS.unsupported}\n[1] STATEMENT: ${s.text}\n[1] CITED TEXT: Annual membership costs 40 credits.`,
      ),
      ctx(),
    );
    expect((j.value.verdicts as { label: string }[])[0]?.label).toBe("unsupported");
  });

  it("[mock:fail]: every provider fails; the chain ends provider_unavailable", async () => {
    const { c, rows } = chain();
    await expect(
      c.run(task("writer", `${PASSAGES}\nQUESTION: x ${MOCK_HOOKS.fail}`), ctx()),
    ).rejects.toMatchObject({ reason: "provider_unavailable" });
    expect(rows.every((r) => r.outcome !== "ok")).toBe(true);
  });

  it("[mock:slow]: waits past the deadline; the chain ends with deadline", async () => {
    const { c } = chain();
    await expect(
      c.run(
        task("writer", `${PASSAGES}\nQUESTION: x ${MOCK_HOOKS.slow}`),
        ctx({ deadlineAt: Date.now() + 5_300 }),
      ),
    ).rejects.toMatchObject({ reason: "deadline" });
  }, 15_000);

  it("hooks are ignored when disabled (production)", async () => {
    const call = mockCaller(false);
    const res = await call(
      c0().allSlots[1] as never,
      "writer",
      {
        instructions: "",
        prompt: `${PASSAGES}\nQUESTION: x ${MOCK_HOOKS.fail}`,
        schema: null,
        schemaName: "x",
        inputTokensEstimate: 1,
        context: null,
      },
      new AbortController().signal,
      () => undefined,
    );
    expect((res.output as { status: string }).status).toBe("answered");
  });
});

function c0() {
  return chain().c;
}
