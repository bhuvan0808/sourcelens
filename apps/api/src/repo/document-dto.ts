// Database rows to the shared API shapes (packages/shared/src/api.ts). Pure functions: no I/O.
// Timestamps are normalised to UTC ISO strings ending in "Z", because the shared schemas accept
// no offsets and PostgREST renders timestamptz as "...+00:00".
import {
  type Brief,
  BriefFlag,
  CitedStatement,
  Coverage,
  type DocumentDetail,
  DocumentStatus,
  type DocumentSummary,
  IngestProgress,
  ModelProvider,
  type ModelRef,
  VersionStatus,
  type VersionSummary,
} from "@sourcelens/shared";
import { z } from "zod";
import type { Tables } from "../db/types.js";

/** Columns read for a document. Keep in step with DocumentRow. */
export const DOCUMENT_COLUMNS =
  "id, title, status, active_version_id, is_sample, created_at, updated_at" as const;

export type DocumentRow = Pick<
  Tables<"documents">,
  "id" | "title" | "status" | "active_version_id" | "is_sample" | "created_at" | "updated_at"
>;

/** Columns read for a version shown to the user. Keep in step with VersionRow. */
export const VERSION_COLUMNS =
  "id, document_id, version_no, status, file_name, byte_size, page_count, created_at, published_at, progress, coverage, error_code" as const;

export type VersionRow = Pick<
  Tables<"document_versions">,
  | "id"
  | "document_id"
  | "version_no"
  | "status"
  | "file_name"
  | "byte_size"
  | "page_count"
  | "created_at"
  | "published_at"
  | "progress"
  | "coverage"
  | "error_code"
>;

/** VERSION_COLUMNS plus the storage path and hash, for routes that touch the file. */
export const STORED_VERSION_COLUMNS =
  "id, document_id, version_no, status, file_name, byte_size, page_count, created_at, published_at, progress, coverage, error_code, object_path, sha256" as const;

export type StoredVersionRow = VersionRow &
  Pick<Tables<"document_versions">, "object_path" | "sha256">;

export const BRIEF_COLUMNS = "status, content, provider, model" as const;

export type BriefRow = Pick<Tables<"document_briefs">, "status" | "content" | "provider" | "model">;

/** A version still on its way in: being uploaded or indexed. A second replacement is refused. */
export const IN_FLIGHT_STATUSES: readonly string[] = ["uploading", "queued", "processing"];

/** A version newer than the active one that the library shows next to it ("updating", "failed"). */
export const PENDING_STATUSES: readonly string[] = [...IN_FLIGHT_STATUSES, "failed"];

/** Postgres timestamp to the "Z" form the shared schemas accept. */
export function isoTimestamp(value: string): string {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) throw new Error("Invalid timestamp from the database.");
  return new Date(ms).toISOString();
}

function parseOrNull<T extends z.ZodType>(schema: T, value: unknown): z.output<T> | null {
  if (value === null || value === undefined) return null;
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Keeps the entries of a JSON array that match the schema; anything else becomes []. */
function validItems<T extends z.ZodType>(schema: T, value: unknown): z.output<T>[] {
  if (!Array.isArray(value)) return [];
  const out: z.output<T>[] = [];
  for (const item of value) {
    const parsed = schema.safeParse(item);
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

export function toVersionSummary(row: VersionRow): VersionSummary {
  return {
    id: row.id,
    versionNo: row.version_no,
    status: VersionStatus.parse(row.status),
    fileName: row.file_name,
    byteSize: Number(row.byte_size),
    pageCount: row.page_count ?? null,
    createdAt: isoTimestamp(row.created_at),
    publishedAt: row.published_at ? isoTimestamp(row.published_at) : null,
    progress: parseOrNull(IngestProgress, row.progress),
    coverage: parseOrNull(Coverage, row.coverage),
    errorCode: row.error_code ?? null,
  };
}

/** The version documents.active_version_id points to, if it is among the rows. */
export function pickActiveVersion<V extends Pick<VersionRow, "id">>(
  doc: Pick<DocumentRow, "active_version_id">,
  versions: readonly V[],
): V | null {
  if (!doc.active_version_id) return null;
  return versions.find((v) => v.id === doc.active_version_id) ?? null;
}

/**
 * The newest version newer than the active one whose status is uploading, queued, processing or
 * failed. With no active version, every version counts as newer (a first upload).
 */
export function pickPendingVersion<V extends Pick<VersionRow, "version_no" | "status">>(
  versions: readonly V[],
  active: Pick<VersionRow, "version_no"> | null,
): V | null {
  const floor = active?.version_no ?? 0;
  let pending: V | null = null;
  for (const v of versions) {
    if (v.version_no <= floor || !PENDING_STATUSES.includes(v.status)) continue;
    if (!pending || v.version_no > pending.version_no) pending = v;
  }
  return pending;
}

export function toDocumentSummary(
  doc: DocumentRow,
  versions: readonly VersionRow[],
): DocumentSummary {
  const active = pickActiveVersion(doc, versions);
  const pending = pickPendingVersion(versions, active);
  return {
    id: doc.id,
    title: doc.title,
    status: DocumentStatus.parse(doc.status),
    createdAt: isoTimestamp(doc.created_at),
    updatedAt: isoTimestamp(doc.updated_at),
    activeVersion: active ? toVersionSummary(active) : null,
    pendingVersion: pending ? toVersionSummary(pending) : null,
    isSample: doc.is_sample,
  };
}

function toModelRef(provider: string | null, model: string | null): ModelRef | null {
  const parsed = ModelProvider.safeParse(provider);
  if (!parsed.success || !model) return null;
  return { provider: parsed.data, model };
}

const BriefStatus = z.enum(["pending", "ready", "failed", "skipped"]);

/**
 * document_briefs row to the shared Brief. `content` holds the Brief fields by their shared
 * names (summary, keyFacts, suggestedQuestions, flags); entries that do not match the shared
 * schemas are dropped rather than shown. Provider and model become the provenance.
 */
export function toBrief(row: BriefRow | null): Brief | null {
  if (!row) return null;
  const content =
    row.content && typeof row.content === "object" && !Array.isArray(row.content)
      ? (row.content as Record<string, unknown>)
      : {};
  return {
    status: BriefStatus.parse(row.status),
    summary: validItems(CitedStatement, content.summary),
    keyFacts: validItems(CitedStatement, content.keyFacts),
    suggestedQuestions: validItems(z.string().min(1), content.suggestedQuestions),
    flags: validItems(BriefFlag, content.flags),
    provenance: toModelRef(row.provider, row.model),
  };
}

/** The document with every version, newest first, and the active version's brief. */
export function toDocumentDetail(
  doc: DocumentRow,
  versions: readonly VersionRow[],
  brief: BriefRow | null,
): DocumentDetail {
  const newestFirst = [...versions].sort((a, b) => b.version_no - a.version_no);
  return {
    ...toDocumentSummary(doc, newestFirst),
    versions: newestFirst.map(toVersionSummary),
    brief: toBrief(brief),
  };
}
