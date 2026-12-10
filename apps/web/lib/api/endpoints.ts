import {
  API_ROUTES,
  CompleteUploadResponse,
  ConversationDetail,
  ConversationList,
  CreateUploadRequest,
  CreateUploadResponse,
  DeleteAccountRequest,
  DeleteResponse,
  DocumentDetail,
  DocumentList,
  FileUrl,
  Receipt,
  ReceiptList,
  SampleResponse,
  Settings,
  UpdateSettingsRequest,
  Usage,
} from "@sourcelens/shared";
import type { z } from "zod";

import { ApiError, apiFetch } from "@/lib/api/client";

/**
 * One typed function per API route. Each validates the request body before sending and the
 * response body after receiving, using the shared Zod schemas. Every function takes an optional
 * AbortSignal; pass React Query's `signal` from the query function context.
 */

type Opts = { signal?: AbortSignal };

/** Validates an outgoing body; a failure is a programming error surfaced as "invalid_input". */
function checked<S extends z.ZodType>(schema: S, body: z.input<S>): z.output<S> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError({
      status: 0,
      code: "invalid_input",
      message: "That request was not valid.",
      retryable: false,
    });
  }
  return parsed.data;
}

// ---------- Documents and versions ----------

export function listDocuments({ signal }: Opts = {}): Promise<DocumentList> {
  return apiFetch(API_ROUTES.documents, { schema: DocumentList, signal });
}

/** Starts a first upload: creates the document and its first version, returns a signed upload URL. */
export function createDocument(
  body: CreateUploadRequest,
  { signal }: Opts = {},
): Promise<CreateUploadResponse> {
  return apiFetch(API_ROUTES.documents, {
    method: "POST",
    body: checked(CreateUploadRequest, body),
    schema: CreateUploadResponse,
    signal,
  });
}

export function getDocument(documentId: string, { signal }: Opts = {}): Promise<DocumentDetail> {
  return apiFetch(API_ROUTES.document(documentId), { schema: DocumentDetail, signal });
}

/** Starts permanent deletion. Returns the receipt id to follow. */
export function deleteDocument(documentId: string, { signal }: Opts = {}): Promise<DeleteResponse> {
  return apiFetch(API_ROUTES.document(documentId), {
    method: "DELETE",
    schema: DeleteResponse,
    signal,
  });
}

/** Starts a replacement version. 409 "conflict" when another version is still in flight. */
export function createVersion(
  documentId: string,
  body: CreateUploadRequest,
  { signal }: Opts = {},
): Promise<CreateUploadResponse> {
  return apiFetch(API_ROUTES.documentVersions(documentId), {
    method: "POST",
    body: checked(CreateUploadRequest, body),
    schema: CreateUploadResponse,
    signal,
  });
}

/** Tells the API the bytes are uploaded. `outcome: "identical"` means nothing changed. */
export function completeVersion(
  documentId: string,
  versionId: string,
  { signal }: Opts = {},
): Promise<CompleteUploadResponse> {
  return apiFetch(API_ROUTES.completeVersion(documentId, versionId), {
    method: "POST",
    schema: CompleteUploadResponse,
    signal,
  });
}

/** Cancels an upload or indexing run that is still in flight (204). */
export function cancelVersion(
  documentId: string,
  versionId: string,
  { signal }: Opts = {},
): Promise<void> {
  return apiFetch(API_ROUTES.documentVersion(documentId, versionId), { method: "DELETE", signal });
}

/**
 * A short-lived signed URL for the active version's PDF. Never log, store or put it in a URL bar.
 * Prefer `downloadDocumentFile`, which fetches the bytes straight away.
 */
export function getDocumentFile(documentId: string, { signal }: Opts = {}): Promise<FileUrl> {
  return apiFetch(API_ROUTES.documentFile(documentId), { schema: FileUrl, signal });
}

export interface DocumentFile {
  versionId: string;
  /** The PDF bytes of the active version. Hand these to the reader; they do not expire. */
  data: ArrayBuffer;
}

/**
 * Gets a signed URL and downloads the active version's PDF once (DECISIONS.md 9.1), so the
 * reader keeps working after the URL expires. Use with `queryKeys.documentFile(id)` and
 * `staleTime: Infinity`.
 */
export async function downloadDocumentFile(
  documentId: string,
  { signal }: Opts = {},
): Promise<DocumentFile> {
  const file = await getDocumentFile(documentId, { signal });
  let response: Response;
  try {
    // The token is in the URL; send no credentials and no Authorization header.
    response = await fetch(file.url, { signal, credentials: "omit", cache: "no-store" });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError({
      status: 0,
      code: "internal",
      message: "The PDF could not be downloaded. Check your connection and try again.",
      retryable: true,
    });
  }
  if (!response.ok) {
    throw new ApiError({
      status: response.status,
      code: response.status === 404 ? "not_found" : "internal",
      message: "The PDF could not be downloaded. Try again.",
      retryable: response.status !== 404,
    });
  }
  return { versionId: file.versionId, data: await response.arrayBuffer() };
}

/** Copies the built-in sample documents into the caller's workspace (idempotent). */
export function createSamples({ signal }: Opts = {}): Promise<SampleResponse> {
  return apiFetch(API_ROUTES.samples, { method: "POST", schema: SampleResponse, signal });
}

// ---------- Conversations ----------

export function listConversations({ signal }: Opts = {}): Promise<ConversationList> {
  return apiFetch(API_ROUTES.conversations, { schema: ConversationList, signal });
}

export function getConversation(
  conversationId: string,
  { signal }: Opts = {},
): Promise<ConversationDetail> {
  return apiFetch(API_ROUTES.conversation(conversationId), { schema: ConversationDetail, signal });
}

export function deleteConversation(conversationId: string, { signal }: Opts = {}): Promise<void> {
  return apiFetch(API_ROUTES.conversation(conversationId), { method: "DELETE", signal });
}

// ---------- Receipts, usage, settings, account ----------

export function listReceipts({ signal }: Opts = {}): Promise<ReceiptList> {
  return apiFetch(API_ROUTES.receipts, { schema: ReceiptList, signal });
}

export function getReceipt(receiptId: string, { signal }: Opts = {}): Promise<Receipt> {
  return apiFetch(API_ROUTES.receipt(receiptId), { schema: Receipt, signal });
}

export function getUsage({ signal }: Opts = {}): Promise<Usage> {
  return apiFetch(API_ROUTES.usage, { schema: Usage, signal });
}

export function getSettings({ signal }: Opts = {}): Promise<Settings> {
  return apiFetch(API_ROUTES.settings, { schema: Settings, signal });
}

export function updateSettings(
  body: UpdateSettingsRequest,
  { signal }: Opts = {},
): Promise<Settings> {
  return apiFetch(API_ROUTES.settings, {
    method: "PATCH",
    body: checked(UpdateSettingsRequest, body),
    schema: Settings,
    signal,
  });
}

/** Starts deleting the account and everything in it. Returns the receipt id. */
export function deleteAccount(
  body: DeleteAccountRequest,
  { signal }: Opts = {},
): Promise<DeleteResponse> {
  return apiFetch(API_ROUTES.account, {
    method: "DELETE",
    body: checked(DeleteAccountRequest, body),
    schema: DeleteResponse,
    signal,
  });
}
