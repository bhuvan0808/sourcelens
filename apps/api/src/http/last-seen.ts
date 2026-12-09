import { waitUntil } from "@vercel/functions";
import type { RequestHandler } from "express";
import { log } from "../lib/log.js";
import { markSeen } from "../repo/profiles.js";
import { auth } from "./auth.js";

/** At most one last_seen_at write per user per instance in this interval. */
export const LAST_SEEN_INTERVAL_MS = 10 * 60 * 1000;

export interface SeenThrottle {
  /** True when the user is due a write; the slot is then taken until the interval passes. */
  claim(userId: string, now: number): boolean;
  /** Frees a slot taken at `at`, so the next request tries again after a failed write. */
  release(userId: string, at: number): void;
  readonly size: number;
}

/**
 * Per-instance memory of when each user was last written. Bounded: past `maxEntries`, expired
 * entries are dropped, and if that is not enough the map starts over (costing one extra write each).
 */
export function createSeenThrottle(intervalMs: number, maxEntries = 10_000): SeenThrottle {
  const lastWrite = new Map<string, number>();

  const prune = (now: number) => {
    for (const [userId, at] of lastWrite) {
      if (now - at >= intervalMs) lastWrite.delete(userId);
    }
    if (lastWrite.size >= maxEntries) lastWrite.clear();
  };

  return {
    claim(userId, now) {
      const previous = lastWrite.get(userId);
      if (previous !== undefined && now - previous < intervalMs) return false;
      if (previous === undefined && lastWrite.size >= maxEntries) prune(now);
      lastWrite.set(userId, now);
      return true;
    },
    release(userId, at) {
      if (lastWrite.get(userId) === at) lastWrite.delete(userId);
    },
    get size() {
      return lastWrite.size;
    },
  };
}

const throttle = createSeenThrottle(LAST_SEEN_INTERVAL_MS);

/**
 * Records that the caller was active, so guest workspaces expire seven days after last use. The
 * write never delays the response: it runs after next(), kept alive on Vercel by waitUntil, and a
 * failure is only logged.
 */
export const touchLastSeen: RequestHandler = (_req, res, next) => {
  const { userId } = auth(res);
  const now = Date.now();
  if (throttle.claim(userId, now)) {
    const write = markSeen(userId, new Date(now)).catch((err: unknown) => {
      throttle.release(userId, now);
      log.warn("last_seen_failed", { errorName: err instanceof Error ? err.name : "unknown" });
    });
    waitUntil(write);
  }
  next();
};
