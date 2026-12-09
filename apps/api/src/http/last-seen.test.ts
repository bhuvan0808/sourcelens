import type { NextFunction, Request, Response } from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSeenThrottle, LAST_SEEN_INTERVAL_MS, touchLastSeen } from "./last-seen.js";

// The profile write is replaced by a spy; test/rate-limit.int.test.ts checks the real write.
const { markSeen } = vi.hoisted(() => ({ markSeen: vi.fn() }));
vi.mock("../repo/profiles.js", () => ({ markSeen }));

const req = {} as Request;
const res = (userId: string) => ({ locals: { auth: { userId } } }) as unknown as Response;

function touch(userId: string) {
  const next = vi.fn();
  touchLastSeen(req, res(userId), next as unknown as NextFunction);
  return next;
}

describe("createSeenThrottle", () => {
  it("allows one write per user per interval", () => {
    const throttle = createSeenThrottle(1000);
    expect(throttle.claim("a", 0)).toBe(true);
    expect(throttle.claim("a", 999)).toBe(false);
    expect(throttle.claim("b", 500)).toBe(true);
    expect(throttle.claim("a", 1000)).toBe(true);
  });

  it("frees the slot after a failed write, so the next request tries again", () => {
    const throttle = createSeenThrottle(1000);
    throttle.claim("a", 0);
    throttle.release("a", 0);
    expect(throttle.claim("a", 1)).toBe(true);
  });

  it("does not free a newer slot when an older write fails late", () => {
    const throttle = createSeenThrottle(1000);
    throttle.claim("a", 0);
    throttle.claim("a", 1000);
    throttle.release("a", 0);
    expect(throttle.claim("a", 1001)).toBe(false);
  });

  it("stays bounded: drops expired entries first, then starts over", () => {
    const throttle = createSeenThrottle(1000, 3);
    throttle.claim("a", 0);
    throttle.claim("b", 0);
    throttle.claim("c", 1500);
    throttle.claim("d", 1500);
    expect(throttle.size).toBe(2);

    const full = createSeenThrottle(1000, 2);
    full.claim("a", 0);
    full.claim("b", 0);
    full.claim("c", 10);
    expect(full.size).toBe(1);
    expect(full.claim("a", 20)).toBe(true);
  });
});

describe("touchLastSeen", () => {
  afterEach(() => {
    vi.useRealTimers();
    markSeen.mockReset();
  });

  it("calls next at once, without waiting for the write", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T10:00:00.000Z"));
    markSeen.mockReturnValue(new Promise(() => {}));
    const next = touch("user-1");
    expect(next).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledWith();
    expect(markSeen).toHaveBeenCalledWith("user-1", new Date("2026-12-10T10:00:00.000Z"));
  });

  it("writes at most once per user in each interval", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T11:00:00.000Z"));
    markSeen.mockResolvedValue(undefined);
    touch("user-2");
    touch("user-3");
    vi.setSystemTime(Date.now() + LAST_SEEN_INTERVAL_MS - 1);
    touch("user-2");
    expect(markSeen).toHaveBeenCalledTimes(2);
    vi.setSystemTime(Date.now() + 1);
    touch("user-2");
    expect(markSeen).toHaveBeenCalledTimes(3);
    expect(markSeen.mock.calls.map((call) => call[0])).toEqual(["user-2", "user-3", "user-2"]);
  });

  it("does not fail the request when the write fails, and tries again on the next one", async () => {
    markSeen.mockRejectedValueOnce(new Error("database unavailable"));
    markSeen.mockResolvedValue(undefined);
    expect(touch("user-4")).toHaveBeenCalledOnce();
    await new Promise((resolve) => setTimeout(resolve, 0));
    touch("user-4");
    expect(markSeen).toHaveBeenCalledTimes(2);
  });
});
