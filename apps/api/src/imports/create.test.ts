// createDocumentFromPdf with the database, storage and queue replaced: the order of the checks,
// what is written, and the clean-up when a step fails. tests/imports-text.int.test.ts runs the
// same code against the local stack.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "../lib/errors.js";

const mocks = vi.hoisted(() => ({
  steps: [] as string[],
  assertUploadsOpen: vi.fn(),
  assertPlanRoom: vi.fn(),
  assertCanUpload: vi.fn(),
  createDocumentWithVersion: vi.fn(),
  deleteDocumentRow: vi.fn(),
  uploadVersionObject: vi.fn(),
  removeStoredObjects: vi.fn(),
  enqueueJob: vi.fn(),
}));

vi.mock("../routes/documents.js", () => ({
  assertUploadsOpen: mocks.assertUploadsOpen,
  assertPlanRoom: mocks.assertPlanRoom,
  assertCanUpload: mocks.assertCanUpload,
}));
vi.mock("../repo/documents.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../repo/documents.js")>()),
  createDocumentWithVersion: mocks.createDocumentWithVersion,
  deleteDocumentRow: mocks.deleteDocumentRow,
}));
vi.mock("../repo/versions.js", () => ({
  uploadVersionObject: mocks.uploadVersionObject,
  removeStoredObjects: mocks.removeStoredObjects,
}));
vi.mock("../jobs/queue.js", () => ({ enqueueJob: mocks.enqueueJob }));

const { assertCanImport, createDocumentFromPdf } = await import("./create.js");

const OWNER = "11111111-1111-4111-8111-111111111111";
const DOC = "22222222-2222-4222-8222-222222222222";
const VERSION = "33333333-3333-4333-8333-333333333333";
const PATH = `${OWNER}/${DOC}/${VERSION}.pdf`;
const PDF = new Uint8Array(Buffer.from("%PDF-1.7\n% test bytes\n", "latin1"));

function input(overrides: Partial<Parameters<typeof createDocumentFromPdf>[0]> = {}) {
  return {
    ownerId: OWNER,
    isGuest: false,
    title: "Quarterly report",
    sourceKind: "docx" as const,
    sourceUrl: null,
    bytes: PDF,
    pageCount: 3,
    ...overrides,
  };
}

const step = (name: string) => async () => {
  mocks.steps.push(name);
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.steps.length = 0;
  mocks.assertUploadsOpen.mockImplementation(step("open"));
  mocks.assertPlanRoom.mockImplementation(step("plan"));
  mocks.assertCanUpload.mockImplementation(step("upload-checks"));
  mocks.createDocumentWithVersion.mockImplementation(async () => {
    mocks.steps.push("create");
    return { documentId: DOC, version: { id: VERSION, object_path: PATH } };
  });
  mocks.uploadVersionObject.mockImplementation(step("store"));
  mocks.enqueueJob.mockImplementation(async () => {
    mocks.steps.push("enqueue");
    return "job-1";
  });
  mocks.removeStoredObjects.mockImplementation(step("remove-file"));
  mocks.deleteDocumentRow.mockImplementation(step("remove-row"));
});

