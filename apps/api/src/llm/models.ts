import type { LlmConfig } from "./config.js";
import type { Family, PrivacyClass, Role, SlotSpec } from "./types.js";

// Slots, families and the privacy map (docs/DECISIONS.md 3.1, 3.2; day-1 results 5.2 and 5.3).

// ---------------------------------------------------------------------------------------------
// Families: one pattern table on the model ID, for configured and reported IDs alike (3.1).

const FAMILY_PATTERNS: ReadonlyArray<readonly [RegExp, Family]> = [
  [/^(google\/|gemini-|gemma-)/i, "google"],
  [/^(openai\/|gpt-)/i, "openai"],
  [/^(anthropic\/|claude-)/i, "anthropic"],
  [/^(qwen\/|qwen)/i, "alibaba"],
  [/^(meta\/|muse-)|llama/i, "meta"],
];

/** The family of a model ID, or null if no pattern matches. */
export function familyOf(modelId: string): Family | null {
  for (const [re, family] of FAMILY_PATTERNS) if (re.test(modelId)) return family;
  return null;
}

/** Families that wrote an output: the slot's own and the reported model's (3.5 judge rule). */
export function writerFamilies(slot: SlotSpec, modelReported: string): Family[] {
  const reported = familyOf(modelReported);
  return reported && reported !== slot.family ? [slot.family, reported] : [slot.family];
}

// ---------------------------------------------------------------------------------------------
// Privacy map, keyed on (model, upstream) for OpenRouter (day-1 results 5.2, 5.3).

const OPENROUTER_PRIVACY: Readonly<Record<string, PrivacyClass>> = {
  "openai/gpt-6-luna|OpenAI": "safety_retention",
  "openai/gpt-6-luna|Azure": "zdr",
  "anthropic/claude-haiku-5.5|Google": "zdr",
  "google/gemini-4-hydrogen|Google": "safety_retention",
  "google/gemini-3.1-flash-lite|Google": "safety_retention",
  "meta/muse-ember-1.1:free|Google": "safety_retention",
};

/** Class of an OpenRouter call by model and upstream. An unknown pair counts as safety_retention. */
export function openrouterPrivacy(model: string, upstream: string | null): PrivacyClass {
  if (!upstream) return "safety_retention";
  return OPENROUTER_PRIVACY[`${model}|${upstream}`] ?? "safety_retention";
}

/** Class of a finished call on a slot. */
export function privacyFor(
  slot: SlotSpec,
  upstream: string | null,
  groqZdrConfirmed: boolean,
): PrivacyClass {
  switch (slot.provider) {
    case "openrouter":
    case "openrouter_free":
      return upstream ? openrouterPrivacy(slot.model, upstream) : slot.privacy;
    case "gemini":
      return "may_train";
    case "groq":
      return groqZdrConfirmed ? "zdr" : "retained";
  }
}

const PRIVACY_RANK: Readonly<Record<PrivacyClass, number>> = {
  may_train: 0,
  retained: 1,
  safety_retention: 2,
  zdr: 3,
};

/** The weakest of several classes (4.5 provenance). */
export function weakestPrivacy(classes: readonly PrivacyClass[]): PrivacyClass {
  let out: PrivacyClass = "zdr";
  for (const c of classes) if (PRIVACY_RANK[c] < PRIVACY_RANK[out]) out = c;
  return out;
}

// ---------------------------------------------------------------------------------------------
// Prices (3.1, USD per million tokens). An unknown paid model is priced as the dearest one, so
// canAfford fails closed.

const PRICES: Readonly<Record<string, { inPerM: number; outPerM: number }>> = {
  "openai/gpt-6-luna": { inPerM: 0.1, outPerM: 0.5 },
  "anthropic/claude-haiku-5.5": { inPerM: 0.1, outPerM: 0.5 },
  "google/gemini-4-hydrogen": { inPerM: 1.5, outPerM: 7.5 },
  "google/gemini-3.1-flash-lite": { inPerM: 0.25, outPerM: 1.5 },
};
const UNKNOWN_PRICE = { inPerM: 2.7, outPerM: 13.5 };

function priceOf(model: string) {
  return PRICES[model] ?? UNKNOWN_PRICE;
}

function defaultOrPrivacy(model: string): PrivacyClass {
  return model === "anthropic/claude-haiku-5.5" ? "zdr" : "safety_retention";
}

