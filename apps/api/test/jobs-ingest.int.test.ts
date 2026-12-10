// The ingest job through the runner (DECISIONS.md 7.1 to 7.4), against local Supabase with
// AI_MOCK=1 (deterministic vectors, no network): a document reaches ready with passages and
// embeddings; a crashed slice is reclaimed after its lease expires and finishes; a cancelled job
// is never overwritten; encrypted and oversized PDFs fail with their codes. A second account
// checks that nothing written for the first is visible to it.
import { randomUUID } from "node:crypto";
import { EMBEDDING_MODEL_ID } from "@sourcelens/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { adminClient, userClient } from "../src/db/clients.js";
import { ingestDeps, ingestHandler } from "../src/jobs/ingest.js";
import { runnableWorkExists } from "../src/jobs/lease.js";
import { runSlice } from "../src/jobs/runner.js";
import { LeaseLostError, type StepHandler } from "../src/jobs/types.js";
import { fixtureBytes, sampleBytes } from "./fixtures/load.js";
import { createTestUser, deleteTestUser, type TestUser } from "./helpers.js";

// Never ask a runner on API_PUBLIC_URL to start: these tests run the slices themselves.
const savedRunnerSecret = process.env.JOB_RUNNER_SECRET;
process.env.JOB_RUNNER_SECRET = "";
const savedPaidMode = ingestDeps.paidMode;

const admin = () => adminClient();
const noKick = () => undefined;

