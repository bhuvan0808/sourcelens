// runTool end to end over the AI_MOCK chain (llm/mock.ts, wrapped by tools/mock.ts) and a fake
// repository: real prompts, real parse, real Layer 1, label checks, judge verdicts, recheck and
// citations. No network, no database.
import { randomUUID } from "node:crypto";
import { ToolEvent, type ToolKind, ToolResult } from "@sourcelens/shared";
import { describe, expect, it } from "vitest";
import { runSignal } from "../answer/bounds.js";
import type { Passage } from "../answer/types.js";
import { buildUnits } from "../evidence/units.js";
import { buildLlmConfig } from "../llm/config.js";
import { createMockChain } from "../llm/mock.js";
import {
  ChainExhaustedError,
  type Eligibility,
  type ModelUsageRow,
  type ProviderChain,
} from "../llm/types.js";
import { checkDraft, flatten, toolCaps } from "./check.js";
import { toolMockOutput, withToolMock } from "./mock.js";
import { parseDraft } from "./prompts.js";
import { runTool, TOOL_MAX_CALLS } from "./run.js";
import type { ToolDeps, ToolRepo, ToolStep } from "./types.js";

const cfg = buildLlmConfig({ AI_MOCK: "1", NODE_ENV: "test" });
const DOC = "22222222-2222-4222-8222-222222222222";
const VERSION = "33333333-3333-4333-8333-333333333333";

const TEXTS: Array<[string, string]> = [
  [
    "Parties",
    "This agreement is between Northwind Supplies and Harbor Lane Gardens. It starts on the date both parties sign it.",
  ],
  [
    "Fees",
    "The annual fee is 1.25% of assets under management. Fees are charged quarterly in arrears.",
  ],
  [
    "Delivery",
    "Orders are delivered within 10 working days of confirmation. Late deliveries earn a credit of 5% of the order value.",
  ],
  [
    "Quality",
    "Every shipment is inspected before it leaves the warehouse. Damaged goods are replaced at no cost to the buyer.",
  ],
  [
    "Notice",
    "Either party may end the agreement with 30 days notice in writing. Notice must be sent by registered post.",
  ],
  [
    "Liability",
    "The supplier's liability is capped at the fees paid in the prior twelve months. Neither party is liable for indirect losses.",
  ],
  [
    "Data",
    "Customer records are stored in the European Union. They are deleted within 90 days after the agreement ends.",
  ],
  [
    "Disputes",
    "Disputes go first to mediation in Rotterdam. If mediation fails, the courts of the Netherlands decide.",
  ],
];

const PASSAGES: Passage[] = TEXTS.map(([heading, content], i) => ({
  chunkId: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
  documentId: DOC,
  versionId: VERSION,
  versionNo: 1,
  documentTitle: "Supplier Agreement",
  kind: "prose",
  content,
  context: `Supplier Agreement (v1) > ${heading} > p. ${i + 1}`,
  headingPath: [heading],
  pageNo: i + 1,
  pageEnd: i + 1,
  ordinal: i,
  layout: [{ s: 0, e: content.length, p: i + 1, x: 10, y: 20, w: 80, h: 2 }],
  tokenCount: Math.ceil(content.length / 4),
  tableConfidence: null,
  score: 0,
}));

const SCOPE = [
  { documentId: DOC, versionId: VERSION, title: "Supplier Agreement", isSample: false },
];

const ELIG: Eligibility = {
  paidMode: "full",
  freeAllowed: false,
  geminiAllowed: false,
  excludeFamilies: [],
  ownerId: "11111111-1111-4111-8111-111111111111",
  isGuest: false,
};

function fakeRepo(over: Partial<ToolRepo> = {}): ToolRepo {
  return {
    documentPassages: async () => PASSAGES,
    search: async () => PASSAGES.map((p, i) => ({ ...p, score: 1 / (i + 1) })),
    recheck: async (ids) => new Map(ids.map((id) => [id, true])),
    loadPassages: async (ids) => PASSAGES.filter((p) => ids.includes(p.chunkId)),
    ...over,
  };
}

function mockChain(rows: ModelUsageRow[]): ProviderChain {
  return withToolMock(
    createMockChain(cfg, {
      recordUsage: async (r) => {
        rows.push(r);
      },
    }),
    true,
  );
}

