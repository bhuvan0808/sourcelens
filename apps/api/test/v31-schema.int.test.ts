import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient } from "../src/db/clients.js";
import { createTestUser, deleteTestUser, type TestUser } from "./helpers.js";

// The V3.1 migration (20261210000000_v31_deltas.sql) with two accounts: neither account can read
// or write the new service-only tables or another account's rows in changed owner tables, and
// neither anon nor authenticated can execute a server-only function through PostgREST
// (DECISIONS 8, "Grants"; invariants 1, 3, 4 and 5).

const SERVICE_ONLY_TABLES = [
  "provider_circuits",
  "budget_state",
  "provider_quota",
  "app_config",
] as const;

/** Every security definer function the migrations create, with arguments that would succeed. */
function definerCalls(ownerId: string): [string, Record<string, unknown>][] {
  const job = { p_job_id: "00000000-0000-0000-0000-000000000000" };
  const lease = { ...job, p_lease_token: "00000000-0000-0000-0000-000000000000" };
  return [
    ["claim_job", { p_lane: "light" }],
    ["touch_lease", { ...lease, p_step: "x", p_cursor: {} }],
    ["yield_job", { ...lease, p_step: "x", p_cursor: {} }],
    ["retry_job", { ...lease, p_error_code: "x" }],
    ["park_job", { ...lease, p_until: new Date().toISOString(), p_reason: "x" }],
    ["complete_job", lease],
    ["fail_exhausted_jobs", {}],
    ["set_chunk_embeddings", { p_owner_id: ownerId, p_version_id: job.p_job_id, p_items: [] }],
    [
      "reserve_quota",
      {
        p_scope: "test",
        p_day_key: "2000-01-01",
        p_requests: 1,
        p_tokens: 0,
        p_max_requests: null,
        // The generated types do not mark the argument nullable; SQL accepts null (no token cap).
        p_max_tokens: null as unknown as number,
      },
    ],
    ["consume_usage", { p_owner_id: ownerId, p_metric: "questions", p_amount: 1, p_limit: 1000 }],
    ["touch_heartbeat", {}],
    ["kick_job_runner", {}],
    ["consume_question", { p_owner_id: ownerId, p_limit: 1000 }],
    ["consume_rate_limit", { p_bucket: "test", p_limit: 1000, p_window_seconds: 60 }],
    ["daily_spend", { p_provider: "openrouter" }],
    ["project_usage", {}],
    ["publish_version", { p_version_id: job.p_job_id }],
    ["start_document_deletion", { p_document_id: job.p_job_id, p_owner_id: ownerId }],
    ["start_account_deletion", { p_owner_id: ownerId }],
  ];
}

function anonClient() {
  return createClient(
    process.env.SUPABASE_URL as string,
    process.env.SUPABASE_PUBLISHABLE_KEY as string,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
  );
}

function clientAs(user: TestUser) {
  return createClient(
    process.env.SUPABASE_URL as string,
    process.env.SUPABASE_PUBLISHABLE_KEY as string,
    {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { headers: { Authorization: `Bearer ${user.token}` } },
    },
  );
}

/** The /rpc/* paths PostgREST exposes to a caller; it lists only functions the role may execute. */
async function exposedRpcs(
  token: string,
  apikey = process.env.SUPABASE_PUBLISHABLE_KEY as string,
): Promise<string[]> {
  const res = await fetch(`${process.env.SUPABASE_URL}/rest/v1/`, {
    headers: {
      apikey,
      Authorization: `Bearer ${token}`,
      Accept: "application/openapi+json",
    },
  });
  if (!res.ok) return [];
  const spec = (await res.json()) as { paths?: Record<string, unknown> };
  return Object.keys(spec.paths ?? {})
    .filter((p) => p.startsWith("/rpc/"))
    .map((p) => p.slice(5));
}

let a: TestUser;
let b: TestUser;

beforeAll(async () => {
  a = await createTestUser("user");
  b = await createTestUser("user");
  const admin = adminClient();
  // Rows in every new service-only table, so an empty read means "denied", not "nothing there".
  await admin.from("provider_circuits").upsert({ scope: "test:v31-schema", reason: "ok" });
  await admin.from("budget_state").upsert({ provider: "openrouter_free", usage_usd: 0 });
  await admin.from("provider_quota").upsert({ scope: "test:v31-schema", day_key: "2000-01-01" });
  // A's new usage and consent columns.
  const used = await admin.rpc("consume_usage", {
    p_owner_id: a.id,
    p_metric: "paid_questions",
    p_amount: 1,
    p_limit: 10,
  });
  expect(used.error).toBeNull();
  expect(used.data).toBe(1);
  const consent = await admin
    .from("profiles")
    .update({
      allow_free_fallback: true,
      free_fallback_consent_at: new Date().toISOString(),
      free_fallback_consent_version: "test",
      age_confirmed_at: new Date().toISOString(),
    })
    .eq("id", a.id);
  expect(consent.error).toBeNull();
});

afterAll(async () => {
  const admin = adminClient();
  await admin.from("provider_circuits").delete().eq("scope", "test:v31-schema");
  await admin.from("provider_quota").delete().eq("scope", "test:v31-schema");
  await admin.from("provider_quota").delete().eq("scope", "test");
  if (a) await deleteTestUser(a);
  if (b) await deleteTestUser(b);
});

