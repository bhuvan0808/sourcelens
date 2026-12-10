import { describe, expect, it } from "vitest";
import { geoOverride, parseEnv } from "./env.js";

const base = {
  SUPABASE_URL: "http://127.0.0.1:54321",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
  SUPABASE_SECRET_KEY: "sb_secret_test",
};

describe("parseEnv", () => {
  it("starts with only the Supabase variables and applies defaults", () => {
    const env = parseEnv(base);
    expect(env.AI_MOCK).toBe(false);
    expect(env.GROQ_ZDR_CONFIRMED).toBe(false);
    expect(env.GEMINI_FREE_ENABLED).toBe(true);
    expect(env.OR_REQUIRE_DENY).toBe(true);
    expect(env.DAILY_BUDGET_USD).toBe(1);
    expect(env.PAID_FLOOR_USD).toBe(0.25);
    expect(env.ANSWER_DEADLINE_MS).toBe(45_000);
    expect(env.MAX_MODEL_CALLS).toBe(8);
    expect(env.APP_ROLE).toBe("all");
    expect(env.OPENROUTER_API_KEY).toBeUndefined();
    expect(env.CLOUDFLARE_ACCOUNT_ID).toBeUndefined();
    expect(env.JOB_RUNNER_SECRET).toBeUndefined();
  });

  it("accepts one key per provider", () => {
    const env = parseEnv({ ...base, OPENROUTER_API_KEY: "sk-or-v1-abc", GROQ_API_KEY: "gsk_abc" });
    expect(env.OPENROUTER_API_KEY).toBe("sk-or-v1-abc");
  });

  it.each([
    ["OPENROUTER_API_KEY", "sk-or-v1-a,sk-or-v1-b"],
    ["OPENROUTER_FREE_API_KEY", "sk-or-v1-a sk-or-v1-b"],
    ["GEMINI_API_KEY", "key-a\tkey-b"],
    ["GROQ_API_KEY", "gsk_a\ngsk_b"],
    ["GROQ_API_KEY", "gsk_a "],
    ["CLOUDFLARE_API_TOKEN", "a,b"],
  ])("rejects %s containing a comma or whitespace (D26)", (name, value) => {
    expect(() => parseEnv({ ...base, [name]: value })).toThrow(name);
  });

  it("names the variable but never prints its value", () => {
    const secret = "sk-or-v1-secret-value,second";
    let message = "";
    try {
      parseEnv({ ...base, OPENROUTER_API_KEY: secret });
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    expect(message).toContain("OPENROUTER_API_KEY");
    expect(message).not.toContain("secret-value");
  });

  it("requires OR_FREE_MODEL to be a :free model", () => {
    expect(() => parseEnv({ ...base, OR_FREE_MODEL: "meta/muse-ember-1.1" })).toThrow(
      "OR_FREE_MODEL",
    );
    expect(parseEnv({ ...base, OR_FREE_MODEL: "meta/muse-ember-1.1:free" }).OR_FREE_MODEL).toBe(
      "meta/muse-ember-1.1:free",
    );
  });

  it("parses the free-provider switches", () => {
    const env = parseEnv({ ...base, GROQ_ZDR_CONFIRMED: "true", GEMINI_FREE_ENABLED: "false" });
    expect(env.GROQ_ZDR_CONFIRMED).toBe(true);
    expect(env.GEMINI_FREE_ENABLED).toBe(false);
  });

  it("ignores the geography override in production", () => {
    const dev = parseEnv({ ...base, FREE_TIER_GEO_OVERRIDE: "in" });
    expect(geoOverride(dev)).toBe("IN");
    const prod = parseEnv({ ...base, FREE_TIER_GEO_OVERRIDE: "IN", VERCEL_ENV: "production" });
    expect(geoOverride(prod)).toBeNull();
  });

  it("names a missing required variable", () => {
    expect(() => parseEnv({ SUPABASE_URL: base.SUPABASE_URL })).toThrow("SUPABASE_SECRET_KEY");
  });
});
