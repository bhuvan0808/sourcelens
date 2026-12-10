// A deterministic provider chain for AI_MOCK=1 (tests only; config/env.ts refuses AI_MOCK in
// production). It builds each task's real prompt and runs the real `parse`, so the graph, Layer 1
// and the judge's verdict handling are exercised end to end. Markers in the question:
//   [mock:unsupported]  the writer states something the passages do not say; the judge rejects it
//   [mock:insufficient] the writer reports insufficient_evidence
//   [mock:fail]         every slot fails (provider_unavailable)
//   [mock:refuse]       the writer slot refuses
//   [mock:slow]         the writer never answers until the run signal aborts (deadline or client)
import type { UnitSet } from "../evidence/types.js";
import {
  type Attempt,
  type CallContext,
  ChainExhaustedError,
  type ChainResult,
  type ProviderChain,
  type Role,
  type SlotSpec,
  type StructuredTask,
} from "../llm/types.js";

function slot(id: string, role: Role, family: SlotSpec["family"]): SlotSpec {
  return {
    id,
    provider: "openrouter",
    model: `mock/${id}`,
    family,
    tier: "paid",
    privacy: "zdr",
    roles: [role],
    maxOutputTokens: { [role]: 2_000 },
    maxInputTokens: 100_000,
    evidenceTokens: 6_000,
    maxEnumIds: 128,
    geoRestricted: false,
    reasoning: { kind: "openrouter", effort: "low" },
  };
}

const SLOTS: Record<string, SlotSpec> = {
  planner: slot("mock-planner", "planner", "openai"),
  writer: slot("mock-writer", "writer", "openai"),
  judge: slot("mock-judge", "judge", "anthropic"),
};

export const MOCK_UNSUPPORTED_TEXT = "The report says the moon is made of 7 kinds of cheese.";

function marker(text: string, name: string): boolean {
  return text.includes(`[mock:${name}]`);
}

function waitForAbort(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

/** Records the model calls the mock made, for tests (`calls` counts attempts started). */
export const mockStats = { calls: 0, aborted: 0 };

export function mockChain(): ProviderChain {
  return {
    slotsFor: (role) => (SLOTS[role] ? [SLOTS[role]] : []),
    async run<T, C>(task: StructuredTask<T, C>, ctx: CallContext): Promise<ChainResult<T, C>> {
      const s = SLOTS[task.role];
      if (!s) throw new ChainExhaustedError(task.role, "provider_unavailable", []);
      const built = task.build(s, 1, false);
      if (!built) throw new ChainExhaustedError(task.role, "provider_unavailable", []);
      const started = Date.now();
      mockStats.calls++;
      const attempt = (outcome: Attempt["outcome"]): Attempt => ({
        slotId: s.id,
        outcome,
        latencyMs: Date.now() - started,
      });
      ctx.signal.throwIfAborted();
      const prompt = built.prompt;

      if (marker(prompt, "fail")) {
        throw new ChainExhaustedError(task.role, "provider_unavailable", [attempt("unavailable")]);
      }
      if (task.role === "writer" && marker(prompt, "refuse")) {
        throw new ChainExhaustedError(task.role, "refused", [attempt("refused")]);
      }
      if (task.role === "writer" && marker(prompt, "slow")) {
        try {
          await waitForAbort(ctx.signal);
        } catch (err) {
          mockStats.aborted++;
          throw err;
        }
      }

      let raw: unknown;
      if (task.role === "planner") {
        const q = /LATEST QUESTION: (.*)$/m.exec(prompt)?.[1] ?? "";
        raw = { standalone: q, intent: "lookup", queries: [q] };
      } else if (task.role === "writer") {
        const set = built.context as unknown as UnitSet;
        const first = set.units[0];
        const passage = first ? set.passages[first.passage] : undefined;
        if (!first || !passage || marker(prompt, "insufficient")) {
          raw = { status: "insufficient_evidence", missing: "the requested detail", sentences: [] };
        } else {
          const unitText = passage.content
            .slice(first.start, first.end)
            .replace(/\s+/g, " ")
            .trim();
          const text = marker(prompt, "unsupported")
            ? MOCK_UNSUPPORTED_TEXT
            : unitText.slice(0, 400);
          raw = {
            status: "answered",
            missing: "",
            sentences: [{ cite: [first.id], quote: unitText.slice(0, 300), text }],
          };
        }
      } else {
        const n = (prompt.match(/^\[S?\d+\] STATEMENT:/gm) ?? []).length;
        const bad = marker(prompt, "unsupported");
        raw = {
          verdicts: Array.from({ length: n }, (_, i) => ({
            n: i + 1,
            label: bad ? "unsupported" : "supported",
            reason: "mock",
          })),
          answers_question: bad ? "no" : "yes",
        };
      }

      const value = task.parse(raw, built);
      return {
        value,
        built,
        slot: s,
        modelReported: s.model,
        upstream: "mock",
        usage: {
          inputTokens: built.inputTokensEstimate,
          outputTokens: 50,
          reasoningTokens: 0,
          costUsd: 0,
        },
        attempts: [attempt("ok")],
        privacy: "zdr",
        families: [s.family],
      };
    },
  };
}
