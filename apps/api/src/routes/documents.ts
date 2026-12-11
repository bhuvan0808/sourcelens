import {
  CompleteUploadResponse,
  CreateUploadRequest,
  CreateUploadResponse,
  DeleteResponse,
  DocumentDetail,
  DocumentList,
  FileUrl,
} from "@sourcelens/shared";
import { type Response, Router } from "express";
import type { z } from "zod";
import { type AuthContext, auth } from "../http/auth.js";
import { parseWith, uuidParam } from "../http/validate.js";
import { enqueueJob, kickRunner } from "../jobs/queue.js";
import { HttpError, notFound } from "../lib/errors.js";
import { log } from "../lib/log.js";
import { revokeDocumentFiles } from "../lifecycle/purge.js";
import { budgetGuard } from "../llm/budget.js";
import { type StoredVersionRow, toVersionSummary } from "../repo/document-dto.js";
import {
  cleanFileName,
  consumeUploadRateLimit,
  createDocumentWithVersion,
  deleteDocumentRow,
  deriveTitle,
  getDocument,
  getDocumentDetail,
  listDocuments,
  reopenBrief,
  startDocumentDeletion,
} from "../repo/documents.js";
import { getOwnerUsage, planFor, uploadsPaused } from "../repo/quota.js";
import {
  cancelVersionJobs,
  createSignedReadUrl,
  createSignedUpload,
  deletePendingVersion,
  getStoredVersion,
  insertVersion,
  inspectStoredPdf,
  isInFlight,
  isPending,
  listVersionsOf,
  markVersionFailed,
  markVersionQueued,
  removeStoredObjects,
  revertVersionToUploading,
  sizeWithinTolerance,
  storedObjectSize,
} from "../repo/versions.js";

// Documents, versions, uploads and file URLs (IMPLEMENTATION.md sections 9 and 10).
// Mounted by app.ts; see packages/shared/src/routes.ts for the contract. Reads go through the
// caller's client, so anything the caller does not own, or that is being deleted, is a 404.
export const documentsRouter: Router = Router();

/** Lifetime of a signed URL for reading the active version's PDF. */
const FILE_URL_SECONDS = 300;

/** Sends a body after validating it against the shared schema, so no other shape leaves. */
function send<T extends z.ZodType>(res: Response, status: number, schema: T, body: z.input<T>) {
  res.status(status).json(schema.parse(body));
}

const MIB = 1024 * 1024;

/**
 * A plan size for messages. Limits are set in MiB or in decimal megabytes (DECISIONS.md 7.4 uses
 * both), so either kind reads as a whole number of MB: 20 MiB and 20,000,000 bytes are "20 MB".
 */
export function megabytes(bytes: number): string {
  const value = bytes % MIB === 0 ? bytes / MIB : bytes / 1_000_000;
  return `${Number.isInteger(value) ? value : value.toFixed(1)} MB`;
}

/** Project-wide guard: uploads pause for everyone when shared storage is nearly full. */
export async function assertUploadsOpen(): Promise<void> {
  if (await uploadsPaused()) {
    throw new HttpError(
      "upload_paused",
      "Uploads are paused for everyone because shared storage is nearly full. Reading, asking and deleting still work.",
    );
  }
}

/** Counts one upload creation against the caller's hourly limit. */
export async function assertUploadRate(userId: string): Promise<void> {
  const rate = await consumeUploadRateLimit(userId);
  if (!rate.allowed) {
    throw new HttpError(
      "rate_limited",
      "You have started too many uploads in the last hour. Try again later.",
      { retryable: true, retryAfterSeconds: rate.retryAfterSeconds },
    );
  }
}

/**
 * The checks before a new upload, in this order: uploads paused, file size, document count and
 * storage against the plan, then the hourly upload rate. A replacement adds no document, so only
 * its bytes are checked against storage. Also used by imports (imports/create.ts).
 */
export async function assertCanUpload(
  caller: Pick<AuthContext, "userId" | "isGuest">,
  byteSize: number,
  kind: "new_document" | "replacement",
): Promise<void> {
  await assertUploadsOpen();
  await assertPlanRoom(caller, byteSize, kind);
  await assertUploadRate(caller.userId);
}

/**
 * File size, document count and storage against the caller's plan. Counts nothing, so imports
 * call it before they do any work (with byteSize 0) as well as through assertCanUpload.
 */
