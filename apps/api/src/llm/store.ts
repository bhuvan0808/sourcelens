import { adminClient } from "../db/clients.js";
import { log } from "../lib/log.js";
import type { CircuitStore, ModelUsageRow, Outcome, QuotaStore } from "./types.js";

// Service-table access for the model layer: provider_circuits, provider_quota, budget_state,
// app_config and model_usage (docs/DECISIONS.md 8.7 to 8.9). None of these tables has an owner
// column or any content; the only owner-scoped call is consume_usage for the caller's own
// free-answer allowance, keyed on the verified user ID the route passed in (invariant 1).
// Everything goes through adminClient(), like a repository module.

const CACHE_MS = 15_000;

export interface KillSwitches {
  asking: boolean;
  ingest: boolean;
  paid: boolean;
  free: boolean;
}

export interface BudgetRow {
  provider: "openrouter" | "openrouter_free";
  limitUsd: number | null;
  limitRemainingUsd: number | null;
  usageUsd: number | null;
  freeRequestsLimit: number | null;
  freeRequestsRemaining: number | null;
  refreshedAt: Date | null;
}

/** Everything the chain and the budget need from storage. Tests use memoryStore(). */
export interface LlmStore extends CircuitStore, QuotaStore {
  /** Opens a circuit and returns the consecutive failure count after this one. */
  open(scope: string, outcome: Outcome, until: Date): Promise<void>;
  failures(scope: string): Promise<number>;
  reserveWithLimits(
    scope: string,
    dayKey: string,
    requests: number,
    tokens: number,
    maxRequests: number | null,
    maxTokens: number | null,
  ): Promise<boolean>;
  killSwitches(): Promise<KillSwitches>;
  recordUsage(row: ModelUsageRow): Promise<void>;
  dailySpend(provider: string): Promise<number>;
  costSince(provider: string, since: Date): Promise<number>;
  budgetRow(provider: "openrouter" | "openrouter_free"): Promise<BudgetRow | null>;
  /** Takes the refresh lease (at most once per `leaseMs` across instances). */
  takeRefreshLease(provider: "openrouter" | "openrouter_free", leaseMs: number): Promise<boolean>;
  saveBudget(row: BudgetRow): Promise<void>;
  consumeFreeAnswer(ownerId: string, limit: number): Promise<boolean>;
}

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const flag = (v: unknown) => v === true || v === "true";

// ---------------------------------------------------------------------------------------------
// Postgres implementation.

type CircuitCache = { at: number; rows: Map<string, { openUntil: number; failures: number }> };