function setup(over: Partial<ToolDeps> = {}) {
  const steps: ToolStep[] = [];
  const rows: ModelUsageRow[] = [];
  const deps: ToolDeps = {
    runId: randomUUID(),
    eligibility: ELIG,
    signal: new AbortController().signal,
    deadlineAt: Date.now() + 45_000,
    now: Date.now,
    emit: (s) => steps.push(s),
    chain: mockChain(rows),
    chainMaxCalls: cfg.maxModelCalls,
    embed: async (texts) => texts.map(() => new Float32Array(384).fill(0.05)),
    repo: fakeRepo(),
    rects: (p) => [{ page: p.pageNo, x: 10, y: 20, w: 80, h: 2 }],
    ...over,
  };
  return { deps, steps, rows };
}

const INSTRUCTIONS: Record<ToolKind, string | null> = {
  summary: null,
  flashcards: null,
  slides: null,
  writer: "Write a short note to my team about the fees and notice period.",
  research: "What does the agreement say about fees and liability?",
};

const statementsOf = (r: ToolResult) => {
  const o = r.output;
  switch (o.kind) {
    case "summary":
      return o.sections.flatMap((s) => s.statements);
    case "flashcards":
      return o.cards.flatMap((c) => c.back);
    case "slides":
      return o.slides.flatMap((s) => s.bullets);
    case "writer":
      return o.paragraphs.flat();
    case "research":
      return o.sections.flatMap((s) => s.statements);
  }
};

describe("toolMockOutput", () => {
  it.each(["summary", "flashcards", "slides", "writer", "research"] as ToolKind[])(
    "%s: parses and every sentence passes Layer 1 and the label checks",
    (kind) => {
      const set = buildUnits(PASSAGES);
      const draft = parseDraft(kind, toolMockOutput(kind, set, { count: 4 }));
      const r = checkDraft(draft, set, { strictQuotes: true, caps: toolCaps(kind, 4) });
      expect(r.removed).toBe(0);
      expect(flatten(r.items).length).toBe(r.drafted);
      expect(r.items.length).toBeGreaterThan(0);
    },
  );

  it("flashcards ask about the first words of their unit, spread over the passages", () => {
    const set = buildUnits(PASSAGES);
    const draft = parseDraft("flashcards", toolMockOutput("flashcards", set, { count: 2 }));
    expect(draft.items.map((i) => i.label)).toEqual([
      "What does the document say about Orders are delivered within?",
      "What does the document say about Customer records are stored?",
    ]);
  });

  it("[mock:unsupported] sentences never pass Layer 1", () => {
    const set = buildUnits(PASSAGES);
    const draft = parseDraft("writer", toolMockOutput("writer", set, { unsupported: true }));
    const r = checkDraft(draft, set, { strictQuotes: false, caps: toolCaps("writer", null) });
    expect(flatten(r.items)).toHaveLength(0);
    expect(r.removed).toBe(r.drafted);
  });
});

