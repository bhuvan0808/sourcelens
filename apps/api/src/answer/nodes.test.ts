// One test group per node, plus whole-graph runs, with injected fakes: no network, no database.
// The evidence layer (C2) and the AI_MOCK chain are pure, so they run for real here.
import { describe, expect, it, vi } from "vitest";
import { ChainExhaustedError, type ProviderChain } from "../llm/types.js";
import type { SaveAnswerResult, TurnResult } from "../repo/answers.js";
import { DeadlineError, runSignal } from "./bounds.js";
import { initialState, runAnswer } from "./graph.js";
import { MOCK_UNSUPPORTED_TEXT, mockChain } from "./mock-chain.js";
import {
  check,
  decide,
  guard,
  judge,
  plan,
  recheck,
  retrieve,
  reveal,
  select,
  write,
} from "./nodes.js";
import type { AnswerDeps, AnswerRepo, AnswerState, Passage, ScopeDoc, StepEmit } from "./types.js";
import { evidencePort } from "./wiring.js";

const DOC = "11111111-1111-4111-8111-111111111111";
const VER = "22222222-2222-4222-8222-222222222222";
const CONV = "33333333-3333-4333-8333-333333333333";
const MSG = "44444444-4444-4444-8444-444444444444";

function passage(i: number, content: string, score = 1): Passage {
  return {
    chunkId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    documentId: DOC,
    versionId: VER,
    versionNo: 1,
    documentTitle: "Annual Report",
    kind: "prose",
    content,
    context: `Annual Report (v1) › Fees › p. ${i}`,
    headingPath: ["Fees"],
    pageNo: i,
    pageEnd: i,
    ordinal: i,
    layout: [{ s: 0, e: content.length, p: i, x: 10, y: 10, w: 80, h: 2 }],
    tokenCount: Math.ceil(content.length / 4),
    tableConfidence: null,
    score,
  };
}

const P1 = passage(1, "The annual fee is 1.25% of assets under management, charged quarterly.");
const P2 = passage(2, "Withdrawals are processed within ten business days of a request.", 0.5);
const SCOPE: ScopeDoc[] = [
  { documentId: DOC, versionId: VER, title: "Annual Report", isSample: false },
];

interface Fake {
  deps: AnswerDeps;
  steps: StepEmit[];
  saved: TurnResult[];
  repo: AnswerRepo;
}

function fake(over: Partial<AnswerDeps> = {}, repoOver: Partial<AnswerRepo> = {}): Fake {
  const steps: StepEmit[] = [];
  const saved: TurnResult[] = [];
  const repo: AnswerRepo = {
    resolveScope: async () => ({ kind: "ok", docs: SCOPE }),
    search: async () => [P1, P2],
    recheck: async (ids) => new Map(ids.map((id) => [id, true])),
    loadPassages: async (ids) => [P1, P2].filter((p) => ids.includes(p.chunkId)),
    save: async (result): Promise<SaveAnswerResult> => {
      saved.push(result);
      const ids = { messageId: MSG, conversationId: CONV };
      return {
        ok: true,
        conversationId: CONV,
        messageId: MSG,
        createdConversation: false,
        answer: result.status === "answered" ? ({ ...result.answer, ...ids } as never) : null,
        abstention:
          result.status === "abstained" ? ({ ...result.abstention, ...ids } as never) : null,
      };
    },
    ...repoOver,
  };
  const deps: AnswerDeps = {
    runId: "run",
    ownerId: "owner",
    eligibility: {
      paidMode: "full",
      freeAllowed: false,
      geminiAllowed: false,
      excludeFamilies: [],
      ownerId: "owner",
      isGuest: false,
    },
    signal: new AbortController().signal,
    deadlineAt: Date.now() + 45_000,
    now: Date.now,
    emit: (s) => steps.push(s),
    chain: mockChain(),
    embed: async (texts) => texts.map(() => new Float32Array(384).fill(0.05)),
    repo,
    evidence: evidencePort,
    nonce: () => "abcdef123456",
    ...over,
  };
  return { deps, steps, saved, repo };
}

function state(over: Partial<AnswerState> = {}): AnswerState {
  return {
    ...initialState({
      question: "What is the annual fee?",
      conversationId: CONV,
      requestedDocumentIds: null,
      history: [],
      scope: SCOPE,
    }),
    queries: ["What is the annual fee?"],
    ...over,
  };
}

async function written(f: Fake, s: AnswerState): Promise<AnswerState> {
  const r = { ...s, ...(await retrieve(s, f.deps)) };
  const sel = { ...r, ...(await select(r, f.deps)) };
  return { ...sel, ...(await write(sel, f.deps)) };
}

