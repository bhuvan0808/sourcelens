import { SampleResponse } from "@sourcelens/shared";
import { Router } from "express";
import { auth } from "../http/auth.js";
import { enqueueJob } from "../jobs/queue.js";
import { HttpError } from "../lib/errors.js";
import { log } from "../lib/log.js";
import {
  createDocumentWithVersion,
  deleteDocumentRow,
  listSampleDocuments,
  readSampleManifest,
  type SampleEntry,
} from "../repo/documents.js";
import { copySampleObject, removeStoredObjects, sampleObjectSize } from "../repo/versions.js";
import { assertUploadRate, assertUploadsOpen } from "./documents.js";

// POST /samples: copies the built-in sample PDFs (apps/api/samples/manifest.json, seeded to
// storage by scripts/seed-samples.ts) into the caller's workspace and indexes them like uploads.
// Samples do not count toward plan limits. Mounted by app.ts; see packages/shared/src/routes.ts.
export const samplesRouter: Router = Router();

const unavailable = () =>
  new HttpError("provider_unavailable", "Sample documents are not available right now.", {
    retryable: true,
  });

/** Creates one sample document with version 1 queued, copies its file and enqueues ingest. */
async function addSample(ownerId: string, sample: SampleEntry, byteSize: number): Promise<string> {
  const { documentId, version } = await createDocumentWithVersion({
    ownerId,
    title: sample.title,
    isSample: true,
    fileName: sample.fileName,
    byteSize,
    status: "queued",
  });
  try {
    if (!(await copySampleObject(ownerId, sample.fileName, version.object_path))) {
      throw unavailable();
    }
    await enqueueJob({
      kind: "ingest",
      ownerId,
      documentId,
      versionId: version.id,
      idempotencyKey: `ingest:${version.id}`,
    });
  } catch (err) {
    await removeStoredObjects(ownerId, [version.object_path]).catch(() => undefined);
    await deleteDocumentRow(ownerId, documentId).catch(() => undefined);
    throw err;
  }
  log.info("sample_added", { documentId, versionId: version.id });
  return documentId;
}

samplesRouter.post("/samples", async (_req, res) => {
  const { userId, db } = auth(res);
  const manifest = await readSampleManifest();
  if (!manifest) throw unavailable();

  // A sample already in the workspace (same title, still active) is reused, not copied again.
  const idByTitle = new Map<string, string>();
  for (const doc of await listSampleDocuments(db)) idByTitle.set(doc.title, doc.id);
  const missing = manifest.filter((s) => !idByTitle.has(s.title));

  if (missing.length > 0) {
    await assertUploadsOpen();
    const sizes = await Promise.all(missing.map((s) => sampleObjectSize(s.fileName)));
    if (sizes.some((size) => size === null || size <= 0)) throw unavailable();
    // Each copy is a creation for the hourly upload limit (it starts indexing), not for the plan.
    for (const _ of missing) await assertUploadRate(userId);
    for (const [i, sample] of missing.entries()) {
      idByTitle.set(sample.title, await addSample(userId, sample, sizes[i] as number));
    }
  }

  res
    .status(201)
    .json(SampleResponse.parse({ documentIds: manifest.map((s) => idByTitle.get(s.title)) }));
});
