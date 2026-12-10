// Configures the hosted Supabase project through the Management API (docs/DECISIONS.md 2.4, 13).
//
//   node --env-file=.env scripts/configure-supabase.ts --vault      Vault secrets job_runner_url, job_runner_secret
//   node --env-file=.env scripts/configure-supabase.ts --captcha    Turnstile CAPTCHA on for Supabase Auth
//
// Reads (from process.env):
//   SUPABASE_ACCESS_TOKEN   personal access token (supabase.com/dashboard/account/tokens)
//   SUPABASE_PROJECT_REF    project ref
//   JOB_RUNNER_URL          optional; defaults to ${API_PUBLIC_URL}/internal/jobs/run
//   API_PUBLIC_URL          used for the default above
//   JOB_RUNNER_SECRET       for --vault
//   TURNSTILE_SECRET_KEY    for --captcha
//
// Prints variable names, step names and HTTP statuses only: never a value, a token or a response body.
// Switch CAPTCHA on only after the web sign-in page with the Turnstile widget is deployed (DECISIONS 16).

const API = "https://api.supabase.com/v1";

function need(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) {
    console.error(`missing ${name}`);
    process.exit(2);
  }
  return v;
}

/** SQL literal using a dollar-quote tag that the value cannot contain. */
function literal(value: string): string {
  let tag = "v";
  while (value.includes(`$${tag}$`)) tag += "v";
  return `$${tag}$${value}$${tag}$`;
}

async function call(
  step: string,
  token: string,
  method: string,
  path: string,
  body: unknown,
): Promise<boolean> {
  try {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    // Drain without printing: a query response could echo values.
    await res.arrayBuffer().catch(() => undefined);
    console.log(`${step}: ${res.ok ? "ok" : "failed"} (HTTP ${res.status})`);
    return res.ok;
  } catch (err) {
    console.log(`${step}: failed (${err instanceof Error ? err.name : "error"})`);
    return false;
  }
}

/** Creates the Vault secret, or updates it when it already exists. */
function upsertSecretSql(name: string, value: string): string {
  const n = literal(name);
  const v = literal(value);
  return `do $do$
begin
  if exists (select 1 from vault.secrets where name = ${n}) then
    perform vault.update_secret((select id from vault.secrets where name = ${n}), ${v});
  else
    perform vault.create_secret(${v}, ${n});
  end if;
end
$do$;`;
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const doVault = args.has("--vault");
  const doCaptcha = args.has("--captcha");
  if (!doVault && !doCaptcha) {
    console.error("usage: configure-supabase.ts [--vault] [--captcha]");
    process.exit(2);
  }
  const token = need("SUPABASE_ACCESS_TOKEN");
  const ref = need("SUPABASE_PROJECT_REF");
  if (!/^[a-z0-9]{20}$/.test(ref)) {
    console.error("SUPABASE_PROJECT_REF is not a project ref");
    process.exit(2);
  }
  let ok = true;

  if (doVault) {
    const runnerUrl =
      process.env.JOB_RUNNER_URL?.trim() ||
      `${need("API_PUBLIC_URL").replace(/\/$/, "")}/internal/jobs/run`;
    if (!runnerUrl.startsWith("https://")) {
      console.error("job_runner_url must be https");
      process.exit(2);
    }
    const secret = need("JOB_RUNNER_SECRET");
    for (const [name, value] of [
      ["job_runner_url", runnerUrl],
      ["job_runner_secret", secret],
    ] as const) {
      ok =
        (await call(`vault ${name}`, token, "POST", `/projects/${ref}/database/query`, {
          query: upsertSecretSql(name, value),
        })) && ok;
    }
  }

  if (doCaptcha) {
    const turnstileSecret = need("TURNSTILE_SECRET_KEY");
    ok =
      (await call("auth captcha (turnstile)", token, "PATCH", `/projects/${ref}/config/auth`, {
        security_captcha_enabled: true,
        security_captcha_provider: "turnstile",
        security_captcha_secret: turnstileSecret,
      })) && ok;
  }

  process.exit(ok ? 0 : 1);
}

await main();