describe("guard", () => {
  it("resolves the scope through the repo", async () => {
    const f = fake();
    const out = await guard(state({ scope: null }), f.deps);
    expect(out.scope).toEqual(SCOPE);
    expect(out.pending).toBeUndefined();
  });
  it("abstains with no_documents when nothing is searchable", async () => {
    const f = fake({}, { resolveScope: async () => ({ kind: "ok", docs: [] }) });
    const out = await guard(state({ scope: null }), f.deps);
    expect(out.pending).toEqual({ kind: "abstain", reason: "no_documents" });
  });
  it("treats a scope that vanished as documents_changed", async () => {
    const f = fake({}, { resolveScope: async () => ({ kind: "not_found" }) });
    const out = await guard(state({ scope: null }), f.deps);
    expect(out.pending).toEqual({ kind: "abstain", reason: "documents_changed" });
  });
});

describe("plan", () => {
  it("skips the planner on a short first question", async () => {
    const run = vi.fn();
    const f = fake({ chain: { slotsFor: () => [], run } as unknown as ProviderChain });
    const out = await plan(state(), f.deps);
    expect(run).not.toHaveBeenCalled();
    expect(out.queries).toEqual(["What is the annual fee?"]);
    expect(f.steps).toEqual([{ key: "plan", status: "skipped" }]);
  });
  it("calls the planner on a follow-up and keeps at most 3 queries", async () => {
    const f = fake();
    const out = await plan(state({ history: [{ question: "Hi", answer: "Hello" }] }), f.deps);
    expect(out.queries).toHaveLength(1);
    expect(out.calls).toBe(1);
    expect(out.planner?.slotId).toBe("mock-planner");
  });
  it("abstains when the planner refuses", async () => {
    const chain: ProviderChain = {
      slotsFor: () => [],
      run: async () => {
        throw new ChainExhaustedError("planner", "refused", []);
      },
    };
    const out = await plan(
      state({ history: [{ question: "a", answer: "b" }] }),
      fake({ chain }).deps,
    );
    expect(out.pending).toEqual({ kind: "abstain", reason: "refused" });
  });
});

describe("retrieve", () => {
  it("merges queries, counts real results and keeps closest passages", async () => {
    const f = fake();
    const out = await retrieve(state({ queries: ["fee", "annual fee"] }), f.deps);
    expect(out.candidates?.map((p) => p.chunkId)).toEqual([P1.chunkId, P2.chunkId]);
    expect(out.closest).toHaveLength(2);
    expect(f.steps.at(-1)).toEqual({
      key: "search",
      status: "done",
      counts: { passages: 2, round: 1 },
    });
  });
  it("falls back to keyword search when embedding fails", async () => {
    const search = vi.fn(async () => [P1]);
    const f = fake(
      {
        embed: async () => {
          throw new Error("down");
        },
      },
      { search },
    );
    const out = await retrieve(state(), f.deps);
    expect(out.keywordOnly).toBe(true);
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ embedding: null }));
  });
  it("excludes chunks already given to the writer", async () => {
    const out = await retrieve(state({ round: 2, seenChunkIds: [P1.chunkId] }), fake().deps);
    expect(out.candidates?.map((p) => p.chunkId)).toEqual([P2.chunkId]);
  });
  it("searches only the resolved scope", async () => {
    const search = vi.fn(async () => []);
    await retrieve(state(), fake({}, { search }).deps);
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ documentIds: [DOC] }));
  });
});

describe("select", () => {
  it("keeps rank order within the budget and reports pages", async () => {
    const f = fake();
    const out = await select(state({ candidates: [P1, P2] }), f.deps);
    expect(out.evidence).toHaveLength(2);
    expect(f.steps[0]?.counts).toMatchObject({ passages: 2, pageNumbers: [1, 2] });
  });
  it("abstains not_found when nothing was retrieved", async () => {
    const out = await select(state({ candidates: [] }), fake().deps);
    expect(out.pending).toEqual({ kind: "abstain", reason: "not_found" });
  });
  it("abstains documents_changed when sources changed and round 2 finds nothing", async () => {
    const out = await select(
      state({ candidates: [], round: 2, sourcesChanged: true }),
      fake().deps,
    );
    expect(out.pending).toEqual({ kind: "abstain", reason: "documents_changed" });
  });
});

