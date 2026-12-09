import { PLAN_LIMITS, type PlanKind, PROJECT_QUOTA_GUARD } from "@sourcelens/shared";
import { adminClient } from "../db/clients.js";

/** Supabase Free plan, whole project. Uploads pause for everyone at PROJECT_QUOTA_GUARD of either. */
export const PROJECT_LIMITS = {
  storageBytes: 1024 * 1024 * 1024,
  databaseBytes: 500 * 1024 * 1024,
} as const;

export function planFor(isGuest: boolean): (typeof PLAN_LIMITS)[PlanKind] {
  return isGuest ? PLAN_LIMITS.guest : PLAN_LIMITS.user;
}

export interface OwnerUsage {
  /** Active documents that count toward the plan (built-in samples do not). */
  documents: number;
  /** Bytes of every stored version (not yet purged) of those documents. */
  storageBytes: number;
}

/** What the owner currently holds. Secret-key reads, always filtered by owner_id. */
export async function getOwnerUsage(ownerId: string): Promise<OwnerUsage> {
  const db = adminClient();
  const { data: docs, error } = await db
    .from("documents")
    .select("id")
    .eq("owner_id", ownerId)
    .eq("status", "active")
    .eq("is_sample", false);
  if (error) throw error;
  const ids = (docs ?? []).map((d) => d.id);
  if (ids.length === 0) return { documents: 0, storageBytes: 0 };

  const { data: versions, error: vError } = await db
    .from("document_versions")
    .select("byte_size")
    .eq("owner_id", ownerId)
    .in("document_id", ids)
    .neq("status", "purged");
  if (vError) throw vError;
  const storageBytes = (versions ?? []).reduce((sum, v) => sum + Number(v.byte_size), 0);
  return { documents: ids.length, storageBytes };
}

let pausedCache: { value: boolean; at: number } | undefined;

/**
 * True when the project's storage or database is past the guard, so new uploads pause for
 * everyone with an honest message. Cached for a minute per instance.
 */
export async function uploadsPaused(now = Date.now()): Promise<boolean> {
  if (pausedCache && now - pausedCache.at < 60_000) return pausedCache.value;
  const { data, error } = await adminClient().rpc("project_usage");
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  const storage = Number(row?.storage_bytes ?? 0);
  const database = Number(row?.database_bytes ?? 0);
  const value =
    storage >= PROJECT_LIMITS.storageBytes * PROJECT_QUOTA_GUARD ||
    database >= PROJECT_LIMITS.databaseBytes * PROJECT_QUOTA_GUARD;
  pausedCache = { value, at: now };
  return value;
}
