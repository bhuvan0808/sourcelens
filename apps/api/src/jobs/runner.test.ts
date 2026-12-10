// runSlice's mapping from handler results to the 8.4 job functions, with the database calls
// replaced by fakes. The SQL guards (lease token, state 'running') are covered by the
// integration tests in test/jobs-ingest.int.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { JobError, type JobRow, LeaseLostError, type StepHandler } from "./types.js";

const lease = vi.hoisted(() => ({
  queue: { light: [] as JobRow[], heavy: [] as JobRow[] },
  calls: [] as string[],
  runnable: false,
}));

vi.mock("./lease.js", () => ({
  claimJob: vi.fn(async (lane: "light" | "heavy") => lease.queue[lane].shift() ?? null),
  completeJob: vi.fn(async (job: JobRow) => {
    lease.calls.push(`complete:${job.id}`);
    return true;
  }),
  yieldJob: vi.fn(async (job: JobRow) => {
    lease.calls.push(`yield:${job.id}:${job.step}`);
    return true;
  }),
  parkJob: vi.fn(async (job: JobRow, until: Date, reason: string) => {
    lease.calls.push(`park:${job.id}:${reason}:${until.toISOString()}`);
    return true;
  }),
  retryJob: vi.fn(async (job: JobRow, code: string) => {
    lease.calls.push(`retry:${job.id}:${code}`);
    return true;
  }),
  failJob: vi.fn(async (job: JobRow, code: string) => {
    lease.calls.push(`fail:${job.id}:${code}`);
    return true;
  }),
  runnableWorkExists: vi.fn(async () => lease.runnable),
}));

vi.mock("./ingest-store.js", () => ({
  markIngestFailed: vi.fn(async (_owner: string, versionId: string, code: string) => {
    lease.calls.push(`version_failed:${versionId}:${code}`);
  }),
}));

vi.mock("./queue.js", () => ({ kickRunner: vi.fn() }));

const { runSlice } = await import("./runner.js");

function job(id: string, kind: JobRow["kind"], extra: Partial<JobRow> = {}): JobRow {
  return {
    id,
    kind,
    state: "running",
    owner_id: "owner-1",
    document_id: "doc-1",
    version_id: `v-${id}`,
    step: null,
    cursor: {},
    attempts: 1,
    max_attempts: 5,
    run_after: new Date().toISOString(),
    lease_until: new Date(Date.now() + 330_000).toISOString(),
    lease_token: "token",
    last_error_code: null,
    idempotency_key: null,
    slices: 0,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    finished_at: null,
    ...extra,
  };
}

const ctx = (ms = 270_000, signal = new AbortController().signal) => ({
  stopAt: Date.now() + ms,
  signal,
});

beforeEach(() => {
  lease.queue.light = [];
  lease.queue.heavy = [];
  lease.calls = [];
  lease.runnable = false;
});

