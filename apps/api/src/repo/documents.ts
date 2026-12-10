// Documents: reads through the caller's client (row-level security hides other owners' documents
// and documents being deleted), writes through the secret key with an owner_id filter on every
// statement (CLAUDE.md invariants 2 and 3). Also: titles, the upload rate limit and the sample
// manifest.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { DocumentDetail, DocumentSummary, SourceKind } from "@sourcelens/shared";
import { z } from "zod";
import { adminClient, type Db } from "../db/clients.js";
import {
  BRIEF_COLUMNS,
  type BriefRow,
  DOCUMENT_COLUMNS,
  type DocumentRow,
  type StoredVersionRow,
  toDocumentDetail,
  toDocumentSummary,
  type VersionRow,
} from "./document-dto.js";
import { insertVersion, listVersionsOf } from "./versions.js";

// ---------- Reads (request-scoped client) ----------

/** The caller's active documents, newest first, each with its active and pending versions. */
export async function listDocuments(db: Db): Promise<DocumentSummary[]> {
  const { data: docs, error } = await db
    .from("documents")
    .select(DOCUMENT_COLUMNS)
    .eq("status", "active")
    .order("created_at", { ascending: false });
  if (error) throw error;
  const versions = await listVersionsOf(
    db,
    docs.map((d) => d.id),
  );
  const byDocument = new Map<string, VersionRow[]>();
  for (const v of versions) {
    const list = byDocument.get(v.document_id);
    if (list) list.push(v);
    else byDocument.set(v.document_id, [v]);
  }
  return docs.map((d) => toDocumentSummary(d, byDocument.get(d.id) ?? []));
}

