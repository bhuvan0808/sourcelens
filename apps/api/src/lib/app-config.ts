// Kill switches in public.app_config (DECISIONS.md 8.9 and 10, item 8): changed in the SQL editor,
// read with the secret key through a 15 s per-instance cache. A missing row or an unreadable table
// leaves a switch at its seeded default (on); only an explicit JSON false turns one off.
import { adminClient } from "../db/clients.js";
import { log } from "./log.js";

export const APP_SWITCHES = [
  "asking_enabled",
  "ingest_enabled",
  "paid_enabled",
  "free_enabled",
] as const;
export type AppSwitch = (typeof APP_SWITCHES)[number];
export type AppConfig = Record<AppSwitch, boolean>;

const TTL_MS = 15_000;
let cache: { value: AppConfig; at: number } | undefined;

/** Turns app_config rows into switches. Pure; exported for tests. */
export function toAppConfig(rows: { key: string; value: unknown }[]): AppConfig {
  const config: AppConfig = {
    asking_enabled: true,
    ingest_enabled: true,
    paid_enabled: true,
    free_enabled: true,
  };
  for (const row of rows) {
    if ((APP_SWITCHES as readonly string[]).includes(row.key)) {
      config[row.key as AppSwitch] = row.value !== false;
    }
  }
  return config;
}

/** Reads app_config without the cache. Throws when the database cannot answer. */
export async function readAppConfig(): Promise<AppConfig> {
  const { data, error } = await adminClient().from("app_config").select("key, value");
  if (error) throw error;
  return toAppConfig(data ?? []);
}

/** The switches, cached for 15 s. Keeps the last known value (or the defaults) when the read fails. */
export async function getAppConfig(now = Date.now()): Promise<AppConfig> {
  if (cache && now - cache.at < TTL_MS) return cache.value;
  try {
    const value = await readAppConfig();
    cache = { value, at: now };
    return value;
  } catch (err) {
    log.warn("app_config_unavailable", { errorName: err instanceof Error ? err.name : "unknown" });
    return cache?.value ?? toAppConfig([]);
  }
}

/** Test hook: forget the cached switches. */
export function resetAppConfigCache(): void {
  cache = undefined;
}
