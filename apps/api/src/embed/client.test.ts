import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetEnvForTests } from "../config/env.js";
import {
  EMBED_DIMENSIONS,
  EmbedError,
  embedTexts,
  MAX_INPUT_TOKENS,
  mockVector,
  nextQuotaReset,
  normalise,
  paddedTokens,
  QUERY_PREFIX,
} from "./client.js";

const FAKE_ENV = {
  SUPABASE_URL: "http://127.0.0.1:54321",
  SUPABASE_PUBLISHABLE_KEY: "test-publishable",
  SUPABASE_SECRET_KEY: "test-secret",
  CLOUDFLARE_ACCOUNT_ID: "acct-test",
  CLOUDFLARE_API_TOKEN: "token-test",
  AI_MOCK: "0",
};

function vector(seed: number, scale = 1): number[] {
  return Array.from({ length: EMBED_DIMENSIONS }, (_, i) => Math.sin(seed + i) * scale);
}

function okBody(rows: number[][], pooling = "cls", shape?: number[]) {
  return {
    success: true,
    errors: [],
    messages: [],
    result: {
      shape: shape ?? [rows.length, EMBED_DIMENSIONS],
      data: rows,
      pooling,
      usage: { prompt_tokens: 10, completion_tokens: 0, total_tokens: 10 },
    },
  };
}

function respond(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cf-ai-neurons": "0.01" },
  });
}

const signal = () => new AbortController().signal;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  for (const [k, v] of Object.entries(FAKE_ENV)) vi.stubEnv(k, v);
  resetEnvForTests();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  resetEnvForTests();
});

