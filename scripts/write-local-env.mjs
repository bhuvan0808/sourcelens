// Writes local env files from `supabase status` so development talks to the local Supabase stack.
// Values are never printed.
//
//   .env.local           API values for local runs. Loaded after .env, so it wins.
//   apps/web/.env.local  Public values for the Next.js app.
//
// Your real keys (OpenRouter, Gemini, Groq, Cloudflare) go in .env at the repo root.
import { execSync } from "node:child_process";
import fs from "node:fs";

const raw = execSync("npx supabase status -o env", {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "ignore"],
});
const vars = Object.fromEntries(
  raw
    .split(/\r?\n/)
    .filter((line) => /^[A-Z0-9_]+=/.test(line))
    .map((line) => {
      const i = line.indexOf("=");
      return [line.slice(0, i), line.slice(i + 1).replace(/^"|"$/g, "")];
    }),
);
for (const name of ["API_URL", "PUBLISHABLE_KEY", "SECRET_KEY", "DB_URL"]) {
  if (!vars[name]) {
    throw new Error(`supabase status did not return ${name}. Is the local stack running?`);
  }
}

const header =
  "# Written by scripts/write-local-env.mjs from `supabase status`. Local development only.";

const api = [
  header,
  `SUPABASE_URL=${vars.API_URL}`,
  `SUPABASE_PUBLISHABLE_KEY=${vars.PUBLISHABLE_KEY}`,
  `SUPABASE_SECRET_KEY=${vars.SECRET_KEY}`,
  `DATABASE_URL=${vars.DB_URL}`,
  "WEB_ORIGIN=http://localhost:3000,http://127.0.0.1:3000",
  "API_PUBLIC_URL=http://localhost:4000",
  "JOB_RUNNER_SECRET=local-job-runner-secret",
  "CRON_SECRET=local-cron-secret",
];

// Cloudflare's documented Turnstile test site key: always passes, safe to commit anywhere.
const web = [
  header,
  `NEXT_PUBLIC_SUPABASE_URL=${vars.API_URL}`,
  `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${vars.PUBLISHABLE_KEY}`,
  "NEXT_PUBLIC_API_URL=http://localhost:4000",
  "NEXT_PUBLIC_SITE_URL=http://localhost:3000",
  "NEXT_PUBLIC_TURNSTILE_SITE_KEY=1x00000000000000000000AA",
];

fs.writeFileSync(".env.local", `${api.join("\n")}\n`);
fs.writeFileSync("apps/web/.env.local", `${web.join("\n")}\n`);
console.log(
  "Wrote .env.local and apps/web/.env.local for the local Supabase stack (values not printed).",
);
