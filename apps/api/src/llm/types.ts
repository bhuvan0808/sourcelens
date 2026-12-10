// Provider-chain contract (docs/DECISIONS.md 4.2). Signatures only; llm/chain.ts implements
// ProviderChain and the answer graph, the brief job and the evaluation harness consume it.
import type { ModelProvider } from "@sourcelens/shared";
import type { JSONSchema7 } from "ai";

export type Role = "planner" | "writer" | "judge" | "brief_writer" | "brief_judge";
export type Family = "openai" | "anthropic" | "google" | "alibaba" | "meta";
export type PrivacyClass = "zdr" | "safety_retention" | "retained" | "may_train";
export type Tier = "paid" | "free";
export type PaidMode = "full" | "economy" | "off";
export type SchemaLevel = 0 | 1 | 2; // 0 enum IDs, 1 string IDs, 2 JSON mode without schema
export type Outcome =
  | "ok"
  | "wait"
  | "too_large"
  | "budget_exhausted"
  | "refused"
  | "quota_exhausted"
  | "config"
  | "unavailable"
  | "invalid_output"
  | "truncated"
  | "schema_rejected"
  | "deadline"
  | "aborted";

/** Why paid answering is off (3.7). `user_quota` is added by the /ask guard, not by the budget. */
export type PausedReason = "daily_cap" | "floor" | "disabled" | "user_quota";

/** Every outcome, for tests and the model_usage check constraint. */
export const OUTCOMES: readonly Outcome[] = [
  "ok",
  "wait",
  "too_large",
  "budget_exhausted",
  "refused",
  "quota_exhausted",
  "config",
  "unavailable",
  "invalid_output",
  "truncated",
  "schema_rejected",
  "deadline",
  "aborted",
];

/** Reasoning setting per slot (3.2). Exactly one of these is sent, by provider. */
export type ReasoningSetting =
  | { kind: "openrouter"; effort: "none" | "minimal" | "low" }
  | { kind: "gemini" }
  | { kind: "groq"; hidden: boolean };

export interface SlotSpec {
  id: string; // "or-writer", "groq-judge", ...
  provider: ModelProvider; // "openrouter" (key A), "openrouter_free" (key B), "gemini", "groq"
  model: string;
  family: Family;
  tier: Tier;
  privacy: PrivacyClass; // the class before the upstream is known (the weakest it can be)
  roles: readonly Role[];
  maxOutputTokens: Partial<Record<Role, number>>;
  maxInputTokens: number;
  evidenceTokens: number;
  maxEnumIds: number;
  geoRestricted: boolean; // true for Gemini free slots
  price?: { inPerM: number; outPerM: number }; // paid slots only
  quotaScope?: string; // "openrouter_free", "groq:openai/gpt-oss-120b", ...
  reasoning: ReasoningSetting;
}

export interface Eligibility {
  paidMode: PaidMode;
  freeAllowed: boolean;
  geminiAllowed: boolean;
  excludeFamilies: readonly Family[]; // judge: the writer's family
  ownerId: string;
  isGuest: boolean;
}

export interface CallContext {
  runId?: string;
  jobId?: string;
  documentIds: readonly string[]; // for model_usage and deletion receipts
  signal: AbortSignal; // run-level: client disconnect or deadline
  deadlineAt: number; // epoch ms
  reserveAfterMs: number; // time kept back for later steps
  eligibility: Eligibility;
  onFallback?: (slot: SlotSpec) => void; // emits step status "waiting", detail fallback
  onWait?: (waitMs: number) => void; // emits step status "waiting", detail waiting
  /**
   * Called once, just before the first free writer attempt (3.5 "free answer quota"). Returns
   * false when the caller's free-answer allowance is used up; free slots are then skipped.
   * When absent, llm/store.ts consumes `free_answers` for `eligibility.ownerId` itself.
   */
  consumeFreeAnswer?: () => Promise<boolean>;
  /** Attempts already spent in this run by earlier chain calls (MAX_MODEL_CALLS is per run). */
  callsSoFar?: number;
}

