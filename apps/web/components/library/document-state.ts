import type { Coverage, DocumentSummary, IngestProgress, VersionSummary } from "@sourcelens/shared";

import { formatBytes, formatCount, formatDateTime, pageList, pluralize } from "@/lib/format";

/**
 * What a library entry is doing right now, derived from the API's document summary only.
 * Pure functions, so the words shown for each state live in one place.
 */

const IN_FLIGHT: ReadonlySet<VersionSummary["status"]> = new Set([
  "uploading",
  "queued",
  "processing",
]);

/**
 * Uploading, queued or being indexed: the API refuses a second replacement while one is.
 * A plain boolean, not a type guard: a version that is not in flight is still a version.
 */
export function isInFlight(version: VersionSummary | null | undefined): boolean {
  return version != null && IN_FLIGHT.has(version.status);
}

export function versionLabel(version: Pick<VersionSummary, "versionNo">): string {
  return `v${version.versionNo}`;
}

export type DocumentPhase =
  /** Deletion has started; the entry is on its way out. */
  | { kind: "deleting" }
  /** A document with no version left: its first upload never finished. */
  | { kind: "unfinished" }
  /** First upload: bytes on their way to storage. */
  | { kind: "uploading"; version: VersionSummary }
  /** First upload: waiting for the indexer. */
  | { kind: "queued"; version: VersionSummary }
  /** First upload: being read and indexed. */
  | { kind: "indexing"; version: VersionSummary }
  /** First upload: indexing failed, so nothing answers yet. */
  | { kind: "failed"; version: VersionSummary }
  /** The active version answers; nothing newer is on its way. */
  | { kind: "ready"; active: VersionSummary }
  /** The active version answers while a newer one uploads or indexes. */
  | { kind: "replacing"; active: VersionSummary; pending: VersionSummary }
  /** The active version answers; the newer one failed. */
  | { kind: "replace-failed"; active: VersionSummary; pending: VersionSummary };

export function documentPhase(doc: DocumentSummary): DocumentPhase {
  if (doc.status === "deleting") return { kind: "deleting" };
  const active = doc.activeVersion;
  const pending = doc.pendingVersion;

  if (active) {
    if (pending && isInFlight(pending)) return { kind: "replacing", active, pending };
    if (pending?.status === "failed") return { kind: "replace-failed", active, pending };
    return { kind: "ready", active };
  }

  if (!pending) return { kind: "unfinished" };
  switch (pending.status) {
    case "uploading":
      return { kind: "uploading", version: pending };
    case "queued":
      return { kind: "queued", version: pending };
    case "processing":
      return { kind: "indexing", version: pending };
    case "failed":
      return { kind: "failed", version: pending };
    default:
      // Ready, superseded or purged without being active: not something the API sends.
      return { kind: "unfinished" };
  }
}

/** The version a reader would open, else the one on its way in. */
export function shownVersion(doc: DocumentSummary): VersionSummary | null {
  return doc.activeVersion ?? doc.pendingVersion;
}

/** A sample cannot be replaced, and an entry being deleted cannot change. */
export function canReplace(doc: DocumentSummary): boolean {
  return !doc.isSample && doc.status === "active";
}

/** The active version answers questions, so the workspace can open it. */
export function canOpen(doc: DocumentSummary): boolean {
  return doc.status === "active" && doc.activeVersion?.status === "ready";
}

// ---------- Indexing progress ----------

const STAGE_LABEL: Record<IngestProgress["stage"], string> = {
  validate: "Checking the file",
  parse: "Reading pages",
  chunk: "Splitting the text into passages",
  embed: "Indexing passages",
  publish: "Publishing",
  brief: "Writing the brief",
};

/**
 * Why the indexer parked this version and when it resumes (`waitReason`, DECISIONS.md 6 and 9.3),
 * worded as in the workspace (components/workspace/document-status.ts). Null while not waiting.
 */