export async function assertPlanRoom(
  caller: Pick<AuthContext, "userId" | "isGuest">,
  byteSize: number,
  kind: "new_document" | "replacement",
): Promise<void> {
  const plan = planFor(caller.isGuest);
  if (byteSize > plan.maxFileBytes) {
    throw new HttpError(
      "too_large",
      `Files can be up to ${megabytes(plan.maxFileBytes)}${caller.isGuest ? " in a guest workspace" : ""}.`,
    );
  }
  const usage = await getOwnerUsage(caller.userId);
  if (kind === "new_document" && usage.documents >= plan.maxDocuments) {
    throw new HttpError(
      "quota_exceeded",
      caller.isGuest
        ? `A guest workspace holds up to ${plan.maxDocuments} documents. Delete one, or sign in with Google for more room.`
        : `You have reached the limit of ${plan.maxDocuments} documents. Delete one to add another.`,
    );
  }
  if (usage.storageBytes + byteSize > plan.maxStorageBytes) {
    throw new HttpError(
      "quota_exceeded",
      `This file would take you past your storage limit of ${megabytes(plan.maxStorageBytes)}. Delete a document to make room.`,
    );
  }
}

async function signedUploadOrUndo(
  caller: AuthContext,
  version: StoredVersionRow,
  undo: () => Promise<unknown>,
) {
  try {
    return await createSignedUpload(caller.userId, version.object_path);
  } catch (err) {
    await undo().catch(() => undefined);
    throw err;
  }
}

const alreadyHandled = () =>
  new HttpError("conflict", "This upload was already confirmed, rejected or cancelled.");

/**
 * Removes a version's file once its row is gone or failed. A failure is logged, not raised: the
 * document purge lists and empties the whole folder, so the file cannot outlive the document.
 */
async function removeFileQuietly(ownerId: string, versionId: string, path: string) {
  try {
    await removeStoredObjects(ownerId, [path]);
  } catch (err) {
    log.warn("version_file_remove_failed", {
      versionId,
      errorName: err instanceof Error ? err.name : "unknown",
    });
  }
}

/** Marks the upload failed, removes its file and answers with `error`. */
async function rejectUpload(
  caller: AuthContext,
  version: StoredVersionRow,
  errorCode: "too_large" | "upload_mismatch" | "not_pdf",
  error: HttpError,
): Promise<never> {
  await markVersionFailed(caller.userId, version.id, errorCode);
  await removeFileQuietly(caller.userId, version.id, version.object_path);
  log.info("upload_rejected", { versionId: version.id, errorCode });
  throw error;
}

// ---------- Routes ----------

// Responses carry private data, and one route a signed URL: never cache them.
documentsRouter.use("/documents", (_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
});

documentsRouter.get("/documents", async (_req, res) => {
  const { db } = auth(res);
  send(res, 200, DocumentList, { documents: await listDocuments(db) });
});

documentsRouter.post("/documents", async (req, res) => {
  const caller = auth(res);
  const body = parseWith(CreateUploadRequest, req.body);
  await assertCanUpload(caller, body.byteSize, "new_document");

  const fileName = cleanFileName(body.fileName);
  const { documentId, version } = await createDocumentWithVersion({
    ownerId: caller.userId,
    title: deriveTitle(fileName, body.title),
    isSample: false,
    fileName,
    byteSize: body.byteSize,
    status: "uploading",
  });
  const upload = await signedUploadOrUndo(caller, version, () =>
    deleteDocumentRow(caller.userId, documentId),
  );
  log.info("upload_started", { documentId, versionId: version.id, versionNo: version.version_no });
  send(res, 201, CreateUploadResponse, {
    documentId,
    versionId: version.id,
    versionNo: version.version_no,
    upload,
  });
});

documentsRouter.get("/documents/:id", async (req, res) => {
  const { db } = auth(res);
  const detail = await getDocumentDetail(db, uuidParam(req.params.id));
  if (!detail) throw notFound();
  send(res, 200, DocumentDetail, detail);
});

documentsRouter.delete("/documents/:id", async (req, res) => {
  const { userId } = auth(res);
  const documentId = uuidParam(req.params.id);
  const receiptId = await startDocumentDeletion(userId, documentId);
  if (!receiptId) throw notFound();
  // File links issued earlier stop working now, not when the purge job runs (9.2). A failure here
  // is not the caller's problem: access is already revoked and the job removes the files.
  try {
    await revokeDocumentFiles(userId, documentId, receiptId);
  } catch (err) {
    log.warn("document_files_revoke_failed", {
      documentId,
      errorName: err instanceof Error ? err.name : "unknown",
    });
  }
  kickRunner();
  log.info("document_deletion_started", { documentId, receiptId });
  send(res, 202, DeleteResponse, { receiptId });
});