describe("runSlice", () => {
  it("runs every light job, then one heavy job, and maps results to job functions", async () => {
    lease.queue.light = [job("p1", "purge_document"), job("p2", "purge_version")];
    lease.queue.heavy = [job("i1", "ingest"), job("i2", "ingest")];
    const done: StepHandler = async () => "done";
    const result = await runSlice(ctx(), {
      handlers: { purge_document: done, purge_version: done, ingest: done },
      kick: () => lease.calls.push("kick"),
    });
    expect(result).toEqual({ ran: true, jobs: 3, chained: false });
    expect(lease.calls).toEqual(["complete:p1", "complete:p2", "complete:i1"]);
    expect(lease.queue.heavy).toHaveLength(1); // one heavy job per slice
  });

  it("yields with the step and cursor the handler saved, and chains the next slice", async () => {
    lease.queue.heavy = [job("i1", "ingest")];
    const kick = vi.fn();
    const result = await runSlice(ctx(), {
      handlers: {
        ingest: async (j) => {
          j.step = "extract";
          j.cursor = { page: 25 };
          return "yield";
        },
      },
      kick,
    });
    expect(lease.calls).toEqual(["yield:i1:extract"]);
    expect(result.chained).toBe(true);
    expect(kick).toHaveBeenCalledTimes(1);
  });

  it("chains when other work is runnable, and not otherwise", async () => {
    lease.runnable = true;
    const kick = vi.fn();
    await runSlice(ctx(), { handlers: {}, kick });
    expect(kick).toHaveBeenCalledTimes(1);
    lease.runnable = false;
    await runSlice(ctx(), { handlers: {}, kick });
    expect(kick).toHaveBeenCalledTimes(1);
  });

  it("parks with the reason and the time", async () => {
    lease.queue.heavy = [job("i1", "ingest")];
    const until = new Date("2026-12-11T00:05:00Z");
    await runSlice(ctx(), {
      handlers: { ingest: async () => ({ park: until, reason: "embedding_quota" }) },
      kick: vi.fn(),
    });
    expect(lease.calls).toEqual([`park:i1:embedding_quota:${until.toISOString()}`]);
  });

  it("fails a permanent error now and marks the ingest version failed", async () => {
    lease.queue.heavy = [job("i1", "ingest")];
    await runSlice(ctx(), {
      handlers: {
        ingest: async () => {
          throw new JobError("encrypted_pdf", true);
        },
      },
      kick: vi.fn(),
    });
    expect(lease.calls).toEqual(["fail:i1:encrypted_pdf", "version_failed:v-i1:encrypted_pdf"]);
  });

  it("retries other errors with a code and no message, failing the version at the last attempt", async () => {
    lease.queue.heavy = [job("i1", "ingest", { attempts: 2 })];
    const boom = async () => {
      throw new Error("pdf text that must never be logged");
    };
    await runSlice(ctx(), { handlers: { ingest: boom }, kick: vi.fn() });
    expect(lease.calls).toEqual(["retry:i1:internal_error"]);

    lease.calls = [];
    lease.queue.heavy = [job("i2", "ingest", { attempts: 5 })];
    await runSlice(ctx(), { handlers: { ingest: boom }, kick: vi.fn() });
    expect(lease.calls).toEqual(["retry:i2:internal_error", "version_failed:v-i2:internal_error"]);
  });

  it("does nothing more for a job whose lease was lost (cancelled or reclaimed)", async () => {
    lease.queue.heavy = [job("i1", "ingest")];
    await runSlice(ctx(), {
      handlers: {
        ingest: async () => {
          throw new LeaseLostError();
        },
      },
      kick: vi.fn(),
    });
    expect(lease.calls).toEqual([]);
  });

  it("gives the job back without charging an attempt when the slice is aborted", async () => {
    const controller = new AbortController();
    lease.queue.heavy = [job("i1", "ingest", { step: "embed" })];
    await runSlice(ctx(270_000, controller.signal), {
      handlers: {
        ingest: async () => {
          controller.abort();
          throw controller.signal.reason;
        },
      },
      kick: vi.fn(),
    });
    expect(lease.calls).toEqual(["yield:i1:embed"]);
  });

  it("claims nothing when less than 20 s is left", async () => {
    lease.queue.light = [job("p1", "purge_document")];
    lease.queue.heavy = [job("i1", "ingest")];
    const kick = vi.fn();
    const result = await runSlice(ctx(10_000), { handlers: {}, kick });
    expect(result.jobs).toBe(0);
    expect(kick).toHaveBeenCalledTimes(1);
  });

  it("refuses to overlap on one instance", async () => {
    let release: () => void = () => undefined;
    lease.queue.heavy = [job("i1", "ingest")];
    const first = runSlice(ctx(), {
      handlers: {
        ingest: () =>
          new Promise((resolve) => {
            release = () => resolve("done");
          }),
      },
      kick: vi.fn(),
    });
    const second = await runSlice(ctx(), { handlers: {}, kick: vi.fn() });
    expect(second.ran).toBe(false);
    await vi.waitFor(() => expect(lease.queue.heavy).toHaveLength(0));
    release();
    expect((await first).ran).toBe(true);
  });
});
