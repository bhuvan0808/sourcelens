// Seeds indexed documents straight into the local database and bucket for the lifecycle tests
// (purges and saved answers), without running ingestion. Rows look like what ingest writes.
import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import { adminClient } from "../src/db/clients.js";
import type { JobRow, SliceContext } from "../src/jobs/types.js";
import type { TurnResult } from "../src/repo/answers.js";
import { minimalPdf, type TestUser } from "./helpers.js";

export interface SeededVersion {
  id: string;
  versionNo: number;
  path: string;
  chunkIds: string[];
}

export interface SeededDocument {
  documentId: string;
  versions: SeededVersion[];
}

const EMBEDDING = `[${new Array(384).fill(0.01).join(",")}]`;

/**
 * A document with `versions` versions, each with a stored file, `pages` pages, `chunks` passages
 * (with embeddings and layout) and a brief, published in order: every version but the last ends
 * superseded with a purge_version job queued, as publish_version leaves it.
 */
export async function seedDocument(
  owner: TestUser,
  opts: { versions?: number; pages?: number; chunks?: number; title?: string } = {},
): Promise<SeededDocument> {
  const db = adminClient();
  const documentId = randomUUID();
  const { error } = await db
    .from("documents")
    .insert({ id: documentId, owner_id: owner.id, title: opts.title ?? "Seeded document" });
  if (error) throw error;

  const versions: SeededVersion[] = [];
  for (let v = 1; v <= (opts.versions ?? 1); v++) {
    const id = randomUUID();
    const path = `${owner.id}/${documentId}/${id}.pdf`;
    const bytes = minimalPdf([`Seeded version ${v}.`]);
    const up = await db.storage
      .from("documents")
      .upload(path, bytes, { contentType: "application/pdf" });
    if (up.error) throw up.error;
    const ins = await db.from("document_versions").insert({
      id,
      document_id: documentId,
      owner_id: owner.id,
      version_no: v,
      file_name: "seeded.pdf",
      object_path: path,
      byte_size: bytes.byteLength,
      status: "processing",
    });
    if (ins.error) throw ins.error;

    const pageCount = opts.pages ?? 2;
    const pages = await db.from("pages").insert(
      Array.from({ length: pageCount }, (_, i) => ({
        version_id: id,
        document_id: documentId,
        owner_id: owner.id,
        page_no: i + 1,
        width: 612,
        height: 792,
        kind: "text",
        char_count: 20,
      })),
    );
    if (pages.error) throw pages.error;

    const chunkIds = Array.from({ length: opts.chunks ?? 3 }, () => randomUUID());
    const chunks = await db.from("chunks").insert(
      chunkIds.map((chunkId, i) => ({
        id: chunkId,
        version_id: id,
        document_id: documentId,
        owner_id: owner.id,
        ordinal: i,
        page_no: 1,
        page_end: 1,
        kind: "prose",
        content: `Seeded passage ${i} of version ${v}.`,
        context: "Seeded document > Page 1",
        layout: [{ s: 0, e: 10, p: 1, x: 10, y: 10, w: 50, h: 2 }],
        token_count: 8,
        embedding: EMBEDDING,
      })),
    );
    if (chunks.error) throw chunks.error;

    const brief = await db.from("document_briefs").insert({
      version_id: id,
      document_id: documentId,
      owner_id: owner.id,
      status: "ready",
      content: { summary: [] },
    });
    if (brief.error) throw brief.error;

    const published = await db.rpc("publish_version", { p_version_id: id });
    if (published.error) throw published.error;
    expect(published.data).toBe("published");
    versions.push({ id, versionNo: v, path, chunkIds });
  }
  return { documentId, versions };
}

/** A verified answer citing the given passages of one version (9.3 shape, ids left out). */
export function answerCiting(
  doc: SeededDocument,
  version: SeededVersion,
  chunkIds: string[] = version.chunkIds.slice(0, 1),
): TurnResult {
  return {
    status: "answered",
    answer: {
      segments: [
        {
          text: "A cited statement.",
          citations: chunkIds.map((_, i) => i + 1),
          verdict: "supported",
        },
      ],
      citations: chunkIds.map((chunkId, i) => ({
        n: i + 1,
        documentId: doc.documentId,
        versionId: version.id,
        versionNo: version.versionNo,
        documentTitle: "Seeded document",
        chunkId,
        page: 1,
        quote: "Seeded passage",
        start: 0,
        end: 14,
        matchKind: "exact" as const,
        rects: [{ page: 1, x: 10, y: 10, w: 50, h: 2 }],
      })),
      removedCount: 0,
      notices: [],
      provenance: {
        writer: { provider: "openrouter", model: "test/writer" },
        judge: { provider: "openrouter", model: "test/judge" },
        tier: "primary",
        privacy: "zdr",
      },
    },
  };
}

/** One model_usage row that sent excerpts of these documents to a provider. Returns its id. */
export async function seedModelUsage(
  documentIds: string[],
  provider: "openrouter" | "groq" | "gemini" | "openrouter_free",
  upstream: string | null,
): Promise<number> {
  const { data, error } = await adminClient()
    .from("model_usage")
    .insert({
      provider,
      model: "test/model",
      model_requested: "test/model",
      role: "writer",
      slot: "writer",
      outcome: "ok",
      upstream,
      document_ids: documentIds,
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

/** A slice with plenty of time. */
export function freshCtx(): SliceContext {
  return { stopAt: Date.now() + 240_000, signal: new AbortController().signal };
}

/**
 * A slice whose time runs out after `checks` time checks: the handler sees plenty of time for
 * the first checks, then none, as if the slice reached stopAt mid-way.
 */
export function ctxEndingAfter(checks: number): SliceContext {
  let left = checks;
  const signal = new AbortController().signal;
  return {
    signal,
    get stopAt() {
      left -= 1;
      return left >= 0 ? Date.now() + 240_000 : 0;
    },
  };
}

/** The job row a runner would hand to the handler. */
export async function jobByKey(key: string): Promise<JobRow> {
  const { data, error } = await adminClient()
    .from("jobs")
    .select("*")
    .eq("idempotency_key", key)
    .single();
  if (error) throw error;
  return data as unknown as JobRow;
}

export async function rowCount(
  table:
    | "documents"
    | "document_versions"
    | "pages"
    | "chunks"
    | "document_briefs"
    | "messages"
    | "message_sources"
    | "conversations",
  column: string,
  value: string,
): Promise<number> {
  const { count, error } = await adminClient()
    .from(table)
    .select("*", { count: "exact", head: true })
    .eq(column, value);
  if (error) throw error;
  return count ?? 0;
}

export async function storedFiles(prefix: string): Promise<string[]> {
  const { data, error } = await adminClient()
    .storage.from("documents")
    .list(prefix, { limit: 1000 });
  if (error) throw error;
  return (data ?? []).filter((e) => e.id !== null).map((e) => `${prefix}/${e.name}`);
}
