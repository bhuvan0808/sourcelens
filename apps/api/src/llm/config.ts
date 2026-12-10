import { getEnv } from "../config/env.js";

// Model-layer settings (docs/DECISIONS.md section 12), read only from the validated getEnv() record
// and parsed with the documented defaults. Values are never logged.

export interface LlmConfig {
  openrouterKey: string | undefined;
  openrouterFreeKey: string | undefined;
  geminiKey: string | undefined;
  groqKey: string | undefined;
  groqZdrConfirmed: boolean;
  geminiFreeEnabled: boolean;
  orRequireDeny: boolean;
  models: {
    orPlanner: string;
    orWriter: string;
    orWriterFallbacks: string[];
    orJudge: string;
    orJudgeFallbacks: string[];
    orJudgeBudget: string;
    orBrief: string;
    orFree: string;
    geminiWriter: string;
    geminiWriter2: string;
    groqPlanner: string;
    groqWriter: string;
    groqJudge: string;
    groqJudgeAlt: string;
  };
  dailyBudgetUsd: number;
  paidFloorUsd: number;
  economyBelowUsd: number;
  orFreeReserve: number;
  answerDeadlineMs: number;
  maxModelCalls: number;
  aiMock: boolean;
  /** AI_MOCK test hooks ([mock:fail] and so on): AI_MOCK=1 and NODE_ENV is not production. */
  mockHooks: boolean;
  production: boolean;
  /** Development-only country override; null in production. */
  geoOverride: string | null;
}

type Source = Record<string, unknown>;

function raw(src: Source, name: string): string | undefined {
  const v = src[name];
  if (typeof v === "string") return v.trim() === "" ? undefined : v.trim();
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return undefined;
}

function str(src: Source, name: string, fallback: string): string {
  return raw(src, name) ?? fallback;
}

function list(src: Source, name: string, fallback: string): string[] {
  return str(src, name, fallback)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function num(src: Source, name: string, fallback: number): number {
  const v = raw(src, name);
  const n = v === undefined ? Number.NaN : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function bool(src: Source, name: string, fallback: boolean): boolean {
  const v = raw(src, name);
  if (v === undefined) return fallback;
  return v === "1" || v.toLowerCase() === "true";
}

/** Builds the config from an env-like record (tests pass one; production uses getEnv()). */
export function buildLlmConfig(src: Source): LlmConfig {
  const nodeEnv = str(src, "NODE_ENV", "development");
  const vercelEnv = raw(src, "VERCEL_ENV");
  const production = nodeEnv === "production" && vercelEnv !== "preview";
  const geo = raw(src, "FREE_TIER_GEO_OVERRIDE");
  return {
    openrouterKey: raw(src, "OPENROUTER_API_KEY"),
    openrouterFreeKey: raw(src, "OPENROUTER_FREE_API_KEY"),
    geminiKey: raw(src, "GEMINI_API_KEY"),
    groqKey: raw(src, "GROQ_API_KEY"),
    groqZdrConfirmed: bool(src, "GROQ_ZDR_CONFIRMED", false),
    geminiFreeEnabled: bool(src, "GEMINI_FREE_ENABLED", true),
    orRequireDeny: production ? true : bool(src, "OR_REQUIRE_DENY", true),
    models: {
      orPlanner: str(src, "OR_PLANNER_MODEL", "openai/gpt-6-luna"),
      orWriter: str(src, "OR_WRITER_MODEL", "openai/gpt-6-luna"),
      orWriterFallbacks: list(src, "OR_WRITER_FALLBACKS", "anthropic/claude-haiku-5.5"),
      orJudge: str(src, "OR_JUDGE_MODEL", "google/gemini-4-hydrogen"),
      orJudgeFallbacks: list(src, "OR_JUDGE_FALLBACKS", "google/gemini-3.1-flash-lite"),
      orJudgeBudget: str(src, "OR_JUDGE_BUDGET_MODEL", "anthropic/claude-haiku-5.5"),
      orBrief: str(src, "OR_BRIEF_MODEL", "openai/gpt-6-luna"),
      orFree: str(src, "OR_FREE_MODEL", "meta/muse-ember-1.1:free"),
      geminiWriter: str(src, "GEMINI_WRITER_MODEL", "gemini-3.5-flash-lite"),
      geminiWriter2: str(src, "GEMINI_WRITER2_MODEL", "gemini-3.1-flash-lite"),
      groqPlanner: str(src, "GROQ_PLANNER_MODEL", "openai/gpt-oss-20b"),
      groqWriter: str(src, "GROQ_WRITER_MODEL", "openai/gpt-oss-120b"),
      groqJudge: str(src, "GROQ_JUDGE_MODEL", "qwen/qwen3.8-27b"),
      groqJudgeAlt: str(src, "GROQ_JUDGE_ALT_MODEL", "openai/gpt-oss-120b"),
    },
    dailyBudgetUsd: num(src, "DAILY_BUDGET_USD", 1.0),
    paidFloorUsd: num(src, "PAID_FLOOR_USD", 0.25),
    economyBelowUsd: num(src, "ECONOMY_BELOW_USD", 1.0),
    orFreeReserve: num(src, "OR_FREE_RESERVE", 3),
    answerDeadlineMs: num(src, "ANSWER_DEADLINE_MS", 45_000),
    maxModelCalls: num(src, "MAX_MODEL_CALLS", 8),
    aiMock: !production && bool(src, "AI_MOCK", false),
    mockHooks: nodeEnv !== "production" && bool(src, "AI_MOCK", false),
    production,
    // DR 3.7: ignored whenever VERCEL_ENV is production, whatever NODE_ENV says.
    geoOverride: production || vercelEnv === "production" || !geo ? null : geo.toUpperCase(),
  };
}

let cached: LlmConfig | undefined;

export function llmConfig(): LlmConfig {
  if (!cached) cached = buildLlmConfig(getEnv() as unknown as Source);
  return cached;
}

/** Test hook. */
export function resetLlmConfigForTests(): void {
  cached = undefined;
}
