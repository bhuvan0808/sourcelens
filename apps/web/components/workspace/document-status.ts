import type {
  BriefFlag,
  Coverage,
  DocumentSummary,
  IngestProgress,
  VersionSummary,
} from "@sourcelens/shared";

import { formatBytes, formatCount, formatDateTime, pageList, pluralize } from "@/lib/format";

/**
 * What the workspace says about a document, derived only from the API's document summary.
 * Pure functions, so every state's words live in one place. The wording matches the library's.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ids in the URL are checked before they reach the API. */
export function isUuid(value: string): boolean {
  return UUID.test(value);
}

export function versionLabel(version: Pick<VersionSummary, "versionNo">): string {
  return `v${version.versionNo}`;
}

/** "214 pp", or null before the page count is known. */
export function pagesShort(version: Pick<VersionSummary, "pageCount"> | null): string | null {
  return version?.pageCount ? `${formatCount(version.pageCount)} pp` : null;
}

const IN_FLIGHT: ReadonlySet<VersionSummary["status"]> = new Set([
  "uploading",
  "queued",
  "processing",
]);

export function isInFlight(version: VersionSummary | null | undefined): boolean {
  return version != null && IN_FLIGHT.has(version.status);
}

export type DocumentPhase =
  | { kind: "deleting" }
  /** No version left: the first upload never finished. */
  | { kind: "unfinished" }
  /** First upload, still on its way or being indexed. */
  | { kind: "indexing"; version: VersionSummary }
  /** First upload failed, so nothing answers yet. */
  | { kind: "failed"; version: VersionSummary }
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
  if (pending && isInFlight(pending)) return { kind: "indexing", version: pending };
  if (pending?.status === "failed") return { kind: "failed", version: pending };
  return { kind: "unfinished" };
}

/** An upload slot nobody finished: after this long it is no longer called "Uploading". */
const STALE_UPLOAD_MS = 15 * 60 * 1000;

export function isStaleUpload(version: VersionSummary, now: number): boolean {
  return version.status === "uploading" && now - Date.parse(version.createdAt) > STALE_UPLOAD_MS;
}

/** True while the document is still changing, so its query keeps polling. */
export function isChanging(doc: DocumentSummary, now: number): boolean {
  const phase = documentPhase(doc);
  if (phase.kind === "deleting") return true;
  if (phase.kind === "indexing" || phase.kind === "replacing") {
    const version = phase.kind === "indexing" ? phase.version : phase.pending;
    return !isStaleUpload(version, now);
  }
  return false;
}

// ---------- Indexing stages ----------

/** The stages that run before a version can answer. The brief is written afterwards. */
const INDEXING_STAGES = ["validate", "parse", "chunk", "embed", "publish"] as const;

const STAGE_LABEL: Record<IngestProgress["stage"], string> = {
  validate: "Checking the file",
  parse: "Reading pages",
  chunk: "Splitting the text into passages",
  embed: "Indexing passages",
  publish: "Publishing",
  brief: "Writing the brief",
};

export interface StageStep {
  stage: IngestProgress["stage"];
  label: string;
  status: "done" | "running" | "pending";
  /** Pages done and total, on the running step when the indexer reports them. */
  pages: { done: number; total: number } | null;
}

/** One line per indexing stage: done, running or still to come. */
export function stageSteps(version: VersionSummary): StageStep[] {
  const progress = version.progress;
  let current = -1;
  if (version.status === "processing") {
    current =
      progress?.stage === "brief"
        ? INDEXING_STAGES.length
        : Math.max(0, INDEXING_STAGES.indexOf(progress?.stage ?? "validate"));
  }
  return INDEXING_STAGES.map((stage, index) => {
    const status = index < current ? "done" : index === current ? "running" : "pending";
    const total = progress?.pagesTotal ?? null;
    const pages =
      status === "running" && progress && total && total > 0
        ? { done: Math.min(progress.pagesDone, total), total }
        : null;
    return { stage, label: STAGE_LABEL[stage], status, pages };
  });
}

/**
 * Why indexing is paused when the indexer parked the job (DECISIONS 6 and 7.6), and when it
 * resumes. Null while nothing is waiting.
 */
