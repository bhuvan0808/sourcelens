// The ingest job (DECISIONS.md 7.1): validate, extract (25-page blocks, staged in pages.lines),
// chunk, embed (batches of 100), publish. Each step checkpoints through touch_lease, so a slice
// that runs out of time yields and the next slice carries on from the cursor; a crashed slice is
// reclaimed when its lease expires and repeats at most the block it was in.
//
// Before every write the lease is checked (touch_lease). Deleting the document or replacing the
// version cancels this job in the same transaction, so a cancelled job stops before writing.
import {
  type Coverage,
  EMBEDDING_MODEL_ID,
  type IngestProgress,
  PLAN_LIMITS,
} from "@sourcelens/shared";
import { getEnv } from "../config/env.js";
import {
  embedTexts,
  isEmbedError,
  MAX_TEXTS_PER_CALL,
  nextQuotaReset,
  paddedTokens,
  WORKERS_AI_DAILY_TOKENS,
} from "../embed/client.js";
import {
  analyseDocument,
  extractPages,
  IngestError,
  isIngestError,
  PARSER_VERSION,
  passageText,
} from "../ingest/index.js";
import { log } from "../lib/log.js";
import {
  type ChunkToEmbed,
  chunksToEmbed,
  clearStagedLines,
  consumeUsage,
  downloadPdf,
  finishPages,
  type IngestTarget,
  loadIngestTarget,
  markIngestFailed,
  publishVersion,
  readStagedPages,
  replaceChunks,
  reserveQuota,
  setChunkEmbeddings,
  skipBrief,
  updateVersion,
  writeStagedPages,
} from "./ingest-store.js";
import { assertLease, checkpoint } from "./lease.js";
import { enqueueJob } from "./queue.js";
import {
  BLOCK_MARGIN_MS,
  JobError,
  type JobRow,
  type SliceContext,
  type StepHandler,
  type StepResult,
} from "./types.js";

/** Pages read per block; the lease is touched after each. */
export const PAGES_PER_BLOCK = 25;
/** Pages ingested per day across all users and across all guests (7.4). */
export const GLOBAL_PAGES_PER_DAY = 2_000;
export const GUEST_PAGES_PER_DAY = 800;
/** Waits between tries of an embed batch that failed for a passing reason (section 6). */
const EMBED_RETRY_WAITS_MS = [2_000, 4_000, 8_000];

type Step = "validate" | "extract" | "chunk" | "embed" | "publish";
const STEPS: readonly Step[] = ["validate", "extract", "chunk", "embed", "publish"];

interface IngestCursor {
  pageCount?: number;
  /** Last page extracted. */
  page?: number;
  /** Last passage ordinal handled by the embed step. */
  ordinal?: number;
  /** Passages left without a vector (keyword search only). */
  keywordOnly?: number;
  /** Daily page quotas already taken for this version, so a retry never charges twice. */
  quota?: { user?: boolean; pages?: boolean; guest?: boolean };
}

type Plan = (typeof PLAN_LIMITS)[keyof typeof PLAN_LIMITS];

/** Test hook and seam to the model layer: whether paid mode is "full" for brief scheduling. */
export const ingestDeps = {
  async paidMode(): Promise<string> {
    // Mock mode never asks a provider for key limits.
    if (getEnv().AI_MOCK) return "full";
    const { budgetGuard } = await import("../llm/budget.js");
    return budgetGuard().paidMode();
  },
};