function waitDetail(progress: IngestProgress): string | null {
  const resumes = progress.waitingUntil
    ? `resumes at ${formatDateTime(progress.waitingUntil)}`
    : "resumes by itself";
  switch (progress.waitReason) {
    case "embedding_quota":
      return `Paused: the indexing service’s allowance for today is used up; indexing ${resumes}`;
    case "daily_pages":
      return `Paused: today’s page allowance for indexing is used up; indexing ${resumes}`;
    case "queue":
      return "Waiting for other documents to be indexed first";
    default:
      return null;
  }
}

/** True when the indexer has parked the version (see `waitDetail`). */
export function isWaiting(progress: IngestProgress | null): boolean {
  return progress?.waitReason != null;
}

/**
 * "Reading pages · 40 of 214 pages": the stage name, then pages done of total when known; or why
 * indexing is paused and until when.
 */
export function stageDetail(progress: IngestProgress | null): string | null {
  if (!progress) return null;
  const waiting = waitDetail(progress);
  if (waiting) return waiting;
  const stage = STAGE_LABEL[progress.stage] ?? "Indexing";
  if (progress.pagesTotal && progress.pagesTotal > 0) {
    const done = Math.min(progress.pagesDone, progress.pagesTotal);
    return `${stage} · ${formatCount(done)} of ${pluralize(progress.pagesTotal, "page")}`;
  }
  return stage;
}

/** "Uploading", "Queued for indexing", "Indexing". The stage is `stageDetail`. */
export function pendingStatusText(version: VersionSummary): string {
  switch (version.status) {
    case "uploading":
      return "Uploading";
    case "queued":
      return "Queued for indexing";
    case "processing":
      return "Indexing";
    default:
      return "Waiting";
  }
}

/**
 * An upload slot nobody finished: the tab that started it closed mid-upload. After this long the
 * library stops calling it "Uploading" and offers to remove it.
 */
export const STALE_UPLOAD_MS = 15 * 60 * 1000;

export function isStaleUpload(version: VersionSummary, now: number): boolean {
  return version.status === "uploading" && now - Date.parse(version.createdAt) > STALE_UPLOAD_MS;
}

// ---------- Failures ----------

export interface PlanLimits {
  maxPages: number;
  maxFileBytes: number;
}

export interface FailureReason {
  /** One or two plain sentences: what went wrong and what to do. */
  message: string;
  /** False when the same file would fail again (password, no text, too many pages...). */
  sameFileMayWork: boolean;
}

/** A human reason for a version's `errorCode`. Unknown codes get a generic sentence. */
export function failureReason(
  errorCode: string | null,
  plan: PlanLimits,
  pageCount: number | null,
): FailureReason {
  switch (errorCode) {
    case "encrypted_pdf":
      return {
        message: "The PDF is protected by a password. Remove the password, then upload it again.",
        sameFileMayWork: false,
      };
    case "not_pdf":
      return { message: "The file is not a readable PDF.", sameFileMayWork: false };
    case "corrupt_pdf":
      return { message: "The PDF is damaged and could not be read.", sameFileMayWork: false };
    case "too_many_pages":
      return {
        message:
          pageCount && pageCount > plan.maxPages
            ? `It has ${formatCount(pageCount)} pages; your plan allows ${formatCount(plan.maxPages)}.`
            : `It has more than ${formatCount(plan.maxPages)} pages, the most your plan allows.`,
        sameFileMayWork: false,
      };
    case "too_large":
      return {
        message: `It is larger than ${formatBytes(plan.maxFileBytes)}, the most your plan allows.`,
        sameFileMayWork: false,
      };
    case "no_text":
      return {
        message:
          "No readable text was found. Scanned pages are images, and SourceLens reads text only.",
        sameFileMayWork: false,
      };
    case "quota":
      return {
        message: "Today’s page allowance is used up. Try again after 00:00 UTC.",
        sameFileMayWork: true,
      };
    case "parse_timeout":
      return {
        message: "Reading the PDF took too long. Try again, or split it into smaller files.",
        sameFileMayWork: true,
      };
    case "upload_mismatch":
      return {
        message: "The file did not arrive complete. Upload it again.",
        sameFileMayWork: true,
      };
    case "internal":
      return {
        message: "Indexing stopped because of a problem on our side. Try again.",
        sameFileMayWork: true,
      };
    default:
      return {
        message: "Indexing did not finish. Try again, or upload a different file.",
        sameFileMayWork: true,
      };
  }
}

