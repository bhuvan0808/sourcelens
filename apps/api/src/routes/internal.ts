// Internal routes (DECISIONS.md 7.2, 9.1, 11): the job runner, the cron tick and the operator
// usage view. No user token: each route checks its own shared secret in constant time and answers
// 401 when the secret is wrong or not configured. Mounted before requireAuth by create-app.ts.
// Nothing here returns or logs document text, questions, answers or user ids.
import { getDeadline, waitUntil } from "@vercel/functions";
import { type Request, type RequestHandler, Router } from "express";
import { getEnv } from "../config/env.js";
import { adminClient } from "../db/clients.js";
import { kickRunner } from "../jobs/queue.js";
import { runSlice as defaultRunSlice, isSliceRunning } from "../jobs/runner.js";
import type { SliceContext } from "../jobs/types.js";
import { getAppConfig } from "../lib/app-config.js";
import { HttpError } from "../lib/errors.js";
import { log } from "../lib/log.js";
import { bearerMatches } from "../lib/secret.js";
import { refresh as refreshBudget } from "../llm/budget.js";

export const internalRouter: Router = Router();

function requireSecret(pick: () => string | undefined): RequestHandler {
  return (req, _res, next) => {
    if (!bearerMatches(req.get("authorization"), pick())) {
      throw new HttpError("unauthorized", "Not authorised.");
    }
    next();
  };
}

const runnerSecret = requireSecret(() => getEnv().JOB_RUNNER_SECRET);
const cronSecret = requireSecret(() => getEnv().CRON_SECRET);

// ---------- POST /internal/jobs/run ----------

/** A slice stops this long before the function deadline (7.1). */
export const SLICE_MARGIN_MS = 30_000;
/** Without a platform deadline (local, tests): a 300 s function minus the margin. */
export const LOCAL_SLICE_MS = 270_000;
/** The slice's signal aborts this long before the deadline, as a last resort after stopAt. */
export const ABORT_MARGIN_MS = 5_000;

/** stopAt and the hard abort time for one slice. Pure; exported for tests. */
export function sliceWindow(
  now: number,
  deadline: Date | undefined,
): {
  stopAt: number;
  abortAt: number;
} {
  const end = deadline ? deadline.getTime() : now + LOCAL_SLICE_MS + SLICE_MARGIN_MS;
  return { stopAt: end - SLICE_MARGIN_MS, abortAt: end - ABORT_MARGIN_MS };
}

type SliceRunner = (ctx: SliceContext) => Promise<unknown>;
let sliceRunner: SliceRunner = defaultRunSlice;
/**
 * This instance has a slice in progress: a second request answers 204 instead of claiming again.
 * runSlice keeps its own flag too (isSliceRunning) and chains the next slice itself after clearing
 * it (7.2, step 3); this one also covers the moment before runSlice starts and any replaced runner.
 */
let running = false;

/** Test hook: replace the slice function (null restores runSlice) and clear the running flag. */
export function setSliceRunnerForTests(fn: SliceRunner | null): void {
  sliceRunner = fn ?? defaultRunSlice;
  running = false;
}

async function runOneSlice(): Promise<void> {
  const started = Date.now();
  const { stopAt, abortAt } = sliceWindow(started, getDeadline());
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(0, abortAt - started));
  timer.unref?.();
  // runSlice chains the next slice (kickRunner, a network call) just before it returns. This flag is
  // cleared in the same tick the slice settles, so the chained request, which can only arrive
  // later, never meets a stale flag on this instance (7.2, step 3).
  try {
    await sliceRunner({ stopAt, signal: controller.signal });
  } catch (err) {
    log.error("job_slice_failed", { errorName: err instanceof Error ? err.name : "unknown" });
  } finally {
    running = false;
    clearTimeout(timer);
  }
  log.info("job_slice_done", { ms: Date.now() - started });
}

internalRouter.post("/jobs/run", runnerSecret, async (_req, res) => {
  const config = await getAppConfig();
  if (!config.ingest_enabled || running || isSliceRunning()) {
    res.status(204).end();
    return;
  }
  running = true;
  waitUntil(runOneSlice());
  res.status(202).json({ ok: true });
});

// ---------- GET /internal/cron/tick ----------

const DAY_MS = 86_400_000;

function isoAgo(now: number, days: number): string {
  return new Date(now - days * DAY_MS).toISOString();
}

/** One tick step; failures are logged by name and never stop the other steps. */
async function step(name: string, work: () => Promise<unknown>): Promise<boolean> {
  try {
    await work();
    return true;
  } catch (err) {
    log.warn("cron_step_failed", {
      step: name,
      errorName: err instanceof Error ? err.name : "unknown",
      errorCode: (err as { code?: string } | null)?.code,
    });
    return false;
  }
}

