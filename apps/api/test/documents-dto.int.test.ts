// Pure functions behind the documents routes: rows to the shared shapes, titles, the size
// tolerance, sizes in messages and the sample manifest. No network and no database; kept with
// the integration suite only because test/documents-*.int.test.ts is where this work's tests live.
import { DocumentDetail, DocumentSummary, VersionSummary } from "@sourcelens/shared";
import { describe, expect, it } from "vitest";
import {
  type DocumentRow,
  isoTimestamp,
  pickPendingVersion,
  toBrief,
  toDocumentDetail,
  toDocumentSummary,
  toVersionSummary,
  type VersionRow,
} from "../src/repo/document-dto.js";
import { cleanFileName, deriveTitle, parseSampleManifest } from "../src/repo/documents.js";
import { sampleObjectPath, sizeWithinTolerance } from "../src/repo/versions.js";
import { megabytes } from "../src/routes/documents.js";

const DOC_ID = "8a8f5b4e-1c2d-4e3f-9a0b-1c2d3e4f5a6b";

function version(no: number, status: string, extra: Partial<VersionRow> = {}): VersionRow {
  return {
    id: `00000000-0000-4000-8000-00000000000${no}`,
    document_id: DOC_ID,
    version_no: no,
    status,
    file_name: `v${no}.pdf`,
    byte_size: 1000 * no,
    page_count: null,
    created_at: `2026-12-0${no}T10:00:00.123456+00:00`,
    published_at: null,
    progress: null,
    coverage: null,
    error_code: null,
    ...extra,
  };
}

function doc(activeVersionId: string | null, extra: Partial<DocumentRow> = {}): DocumentRow {
  return {
    id: DOC_ID,
    title: "Supplier Agreement",
    status: "active",
    active_version_id: activeVersionId,
    is_sample: false,
    source_kind: "pdf",
    source_url: null,
    folder_id: null,
    created_at: "2026-12-01T09:00:00+00:00",
    updated_at: "2026-12-02T09:00:00.5+05:30",
    ...extra,
  };
}

describe("isoTimestamp", () => {
  it("turns Postgres timestamps into UTC ISO strings ending in Z", () => {
    expect(isoTimestamp("2026-12-10T00:29:50.123456+00:00")).toBe("2026-12-10T00:29:50.123Z");
    expect(isoTimestamp("2026-12-10T05:59:50+05:30")).toBe("2026-12-10T00:29:50.000Z");
  });

  it("refuses a value that is not a timestamp", () => {
    expect(() => isoTimestamp("yesterday")).toThrow();
  });
});

describe("toVersionSummary", () => {
  it("maps every field and passes the shared schema", () => {
    const summary = toVersionSummary(
      version(2, "ready", {
        page_count: 12,
        published_at: "2026-12-02T11:00:00+00:00",
        coverage: {
          pagesTotal: 12,
          pagesWithText: 11,
          tablePages: [3],
          lowConfidenceTablePages: [],
          scannedPages: [7],
          emptyPages: [],
          instructionPages: [9],
          keywordOnlyPassages: 2,
        },
      }),
    );
    expect(VersionSummary.parse(summary)).toEqual(summary);
    expect(summary).toMatchObject({
      versionNo: 2,
      status: "ready",
      fileName: "v2.pdf",
      byteSize: 2000,
      pageCount: 12,
      createdAt: "2026-12-02T10:00:00.123Z",
      publishedAt: "2026-12-02T11:00:00.000Z",
      progress: null,
      errorCode: null,
    });
    expect(summary.coverage?.scannedPages).toEqual([7]);
    expect(summary.coverage?.instructionPages).toEqual([9]);
    expect(summary.coverage?.keywordOnlyPassages).toBe(2);
  });

  it("keeps valid progress and drops progress or coverage that do not match the schema", () => {
    const valid = toVersionSummary(
      version(1, "processing", { progress: { stage: "embed", pagesDone: 4, pagesTotal: 10 } }),
    );
    expect(valid.progress).toEqual({
      stage: "embed",
      pagesDone: 4,
      pagesTotal: 10,
      waitingUntil: null,
      waitReason: null,
    });
    const waiting = toVersionSummary(
      version(1, "processing", {
        progress: {
          stage: "embed",
          pagesDone: 4,
          pagesTotal: 10,
          waitingUntil: "2026-12-11T00:00:00+00:00",
          waitReason: "embedding_quota",
        },
      }),
    );
    expect(waiting.progress).toMatchObject({
      waitingUntil: "2026-12-11T00:00:00.000Z",
      waitReason: "embedding_quota",
    });
    const invalid = toVersionSummary(
      version(1, "processing", { progress: { stage: "dancing" }, coverage: { pages: "all" } }),
    );
    expect(invalid.progress).toBeNull();
    expect(invalid.coverage).toBeNull();
  });
});