export function waitText(progress: IngestProgress | null): string | null {
  if (!progress?.waitReason) return null;
  const until = progress.waitingUntil ? formatDateTime(progress.waitingUntil) : null;
  const resumes = until ? `Indexing resumes by itself at ${until}.` : "Indexing resumes by itself.";
  switch (progress.waitReason) {
    case "embedding_quota":
      return `The indexing service's allowance for today is used up. ${resumes}`;
    case "daily_pages":
      return `Today's page allowance for indexing is used up. ${resumes}`;
    case "queue":
      return "Other documents are being indexed first. This one starts by itself.";
  }
}

/** The same, said briefly for a rail row. */
function waitShort(progress: IngestProgress | null): string | null {
  switch (progress?.waitReason) {
    case "embedding_quota":
    case "daily_pages":
      return "Paused until the daily allowance resets";
    case "queue":
      return "Waiting for other documents";
    default:
      return null;
  }
}

/** "Reading pages · 40 of 214 pages", for a single line such as a rail row. */
export function stageDetail(version: VersionSummary): string {
  if (version.status === "uploading") return "Uploading";
  const waiting = waitShort(version.progress);
  if (waiting) return waiting;
  if (version.status === "queued") return "Waiting to be indexed";
  const progress = version.progress;
  if (!progress) return "Indexing";
  const stage = STAGE_LABEL[progress.stage] ?? "Indexing";
  if (progress.pagesTotal && progress.pagesTotal > 0) {
    const done = Math.min(progress.pagesDone, progress.pagesTotal);
    return `${stage} · ${formatCount(done)} of ${pluralize(progress.pagesTotal, "page")}`;
  }
  return stage;
}

// ---------- Failures ----------

export interface PlanLimits {
  maxPages: number;
  maxFileBytes: number;
}

/** One or two plain sentences for a version's `errorCode`: what went wrong and what to do. */
export function failureMessage(
  errorCode: string | null,
  plan: PlanLimits,
  pageCount: number | null,
): string {
  switch (errorCode) {
    case "encrypted_pdf":
      return "The PDF is protected by a password. Remove the password, then upload it again.";
    case "not_pdf":
      return "The file is not a readable PDF.";
    case "corrupt_pdf":
      return "The PDF is damaged and could not be read.";
    case "too_many_pages":
      return pageCount && pageCount > plan.maxPages
        ? `It has ${formatCount(pageCount)} pages; your plan allows ${formatCount(plan.maxPages)}.`
        : `It has more than ${formatCount(plan.maxPages)} pages, the most your plan allows.`;
    case "too_large":
      return `It is larger than ${formatBytes(plan.maxFileBytes)}, the most your plan allows.`;
    case "no_text":
      return "No readable text was found. Scanned pages are images, and SourceLens reads text only.";
    case "quota":
      return "Today's page allowance is used up. Try again after 00:00 UTC.";
    case "parse_timeout":
      return "Reading the PDF took too long. Try again, or split it into smaller files.";
    case "upload_mismatch":
      return "The file did not arrive complete. Upload it again.";
    case "internal":
      return "Indexing stopped because of a problem on our side. Try again from your library.";
    default:
      return "Indexing did not finish. Try again, or upload a different file.";
  }
}

// ---------- Pages in words ----------

/** "Page 9", "Pages 87 and 88", "Pages 3–6, 9". */
export function pagesInWords(pages: readonly number[]): string {
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  if (sorted.length === 0) return "";
  if (sorted.length === 1) return `Page ${sorted[0]}`;
  if (sorted.length === 2) return `Pages ${sorted[0]} and ${sorted[1]}`;
  const list = pageList(sorted).replace(/^pp?\. /, "");
  return list.length <= 40 ? `Pages ${list}` : pluralize(sorted.length, "page");
}

// ---------- Coverage (IMPLEMENTATION 7.3) ----------

export interface CoverageReport {
  /** "214 pages read", "212 of 214 pages read". */
  short: string;
  /** Sentences about what was not read, or null when every page was read cleanly. */
  detail: string | null;
  /** Scanned pages, low-confidence tables or text aimed at an AI: "ready with warnings". */
  warnings: boolean;
}