function requireFamily(model: string): Family {
  const f = familyOf(model);
  if (!f) throw new Error(`config: model id matches no family pattern (${model.length} chars)`);
  return f;
}

// ---------------------------------------------------------------------------------------------
// Slots (3.1, 3.2).

type PaidArgs = {
  id: string;
  model: string;
  roles: readonly Role[];
  maxOut: Partial<Record<Role, number>>;
  maxIn: number;
  evidence: number;
  enumIds: number;
  effort: "none" | "minimal" | "low";
};

function paid(a: PaidArgs): SlotSpec {
  return {
    id: a.id,
    provider: "openrouter",
    model: a.model,
    family: requireFamily(a.model),
    tier: "paid",
    privacy: defaultOrPrivacy(a.model),
    roles: a.roles,
    maxOutputTokens: a.maxOut,
    maxInputTokens: a.maxIn,
    evidenceTokens: a.evidence,
    maxEnumIds: a.enumIds,
    geoRestricted: false,
    price: priceOf(a.model),
    reasoning: { kind: "openrouter", effort: a.effort },
  };
}

/** Every slot the configuration defines, before eligibility, circuits or keys are considered. */
export function buildSlots(cfg: LlmConfig): SlotSpec[] {
  const m = cfg.models;
  const groqPrivacy: PrivacyClass = cfg.groqZdrConfirmed ? "zdr" : "retained";
  const slots: SlotSpec[] = [
    paid({
      id: "or-planner",
      model: m.orPlanner,
      roles: ["planner"],
      maxOut: { planner: 400 },
      maxIn: 4_000,
      evidence: 0,
      enumIds: 0,
      effort: "none",
    }),
    paid({
      id: "or-writer",
      model: m.orWriter,
      roles: ["writer"],
      maxOut: { writer: 2_500 },
      maxIn: 12_000,
      evidence: 6_000,
      enumIds: 128,
      effort: "low",
    }),
    ...m.orWriterFallbacks.map((model, i) =>
      paid({
        id: `or-writer-fb${i + 1}`,
        model,
        roles: ["writer"],
        maxOut: { writer: 2_500 },
        maxIn: 12_000,
        evidence: 6_000,
        enumIds: 128,
        effort: "low",
      }),
    ),
    paid({
      id: "or-judge",
      model: m.orJudge,
      roles: ["judge", "brief_judge"],
      // judge 3,000: a document tool sends up to 18 sentences in one batch, and with reasoning
      // "low" the default judge spent 1,000 to 1,500 tokens thinking; at 2,000 a 15-sentence
      // summary batch was cut off (invalid_output, 2,000 tokens billed, the fallback judge ran).
      maxOut: { judge: 3_000, brief_judge: 2_000 },
      maxIn: 8_000,
      evidence: 0,
      enumIds: 0,
      effort: "low",
    }),
    ...m.orJudgeFallbacks.map((model, i) =>
      paid({
        id: `or-judge-fb${i + 1}`,
        model,
        roles: ["judge", "brief_judge"],
        maxOut: { judge: 1_200, brief_judge: 1_200 },
        maxIn: 8_000,
        evidence: 0,
        enumIds: 0,
        effort: "minimal",
      }),
    ),
    paid({
      id: "or-judge-economy",
      model: m.orJudgeBudget,
      roles: ["judge", "brief_judge"],
      maxOut: { judge: 1_200, brief_judge: 1_200 },
      maxIn: 8_000,
      evidence: 0,
      enumIds: 0,
      effort: "low",
    }),
    paid({
      id: "or-brief",
      model: m.orBrief,
      roles: ["brief_writer"],
      maxOut: { brief_writer: 3_000 },
      maxIn: 12_000,
      evidence: 10_000,
      enumIds: 128,
      effort: "low",
    }),
    {
      id: "or-free",
      provider: "openrouter_free",
      model: m.orFree,
      family: requireFamily(m.orFree),
      tier: "free",
      privacy: "safety_retention",
      roles: ["writer", "judge"],
      // writer 4,000 (as the Gemini slots): a document tool's draft runs to 16 to 18 sentences
      // with quotes, and at 2,500 a real summary draft was cut off (invalid_output). Free model,
      // so no cost; about 12 s at the speed seen, inside the writer's 25 s attempt cap.
      maxOutputTokens: { writer: 4_000, judge: 1_500 },
      maxInputTokens: 12_000,
      evidenceTokens: 6_000,
      maxEnumIds: 64,
      geoRestricted: false,
      quotaScope: "openrouter_free",
      reasoning: { kind: "openrouter", effort: "low" },
    },
    {
      id: "gemini-a",
      provider: "gemini",
      model: m.geminiWriter,
      family: requireFamily(m.geminiWriter),
      tier: "free",
      privacy: "may_train",
      roles: ["writer"],
      maxOutputTokens: { writer: 4_096 },
      maxInputTokens: 12_000,
      evidenceTokens: 6_000,
      maxEnumIds: 64,
      geoRestricted: true,
      quotaScope: `gemini:${m.geminiWriter}`,
      reasoning: { kind: "gemini" },
    },
    {
      id: "gemini-b",
      provider: "gemini",
      model: m.geminiWriter2,
      family: requireFamily(m.geminiWriter2),
      tier: "free",
      privacy: "may_train",
      roles: ["writer", "judge"],
      maxOutputTokens: { writer: 4_096, judge: 1_500 },
      maxInputTokens: 12_000,
      evidenceTokens: 6_000,
      maxEnumIds: 64,
      geoRestricted: true,
      quotaScope: `gemini:${m.geminiWriter2}`,
      reasoning: { kind: "gemini" },
    },
    groq("groq-planner", m.groqPlanner, ["planner"], { planner: 600 }, 2_000, 0, 0, false),
    groq("groq-writer", m.groqWriter, ["writer"], { writer: 2_000 }, 5_000, 3_500, 64, false),
    // judge 2,000: a 15-sentence tool batch used the whole 1,200 (reasoning counts as output);
    // 5,000 in + 2,000 out stays under Groq's 7,500-token request ceiling.
    groq("groq-judge", m.groqJudge, ["judge"], { judge: 2_000 }, 5_000, 0, 0, true),
    groq("groq-judge-alt", m.groqJudgeAlt, ["judge"], { judge: 2_000 }, 5_000, 0, 0, false),
  ];
  for (const s of slots) if (s.provider === "groq") s.privacy = groqPrivacy;
  return slots;
}

