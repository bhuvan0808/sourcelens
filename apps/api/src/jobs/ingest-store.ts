// Database and storage calls of the ingest job, with the secret key (a job module, CLAUDE.md
// invariant 3). Every statement filters by the job's owner_id; version writes also require an
// in-flight status, so a version that failed, was superseded or purged is never revived.
import type { Coverage, IngestProgress } from "@sourcelens/shared";
import { adminClient } from "../db/clients.js";
import type { Json } from "../db/types.js";
import type { ChunkDraft, PageSummary, ParsedPage } from "../ingest/index.js";
import { MIN_TEXT_CHARS } from "../ingest/index.js";
import { JobError } from "./types.js";

const BUCKET = "documents";
const IN_FLIGHT = ["queued", "processing"];
const PAGE_BATCH = 100;
const CHUNK_BATCH = 200;

export interface IngestTarget {
  versionId: string;
  documentId: string;
  versionNo: number;
  status: string;
  objectPath: string;
  embeddingModel: string | null;
  pageCount: number | null;
  coverage: Coverage | null;
  title: string;
  documentStatus: string;
  isSample: boolean;
  isGuest: boolean;
}

/** The version, its document and the owner's plan, or null when any of them is gone. */
export async function loadIngestTarget(
  ownerId: string,
  versionId: string,
): Promise<IngestTarget | null> {
  const db = adminClient();
  const { data: version, error } = await db
    .from("document_versions")
    .select(
      "id, document_id, version_no, status, object_path, embedding_model, page_count, coverage",
    )
    .eq("owner_id", ownerId)
    .eq("id", versionId)
    .maybeSingle();
  if (error) throw error;
  if (!version) return null;
  const { data: document, error: docError } = await db
    .from("documents")
    .select("id, title, status, is_sample")
    .eq("owner_id", ownerId)
    .eq("id", version.document_id)
    .maybeSingle();
  if (docError) throw docError;
  if (!document) return null;
  const { data: profile, error: profileError } = await db
    .from("profiles")
    .select("is_guest")
    .eq("id", ownerId)
    .maybeSingle();
  if (profileError) throw profileError;
  if (!profile) return null;
  return {
    versionId: version.id,
    documentId: version.document_id,
    versionNo: version.version_no,
    status: version.status,
    objectPath: version.object_path,
    embeddingModel: version.embedding_model,
    pageCount: version.page_count,
    coverage: version.coverage as Coverage | null,
    title: document.title,
    documentStatus: document.status,
    isSample: document.is_sample,
    isGuest: profile.is_guest,
  };
}

/** The version's PDF bytes. The path must sit in the owner's folder. */
export async function downloadPdf(ownerId: string, path: string): Promise<Uint8Array> {
  if (!path.startsWith(`${ownerId}/`) || path.split("/").includes("..")) {
    throw new Error("Storage path outside the owner's folder.");
  }
  const { data, error } = await adminClient().storage.from(BUCKET).download(path);
  if (error) {
    // Storage reports a missing key as NoSuchKey (HTTP 400 carrying statusCode 404) or a bare 404.
    const e = error as { code?: unknown; status?: unknown; statusCode?: unknown };
    if (e.code === "NoSuchKey" || e.status === 404 || String(e.statusCode) === "404") {
      throw new JobError("file_missing", true);
    }
    throw error;
  }
  return new Uint8Array(await data.arrayBuffer());
}

export interface VersionFields {
  status?: "processing";
  page_count?: number;
  parser_version?: string;
  embedding_model?: string;
  progress?: IngestProgress | null;
  coverage?: Coverage;
}

/** Updates an in-flight version. Returns false when it is no longer queued or processing. */
export async function updateVersion(
  ownerId: string,
  versionId: string,
  fields: VersionFields,
): Promise<boolean> {
  const { data, error } = await adminClient()
    .from("document_versions")
    .update({
      ...fields,
      progress: fields.progress as Json | undefined,
      coverage: fields.coverage as Json | undefined,
    })
    .eq("owner_id", ownerId)
    .eq("id", versionId)
    .in("status", IN_FLIGHT)
    .select("id");
  if (error) throw error;
  return (data ?? []).length > 0;
}

