import { APICallError, NoObjectGeneratedError, NoOutputGeneratedError } from "ai";
import { describe, expect, it } from "vitest";
import { classifyWithRow, unavailableBackoffMs } from "./classify.js";
import { buildLlmConfig } from "./config.js";
import { buildSlots } from "./models.js";
import { InvalidOutputError, type SlotSpec } from "./types.js";

const slots = buildSlots(buildLlmConfig({}));
const slot = (id: string): SlotSpec => {
  const s = slots.find((x) => x.id === id);
  if (!s) throw new Error(id);
  return s;
};
const OR = slot("or-writer");
const OR_FREE = slot("or-free");
const GEM = slot("gemini-b");
const GROQ = slot("groq-writer");
const now = new Date("2026-12-10T12:00:00.000Z");

function api(status: number, body?: unknown, headers: Record<string, string> = {}, data?: unknown) {
  return new APICallError({
    message: "x",
    url: "https://example.invalid",
    requestBodyValues: {},
    statusCode: status,
    responseHeaders: headers,
    responseBody: body === undefined ? undefined : JSON.stringify(body),
    data,
  });
}

const orErr = (code: number, metadata?: Record<string, unknown>) => ({
  error: { code, message: "m", metadata },
});

function run(err: unknown, s: SlotSpec, opts = {}) {
  return classifyWithRow(err, s, { now, ...opts });
}

describe("classify: run-level rows", () => {
  it("aborted", () => {
    const r = run(new Error("x"), OR, { runAborted: true });
    expect([r.row, r.result.outcome, r.result.scope]).toEqual(["aborted", "aborted", "none"]);
  });
  it("timeout_clipped", () => {
    const r = run(new Error("x"), OR, { attemptTimedOut: true, attemptClipped: true });
    expect([r.row, r.result.outcome, r.result.scope]).toEqual([
      "timeout_clipped",
      "deadline",
      "none",
    ]);
  });
  it("timeout_full_cap", () => {
    const r = run(new Error("x"), OR, { attemptTimedOut: true });
    expect([r.row, r.result.outcome, r.result.scope]).toEqual([
      "timeout_full_cap",
      "unavailable",
      "model",
    ]);
  });
});

describe("classify: OpenRouter rows", () => {
  it("or_402_in_flight", () => {
    const r = run(
      api(402, orErr(402, { limit_source: "openrouter_in_flight_budget" }), { "retry-after": "9" }),
      OR,
    );
    expect(r.row).toBe("or_402_in_flight");
    expect(r.result).toMatchObject({
      outcome: "wait",
      scope: "none",
      retryAfterMs: 5_000,
      httpStatus: 402,
    });
  });
  it("or_402_weight", () => {
    const r = run(
      api(402, orErr(402, { limit_source: "openrouter_credits", reason: "weight_exceeds_budget" })),
      OR,
    );
    expect([r.row, r.result.outcome]).toEqual(["or_402_weight", "too_large"]);
  });
  it("or_budget: key limit, credits, bare 402, 403 with a budget source", () => {
    for (const err of [
      api(402, orErr(402, { limit_source: "openrouter_key_limit" })),
      api(402, orErr(402, { limit_source: "openrouter_credits" })),
      api(402, orErr(402)),
      api(403, orErr(403, { limit_source: "openrouter_workspace_budget" })),
    ]) {
      const r = run(err, OR);
      expect([r.row, r.result.outcome, r.result.scope]).toEqual([
        "or_budget",
        "budget_exhausted",
        "key",
      ]);
    }
    const free = run(api(402, orErr(402)), OR_FREE);
    expect(free.result.openUntil?.getTime()).toBe(now.getTime() + 24 * 3_600_000);
  });
  it("or_403_refused", () => {
    const r = run(api(403, orErr(403)), OR);
    expect([r.row, r.result.outcome, r.result.scope]).toEqual([
      "or_403_refused",
      "refused",
      "none",
    ]);
  });
  it("or_429_free", () => {
    const reset = String(now.getTime() + 3_600_000);
    const r = run(api(429, orErr(429), { "X-RateLimit-Reset": reset }), OR_FREE);
    expect([r.row, r.result.outcome, r.result.scope]).toEqual([
      "or_429_free",
      "quota_exhausted",
      "key",
    ]);
    expect(r.result.openUntil?.getTime()).toBe(Number(reset));
    const noReset = run(api(429, orErr(429)), OR_FREE);
    expect(noReset.result.openUntil?.toISOString()).toBe("2026-12-11T00:00:00.000Z");
  });
  it("or_429_paid", () => {
    const r = run(api(429, orErr(429)), OR);
    expect([r.row, r.result.outcome, r.result.scope]).toEqual([
      "or_429_paid",
      "unavailable",
      "model",
    ]);
  });
  it("or_404_503_routing", () => {
    for (const s of [404, 503]) {
      const r = run(api(s, orErr(s)), OR);
      expect([r.row, r.result.outcome, r.result.scope]).toEqual([
        "or_404_503_routing",
        "config",
        "model",
      ]);
    }
  });
  it("or_408_5xx", () => {
    for (const s of [408, 500, 502]) {
      const r = run(api(s, orErr(s)), OR);
      expect([r.row, r.result.outcome]).toEqual(["or_408_5xx", "unavailable"]);
    }
  });
  it("or_400_schema", () => {
    const r = run(api(400, orErr(400)), OR);
    expect([r.row, r.result.outcome, r.result.scope]).toEqual([
      "or_400_schema",
      "schema_rejected",
      "none",
    ]);
  });
  it("or_401", () => {
    const r = run(api(401, orErr(401)), OR);
    expect([r.row, r.result.outcome, r.result.scope]).toEqual(["or_401", "config", "key"]);
  });
  it("or_other_4xx", () => {
    const r = run(api(422, orErr(422)), OR);
    expect([r.row, r.result.outcome, r.result.scope]).toEqual(["or_other_4xx", "config", "model"]);
  });
  it("a 200 with an error payload is classified on the inner code", () => {
    const err = api(200, undefined, {}, { error: { code: 402, message: "m", metadata: {} } });
    expect(run(err, OR).row).toBe("or_budget");
  });
});

