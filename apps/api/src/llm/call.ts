import { createGoogle } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { generateText, jsonSchema, Output } from "ai";
import type { LlmConfig } from "./config.js";
import type { BuiltPrompt, CallUsage, Role, SlotSpec } from "./types.js";

// One provider call with the exact 3.2 / 4.3 settings (docs/DECISIONS.md; day-1 results 5.1:
// these shapes returned 200 and parsed on every slot). maxRetries 0: the chain owns retries.
// Never sends temperature, topP or seed.

/** What onEnd saw. Captured before output parsing, so it exists even when parsing fails. */
export interface Captured {
  finishReason: string;
  modelReported: string;
  upstream: string | null;
  usage: CallUsage;
}

export interface CallResult extends Captured {
  output: unknown;
}

export type SlotCaller = (
  slot: SlotSpec,
  role: Role,
  built: BuiltPrompt<unknown>,
  signal: AbortSignal,
  capture: (c: Captured) => void,
) => Promise<CallResult>;

function rec(v: unknown): Record<string, unknown> | undefined {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;
}

/** A short company name such as "Google" or "OpenAI"; anything else is dropped. */
function upstreamName(v: unknown): string | null {
  return typeof v === "string" && /^[\w .()/-]{1,40}$/.test(v) ? v : null;
}

interface EndEventLike {
  finishReason: string;
  usage: {
    inputTokens: number | undefined;
    outputTokens: number | undefined;
    outputTokenDetails: { reasoningTokens: number | undefined };
  };
  finalStep: {
    response: { modelId: string };
    providerMetadata: Record<string, unknown> | undefined;
  };
}

/** Usage, reported model, upstream and cost from onEnd (4.5). */
export function captureFrom(e: EndEventLike, slot: SlotSpec): Captured {
  const inputTokens = e.usage.inputTokens ?? 0;
  const outputTokens = e.usage.outputTokens ?? 0;
  const reasoningTokens = e.usage.outputTokenDetails.reasoningTokens ?? 0;
  const or = rec(e.finalStep.providerMetadata?.openrouter);
  const reported = rec(or?.usage)?.cost;
  let costUsd = 0;
  if (slot.provider === "openrouter") {
    costUsd =
      typeof reported === "number" && Number.isFinite(reported)
        ? reported
        : slot.price
          ? (inputTokens * slot.price.inPerM + outputTokens * slot.price.outPerM) / 1e6
          : 0;
  }
  return {
    finishReason: e.finishReason,
    modelReported: e.finalStep.response.modelId || slot.model,
    upstream: slot.provider.startsWith("openrouter") ? upstreamName(or?.provider) : null,
    usage: { inputTokens, outputTokens, reasoningTokens, costUsd },
  };
}

function outputFor(b: BuiltPrompt<unknown>) {
  return b.schema
    ? Output.object({ schema: jsonSchema(b.schema), name: b.schemaName })
    : Output.json();
}

type Providers = {
  orPaid?: ReturnType<typeof createOpenRouter>;
  orFree?: ReturnType<typeof createOpenRouter>;
  gemini?: ReturnType<typeof createGoogle>;
  groq?: ReturnType<typeof createGroq>;
};

/** The real caller. Provider clients are created once per config. */
export function createSlotCaller(cfg: LlmConfig, fetchImpl?: typeof fetch): SlotCaller {
  const p: Providers = {};
  const f = fetchImpl ? { fetch: fetchImpl } : {};
  const routing = cfg.orRequireDeny
    ? ({ zdr: true, data_collection: "deny", require_parameters: true } as const)
    : ({ zdr: true, require_parameters: true } as const);

  return async (slot, role, built, signal, capture) => {
    const maxOutputTokens = slot.maxOutputTokens[role];
    if (!maxOutputTokens) throw new Error("config:slot_has_no_output_cap");
    let latest: Captured | undefined;
    const onEnd = (e: EndEventLike) => {
      latest = captureFrom(e, slot);
      capture(latest);
    };
    const common = {
      instructions: built.instructions,
      prompt: built.prompt,
      output: outputFor(built),
      maxOutputTokens,
      maxRetries: 0,
      abortSignal: signal,
      onEnd,
    };
    let result: { output: unknown };
    switch (slot.provider) {
      case "openrouter":
      case "openrouter_free": {
        if (slot.reasoning.kind !== "openrouter") throw new Error("config:reasoning");
        const free = slot.provider === "openrouter_free";
        if (free && !slot.model.endsWith(":free")) throw new Error("config:key_b_needs_free_id");
        const apiKey = free ? cfg.openrouterFreeKey : cfg.openrouterKey;
        if (!apiKey) throw new Error("config:missing_key");
        if (free) p.orFree ??= createOpenRouter({ apiKey, compatibility: "strict", ...f });
        else p.orPaid ??= createOpenRouter({ apiKey, compatibility: "strict", ...f });
        const client = (free ? p.orFree : p.orPaid) as ReturnType<typeof createOpenRouter>;
        result = await generateText({
          ...common,
          model: client.chat(slot.model, {
            provider: routing,
            // Key B sends the same provider object but no plugins (3.2).
            ...(free ? {} : { plugins: [{ id: "response-healing" as const }] }),
            reasoning: { effort: slot.reasoning.effort },
            structuredOutputs: { strict: true },
          }),
        });
        break;
      }
      case "gemini": {
        if (!cfg.geminiKey) throw new Error("config:missing_key");
        p.gemini ??= createGoogle({ apiKey: cfg.geminiKey, ...f });
        result = await generateText({
          ...common,
          model: p.gemini(slot.model),
          providerOptions: {
            google: {
              structuredOutputs: true,
              thinkingConfig: { thinkingLevel: "low", includeThoughts: false },
            },
          },
        });
        break;
      }
      case "groq": {
        if (!cfg.groqKey) throw new Error("config:missing_key");
        if (slot.reasoning.kind !== "groq") throw new Error("config:reasoning");
        p.groq ??= createGroq({ apiKey: cfg.groqKey, ...f });
        result = await generateText({
          ...common,
          model: p.groq(slot.model),
          providerOptions: {
            groq: {
              structuredOutputs: true,
              strictJsonSchema: true,
              reasoningEffort: "low",
              ...(slot.reasoning.hidden ? { reasoningFormat: "hidden" } : {}),
            },
          },
        });
        break;
      }
    }
    const output = result.output;
    const cap = latest as Captured | undefined;
    return {
      output,
      finishReason: cap?.finishReason ?? "stop",
      modelReported: cap?.modelReported ?? slot.model,
      upstream: cap?.upstream ?? null,
      usage: cap?.usage ?? { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, costUsd: 0 },
    };
  };
}
