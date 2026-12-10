// Document versions: reads through the caller's client (row-level security), writes and file
// operations through the secret key. Every secret-key statement filters by owner_id, and every
// file operation is confined to the owner's folder (CLAUDE.md invariant 3).
import { createHash, randomUUID } from "node:crypto";
import { PDF_MIME_TYPE, type SignedUpload } from "@sourcelens/shared";
import { adminClient, type Db } from "../db/clients.js";
import {
  IN_FLIGHT_STATUSES,
  PENDING_STATUSES,
  STORED_VERSION_COLUMNS,
  type StoredVersionRow,
  VERSION_COLUMNS,
  type VersionRow,
} from "./document-dto.js";

/** The private bucket that holds every PDF (IMPLEMENTATION.md section 6.4). */
export const DOCUMENTS_BUCKET = "documents";

const PDF_SIGNATURE = Buffer.from("%PDF-", "latin1");

/** Largest relative difference allowed between the announced and the stored size. */
const SIZE_TOLERANCE = 0.01;

// ---------- Paths ----------

/** Storage path of a version's file: {owner_id}/{document_id}/{version_id}.pdf. */
export function objectPathFor(ownerId: string, documentId: string, versionId: string): string {
  return `${ownerId}/${documentId}/${versionId}.pdf`;
}

/** The secret key bypasses storage policies, so every path must sit in the owner's folder. */
function assertOwnedPath(ownerId: string, path: string): void {
  if (!ownerId || !path.startsWith(`${ownerId}/`) || path.split("/").includes("..")) {
    throw new Error("Storage path outside the owner's folder.");
  }
}

const SAMPLE_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,150}\.pdf$/i;

/** Where a built-in sample PDF is kept, once per environment: samples/<fileName>. */
export function sampleObjectPath(fileName: string): string {
  if (!SAMPLE_FILE_NAME.test(fileName)) throw new Error("Invalid sample file name.");
  return `samples/${fileName}`;
}

/** True when the stored size is within 1% of the size the client announced. */
export function sizeWithinTolerance(declared: number, actual: number): boolean {
  return Math.abs(actual - declared) <= declared * SIZE_TOLERANCE;
}

// ---------- Reads (request-scoped client) ----------

/** Every version of the caller's documents among `documentIds`, newest first. */
export async function listVersionsOf(db: Db, documentIds: string[]): Promise<VersionRow[]> {
  if (documentIds.length === 0) return [];
  const { data, error } = await db
    .from("document_versions")
    .select(VERSION_COLUMNS)
    .in("document_id", documentIds)
    .order("version_no", { ascending: false });
  if (error) throw error;
  return data;
}