describe("createDocumentFromPdf", () => {
  it("checks, creates a queued document, stores the PDF and enqueues indexing, in that order", async () => {
    const created = await createDocumentFromPdf(input());
    expect(created).toEqual({
      documentId: DOC,
      versionId: VERSION,
      title: "Quarterly report",
      sourceKind: "docx",
    });
    expect(mocks.steps).toEqual(["open", "upload-checks", "create", "store", "enqueue"]);
    expect(mocks.assertCanUpload).toHaveBeenCalledWith(
      { userId: OWNER, isGuest: false },
      PDF.byteLength,
      "new_document",
    );
    expect(mocks.createDocumentWithVersion).toHaveBeenCalledWith({
      ownerId: OWNER,
      title: "Quarterly report",
      isSample: false,
      fileName: "Quarterly report.pdf",
      byteSize: PDF.byteLength,
      status: "queued",
      sourceKind: "docx",
      sourceUrl: null,
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(mocks.uploadVersionObject).toHaveBeenCalledWith(OWNER, PATH, PDF);
    expect(mocks.enqueueJob).toHaveBeenCalledWith({
      kind: "ingest",
      ownerId: OWNER,
      documentId: DOC,
      versionId: VERSION,
      idempotencyKey: `ingest:${VERSION}`,
    });
    expect(mocks.removeStoredObjects).not.toHaveBeenCalled();
    expect(mocks.deleteDocumentRow).not.toHaveBeenCalled();
  });

  it("removes the file and the row when the file cannot be stored", async () => {
    mocks.uploadVersionObject.mockRejectedValueOnce(new Error("storage down"));
    await expect(createDocumentFromPdf(input())).rejects.toThrow("storage down");
    expect(mocks.removeStoredObjects).toHaveBeenCalledWith(OWNER, [PATH]);
    expect(mocks.deleteDocumentRow).toHaveBeenCalledWith(OWNER, DOC);
    expect(mocks.enqueueJob).not.toHaveBeenCalled();
  });

  it("removes the file and the row when indexing cannot be enqueued", async () => {
    mocks.enqueueJob.mockRejectedValueOnce(new Error("queue down"));
    await expect(createDocumentFromPdf(input())).rejects.toThrow("queue down");
    expect(mocks.removeStoredObjects).toHaveBeenCalledWith(OWNER, [PATH]);
    expect(mocks.deleteDocumentRow).toHaveBeenCalledWith(OWNER, DOC);
  });

  it("keeps the first error when the clean-up fails too", async () => {
    mocks.enqueueJob.mockRejectedValueOnce(new Error("queue down"));
    mocks.removeStoredObjects.mockRejectedValueOnce(new Error("also down"));
    mocks.deleteDocumentRow.mockRejectedValueOnce(new Error("also down"));
    await expect(createDocumentFromPdf(input())).rejects.toThrow("queue down");
  });

  it("refuses more pages than the plan allows before any write", async () => {
    const guest = createDocumentFromPdf(input({ isGuest: true, pageCount: 151 }));
    await expect(guest).rejects.toMatchObject({ code: "too_large" });
    await expect(
      createDocumentFromPdf(input({ isGuest: false, pageCount: 501 })),
    ).rejects.toBeInstanceOf(HttpError);
    expect(mocks.assertCanUpload).not.toHaveBeenCalled();
    expect(mocks.createDocumentWithVersion).not.toHaveBeenCalled();
    // A page count that is not known yet is left to the ingest job.
    await expect(createDocumentFromPdf(input({ pageCount: null }))).resolves.toMatchObject({
      documentId: DOC,
    });
  });

  it("refuses bytes that are not a PDF", async () => {
    const html = new Uint8Array(Buffer.from("<!doctype html><p>hi</p>", "latin1"));
    await expect(createDocumentFromPdf(input({ bytes: html }))).rejects.toMatchObject({
      code: "unsupported_type",
    });
    expect(mocks.createDocumentWithVersion).not.toHaveBeenCalled();
  });

  it("passes plan and rate refusals through without writing", async () => {
    mocks.assertCanUpload.mockRejectedValueOnce(new HttpError("quota_exceeded", "Full."));
    await expect(createDocumentFromPdf(input())).rejects.toMatchObject({ code: "quota_exceeded" });
    mocks.assertUploadsOpen.mockRejectedValueOnce(new HttpError("upload_paused", "Paused."));
    await expect(createDocumentFromPdf(input())).rejects.toMatchObject({ code: "upload_paused" });
    expect(mocks.createDocumentWithVersion).not.toHaveBeenCalled();
  });

  it("keeps a web address only when it is public http(s) without credentials", async () => {
    await createDocumentFromPdf(
      input({ sourceKind: "web", sourceUrl: "HTTPS://Example.com/a?b=1#c" }),
    );
    expect(mocks.createDocumentWithVersion).toHaveBeenLastCalledWith(
      expect.objectContaining({ sourceKind: "web", sourceUrl: "https://example.com/a?b=1#c" }),
    );
    for (const bad of [
      "ftp://example.com/file.pdf",
      "javascript:alert(1)",
      "https://user:secret@example.com/",
      "not a url",
      `https://example.com/${"a".repeat(2100)}`,
    ]) {
      await expect(
        createDocumentFromPdf(input({ sourceKind: "web", sourceUrl: bad })),
      ).rejects.toMatchObject({ code: "invalid_input" });
    }
    expect(mocks.createDocumentWithVersion).toHaveBeenCalledTimes(1);
  });

  it("makes a clean title and file name", async () => {
    await createDocumentFromPdf(input({ title: "  Q1/Q2\u0007 plan  " }));
    expect(mocks.createDocumentWithVersion).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Q1/Q2 plan", fileName: "Q1-Q2 plan.pdf" }),
    );
    await createDocumentFromPdf(input({ title: "   " }));
    expect(mocks.createDocumentWithVersion).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Untitled document", fileName: "Untitled document.pdf" }),
    );
  });
});

describe("assertCanImport", () => {
  it("checks that uploads are open and the plan has room for a document, counting nothing", async () => {
    await assertCanImport({ ownerId: OWNER, isGuest: true });
    expect(mocks.steps).toEqual(["open", "plan"]);
    expect(mocks.assertPlanRoom).toHaveBeenCalledWith(
      { userId: OWNER, isGuest: true },
      0,
      "new_document",
    );
    expect(mocks.assertCanUpload).not.toHaveBeenCalled();
  });
});