describe("runTool over the AI_MOCK chain", () => {
  it.each(["summary", "flashcards", "slides", "writer", "research"] as ToolKind[])(
    "%s: a checked result with citations resolved from the fresh rows",
    async (kind) => {
      const { deps, steps, rows } = setup();
      const { final, stats } = await runTool(
        { kind, instruction: INSTRUCTIONS[kind], count: null, scope: SCOPE },
        deps,
      );
      if (final.type !== "tool.result")
        throw new Error(`expected a result: ${JSON.stringify(final)}`);
      expect(ToolResult.safeParse(final.result).success).toBe(true);
      expect(ToolEvent.safeParse(final).success).toBe(true);
      expect(final.result.output.kind).toBe(kind);
      expect(final.result.removedCount).toBe(0);
      expect(final.result.provenance.tier).toBe("primary");
      const statements = statementsOf(final.result);
      expect(statements.length).toBeGreaterThan(0);
      const byChunk = new Map(PASSAGES.map((p) => [p.chunkId, p]));
      const ns = new Set<number>();
      for (const st of statements) {
        expect(st.citations.length).toBeGreaterThan(0);
        for (const c of st.citations) {
          expect(byChunk.get(c.chunkId)?.content.slice(c.start, c.end)).toBe(c.quote);
          expect(c.documentTitle).toBe("Supplier Agreement");
          ns.add(c.n);
        }
      }
      // Numbered from 1 across the whole result, with no gap.
      expect([...ns].sort((a, b) => a - b)).toEqual(
        Array.from({ length: ns.size }, (_, i) => i + 1),
      );

      // Real counts, in order, and every step is a valid ToolEvent.
      for (const s of steps) expect(ToolEvent.safeParse({ type: "step", ...s }).success).toBe(true);
      const order = steps.map((s) => `${s.key}:${s.status}`);
      const expected =
        kind === "writer" || kind === "research"
          ? ["search:started", "search:done", "read:done"]
          : ["read:started", "read:done"];
      expect(order).toEqual([
        ...expected,
        "write:started",
        "write:done",
        "check:started",
        "check:done",
        "recheck:started",
        "recheck:done",
      ]);

      // One writer and one judge call, recorded with the run id and the documents.
      expect(stats.calls).toBe(2);
      expect(rows.map((r) => r.role)).toEqual(["writer", "judge"]);
      expect(rows.every((r) => r.runId === deps.runId && r.documentIds.includes(DOC))).toBe(true);
    },
  );

  it("flashcards: the requested count", async () => {
    const { deps } = setup();
    const { final } = await runTool(
      { kind: "flashcards", instruction: null, count: 3, scope: SCOPE },
      deps,
    );
    if (final.type !== "tool.result" || final.result.output.kind !== "flashcards") {
      throw new Error("expected flashcards");
    }
    expect(final.result.output.cards).toHaveLength(3);
  });

  it("[mock:unsupported]: abstains and never returns the unsupported claim", async () => {
    const { deps } = setup();
    const { final } = await runTool(
      {
        kind: "writer",
        instruction: "Write about the budget [mock:unsupported]",
        count: null,
        scope: SCOPE,
      },
      deps,
    );
    expect(final).toMatchObject({
      type: "abstain",
      abstention: { reason: "insufficient_evidence" },
    });
    expect(JSON.stringify(final)).not.toContain("moon credits");
  });

  it("no independent judge: not_verified, nothing written is shown", async () => {
    const { deps } = setup();
    const base = deps.chain;
    deps.chain = {
      slotsFor: base.slotsFor,
      run: (task, ctx) =>
        task.role === "judge"
          ? Promise.reject(new ChainExhaustedError("judge", "no_independent_judge", []))
          : base.run(task, ctx),
    };
    const { final } = await runTool(
      { kind: "summary", instruction: null, count: null, scope: SCOPE },
      deps,
    );
    expect(final).toMatchObject({ type: "abstain", abstention: { reason: "not_verified" } });
    if (final.type === "abstain") expect(final.abstention.closest.length).toBeGreaterThan(0);
  });

  it("a cited source that changed: error conflict", async () => {
    const { deps } = setup({
      repo: fakeRepo({ recheck: async (ids) => new Map(ids.map((id) => [id, false])) }),
    });
    const { final } = await runTool(
      { kind: "slides", instruction: null, count: null, scope: SCOPE },
      deps,
    );
    expect(final).toMatchObject({ type: "error", code: "conflict", retryable: true });
  });

  it("nothing found: not_found without a model call", async () => {
    const { deps, rows } = setup({ repo: fakeRepo({ search: async () => [] }) });
    const { final } = await runTool(
      { kind: "research", instruction: "Moon cheese", count: null, scope: SCOPE },
      deps,
    );
    expect(final).toMatchObject({ type: "abstain", abstention: { reason: "not_found" } });
    expect(rows).toHaveLength(0);
  });

  it("the writer gets at most 3 attempts and the run at most 4", async () => {
    const { deps, rows } = setup({
      eligibility: { ...ELIG, freeAllowed: true, geminiAllowed: true },
    });
    const { final, stats } = await runTool(
      { kind: "writer", instruction: "Write about fees [mock:fail]", count: null, scope: SCOPE },
      deps,
    );
    expect(final).toMatchObject({ type: "error", code: "provider_unavailable" });
    expect(rows.filter((r) => r.role === "writer")).toHaveLength(3);
    expect(stats.calls).toBeLessThanOrEqual(TOOL_MAX_CALLS);
  });

  it("the deadline ends the run with deadline_exceeded", async () => {
    const started = Date.now();
    const run = runSignal(new AbortController().signal, started + 300, started);
    try {
      const { deps } = setup({ signal: run.signal, deadlineAt: started + 300 });
      const { final } = await runTool(
        { kind: "summary", instruction: null, count: null, scope: SCOPE },
        deps,
      );
      expect(final).toMatchObject({ type: "error", code: "deadline_exceeded" });
    } finally {
      run.dispose();
    }
  });

  it("a client abort rejects: nothing more is sent", async () => {
    const client = new AbortController();
    const { deps } = setup({ signal: client.signal });
    client.abort(new Error("client_closed"));
    await expect(
      runTool({ kind: "summary", instruction: null, count: null, scope: SCOPE }, deps),
    ).rejects.toThrow();
  });
});