/** One version of one of the caller's documents, or null when the caller cannot see it. */
export async function getStoredVersion(
  db: Db,
  documentId: string,
  versionId: string,
): Promise<StoredVersionRow | null> {
  const { data, error } = await db
    .from("document_versions")
    .select(STORED_VERSION_COLUMNS)
    .eq("id", versionId)
    .eq("document_id", documentId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export function isInFlight(status: string): boolean {
  return IN_FLIGHT_STATUSES.includes(status);
}

export function isPending(status: string): boolean {
  return PENDING_STATUSES.includes(status);
}

// ---------- Writes (secret key, always filtered by owner_id) ----------

export interface NewVersion {
  ownerId: string;
  documentId: string;
  versionNo: number;
  fileName: string;
  byteSize: number;
  status: "uploading" | "queued";
  /** SHA-256 of the file, when the server already holds its bytes (an import). */
  sha256?: string | null;
}

/**
 * Inserts a version row with its storage path. Returns null when the version number is already
 * taken, which means a concurrent replacement won the race. The composite foreign key refuses a
 * document that the owner does not own.
 */
export async function insertVersion(input: NewVersion): Promise<StoredVersionRow | null> {
  const id = randomUUID();
  const { data, error } = await adminClient()
    .from("document_versions")
    .insert({
      id,
      document_id: input.documentId,
      owner_id: input.ownerId,
      version_no: input.versionNo,
      file_name: input.fileName,
      object_path: objectPathFor(input.ownerId, input.documentId, id),
      byte_size: input.byteSize,
      status: input.status,
      sha256: input.sha256 ?? null,
    })
    .select(STORED_VERSION_COLUMNS)
    .single();
  if (error) {
    if (error.code === "23505") return null;
    throw error;
  }
  return data;
}

/** uploading to queued, with the hash and the stored size. Null if it was no longer uploading. */
export async function markVersionQueued(
  ownerId: string,
  versionId: string,
  fields: { sha256: string; byteSize: number },
): Promise<VersionRow | null> {
  const { data, error } = await adminClient()
    .from("document_versions")
    .update({
      status: "queued",
      sha256: fields.sha256,
      byte_size: fields.byteSize,
      error_code: null,
    })
    .eq("id", versionId)
    .eq("owner_id", ownerId)
    .eq("status", "uploading")
    .select(VERSION_COLUMNS)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** Undoes markVersionQueued when the ingest job could not be enqueued, so the client can retry. */
export async function revertVersionToUploading(ownerId: string, versionId: string): Promise<void> {
  const { error } = await adminClient()
    .from("document_versions")
    .update({ status: "uploading", sha256: null })
    .eq("id", versionId)
    .eq("owner_id", ownerId)
    .eq("status", "queued");
  if (error) throw error;
}

/** uploading to failed with a machine-readable reason ("not_pdf", "too_large", ...). */
export async function markVersionFailed(
  ownerId: string,
  versionId: string,
  errorCode: string,
): Promise<void> {
  const { error } = await adminClient()
    .from("document_versions")
    .update({ status: "failed", error_code: errorCode, progress: null })
    .eq("id", versionId)
    .eq("owner_id", ownerId)
    .eq("status", "uploading");
  if (error) throw error;
}

/**
 * Deletes a version row that is still pending (pages, passages and the brief cascade). Returns
 * false when nothing was deleted, for example because indexing published it meanwhile. A version
 * that is ready is never deleted here, so the active version cannot lose its row.
 */
export async function deletePendingVersion(
  ownerId: string,
  versionId: string,
  statuses: readonly string[] = PENDING_STATUSES,
): Promise<boolean> {
  const { data, error } = await adminClient()
    .from("document_versions")
    .delete()
    .eq("id", versionId)
    .eq("owner_id", ownerId)
    .in("status", [...statuses])
    .select("id");
  if (error) throw error;
  return data.length > 0;
}

/** Cancels the version's queued or running ingest and brief jobs. Returns how many. */
export async function cancelVersionJobs(ownerId: string, versionId: string): Promise<number> {
  const now = new Date().toISOString();
  const { data, error } = await adminClient()
    .from("jobs")
    .update({ state: "cancelled", updated_at: now, finished_at: now })
    .eq("version_id", versionId)
    .eq("owner_id", ownerId)
    .in("kind", ["ingest", "brief"])
    .in("state", ["queued", "running"])
    .select("id");
  if (error) throw error;
  return data.length;
}

// ---------- Files ----------

function bucket() {
  return adminClient().storage.from(DOCUMENTS_BUCKET);
}

/** Storage reports a missing key as NoSuchKey (HTTP 400 carrying statusCode 404) or a bare 404. */
function isMissingObject(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: unknown; status?: unknown; statusCode?: unknown };
  return e.code === "NoSuchKey" || e.status === 404 || String(e.statusCode) === "404";
}

async function objectSize(path: string): Promise<number | null> {
  const { data, error } = await bucket().info(path);
  if (error) {
    if (isMissingObject(error)) return null;
    throw error;
  }
  const size = Number(data.size ?? data.metadata?.size ?? data.metadata?.contentLength);
  if (!Number.isFinite(size) || size < 0) throw new Error("Storage did not report the file size.");
  return size;
}

/** A signed URL the browser uploads the PDF to; valid for two hours, for this path only. */
export async function createSignedUpload(ownerId: string, path: string): Promise<SignedUpload> {
  assertOwnedPath(ownerId, path);
  const { data, error } = await bucket().createSignedUploadUrl(path);
  if (error) throw error;
  return {
    bucket: DOCUMENTS_BUCKET,
    path: data.path,
    token: data.token,
    signedUrl: data.signedUrl,
  };
}

/** Size of the owner's stored file in bytes, or null when nothing has been uploaded there. */
export async function storedObjectSize(ownerId: string, path: string): Promise<number | null> {
  assertOwnedPath(ownerId, path);
  return objectSize(path);
}

export type PdfInspection =
  | { kind: "missing" }
  | { kind: "too_large"; bytes: number }
  | { kind: "not_pdf" }
  | { kind: "ok"; bytes: number; sha256: string };

/**
 * Streams the stored file once: checks the "%PDF-" signature, counts the bytes and computes the
 * SHA-256. Stops reading as soon as the signature fails or the size passes `maxBytes`.
 */
export async function inspectStoredPdf(
  ownerId: string,
  path: string,
  maxBytes: number,
): Promise<PdfInspection> {
  assertOwnedPath(ownerId, path);
  const { data, error } = await bucket().download(path).asStream();
  if (error) {
    if (isMissingObject(error)) return { kind: "missing" };
    throw error;
  }
  const hash = createHash("sha256");
  let head = Buffer.alloc(0);
  let bytes = 0;
  // Returning from inside the loop cancels the download.
  for await (const chunk of data as ReadableStream<Uint8Array>) {
    bytes += chunk.byteLength;
    if (bytes > maxBytes) return { kind: "too_large", bytes };
    if (head.length < PDF_SIGNATURE.length) {
      const take = Math.min(chunk.byteLength, PDF_SIGNATURE.length - head.length);
      head = Buffer.concat([head, chunk.subarray(0, take)]);
      if (head.length === PDF_SIGNATURE.length && !head.equals(PDF_SIGNATURE)) {
        return { kind: "not_pdf" };
      }
    }
    hash.update(chunk);
  }
  if (!head.equals(PDF_SIGNATURE)) return { kind: "not_pdf" };
  return { kind: "ok", bytes, sha256: hash.digest("hex") };
}

/**
 * Stores a PDF the API made (an import) at one of the owner's version paths. Never overwrites:
 * a path that already holds a file is an error.
 */
export async function uploadVersionObject(
  ownerId: string,
  path: string,
  bytes: Uint8Array,
): Promise<void> {
  assertOwnedPath(ownerId, path);
  const { error } = await bucket().upload(path, bytes, {
    contentType: PDF_MIME_TYPE,
    upsert: false,
  });
  if (error) throw error;
}

/** Removes the owner's files. Removing a file that is already gone is not an error. */
export async function removeStoredObjects(ownerId: string, paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  for (const path of paths) assertOwnedPath(ownerId, path);
  const { error } = await bucket().remove(paths);
  if (error) throw error;
}

/** A short-lived signed URL for reading the owner's file, or null when the file is missing. */
export async function createSignedReadUrl(
  ownerId: string,
  path: string,
  expiresInSeconds: number,
): Promise<string | null> {
  assertOwnedPath(ownerId, path);
  const { data, error } = await bucket().createSignedUrl(path, expiresInSeconds);
  if (error) {
    if (isMissingObject(error)) return null;
    throw error;
  }
  return data.signedUrl;
}

// ---------- Built-in samples (shared source files, copied into each workspace) ----------

/** Size of a stored sample in bytes, or null when the sample has not been seeded. */
export async function sampleObjectSize(fileName: string): Promise<number | null> {
  return objectSize(sampleObjectPath(fileName));
}

/** Copies a sample into the owner's folder. False when the sample source is missing. */
export async function copySampleObject(
  ownerId: string,
  fileName: string,
  toPath: string,
): Promise<boolean> {
  assertOwnedPath(ownerId, toPath);
  const { error } = await bucket().copy(sampleObjectPath(fileName), toPath);
  if (error) {
    if (isMissingObject(error)) return false;
    throw error;
  }
  return true;
}

/** Uploads (or replaces) a sample source file. Used by scripts/seed-samples.ts. */
export async function uploadSampleObject(fileName: string, bytes: Uint8Array): Promise<void> {
  const { error } = await bucket().upload(sampleObjectPath(fileName), bytes, {
    contentType: PDF_MIME_TYPE,
    upsert: true,
  });
  if (error) throw error;
}