describe("pickPendingVersion", () => {
  it("is the newest in-flight or failed version newer than the active one", () => {
    const active = version(1, "ready");
    const versions = [active, version(2, "failed"), version(3, "queued")];
    expect(pickPendingVersion(versions, active)?.version_no).toBe(3);
  });

  it("counts every version as newer when nothing is active yet", () => {
    expect(pickPendingVersion([version(1, "uploading")], null)?.version_no).toBe(1);
    expect(pickPendingVersion([version(1, "failed")], null)?.status).toBe("failed");
  });

  it("ignores older versions and finished statuses", () => {
    const active = version(3, "ready");
    const versions = [version(1, "superseded"), version(2, "failed"), active, version(4, "purged")];
    expect(pickPendingVersion(versions, active)).toBeNull();
  });
});

describe("toDocumentSummary and toDocumentDetail", () => {
  it("pairs the active and the pending version and passes the shared schema", () => {
    const v1 = version(1, "superseded");
    const v2 = version(2, "ready");
    const v3 = version(3, "processing");
    const summary = toDocumentSummary(doc(v2.id), [v1, v2, v3]);
    expect(DocumentSummary.parse(summary)).toEqual(summary);
    expect(summary.activeVersion?.id).toBe(v2.id);
    expect(summary.pendingVersion?.id).toBe(v3.id);
    expect(summary.updatedAt).toBe("2026-12-02T03:30:00.500Z");
  });

  it("lists versions newest first and the brief of the active version", () => {
    const v1 = version(1, "superseded");
    const v2 = version(2, "ready");
    const detail = toDocumentDetail(doc(v2.id), [v1, v2], {
      status: "pending",
      content: null,
      provider: null,
      model: null,
    });
    expect(DocumentDetail.parse(detail)).toEqual(detail);
    expect(detail.versions.map((v) => v.versionNo)).toEqual([2, 1]);
    expect(detail.brief).toEqual({
      status: "pending",
      summary: [],
      keyFacts: [],
      suggestedQuestions: [],
      flags: [],
      provenance: null,
    });
  });

  it("has no active version when the pointer is empty", () => {
    const summary = toDocumentSummary(doc(null), [version(1, "queued")]);
    expect(summary.activeVersion).toBeNull();
    expect(summary.pendingVersion?.status).toBe("queued");
  });

  it("carries the source and the folder", () => {
    const pdf = toDocumentSummary(doc(null), [version(1, "queued")]);
    expect(pdf).toMatchObject({ sourceKind: "pdf", sourceUrl: null, folderId: null });

    const folderId = "5f0c2a1e-7b3d-4c8e-9f1a-2b3c4d5e6f70";
    const web = toDocumentSummary(
      doc(null, {
        source_kind: "web",
        source_url: "https://example.org/article",
        folder_id: folderId,
      }),
      [version(1, "queued")],
    );
    expect(DocumentSummary.parse(web)).toEqual(web);
    expect(web).toMatchObject({
      sourceKind: "web",
      sourceUrl: "https://example.org/article",
      folderId,
    });
    expect(() => toDocumentSummary(doc(null, { source_kind: "exe" }), [])).toThrow();
  });
});

