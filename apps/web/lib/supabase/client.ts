import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

import { env } from "@/lib/env";

let browserClient: SupabaseClient | undefined;

/**
 * The browser's Supabase client (one per tab). Use it only in event handlers and effects of client
 * components; on the server use `createSupabaseServerClient` from `@/lib/supabase/server`.
 * The web app talks to Supabase for auth only. Data goes through the API (`@/lib/api`).
 */
export function getSupabaseBrowserClient(): SupabaseClient {
  browserClient ??= createBrowserClient(env.supabaseUrl, env.supabasePublishableKey);
  return browserClient;
}
