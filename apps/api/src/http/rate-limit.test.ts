import type { NextFunction, Request, RequestHandler, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "../lib/errors.js";
import {
  askGlobalRateLimit,
  askUserRateLimit,
  rateLimit,
  retryAfterSeconds,
} from "./rate-limit.js";

// The database is replaced by a fake rpc; the real limiter is exercised in
// test/rate-limit.int.test.ts against the local Supabase stack.
const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock("../db/clients.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../db/clients.js")>()),
  adminClient: () => ({ rpc }),
}));

const userId = "7a1c2a39-9b7e-4d7e-9f57-3b6f9b0c1d2e";

function fakeRes(): Response {
  return { locals: { auth: { userId } } } as unknown as Response;
}

/** Runs the middleware; resolves with the next() spy, rejects with what the middleware threw. */
async function run(handler: RequestHandler, res: Response = fakeRes()) {
  const next = vi.fn();
  await handler({} as Request, res, next as unknown as NextFunction);
  return next;
}

const resetIn = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();

describe("retryAfterSeconds", () => {
  const now = Date.parse("2026-12-10T10:00:00.000Z");

  it("rounds the time left in the window up to whole seconds", () => {
    expect(retryAfterSeconds("2026-12-10T10:00:30.000Z", now, 60)).toBe(30);
    expect(retryAfterSeconds("2026-12-10T10:00:30.200+00:00", now, 60)).toBe(31);
  });

  it("never answers zero, negative or more than one window", () => {
    expect(retryAfterSeconds("2026-12-10T09:59:00.000Z", now, 60)).toBe(1);
    expect(retryAfterSeconds("2026-12-10T12:00:00.000Z", now, 60)).toBe(60);
    expect(retryAfterSeconds("not a time", now, 60)).toBe(60);
  });
});

describe("rateLimit", () => {
  beforeEach(() => {
    rpc.mockReset();
  });

  it("refuses an invalid configuration when it is created", () => {
    expect(() => rateLimit({ name: "a:b", limit: 1, windowSeconds: 60 })).toThrow();
    expect(() => rateLimit({ name: "x", limit: 0, windowSeconds: 60 })).toThrow();
    expect(() => rateLimit({ name: "x", limit: 1.5, windowSeconds: 60 })).toThrow();
    expect(() => rateLimit({ name: "x", limit: 1, windowSeconds: 0 })).toThrow();
  });

  it("counts the request in the caller's bucket and lets it through", async () => {
    rpc.mockResolvedValue({
      data: [{ allowed: true, remaining: 4, reset_at: resetIn(30) }],
      error: null,
    });
    const next = await run(rateLimit({ name: "ask", limit: 5, windowSeconds: 60 }));
    expect(rpc).toHaveBeenCalledWith("consume_rate_limit", {
      p_bucket: `ask:${userId}`,
      p_limit: 5,
      p_window_seconds: 60,
    });
    expect(next).toHaveBeenCalledWith();
  });

  it("uses a custom key when one is given", async () => {
    rpc.mockResolvedValue({
      data: [{ allowed: true, remaining: 0, reset_at: resetIn(5) }],
      error: null,
    });
    await run(rateLimit({ name: "upload", limit: 1, windowSeconds: 60, key: () => "k1" }));
    expect(rpc.mock.calls[0]?.[1]).toMatchObject({ p_bucket: "upload:k1" });
  });

  it("answers rate_limited with the seconds left once the limit is passed", async () => {
    rpc.mockResolvedValue({
      data: [{ allowed: false, remaining: 0, reset_at: resetIn(20) }],
      error: null,
    });
    const handler = rateLimit({ name: "ask", limit: 5, windowSeconds: 60 });
    const failure = await run(handler).catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(HttpError);
    const err = failure as HttpError;
    expect(err.code).toBe("rate_limited");
    expect(err.status).toBe(429);
    expect(err.retryable).toBe(true);
    expect(err.retryAfterSeconds).toBeGreaterThanOrEqual(19);
    expect(err.retryAfterSeconds).toBeLessThanOrEqual(20);
  });

  it("lets the request through when the counter cannot be reached", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "57P01", message: "terminating" } });
    expect(await run(rateLimit({ name: "api", limit: 5, windowSeconds: 60 }))).toHaveBeenCalled();

    rpc.mockRejectedValue(new TypeError("fetch failed"));
    expect(await run(rateLimit({ name: "api", limit: 5, windowSeconds: 60 }))).toHaveBeenCalled();
  });

  it("refuses the request when the counter cannot be reached and failClosed is set", async () => {
    rpc.mockRejectedValue(new TypeError("fetch failed"));
    const handler = rateLimit({ name: "ask", limit: 5, windowSeconds: 60, failClosed: true });
    const next = vi.fn();
    const failure = await Promise.resolve(
      handler({} as Request, fakeRes(), next as unknown as NextFunction),
    ).catch((err: unknown) => err);
    expect(next).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(failure).toBeInstanceOf(HttpError);
    expect((failure as HttpError).code).toBe("internal");
    expect((failure as HttpError).retryable).toBe(true);
  });

  it("fails when no caller is known and no key is given (requireAuth must run first)", async () => {
    const res = { locals: {} } as unknown as Response;
    await expect(
      run(rateLimit({ name: "api", limit: 5, windowSeconds: 60 }), res),
    ).rejects.toThrow();
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("ask limits (DECISIONS.md 10)", () => {
  beforeEach(() => {
    rpc.mockReset();
    rpc.mockResolvedValue({
      data: [{ allowed: true, remaining: 1, reset_at: resetIn(30) }],
      error: null,
    });
  });

  it("counts ask:u:{uid}, 6 per 60 s, and ask:global, 30 per 60 s", async () => {
    await run(askUserRateLimit);
    await run(askGlobalRateLimit);
    expect(rpc.mock.calls.map((c) => c[1])).toEqual([
      { p_bucket: `ask:u:${userId}`, p_limit: 6, p_window_seconds: 60 },
      { p_bucket: "ask:global", p_limit: 30, p_window_seconds: 60 },
    ]);
  });

  it("refuses asking when the counter cannot be reached", async () => {
    rpc.mockRejectedValue(new TypeError("fetch failed"));
    await expect(run(askUserRateLimit)).rejects.toBeInstanceOf(HttpError);
    await expect(run(askGlobalRateLimit)).rejects.toBeInstanceOf(HttpError);
  });
});