describe("classify: Gemini rows", () => {
  const gErr = (details: unknown[]) => ({
    error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "m", details },
  });
  it("gemini_429_per_day", () => {
    const r = run(
      api(
        429,
        gErr([
          {
            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
            violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }],
          },
        ]),
      ),
      GEM,
    );
    expect([r.row, r.result.outcome, r.result.scope]).toEqual([
      "gemini_429_per_day",
      "quota_exhausted",
      "model",
    ]);
    // 12:00 UTC on 10 Dec is 04:00 PST; next Pacific midnight is 08:00 UTC on 11 Dec.
    expect(r.result.openUntil?.toISOString()).toBe("2026-12-11T08:00:00.000Z");
  });
  it("gemini_429_per_minute", () => {
    const r = run(
      api(
        429,
        gErr([
          {
            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
            violations: [{ quotaId: "GenerateRequestsPerMinutePerProjectPerModel-FreeTier" }],
          },
          { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "9s" },
        ]),
      ),
      GEM,
    );
    expect(r.row).toBe("gemini_429_per_minute");
    expect(r.result).toMatchObject({ outcome: "wait", retryAfterMs: 9_000 });
  });
  it("gemini_429_bare", () => {
    const r = run(api(429, gErr([])), GEM);
    expect(r.row).toBe("gemini_429_bare");
    expect(r.result).toMatchObject({ outcome: "wait", scope: "model", retryAfterMs: 60_000 });
  });
  it("gemini_4xx_config", () => {
    for (const s of [400, 403, 404]) {
      const r = run(api(s, { error: { code: s, status: "PERMISSION_DENIED" } }), GEM);
      expect([r.row, r.result.outcome]).toEqual(["gemini_4xx_config", "config"]);
    }
  });
  it("gemini_5xx", () => {
    const r = run(api(503, { error: { code: 503 } }), GEM);
    expect([r.row, r.result.outcome]).toEqual(["gemini_5xx", "unavailable"]);
  });
});

