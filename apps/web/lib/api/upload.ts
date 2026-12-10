import {
  type CompleteUploadResponse,
  type CreateUploadResponse,
  PDF_MIME_TYPE,
  PLAN_LIMITS,
  type VersionSummary,
} from "@sourcelens/shared";

import { ApiError, getAccessToken, isAbortError } from "@/lib/api/client";
import { cancelVersion, completeVersion, createDocument, createVersion } from "@/lib/api/endpoints";
import { env } from "@/lib/env";
import { formatBytes } from "@/lib/format";

/** creating: asking the API for an upload slot; uploading: bytes on the wire; completing: queueing indexing. */
export type UploadPhase = "creating" | "uploading" | "completing";

export interface UploadProgress {
  phase: UploadPhase;
  /** Bytes of the file sent so far (0 before the upload starts, `total` after). */
  loaded: number;
  /** The file's size in bytes. */
  total: number;
}

export interface UploadPdfOptions {
  file: File;
  /** Upload a new version of this document. Omit to create a new document. */
  documentId?: string;
  /** Title for a new document (at most 200 characters). The API derives one when omitted. */
  title?: string;
  /** The caller's plan limit. Defaults to the signed-in limit; pass the guest limit for guests. */
  maxBytes?: number;
  onProgress?: (progress: UploadProgress) => void;
  /** Aborting stops the upload and cancels the half-made version. Rejects with an AbortError. */
  signal?: AbortSignal;
}

export interface UploadPdfResult {
  documentId: string;
  versionId: string;
  versionNo: number;
  /** "identical": the bytes match the active version, so nothing is re-indexed. */
  outcome: CompleteUploadResponse["outcome"];
  version: VersionSummary;
}

const PDF_SIGNATURE = "%PDF-";
const SIGNATURE_WINDOW = 1024;
const FILE_NAME_MAX = 255;
const TITLE_MAX = 200;

function fail(code: ApiError["code"], message: string, retryable = false): ApiError {
  return new ApiError({ status: 0, code, message, retryable });
}

/**
 * Checks a file before anything is sent: a PDF by type or extension and by its "%PDF-" signature,
 * not empty, and within `maxBytes`. Returns the problem as an ApiError, or null when it is fine.
 * The API checks again; this only saves a wasted upload.
 */
export async function validatePdfFile(
  file: File,
  maxBytes: number = PLAN_LIMITS.user.maxFileBytes,
): Promise<ApiError | null> {
  const looksLikePdf = file.type === PDF_MIME_TYPE || /\.pdf$/i.test(file.name);
  if (!looksLikePdf) {
    return fail("unsupported_type", "SourceLens reads PDF files only. Choose a PDF and try again.");
  }
  if (file.size === 0) {
    return fail("invalid_input", "This file is empty. Choose another PDF.");
  }
  if (file.size > maxBytes) {
    return fail(
      "too_large",
      `This file is ${formatBytes(file.size)}. The limit is ${formatBytes(maxBytes)}.`,
    );
  }
  const head = new Uint8Array(await file.slice(0, SIGNATURE_WINDOW).arrayBuffer());
  const text = String.fromCharCode(...head);
  if (!text.includes(PDF_SIGNATURE)) {
    return fail("unsupported_type", "This file is not a readable PDF. Choose another file.");
  }
  return null;
}

/** Keeps the name within the API's limit while keeping the ".pdf" ending. */
function uploadFileName(name: string): string {
  const trimmed = name.trim() || "document.pdf";
  const withExtension = /\.pdf$/i.test(trimmed) ? trimmed : `${trimmed}.pdf`;
  if (withExtension.length <= FILE_NAME_MAX) return withExtension;
  return `${withExtension.slice(0, FILE_NAME_MAX - 4)}.pdf`;
}

function storageError(status: number): ApiError {
  if (status === 413) {
    return new ApiError({
      status,
      code: "too_large",
      message: "Storage refused this file because it is too large.",
      retryable: false,
    });
  }
  return new ApiError({
    status,
    code: "internal",
    message: "The file could not be uploaded. Try again.",
    retryable: true,
  });
}

