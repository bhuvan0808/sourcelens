// Creates a document from a PDF the API holds (an import), in one server-side step: what
// POST /documents, the browser upload and /complete do for an uploaded PDF, the way POST /samples
// does it for a sample. The same checks apply as for an upload: uploads open, the plan (file size,
// pages, documents, storage) and the hourly upload rate. The daily pages quota is checked by the
// ingest job, as for an upload. Every write is filtered by the owner (CLAUDE.md invariant 3), and
// a failure part way removes the row and the file again.
import { createHash } from "node:crypto";
import type { SourceKind } from "@sourcelens/shared";
import { enqueueJob } from "../jobs/queue.js";
import { HttpError } from "../lib/errors.js";
import { log } from "../lib/log.js";
import {
  cleanFileName,
  createDocumentWithVersion,
  deleteDocumentRow,
  deriveTitle,
} from "../repo/documents.js";
import { planFor } from "../repo/quota.js";
import { removeStoredObjects, uploadVersionObject } from "../repo/versions.js";
import { assertCanUpload, assertPlanRoom, assertUploadsOpen } from "../routes/documents.js";

export interface CreatedImport {
  documentId: string;
  versionId: string;
  title: string;
  sourceKind: SourceKind;
}

/**
 * The checks an import can make before it does any work (reading a page, transcribing a video,
 * laying out a PDF): uploads are open and the plan has room for one more document. Counts
 * nothing; createDocumentFromPdf checks everything again with the real size.
 */
export async function assertCanImport(input: { ownerId: string; isGuest: boolean }): Promise<void> {
  await assertUploadsOpen();
  await assertPlanRoom({ userId: input.ownerId, isGuest: input.isGuest }, 0, "new_document");
}

const PDF_SIGNATURE = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"

function startsLikePdf(bytes: Uint8Array): boolean {
  return PDF_SIGNATURE.every((b, i) => bytes[i] === b);
}

/**
 * The address kept with the document: http or https, no user name or password, at most 2,048
 * characters (the documents_source_url_chk constraint). Null when there is none.
 */
function storedSourceUrl(raw: string | null): string | null {
  if (raw === null) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new HttpError("invalid_input", "This address cannot be imported.");
  }
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username !== "" ||
    url.password !== "" ||
    url.href.length > 2048
  ) {
    throw new HttpError("invalid_input", "This address cannot be imported.");
  }
  return url.href;
}

/**
 * Creates the caller's document with version 1 queued, stores the PDF in the caller's folder and
 * enqueues indexing. `ownerId` and `isGuest` must come from the verified token (invariant 1).
 * `pageCount` is checked against the plan when it is known; the ingest job checks it again.
 * Throws HttpError: upload_paused, too_large, unsupported_type, quota_exceeded, rate_limited,
 * invalid_input (a source address that cannot be kept).
 */
export async function createDocumentFromPdf(input: {
  ownerId: string;
  isGuest: boolean;
  title: string;
  sourceKind: SourceKind;
  sourceUrl: string | null;
  bytes: Uint8Array;
  pageCount: number | null;
}): Promise<CreatedImport> {
  const plan = planFor(input.isGuest);
  const where = input.isGuest ? " in a guest workspace" : "";
  await assertUploadsOpen();
  if (!startsLikePdf(input.bytes)) {
    throw new HttpError("unsupported_type", "This file is not a PDF.");
  }
  if (input.pageCount !== null && input.pageCount > plan.maxPages) {
    throw new HttpError(
      "too_large",
      `This document would have ${input.pageCount} pages. Documents can have up to ${plan.maxPages} pages${where}.`,
    );
  }
  const sourceUrl = storedSourceUrl(input.sourceUrl);
  // File size, document count and storage against the plan, then the hourly upload rate.
  await assertCanUpload(
    { userId: input.ownerId, isGuest: input.isGuest },
    input.bytes.byteLength,
    "new_document",
  );

  const title = deriveTitle("Untitled document.pdf", input.title);
  const { documentId, version } = await createDocumentWithVersion({
    ownerId: input.ownerId,
    title,
    isSample: false,
    // A slash in the title would read as a folder.
    fileName: cleanFileName(`${title.replace(/[\\/]/g, "-")}.pdf`),
    byteSize: input.bytes.byteLength,
    status: "queued",
    sourceKind: input.sourceKind,
    sourceUrl,
    sha256: createHash("sha256").update(input.bytes).digest("hex"),
  });
  try {
    await uploadVersionObject(input.ownerId, version.object_path, input.bytes);
    await enqueueJob({
      kind: "ingest",
      ownerId: input.ownerId,
      documentId,
      versionId: version.id,
      idempotencyKey: `ingest:${version.id}`,
    });
  } catch (err) {
    await removeStoredObjects(input.ownerId, [version.object_path]).catch(() => undefined);
    await deleteDocumentRow(input.ownerId, documentId).catch(() => undefined);
    throw err;
  }
  log.info("import_created", {
    documentId,
    versionId: version.id,
    sourceKind: input.sourceKind,
    pages: input.pageCount,
    bytes: input.bytes.byteLength,
  });
  return { documentId, versionId: version.id, title, sourceKind: input.sourceKind };
}