// ---------- Coverage (IMPLEMENTATION 7.3) ----------

export interface CoverageSummary {
  /** "212 of 214 pages read; pp. 87, 88 are scanned images and were not read". */
  text: string;
  /** Scanned pages, low-confidence tables or text aimed at an AI: "Ready with warnings". */
  warnings: boolean;
}

/** A page list, or a count when the list would be too long to read in one line. */
function pagesPhrase(pages: readonly number[]): string {
  const list = pageList(pages);
  return list.length <= 40 ? list : pluralize(pages.length, "page");
}

export function coverageSummary(coverage: Coverage | null): CoverageSummary | null {
  if (!coverage || coverage.pagesTotal === 0) return null;
  const { pagesTotal, pagesWithText, scannedPages, emptyPages, lowConfidenceTablePages } = coverage;

  const parts: string[] = [
    pagesWithText >= pagesTotal
      ? `${pluralize(pagesTotal, "page")} read`
      : `${formatCount(pagesWithText)} of ${pluralize(pagesTotal, "page")} read`,
  ];
  if (scannedPages.length > 0) {
    parts.push(
      scannedPages.length === 1
        ? `${pagesPhrase(scannedPages)} is a scanned image and was not read`
        : `${pagesPhrase(scannedPages)} are scanned images and were not read`,
    );
  }
  if (emptyPages.length > 0) {
    parts.push(`${pagesPhrase(emptyPages)} ${emptyPages.length === 1 ? "is" : "are"} blank`);
  }
  if (lowConfidenceTablePages.length > 0) {
    parts.push(
      `table text on ${pagesPhrase(lowConfidenceTablePages)} may have been read inaccurately`,
    );
  }
  // User need 5: the document is untrusted data; say where it tries to instruct an AI.
  const { instructionPages, keywordOnlyPassages } = coverage;
  if (instructionPages.length > 0) {
    parts.push(
      `text on ${pagesPhrase(instructionPages)} tries to instruct an AI assistant and was treated as content`,
    );
  }
  if (keywordOnlyPassages > 0) {
    parts.push(
      keywordOnlyPassages === 1
        ? "1 passage can be found by its exact words only"
        : `${pluralize(keywordOnlyPassages, "passage")} can be found by their exact words only`,
    );
  }
  return {
    text: parts.join("; "),
    warnings:
      scannedPages.length > 0 || lowConfidenceTablePages.length > 0 || instructionPages.length > 0,
  };
}

/**
 * What changed for an entry since the last poll, said once through the page's live region:
 * "Supplier Agreement is ready." Only for work that was in flight before; null otherwise.
 */
export function transitionMessage(
  before: DocumentPhase,
  after: DocumentPhase,
  title: string,
): string | null {
  const wasFirstUpload =
    before.kind === "uploading" || before.kind === "queued" || before.kind === "indexing";
  if (wasFirstUpload && after.kind === "ready") return `${title} is ready.`;
  if (wasFirstUpload && after.kind === "failed") return `Indexing ${title} failed.`;
  if (
    before.kind === "replacing" &&
    after.kind === "ready" &&
    after.active.id === before.pending.id
  ) {
    return `${title} ${versionLabel(after.active)} is ready and now answers questions.`;
  }
  if (before.kind === "replacing" && after.kind === "replace-failed") {
    return `Indexing ${versionLabel(after.pending)} of ${title} failed. ${versionLabel(after.active)} still answers questions.`;
  }
  return null;
}
