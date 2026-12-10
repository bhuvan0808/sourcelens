import { APICallError } from "ai";
import type { CallResult, SlotCaller } from "./call.js";
import { createChain } from "./chain.js";
import type { LlmConfig } from "./config.js";
import { estimateTokens } from "./models.js";
import { dbStore, type LlmStore, memoryStore } from "./store.js";
import type { BudgetGuard, ModelUsageRow, ProviderChain, Role, SlotSpec } from "./types.js";

// AI_MOCK=1: a deterministic chain with no network (docs/DECISIONS.md 4.3), for tests.
// It runs the real chain logic (order, retries, attempts, usage rows) over a fake caller that
// answers from the prompt itself:
//   - planner: the question as the only query, intent "lookup";
//   - writer: up to two sentences, each the full text of one unit with a verbatim quote from it;
//   - judge: "supported" for every numbered statement whose text appears in its cited text;
//   - brief writer: a summary and facts quoted from the first units.
// Test hooks, read from the prompt (put them in the question), honoured only when AI_MOCK=1 and
// not in production:
//   [mock:unsupported]  the writer cites P1.1 with a quote and a claim found in no passage;
//   [mock:fail]         every provider call fails with a 503;
//   [mock:slow]         every call waits until its attempt signal fires (past the deadline).
// Usage rows are written to model_usage with cost 0 (so the daily cap is untouched); circuits
// and quotas live in memory and never open, so one test cannot close a model for the next.

export const MOCK_HOOKS = {
  unsupported: "[mock:unsupported]",
  fail: "[mock:fail]",
  slow: "[mock:slow]",
} as const;

const UNSUPPORTED_QUOTE = "the committee approved a budget of 999 moon credits";
const UNSUPPORTED_TEXT = "The committee approved a budget of 999 moon credits last spring.";

interface Unit {
  id: string;
  text: string;
}

/** Units `[P1.1] text` inside the BEGIN/END PASSAGES block (5.1). Header lines are skipped. */
export function unitsFromPrompt(prompt: string): Unit[] {
  const units: Unit[] = [];
  for (const line of prompt.split("\n")) {
    const m = /^\[(P\d+\.\d+)\]\s?(.*)$/.exec(line);
    if (m?.[1] && m[2] !== undefined && m[2].trim() !== "")
      units.push({ id: m[1], text: m[2].trim() });
  }
  return units;
}

/** The question line (5.1 "QUESTION: …"), else the last user turn, else the last line. */
export function questionFromPrompt(prompt: string): string {
  const lines = prompt
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const q = [...lines].reverse().find((l) => l.startsWith("QUESTION:"));
  if (q) return q.slice("QUESTION:".length).trim();
  const u = [...lines].reverse().find((l) => l.startsWith("USER:"));
  if (u) return u.slice("USER:".length).trim();
  return lines.at(-1) ?? "";
}

