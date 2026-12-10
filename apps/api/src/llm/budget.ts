import type { BudgetState } from "@sourcelens/shared";
import { log } from "../lib/log.js";
import {
  affordable,
  type BudgetLimits,
  decidePaidMode,
  estimateUsd,
  overlapStart,
  type PaidModeDecision,
  parseKeyResponse,
  remainingUsd,
} from "./budget-math.js";
import { type LlmConfig, llmConfig } from "./config.js";
import { buildSlots, keyScope, modelScope } from "./models.js";
import { type LlmStore, llmStore } from "./store.js";
import type { BudgetGuard, ModelUsageRow, PaidMode, PausedReason, SlotSpec } from "./types.js";

// Budget guard (docs/DECISIONS.md 3.3, 4.5, 8.9). Key A's remaining budget comes from
// GET /api/v1/key (refresh, at most once a minute across instances) minus recorded costs since
// the reading, including a 10-minute overlap because /key lags (day-1 results 5.5).

const KEY_URL = "https://openrouter.ai/api/v1/key";
const REFRESH_LEASE_MS = 60_000;
const REFRESH_TIMEOUT_MS = 10_000;

/** A loggable code for an error: our own "db:…" codes, else the error's class name. */
export function errorCode(err: unknown): string {
  if (err instanceof Error) return /^db:[\w:]+$/.test(err.message) ? err.message : err.name;
  return "unknown";
}

function limits(cfg: LlmConfig): BudgetLimits {
  return {
    dailyBudgetUsd: cfg.dailyBudgetUsd,
    paidFloorUsd: cfg.paidFloorUsd,
    economyBelowUsd: cfg.economyBelowUsd,
  };
}

async function readKey(apiKey: string, fetchImpl: typeof fetch) {
  const res = await fetchImpl(KEY_URL, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
  });
  if (!res.ok) return { status: res.status, reading: null };
  return { status: res.status, reading: parseKeyResponse(await res.json().catch(() => null)) };
}

export interface BudgetDeps {
  store?: LlmStore;
  cfg?: LlmConfig;
  fetch?: typeof fetch;
}

export interface BudgetGuardFull extends BudgetGuard {
  paidModeDetail(): Promise<PaidModeDecision>;
  remaining(): Promise<number | null>;
}

export function createBudgetGuard(deps: BudgetDeps = {}): BudgetGuardFull {
  const store = () => deps.store ?? llmStore();
  const cfg = () => deps.cfg ?? llmConfig();
  const fetchImpl = deps.fetch ?? fetch;

  async function refreshOne(provider: "openrouter" | "openrouter_free", apiKey: string) {
    const s = store();
    if (!(await s.takeRefreshLease(provider, REFRESH_LEASE_MS))) return;
    const started = Date.now();
    try {
      const { status, reading } = await readKey(apiKey, fetchImpl);
      if (!reading) {
        // 429 and other failures keep the lease: the next try is a minute later.
        log.warn("llm.budget_refresh_failed", { provider, status });
        return;
      }
      await s.saveBudget({ provider, ...reading, refreshedAt: new Date() });
      log.info("llm.budget_refreshed", {
        provider,
        limitSet: reading.limitUsd !== null,
        latencyMs: Date.now() - started,
      });
    } catch (err) {
      log.warn("llm.budget_refresh_failed", { provider, error: errorCode(err) });
    }
  }

  async function remaining(): Promise<number | null> {
    const row = await store().budgetRow("openrouter");
    if (!row || row.limitRemainingUsd === null || !row.refreshedAt) return null;
    const spent = await store().costSince("openrouter", overlapStart(row.refreshedAt));
    return remainingUsd(row.limitRemainingUsd, spent);
  }

  const guard: BudgetGuardFull = {
    async refresh() {
      const c = cfg();
      if (c.aiMock) return;
      const jobs: Promise<void>[] = [];
      if (c.openrouterKey) jobs.push(refreshOne("openrouter", c.openrouterKey));
      if (c.openrouterFreeKey) jobs.push(refreshOne("openrouter_free", c.openrouterFreeKey));
      await Promise.all(jobs);
    },
    remaining,
    async paidModeDetail() {
      const c = cfg();
      if (c.aiMock) return { mode: "full", pausedReason: null };
      const s = store();
      const switches = await s.killSwitches();
      if (!c.openrouterKey) return { mode: "off", pausedReason: "disabled" };
      let row = await s.budgetRow("openrouter");
      if (!row?.refreshedAt) {
        await guard.refresh();
        row = await s.budgetRow("openrouter");
      } else if (Date.now() - row.refreshedAt.getTime() > REFRESH_LEASE_MS) {
        // Stale: refresh in the background; this call uses the reading it has.
        void guard.refresh().catch(() => undefined);
      }
      const [keyOpen, daily, rem] = await Promise.all([
        s.isOpen("key:openrouter"),
        s.dailySpend("openrouter"),
        remaining(),
      ]);
      return decidePaidMode(
        {
          paidEnabled: switches.paid,
          limitUsd: row?.limitUsd ?? null,
          keyCircuitOpen: keyOpen,
          remainingUsd: rem,
          dailySpendUsd: daily,
        },
        limits(c),
      );
    },
    async paidMode(): Promise<PaidMode> {
      return (await guard.paidModeDetail()).mode;
    },
    async canAfford(slot: SlotSpec, inputTokens: number, maxOutputTokens: number) {
      if (slot.provider !== "openrouter") return true;
      if (cfg().aiMock) return true;
      const estimate = estimateUsd(slot, inputTokens, maxOutputTokens);
      const [rem, daily] = await Promise.all([remaining(), store().dailySpend("openrouter")]);
      return affordable(estimate, rem, daily, limits(cfg()));
    },
    async record(row: ModelUsageRow) {
      await store().recordUsage(row);
    },
  };
  return guard;
}