export function dbStore(): LlmStore {
  let circuits: CircuitCache | undefined;
  let switches: { at: number; value: KillSwitches } | undefined;

  async function loadCircuits(): Promise<CircuitCache["rows"]> {
    if (circuits && Date.now() - circuits.at < CACHE_MS) return circuits.rows;
    const { data, error } = await adminClient()
      .from("provider_circuits")
      .select("scope, open_until, consecutive_failures");
    if (error) throw new Error(`db:circuits:${error.code}`);
    const rows = new Map<string, { openUntil: number; failures: number }>();
    for (const r of data ?? []) {
      rows.set(r.scope, {
        openUntil: r.open_until ? Date.parse(r.open_until) : 0,
        failures: r.consecutive_failures,
      });
    }
    circuits = { at: Date.now(), rows };
    return rows;
  }

  return {
    async isOpen(scope) {
      const row = (await loadCircuits()).get(scope);
      return row !== undefined && row.openUntil > Date.now();
    },
    async failures(scope) {
      return (await loadCircuits()).get(scope)?.failures ?? 0;
    },
    async open(scope, outcome, until) {
      const db = adminClient();
      const { data: current } = await db
        .from("provider_circuits")
        .select("open_until, consecutive_failures")
        .eq("scope", scope)
        .maybeSingle();
      const prevUntil = current?.open_until ? Date.parse(current.open_until) : 0;
      const keep = Math.max(prevUntil, until.getTime());
      const failures = (current?.consecutive_failures ?? 0) + 1;
      const { error } = await db.from("provider_circuits").upsert({
        scope,
        open_until: new Date(keep).toISOString(),
        reason: outcome,
        consecutive_failures: failures,
        updated_at: new Date().toISOString(),
      });
      if (error) throw new Error(`db:circuit_open:${error.code}`);
      circuits?.rows.set(scope, { openUntil: keep, failures });
      log.warn("llm.circuit_open", { scope, reason: outcome, untilMs: keep - Date.now() });
    },
    async success(scope) {
      const cached = circuits?.rows.get(scope);
      if (cached && cached.failures === 0 && cached.openUntil <= Date.now()) return;
      const { error } = await adminClient()
        .from("provider_circuits")
        .update({ open_until: null, consecutive_failures: 0, updated_at: new Date().toISOString() })
        .eq("scope", scope);
      if (error) throw new Error(`db:circuit_close:${error.code}`);
      circuits?.rows.set(scope, { openUntil: 0, failures: 0 });
    },
    async reserve(scope, dayKey, requests, tokens) {
      return this.reserveWithLimits(scope, dayKey, requests, tokens, null, null);
    },
    async reserveWithLimits(scope, dayKey, requests, tokens, maxRequests, maxTokens) {
      const { data, error } = await adminClient().rpc("reserve_quota", {
        p_scope: scope,
        p_day_key: dayKey,
        p_requests: requests,
        p_tokens: tokens,
        // The SQL function treats null as "no limit"; the generated types say number.
        p_max_requests: maxRequests as number,
        p_max_tokens: maxTokens as number,
      });
      if (error) throw new Error(`db:reserve_quota:${error.code}`);
      return data === true;
    },
    async killSwitches() {
      if (switches && Date.now() - switches.at < CACHE_MS) return switches.value;
      const { data, error } = await adminClient().from("app_config").select("key, value");
      if (error) throw new Error(`db:app_config:${error.code}`);
      const map = new Map((data ?? []).map((r) => [r.key, r.value]));
      // A missing row counts as off: kill switches fail closed.
      const value: KillSwitches = {
        asking: flag(map.get("asking_enabled")),
        ingest: flag(map.get("ingest_enabled")),
        paid: flag(map.get("paid_enabled")),
        free: flag(map.get("free_enabled")),
      };
      switches = { at: Date.now(), value };
      return value;
    },
    async recordUsage(row) {
      const { error } = await adminClient()
        .from("model_usage")
        .insert({
          provider: row.provider,
          slot: row.slot,
          model_requested: row.modelRequested,
          model: row.model,
          upstream: row.upstream,
          privacy: row.privacy,
          role: row.role,
          input_tokens: row.inputTokens,
          output_tokens: row.outputTokens,
          reasoning_tokens: row.reasoningTokens,
          cost_usd: row.costUsd,
          latency_ms: Math.round(row.latencyMs),
          outcome: row.outcome,
          http_status: row.httpStatus,
          limit_source: row.limitSource,
          run_id: row.runId,
          job_id: row.jobId,
          document_ids: [...row.documentIds],
        });
      if (error) throw new Error(`db:model_usage:${error.code}`);
    },
    async dailySpend(provider) {
      const { data, error } = await adminClient().rpc("daily_spend", { p_provider: provider });
      if (error) throw new Error(`db:daily_spend:${error.code}`);
      return Number(data ?? 0);
    },
    async costSince(provider, since) {
      const { data, error } = await adminClient()
        .from("model_usage")
        .select("cost_usd")
        .eq("provider", provider)
        .gte("created_at", since.toISOString())
        .gt("cost_usd", 0);
      if (error) throw new Error(`db:cost_since:${error.code}`);
      return (data ?? []).reduce((sum, r) => sum + Number(r.cost_usd), 0);
    },
    async budgetRow(provider) {
      const { data, error } = await adminClient()
        .from("budget_state")
        .select("*")
        .eq("provider", provider)
        .maybeSingle();
      if (error) throw new Error(`db:budget_state:${error.code}`);
      if (!data) return null;
      return {
        provider,
        limitUsd: num(data.limit_usd),
        limitRemainingUsd: num(data.limit_remaining_usd),
        usageUsd: num(data.usage_usd),
        freeRequestsLimit: num(data.free_requests_limit),
        freeRequestsRemaining: num(data.free_requests_remaining),
        refreshedAt: data.refreshed_at ? new Date(data.refreshed_at) : null,
      };
    },
    async takeRefreshLease(provider, leaseMs) {
      const db = adminClient();
      const now = new Date();
      await db
        .from("budget_state")
        .upsert({ provider }, { onConflict: "provider", ignoreDuplicates: true });
      const { data, error } = await db
        .from("budget_state")
        .update({ refresh_lease_until: new Date(now.getTime() + leaseMs).toISOString() })
        .eq("provider", provider)
        .or(`refresh_lease_until.is.null,refresh_lease_until.lt.${now.toISOString()}`)
        .select("provider");
      if (error) throw new Error(`db:budget_lease:${error.code}`);
      return (data ?? []).length > 0;
    },
    async saveBudget(row) {
      const { error } = await adminClient()
        .from("budget_state")
        .upsert({
          provider: row.provider,
          limit_usd: row.limitUsd,
          limit_remaining_usd: row.limitRemainingUsd,
          usage_usd: row.usageUsd,
          free_requests_limit: row.freeRequestsLimit,
          free_requests_remaining: row.freeRequestsRemaining,
          refreshed_at: row.refreshedAt?.toISOString() ?? null,
          updated_at: new Date().toISOString(),
        });
      if (error) throw new Error(`db:budget_save:${error.code}`);
    },
    async consumeFreeAnswer(ownerId, limit) {
      const { data, error } = await adminClient().rpc("consume_usage", {
        p_owner_id: ownerId,
        p_metric: "free_answers",
        p_amount: 1,
        p_limit: limit,
      });
      if (error) throw new Error(`db:consume_usage:${error.code}`);
      return data !== null && data !== undefined;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// In-memory implementation for unit tests and AI_MOCK runs without a database.

export function memoryStore(init: Partial<{ switches: KillSwitches; budget: BudgetRow[] }> = {}) {
  const circuits = new Map<string, { openUntil: number; failures: number; reason: Outcome }>();
  const quota = new Map<string, { requests: number; tokens: number }>();
  const usage: ModelUsageRow[] = [];
  const budget = new Map((init.budget ?? []).map((b) => [b.provider, b]));
  const freeAnswers = new Map<string, number>();
  let switches: KillSwitches = init.switches ?? {
    asking: true,
    ingest: true,
    paid: true,
    free: true,
  };
  const store: LlmStore & {
    usage: ModelUsageRow[];
    circuits: typeof circuits;
    setSwitches(s: Partial<KillSwitches>): void;
  } = {
    usage,
    circuits,
    setSwitches(s) {
      switches = { ...switches, ...s };
    },
    async isOpen(scope) {
      return (circuits.get(scope)?.openUntil ?? 0) > Date.now();
    },
    async failures(scope) {
      return circuits.get(scope)?.failures ?? 0;
    },
    async open(scope, outcome, until) {
      const prev = circuits.get(scope);
      circuits.set(scope, {
        openUntil: Math.max(prev?.openUntil ?? 0, until.getTime()),
        failures: (prev?.failures ?? 0) + 1,
        reason: outcome,
      });
    },
    async success(scope) {
      circuits.delete(scope);
    },
    async reserve(scope, dayKey, requests, tokens) {
      return store.reserveWithLimits(scope, dayKey, requests, tokens, null, null);
    },
    async reserveWithLimits(scope, dayKey, requests, tokens, maxRequests, maxTokens) {
      const key = `${scope}|${dayKey}`;
      const cur = quota.get(key) ?? { requests: 0, tokens: 0 };
      if (maxRequests !== null && cur.requests + requests > maxRequests) return false;
      if (maxTokens !== null && cur.tokens + tokens > maxTokens) return false;
      quota.set(key, { requests: cur.requests + requests, tokens: cur.tokens + tokens });
      return true;
    },
    async killSwitches() {
      return switches;
    },
    async recordUsage(row) {
      usage.push(row);
    },
    async dailySpend(provider) {
      return usage.filter((u) => u.provider === provider).reduce((s, u) => s + u.costUsd, 0);
    },
    async costSince(provider) {
      return usage.filter((u) => u.provider === provider).reduce((s, u) => s + u.costUsd, 0);
    },
    async budgetRow(provider) {
      return budget.get(provider) ?? null;
    },
    async takeRefreshLease() {
      return true;
    },
    async saveBudget(row) {
      budget.set(row.provider, row);
    },
    async consumeFreeAnswer(ownerId, limit) {
      const n = (freeAnswers.get(ownerId) ?? 0) + 1;
      if (n > limit) return false;
      freeAnswers.set(ownerId, n);
      return true;
    },
  };
  return store;
}

export type MemoryStore = ReturnType<typeof memoryStore>;

let current: LlmStore | undefined;

/** The process-wide store: Postgres, unless a test installed another. */
export function llmStore(): LlmStore {
  if (!current) current = dbStore();
  return current;
}

/** Test hook. */
export function setLlmStoreForTests(store: LlmStore | undefined): void {
  current = store;
}