/** One of the caller's active documents, or null (not theirs, missing or being deleted). */
export async function getDocument(db: Db, documentId: string): Promise<DocumentRow | null> {
  const { data, error } = await db
    .from("documents")
    .select(DOCUMENT_COLUMNS)
    .eq("id", documentId)
    .eq("status", "active")
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function getBrief(db: Db, versionId: string): Promise<BriefRow | null> {
  const { data, error } = await db
    .from("document_briefs")
    .select(BRIEF_COLUMNS)
    .eq("version_id", versionId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** The document, every version newest first, and the brief of the active version. */
export async function getDocumentDetail(
  db: Db,
  documentId: string,
): Promise<DocumentDetail | null> {
  const doc = await getDocument(db, documentId);
  if (!doc) return null;
  const [versions, brief] = await Promise.all([
    listVersionsOf(db, [documentId]),
    doc.active_version_id ? getBrief(db, doc.active_version_id) : null,
  ]);
  return toDocumentDetail(doc, versions, brief);
}

/** The caller's active built-in sample documents (id and title). */
export async function listSampleDocuments(db: Db): Promise<{ id: string; title: string }[]> {
  const { data, error } = await db
    .from("documents")
    .select("id, title")
    .eq("is_sample", true)
    .eq("status", "active")
    .order("created_at", { ascending: true });
  if (error) throw error;
  return data;
}

// ---------- Writes (secret key, always filtered by owner_id) ----------

export interface NewDocument {
  ownerId: string;
  title: string;
  isSample: boolean;
  fileName: string;
  byteSize: number;
  /** "uploading" for a browser upload; "queued" for a sample or an import made on the server. */
  status: "uploading" | "queued";
  /** Where the PDF came from (default "pdf", an uploaded PDF). */
  sourceKind?: SourceKind;
  /** The public address of a web page or video the PDF was made from. */
  sourceUrl?: string | null;
  /** SHA-256 of the file, when the server already holds its bytes. */
  sha256?: string | null;
}

/**
 * Creates a document and its version 1. The two inserts are separate statements, so a failed
 * version insert removes the document again.
 */
export async function createDocumentWithVersion(
  input: NewDocument,
): Promise<{ documentId: string; version: StoredVersionRow }> {
  const documentId = randomUUID();
  const { error } = await adminClient()
    .from("documents")
    .insert({
      id: documentId,
      owner_id: input.ownerId,
      title: input.title,
      is_sample: input.isSample,
      source_kind: input.sourceKind ?? "pdf",
      source_url: input.sourceUrl ?? null,
    });
  if (error) throw error;
  try {
    const version = await insertVersion({
      ownerId: input.ownerId,
      documentId,
      versionNo: 1,
      fileName: input.fileName,
      byteSize: input.byteSize,
      status: input.status,
      sha256: input.sha256 ?? null,
    });
    if (!version) throw new Error("Version 1 already exists for a new document.");
    return { documentId, version };
  } catch (err) {
    await deleteDocumentRow(input.ownerId, documentId).catch(() => undefined);
    throw err;
  }
}

/**
 * Removes a document row (its versions cascade). Only for undoing a creation that failed half
 * way: deleting a document the user can see goes through startDocumentDeletion.
 */
export async function deleteDocumentRow(ownerId: string, documentId: string): Promise<void> {
  const { error } = await adminClient()
    .from("documents")
    .delete()
    .eq("id", documentId)
    .eq("owner_id", ownerId);
  if (error) throw error;
}

/**
 * Starts deleting a document in one transaction (SQL start_document_deletion): hides it, clears
 * the active pointer, cancels its jobs, writes a pending receipt and enqueues the purge.
 * Idempotent. Returns the receipt id, or null when the owner has no such document.
 */
export async function startDocumentDeletion(
  ownerId: string,
  documentId: string,
): Promise<string | null> {
  const { data, error } = await adminClient().rpc("start_document_deletion", {
    p_document_id: documentId,
    p_owner_id: ownerId,
  });
  if (error) throw error;
  return typeof data === "string" && data.length > 0 ? data : null;
}

/**
 * Moves the brief of one of the owner's versions from skipped or failed back to pending, clearing
 * the old content. Conditional, so two concurrent requests re-enqueue it once. Returns false when
 * there is no such brief or it is not skipped or failed.
 */
export async function reopenBrief(ownerId: string, versionId: string): Promise<boolean> {
  const { data, error } = await adminClient()
    .from("document_briefs")
    .update({ status: "pending", content: null, provider: null, model: null })
    .eq("owner_id", ownerId)
    .eq("version_id", versionId)
    .in("status", ["skipped", "failed"])
    .select("version_id");
  if (error) throw error;
  return (data ?? []).length > 0;
}

/** Upload creations allowed per user in one window (DECISIONS.md 10: `upload:u:{uid}`, 10 per 3,600 s). */
export const UPLOAD_RATE_LIMIT = 10;
export const UPLOAD_RATE_WINDOW_SECONDS = 3600;

/** The rate_limits bucket that counts the owner's upload creations. */
export function uploadRateBucket(ownerId: string): string {
  return `upload:u:${ownerId}`;
}

/** Counts one upload creation for the owner (fixed one-hour window shared by every instance). */
export async function consumeUploadRateLimit(
  ownerId: string,
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const { data, error } = await adminClient().rpc("consume_rate_limit", {
    p_bucket: uploadRateBucket(ownerId),
    p_limit: UPLOAD_RATE_LIMIT,
    p_window_seconds: UPLOAD_RATE_WINDOW_SECONDS,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) throw new Error("consume_rate_limit returned no row.");
  const resetAt = Date.parse(row.reset_at);
  const seconds = Number.isNaN(resetAt)
    ? UPLOAD_RATE_WINDOW_SECONDS
    : Math.ceil((resetAt - Date.now()) / 1000);
  // At least 1 second, at most one window, whatever the difference between the two clocks.
  return {
    allowed: row.allowed,
    retryAfterSeconds: Math.min(UPLOAD_RATE_WINDOW_SECONDS, Math.max(1, seconds)),
  };
}

// ---------- Titles and file names ----------

/** Control characters become spaces and lone surrogates U+FFFD: Postgres refuses both in text. */
function plainText(value: string): string {
  let out = "";
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) out += " ";
    else if (code >= 0xd800 && code <= 0xdfff) out += "�";
    else out += ch;
  }
  return out.replace(/\s+/g, " ").trim();
}

function truncate(value: string, max: number): string {
  const chars = Array.from(value);
  return chars.length <= max ? value : chars.slice(0, max).join("").trim();
}

/** The file name as stored and shown: no folders, no control characters, at most 255 characters. */
export function cleanFileName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? "";
  return truncate(plainText(base), 255) || "document.pdf";
}

/** The request's title, else the file name without ".pdf"; trimmed; at most 200 characters. */
export function deriveTitle(fileName: string, title?: string): string {
  const fromRequest = plainText(title ?? "");
  const fromFile = plainText(cleanFileName(fileName).replace(/\.pdf$/i, ""));
  return truncate(fromRequest || fromFile, 200) || "Untitled document";
}

// ---------- Built-in samples ----------

/** apps/api/samples/: manifest.json and the sample PDFs, from src/repo or dist/repo alike. */
const DEFAULT_SAMPLES_DIR = new URL("../../samples/", import.meta.url);
let samplesDirectory = DEFAULT_SAMPLES_DIR;

/** The folder that holds manifest.json and the sample PDFs. */
export function samplesDir(): URL {
  return samplesDirectory;
}

/** Test hook: read samples from another folder (a file: URL ending in "/"); null restores it. */
export function setSamplesDirForTests(dir: URL | null): void {
  samplesDirectory = dir ?? DEFAULT_SAMPLES_DIR;
}

export const SampleEntry = z.object({
  slug: z.string().trim().min(1).max(100),
  title: z.string().trim().min(1).max(200),
  fileName: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,150}\.pdf$/i),
});
export type SampleEntry = z.infer<typeof SampleEntry>;

const SampleManifest = z
  .array(SampleEntry)
  .min(1)
  .max(20)
  .refine(
    (list) =>
      ["slug", "title", "fileName"].every(
        (key) => new Set(list.map((s) => s[key as keyof SampleEntry])).size === list.length,
      ),
    "Sample slugs, titles and file names must be unique.",
  );

/** The manifest's entries, or null when it is not a valid manifest. */
export function parseSampleManifest(value: unknown): SampleEntry[] | null {
  const parsed = SampleManifest.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Reads apps/api/samples/manifest.json. Null when it is missing or not valid. */
export async function readSampleManifest(): Promise<SampleEntry[] | null> {
  let text: string;
  try {
    text = await readFile(new URL("manifest.json", samplesDir()), "utf8");
  } catch {
    return null;
  }
  try {
    return parseSampleManifest(JSON.parse(text));
  } catch {
    return null;
  }
}
