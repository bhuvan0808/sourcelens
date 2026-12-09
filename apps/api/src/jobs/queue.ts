import { waitUntil } from "@vercel/functions";
import { getEnv } from "../config/env.js";
import { adminClient } from "../db/clients.js";
import { log } from "../lib/log.js";

export type JobKind = "ingest" | "brief" | "purge_version" | "purge_document" | "purge_account";

export interface EnqueueInput {
  kind: JobKind;
  ownerId: string;
  documentId?: string | null;
  versionId?: string | null;
  cursor?: Record<string, unknown>;
  /** When set, a second enqueue with the same key returns the existing job instead of a new one. */
  idempotencyKey?: string;
}

/**
 * Inserts a job row with the secret key (CLAUDE.md invariant 3: owner_id is always set from the
 * verified caller, never from the request body) and asks the runner to start. Returns the job id.
 */
export async function enqueueJob(input: EnqueueInput): Promise<string> {
  const db = adminClient();
  const row = {
    kind: input.kind,
    owner_id: input.ownerId,
    document_id: input.documentId ?? null,
    version_id: input.versionId ?? null,
    cursor: (input.cursor ?? {}) as never,
    idempotency_key: input.idempotencyKey ?? null,
  };

  const { data, error } = await db.from("jobs").insert(row).select("id").single();
  if (error) {
    // 23505: unique violation on idempotency_key, so the job already exists.
    if (error.code !== "23505" || !input.idempotencyKey) throw error;
    const { data: existing, error: findError } = await db
      .from("jobs")
      .select("id")
      .eq("idempotency_key", input.idempotencyKey)
      .eq("owner_id", input.ownerId)
      .single();
    if (findError) throw findError;
    kickRunner();
    return existing.id;
  }
  log.info("job_enqueued", { jobId: data.id, kind: input.kind });
  kickRunner();
  return data.id;
}

/**
 * Asks the job runner to claim work, without delaying the caller's response. If this request is
 * lost, the pg_cron pump calls the runner within a minute anyway, so failures are only logged.
 */
export function kickRunner(): void {
  const env = getEnv();
  if (!env.JOB_RUNNER_SECRET) {
    log.warn("job_kick_skipped", { reason: "no_secret" });
    return;
  }
  const url = new URL("/internal/jobs/run", env.API_PUBLIC_URL);
  const request = fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.JOB_RUNNER_SECRET}` },
    signal: AbortSignal.timeout(5_000),
  })
    .then((res) => {
      if (!res.ok && res.status !== 202) log.warn("job_kick_failed", { status: res.status });
    })
    .catch((err: unknown) => {
      log.warn("job_kick_failed", { errorName: err instanceof Error ? err.name : "unknown" });
    });
  waitUntil(request);
}