describe("write", () => {
  it("drafts from the evidence and records the writer", async () => {
    const f = fake();
    const out = await write(state({ evidence: [P1, P2] }), f.deps);
    expect(out.draft?.status).toBe("answered");
    expect(out.writer?.slotId).toBe("mock-writer");
    expect(out.calls).toBe(1);
    expect(out.seenChunkIds).toEqual([P1.chunkId, P2.chunkId]);
  });
  it("maps an exhausted writer chain to provider_unavailable", async () => {
    const out = await write(
      state({ question: "fee [mock:fail]", standalone: "fee [mock:fail]", evidence: [P1] }),
      fake().deps,
    );
    expect(out.pending).toEqual({ kind: "error", code: "provider_unavailable", retryable: true });
  });
  it("abstains refused when the writer refuses", async () => {
    const out = await write(
      state({ standalone: "fee [mock:refuse]", evidence: [P1] }),
      fake().deps,
    );
    expect(out.pending).toEqual({ kind: "abstain", reason: "refused" });
  });
  it("stops at MAX_MODEL_CALLS", async () => {
    const out = await write(state({ evidence: [P1], calls: 8 }), fake().deps);
    expect(out.pending?.kind).toBe("error");
  });
});

describe("check", () => {
  it("keeps a sentence whose quote matches its cited unit", async () => {
    const f = fake();
    const s = await written(f, state());
    const out = await check(s, f.deps);
    expect(out.kept).toHaveLength(1);
    expect(out.removed).toBe(0);
  });
  it("drops a sentence with a number the passage does not contain", async () => {
    const f = fake();
    const s = await written(f, state({ standalone: "fee [mock:unsupported]" }));
    expect(s.draft?.sentences[0]?.text).toBe(MOCK_UNSUPPORTED_TEXT);
    const out = await check(s, f.deps);
    expect(out.kept).toHaveLength(0);
    expect(out.removed).toBe(1);
  });
});

describe("judge", () => {
  it("keeps supported sentences and records an independent judge", async () => {
    const f = fake();
    const w = await written(f, state());
    const c = { ...w, ...(await check(w, f.deps)) };
    const out = await judge(c, f.deps);
    expect(out.judgeState).toBe("ok");
    expect(out.kept).toHaveLength(1);
    expect(out.judgeCall?.families).not.toContain("openai");
  });
  it("reports unavailable when no judge can run (never skips the check)", async () => {
    const f = fake();
    const w = await written(f, state());
    const c = { ...w, ...(await check(w, f.deps)) };
    const chain: ProviderChain = {
      slotsFor: () => [],
      run: async () => {
        throw new ChainExhaustedError("judge", "no_independent_judge", []);
      },
    };
    const out = await judge(c, { ...f.deps, chain });
    expect(out.judgeState).toBe("unavailable");
    expect(out.kept).toBeUndefined();
  });
  it("does not call the judge when nothing survived Layer 1", async () => {
    const out = await judge(state({ kept: [] }), fake().deps);
    expect(out.judgeState).toBe("not_run");
  });
});

describe("decide", () => {
  it("routes kept, supported sentences to the recheck", async () => {
    const f = fake();
    const w = await written(f, state());
    const c = { ...w, ...(await check(w, f.deps)) };
    const j = { ...c, ...(await judge(c, f.deps)) };
    const out = await decide(j, f.deps);
    expect(out.route).toBe("recheck");
  });
  it("abstains not_verified when the judge was unavailable", async () => {
    const f = fake();
    const w = await written(f, state());
    const out = await decide({ ...w, judgeState: "unavailable" }, f.deps);
    expect(out.pending).toEqual({ kind: "abstain", reason: "not_verified" });
  });
  it("starts round 2 when nothing was kept in round 1", async () => {
    const f = fake();
    const w = await written(f, state());
    const out = await decide({ ...w, kept: [], judgeState: "not_run" }, f.deps);
    expect(out.round).toBe(2);
    expect(out.route).toBe("retrieve");
  });
  it("abstains in round 2", async () => {
    const f = fake();
    const w = await written(f, state());
    const out = await decide({ ...w, round: 2, kept: [], judgeState: "not_run" }, f.deps);
    expect(out.pending?.kind).toBe("abstain");
  });
});

describe("recheck", () => {
  async function decided(f: Fake) {
    const w = await written(f, state());
    const c = { ...w, ...(await check(w, f.deps)) };
    return { ...c, ...(await judge(c, f.deps)) };
  }
  it("passes when every cited passage is still active", async () => {
    const f = fake();
    const out = await recheck(await decided(f), f.deps);
    expect(out.pending?.kind).toBe("reveal");
  });
  it("gives documents_changed when a source was deleted and no round 2 is possible", async () => {
    const f = fake({}, { recheck: async (ids) => new Map(ids.map((id) => [id, false])) });
    const s = await decided(f);
    const out = await recheck({ ...s, round: 2 }, f.deps);
    expect(out.pending).toEqual({ kind: "abstain", reason: "documents_changed" });
  });
  it("retrieves again in round 1 when sources changed", async () => {
    const f = fake({}, { recheck: async () => new Map() });
    const out = await recheck(await decided(f), f.deps);
    expect(out.route).toBe("retrieve");
    expect(out.round).toBe(2);
  });
});

