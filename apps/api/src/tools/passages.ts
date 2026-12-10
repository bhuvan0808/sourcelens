// Passages for the document tools. Single-document tools (summary, flashcards, slides) read the
// active version's passages in document order, as the caller (RLS, invariant 2), and give the
// writer an even spread that covers the whole document and fits the slot's evidence budget.
// Writer and research search like /ask's retrieve step: one round, the caller's scope only.
import type { Passage, ScopeDoc } from "../answer/types.js";
import { toPassage } from "../answer/wiring.js";
import type { Db } from "../db/clients.js";
import type { EvidencePassage } from "../evidence/types.js";

/** Passages read for a single-document tool: an even spread, before each slot's own budget. */
export const POOL_MAX = 40;
/** Rows per page when listing a version's chunks (PostgREST returns at most 1,000). */
const LIST_PAGE = 1_000;
/** Pages listed at most: 20,000 chunks, far above the 500-page limit. */
const LIST_PAGES_MAX = 20;

/** `k` indexes spread evenly over `n` positions, ascending: the middle of each of k equal parts. */
export function spreadIndexes(n: number, k: number): number[] {
  if (n <= 0 || k <= 0) return [];
  if (k >= n) return Array.from({ length: n }, (_, i) => i);
  const out: number[] = [];
  for (let j = 0; j < k; j++) {
    const i = Math.min(n - 1, Math.floor(((j + 0.5) * n) / k));
    if (out.at(-1) !== i) out.push(i);
  }
  return out;
}

/** Estimated tokens of a passage in a prompt, as evidence/units.ts selectPassages counts them. */
export function passageCost(p: EvidencePassage, charsPerToken = 4): number {
  return Math.ceil((p.content.length + p.context.length + 16) / charsPerToken);
}

/**
 * The largest even spread of `passages` (kept in their order) that fits `budgetTokens`. Every
 * passage when they all fit; otherwise k evenly spaced ones, k as large as the budget allows, so
 * the writer sees the end of the document as well as its start.
 */
export function spreadWithin<P extends EvidencePassage>(
  passages: readonly P[],
  budgetTokens: number,
  charsPerToken = 4,
): P[] {
  const costs = passages.map((p) => passageCost(p, charsPerToken));
  const total = costs.reduce((a, b) => a + b, 0);
  if (total <= budgetTokens) return [...passages];
  const average = total / Math.max(1, passages.length);
  let k = Math.min(passages.length, Math.floor(budgetTokens / Math.max(1, average)) + 2);
  for (; k > 0; k--) {
    const picked = spreadIndexes(passages.length, k);
    const cost = picked.reduce((sum, i) => sum + (costs[i] ?? 0), 0);
    if (cost <= budgetTokens) return picked.map((i) => passages[i] as P);
  }
  return [];
}

interface ChunkMeta {
  id: string;
  ordinal: number;
}

/** Every chunk of a version, ids and ordinals only, in document order (as the caller). */
async function listChunks(db: Db, versionId: string): Promise<ChunkMeta[]> {
  const out: ChunkMeta[] = [];
  for (let page = 0; page < LIST_PAGES_MAX; page++) {
    const from = page * LIST_PAGE;
    const { data, error } = await db
      .from("chunks")
      .select("id, ordinal")
      .eq("version_id", versionId)
      .order("ordinal", { ascending: true })
      .range(from, from + LIST_PAGE - 1);
    if (error) throw error;
    out.push(...(data ?? []));
    if ((data ?? []).length < LIST_PAGE) break;
  }
  return out;
}

/**
 * An even spread of at most POOL_MAX passages of the document's active version, in document
 * order, read through the caller's client. Each writer slot then takes the spread that fits its
 * own evidence budget from this pool (tools/tasks.ts).
 */
export async function documentPassages(db: Db, doc: ScopeDoc): Promise<Passage[]> {
  const chunks = await listChunks(db, doc.versionId);
  const ids = spreadIndexes(chunks.length, POOL_MAX).flatMap((i) => {
    const c = chunks[i];
    return c ? [c.id] : [];
  });
  if (ids.length === 0) return [];
  const [{ data: rows, error }, { data: version, error: vErr }] = await Promise.all([
    db
      .from("chunks")
      .select(
        "id, document_id, version_id, ordinal, page_no, page_end, kind, heading_path, content, context, layout, token_count, table_confidence",
      )
      .eq("version_id", doc.versionId)
      .in("id", ids)
      .order("ordinal", { ascending: true }),
    db.from("document_versions").select("version_no").eq("id", doc.versionId).maybeSingle(),
  ]);
  if (error) throw error;
  if (vErr) throw vErr;
  if (!version) return [];
  return (rows ?? []).map((c) =>
    toPassage({
      chunk_id: c.id,
      document_id: c.document_id,
      version_id: c.version_id,
      version_no: version.version_no,
      document_title: doc.title,
      ordinal: c.ordinal,
      page_no: c.page_no,
      page_end: c.page_end,
      kind: c.kind,
      heading_path: c.heading_path,
      content: c.content,
      context: c.context,
      layout: c.layout,
      token_count: c.token_count,
      table_confidence: c.table_confidence,
      score: 0,
    }),
  );
}

/** Search results merged by chunk, best score first (as /ask's retrieve step). */
export function rankCandidates(rows: readonly Passage[]): Passage[] {
  const merged = new Map<string, Passage>();
  for (const row of rows) {
    const prev = merged.get(row.chunkId);
    if (!prev) merged.set(row.chunkId, row);
    else merged.set(row.chunkId, { ...prev, score: prev.score + row.score });
  }
  return [...merged.values()].sort((a, b) => b.score - a.score);
}

/** Rank order, no duplicate (version, ordinal), within the evidence budget (as /ask's select). */
export function selectEvidence(
  candidates: readonly Passage[],
  budgetTokens: number,
  maxPassages: number,
): Passage[] {
  const out: Passage[] = [];
  const keys = new Set<string>();
  let tokens = 0;
  for (const p of candidates) {
    if (out.length >= maxPassages) break;
    const key = `${p.versionId}:${p.ordinal}`;
    if (keys.has(key)) continue;
    if (tokens + p.tokenCount > budgetTokens) continue;
    keys.add(key);
    out.push(p);
    tokens += p.tokenCount;
  }
  return out;
}

/** Distinct page numbers, ascending, at most 20 (StepCounts.pageNumbers). */
export function pageNumbers(passages: readonly Passage[]): number[] {
  return [...new Set(passages.map((p) => p.pageNo))].sort((a, b) => a - b).slice(0, 20);
}