export interface BuiltPrompt<C> {
  instructions: string; // static; never contains document text (invariant 11)
  prompt: string; // boundary-delimited data block plus the question
  schema: JSONSchema7 | null; // null at level 2
  schemaName: string;
  inputTokensEstimate: number;
  context: C; // for example the idMap built for this attempt
}

export interface StructuredTask<T, C> {
  role: Role;
  build(slot: SlotSpec, level: SchemaLevel, shrink: boolean): BuiltPrompt<C> | null; // null: cannot fit this slot
  parse(raw: unknown, built: BuiltPrompt<C>): T; // Zod; throws InvalidOutputError
}

export interface CallUsage {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  costUsd: number;
}

export interface Attempt {
  slotId: string;
  outcome: Outcome;
  latencyMs: number;
  httpStatus?: number;
  limitSource?: string;
}

export interface ChainResult<T, C> {
  value: T;
  built: BuiltPrompt<C>;
  slot: SlotSpec;
  modelReported: string; // finalStep.response.modelId
  upstream: string | null; // providerMetadata.openrouter.provider
  usage: CallUsage;
  attempts: Attempt[];
  /** Privacy class of the endpoint that served the call (3.1 map on model plus upstream). */
  privacy: PrivacyClass;
  /**
   * Families that wrote this output: the slot's family and the family of the reported model.
   * Pass it as `excludeFamilies` when choosing the judge (3.5 family rule).
   */
  families: readonly Family[];
}

export type ChainFailure =
  | "consent_required"
  | "budget_reached"
  | "provider_unavailable"
  | "refused"
  | "no_independent_judge"
  | "deadline"
  | "aborted";

export class ChainExhaustedError extends Error {
  readonly role: Role;
  readonly reason: ChainFailure;
  readonly attempts: Attempt[];
  constructor(role: Role, reason: ChainFailure, attempts: Attempt[]) {
    super(`chain_exhausted:${role}:${reason}`);
    this.name = "ChainExhaustedError";
    this.role = role;
    this.reason = reason;
    this.attempts = attempts;
  }
}

/** Thrown by StructuredTask.parse when the model output fails our Zod check. Carries no content. */
export class InvalidOutputError extends Error {
  constructor(code = "invalid_output") {
    super(code);
    this.name = "InvalidOutputError";
  }
}

export interface Classified {
  outcome: Outcome;
  scope: "key" | "model" | "none";
  retryAfterMs?: number;
  openUntil?: Date;
  httpStatus?: number;
  limitSource?: string;
  /** Gemini 429 with neither QuotaFailure nor RetryInfo: the chain counts it per Pacific day. */
  bareGemini429?: boolean;
}

export interface ProviderChain {
  slotsFor(role: Role, e: Eligibility): SlotSpec[];
  run<T, C>(task: StructuredTask<T, C>, ctx: CallContext): Promise<ChainResult<T, C>>;
}

export interface BudgetGuard {
  paidMode(): Promise<PaidMode>;
  canAfford(slot: SlotSpec, inputTokens: number, maxOutputTokens: number): Promise<boolean>;
  record(row: ModelUsageRow): Promise<void>;
  refresh(): Promise<void>; // GET /api/v1/key for both keys, at most once a minute
}

export interface CircuitStore {
  isOpen(scope: string): Promise<boolean>;
  open(scope: string, outcome: Outcome, until: Date): Promise<void>;
  success(scope: string): Promise<void>;
}

export interface QuotaStore {
  reserve(scope: string, dayKey: string, requests: number, tokens: number): Promise<boolean>;
}

export interface ModelUsageRow {
  provider: ModelProvider;
  slot: string;
  modelRequested: string;
  model: string;
  upstream: string | null;
  privacy: PrivacyClass | null;
  role: Role;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  costUsd: number;
  latencyMs: number;
  outcome: Outcome;
  httpStatus: number | null;
  limitSource: string | null;
  runId: string | null;
  jobId: string | null;
  documentIds: readonly string[];
}
