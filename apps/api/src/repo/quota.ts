import { PLAN_LIMITS, type PlanKind, PROJECT_QUOTA_GUARD } from "@sourcelens/shared";
import { adminClient } from "../db/clients.js";

/** Supabase Free plan, whole project. Uploads pause for everyone at PROJECT_QUOTA_GUARD of either. */
export const PROJECT_LIMITS = {
  // Decimal, so the guard trips at the DECISIONS.md 10 figures: 800 MB storage, 400 MB database.
  storageBytes: 1_000_000_000,
  databaseBytes: 500_000_000,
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

/**
 * Failures that mean the file never became a usable PDF: the bytes were refused at validation.
 * Such a version holds no indexed content, so it counts toward neither storage nor documents.
 */
export const UNCOUNTED_FAILURES: ReadonlySet<string> = new Set([
  "not_pdf",
  "too_large",
  "upload_mismatch",
]);

export interface UsageVersionRow {
  document_id: string;
  byte_size: number | string;
  status: string;
  error_code: string | null;
}

/** True when a version counts toward the owner's storage (and keeps its document counted). */
export function countsTowardUsage(v: Pick<UsageVersionRow, "status" | "error_code">): boolean {
  if (v.status === "purged") return false;
  return !(v.status === "failed" && v.error_code !== null && UNCOUNTED_FAILURES.has(v.error_code));
}

/**
 * Pure part of getOwnerUsage. A document counts unless every version it has is uncounted (for
 * example its only upload was refused as not_pdf); a document with no version rows still counts.
 */
export function summariseUsage(documentIds: string[], versions: UsageVersionRow[]): OwnerUsage {
  const seen = new Set<string>();
  const counted = new Set<string>();
  let storageBytes = 0;
  for (const v of versions) {
    seen.add(v.document_id);
    if (!countsTowardUsage(v)) continue;
    counted.add(v.document_id);
    storageBytes += Number(v.byte_size);
  }
  const documents = documentIds.filter((id) => counted.has(id) || !seen.has(id)).length;
  return { documents, storageBytes };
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
    .select("document_id, byte_size, status, error_code")
    .eq("owner_id", ownerId)
    .in("document_id", ids)
    .neq("status", "purged");
  if (vError) throw vError;
  return summariseUsage(ids, versions ?? []);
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
