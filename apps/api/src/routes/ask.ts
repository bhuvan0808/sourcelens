// POST /ask (DECISIONS.md 9.1, 10; IMPLEMENTATION.md 8.6). Before the stream opens, the guard
// answers with JSON errors: rate limits, the kill switch, scope, consent and budget, then the daily
// question quota and the paid allowance (counted last, so a refused ask uses up no question). Then
// Server-Sent Events: step events with real counts, exactly one terminal event (answer, abstain or
// error) and `done`. Nothing unverified is ever sent (invariant 6).
import { randomUUID } from "node:crypto";
import { AskRequest, ServerEvent } from "@sourcelens/shared";
import { Router } from "express";
import { admitQuestion, assertAskingOn } from "../answer/admission.js";
import { MAX_MODEL_CALLS, runSignal } from "../answer/bounds.js";
import { runAnswer } from "../answer/graph.js";
import type { AnswerDeps, StepEmit } from "../answer/types.js";
import { answerRepo, evidencePort, resolveScope } from "../answer/wiring.js";
import { embedTexts } from "../embed/client.js";
import { auth } from "../http/auth.js";
import { callerCountry } from "../http/country.js";
import { askGlobalRateLimit, askUserRateLimit } from "../http/rate-limit.js";
import { openSse } from "../http/sse.js";
import { parseWith } from "../http/validate.js";
import { notFound } from "../lib/errors.js";
import { log } from "../lib/log.js";
import type { PaidModeDecision } from "../llm/budget-math.js";
import { llmConfig } from "../llm/config.js";
import { getChain, runDeadline } from "../llm/index.js";
import type { ProviderChain } from "../llm/types.js";
import { ownsConversation, recentTurns } from "../repo/ask.js";

export const askRouter: Router = Router();

let chainOverride: ProviderChain | undefined;
let deadlineOverrideMs: number | undefined;

/** Test hook: a shorter run deadline (never longer than ANSWER_DEADLINE_MS). */
export function setAskDeadlineForTests(ms: number | undefined): void {
  deadlineOverrideMs = ms;
}

let paidOverride: PaidModeDecision | undefined;

/** Test hook: the budget decision /ask sees (AI_MOCK always reports full paid mode). */
export function setAskPaidModeForTests(decision: PaidModeDecision | undefined): void {
  paidOverride = decision;
}

/** Test hook: the chain /ask uses. */
export function setAskChainForTests(chain: ProviderChain | undefined): void {
  chainOverride = chain;
}

function answerChain(): ProviderChain {
  return chainOverride ?? getChain();
}

askRouter.post("/ask", askUserRateLimit, askGlobalRateLimit, async (req, res) => {
  const caller = auth(res);
  const body = parseWith(AskRequest, req.body);
  const cfg = llmConfig();

  const switches = await assertAskingOn();
  if (body.conversationId && !(await ownsConversation(caller.db, body.conversationId))) {
    throw notFound();
  }
  const scope = await resolveScope(caller.db, body.documentIds ?? null);
  if (scope.kind === "not_found") throw notFound();
  const chain = answerChain();

  // Consent, budget, the daily question and the paid allowance (answer/admission.ts), decided
  // before the stream opens; a refused ask uses up no question.
  const docs = scope.docs;
  const elig = await admitQuestion({
    caller,
    docs,
    country: callerCountry(req),
    switches,
    paidOverride,
    refusedEvent: "ask_refused",
  });

  const history =
    body.conversationId && !elig.samplesException
      ? await recentTurns(caller.db, body.conversationId)
      : [];

  // ---------- Stream ----------
  const sse = openSse(res);
  const startedAt = Date.now();
  const runId = randomUUID();
  const messageId = randomUUID();
  const conversationId = body.conversationId ?? randomUUID();
  const deadlineAt = runDeadline(startedAt, deadlineOverrideMs ?? cfg.answerDeadlineMs);
  const run = runSignal(sse.signal, deadlineAt, startedAt);
  const documentIds = docs.map((d) => d.documentId);

  sse.send({ type: "run.started", runId, conversationId, scope: { documentIds } });
  const emit = (s: StepEmit) => sse.send({ type: "step", ...s });

  const deps: AnswerDeps = {
    runId,
    ownerId: caller.userId,
    eligibility: elig,
    signal: run.signal,
    deadlineAt,
    now: Date.now,
    emit,
    chain,
    embed: (texts, kind, signal) => embedTexts(texts, kind, signal),
    repo: answerRepo({
      db: caller.db,
      ownerId: caller.userId,
      conversationId: body.conversationId ?? null,
      newConversationId: conversationId,
      messageId,
      question: body.question,
      documentIds: () => documentIds,
    }),
    evidence: evidencePort,
    nonce: () => randomUUID().replaceAll("-", "").slice(0, 12),
  };

  try {
    const { final, state } = await runAnswer(
      {
        question: body.question,
        conversationId,
        requestedDocumentIds: body.documentIds ?? null,
        history,
        scope: docs,
      },
      deps,
    );
    // Exactly one terminal event. A payload the shared schema rejects would be dropped by the
    // channel, so it is replaced by an honest error instead of leaving the client without one.
    if (ServerEvent.safeParse(final).success) sse.send(final);
    else {
      log.error("ask_terminal_invalid", { runId, type: final.type });
      sse.send({
        type: "error",
        code: "internal",
        message: "Something went wrong. Try again.",
        retryable: true,
      });
    }
    sse.send({
      type: "done",
      timingsMs: { ...(state?.timings ?? {}), total: Date.now() - startedAt },
    });
    log.info("ask_finished", {
      runId,
      outcome: final.type,
      code: final.type === "error" ? final.code : undefined,
      reason: final.type === "abstain" ? final.abstention.reason : undefined,
      calls: state?.calls,
      maxCalls: MAX_MODEL_CALLS,
      rounds: state?.round,
      ms: Date.now() - startedAt,
    });
  } catch (err) {
    if (sse.signal.aborted) {
      log.info("ask_aborted", { runId, ms: Date.now() - startedAt });
    } else {
      log.error("ask_failed", { runId, errorName: err instanceof Error ? err.name : "unknown" });
      sse.send({
        type: "error",
        code: "internal",
        message: "Something went wrong. Try again.",
        retryable: true,
      });
    }
  } finally {
    run.dispose();
    sse.close();
  }
});
