import { Router } from "express";
import { type Env, getEnv, isProduction } from "../config/env.js";
import { adminClient } from "../db/clients.js";
import { readAppConfig } from "../lib/app-config.js";
import { log } from "../lib/log.js";

// GET /health: liveness only, no dependencies, no authentication.
// GET /ready: the database and configuration (DECISIONS.md 9.1). Never calls a model or Workers AI.
export const healthRouter: Router = Router();

healthRouter.get("/health", (_req, res) => {
  res.json({ ok: true });
});

/**
 * Names of required variables that are missing (12). getEnv() already refuses to start without
 * the Supabase variables; these are the ones it treats as optional. Names only, never values.
 */
export function missingRequired(env: Env, production: boolean): string[] {
  const missing: string[] = [];
  // AI_MOCK (tests only, refused in production) replaces Workers AI.
  if (!env.AI_MOCK) {
    if (!env.CLOUDFLARE_ACCOUNT_ID) missing.push("CLOUDFLARE_ACCOUNT_ID");
    if (!env.CLOUDFLARE_API_TOKEN) missing.push("CLOUDFLARE_API_TOKEN");
  }
  if (production) {
    if (!env.JOB_RUNNER_SECRET) missing.push("JOB_RUNNER_SECRET");
    if (!env.CRON_SECRET) missing.push("CRON_SECRET");
  }
  return missing;
}

export type PaidReadiness = "enabled" | "disabled_no_key" | "disabled_no_cap";

/** Paid calls need key A and a known key limit in budget_state (D20). */
export function paidReadiness(hasKey: boolean, limitUsd: number | string | null): PaidReadiness {
  if (!hasKey) return "disabled_no_key";
  return limitUsd === null || limitUsd === undefined ? "disabled_no_cap" : "enabled";
}

healthRouter.get("/ready", async (_req, res) => {
  let env: Env;
  try {
    env = getEnv();
  } catch {
    res.status(503).json({ ok: false, database: "unknown", config: "missing" });
    return;
  }
  const missing = missingRequired(env, isProduction(env));
  let database: "ok" | "error" = "ok";
  let limitUsd: number | string | null = null;
  try {
    await readAppConfig();
    const { data, error } = await adminClient()
      .from("budget_state")
      .select("limit_usd")
      .eq("provider", "openrouter")
      .maybeSingle();
    if (error) throw error;
    limitUsd = data?.limit_usd ?? null;
  } catch (err) {
    database = "error";
    log.warn("ready_database_failed", { errorName: err instanceof Error ? err.name : "unknown" });
  }
  if (missing.length) log.warn("ready_config_missing", { variables: missing.join(",") });
  const ok = database === "ok" && missing.length === 0;
  res.status(ok ? 200 : 503).json({
    ok,
    database,
    config: missing.length ? "missing" : "ok",
    paid: paidReadiness(Boolean(env.OPENROUTER_API_KEY), limitUsd),
  });
});
