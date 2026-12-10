// Supabase access for the evaluation: environment loading, test users, stored passages for the
// citation check, and model_usage sums. The secret key is used only here, and every statement on
// a user-owned table filters by owner_id. Nothing in this file prints a key, a token or a URL.
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { StoredPassage } from "./types.js";

const REQUIRED = ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY"] as const;

/**
 * prod: `.env` (the hosted project). local: `.env.local` first, then `.env`; loadEnvFile never
 * overwrites a variable that is already set, so the local file wins. Returns the files loaded.
 */
export function loadEnv(target: "prod" | "local", repoRoot: string): string[] {
  const names = target === "prod" ? [".env"] : [".env.local", ".env"];
  const loaded: string[] = [];
  for (const name of names) {
    const path = join(repoRoot, name);
    if (!existsSync(path)) continue;
    process.loadEnvFile(path);
    loaded.push(name);
  }
  const missing = REQUIRED.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    throw new Error(`Missing environment variables: ${missing.join(", ")}.`);
  }
  return loaded;
}

/** True when SUPABASE_URL points at this machine. Used to stop a "local" run against a hosted project. */
export function supabaseIsLocal(): boolean {
  try {
    const host = new URL(process.env.SUPABASE_URL as string).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  } catch {
    return false;
  }
}

const AUTH_OPTIONS = {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
} as const;

export function adminClient(): SupabaseClient {
  return createClient(
    process.env.SUPABASE_URL as string,
    process.env.SUPABASE_SECRET_KEY as string,
    AUTH_OPTIONS,
  );
}

export function publicClient(): SupabaseClient {
  return createClient(
    process.env.SUPABASE_URL as string,
    process.env.SUPABASE_PUBLISHABLE_KEY as string,
    AUTH_OPTIONS,
  );
}

export interface TestUser {
  id: string;
  email: string;
  /** Kept in memory only. */
  password: string;
  token: string;
}

/** `eval-<timestamp>-<n>@sourcelens.invalid`: a reserved top-level domain, so no mail can leave. */
export function testEmail(stamp: string, n: number): string {
  return `eval-${stamp}-${n}@sourcelens.invalid`;
}

/**
 * Creates a confirmed email account with the admin API. The caller registers the returned id for
 * cleanup before signing in, so a failed sign-in still removes the account.
 */
export async function createTestUser(
  admin: SupabaseClient,
  email: string,
): Promise<{ id: string; email: string; password: string }> {
  const password = randomBytes(24).toString("base64url");
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !data.user) throw new Error(`createUser failed: ${error?.name ?? "no user"}`);
  return { id: data.user.id, email, password };
}

/**
 * Password sign-in with the publishable key, as a browser would. With the CAPTCHA (Turnstile) on
 * for the project (DECISIONS.md 2.4), Auth rejects a password sign-in that has no token; then,
 * when an admin client is given, the session comes from a one-time token: the admin API makes a
 * magic-link token for the test user (no mail is sent) and the public client verifies it. The
 * verify endpoint asks for no CAPTCHA.
 */
export async function signIn(
  email: string,
  password: string,
  admin?: SupabaseClient,
): Promise<string> {
  const { data, error } = await publicClient().auth.signInWithPassword({ email, password });
  if (!error && data.session) return data.session.access_token;
  const code = (error as { code?: string } | null)?.code ?? error?.name ?? "no session";
  if (!admin) throw new Error(`sign-in failed: ${code}`);

  const link = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const tokenHash = link.data?.properties?.hashed_token;
  if (link.error || !tokenHash) {
    throw new Error(`sign-in failed: ${code}; one-time token: ${link.error?.name ?? "no token"}`);
  }
  const verified = await publicClient().auth.verifyOtp({ token_hash: tokenHash, type: "email" });
  if (verified.error || !verified.data.session) {
    const second =
      (verified.error as { code?: string } | null)?.code ?? verified.error?.name ?? "no session";
    throw new Error(`sign-in failed: ${code}; one-time token: ${second}`);
  }
  return verified.data.session.access_token;
}