/** Marks an in-flight version failed with a machine-readable code (and the coverage, if known). */
export async function markIngestFailed(
  ownerId: string,
  versionId: string,
  code: string,
  coverage?: Coverage,
): Promise<void> {
  const { error } = await adminClient()
    .from("document_versions")
    .update({
      status: "failed",
      error_code: code,
      progress: null,
      ...(coverage ? { coverage: coverage as Json } : {}),
    })
    .eq("owner_id", ownerId)
    .eq("id", versionId)
    .in("status", IN_FLIGHT);
  if (error) throw error;
}

/** A first guess at a page's kind until the chunk step classifies it with tables known. */
function provisionalKind(page: ParsedPage): "text" | "scanned" | "empty" {
  if (page.charCount >= MIN_TEXT_CHARS) return "text";
  return page.hasImage === true ? "scanned" : "empty";
}

/** Writes parsed pages with their staging lines (8.2). Idempotent per (version, page). */
export async function writeStagedPages(
  ownerId: string,
  documentId: string,
  versionId: string,
  pages: ParsedPage[],
): Promise<void> {
  for (let i = 0; i < pages.length; i += PAGE_BATCH) {
    const rows = pages.slice(i, i + PAGE_BATCH).map((page) => ({
      version_id: versionId,
      document_id: documentId,
      owner_id: ownerId,
      page_no: page.pageNo,
      width: page.width,
      height: page.height,
      rotation: page.rotation,
      kind: provisionalKind(page),
      char_count: page.charCount,
      lines: page as unknown as Json,
    }));
    const { error } = await adminClient()
      .from("pages")
      .upsert(rows, { onConflict: "version_id,page_no" });
    if (error) throw error;
  }
}

/** Every staged page of the version, in page order. Pages already finished have no lines. */
export async function readStagedPages(ownerId: string, versionId: string): Promise<ParsedPage[]> {
  const pages: ParsedPage[] = [];
  for (let from = 0; ; from += PAGE_BATCH) {
    const { data, error } = await adminClient()
      .from("pages")
      .select("page_no, lines")
      .eq("owner_id", ownerId)
      .eq("version_id", versionId)
      .order("page_no")
      .range(from, from + PAGE_BATCH - 1);
    if (error) throw error;
    for (const row of data ?? []) {
      if (row.lines) pages.push(row.lines as unknown as ParsedPage);
    }
    if ((data ?? []).length < PAGE_BATCH) return pages;
  }
}

/** Replaces the version's passages (idempotent: a retry starts the step again). */
export async function replaceChunks(
  ownerId: string,
  documentId: string,
  versionId: string,
  chunks: ChunkDraft[],
): Promise<void> {
  const db = adminClient();
  const { error } = await db
    .from("chunks")
    .delete()
    .eq("owner_id", ownerId)
    .eq("version_id", versionId);
  if (error) throw error;
  for (let i = 0; i < chunks.length; i += CHUNK_BATCH) {
    const rows = chunks.slice(i, i + CHUNK_BATCH).map((c) => ({
      version_id: versionId,
      document_id: documentId,
      owner_id: ownerId,
      ordinal: c.ordinal,
      page_no: c.pageNo,
      page_end: c.pageEnd,
      kind: c.kind,
      heading_path: c.headingPath,
      content: c.content,
      context: c.context,
      layout: c.layout as unknown as NonNullable<Json>,
      token_count: c.tokenCount,
      table_confidence: c.tableConfidence,
    }));
    const { error: insertError } = await db.from("chunks").insert(rows);
    if (insertError) throw insertError;
  }
}

/**
 * Final page rows from the analysis. The staging lines stay until publish (clearStagedLines), so
 * a chunk step interrupted after this call can run again from the same lines.
 */
