// The runner route's kill switch (DECISIONS.md 7.2): with app_config.ingest_enabled false it
// answers 204 and runs nothing. Unit test with the database, env and runner replaced, so it never
// changes the shared app_config row that other test files read.
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const SECRET = "unit-test-runner-secret";
const { ingestEnabled, runSlice } = vi.hoisted(() => ({
  ingestEnabled: { value: false },
  runSlice: vi.fn(async () => ({ ran: true, jobs: 0, chained: false })),
}));

vi.mock("../config/env.js", () => ({
  getEnv: () => ({ JOB_RUNNER_SECRET: SECRET, CRON_SECRET: undefined }),
}));
vi.mock("../lib/app-config.js", () => ({
  getAppConfig: async () => ({
    asking_enabled: true,
    ingest_enabled: ingestEnabled.value,
    paid_enabled: true,
    free_enabled: true,
  }),
}));
vi.mock("../jobs/runner.js", () => ({ runSlice, isSliceRunning: () => false }));
vi.mock("../jobs/queue.js", () => ({ kickRunner: vi.fn() }));
vi.mock("../llm/budget.js", () => ({ refresh: vi.fn() }));
vi.mock("../db/clients.js", () => ({ adminClient: vi.fn() }));

const { internalRouter } = await import("./internal.js");
const { errorHandler } = await import("../lib/errors.js");

let server: Server;
let url: string;

beforeAll(async () => {
  const app = express();
  app.use("/internal", internalRouter);
  app.use(errorHandler);
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/internal/jobs/run`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const post = (authorization?: string) =>
  fetch(url, {
    method: "POST",
    headers: authorization ? { Authorization: authorization } : {},
  });

describe("POST /internal/jobs/run kill switch", () => {
  it("answers 204 and runs nothing while ingest is switched off", async () => {
    ingestEnabled.value = false;
    expect((await post(`Bearer ${SECRET}`)).status).toBe(204);
    expect(runSlice).not.toHaveBeenCalled();
  });

  it("checks the secret before the switch", async () => {
    expect((await post()).status).toBe(401);
    expect((await post("Bearer nope")).status).toBe(401);
  });

  it("runs a slice once ingest is switched back on", async () => {
    ingestEnabled.value = true;
    expect((await post(`Bearer ${SECRET}`)).status).toBe(202);
    await new Promise((r) => setTimeout(r, 20));
    expect(runSlice).toHaveBeenCalledTimes(1);
  });
});