describe("embedTexts against Workers AI (mocked fetch)", () => {
  it("sends cls pooling and returns unit vectors in input order", async () => {
    fetchMock.mockResolvedValueOnce(respond(200, okBody([vector(1, 3), vector(2, 0.5)])));
    const out = await embedTexts(["alpha passage", "beta passage"], "passage", signal());
    expect(out).toHaveLength(2);
    for (const v of out) {
      expect(v).toHaveLength(EMBED_DIMENSIONS);
      const norm = Math.hypot(...v);
      expect(norm).toBeCloseTo(1, 5);
    }
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/accounts/acct-test/ai/run/@cf/baai/bge-small-en-v1.5");
    const sent = JSON.parse(String(init.body));
    expect(sent).toEqual({ text: ["alpha passage", "beta passage"], pooling: "cls" });
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer token-test");
  });

  it("prefixes queries, and passages never", async () => {
    fetchMock.mockResolvedValueOnce(respond(200, okBody([vector(3)])));
    await embedTexts(["what is the notice period?"], "query", signal());
    const sent = JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body));
    expect(sent.text).toEqual([`${QUERY_PREFIX}what is the notice period?`]);
  });

  it("refuses a response that is not cls pooling", async () => {
    fetchMock.mockResolvedValueOnce(respond(200, okBody([vector(1)], "mean")));
    await expect(embedTexts(["x"], "passage", signal())).rejects.toMatchObject({
      code: "embed_bad_response",
    });
  });

  it("refuses a wrong shape, a wrong count, a non-finite or a zero vector", async () => {
    fetchMock.mockResolvedValueOnce(respond(200, okBody([vector(1)], "cls", [1, 768])));
    await expect(embedTexts(["x"], "passage", signal())).rejects.toMatchObject({
      code: "embed_bad_response",
    });
    fetchMock.mockResolvedValueOnce(respond(200, okBody([vector(1)])));
    await expect(embedTexts(["x", "y"], "passage", signal())).rejects.toMatchObject({
      code: "embed_bad_response",
    });
    const bad = vector(1);
    bad[5] = Number.NaN;
    fetchMock.mockResolvedValueOnce(respond(200, okBody([bad])));
    await expect(embedTexts(["x"], "passage", signal())).rejects.toMatchObject({
      code: "embed_bad_response",
    });
    fetchMock.mockResolvedValueOnce(respond(200, okBody([vector(0, 0)])));
    await expect(embedTexts(["x"], "passage", signal())).rejects.toMatchObject({
      code: "embed_bad_response",
    });
  });

  it("enforces at most 100 texts a call without calling the service", async () => {
    const texts = Array.from({ length: 101 }, (_, i) => `text ${i}`);
    await expect(embedTexts(texts, "passage", signal())).rejects.toMatchObject({
      code: "embed_batch_too_large",
    });
    await expect(embedTexts(["a", "b", "c", "d"], "query", signal())).rejects.toMatchObject({
      code: "embed_batch_too_large",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a text the model would cut at 512 tokens, and empty texts", async () => {
    const long = Array.from({ length: 600 }, () => "word").join(" ");
    await expect(embedTexts([long], "passage", signal())).rejects.toMatchObject({
      code: "embed_text_too_long",
    });
    await expect(embedTexts(["  "], "passage", signal())).rejects.toMatchObject({
      code: "embed_empty_text",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("classifies 3036 as the daily quota, 3040 and 5xx as retryable, 400 as bad request", async () => {
    fetchMock.mockResolvedValueOnce(
      respond(429, { success: false, errors: [{ code: 3036, message: "daily" }] }),
    );
    const quota = await embedTexts(["x"], "passage", signal()).catch((e: unknown) => e);
    expect(quota).toBeInstanceOf(EmbedError);
    expect(quota).toMatchObject({ code: "embedding_quota", status: 429, cfCodes: [3036] });

    fetchMock.mockResolvedValueOnce(
      respond(429, { success: false, errors: [{ code: 3040, message: "capacity" }] }),
    );
    const capacity = (await embedTexts(["x"], "passage", signal()).catch((e) => e)) as EmbedError;
    expect(capacity.code).toBe("embedding_unavailable");
    expect(capacity.retryable).toBe(true);

    fetchMock.mockResolvedValueOnce(respond(503, { success: false, errors: [] }));
    await expect(embedTexts(["x"], "passage", signal())).rejects.toMatchObject({
      code: "embedding_unavailable",
    });

    fetchMock.mockResolvedValueOnce(respond(400, { success: false, errors: [{ code: 5006 }] }));
    await expect(embedTexts(["x"], "passage", signal())).rejects.toMatchObject({
      code: "embed_bad_request",
    });
  });

  it("maps a network failure to a retryable error and keeps no message", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed: secret detail"));
    const err = (await embedTexts(["x"], "passage", signal()).catch((e) => e)) as EmbedError;
    expect(err.code).toBe("embedding_unavailable");
    expect(err.message).not.toContain("secret");
  });

  it("rejects with the abort reason when the caller aborts", async () => {
    const controller = new AbortController();
    fetchMock.mockImplementationOnce(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    );
    const pending = embedTexts(["x"], "passage", controller.signal);
    const reason = new Error("client gone");
    controller.abort(reason);
    await expect(pending).rejects.toBe(reason);
  });

  it("fails without credentials", async () => {
    vi.stubEnv("CLOUDFLARE_API_TOKEN", "");
    resetEnvForTests();
    await expect(embedTexts(["x"], "passage", signal())).rejects.toMatchObject({
      code: "embed_config",
    });
  });
});

describe("AI_MOCK", () => {
  it("returns deterministic unit vectors without the network", async () => {
    vi.stubEnv("AI_MOCK", "1");
    resetEnvForTests();
    const a = await embedTexts(["The lease ends in March."], "passage", signal());
    const b = await embedTexts(["The lease ends in March."], "passage", signal());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(Array.from(a[0] as Float32Array)).toEqual(Array.from(b[0] as Float32Array));
    expect(Math.hypot(...(a[0] as Float32Array))).toBeCloseTo(1, 5);
  });

  it("puts a query closer to a passage that shares its words", () => {
    const dot = (x: Float32Array, y: Float32Array) => x.reduce((s, v, i) => s + v * (y[i] ?? 0), 0);
    const q = mockVector(`${QUERY_PREFIX}when does the lease end`);
    const near = mockVector("The lease will end on 31 March.");
    const far = mockVector("Quarterly revenue grew by four percent.");
    expect(dot(q, near)).toBeGreaterThan(dot(q, far));
  });
});

describe("helpers", () => {
  it("pads the reservation to the longest text, capped at 512", () => {
    expect(paddedTokens([])).toBe(0);
    // "a" estimates 1 token, "a b c d" 4; + 2 for [CLS] and [SEP].
    expect(paddedTokens(["a", "a b c d"])).toBe(2 * 6);
    const long = Array.from({ length: 700 }, () => "word").join(" ");
    expect(paddedTokens(["a", long])).toBe(2 * MAX_INPUT_TOKENS);
  });

  it("parks until the next 00:05 UTC", () => {
    expect(nextQuotaReset(new Date("2026-12-10T05:00:00Z")).toISOString()).toBe(
      "2026-12-11T00:05:00.000Z",
    );
    expect(nextQuotaReset(new Date("2026-12-10T00:02:00Z")).toISOString()).toBe(
      "2026-12-10T00:05:00.000Z",
    );
  });

  it("normalises and rejects zero vectors", () => {
    expect(Array.from(normalise([3, 4]))).toEqual([0.6000000238418579, 0.800000011920929]);
    expect(() => normalise([0, 0])).toThrow(EmbedError);
  });
});