describe("classify: Groq rows (day-1 shapes)", () => {
  it("groq_413 wins over retry-after", () => {
    const r = run(
      api(
        413,
        { error: { message: "m", type: "tokens", code: "rate_limit_exceeded" } },
        { "retry-after": "20" },
        { error: { message: "m", type: "tokens" } },
      ),
      GROQ,
    );
    expect([r.row, r.result.outcome, r.result.scope]).toEqual(["groq_413", "too_large", "none"]);
  });
  it("groq_429_daily on remaining-requests 0, or the app's counter at cap", () => {
    const r = run(
      api(
        429,
        undefined,
        { "x-ratelimit-remaining-requests": "0", "retry-after": "86" },
        { error: { type: "requests" } },
      ),
      GROQ,
    );
    expect([r.row, r.result.outcome]).toEqual(["groq_429_daily", "quota_exhausted"]);
    expect(r.result.openUntil?.getTime()).toBe(now.getTime() + 86_000);
    const c = run(api(429, undefined, { "x-ratelimit-remaining-requests": "500" }), GROQ, {
      groqDailyAtCap: true,
    });
    expect(c.row).toBe("groq_429_daily");
    expect(c.result.openUntil?.toISOString()).toBe("2026-12-11T00:00:00.000Z");
  });
  it("groq_429_wait: per-minute requests with requests left (day-1: 969, retry-after 2)", () => {
    const r = run(
      api(
        429,
        undefined,
        { "x-ratelimit-remaining-requests": "969", "retry-after": "2" },
        { error: { message: "m", type: "requests" } },
      ),
      GROQ,
    );
    expect(r.row).toBe("groq_429_wait");
    expect(r.result).toMatchObject({ outcome: "wait", retryAfterMs: 2_000 });
  });
  it("groq_429_wait: no retry-after (a request over the per-minute token limit) pauses the slot for a minute", () => {
    const r = run(
      api(
        429,
        undefined,
        { "x-ratelimit-remaining-requests": "969" },
        { error: { message: "m", type: "tokens" } },
      ),
      GROQ,
    );
    expect(r.row).toBe("groq_429_wait");
    // Over 5 s, so the chain does not wait and retry the same slot: it opens the model's
    // circuit and tries the next one.
    expect(r.result).toMatchObject({ outcome: "wait", scope: "model", retryAfterMs: 60_000 });
    expect(r.result.openUntil?.getTime()).toBe(now.getTime() + 60_000);
  });
  it("groq_400", () => {
    expect(run(api(400, undefined), GROQ).result.outcome).toBe("invalid_output");
  });
  it("groq_401", () => {
    const r = run(api(401, undefined), GROQ);
    expect([r.row, r.result.outcome]).toEqual(["groq_401", "config"]);
  });
  it("groq_other_4xx", () => {
    expect(run(api(404, undefined), GROQ).row).toBe("groq_other_4xx");
  });
  it("groq_498_5xx", () => {
    for (const s of [498, 500, 502, 503])
      expect(run(api(s, undefined), GROQ).row).toBe("groq_498_5xx");
  });
});

describe("classify: output rows", () => {
  it("content_filter: Gemini invalid_output, others refused", () => {
    const e = new NoOutputGeneratedError();
    expect(run(e, GEM, { finishReason: "content-filter" }).result.outcome).toBe("invalid_output");
    expect(run(e, OR, { finishReason: "content-filter" }).result.outcome).toBe("refused");
  });
  it("truncated: NoObjectGeneratedError with length and text", () => {
    const e = new NoObjectGeneratedError({
      message: "x",
      text: '{"a":',
      response: { id: "1", timestamp: now, modelId: "m" },
      usage: {} as never,
      finishReason: "length",
    });
    expect(run(e, OR).row).toBe("truncated");
  });
  it("network", () => {
    expect(run(new TypeError("fetch failed"), OR).result.outcome).toBe("unavailable");
  });
  it("fallthrough_invalid: empty output, Zod failure, anything else", () => {
    expect(run(new NoOutputGeneratedError(), OR).row).toBe("fallthrough_invalid");
    expect(run(new InvalidOutputError(), OR).result.outcome).toBe("invalid_output");
    expect(run("weird", OR).result.outcome).toBe("invalid_output");
  });
  it("unavailable backoff 30/60/120", () => {
    expect([1, 2, 3, 9].map(unavailableBackoffMs)).toEqual([30_000, 60_000, 120_000, 120_000]);
  });
});