async function check<T extends { error: { code?: string } | null }>(query: PromiseLike<T>) {
  const { error } = await query;
  if (error) throw Object.assign(new Error("db_error"), { code: error.code });
}

internalRouter.get("/cron/tick", cronSecret, async (_req, res) => {
  const now = Date.now();
  const db = adminClient();
  const heartbeat = await step("heartbeat", () => check(db.rpc("touch_heartbeat")));
  await step("kick_runner", async () => kickRunner());
  await step("budget_refresh", () => refreshBudget());
  // Prunes (9.1): old model_usage rows that no longer name a document (8.7), old quota counters,
  // and circuits that have been closed for a week.
  await step("prune_model_usage", () =>
    check(
      db
        .from("model_usage")
        .delete()
        .lt("created_at", isoAgo(now, 30))
        // The empty array, as a PostgREST literal (eq would serialise [] as an empty string).
        .filter("document_ids", "eq", "{}"),
    ),
  );
  await step("prune_provider_quota", () =>
    check(db.from("provider_quota").delete().lt("updated_at", isoAgo(now, 3))),
  );
  await step("prune_circuits", () =>
    check(
      db
        .from("provider_circuits")
        .delete()
        .lt("updated_at", isoAgo(now, 7))
        .or(`open_until.is.null,open_until.lt.${new Date(now).toISOString()}`),
    ),
  );
  log.info("cron_tick", { heartbeat, ms: Date.now() - now });
  if (!heartbeat) {
    // A failed heartbeat is what lets the project pause: make the caller (curl -f) see it.
    throw new HttpError("provider_unavailable", "Heartbeat failed.", { retryable: true });
  }
  res.json({ ok: true });
});

// ---------- GET /internal/usage ----------

interface SpendRow {
  provider: string;
  slot: string | null;
  cost_usd: number | string | null;
}

/** Sums today's spend by provider and by provider and slot. Pure; exported for tests. */
export function summariseSpend(rows: SpendRow[]): {
  byProvider: Record<string, number>;
  bySlot: Record<string, number>;
  totalUsd: number;
} {
  const byProvider: Record<string, number> = {};
  const bySlot: Record<string, number> = {};
  let totalUsd = 0;
  for (const r of rows) {
    const cost = Number(r.cost_usd ?? 0);
    totalUsd += cost;
    byProvider[r.provider] = (byProvider[r.provider] ?? 0) + cost;
    const key = `${r.provider}:${r.slot ?? "unknown"}`;
    bySlot[key] = (bySlot[key] ?? 0) + cost;
  }
  return { byProvider, bySlot, totalUsd };
}

async function rows<T>(query: PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
}

internalRouter.get("/usage", cronSecret, async (_req: Request, res) => {
  const db = adminClient();
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const nowIso = now.toISOString();
  const [spend, budget, circuits, runnable, leased, project] = await Promise.all([
    rows<SpendRow>(db.from("model_usage").select("provider, slot, cost_usd").eq("day", today)),
    rows(
      db
        .from("budget_state")
        .select(
          "provider, limit_usd, limit_remaining_usd, usage_usd, free_requests_limit, free_requests_remaining, refreshed_at",
        ),
    ),
    rows(
      db
        .from("provider_circuits")
        .select("scope, open_until, reason, consecutive_failures")
        .gt("open_until", nowIso),
    ),
    rows<{ kind: string; run_after: string }>(
      db
        .from("jobs")
        .select("kind, run_after")
        .eq("state", "queued")
        .lte("run_after", nowIso)
        .order("run_after", { ascending: true }),
    ),
    rows<{ kind: string; lease_until: string | null }>(
      db.from("jobs").select("kind, lease_until").eq("state", "running"),
    ),
    rows(db.rpc("project_usage")),
  ]);
  const oldest = runnable[0]?.run_after;
  const byKind: Record<string, number> = {};
  for (const j of runnable) byKind[j.kind] = (byKind[j.kind] ?? 0) + 1;
  res.json({
    at: nowIso,
    spendToday: summariseSpend(spend),
    budgetState: budget,
    openCircuits: circuits,
    queue: {
      runnable: runnable.length,
      runnableByKind: byKind,
      running: leased.length,
      /** Running jobs whose lease has expired: the pump reclaims them (7.3). */
      expiredLeases: leased.filter(
        (j) => !j.lease_until || Date.parse(j.lease_until) < now.getTime(),
      ).length,
      oldestRunnableAgeSeconds: oldest
        ? Math.max(0, Math.round((now.getTime() - Date.parse(oldest)) / 1000))
        : null,
    },
    project: project[0] ?? null,
  });
});
