import type { Request, RequestHandler, Response } from "express";
import { adminClient } from "../db/clients.js";
import { HttpError } from "../lib/errors.js";
import { log } from "../lib/log.js";
import { auth } from "./auth.js";

export interface RateLimitOptions {
  /** Names the limit, for example "api" or "ask". Buckets are `${name}:${key}`, so limits never share counts. */
  name: string;
  /** Requests allowed per window. */
  limit: number;
  /** Length of the fixed window, in seconds. */
  windowSeconds: number;
  /** Who is counted. Defaults to the verified caller's id, so requireAuth must run first. */
  key?: (req: Request, res: Response) => string;
  /**
   * Refuse requests when the limiter cannot be reached, instead of letting them through. For
   * routes that spend money (asking); everything else stays available when the counter is down.
   */
  failClosed?: boolean;
}

const NAME = /^[A-Za-z0-9_.-]+$/;

/**
 * Fixed-window limit shared by every serverless instance: counts live in Postgres
 * (consume_rate_limit), not in memory. Past the limit the request gets 429 `rate_limited` with
 * Retry-After set to the seconds left in the window (IMPLEMENTATION.md 11.5).
 */
export function rateLimit(options: RateLimitOptions): RequestHandler {
  const { name, limit, windowSeconds, failClosed = false } = options;
  if (!NAME.test(name)) throw new Error(`rateLimit: invalid name "${name}".`);
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new Error("rateLimit: limit must be a positive whole number.");
  }
  if (!Number.isSafeInteger(windowSeconds) || windowSeconds < 1) {
    throw new Error("rateLimit: windowSeconds must be a positive whole number.");
  }
  const keyOf = options.key ?? ((_req: Request, res: Response) => auth(res).userId);

  return async (req, res, next) => {
    const key = keyOf(req, res);
    if (!key) throw new Error(`rateLimit(${name}): empty key.`);

    const verdict = await consume(`${name}:${key}`, limit, windowSeconds);
    if (verdict.kind === "unavailable") {
      log.warn("rate_limit_unavailable", { limiter: name, failClosed, errorCode: verdict.code });
      if (failClosed) {
        throw new HttpError("internal", "This is unavailable for a moment. Try again shortly.", {
          retryable: true,
        });
      }
      next();
      return;
    }
    if (!verdict.allowed) {
      log.info("rate_limited", { limiter: name, userId: res.locals.auth?.userId });
      throw new HttpError(
        "rate_limited",
        "Too many requests in a short time. Wait, then try again.",
        {
          retryable: true,
          retryAfterSeconds: retryAfterSeconds(verdict.resetAt, Date.now(), windowSeconds),
        },
      );
    }
    next();
  };
}

/** Every authenticated route: 300 requests a minute per user. */
export const globalRateLimit: RequestHandler = rateLimit({
  name: "api",
  limit: 300,
  windowSeconds: 60,
});

/**
 * POST /ask limits (DECISIONS.md 10): bucket `ask:u:{uid}`, 6 per 60 s per user, and `ask:global`,
 * 30 per 60 s for everyone. Asking spends money, so both refuse when the counter is unreachable.
 * Mount the per-user limit first, so one user's burst does not use up the global allowance.
 */
export const askUserRateLimit: RequestHandler = rateLimit({
  name: "ask",
  limit: 6,
  windowSeconds: 60,
  key: (_req, res) => `u:${auth(res).userId}`,
  failClosed: true,
});

export const askGlobalRateLimit: RequestHandler = rateLimit({
  name: "ask",
  limit: 30,
  windowSeconds: 60,
  key: () => "global",
  failClosed: true,
});

/**
 * Whole seconds until the window resets: at least 1, at most one window, so a clock difference
 * between the API and the database never produces a zero, negative or absurd Retry-After.
 */
export function retryAfterSeconds(resetAt: string, nowMs: number, windowSeconds: number): number {
  const resetMs = Date.parse(resetAt);
  if (Number.isNaN(resetMs)) return windowSeconds;
  return Math.min(windowSeconds, Math.max(1, Math.ceil((resetMs - nowMs) / 1000)));
}

type Verdict =
  | { kind: "counted"; allowed: boolean; resetAt: string }
  | { kind: "unavailable"; code: string };

/** Counts one request in the bucket. Never throws: a failure is reported as "unavailable". */
async function consume(bucket: string, limit: number, windowSeconds: number): Promise<Verdict> {
  try {
    const { data, error } = await adminClient().rpc("consume_rate_limit", {
      p_bucket: bucket,
      p_limit: limit,
      p_window_seconds: windowSeconds,
    });
    if (error) return { kind: "unavailable", code: error.code || "db_error" };
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row.allowed !== "boolean") return { kind: "unavailable", code: "no_row" };
    return { kind: "counted", allowed: row.allowed, resetAt: row.reset_at };
  } catch (err) {
    return { kind: "unavailable", code: err instanceof Error ? err.name : "unknown" };
  }
}