/** PUT of the file to the signed upload returned by POST /documents or POST /documents/:id/versions. */
export async function putSignedUpload(
  upload: { bucket: string; path: string; token: string },
  bytes: Uint8Array<ArrayBuffer>,
): Promise<void> {
  const { error } = await publicClient()
    .storage.from(upload.bucket)
    .uploadToSignedUrl(upload.path, upload.token, new Blob([bytes], { type: "application/pdf" }), {
      contentType: "application/pdf",
    });
  if (error) throw new Error(`signed upload failed: ${error.name}`);
}

/** The stored passages behind a set of citations, for one owner. Missing ids are absent from the map. */
export async function loadPassages(
  admin: SupabaseClient,
  ownerId: string,
  chunkIds: string[],
): Promise<Map<string, StoredPassage>> {
  const out = new Map<string, StoredPassage>();
  const ids = [...new Set(chunkIds)];
  if (ids.length === 0) return out;
  const { data, error } = await admin
    .from("chunks")
    .select("id, document_id, version_id, page_no, page_end, content")
    .eq("owner_id", ownerId)
    .in("id", ids);
  if (error) throw new Error(`chunks read failed: ${error.code}`);
  for (const row of data ?? []) {
    out.set(row.id as string, {
      chunkId: row.id as string,
      documentId: row.document_id as string,
      versionId: row.version_id as string,
      pageNo: row.page_no as number,
      pageEnd: row.page_end as number,
      content: row.content as string,
    });
  }
  return out;
}

export type CostFilter = { since: string } | { day: string } | { runIds: string[] };

/**
 * Sums model_usage.cost_usd. model_usage has no owner column: it is the project's ledger, so
 * `since` and `day` include every caller in that window. Returns the total and, for runIds, the
 * total per run id.
 */
export async function sumCost(
  admin: SupabaseClient,
  filter: CostFilter,
): Promise<{ totalUsd: number; byRun: Map<string, number>; rows: number }> {
  const byRun = new Map<string, number>();
  let totalUsd = 0;
  let rows = 0;
  if ("runIds" in filter && filter.runIds.length === 0) return { totalUsd, byRun, rows };
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    let query = admin.from("model_usage").select("id, cost_usd, run_id");
    if ("since" in filter) query = query.gte("created_at", filter.since);
    else if ("day" in filter) query = query.eq("day", filter.day);
    else query = query.in("run_id", filter.runIds);
    const { data, error } = await query
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`model_usage read failed: ${error.code}`);
    for (const row of data ?? []) {
      const cost = Number(row.cost_usd);
      if (!Number.isFinite(cost)) continue;
      totalUsd += cost;
      rows += 1;
      const runId = row.run_id as string | null;
      if (runId) byRun.set(runId, (byRun.get(runId) ?? 0) + cost);
    }
    if (!data || data.length < PAGE) break;
  }
  return { totalUsd, byRun, rows };
}

/** True while the auth user still exists. */
export async function userExists(admin: SupabaseClient, userId: string): Promise<boolean> {
  const { data, error } = await admin.auth.admin.getUserById(userId);
  if (error) return (error as { status?: number }).status !== 404;
  return Boolean(data.user);
}

/**
 * Fallback cleanup when DELETE /account is not accepted: removes the user's files, then the auth
 * user, whose rows go with it through foreign keys. The API's purge is preferred because it also
 * writes the deletion receipt.
 */
export async function adminDeleteUser(
  admin: SupabaseClient,
  userId: string,
  bucket: string,
): Promise<void> {
  const storage = admin.storage.from(bucket);
  const { data: folders } = await storage.list(userId, { limit: 1000 });
  for (const folder of folders ?? []) {
    const prefix = `${userId}/${folder.name}`;
    const { data: files } = await storage.list(prefix, { limit: 1000 });
    const paths = (files ?? []).map((f) => `${prefix}/${f.name}`);
    if (paths.length > 0) await storage.remove(paths);
  }
  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) throw new Error(`admin deleteUser failed: ${error.name}`);
}