describe("v3.1 schema: tables", () => {
  it("the admin client sees the seeded service-only rows", async () => {
    for (const table of SERVICE_ONLY_TABLES) {
      const { data, error } = await adminClient().from(table).select("*").limit(1);
      expect(error, table).toBeNull();
      expect(data?.length, table).toBe(1);
    }
  });

  it("neither account nor anon can read or write the service-only tables", async () => {
    for (const client of [clientAs(a), clientAs(b), anonClient()]) {
      for (const table of SERVICE_ONLY_TABLES) {
        const read = await client.from(table).select("*").limit(5);
        expect(read.data ?? [], table).toEqual([]);
        const write = await client.from(table).insert({ scope: "x", key: "x", provider: "x" });
        expect(write.error, table).not.toBeNull();
      }
    }
  });

  it("the provider_state table it replaced is gone", async () => {
    const { error } = await adminClient()
      .from("provider_state" as never)
      .select("*")
      .limit(1);
    expect(error).not.toBeNull();
  });

  it("an account reads its own consent and usage columns, and the other account reads nothing", async () => {
    const own = await clientAs(a)
      .from("profiles")
      .select("allow_free_fallback, free_fallback_consent_version, allow_gemini_free")
      .eq("id", a.id);
    expect(own.error).toBeNull();
    expect(own.data).toEqual([
      {
        allow_free_fallback: true,
        free_fallback_consent_version: "test",
        allow_gemini_free: false,
      },
    ]);
    const ownUsage = await clientAs(a).from("usage_daily").select("paid_questions");
    expect(ownUsage.data).toEqual([{ paid_questions: 1 }]);

    const other = await clientAs(b).from("profiles").select("*").eq("id", a.id);
    expect(other.data ?? []).toEqual([]);
    const otherUsage = await clientAs(b).from("usage_daily").select("*").eq("owner_id", a.id);
    expect(otherUsage.data ?? []).toEqual([]);
  });

  it("an account cannot write its own consent columns directly", async () => {
    const res = await clientAs(b)
      .from("profiles")
      .update({ allow_gemini_free: true })
      .eq("id", b.id)
      .select();
    expect(res.error !== null || (res.data ?? []).length === 0).toBe(true);
    const { data } = await adminClient()
      .from("profiles")
      .select("allow_gemini_free")
      .eq("id", b.id)
      .single();
    expect(data?.allow_gemini_free).toBe(false);
  });

  it("the consent check constraints hold", async () => {
    const { error } = await adminClient()
      .from("profiles")
      .update({ allow_gemini_free: true })
      .eq("id", b.id);
    expect(error).not.toBeNull();
  });
});

describe("v3.1 schema: functions", () => {
  it("anon and authenticated cannot execute any server-only function", async () => {
    for (const [label, client] of [
      ["anon", anonClient()],
      ["a", clientAs(a)],
      ["b", clientAs(b)],
    ] as const) {
      for (const [fn, args] of definerCalls(a.id)) {
        const { error } = await client.rpc(fn, args);
        expect(error, `${label} ${fn}`).not.toBeNull();
      }
    }
    // Nothing above reached the database as the callers: A's usage is unchanged.
    const { data } = await adminClient()
      .from("usage_daily")
      .select("questions, paid_questions")
      .eq("owner_id", a.id);
    expect(data).toEqual([{ questions: 0, paid_questions: 1 }]);
  });

  it("the service role can execute them", async () => {
    const admin = adminClient();
    const heartbeat = await admin.rpc("touch_heartbeat");
    expect(heartbeat.error).toBeNull();
    const quota = await admin.rpc("reserve_quota", {
      p_scope: "test",
      p_day_key: "2000-01-01",
      p_requests: 1,
      p_tokens: 0,
      p_max_requests: 1,
      p_max_tokens: null as unknown as number,
    });
    expect(quota.data).toBe(true);
    const over = await admin.rpc("reserve_quota", {
      p_scope: "test",
      p_day_key: "2000-01-01",
      p_requests: 1,
      p_tokens: 0,
      p_max_requests: 1,
      p_max_tokens: null as unknown as number,
    });
    expect(over.data).toBe(false);
  });

  it("PostgREST exposes only the two invoker functions to authenticated and none to anon", async () => {
    // The service role's list is every function in schema public (it follows privileges, too).
    const secret = process.env.SUPABASE_SECRET_KEY as string;
    const all = await exposedRpcs(secret, secret);
    expect(all).toContain("claim_job");
    expect(all).toContain("match_passages");
    const authRpcs = await exposedRpcs(a.token);
    const anonRpcs = await exposedRpcs(process.env.SUPABASE_PUBLISHABLE_KEY as string);
    expect(authRpcs.sort()).toEqual(["match_passages", "recheck_sources"]);
    expect(anonRpcs).toEqual([]);
  });

  it("anon cannot search or recheck; an account can, and only sees its own passages", async () => {
    const args = {
      query_embedding: null,
      keyword_query: "anything",
      doc_ids: null,
      match_count: 5,
      p_embedding_model: "workers-ai:@cf/baai/bge-small-en-v1.5:cls",
    };
    const anonSearch = await anonClient().rpc("match_passages", args);
    expect(anonSearch.error).not.toBeNull();
    const anonRecheck = await anonClient().rpc("recheck_sources", { p_chunk_ids: [] });
    expect(anonRecheck.error).not.toBeNull();

    const search = await clientAs(b).rpc("match_passages", args);
    expect(search.error).toBeNull();
    expect(search.data).toEqual([]);
  });
});
