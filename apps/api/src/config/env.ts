import { z } from "zod";

// Every variable the API reads. Validated lazily on first use, so a module that never touches a
// provider does not need its key. Values are never logged.

const text = z.string().trim().min(1);
const flag = z
  .enum(["0", "1", "true", "false"])
  .optional()
  .transform((v) => v === "1" || v === "true");
/** A boolean that defaults to true when unset. */
const flagOn = z
  .enum(["0", "1", "true", "false"])
  .optional()
  .transform((v) => v === undefined || v === "1" || v === "true");
const usd = (fallback: number) => z.coerce.number().nonnegative().default(fallback);

/**
 * One key per provider (DECISIONS D26): a key that contains a comma or any whitespace looks like a
 * list or a pasted pair, so it is refused. No key lists, pools or rotation.
 */
export const providerKey = z
  .string()
  .min(1)
  .refine((v) => !/[\s,]/.test(v), { message: "must be a single key: no commas or whitespace" });

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  VERCEL_ENV: z.enum(["development", "preview", "production"]).optional(),
  PORT: z.coerce.number().int().positive().default(4000),
  /** "worker" makes a deployment that only runs job slices (DECISIONS 2.3 fallback 3). */
  APP_ROLE: z.enum(["all", "worker"]).default("all"),

  // Supabase
  SUPABASE_URL: z.url(),
  SUPABASE_PUBLISHABLE_KEY: text,
  SUPABASE_SECRET_KEY: text,

  // Web and self-calls
  WEB_ORIGIN: z.string().default("http://localhost:3000"),
  API_PUBLIC_URL: z.url().default("http://localhost:4000"),
  /** Required in production (checked by /ready). */
  JOB_RUNNER_SECRET: text.optional(),
  CRON_SECRET: text.optional(),

  // Model provider keys: one each (D26)
  OPENROUTER_API_KEY: providerKey.optional(),
  OPENROUTER_FREE_API_KEY: providerKey.optional(),
  GEMINI_API_KEY: providerKey.optional(),
  GROQ_API_KEY: providerKey.optional(),

  // Free-provider switches (3.7)
  GROQ_ZDR_CONFIRMED: flag,
  GEMINI_FREE_ENABLED: flagOn,
  /** Must stay true in production (invariant 16); false only for a local diagnostic run. */
  OR_REQUIRE_DENY: flagOn,

  // Model ID overrides; defaults live in llm/ (3.1)
  OR_PLANNER_MODEL: text.optional(),
  OR_WRITER_MODEL: text.optional(),
  OR_WRITER_FALLBACKS: text.optional(),
  OR_JUDGE_MODEL: text.optional(),
  OR_JUDGE_FALLBACKS: text.optional(),
  OR_JUDGE_BUDGET_MODEL: text.optional(),
  OR_BRIEF_MODEL: text.optional(),
  OR_FREE_MODEL: text
    .refine((v) => v.endsWith(":free"), { message: "must end in :free" })
    .optional(),
  GEMINI_WRITER_MODEL: text.optional(),
  GEMINI_WRITER2_MODEL: text.optional(),
  GROQ_PLANNER_MODEL: text.optional(),
  GROQ_WRITER_MODEL: text.optional(),
  GROQ_JUDGE_MODEL: text.optional(),
  GROQ_JUDGE_ALT_MODEL: text.optional(),

  // Budget (3.3)
  DAILY_BUDGET_USD: usd(1),
  PAID_FLOOR_USD: usd(0.25),
  ECONOMY_BELOW_USD: usd(1),
  OR_FREE_RESERVE: z.coerce.number().int().nonnegative().default(3),
  ANSWER_DEADLINE_MS: z.coerce.number().int().positive().default(45_000),
  MAX_MODEL_CALLS: z.coerce.number().int().positive().default(8),

  // Embeddings (Cloudflare Workers AI). Required outside AI_MOCK (checked by /ready).
  CLOUDFLARE_ACCOUNT_ID: text.optional(),
  CLOUDFLARE_API_TOKEN: providerKey.optional(),

  // Samples and geography
  SAMPLES_OWNER_ID: z.uuid().optional(),
  /** Development only: ISO country code used instead of x-vercel-ip-country. Ignored in production. */
  FREE_TIER_GEO_OVERRIDE: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{2}$/)
    .transform((v) => v.toUpperCase())
    .optional(),

  // Test and local modes. AI_MOCK is refused in production.
  AI_MOCK: flag,
});

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | undefined;

/** Reads and validates process.env once. Empty strings count as unset. */
export function getEnv(): Env {
  if (cached) return cached;
  const source: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(process.env)) {
    source[key] = value === "" ? undefined : value;
  }
  const env = parseEnv(source);
  if (env.AI_MOCK && isProduction(env)) {
    throw new Error("AI_MOCK is not allowed in production.");
  }
  if (!env.OR_REQUIRE_DENY && isProduction(env)) {
    throw new Error("OR_REQUIRE_DENY must be true in production.");
  }
  cached = env;
  return env;
}

/** Validates an env-like record without caching it. Throws with variable names only, never values. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((i) => i.path.join(".")))].join(", ");
    throw new Error(`Invalid or missing environment variables: ${names}`);
  }
  return parsed.data;
}

/** The country to use for Gemini eligibility in development; always null in production. */
export function geoOverride(env: Env = getEnv()): string | null {
  return env.VERCEL_ENV === "production" ? null : (env.FREE_TIER_GEO_OVERRIDE ?? null);
}

export function isProduction(env: Env = getEnv()): boolean {
  return env.NODE_ENV === "production" && env.VERCEL_ENV !== "preview";
}

/** Allowed browser origins for CORS, from the comma-separated WEB_ORIGIN. */
export function webOrigins(env: Env = getEnv()): string[] {
  return env.WEB_ORIGIN.split(",")
    .map((o) => o.trim().replace(/\/$/, ""))
    .filter(Boolean);
}

/** Test hook: re-read process.env on the next call. */
export function resetEnvForTests() {
  cached = undefined;
}
