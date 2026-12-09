import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getEnv } from "../config/env.js";
import type { Database } from "./types.js";

export type Db = SupabaseClient<Database>;

const NO_SESSION = {
  persistSession: false,
  autoRefreshToken: false,
  detectSessionInUrl: false,
} as const;

let admin: Db | undefined;
let verifier: Db | undefined;

/**
 * Secret-key client. It bypasses row-level security, so it is used only in repository and job
 * modules, and every statement it runs filters by owner_id (CLAUDE.md invariant 3).
 */
export function adminClient(): Db {
  if (!admin) {
    const env = getEnv();
    admin = createClient<Database>(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
      auth: NO_SESSION,
    });
  }
  return admin;
}

/**
 * Request-scoped client that acts as the signed-in user, so row-level security applies to every
 * read (invariant 2). Create one per request; never share it between users.
 */
export function userClient(accessToken: string): Db {
  const env = getEnv();
  return createClient<Database>(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
    auth: NO_SESSION,
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

/**
 * Long-lived client used only to verify access tokens. Kept at module scope so the signing-key
 * set it fetches stays cached across requests on a warm instance.
 */
export function tokenVerifier(): Db {
  if (!verifier) {
    const env = getEnv();
    verifier = createClient<Database>(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
      auth: NO_SESSION,
    });
  }
  return verifier;
}

/** Test hook: forget cached clients after the environment changes. */
export function resetClientsForTests() {
  admin = undefined;
  verifier = undefined;
}