documentsRouter.post("/documents/:id/versions", async (req, res) => {
  const caller = auth(res);
  const documentId = uuidParam(req.params.id);
  const body = parseWith(CreateUploadRequest, req.body);
  const doc = await getDocument(caller.db, documentId);
  if (!doc) throw notFound();
  // A sample keeps the sample terms (free fallback models may read it); a user's own file must not.
  if (doc.is_sample) {
    throw new HttpError(
      "conflict",
      "Sample documents cannot be replaced. Upload your file as a new document instead.",
    );
  }
  const versions = await listVersionsOf(caller.db, [documentId]);
  if (versions.some((v) => isInFlight(v.status))) {
    throw new HttpError(
      "conflict",
      "Another version of this document is still uploading or being indexed. Cancel it or wait for it to finish.",
    );
  }
  await assertCanUpload(caller, body.byteSize, "replacement");

  const version = await insertVersion({
    ownerId: caller.userId,
    documentId,
    versionNo: Math.max(0, ...versions.map((v) => v.version_no)) + 1,
    fileName: cleanFileName(body.fileName),
    byteSize: body.byteSize,
    status: "uploading",
  });
  if (!version) {
    throw new HttpError("conflict", "Another version of this document was started just now.");
  }
  const upload = await signedUploadOrUndo(caller, version, () =>
    deletePendingVersion(caller.userId, version.id, ["uploading"]),
  );
  log.info("upload_started", { documentId, versionId: version.id, versionNo: version.version_no });
  send(res, 201, CreateUploadResponse, {
    documentId,
    versionId: version.id,
    versionNo: version.version_no,
    upload,
  });
});

documentsRouter.post("/documents/:id/versions/:vid/complete", async (req, res) => {
  const caller = auth(res);
  const documentId = uuidParam(req.params.id);
  const versionId = uuidParam(req.params.vid);
  const doc = await getDocument(caller.db, documentId);
  if (!doc) throw notFound();
  const version = await getStoredVersion(caller.db, documentId, versionId);
  if (!version) throw notFound();
  if (version.status !== "uploading") throw alreadyHandled();

  const plan = planFor(caller.isGuest);
  const notUploaded = new HttpError(
    "conflict",
    "The file has not finished uploading. Try again in a moment.",
    { retryable: true },
  );
  const tooLarge = new HttpError(
    "too_large",
    `Files can be up to ${megabytes(plan.maxFileBytes)}${caller.isGuest ? " in a guest workspace" : ""}.`,
  );

  // Size first, from the stored object's metadata, before reading any bytes.
  const size = await storedObjectSize(caller.userId, version.object_path);
  if (size === null) throw notUploaded;
  if (size > plan.maxFileBytes) {
    return rejectUpload(caller, version, "too_large", tooLarge);
  }
  if (!sizeWithinTolerance(Number(version.byte_size), size)) {
    return rejectUpload(
      caller,
      version,
      "upload_mismatch",
      new HttpError(
        "invalid_input",
        "The uploaded file is not the size that was announced. Upload it again.",
      ),
    );
  }

  // Then the signature and the hash, in one pass over the bytes.
  const inspection = await inspectStoredPdf(caller.userId, version.object_path, plan.maxFileBytes);
  if (inspection.kind === "missing") throw notUploaded;
  if (inspection.kind === "too_large") {
    return rejectUpload(caller, version, "too_large", tooLarge);
  }
  if (inspection.kind === "not_pdf") {
    return rejectUpload(
      caller,
      version,
      "not_pdf",
      new HttpError("unsupported_type", "This file is not a PDF. Only PDF files can be added."),
    );
  }

  // A replacement with the same bytes as the active version: nothing is re-indexed.
  if (doc.active_version_id && doc.active_version_id !== version.id) {
    const active = await getStoredVersion(caller.db, documentId, doc.active_version_id);
    if (active?.sha256 && active.sha256 === inspection.sha256) {
      if (await deletePendingVersion(caller.userId, version.id, ["uploading"])) {
        await removeFileQuietly(caller.userId, version.id, version.object_path);
      }
      log.info("upload_identical", { documentId, versionId: version.id, activeId: active.id });
      send(res, 200, CompleteUploadResponse, {
        outcome: "identical",
        version: toVersionSummary(active),
      });
      return;
    }
  }

  const queued = await markVersionQueued(caller.userId, version.id, {
    sha256: inspection.sha256,
    byteSize: inspection.bytes,
  });
  if (!queued) throw alreadyHandled();
  try {
    await enqueueJob({
      kind: "ingest",
      ownerId: caller.userId,
      documentId,
      versionId: version.id,
      idempotencyKey: `ingest:${version.id}`,
    });
  } catch (err) {
    await revertVersionToUploading(caller.userId, version.id).catch(() => undefined);
    throw err;
  }
  log.info("upload_queued", { documentId, versionId: version.id, bytes: inspection.bytes });
  send(res, 200, CompleteUploadResponse, { outcome: "queued", version: toVersionSummary(queued) });
});