export async function finishPages(
  ownerId: string,
  documentId: string,
  versionId: string,
  pages: PageSummary[],
): Promise<void> {
  for (let i = 0; i < pages.length; i += PAGE_BATCH) {
    const rows = pages.slice(i, i + PAGE_BATCH).map((p) => ({
      version_id: versionId,
      document_id: documentId,
      owner_id: ownerId,
      page_no: p.pageNo,
      width: p.width,
      height: p.height,
      rotation: p.rotation,
      kind: p.kind,
      char_count: p.charCount,
      table_confidence: p.tableConfidence,
    }));
    const { error } = await adminClient()
      .from("pages")
      .upsert(rows, { onConflict: "version_id,page_no" });
    if (error) throw error;
  }
}

/** Drops the staging lines once nothing needs them (just before publish). */
export async function clearStagedLines(ownerId: string, versionId: string): Promise<void> {
  const { error } = await adminClient()
    .from("pages")
    .update({ lines: null })
    .eq("owner_id", ownerId)
    .eq("version_id", versionId)
    .not("lines", "is", null);
  if (error) throw error;
}

export interface ChunkToEmbed {
  id: string;
  ordinal: number;
  context: string;
  content: string;
}

/** Passages without a vector past the embed cursor, by ordinal. */
export async function chunksToEmbed(
  ownerId: string,
  versionId: string,
  afterOrdinal: number,
  limit: number,
): Promise<ChunkToEmbed[]> {
  const { data, error } = await adminClient()
    .from("chunks")
    .select("id, ordinal, context, content")
    .eq("owner_id", ownerId)
    .eq("version_id", versionId)
    .is("embedding", null)
    .gt("ordinal", afterOrdinal)
    .order("ordinal")
    .limit(limit);
  if (error) throw error;
  return data ?? [];
}

/** Writes one batch of vectors (8.5). Returns how many passages were updated. */
export async function setChunkEmbeddings(
  ownerId: string,
  versionId: string,
  items: { id: string; e: Float32Array }[],
): Promise<number> {
  const payload = items.map((item) => ({ id: item.id, e: Array.from(item.e) }));
  const { data, error } = await adminClient().rpc("set_chunk_embeddings", {
    p_owner_id: ownerId,
    p_version_id: versionId,
    p_items: payload as unknown as Json,
  });
  if (error) throw error;
  return data ?? 0;
}

/** consume_usage (8.10). False when the daily limit would be passed. */
export async function consumeUsage(
  ownerId: string,
  metric: "pages_ingested" | "briefs",
  amount: number,
  limit: number,
): Promise<boolean> {
  const { data, error } = await adminClient().rpc("consume_usage", {
    p_owner_id: ownerId,
    p_metric: metric,
    p_amount: amount,
    p_limit: limit,
  });
  if (error) throw error;
  return data !== null && data !== undefined;
}

/** reserve_quota (8.9) for a global pool. Null maxima mean "no limit on that counter". */
export async function reserveQuota(
  scope: string,
  dayKey: string,
  requests: number,
  tokens: number,
  maxRequests: number | null,
  maxTokens: number | null,
): Promise<boolean> {
  const { data, error } = await adminClient().rpc("reserve_quota", {
    p_scope: scope,
    p_day_key: dayKey,
    p_requests: requests,
    p_tokens: tokens,
    // The SQL takes null for "no maximum"; the generated types do not say so.
    p_max_requests: maxRequests as number,
    p_max_tokens: maxTokens as number,
  });
  if (error) throw error;
  return data === true;
}

/** publish_version: one transaction (invariant 13). */
export async function publishVersion(versionId: string): Promise<string> {
  const { data, error } = await adminClient().rpc("publish_version", { p_version_id: versionId });
  if (error) throw error;
  return data;
}

/** Records a brief that will not be written, with the reason (7.5). */
export async function skipBrief(
  ownerId: string,
  documentId: string,
  versionId: string,
  reason: "budget" | "quota",
): Promise<void> {
  const { error } = await adminClient()
    .from("document_briefs")
    .upsert(
      {
        version_id: versionId,
        document_id: documentId,
        owner_id: ownerId,
        status: "skipped",
        content: { reason } as Json,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "version_id" },
    );
  if (error) throw error;
}