let defaultGuard: BudgetGuardFull | undefined;

export function budgetGuard(): BudgetGuardFull {
  if (!defaultGuard) defaultGuard = createBudgetGuard();
  return defaultGuard;
}

/** Called by /internal/cron/tick (A) and by paidMode when no reading exists. */
export async function refresh(): Promise<void> {
  await budgetGuard().refresh();
}

export interface BudgetStatus {
  state: BudgetState;
  pausedReason: Exclude<PausedReason, "user_quota"> | null;
}

/**
 * Whether some free writer slot could run now for this caller (key set, kill switch on, circuits
 * closed). It counts only what the chain would call: a key B slot needs a `:free` model (3.2),
 * and a Gemini slot counts only for a caller who may use Gemini (3.5 geminiAllowed). Without a
 * caller, Gemini is not counted: the answer fails closed.
 */
export async function anyFreeWriterOpen(
  store: LlmStore = llmStore(),
  cfg: LlmConfig = llmConfig(),
  caller: { geminiAllowed?: boolean } = {},
): Promise<boolean> {
  if (cfg.aiMock) return true;
  if (!(await store.killSwitches()).free) return false;
  for (const slot of buildSlots(cfg)) {
    if (slot.tier !== "free" || !slot.roles.includes("writer")) continue;
    if (!hasKey(slot, cfg)) continue;
    if (slot.provider === "gemini" && !(cfg.geminiFreeEnabled && caller.geminiAllowed === true)) {
      continue;
    }
    const key = keyScope(slot);
    if (key && (await store.isOpen(key))) continue;
    if (await store.isOpen(modelScope(slot))) continue;
    return true;
  }
  return false;
}

export function hasKey(slot: SlotSpec, cfg: LlmConfig): boolean {
  switch (slot.provider) {
    case "openrouter":
      return cfg.openrouterKey !== undefined;
    case "openrouter_free":
      return cfg.openrouterFreeKey !== undefined && slot.model.endsWith(":free");
    case "gemini":
      return cfg.geminiKey !== undefined;
    case "groq":
      return cfg.groqKey !== undefined;
  }
}

/** Budget state and paused reason for GET /usage and the /ask guard (4.2). */
export async function getBudgetStatus(
  caller: { geminiAllowed?: boolean } = {},
): Promise<BudgetStatus> {
  try {
    const { mode, pausedReason } = await budgetGuard().paidModeDetail();
    if (mode !== "off") return { state: "ok", pausedReason: null };
    const reason = pausedReason === "user_quota" ? null : pausedReason;
    return {
      state: (await anyFreeWriterOpen(llmStore(), llmConfig(), caller))
        ? "primary_exhausted"
        : "all_exhausted",
      pausedReason: reason,
    };
  } catch (err) {
    // Fail closed: a storage error reads as "nothing available", never as "ok".
    log.error("llm.budget_status_failed", { error: errorCode(err) });
    return { state: "all_exhausted", pausedReason: "disabled" };
  }
}

/**
 * Whether the paid primary budget is still available ("ok", "primary_exhausted" or
 * "all_exhausted"). Kept with this signature for GET /usage; getBudgetStatus() adds pausedReason.
 */
export async function getBudgetState(): Promise<BudgetState> {
  return (await getBudgetStatus()).state;
}