/** A PDF of `count` pages, each with a few distinct lines of plain text (Helvetica). */
function manyPagesPdf(count: number): Uint8Array {
  const words = [
    "valve",
    "pump",
    "ledger",
    "invoice",
    "harbour",
    "signal",
    "copper",
    "timber",
    "orchard",
    "ferry",
    "lantern",
    "quarry",
    "meadow",
    "bridge",
    "canal",
    "engine",
    "furnace",
    "granary",
    "kettle",
    "mill",
    "anchor",
    "barrel",
    "compass",
    "dock",
    "gate",
    "hinge",
    "jetty",
    "kiln",
  ];
  let seed = 7;
  const next = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed;
  };
  const sentence = () =>
    `${Array.from({ length: 12 }, () => words[next() % words.length]).join(" ")}.`;
  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "", // pages tree, filled below
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ];
  const kids: number[] = [];
  for (let p = 0; p < count; p++) {
    const lines = [sentence(), sentence(), sentence(), sentence()];
    const stream = [
      "BT",
      "/F1 12 Tf",
      "14 TL",
      "72 720 Td",
      ...lines.map((l) => `(${l}) Tj T*`),
      "ET",
    ].join("\n");
    objects.push(
      `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`,
    );
    const contentRef = objects.length;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentRef} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
    );
    kids.push(objects.length);
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${count} >>`;
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, "latin1"));
}

interface Seeded {
  documentId: string;
  versionId: string;
  jobId: string;
}

/** A document with version 1 queued, its file in storage and an ingest job, as complete leaves them. */
async function seedVersion(
  user: TestUser,
  bytes: Uint8Array,
  title = "Test manual",
  isSample = false,
): Promise<Seeded> {
  const documentId = randomUUID();
  const versionId = randomUUID();
  const path = `${user.id}/${documentId}/${versionId}.pdf`;
  const doc = await admin()
    .from("documents")
    .insert({ id: documentId, owner_id: user.id, title, is_sample: isSample });
  if (doc.error) throw doc.error;
  const version = await admin()
    .from("document_versions")
    .insert({
      id: versionId,
      document_id: documentId,
      owner_id: user.id,
      version_no: 1,
      file_name: "test.pdf",
      object_path: path,
      byte_size: bytes.byteLength,
      sha256: isSample ? null : "0".repeat(64),
      status: "queued",
    });
  if (version.error) throw version.error;
  const upload = await admin()
    .storage.from("documents")
    .upload(path, bytes, { contentType: "application/pdf", upsert: true });
  if (upload.error) throw upload.error;
  const job = await admin()
    .from("jobs")
    .insert({
      kind: "ingest",
      owner_id: user.id,
      document_id: documentId,
      version_id: versionId,
      idempotency_key: `ingest:${versionId}`,
    })
    .select("id")
    .single();
  if (job.error) throw job.error;
  return { documentId, versionId, jobId: job.data.id };
}

async function jobRow(jobId: string) {
  const { data, error } = await admin().from("jobs").select("*").eq("id", jobId).single();
  if (error) throw error;
  return data;
}

async function versionRow(versionId: string) {
  const { data, error } = await admin()
    .from("document_versions")
    .select("*")
    .eq("id", versionId)
    .single();
  if (error) throw error;
  return data;
}

async function registry(): Promise<Record<string, StepHandler>> {
  return (await import("../src/jobs/registry.js")).handlers;
}

/**
 * Runs slices until the job leaves the queue. Other files' leftover jobs may be claimed first
 * (the heavy lane takes the oldest), so this loops.
 */
async function runUntilSettled(jobId: string, handlers?: Record<string, StepHandler>) {
  for (let i = 0; i < 120; i++) {
    const job = await jobRow(jobId);
    if (job.state === "done" || job.state === "failed" || job.state === "cancelled") return job;
    const result = await runSlice(
      { stopAt: Date.now() + 270_000, signal: new AbortController().signal },
      { kick: noKick, handlers },
    );
    if (result.jobs === 0) await new Promise((r) => setTimeout(r, 250));
  }
  return jobRow(jobId);
}

let owner: TestUser;
let other: TestUser;
let guest: TestUser;

beforeAll(async () => {
  [owner, other, guest] = await Promise.all([
    createTestUser("user"),
    createTestUser("user"),
    createTestUser("guest"),
  ]);
  // Brief scheduling would ask the model layer; these tests only need it skipped.
  ingestDeps.paidMode = async () => "off";
});

beforeEach(async () => {
  // Local stack only (setup-integration refuses other URLs): today's global page and token pools
  // are shared by every test run, so they are reset to keep repeated runs from parking.
  const today = new Date().toISOString().slice(0, 10);
  await admin()
    .from("provider_quota")
    .delete()
    .in("scope", ["pages", "guest-pages", "workers-ai"])
    .eq("day_key", today);
});

afterAll(async () => {
  ingestDeps.paidMode = savedPaidMode;
  process.env.JOB_RUNNER_SECRET = savedRunnerSecret;
  await Promise.all([owner, other, guest].filter(Boolean).map((u) => deleteTestUser(u)));
});

describe("ingest through runSlice", () => {
  it("takes a PDF to ready with pages, passages, vectors, coverage and flags", async () => {
    const seeded = await seedVersion(owner, fixtureBytes("contract"), "Services agreement");
    const job = await runUntilSettled(seeded.jobId);
    expect(job.state).toBe("done");
    // The runner's "is more work due?" query is valid PostgREST (it ends every slice).
    await expect(runnableWorkExists()).resolves.toBeTypeOf("boolean");

    const version = await versionRow(seeded.versionId);
    expect(version.status).toBe("ready");
    expect(version.error_code).toBeNull();
    expect(version.page_count).toBe(8);
    expect(version.embedding_model).toBe(EMBEDDING_MODEL_ID);
    expect(version.parser_version).toBeTruthy();
    expect(version.progress).toBeNull();
    expect(version.coverage).toMatchObject({
      pagesTotal: 8,
      pagesWithText: 8,
      instructionPages: [8],
      keywordOnlyPassages: 0,
    });

    const { data: document } = await admin()
      .from("documents")
      .select("active_version_id")
      .eq("id", seeded.documentId)
      .single();
    expect(document?.active_version_id).toBe(seeded.versionId);

    const { data: chunks } = await admin()
      .from("chunks")
      .select("id, ordinal, embedding")
      .eq("owner_id", owner.id)
      .eq("version_id", seeded.versionId)
      .order("ordinal");
    expect(chunks?.length ?? 0).toBeGreaterThan(0);
    expect(chunks?.every((c) => c.embedding !== null)).toBe(true);
    expect(chunks?.map((c) => c.ordinal)).toEqual(chunks?.map((_, i) => i));

    const { data: pages } = await admin()
      .from("pages")
      .select("page_no, kind, lines")
      .eq("owner_id", owner.id)
      .eq("version_id", seeded.versionId)
      .order("page_no");
    expect(pages?.map((p) => p.page_no)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(pages?.every((p) => p.lines === null)).toBe(true);

    // Paid mode was off, so the brief is recorded as skipped rather than queued.
    const { data: brief } = await admin()
      .from("document_briefs")
      .select("status, content")
      .eq("version_id", seeded.versionId)
      .single();
    expect(brief).toMatchObject({ status: "skipped", content: { reason: "budget" } });

    const { data: usage } = await admin()
      .from("usage_daily")
      .select("pages_ingested")
      .eq("owner_id", owner.id)
      .single();
    expect(usage?.pages_ingested).toBe(8);

    // Through row-level security, the owner sees the passages and the other account sees none.
    const mine = await userClient(owner.token)
      .from("chunks")
      .select("id")
      .eq("version_id", seeded.versionId);
    expect(mine.data?.length).toBe(chunks?.length);
    const theirs = await userClient(other.token)
      .from("chunks")
      .select("id")
      .eq("version_id", seeded.versionId);
    expect(theirs.data ?? []).toEqual([]);
    const theirPages = await userClient(other.token)
      .from("pages")
      .select("page_no")
      .eq("version_id", seeded.versionId);
    expect(theirPages.data ?? []).toEqual([]);
  });

  it("resumes after a crash: the lease expires and a new claim finishes from the cursor", async () => {
    const seeded = await seedVersion(owner, manyPagesPdf(60));
    const real = await registry();
    let crashed = false;
    // The first slice of this job works until 25 pages are staged, then dies without a word.
    const crashing: StepHandler = async (job, ctx) => {
      if (job.id !== seeded.jobId || crashed) return ingestHandler(job, ctx);
      crashed = true;
      const result = await ingestHandler(job, {
        signal: ctx.signal,
        get stopAt() {
          return Number(job.cursor.page ?? 0) >= 25 ? 0 : ctx.stopAt;
        },
      });
      expect(result).toBe("yield");
      throw new LeaseLostError(); // the runner records nothing, as if the process had died
    };
    const handlers = { ...real, ingest: crashing };

    for (let i = 0; i < 120 && !crashed; i++) {
      const r = await runSlice(
        { stopAt: Date.now() + 270_000, signal: new AbortController().signal },
        { kick: noKick, handlers },
      );
      if (r.jobs === 0) await new Promise((res) => setTimeout(res, 250));
    }
    expect(crashed).toBe(true);
    const stuck = await jobRow(seeded.jobId);
    expect(stuck.state).toBe("running");
    expect(stuck.attempts).toBe(1);
    expect(stuck.step).toBe("extract");
    expect(stuck.cursor).toMatchObject({ page: 25, pageCount: 60 });

    // While the lease is live, nobody else may claim the job.
    await runSlice(
      { stopAt: Date.now() + 270_000, signal: new AbortController().signal },
      { kick: noKick, handlers: real },
    );
    expect((await jobRow(seeded.jobId)).attempts).toBe(1);

    // The lease expires (330 s in production); a later claim counts the crash and carries on.
    const expire = await admin()
      .from("jobs")
      .update({ lease_until: new Date(Date.now() - 1000).toISOString() })
      .eq("id", seeded.jobId);
    expect(expire.error).toBeNull();
    const job = await runUntilSettled(seeded.jobId, real);
    expect(job.state).toBe("done");
    expect(job.attempts).toBe(2);

    const version = await versionRow(seeded.versionId);
    expect(version.status).toBe("ready");
    expect(version.page_count).toBe(60);
    const { count: pageCount } = await admin()
      .from("pages")
      .select("*", { count: "exact", head: true })
      .eq("version_id", seeded.versionId);
    expect(pageCount).toBe(60);
    const { data: unembedded } = await admin()
      .from("chunks")
      .select("id")
      .eq("version_id", seeded.versionId)
      .is("embedding", null);
    expect(unembedded).toEqual([]);
  });

  it("never overwrites a job cancelled mid-way, and writes nothing more for it", async () => {
    const seeded = await seedVersion(owner, manyPagesPdf(60));
    const real = await registry();
    let cancelled = false;
    const cancelling: StepHandler = async (job, ctx) => {
      if (job.id !== seeded.jobId) return ingestHandler(job, ctx);
      const result = await ingestHandler(job, {
        signal: ctx.signal,
        get stopAt() {
          return Number(job.cursor.page ?? 0) >= 25 ? 0 : ctx.stopAt;
        },
      });
      // The document is replaced or deleted while the slice runs: its jobs are cancelled.
      const { error } = await admin()
        .from("jobs")
        .update({ state: "cancelled", finished_at: new Date().toISOString() })
        .eq("id", job.id)
        .eq("owner_id", owner.id);
      if (error) throw error;
      cancelled = true;
      return result;
    };
    for (let i = 0; i < 120 && !cancelled; i++) {
      const r = await runSlice(
        { stopAt: Date.now() + 270_000, signal: new AbortController().signal },
        { kick: noKick, handlers: { ...real, ingest: cancelling } },
      );
      if (r.jobs === 0) await new Promise((res) => setTimeout(res, 250));
    }
    expect(cancelled).toBe(true);

    const job = await jobRow(seeded.jobId);
    expect(job.state).toBe("cancelled"); // yield_job found no running row to change
    expect(job.slices).toBe(0);

    // A cancelled job is never claimed again.
    await runUntilSettled(seeded.jobId, real);
    await runSlice(
      { stopAt: Date.now() + 270_000, signal: new AbortController().signal },
      { kick: noKick, handlers: real },
    );
    expect((await jobRow(seeded.jobId)).state).toBe("cancelled");
    const { count } = await admin()
      .from("pages")
      .select("*", { count: "exact", head: true })
      .eq("version_id", seeded.versionId);
    expect(count).toBe(25);
    expect((await versionRow(seeded.versionId)).status).not.toBe("ready");
  });

  it("yields before stopAt, refunds the attempt, chains the next slice and resumes", async () => {
    const seeded = await seedVersion(owner, manyPagesPdf(40));
    const real = await registry();
    let yielded = false;
    let kicks = 0;
    const short: StepHandler = async (job, ctx) => {
      if (job.id !== seeded.jobId || yielded) return ingestHandler(job, ctx);
      yielded = true;
      return ingestHandler(job, {
        signal: ctx.signal,
        get stopAt() {
          return Number(job.cursor.page ?? 0) >= 25 ? 0 : ctx.stopAt;
        },
      });
    };
    for (let i = 0; i < 120 && !yielded; i++) {
      const r = await runSlice(
        { stopAt: Date.now() + 270_000, signal: new AbortController().signal },
        {
          kick: () => {
            kicks += 1;
          },
          handlers: { ...real, ingest: short },
        },
      );
      if (r.jobs === 0) await new Promise((res) => setTimeout(res, 250));
    }
    const paused = await jobRow(seeded.jobId);
    expect(paused).toMatchObject({ state: "queued", attempts: 0, slices: 1, step: "extract" });
    expect(paused.cursor).toMatchObject({ page: 25, pageCount: 40 });
    expect(kicks).toBeGreaterThan(0);
    expect((await versionRow(seeded.versionId)).progress).toMatchObject({
      stage: "parse",
      pagesDone: 25,
      pagesTotal: 40,
    });

    const job = await runUntilSettled(seeded.jobId, real);
    expect(job).toMatchObject({ state: "done", slices: 1 });
    expect((await versionRow(seeded.versionId)).status).toBe("ready");
  });

  it("parks until 00:05 UTC when the day's embedding tokens are spent, then finishes", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const full = await admin()
      .from("provider_quota")
      .upsert({ scope: "workers-ai", day_key: today, requests: 0, tokens: 4_300_000 });
    expect(full.error).toBeNull();
    const seeded = await seedVersion(owner, fixtureBytes("contract"));
    let job = await jobRow(seeded.jobId);
    for (let i = 0; i < 120 && job.last_error_code !== "embedding_quota"; i++) {
      const r = await runSlice(
        { stopAt: Date.now() + 270_000, signal: new AbortController().signal },
        { kick: noKick },
      );
      if (r.jobs === 0) await new Promise((res) => setTimeout(res, 250));
      job = await jobRow(seeded.jobId);
    }
    expect(job).toMatchObject({
      state: "queued",
      step: "embed",
      last_error_code: "embedding_quota",
    });
    const runAfter = new Date(job.run_after);
    expect(runAfter.getUTCHours()).toBe(0);
    expect(runAfter.getUTCMinutes()).toBe(5);
    expect(runAfter.getTime()).toBeGreaterThan(Date.now());
    const version = await versionRow(seeded.versionId);
    expect(version.status).toBe("processing");
    expect(version.progress).toMatchObject({
      stage: "embed",
      waitReason: "embedding_quota",
      waitingUntil: runAfter.toISOString(),
    });

    // A new day: the pool is empty again and the job is due.
    await admin().from("provider_quota").delete().eq("scope", "workers-ai").eq("day_key", today);
    await admin()
      .from("jobs")
      .update({ run_after: new Date().toISOString() })
      .eq("id", seeded.jobId);
    job = await runUntilSettled(seeded.jobId);
    expect(job.state).toBe("done");
    expect((await versionRow(seeded.versionId)).status).toBe("ready");
  });

  it("ingests a built-in sample (no hash) without charging pages or scheduling a brief", async () => {
    const seeded = await seedVersion(other, sampleBytes("annual-report"), "Annual report", true);
    const job = await runUntilSettled(seeded.jobId);
    expect(job.state).toBe("done");
    const version = await versionRow(seeded.versionId);
    expect(version.status).toBe("ready");
    expect(version.coverage).toMatchObject({ keywordOnlyPassages: 0 });
    const { data: usage } = await admin()
      .from("usage_daily")
      .select("pages_ingested")
      .eq("owner_id", other.id)
      .maybeSingle();
    expect(usage?.pages_ingested ?? 0).toBe(0);
    const { data: brief } = await admin()
      .from("document_briefs")
      .select("status")
      .eq("version_id", seeded.versionId)
      .maybeSingle();
    expect(brief).toBeNull();
    const { count } = await admin()
      .from("jobs")
      .select("*", { count: "exact", head: true })
      .eq("kind", "brief")
      .eq("version_id", seeded.versionId);
    expect(count).toBe(0);
  });

  it("parks until 00:00 UTC when the owner's daily pages are used up", async () => {
    const busy = await createTestUser("user");
    try {
      const today = new Date().toISOString().slice(0, 10);
      const filled = await admin()
        .from("usage_daily")
        .insert({ owner_id: busy.id, day: today, pages_ingested: 995 });
      expect(filled.error).toBeNull();
      const seeded = await seedVersion(busy, fixtureBytes("contract"));
      let job = await jobRow(seeded.jobId);
      for (let i = 0; i < 120 && job.last_error_code !== "daily_pages"; i++) {
        const r = await runSlice(
          { stopAt: Date.now() + 270_000, signal: new AbortController().signal },
          { kick: noKick },
        );
        if (r.jobs === 0) await new Promise((res) => setTimeout(res, 250));
        job = await jobRow(seeded.jobId);
      }
      expect(job).toMatchObject({ state: "queued", attempts: 0, last_error_code: "daily_pages" });
      const runAfter = new Date(job.run_after);
      expect(runAfter.getUTCHours()).toBe(0);
      expect(runAfter.getUTCMinutes()).toBe(0);
      expect(runAfter.getTime()).toBeGreaterThan(Date.now());
      expect((await versionRow(seeded.versionId)).progress).toMatchObject({
        waitReason: "daily_pages",
        waitingUntil: runAfter.toISOString(),
      });
      const { data: usage } = await admin()
        .from("usage_daily")
        .select("pages_ingested")
        .eq("owner_id", busy.id)
        .single();
      expect(usage?.pages_ingested).toBe(995);
    } finally {
      await deleteTestUser(busy);
    }
  });

  it("fails an encrypted PDF with encrypted_pdf", async () => {
    const seeded = await seedVersion(owner, fixtureBytes("encrypted"));
    const job = await runUntilSettled(seeded.jobId);
    expect(job.state).toBe("failed");
    expect(job.last_error_code).toBe("encrypted_pdf");
    const version = await versionRow(seeded.versionId);
    expect(version.status).toBe("failed");
    expect(version.error_code).toBe("encrypted_pdf");
  });

  it("fails a PDF over the guest page limit with too_many_pages, before charging pages", async () => {
    const seeded = await seedVersion(guest, manyPagesPdf(151));
    const job = await runUntilSettled(seeded.jobId);
    expect(job.state).toBe("failed");
    expect(job.last_error_code).toBe("too_many_pages");
    const version = await versionRow(seeded.versionId);
    expect(version.status).toBe("failed");
    expect(version.error_code).toBe("too_many_pages");
    const { data: usage } = await admin()
      .from("usage_daily")
      .select("pages_ingested")
      .eq("owner_id", guest.id)
      .maybeSingle();
    expect(usage?.pages_ingested ?? 0).toBe(0);
  });
});
