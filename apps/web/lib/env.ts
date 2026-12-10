import { z } from "zod";

/**
 * Public configuration, validated once. Every value here ships to the browser, so nothing secret
 * belongs in it. Each variable is referenced statically (`process.env.NEXT_PUBLIC_...`) because
 * Next.js inlines only literal references into client bundles.
 */
const PublicEnv = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
  NEXT_PUBLIC_API_URL: z.url(),
  NEXT_PUBLIC_SITE_URL: z.url(),
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: z.string().min(1),
});

const parsed = PublicEnv.safeParse({
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
  NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
});

if (!parsed.success) {
  // Names only, never values.
  const names = [...new Set(parsed.error.issues.map((issue) => issue.path.join(".")))].join(", ");
  throw new Error(
    `Missing or invalid public environment variables: ${names}. See apps/web/.env.example.`,
  );
}

const withoutTrailingSlash = (url: string) => url.replace(/\/+$/, "");

export const env = {
  /** Supabase project URL, without a trailing slash. */
  supabaseUrl: withoutTrailingSlash(parsed.data.NEXT_PUBLIC_SUPABASE_URL),
  /** Supabase publishable (anon) key. Public by design; row-level security protects data. */
  supabasePublishableKey: parsed.data.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  /** API origin, without a trailing slash. Paths come from `API_ROUTES`. */
  apiUrl: withoutTrailingSlash(parsed.data.NEXT_PUBLIC_API_URL),
  /** This site's public origin, used for OAuth redirects. No trailing slash. */
  siteUrl: withoutTrailingSlash(parsed.data.NEXT_PUBLIC_SITE_URL),
  /** Cloudflare Turnstile site key for guest sign-in. */
  turnstileSiteKey: parsed.data.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
} as const;