/**
 * PUT to a Supabase signed upload URL with real progress. Mirrors storage-js `uploadToSignedUrl`:
 * multipart body with `cacheControl` "3600" then the file under the empty field name, and headers
 * `x-upsert: false`, `apikey` and `Authorization`. fetch() cannot report upload progress, so this
 * uses XMLHttpRequest.
 */
async function putToSignedUrl(
  signedUrl: string,
  file: File,
  signal: AbortSignal | undefined,
  onBytes: (loaded: number) => void,
): Promise<void> {
  // Never send the session token anywhere but our own Supabase project.
  if (new URL(signedUrl).origin !== new URL(env.supabaseUrl).origin) {
    throw fail("internal", "The upload address was not valid. Try again.");
  }
  const token = await getAccessToken();

  const form = new FormData();
  form.append("cacheControl", "3600");
  form.append("", file);

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const onAbort = () => xhr.abort();

    const cleanup = () => signal?.removeEventListener("abort", onAbort);

    xhr.open("PUT", signedUrl);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.setRequestHeader("apikey", env.supabasePublishableKey);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);

    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable || event.total === 0) return;
      // The multipart body is slightly larger than the file; report bytes of the file.
      onBytes(Math.min(file.size, Math.round((event.loaded / event.total) * file.size)));
    };
    xhr.onload = () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(storageError(xhr.status));
    };
    xhr.onerror = () => {
      cleanup();
      reject(
        fail("internal", "The upload was interrupted. Check your connection and try again.", true),
      );
    };
    xhr.onabort = () => {
      cleanup();
      reject(signal?.reason ?? new DOMException("The upload was cancelled.", "AbortError"));
    };

    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException("The upload was cancelled.", "AbortError"));
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    xhr.send(form);
  });
}

/**
 * Uploads a PDF as a new document or as a new version of `documentId`:
 * validate, ask the API for a slot, send the bytes with progress, then complete.
 * If anything fails or is aborted after the slot exists, the half-made version is cancelled.
 * Throws ApiError (see `describeError`), or the abort reason when aborted.
 */
export async function uploadPdf({
  file,
  documentId,
  title,
  maxBytes,
  onProgress,
  signal,
}: UploadPdfOptions): Promise<UploadPdfResult> {
  const problem = await validatePdfFile(file, maxBytes);
  if (problem) throw problem;

  const total = file.size;
  const report = (phase: UploadPhase, loaded: number) => onProgress?.({ phase, loaded, total });

  // Some systems give PDFs an empty or odd type; the API requires exactly application/pdf.
  const pdf =
    file.type === PDF_MIME_TYPE ? file : new File([file], file.name, { type: PDF_MIME_TYPE });
  const request = {
    fileName: uploadFileName(file.name),
    byteSize: total,
    contentType: PDF_MIME_TYPE,
    ...(title?.trim() ? { title: title.trim().slice(0, TITLE_MAX) } : {}),
  } as const;

  report("creating", 0);
  const created: CreateUploadResponse = documentId
    ? await createVersion(documentId, request, { signal })
    : await createDocument(request, { signal });

  try {
    report("uploading", 0);
    await putToSignedUrl(created.upload.signedUrl, pdf, signal, (loaded) =>
      report("uploading", loaded),
    );
    report("completing", total);
    const completed = await completeVersion(created.documentId, created.versionId, { signal });
    return {
      documentId: created.documentId,
      versionId: created.versionId,
      versionNo: created.versionNo,
      outcome: completed.outcome,
      version: completed.version,
    };
  } catch (error) {
    // Best effort, without the (possibly aborted) signal: free the slot so the document is not stuck.
    cancelVersion(created.documentId, created.versionId).catch(() => undefined);
    if (isAbortError(error) || signal?.aborted) throw error;
    throw error instanceof ApiError
      ? error
      : fail("internal", "The file could not be uploaded. Try again.", true);
  }
}