function groq(
  id: string,
  model: string,
  roles: readonly Role[],
  maxOut: Partial<Record<Role, number>>,
  maxIn: number,
  evidence: number,
  enumIds: number,
  hidden: boolean,
): SlotSpec {
  return {
    id,
    provider: "groq",
    model,
    family: requireFamily(model),
    tier: "free",
    privacy: "retained",
    roles,
    maxOutputTokens: maxOut,
    maxInputTokens: maxIn,
    evidenceTokens: evidence,
    maxEnumIds: enumIds,
    geoRestricted: false,
    quotaScope: `groq:${model}`,
    reasoning: { kind: "groq", hidden },
  };
}

/** The model circuit scope of a slot (3.6). or-writer and or-brief share one. */
export function modelScope(slot: SlotSpec): string {
  const provider = slot.provider === "openrouter_free" ? "openrouter" : slot.provider;
  return `model:${provider}:${slot.model}`;
}

/** The key circuit scope of a slot, or null for providers without one. */
export function keyScope(slot: SlotSpec): string | null {
  if (slot.provider === "openrouter") return "key:openrouter";
  if (slot.provider === "openrouter_free") return "key:openrouter_free";
  return null;
}

/** Daily quota limits per scope (3.6). Gemini counts Pacific days; the rest UTC days. */
export function quotaLimits(
  scope: string,
  cfg: LlmConfig,
): { maxRequests: number | null; maxTokens: number | null } {
  if (scope === "openrouter_free")
    return { maxRequests: 1_000 - cfg.orFreeReserve, maxTokens: null };
  if (scope.startsWith("groq:")) return { maxRequests: 950, maxTokens: 190_000 };
  if (scope.startsWith("gemini:")) return { maxRequests: 480, maxTokens: null };
  return { maxRequests: null, maxTokens: null };
}

/** Estimated tokens for a character count (3.2): chars / 4, or chars / 3.5 for Groq. */
export function estimateTokens(chars: number, slot: SlotSpec): number {
  return Math.ceil(chars / (slot.provider === "groq" ? 3.5 : 4));
}