describe("reveal", () => {
  it("resolves citations from the database rows, not from model output", async () => {
    const f = fake();
    const w = await written(f, state());
    const c = { ...w, ...(await check(w, f.deps)) };
    const j = { ...c, ...(await judge(c, f.deps)) };
    const r = { ...j, ...(await recheck(j, f.deps)) };
    const out = await reveal(r, f.deps);
    expect(out.final?.type).toBe("answer");
    const saved = f.saved[0];
    if (saved?.status !== "answered") throw new Error("expected an answer");
    const cit = saved.answer.citations[0];
    expect(cit?.documentTitle).toBe("Annual Report");
    expect(cit?.quote).toBe(P1.content.slice(0, cit?.quote.length));
    expect(saved.answer.segments[0]?.citations).toEqual([1]);
    expect(saved.answer.segments[0]?.verdict).toBe("supported");
  });
  it("abstains documents_changed when a cited row is gone at reveal", async () => {
    const f = fake({}, { loadPassages: async () => [] });
    const w = await written(f, state());
    const c = { ...w, ...(await check(w, f.deps)) };
    const j = { ...c, ...(await judge(c, f.deps)) };
    const r = { ...j, ...(await recheck(j, f.deps)) };
    const out = await reveal(r, f.deps);
    expect(out.final?.type).toBe("abstain");
    expect(f.saved[0]?.status).toBe("abstained");
  });
  it("sends closest passages with an abstention", async () => {
    const f = fake();
    const out = await reveal(
      state({ closest: [P1], pending: { kind: "abstain", reason: "not_found" } }),
      f.deps,
    );
    if (out.final?.type !== "abstain") throw new Error("expected abstain");
    expect(out.final.abstention.closest[0]?.excerpt).toBe(P1.content);
  });
  it("turns an error into an error payload without saving", async () => {
    const f = fake();
    const out = await reveal(
      state({ pending: { kind: "error", code: "deadline_exceeded", retryable: true } }),
      f.deps,
    );
    expect(out.final).toMatchObject({ type: "error", code: "deadline_exceeded" });
    expect(f.saved).toHaveLength(0);
  });
});

describe("graph", () => {
  const input = (question: string) => ({
    question,
    conversationId: CONV,
    requestedDocumentIds: null,
    history: [],
    scope: SCOPE,
  });

  it("answers with citations", async () => {
    const f = fake();
    const { final } = await runAnswer(input("What is the annual fee?"), f.deps);
    expect(final.type).toBe("answer");
    expect(f.steps.map((s) => `${s.key}:${s.status}`)).toContain("recheck:done");
  });

  it("abstains on an unsupported draft and never sends its text", async () => {
    const f = fake();
    const { final } = await runAnswer(input("fee [mock:unsupported]"), f.deps);
    expect(final.type).toBe("abstain");
    expect(JSON.stringify(final)).not.toContain(MOCK_UNSUPPORTED_TEXT);
    expect(JSON.stringify(f.steps)).not.toContain(MOCK_UNSUPPORTED_TEXT);
  });

  it("ends in an error when the providers fail", async () => {
    const { final } = await runAnswer(input("fee [mock:fail]"), fake().deps);
    expect(final).toMatchObject({ type: "error", code: "provider_unavailable" });
  });

  it("hits the deadline on a slow writer", async () => {
    const client = new AbortController();
    const start = Date.now();
    const run = runSignal(client.signal, start + 300, start);
    const f = fake({ signal: run.signal, deadlineAt: start + 300 });
    const { final } = await runAnswer(input("fee [mock:slow]"), f.deps);
    run.dispose();
    expect(final).toMatchObject({ type: "error", code: "deadline_exceeded" });
    expect(run.signal.reason).toBeInstanceOf(DeadlineError);
  });

  it("rejects on a client abort, so nothing more is sent", async () => {
    const client = new AbortController();
    const run = runSignal(client.signal, Date.now() + 45_000);
    const f = fake({ signal: run.signal });
    const p = runAnswer(input("fee [mock:slow]"), f.deps);
    setTimeout(() => client.abort(new Error("client_closed")), 50);
    await expect(p).rejects.toBeDefined();
    run.dispose();
    expect(f.saved).toHaveLength(0);
  });
});