/** A 15 to 300 character verbatim span from the start of a unit, cut at a word boundary. */
export function quoteFrom(text: string): string {
  if (text.length <= 200) return text;
  const cut = text.slice(0, 200);
  const space = cut.lastIndexOf(" ");
  return space >= 15 ? cut.slice(0, space) : cut;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

function writerOutput(prompt: string, maxSentences: number) {
  const units = unitsFromPrompt(prompt);
  if (prompt.includes(MOCK_HOOKS.unsupported) && units[0]) {
    return {
      status: "answered",
      missing: "",
      sentences: [{ cite: [units[0].id], quote: UNSUPPORTED_QUOTE, text: UNSUPPORTED_TEXT }],
    };
  }
  if (units.length === 0) {
    return { status: "insufficient_evidence", missing: "No passages were given.", sentences: [] };
  }
  return {
    status: "answered",
    missing: "",
    sentences: units.slice(0, maxSentences).map((u) => ({
      cite: [u.id],
      quote: quoteFrom(u.text),
      text: u.text.length <= 400 ? u.text : quoteFrom(u.text),
    })),
  };
}

/**
 * Judge statements. Reads `[n] STATEMENT: …` and `[n] CITED TEXT: …` lines when present; a
 * statement is supported when its text appears in its cited text. Without those lines, the
 * numbers `[n]` found are all labelled by the unsupported hook.
 */
function judgeOutput(prompt: string) {
  const statements = new Map<number, { text?: string; cited: string[] }>();
  for (const line of prompt.split("\n")) {
    const m = /^\[(\d+)\]\s*(STATEMENT|CITED TEXT|MATCHED QUOTE)?:?\s?(.*)$/.exec(line.trim());
    if (!m?.[1]) continue;
    const n = Number(m[1]);
    const entry = statements.get(n) ?? { cited: [] };
    if (m[2] === "STATEMENT") entry.text = m[3];
    else if (m[2] === "CITED TEXT") entry.cited.push(m[3] ?? "");
    statements.set(n, entry);
  }
  const hookUnsupported = prompt.includes(MOCK_HOOKS.unsupported);
  if (statements.size === 0) statements.set(1, { cited: [] });
  const verdicts = [...statements.entries()].map(([n, s]) => {
    let supported = !hookUnsupported;
    if (s.text !== undefined && s.cited.length > 0) {
      supported = norm(s.cited.join(" ")).includes(norm(s.text).replace(/[.!?]$/, ""));
    }
    return { n, label: supported ? "supported" : "unsupported", reason: "mock" };
  });
  const any = verdicts.some((v) => v.label === "supported");
  return { verdicts, answers_question: any ? "yes" : "no" };
}

function briefOutput(prompt: string) {
  const units = unitsFromPrompt(prompt);
  const s = (u: Unit) => ({ cite: [u.id], quote: quoteFrom(u.text), text: quoteFrom(u.text) });
  return {
    summary: units.slice(0, 1).map(s),
    facts: units.slice(0, 3).map(s),
    questions: units.length > 0 ? [{ fact: 1, text: "What does the document say first?" }] : [],
  };
}

function plannerOutput(prompt: string) {
  const q = questionFromPrompt(prompt).slice(0, 200);
  return { standalone: q, intent: "lookup", queries: [q] };
}

export function mockOutput(role: Role, prompt: string, shrink: boolean): unknown {
  switch (role) {
    case "planner":
      return plannerOutput(prompt);
    case "writer":
      return writerOutput(prompt, shrink ? 1 : 2);
    case "judge":
    case "brief_judge":
      return judgeOutput(prompt);
    case "brief_writer":
      return briefOutput(prompt);
  }
}

function mockUpstream(slot: SlotSpec): string | null {
  if (slot.provider !== "openrouter" && slot.provider !== "openrouter_free") return null;
  return slot.model.startsWith("openai/") ? "OpenAI" : "Google";
}

function waitForAbort(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
}

/** The fake provider call. `hooks` is false in production (never reached: AI_MOCK is refused). */
export function mockCaller(hooks: boolean): SlotCaller {
  return async (slot, role, built, signal, capture) => {
    const prompt = built.prompt;
    if (hooks && prompt.includes(MOCK_HOOKS.slow)) {
      await waitForAbort(signal);
      const err = new Error("mock slow call timed out");
      err.name = signal.reason instanceof Error ? signal.reason.name : "TimeoutError";
      throw err;
    }
    if (hooks && prompt.includes(MOCK_HOOKS.fail)) {
      throw new APICallError({
        message: "mock provider failure",
        url: "mock://provider",
        requestBodyValues: {},
        statusCode: 503,
        responseHeaders: {},
        responseBody: JSON.stringify({ error: { code: 503, message: "mock" } }),
      });
    }
    const output = mockOutput(role, hooks ? prompt : prompt.replaceAll("[mock:", "[x:"), false);
    const result: CallResult = {
      output,
      finishReason: "stop",
      modelReported: slot.model,
      upstream: mockUpstream(slot),
      usage: {
        inputTokens: estimateTokens(built.instructions.length + prompt.length, slot),
        outputTokens: estimateTokens(JSON.stringify(output).length, slot),
        reasoningTokens: 0,
        costUsd: 0,
      },
    };
    capture(result);
    return result;
  };
}

/** Circuits and quotas that never trip; usage rows go to `usage` (default: model_usage). */
function mockStore(recordUsage: (row: ModelUsageRow) => Promise<void>): LlmStore {
  const mem = memoryStore();
  return {
    ...mem,
    async isOpen() {
      return false;
    },
    async open() {},
    async success() {},
    async reserveWithLimits() {
      return true;
    },
    async reserve() {
      return true;
    },
    async consumeFreeAnswer() {
      return true;
    },
    recordUsage,
  };
}

export interface MockChainOptions {
  /** Where usage rows go. Default: model_usage in Postgres (errors are logged, never thrown). */
  recordUsage?: (row: ModelUsageRow) => Promise<void>;
}

/** The AI_MOCK chain. Every slot is "keyed" so the 3.5 order is exercised end to end. */
export function createMockChain(
  cfg: LlmConfig,
  opts: MockChainOptions = {},
): ProviderChain & { allSlots: SlotSpec[] } {
  const recordUsage = opts.recordUsage ?? ((row: ModelUsageRow) => dbStore().recordUsage(row));
  const store = mockStore(recordUsage);
  const budget: BudgetGuard = {
    paidMode: async () => "full",
    canAfford: async () => true,
    record: (row) => store.recordUsage(row),
    refresh: async () => undefined,
  };
  const mockCfg: LlmConfig = {
    ...cfg,
    openrouterKey: "mock",
    openrouterFreeKey: "mock",
    geminiKey: "mock",
    groqKey: "mock",
    geminiFreeEnabled: true,
  };
  return createChain({
    cfg: mockCfg,
    store,
    budget,
    call: mockCaller(cfg.aiMock && cfg.mockHooks),
  });
}
