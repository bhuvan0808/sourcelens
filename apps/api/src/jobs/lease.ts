// The 8.4 job functions, called with the secret key. Each lease function matches the job's id,
// its lease token and state 'running', so a cancelled or reclaimed job is never overwritten: the
// call returns false and the caller stops.
import { adminClient } from "../db/clients.js";
import type { Json } from "../db/types.js";
import { type JobRow, type Lane, LEASE_SECONDS, LeaseLostError } from "./types.js";

function token(job: JobRow): string {
  if (!job.lease_token) throw new LeaseLostError();
  return job.lease_token;
}

/** Claims one runnable job of the lane (heavy: only when no heavy job holds a live lease). */
export async function claimJob(lane: Lane): Promise<JobRow | null> {
  const { data, error } = await adminClient().rpc("claim_job", {
    p_lane: lane,
    p_lease_seconds: LEASE_SECONDS,
  });
  if (error) throw error;
  const row = (data ?? [])[0];
  if (!row) return null;
  return {
    ...row,
    cursor: (row.cursor && typeof row.cursor === "object" && !Array.isArray(row.cursor)
      ? row.cursor
      : {}) as Record<string, unknown>,
  } as JobRow;
}

/**
 * Extends the lease and saves the step and cursor (also on `job`). Throws LeaseLostError when the
 * job was cancelled or reclaimed, so nothing after it writes for a job this runner no longer owns.
 */
export async function checkpoint(
  job: JobRow,
  step: string,
  cursor: Record<string, unknown>,
): Promise<void> {
  const { data, error } = await adminClient().rpc("touch_lease", {
    p_job_id: job.id,
    p_lease_token: token(job),
    p_step: step,
    p_cursor: cursor as Json,
    p_lease_seconds: LEASE_SECONDS,
  });
  if (error) throw error;
  if (data !== true) throw new LeaseLostError();
  job.step = step;
  job.cursor = cursor;
}

/** Checks that the lease is still held (and extends it) without changing the cursor. */
export async function assertLease(job: JobRow): Promise<void> {
  await checkpoint(job, job.step ?? "start", job.cursor);
}

export async function yieldJob(job: JobRow): Promise<boolean> {
  const { data, error } = await adminClient().rpc("yield_job", {
    p_job_id: job.id,
    p_lease_token: token(job),
    p_step: job.step ?? "start",
    p_cursor: job.cursor as Json,
  });
  if (error) throw error;
  return data === true;
}

export async function completeJob(job: JobRow): Promise<boolean> {
  const { data, error } = await adminClient().rpc("complete_job", {
    p_job_id: job.id,
    p_lease_token: token(job),
  });
  if (error) throw error;
  return data === true;
}

export async function retryJob(job: JobRow, code: string): Promise<boolean> {
  const { data, error } = await adminClient().rpc("retry_job", {
    p_job_id: job.id,
    p_lease_token: token(job),
    p_error_code: code,
  });
  if (error) throw error;
  return data === true;
}

export async function parkJob(job: JobRow, until: Date, reason: string): Promise<boolean> {
  const { data, error } = await adminClient().rpc("park_job", {
    p_job_id: job.id,
    p_lease_token: token(job),
    p_until: until.toISOString(),
    p_reason: reason,
  });
  if (error) throw error;
  return data === true;
}

/**
 * Fails the job now, with no retry (a permanent error such as an encrypted PDF). The 8.4
 * functions have no fail call, so this is the same guarded update: id, token and 'running'.
 */
export async function failJob(job: JobRow, code: string): Promise<boolean> {
  const now = new Date().toISOString();
  const { data, error } = await adminClient()
    .from("jobs")
    .update({
      state: "failed",
      last_error_code: code,
      finished_at: now,
      updated_at: now,
      lease_until: null,
      lease_token: null,
    })
    .eq("id", job.id)
    .eq("lease_token", token(job))
    .eq("state", "running")
    .select("id");
  if (error) throw error;
  return (data ?? []).length > 0;
}

/** Whether any job could be claimed now: queued and due, or running with an expired lease. */
export async function runnableWorkExists(): Promise<boolean> {
  const now = new Date().toISOString();
  const { data, error } = await adminClient()
    .from("jobs")
    .select("id")
    .or(`and(state.eq.queued,run_after.lte."${now}"),and(state.eq.running,lease_until.lt."${now}")`)
    .limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}