function utcDay(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

function nextUtcMidnight(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

function outOfTime(ctx: SliceContext): boolean {
  return ctx.signal.aborted || Date.now() >= ctx.stopAt - BLOCK_MARGIN_MS;
}

function progress(
  stage: IngestProgress["stage"],
  pagesDone: number,
  pagesTotal: number | null,
  wait?: { until: Date; reason: NonNullable<IngestProgress["waitReason"]> },
): IngestProgress {
  return {
    stage,
    pagesDone,
    pagesTotal,
    waitingUntil: wait ? wait.until.toISOString() : null,
    waitReason: wait ? wait.reason : null,
  };
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

class Ingest {
  private bytes: Uint8Array | null = null;
  private readonly cursor: IngestCursor;
  private readonly plan: Plan;
  private coverage: Coverage | null;

  constructor(
    private readonly job: JobRow,
    private readonly ctx: SliceContext,
    private readonly ownerId: string,
    private readonly target: IngestTarget,
  ) {
    this.cursor = { ...(job.cursor as IngestCursor) };
    this.plan = target.isGuest ? PLAN_LIMITS.guest : PLAN_LIMITS.user;
    this.coverage = target.coverage;
  }

  private get versionId() {
    return this.target.versionId;
  }

  private get pageCount(): number {
    return this.cursor.pageCount ?? 0;
  }

  private async save(step: Step): Promise<void> {
    await checkpoint(this.job, step, { ...this.cursor });
  }

  private async pdf(): Promise<Uint8Array> {
    // Downloaded at most once per slice, only by the steps that read the file (7.4, egress).
    this.bytes ??= await downloadPdf(this.ownerId, this.target.objectPath);
    return this.bytes;
  }

  /** Fails the version and the job for good, with a code the user can be shown. */
  private async fail(code: string, coverage?: Coverage): Promise<never> {
    await assertLease(this.job);
    await markIngestFailed(this.ownerId, this.versionId, code, coverage);
    throw new JobError(code, true);
  }

  private async park(
    stage: IngestProgress["stage"],
    until: Date,
    reason: NonNullable<IngestProgress["waitReason"]>,
  ): Promise<StepResult> {
    await this.save((this.job.step as Step) ?? "validate");
    await updateVersion(this.ownerId, this.versionId, {
      progress: progress(stage, this.cursor.page ?? 0, this.cursor.pageCount ?? null, {
        until,
        reason,
      }),
    });
    return { park: until, reason };
  }

  async run(): Promise<StepResult> {
    let step: Step = STEPS.includes(this.job.step as Step) ? (this.job.step as Step) : "validate";
    if (step === "validate") {
      const result = await this.validate();
      if (result) return result;
      step = "extract";
    }
    if (step === "extract") {
      if (await this.extract()) return "yield";
      step = "chunk";
    }
    if (step === "chunk") {
      if (outOfTime(this.ctx)) return "yield";
      await this.chunk();
      step = "embed";
    }
    if (step === "embed") {
      const result = await this.embed();
      if (result) return result;
    }
    return this.publish();
  }

  /** Encryption, page count and the daily page quotas. Returns a result to stop the slice. */
  private async validate(): Promise<StepResult | null> {
    let numPages: number;
    try {
      // lastPage 0 opens the document (password and page count) without reading a page.
      ({ numPages } = await extractPages(await this.pdf(), {
        maxPages: this.plan.maxPages,
        lastPage: 0,
        signal: this.ctx.signal,
      }));
    } catch (err) {
      if (isIngestError(err) && err.code !== "parse_timeout") return this.fail(err.code);
      throw err;
    }
    this.cursor.pageCount = numPages;
    this.cursor.page ??= 0;

    const quota = { ...this.cursor.quota };
    const day = utcDay();
    if (!this.target.isSample && !quota.user) {
      if (!(await consumeUsage(this.ownerId, "pages_ingested", numPages, this.plan.pagesPerDay))) {
        return this.park("validate", nextUtcMidnight(), "daily_pages");
      }
      quota.user = true;
      this.cursor.quota = quota;
      await this.save("validate");
    }
    if (!quota.pages) {
      if (!(await reserveQuota("pages", day, numPages, 0, GLOBAL_PAGES_PER_DAY, null))) {
        return this.park("validate", nextUtcMidnight(), "daily_pages");
      }
      quota.pages = true;
      this.cursor.quota = quota;
      await this.save("validate");
    }
    if (this.target.isGuest && !quota.guest) {
      if (!(await reserveQuota("guest-pages", day, numPages, 0, GUEST_PAGES_PER_DAY, null))) {
        return this.park("validate", nextUtcMidnight(), "daily_pages");
      }
      quota.guest = true;
      this.cursor.quota = quota;
    }

    if (this.target.embeddingModel && this.target.embeddingModel !== EMBEDDING_MODEL_ID) {
      return this.fail("embedding_model_mismatch");
    }
    await this.save("extract");
    const updated = await updateVersion(this.ownerId, this.versionId, {
      status: "processing",
      page_count: numPages,
      parser_version: PARSER_VERSION,
      embedding_model: EMBEDDING_MODEL_ID,
      progress: progress("parse", this.cursor.page ?? 0, numPages),
    });
    if (!updated) throw new JobError("version_gone", true);
    log.info("ingest_validated", {
      jobId: this.job.id,
      versionId: this.versionId,
      pages: numPages,
    });
    return null;
  }

  /** Reads pages in blocks of 25 into pages.lines. Returns true when the slice must yield. */
  private async extract(): Promise<boolean> {
    while ((this.cursor.page ?? 0) < this.pageCount) {
      if (outOfTime(this.ctx)) return true;
      const first = (this.cursor.page ?? 0) + 1;
      const last = Math.min(first + PAGES_PER_BLOCK - 1, this.pageCount);
      let pages: Awaited<ReturnType<typeof extractPages>>["pages"];
      try {
        ({ pages } = await extractPages(await this.pdf(), {
          maxPages: Math.max(this.plan.maxPages, this.pageCount),
          firstPage: first,
          lastPage: last,
          deadline: this.ctx.stopAt,
          signal: this.ctx.signal,
        }));
      } catch (err) {
        if (isIngestError(err) && err.code === "parse_timeout") return true;
        if (isIngestError(err)) return this.fail(err.code);
        throw err;
      }
      await assertLease(this.job);
      await writeStagedPages(this.ownerId, this.target.documentId, this.versionId, pages);
      this.cursor.page = last;
      await this.save("extract");
      await updateVersion(this.ownerId, this.versionId, {
        progress: progress("parse", last, this.pageCount),
      });
    }
    await this.save("chunk");
    return false;
  }

  /** Layout, tables, passages, page kinds, coverage and instruction flags (database only). */
  private async chunk(): Promise<void> {
    await updateVersion(this.ownerId, this.versionId, {
      progress: progress("chunk", this.pageCount, this.pageCount),
    });
    const pages = await readStagedPages(this.ownerId, this.versionId);
    if (pages.length !== this.pageCount) throw new JobError("staged_pages_missing", false);
    let analysis: ReturnType<typeof analyseDocument>;
    try {
      analysis = analyseDocument(pages, {
        title: this.target.title,
        versionNo: this.target.versionNo,
      });
    } catch (err) {
      if (err instanceof IngestError) return this.fail(err.code, err.coverage);
      throw err;
    }
    await assertLease(this.job);
    await replaceChunks(this.ownerId, this.target.documentId, this.versionId, analysis.chunks);
    await finishPages(this.ownerId, this.target.documentId, this.versionId, analysis.pages);
    this.coverage = analysis.coverage;
    await updateVersion(this.ownerId, this.versionId, {
      coverage: analysis.coverage,
      progress: progress("embed", this.pageCount, this.pageCount),
    });
    this.cursor.ordinal = -1;
    this.cursor.keywordOnly = 0;
    await this.save("embed");
    log.info("ingest_chunked", {
      jobId: this.job.id,
      versionId: this.versionId,
      passages: analysis.chunks.length,
      instructionPages: analysis.flaggedPages.length,
    });
  }

  /** One embed call with up to three quick retries for passing failures, if time allows. */
  private async embedWithRetry(texts: string[]): Promise<Float32Array[]> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await embedTexts(texts, "passage", this.ctx.signal);
      } catch (err) {
        const wait = EMBED_RETRY_WAITS_MS[attempt];
        if (!isEmbedError(err) || !err.retryable || wait === undefined) throw err;
        if (Date.now() + wait >= this.ctx.stopAt - BLOCK_MARGIN_MS) throw err;
        await sleep(wait, this.ctx.signal);
      }
    }
  }

  /**
   * Embeds a refused batch one passage at a time. Passages refused on their own stay without a
   * vector: keyword search still finds them, and the coverage report counts them.
   */
  private async embedOneByOne(
    batch: ChunkToEmbed[],
  ): Promise<{ items: { id: string; e: Float32Array }[]; skipped: number }> {
    const items: { id: string; e: Float32Array }[] = [];
    let skipped = 0;
    for (const chunk of batch) {
      try {
        const [vector] = await this.embedWithRetry([passageText(chunk)]);
        if (vector) items.push({ id: chunk.id, e: vector });
      } catch (err) {
        if (
          isEmbedError(err) &&
          (err.code === "embed_bad_request" ||
            err.code === "embed_text_too_long" ||
            err.code === "embed_empty_text")
        ) {
          log.warn("embed_passage_refused", {
            versionId: this.versionId,
            ordinal: chunk.ordinal,
            code: err.code,
          });
          skipped += 1;
          continue;
        }
        throw err;
      }
    }
    return { items, skipped };
  }

  /** Batches of 100 passages without a vector. Returns a result to stop the slice. */
  private async embed(): Promise<StepResult | null> {
    for (;;) {
      if (outOfTime(this.ctx)) return "yield";
      const batch = await chunksToEmbed(
        this.ownerId,
        this.versionId,
        this.cursor.ordinal ?? -1,
        MAX_TEXTS_PER_CALL,
      );
      if (batch.length === 0) break;
      const texts = batch.map(passageText);
      if (
        !(await reserveQuota(
          "workers-ai",
          utcDay(),
          0,
          paddedTokens(texts),
          null,
          WORKERS_AI_DAILY_TOKENS,
        ))
      ) {
        return this.park("embed", nextQuotaReset(), "embedding_quota");
      }
      let items: { id: string; e: Float32Array }[];
      let skipped = 0;
      try {
        const vectors = await this.embedWithRetry(texts);
        items = batch.map((chunk, i) => ({ id: chunk.id, e: vectors[i] as Float32Array }));
      } catch (err) {
        if (!isEmbedError(err)) throw err;
        if (err.code === "embedding_quota")
          return this.park("embed", nextQuotaReset(), "embedding_quota");
        if (
          err.code === "embed_bad_request" ||
          err.code === "embed_text_too_long" ||
          err.code === "embed_empty_text"
        ) {
          ({ items, skipped } = await this.embedOneByOne(batch));
        } else {
          // Unavailable, a malformed response or missing credentials: retry with backoff.
          throw new JobError(err.code, false);
        }
      }
      await assertLease(this.job);
      if (items.length > 0) await setChunkEmbeddings(this.ownerId, this.versionId, items);
      this.cursor.ordinal = batch[batch.length - 1]?.ordinal ?? this.cursor.ordinal;
      this.cursor.keywordOnly = (this.cursor.keywordOnly ?? 0) + skipped;
      await this.save("embed");
    }
    await this.save("publish");
    return null;
  }

  private async publish(): Promise<StepResult> {
    const coverage =
      this.coverage ?? (await loadIngestTarget(this.ownerId, this.versionId))?.coverage;
    await assertLease(this.job);
    await updateVersion(this.ownerId, this.versionId, {
      ...(coverage
        ? { coverage: { ...coverage, keywordOnlyPassages: this.cursor.keywordOnly ?? 0 } }
        : {}),
      progress: progress("publish", this.pageCount, this.pageCount),
    });
    await clearStagedLines(this.ownerId, this.versionId);
    const outcome = await publishVersion(this.versionId);
    log.info("ingest_published", { jobId: this.job.id, versionId: this.versionId, outcome });
    if (outcome === "published" && !this.target.isSample) await this.scheduleBrief();
    return "done";
  }

  /** 7.5: a brief when paid mode is full and the owner has briefs left today; else "skipped". */
  private async scheduleBrief(): Promise<void> {
    const { ownerId, versionId } = this;
    const documentId = this.target.documentId;
    try {
      const mode = await ingestDeps.paidMode().catch(() => "off");
      if (mode !== "full") return skipBrief(ownerId, documentId, versionId, "budget");
      if (!(await consumeUsage(ownerId, "briefs", 1, this.plan.briefsPerDay))) {
        return skipBrief(ownerId, documentId, versionId, "quota");
      }
      await enqueueJob({
        kind: "brief",
        ownerId,
        documentId,
        versionId,
        idempotencyKey: `brief:${versionId}`,
      });
    } catch (err) {
      // The version is published; a missing brief is reported by its own status, never fatal.
      log.warn("brief_schedule_failed", {
        versionId,
        errorName: err instanceof Error ? err.name : "unknown",
      });
    }
  }
}

export const ingestHandler: StepHandler = async (job, ctx) => {
  if (!job.owner_id || !job.version_id) throw new JobError("ingest_without_version", true);
  const target = await loadIngestTarget(job.owner_id, job.version_id);
  // Gone, deleted, replaced or already finished: nothing to do, quietly.
  const live =
    target?.documentStatus === "active" &&
    (target.status === "queued" || target.status === "processing");
  if (!target || !live) {
    log.info("ingest_skipped", { jobId: job.id, status: target?.status ?? "missing" });
    return "done";
  }
  return new Ingest(job, ctx, job.owner_id, target).run();
};
