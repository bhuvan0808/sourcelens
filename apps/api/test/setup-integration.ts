// Loads the local Supabase settings written by scripts/write-local-env.mjs. Integration tests
// never run against a hosted project: they refuse any URL that is not local.
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const envFile = resolve(import.meta.dirname, "../../../.env.local");
if (!existsSync(envFile)) {
  throw new Error("Run `npx supabase start` and `node scripts/write-local-env.mjs` first.");
}
process.loadEnvFile(envFile);

const url = process.env.SUPABASE_URL ?? "";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(url)) {
  throw new Error("Integration tests only run against a local Supabase stack.");
}