documentsRouter.delete("/documents/:id/versions/:vid", async (req, res) => {
  const caller = auth(res);
  const documentId = uuidParam(req.params.id);
  const versionId = uuidParam(req.params.vid);
  const doc = await getDocument(caller.db, documentId);
  if (!doc) throw notFound();
  const version = await getStoredVersion(caller.db, documentId, versionId);
  if (!version) throw notFound();
  // POST /samples reuses a sample by title, so a sample emptied of its version could never be
  // copied again. Samples change as a whole: delete the sample, then add the samples again.
  if (doc.is_sample) {
    throw new HttpError(
      "conflict",
      "A sample document cannot be changed. Delete it, then add the samples again.",
    );
  }
  if (version.id === doc.active_version_id) {
    throw new HttpError(
      "conflict",
      "This is the version that answers questions. Delete the document instead.",
    );
  }
  if (!isPending(version.status)) {
    throw new HttpError("conflict", "Only an upload or indexing in progress can be cancelled.");
  }

  // The row goes first: once it is gone the version can no longer be published, and a version
  // that was published meanwhile is no longer pending, so neither it nor its jobs are touched.
  if (!(await deletePendingVersion(caller.userId, version.id))) {
    throw new HttpError(
      "conflict",
      "This version changed while it was being cancelled. Refresh and try again.",
    );
  }
  const cancelledJobs = await cancelVersionJobs(caller.userId, version.id);
  await removeFileQuietly(caller.userId, version.id, version.object_path);
  log.info("version_cancelled", { documentId, versionId: version.id, cancelledJobs });
  res.status(204).end();
});

documentsRouter.get("/documents/:id/file", async (req, res) => {
  const { userId, db } = auth(res);
  const documentId = uuidParam(req.params.id);
  const doc = await getDocument(db, documentId);
  if (!doc?.active_version_id) throw notFound();
  const version = await getStoredVersion(db, documentId, doc.active_version_id);
  if (!version) throw notFound();
  // Computed before signing, so the URL is valid until at least the time the client is told.
  const expiresAt = new Date(Date.now() + FILE_URL_SECONDS * 1000).toISOString();
  const url = await createSignedReadUrl(userId, version.object_path, FILE_URL_SECONDS);
  if (!url) throw notFound();
  send(res, 200, FileUrl, { versionId: version.id, url, expiresAt });
});

/**
 * POST /documents/:id/brief (DECISIONS.md 9.1; cuttable): writes the active version's brief again
 * when it was skipped or failed. Only while paid mode is "full": a brief is never written by a
 * free or economy model on request. The brief job itself checks the daily brief allowance.
 */
documentsRouter.post("/documents/:id/brief", async (req, res) => {
  const { userId, db } = auth(res);
  const documentId = uuidParam(req.params.id);
  const doc = await getDocument(db, documentId);
  if (!doc) throw notFound();
  if (doc.is_sample) {
    // Samples are indexed without a brief (jobs/ingest.ts), and the workspace says so.
    throw new HttpError("conflict", "Sample documents come without a brief.");
  }
  const versionId = doc.active_version_id;
  if (!versionId) throw new HttpError("conflict", "This document is still being indexed.");
  const mode = await budgetGuard().paidMode();
  if (mode !== "full") {
    throw new HttpError("budget_reached", "Briefs are paused while the paid quota is limited.", {
      retryable: true,
    });
  }
  if (!(await reopenBrief(userId, versionId))) {
    throw new HttpError("conflict", "This brief is ready or already being written.");
  }
  const jobId = await enqueueJob({ kind: "brief", ownerId: userId, documentId, versionId });
  log.info("brief_requeued", { documentId, versionId, jobId });
  res.status(202).json({ ok: true });
});
