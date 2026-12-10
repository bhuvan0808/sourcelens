import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { ErrorBody, Settings } from "@sourcelens/shared";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { adminClient } from "../src/db/clients.js";
import { requireAuth } from "../src/http/auth.js";
import { rateLimit } from "../src/http/rate-limit.js";
import { errorHandler } from "../src/lib/errors.js";
import {
  apiAs,
  createTestUser,
  deleteTestUser,
  type RunningApi,
  startApi,
  type TestUser,
} from "./helpers.js";

// The Postgres-backed limiter on a tiny app with a small limit (not the real global limit), and
// the last-seen middleware on the real app. Two accounts each.

/** Serves an app on a random local port, like startApi does for the real one. */
async function serve(app: express.Express): Promise<RunningApi> {
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** Fixed windows: wait out the last few seconds of one, so a burst cannot straddle two. */
async function awayFromWindowEdge(windowSeconds: number, marginSeconds = 5) {
  const left = windowSeconds - ((Date.now() / 1000) % windowSeconds);
  if (left < marginSeconds) await new Promise((r) => setTimeout(r, (left + 1) * 1000));
}

describe("rateLimit", () => {
  const name = `itest-${randomUUID().slice(0, 8)}`;
  const LIMIT = 3;
  const WINDOW = 3600;
  let tiny: RunningApi;
  let a: TestUser;
  let b: TestUser;

  beforeAll(async () => {
    [a, b] = await Promise.all([createTestUser("user"), createTestUser("user")]);
    const app = express();
    app.get(
      "/limited",
      requireAuth,
      rateLimit({ name, limit: LIMIT, windowSeconds: WINDOW }),
      (_req, res) => {
        res.json({ ok: true });
      },
    );
    app.use(errorHandler);
    tiny = await serve(app);
  });

  afterAll(async () => {
    await tiny?.close();
    const buckets = [a, b].filter(Boolean).map((u) => `${name}:${u.id}`);
    await adminClient().from("rate_limits").delete().in("bucket", buckets);
    for (const user of [a, b]) if (user) await deleteTestUser(user);
  });

  it("answers 429 with Retry-After once an account passes the limit; accounts count apart", async () => {
    await awayFromWindowEdge(WINDOW);
    const callA = apiAs(tiny, a.token);
    const callB = apiAs(tiny, b.token);

    for (let i = 0; i < LIMIT; i++) {
      const res = await callA("GET", "/limited");
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ ok: true });
    }
    const refused = await callA("GET", "/limited");
    expect(refused.status).toBe(429);
    const retryAfter = Number(refused.headers.get("retry-after"));
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(WINDOW);
    expect(ErrorBody.parse(refused.body).error).toMatchObject({
      code: "rate_limited",
      retryable: true,
    });

    // B has its own bucket: A's burst did not use any of it.
    for (let i = 0; i < LIMIT; i++) expect((await callB("GET", "/limited")).status).toBe(200);
    const refusedB = await callB("GET", "/limited");
    expect(refusedB.status).toBe(429);
    ErrorBody.parse(refusedB.body);

    // The counts live in Postgres, one bucket per account.
    const { data, error } = await adminClient()
      .from("rate_limits")
      .select("bucket, count")
      .in("bucket", [`${name}:${a.id}`, `${name}:${b.id}`]);
    if (error) throw error;
    expect(data.map((row) => row.count)).toEqual([LIMIT + 1, LIMIT + 1]);
  });

  it("still refuses before authentication when no caller is known", async () => {
    const res = await apiAs(tiny)("GET", "/limited");
    expect(res.status).toBe(401);
    expect(ErrorBody.parse(res.body).error.code).toBe("unauthorized");
  });
});

describe("touchLastSeen", () => {
  const OLD = "2026-11-01T00:00:00.000Z";
  let api: RunningApi;
  let c: TestUser;
  let d: TestUser;

  async function lastSeen(userId: string) {
    const { data, error } = await adminClient()
      .from("profiles")
      .select("last_seen_at")
      .eq("id", userId)
      .single();
    if (error) throw error;
    return Date.parse(data.last_seen_at);
  }

  async function setLastSeen(userIds: string[], at: string) {
    const { error } = await adminClient()
      .from("profiles")
      .update({ last_seen_at: at })
      .in("id", userIds);
    if (error) throw error;
  }

  beforeAll(async () => {
    api = await startApi();
    // Fresh accounts: this process has never seen them, so nothing is throttled yet.
    [c, d] = await Promise.all([createTestUser("user"), createTestUser("user")]);
  });

  afterAll(async () => {
    for (const user of [c, d]) if (user) await deleteTestUser(user);
    await api?.close();
  });

  it("records the caller's activity, not another account's, at most once per interval", async () => {
    await setLastSeen([c.id, d.id], OLD);
    const before = Date.now() - 60_000;

    const res = await apiAs(api, c.token)("GET", "/settings");
    expect(res.status).toBe(200);
    Settings.parse(res.body);

    // The write happens after the response; wait for it.
    await vi.waitFor(async () => expect(await lastSeen(c.id)).toBeGreaterThan(before), {
      timeout: 5_000,
      interval: 100,
    });
    expect(await lastSeen(d.id)).toBe(Date.parse(OLD));

    // A second request within ten minutes does not write again.
    await setLastSeen([c.id], OLD);
    expect((await apiAs(api, c.token)("GET", "/settings")).status).toBe(200);
    await new Promise((r) => setTimeout(r, 500));
    expect(await lastSeen(c.id)).toBe(Date.parse(OLD));

    // The other account is recorded on its own first request.
    expect((await apiAs(api, d.token)("GET", "/settings")).status).toBe(200);
    await vi.waitFor(async () => expect(await lastSeen(d.id)).toBeGreaterThan(before), {
      timeout: 5_000,
      interval: 100,
    });
  });
});