describe("toBrief", () => {
  it("is null without a row", () => {
    expect(toBrief(null)).toBeNull();
  });

  it("keeps entries that match the shared schema and drops the rest", () => {
    const brief = toBrief({
      status: "ready",
      content: {
        summary: [{ text: "Uncited but well formed.", citations: [] }, { text: 42 }],
        provenance: {
          writer: { provider: "openrouter", model: "writer/model" },
          judge: { provider: "groq", model: "example/model" },
          tier: "fallback",
          privacy: "retained",
        },
        keyFacts: "not a list",
        suggestedQuestions: ["What is due?", "", 7],
        flags: [{ kind: "scanned_pages", pages: [3], message: "Page 3 is a scan." }, { kind: "x" }],
      },
      provider: "groq",
      model: "example/model",
    });
    // An uncited statement is dropped: no citation, no sentence (invariant 7).
    expect(brief).toEqual({
      status: "ready",
      summary: [],
      keyFacts: [],
      suggestedQuestions: ["What is due?"],
      flags: [{ kind: "scanned_pages", pages: [3], message: "Page 3 is a scan." }],
      provenance: {
        writer: { provider: "openrouter", model: "writer/model" },
        judge: { provider: "groq", model: "example/model" },
        tier: "fallback",
        privacy: "retained",
      },
    });
  });

  it("has no provenance without a writer and judge in the content (9.3)", () => {
    const row = { status: "failed", content: null };
    expect(toBrief({ ...row, provider: "groq", model: "m" })?.provenance).toBeNull();
    expect(toBrief({ ...row, provider: "openrouter", model: null })?.provenance).toBeNull();
  });
});

describe("titles and file names", () => {
  it("uses the trimmed request title, else the file name without .pdf", () => {
    expect(deriveTitle("Supplier Agreement.pdf")).toBe("Supplier Agreement");
    expect(deriveTitle("report.PDF", "  Annual report  ")).toBe("Annual report");
    expect(deriveTitle("report.pdf", "   ")).toBe("report");
    expect(deriveTitle(".pdf")).toBe("Untitled document");
  });

  it("keeps at most 200 characters", () => {
    expect(Array.from(deriveTitle(`${"é".repeat(300)}.pdf`))).toHaveLength(200);
  });

  it("drops folders and control characters from file names", () => {
    expect(cleanFileName("C:\\fakepath\\Lease.pdf")).toBe("Lease.pdf");
    expect(cleanFileName("a/b/Lease\u0000 2026\n.pdf")).toBe("Lease 2026 .pdf");
    expect(deriveTitle("Tab\there.pdf")).toBe("Tab here");
  });
});

describe("sizeWithinTolerance", () => {
  it("accepts up to 1% difference from the announced size", () => {
    expect(sizeWithinTolerance(10_000, 10_000)).toBe(true);
    expect(sizeWithinTolerance(10_000, 10_100)).toBe(true);
    expect(sizeWithinTolerance(10_000, 9_900)).toBe(true);
    expect(sizeWithinTolerance(10_000, 10_101)).toBe(false);
    expect(sizeWithinTolerance(10_000, 5_000)).toBe(false);
  });
});

describe("megabytes (plan sizes in messages)", () => {
  it("reads limits set in MiB or in decimal megabytes as whole MB", () => {
    expect(megabytes(20 * 1024 * 1024)).toBe("20 MB");
    expect(megabytes(150 * 1024 * 1024)).toBe("150 MB");
    expect(megabytes(20_000_000)).toBe("20 MB");
    expect(megabytes(50_000_000)).toBe("50 MB");
    expect(megabytes(1_500_000)).toBe("1.5 MB");
  });
});

describe("sample manifest", () => {
  const entry = { slug: "nda", title: "Sample NDA", fileName: "sample-nda.pdf" };

  it("accepts a list of slug, title and file name", () => {
    expect(parseSampleManifest([entry])).toEqual([entry]);
  });

  it("refuses an empty list, duplicates and unsafe file names", () => {
    expect(parseSampleManifest([])).toBeNull();
    expect(parseSampleManifest({ samples: [entry] })).toBeNull();
    expect(parseSampleManifest([entry, { ...entry, slug: "other" }])).toBeNull();
    for (const fileName of ["../secret.pdf", "a/b.pdf", "notes.txt", ".hidden.pdf"]) {
      expect(parseSampleManifest([{ ...entry, fileName }])).toBeNull();
    }
  });

  it("keeps sample files in the samples/ folder of the bucket", () => {
    expect(sampleObjectPath("sample-nda.pdf")).toBe("samples/sample-nda.pdf");
    expect(() => sampleObjectPath("../x.pdf")).toThrow();
  });
});
