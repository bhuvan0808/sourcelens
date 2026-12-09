import { z } from "zod";

// Every variable the API reads. Validated lazily on first use, so a module that never touches a
// provider does not need its key. Values are never logged.

const text = z.string().trim().min(1);
const flag = z
  .enum(["0", "1", "true", "false"])
  .optional()
  .transform((v) => v === "1" || v === "true");

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  VERCEL_ENV: z.enum(["development", "preview", "production"]).optional(),
  PORT: z.coerce.number().int().positive().default(4000),

  // Supabase
  SUPABASE_URL: z.url(),
  SUPABASE_PUBLISHABLE_KEY: text,
  SUPABASE_SECRET_KEY: text,

  // Web and self-calls
  WEB_ORIGIN: z.string().default("http://localhost:3000"),
  API_PUBLIC_URL: z.url().default("http://localhost:4000"),
  JOB_RUNNER_SECRET: text.optional(),
  CRON_SECRET: text.optional(),

  // Models
  OPENROUTER_API_KEY: text.optional(),
  OPENROUTER_FREE_API_KEY: text.optional(),
  GEMINI_API_KEY: text.optional(),
  GROQ_API_KEY: text.optional(),

  // Embeddings (Cloudflare Workers AI)
  CLOUDFLARE_ACCOUNT_ID: text.optional(),
  CLOUDFLARE_API_TOKEN: text.optional(),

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
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    // Name the variables, never their values.
    const names = [...new Set(parsed.error.issues.map((i) => i.path.join(".")))].join(", ");
    throw new Error(`Invalid or missing environment variables: ${names}`);
  }
  const env = parsed.data;
  if (env.AI_MOCK && isProduction(env)) {
    throw new Error("AI_MOCK is not allowed in production.");
  }
  cached = env;
  return env;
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