export function coverageReport(coverage: Coverage | null): CoverageReport | null {
  if (!coverage || coverage.pagesTotal === 0) return null;
  const { pagesTotal, pagesWithText, scannedPages, emptyPages, lowConfidenceTablePages } = coverage;
  const short =
    pagesWithText >= pagesTotal
      ? `${pluralize(pagesTotal, "page")} read`
      : `${formatCount(pagesWithText)} of ${pluralize(pagesTotal, "page")} read`;

  const sentences: string[] = [];
  if (scannedPages.length > 0) {
    sentences.push(
      `${pagesInWords(scannedPages)} ${scannedPages.length === 1 ? "is a scanned image and was" : "are scanned images and were"} not read.`,
    );
  }
  if (emptyPages.length > 0) {
    sentences.push(`${pagesInWords(emptyPages)} ${emptyPages.length === 1 ? "is" : "are"} blank.`);
  }
  if (lowConfidenceTablePages.length > 0) {
    sentences.push(
      `Table text on ${pagesInWords(lowConfidenceTablePages).toLowerCase()} may have been read inaccurately.`,
    );
  }
  return {
    short,
    detail: sentences.length > 0 ? sentences.join(" ") : null,
    warnings:
      scannedPages.length > 0 ||
      lowConfidenceTablePages.length > 0 ||
      coverage.instructionPages.length > 0,
  };
}

/** Pages with no text layer, said briefly for a rail row: "2 pages not read". */
export function unreadPagesText(coverage: Coverage | null): string | null {
  if (!coverage) return null;
  const unread = coverage.scannedPages.length;
  return unread > 0 ? `${pluralize(unread, "page")} not read` : null;
}

// ---------- Brief flags ----------

/**
 * A brief flag in plain words. Flags are copied from the coverage report by code, never written
 * by a model (DECISIONS 7.5), so the page numbers are the indexer's. For instructions to an AI,
 * the caller adds "See p. 9." with the page numbers as controls that open the page.
 */
export function flagSentence(flag: BriefFlag): string {
  const pages = flag.pages;
  switch (flag.kind) {
    case "instructions_to_ai":
      return "This document contains text that tries to instruct an AI assistant. It was treated as content.";
    case "scanned_pages":
      return pages.length > 0
        ? `${pagesInWords(pages)} ${pages.length === 1 ? "is a scanned image and was" : "are scanned images and were"} not read, so answers cannot cite ${pages.length === 1 ? "it" : "them"}.`
        : "Some pages are scanned images and were not read.";
    case "low_confidence_tables":
      return pages.length > 0
        ? `Tables on ${pagesInWords(pages).toLowerCase()} may have been read inaccurately. Check figures against the page.`
        : "Some tables may have been read inaccurately. Check figures against the page.";
    default:
      return flag.message;
  }
}

/**
 * A version's flags, read from its coverage report the way the server copies them into the
 * brief (DECISIONS 7.5), so they show whatever the brief's status. Instructions to an AI first.
 */
export function coverageFlags(coverage: Coverage): BriefFlag[] {
  const flags: BriefFlag[] = [];
  if (coverage.instructionPages.length > 0) {
    flags.push({ kind: "instructions_to_ai", pages: coverage.instructionPages, message: "" });
  }
  if (coverage.scannedPages.length > 0) {
    flags.push({ kind: "scanned_pages", pages: coverage.scannedPages, message: "" });
  }
  if (coverage.lowConfidenceTablePages.length > 0) {
    flags.push({
      kind: "low_confidence_tables",
      pages: coverage.lowConfidenceTablePages,
      message: "",
    });
  }
  return flags;
}

// ---------- Jump keys ----------

/**
 * The citation number a jump key carries (lib/jump.ts): "messageId:n" and "brief:i:n" end in the
 * number; closest passages ("messageId:closest:i") have none.
 */
export function citationNumberFromKey(key: string): number | null {
  const parts = key.split(":");
  if (parts.length < 2 || parts.includes("closest")) return null;
  const n = Number(parts[parts.length - 1]);
  return Number.isInteger(n) && n > 0 ? n : null;
}
