// Binds the answer graph's ports to the real modules: the caller's RLS client for every read
// (invariant 2), C2's evidence layer, the ingest rectangles and A3's saveAnswer.
import { EMBEDDING_MODEL_ID } from "@sourcelens/shared";
import type { Db } from "../db/clients.js";
import type { Json } from "../db/types.js";
import { decide } from "../evidence/decide.js";
import { applyVerdicts } from "../evidence/judge.js";
import { runLayer1 } from "../evidence/layer1.js";
import { judgeTask, writerTask } from "../evidence/tasks.js";
import type { EvidencePassage } from "../evidence/types.js";
import { rectsForRange } from "../ingest/rects.js";
import type { LayoutEntry } from "../ingest/types.js";
import type { CallContext, ProviderChain } from "../llm/types.js";
import { type SaveAnswerResult, saveAnswer, type TurnResult } from "../repo/answers.js";
import type { AnswerRepo, EvidencePort, Passage, ScopeDoc, ScopeResult } from "./types.js";

// ---------- Evidence ----------

export const evidencePort: EvidencePort = {
  writerTask,
  layer1: (output, units, opts) => {
    const r = runLayer1(output.sentences, units, { strictQuotes: opts.strictQuotes });
    return { kept: r.kept, removed: r.removed };
  },
  async judge(chain: ProviderChain, args, ctx: CallContext) {
    const result = await chain.run(judgeTask("judge", args.question, args.units, args.kept), ctx);
    const applied = applyVerdicts(args.kept, result.value);
    const keptSet = new Set(applied.keptIndexes);
    return {
      result,
      supported: args.kept.map((_, i) => keptSet.has(i)),
      answersQuestion: applied.answersQuestion,
    };
  },
  decide,
  rects: (passage: EvidencePassage, start: number, end: number) =>
    rectsForRange(passage.layout as LayoutEntry[], start, end),
};

// ---------- Repository (RLS) ----------

type Row = {
  chunk_id: string;
  document_id: string;
  version_id: string;
  version_no: number;
  document_title: string;
  ordinal: number;
  page_no: number;
  page_end: number;
  kind: string;
  heading_path: string[];
  content: string;
  context: string;
  layout: Json;
  token_count: number;
  table_confidence: number | null;
  score: number;
};

export function toPassage(row: Row): Passage {
  return {
    chunkId: row.chunk_id,
    documentId: row.document_id,
    versionId: row.version_id,
    versionNo: row.version_no,
    documentTitle: row.document_title,
    kind: row.kind === "table_rows" ? "table_rows" : "prose",
    content: row.content,
    context: row.context,
    headingPath: row.heading_path ?? [],
    pageNo: row.page_no,
    pageEnd: row.page_end,
    ordinal: row.ordinal,
    layout: Array.isArray(row.layout) ? (row.layout as unknown as Passage["layout"]) : [],
    tokenCount: row.token_count,
    tableConfidence: row.table_confidence,
    score: Number(row.score) || 0,
  };
}

/** pgvector text form; PostgREST casts it to halfvec(384). */
export function vectorLiteral(v: Float32Array): string {
  return `[${Array.from(v, (x) => (Number.isFinite(x) ? Number(x.toFixed(6)) : 0)).join(",")}]`;
}

/** Resolves the scope as the caller: their documents that are active and have an active version. */
export async function resolveScope(db: Db, documentIds: string[] | null): Promise<ScopeResult> {
  let query = db
    .from("documents")
    .select("id, title, is_sample, active_version_id")
    .eq("status", "active")
    .not("active_version_id", "is", null);
  const wanted = documentIds && documentIds.length > 0 ? [...new Set(documentIds)] : null;
  if (wanted) query = query.in("id", wanted);
  const { data, error } = await query;
  if (error) throw error;
  const docs: ScopeDoc[] = (data ?? []).flatMap((d) =>
    d.active_version_id
      ? [
          {
            documentId: d.id,
            versionId: d.active_version_id,
            title: d.title,
            isSample: d.is_sample,
          },
        ]
      : [],
  );
  if (wanted && docs.length !== wanted.length) return { kind: "not_found" };
  return { kind: "ok", docs };
}

/**
 * The reads of a run as the caller (RLS, invariant 2): scope, search, the lifecycle recheck and
 * fresh passages. The answer graph and the document tools share them.
 */
export function passageReads(db: Db): Omit<AnswerRepo, "save"> {
  return {
    resolveScope: (ids) => resolveScope(db, ids),

    async search({ embedding, keywords, documentIds, count }) {
      const { data, error } = await db.rpc("match_passages", {
        query_embedding: embedding ? vectorLiteral(embedding) : null,
        keyword_query: keywords,
        doc_ids: documentIds,
        match_count: count,
        p_embedding_model: EMBEDDING_MODEL_ID,
      });
      if (error) throw error;
      return ((data ?? []) as Row[]).map(toPassage);
    },

    async recheck(chunkIds) {
      const out = new Map<string, boolean>();
      if (chunkIds.length === 0) return out;
      const { data, error } = await db.rpc("recheck_sources", { p_chunk_ids: chunkIds });
      if (error) throw error;
      for (const r of data ?? []) out.set(r.chunk_id, r.ok === true);
      return out;
    },

    async loadPassages(chunkIds) {
      if (chunkIds.length === 0) return [];
      const { data: chunks, error } = await db
        .from("chunks")
        .select(
          "id, document_id, version_id, ordinal, page_no, page_end, kind, heading_path, content, context, layout, token_count, table_confidence",
        )
        .in("id", chunkIds);
      if (error) throw error;
      const versionIds = [...new Set((chunks ?? []).map((c) => c.version_id))];
      const documentIds = [...new Set((chunks ?? []).map((c) => c.document_id))];
      if (versionIds.length === 0) return [];
      const [{ data: versions, error: vErr }, { data: docs, error: dErr }] = await Promise.all([
        db.from("document_versions").select("id, version_no").in("id", versionIds),
        db.from("documents").select("id, title").in("id", documentIds),
      ]);
      if (vErr) throw vErr;
      if (dErr) throw dErr;
      const versionNo = new Map((versions ?? []).map((v) => [v.id, v.version_no]));
      const title = new Map((docs ?? []).map((d) => [d.id, d.title]));
      return (chunks ?? []).flatMap((c) => {
        const no = versionNo.get(c.version_id);
        const t = title.get(c.document_id);
        if (no === undefined || t === undefined) return [];
        return [
          toPassage({
            chunk_id: c.id,
            document_id: c.document_id,
            version_id: c.version_id,
            version_no: no,
            document_title: t,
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
        ];
      });
    },
  };
}

export function answerRepo(args: {
  db: Db;
  ownerId: string;
  conversationId: string | null;
  newConversationId: string;
  messageId: string;
  question: string;
  documentIds: () => readonly string[];
}): AnswerRepo {
  return {
    ...passageReads(args.db),

    async save(result: TurnResult, runRecord): Promise<SaveAnswerResult> {
      // `newConversationId` is the id run.started announced for a new conversation.
      return saveAnswer({
        ownerId: args.ownerId,
        conversationId: args.conversationId,
        newConversationId: args.newConversationId,
        messageId: args.messageId,
        question: args.question,
        documentIds: args.documentIds(),
        result,
        runRecord,
      });
    },
  };
}
