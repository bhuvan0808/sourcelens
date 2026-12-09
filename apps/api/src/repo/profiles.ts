// The caller's account: settings, daily question count, last-seen time and the start of account
// deletion. Reads that serve the caller take the request-scoped client (RLS applies); writes use the
// secret key and filter by the caller's id, which is profiles.id (CLAUDE.md invariant 3).
import type { Settings } from "@sourcelens/shared";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { adminClient, type Db } from "../db/clients.js";

/** The caller's settings, or null when the profile row does not exist (for example, mid-purge). */
export async function getSettings(db: Db, userId: string): Promise<Settings | null> {
  const { data, error } = await db
    .from("profiles")
    .select("allow_free_fallback")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  return data ? { allowFreeFallback: data.allow_free_fallback } : null;
}

/** Saves the owner's settings and returns them as stored, or null when there is no profile row. */
export async function updateSettings(
  ownerId: string,
  settings: Settings,
): Promise<Settings | null> {
  const { data, error } = await adminClient()
    .from("profiles")
    .update({ allow_free_fallback: settings.allowFreeFallback })
    .eq("id", ownerId)
    .select("allow_free_fallback")
    .maybeSingle();
  if (error) throw error;
  return data ? { allowFreeFallback: data.allow_free_fallback } : null;
}

/** Questions the caller asked on a UTC day (yyyy-mm-dd). Request-scoped client: RLS applies. */
export async function getQuestionsUsed(db: Db, userId: string, day: string): Promise<number> {
  const { data, error } = await db
    .from("usage_daily")
    .select("questions")
    .eq("owner_id", userId)
    .eq("day", day)
    .maybeSingle();
  if (error) throw error;
  return data?.questions ?? 0;
}

/** Moves the owner's last_seen_at forward to `at`; never backwards. */
export async function markSeen(ownerId: string, at: Date): Promise<void> {
  const iso = at.toISOString();
  const { error } = await adminClient()
    .from("profiles")
    .update({ last_seen_at: iso })
    .eq("id", ownerId)
    .lt("last_seen_at", iso);
  if (error) throw error;
}

export type SessionCheck = "current" | "ended" | "unavailable";

/**
 * Asks the Auth server whether the session behind this access token is still valid and belongs to
 * this user (IMPLEMENTATION.md 9.3). Local token verification cannot see a signed-out session;
 * this can. "unavailable" means the Auth server could not answer, which is not the same as "ended".
 */
export async function checkSession(token: string, userId: string): Promise<SessionCheck> {
  const { data, error } = await adminClient().auth.getUser(token);
  if (error) {
    const status = error.status ?? 0;
    return isAuthRetryableFetchError(error) || status >= 500 ? "unavailable" : "ended";
  }
  return data.user?.id === userId ? "current" : "ended";
}

/**
 * Starts deleting the owner's account in one transaction (start_account_deletion): every document
 * is hidden, pending jobs are cancelled, a pending account receipt is written and one purge_account
 * job is queued. Idempotent while that job is pending. Returns the receipt id.
 */
export async function startAccountDeletion(ownerId: string): Promise<string> {
  const { data, error } = await adminClient().rpc("start_account_deletion", {
    p_owner_id: ownerId,
  });
  if (error) throw error;
  if (typeof data !== "string" || data.length === 0) {
    throw new Error("start_account_deletion returned no receipt id.");
  }
  return data;
}
