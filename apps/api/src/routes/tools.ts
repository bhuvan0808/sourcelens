// POST /tools/:kind: Summary, Flashcards, Slides, AI Writer and Research (packages/shared
// tools.ts). The guard is /ask's (answer/admission.ts) and answers with JSON errors before any
// stream opens: rate limits, the input rules per tool, the kill switch, the scope as the caller
// (404 for anything not theirs, 409 while a document is still indexing), then consent, budget,
// the daily question and the paid allowance; a tool run counts as one question. Then
// Server-Sent Events of ToolEvent: tool.started, step events with real counts, exactly one of
// tool.result, abstain or error, and done. Nothing unverified is sent (invariant 6); nothing is
// saved. Logs carry ids, counts, codes and timings only (invariant 15).
import { randomUUID } from "node:crypto";
import {
  SINGLE_DOCUMENT_TOOLS,
  TOOL_LIMITS,
  ToolEvent,
  ToolKind,
  ToolRequest,
} from "@sourcelens/shared";
import { Router } from "express";
import { admitQuestion, assertAskingOn } from "../answer/admission.js";
import { runSignal } from "../answer/bounds.js";
import { evidencePort, passageReads } from "../answer/wiring.js";
import { embedTexts } from "../embed/client.js";
import { auth } from "../http/auth.js";
import { callerCountry } from "../http/country.js";
import { askGlobalRateLimit, askUserRateLimit } from "../http/rate-limit.js";
import { openEventStream } from "../http/sse.js";
import { parseWith } from "../http/validate.js";
import { HttpError, notFound } from "../lib/errors.js";
import { log } from "../lib/log.js";
import type { PaidModeDecision } from "../llm/budget-math.js";
import { llmConfig } from "../llm/config.js";
import { getChain, runDeadline } from "../llm/index.js";
import type { ProviderChain } from "../llm/types.js";
import { withToolMock } from "../tools/mock.js";
import { documentPassages } from "../tools/passages.js";
import { runTool, TOOL_MAX_CALLS, toolError } from "../tools/run.js";
import { resolveToolScope } from "../tools/scope.js";
import type { ToolDeps, ToolRepo } from "../tools/types.js";

export const toolsRouter: Router = Router();

let chainOverride: ProviderChain | undefined;
let deadlineOverrideMs: number | undefined;
let paidOverride: PaidModeDecision | undefined;

/** Test hook: the chain the tools use. */
export function setToolsChainForTests(chain: ProviderChain | undefined): void {
  chainOverride = chain;
}

/** Test hook: a shorter run deadline. */
export function setToolsDeadlineForTests(ms: number | undefined): void {
  deadlineOverrideMs = ms;
}

/** Test hook: the budget decision the guard sees (AI_MOCK always reports full paid mode). */
export function setToolsPaidModeForTests(decision: PaidModeDecision | undefined): void {
  paidOverride = decision;
}

/** The chain: AI_MOCK=1 wraps the mock chain so tool writer calls get tool-shaped outputs. */
function toolChain(): ProviderChain {
  if (chainOverride) return chainOverride;
  const cfg = llmConfig();
  return cfg.aiMock ? withToolMock(getChain(), cfg.mockHooks) : getChain();
}

const invalid = (message: string) => new HttpError("invalid_input", message);

