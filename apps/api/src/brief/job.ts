// Document Brief job handler (docs/DECISIONS.md 7.5). Loads the version's chunks through the
// admin client (every statement filtered by owner_id, invariant 3), runs the brief, and stores
// it in document_briefs with an honest status. Samples are never briefed here (they are cloned
// with their brief). Logs carry ids, counts and codes only (invariant 15).
import type { Coverage } from "@sourcelens/shared";
import { getEnv } from "../config/env.js";
import { adminClient } from "../db/clients.js";
import type { Json } from "../db/types.js";
import type { EvidencePassage } from "../evidence/index.js";
import { JobError, type JobRow, type SliceContext, type StepResult } from "../jobs/types.js";
import { log } from "../lib/log.js";
import type { PaidMode, ProviderChain } from "../llm/types.js";
import {
  type BriefDeps,
  type BriefResult,
  type ChunkSample,
  runBrief,
  sampleChunks,
} from "./run.js";

/** A brief needs the writer (60 s cap) and the judge (45 s cap): no start with less left. */
export const MIN_BRIEF_MS = 110_000;

/** Seams to the model layer; tests replace them. */
export const briefDeps: { chain: () => Promise<ProviderChain>; paidMode: () => Promise<PaidMode> } =
  {
    async chain() {
      const { getChain } = await import("../llm/index.js");
      return getChain();
    },
    async paidMode() {
      if (getEnv().AI_MOCK) return "full";
      const { budgetGuard } = await import("../llm/budget.js");
      return budgetGuard().paidMode();
    },
  };

interface BriefTarget {
  documentId: string;
  title: string;
  versionNo: number;
  isSample: boolean;
  isGuest: boolean;
  live: boolean;
  coverage: Coverage | null;
}

async function loadTarget(ownerId: string, versionId: string): Promise<BriefTarget | null> {
  const db = adminClient();
  const { data: v, error } = await db
    .from("document_versions")
    .select("id, document_id, version_no, status, coverage")
    .eq("owner_id", ownerId)
    .eq("id", versionId)
    .maybeSingle();
  if (error) throw error;
  if (!v) return null;
  const { data: d, error: dErr } = await db
    .from("documents")
    .select("id, title, status, is_sample, active_version_id")
    .eq("owner_id", ownerId)
    .eq("id", v.document_id)
    .maybeSingle();
  if (dErr) throw dErr;
  if (!d) return null;
  const { data: p, error: pErr } = await db
    .from("profiles")
    .select("is_guest")
    .eq("id", ownerId)
    .maybeSingle();
  if (pErr) throw pErr;
  return {
    documentId: d.id,
    title: d.title,
    versionNo: v.version_no,
    isSample: d.is_sample,
    isGuest: p?.is_guest ?? true,
    live: d.status === "active" && v.status === "ready" && d.active_version_id === v.id,
    coverage: (v.coverage as Coverage | null) ?? null,
  };
}

async function loadPassages(
  ownerId: string,
  versionId: string,
  target: BriefTarget,
): Promise<EvidencePassage[]> {
  const db = adminClient();
  const { data: list, error } = await db
    .from("chunks")
    .select("id, ordinal, heading_path")
    .eq("owner_id", ownerId)
    .eq("version_id", versionId)
    .order("ordinal", { ascending: true });
  if (error) throw error;
  const samples: ChunkSample[] = (list ?? []).map((c) => ({
    id: c.id,
    ordinal: c.ordinal,
    headingPath: c.heading_path ?? [],
  }));
  const ids = sampleChunks(samples);
  if (ids.length === 0) return [];
  const { data: rows, error: rowsErr } = await db
    .from("chunks")
    .select("id, ordinal, kind, content, context, heading_path, page_no, layout, table_confidence")
    .eq("owner_id", ownerId)
    .eq("version_id", versionId)
    .in("id", ids)
    .order("ordinal", { ascending: true });
  if (rowsErr) throw rowsErr;
  return (rows ?? []).map((c) => ({
    chunkId: c.id,
    documentId: target.documentId,
    versionId,
    versionNo: target.versionNo,
    documentTitle: target.title,
    kind: c.kind === "table_rows" ? "table_rows" : "prose",
    content: c.content,
    context: c.context,
    headingPath: c.heading_path ?? [],
    pageNo: c.page_no,
    layout: Array.isArray(c.layout) ? (c.layout as unknown as EvidencePassage["layout"]) : [],
    tableConfidence: c.table_confidence,
  }));
}

/** Whether the document is still active (checked again just before the write). */
async function stillActive(ownerId: string, documentId: string): Promise<boolean> {
  const { data, error } = await adminClient()
    .from("documents")
    .select("status")
    .eq("owner_id", ownerId)
    .eq("id", documentId)
    .maybeSingle();
  if (error) throw error;
  return data?.status === "active";
}

async function saveBrief(
  ownerId: string,
  documentId: string,
  versionId: string,
  result: BriefResult,
): Promise<void> {
  const { error } = await adminClient()
    .from("document_briefs")
    .upsert(
      {
        version_id: versionId,
        document_id: documentId,
        owner_id: ownerId,
        status: result.status,
        content: result.content as unknown as Json,
        provider: result.status === "ready" ? result.writer.provider : null,
        model: result.status === "ready" ? result.writer.model : null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "version_id" },
    );
  if (error) throw error;
}

export async function briefHandler(job: JobRow, ctx: SliceContext): Promise<StepResult> {
  if (!job.owner_id || !job.version_id) throw new JobError("brief_without_version", true);
  const ownerId = job.owner_id;
  const versionId = job.version_id;
  const target = await loadTarget(ownerId, versionId);
  // Gone, replaced, deleting or a sample: nothing to write, quietly.
  if (!target?.live || target.isSample) {
    log.info("brief_not_needed", { jobId: job.id, versionId });
    return "done";
  }
  if (ctx.stopAt - Date.now() < MIN_BRIEF_MS) return "yield";

  const passages = await loadPassages(ownerId, versionId, target);
  const deps: BriefDeps = { chain: await briefDeps.chain(), paidMode: briefDeps.paidMode };
  const started = Date.now();
  const result = await runBrief(
    {
      jobId: job.id,
      ownerId,
      isGuest: target.isGuest,
      documentId: target.documentId,
      passages,
      coverage: target.coverage,
      deadlineAt: ctx.stopAt,
      signal: ctx.signal,
    },
    deps,
  );
  if (!(await stillActive(ownerId, target.documentId))) return "done";
  await saveBrief(ownerId, target.documentId, versionId, result);
  log.info("brief_done", {
    jobId: job.id,
    versionId,
    status: result.status,
    reason: result.status === "ready" ? null : result.content.reason,
    passages: passages.length,
    summary: result.status === "ready" ? result.content.summary.length : 0,
    facts: result.status === "ready" ? result.content.keyFacts.length : 0,
    ms: Date.now() - started,
  });
  return "done";
}