toolsRouter.post("/tools/:kind", askUserRateLimit, askGlobalRateLimit, async (req, res) => {
  const caller = auth(res);
  const kindParse = ToolKind.safeParse(req.params.kind);
  if (!kindParse.success) throw notFound();
  const kind = kindParse.data;
  const body = parseWith(ToolRequest, req.body ?? {});
  const single = SINGLE_DOCUMENT_TOOLS.includes(kind);

  // ---------- Input rules per tool (400) ----------
  if (single && body.documentIds?.length !== 1) {
    throw invalid("Choose exactly one document for this tool.");
  }
  if (!single && !body.instruction) throw invalid("Say what you want written.");
  let count: number | null = null;
  if (kind === "flashcards" || kind === "slides") {
    const limits = TOOL_LIMITS[kind];
    count = body.count ?? limits.default;
    if (count < limits.min || count > limits.max) {
      throw invalid(`Choose between ${limits.min} and ${limits.max}.`);
    }
  }

  // ---------- Guard (JSON errors; nothing is counted until admission) ----------
  const switches = await assertAskingOn();
  const scope = await resolveToolScope(caller.db, body.documentIds);
  if (scope.kind === "not_found") throw notFound();
  if (scope.kind === "not_ready") {
    // Still indexing, or its first version failed: either way there is nothing to read yet.
    throw new HttpError("conflict", "This document is not ready yet.", { retryable: true });
  }
  if (scope.kind === "empty") throw new HttpError("conflict", "Add a document first.");
  const docs = scope.docs;
  const elig = await admitQuestion({
    caller,
    docs,
    country: callerCountry(req),
    switches,
    paidOverride,
    refusedEvent: "tool_refused",
  });
  const chain = toolChain();
  const cfg = llmConfig();

  // ---------- Stream ----------
  const sse = openEventStream(res, ToolEvent);
  const startedAt = Date.now();
  const runId = randomUUID();
  const deadlineAt = runDeadline(startedAt, deadlineOverrideMs ?? cfg.answerDeadlineMs);
  const run = runSignal(sse.signal, deadlineAt, startedAt);
  const documentIds = docs.map((d) => d.documentId);
  sse.send({ type: "tool.started", runId, kind, scope: { documentIds } });

  const reads = passageReads(caller.db);
  const repo: ToolRepo = {
    documentPassages: (doc) => documentPassages(caller.db, doc),
    search: reads.search,
    recheck: reads.recheck,
    loadPassages: reads.loadPassages,
  };
  const deps: ToolDeps = {
    runId,
    eligibility: elig,
    signal: run.signal,
    deadlineAt,
    now: Date.now,
    emit: (step) => sse.send({ type: "step", ...step }),
    chain,
    chainMaxCalls: cfg.maxModelCalls,
    embed: (texts, k, signal) => embedTexts(texts, k, signal),
    repo,
    rects: evidencePort.rects,
  };

  let timings: Record<string, number> = {};
  try {
    const { final, stats } = await runTool(
      { kind, instruction: single ? null : (body.instruction ?? null), count, scope: docs },
      deps,
    );
    timings = stats.timings;
    // Exactly one terminal event. A payload the shared schema rejects would be dropped by the
    // channel, so it is replaced by an honest error instead of leaving the client without one.
    if (ToolEvent.safeParse(final).success) sse.send(final);
    else {
      log.error("tool_terminal_invalid", { runId, kind, type: final.type });
      sse.send(toolError("internal"));
    }
    log.info("tool_finished", {
      runId,
      kind,
      outcome: final.type,
      code: final.type === "error" ? final.code : undefined,
      reason: final.type === "abstain" ? final.abstention.reason : undefined,
      documents: documentIds.length,
      passages: stats.passages,
      drafted: stats.drafted,
      kept: stats.kept,
      removed: stats.removed,
      calls: stats.calls,
      maxCalls: TOOL_MAX_CALLS,
      judgeCalls: stats.judgeCalls,
      ms: Date.now() - startedAt,
    });
  } catch (err) {
    if (sse.signal.aborted) {
      log.info("tool_aborted", { runId, kind, ms: Date.now() - startedAt });
    } else if (run.signal.aborted) {
      log.info("tool_deadline", { runId, kind, ms: Date.now() - startedAt });
      sse.send(toolError("deadline_exceeded"));
    } else {
      log.error("tool_failed", {
        runId,
        kind,
        errorName: err instanceof Error ? err.name : "unknown",
      });
      sse.send(toolError("internal"));
    }
  } finally {
    sse.send({ type: "done", timingsMs: { ...timings, total: Date.now() - startedAt } });
    run.dispose();
    sse.close();
  }
});
