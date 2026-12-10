// POST /ask (DECISIONS.md 9.1, 10; IMPLEMENTATION.md 8.6). Before the stream opens, the guard
// answers with JSON errors: rate limits, the kill switch, scope, consent and budget, then the daily
// question quota and the paid allowance (counted last, so a refused ask uses up no question). Then
// Server-Sent Events: step events with real counts, exactly one terminal event (answer, abstain or
// error) and `done`. Nothing unverified is ever sent (invariant 6).
import { randomUUID } from "node:crypto";
import { AskRequest, PAUSED_MESSAGES, PAUSED_SUFFIX, ServerEvent } from "@sourcelens/shared";
import { Router } from "express";
import { MAX_MODEL_CALLS, runSignal } from "../answer/bounds.js";
import { runAnswer } from "../answer/graph.js";
import { type GuardRefusal, guardRefusal } from "../answer/policy.js";
import type { AnswerDeps, StepEmit } from "../answer/types.js";
import { answerRepo, evidencePort, resolveScope } from "../answer/wiring.js";
import { embedTexts } from "../embed/client.js";
import { auth } from "../http/auth.js";
import { callerCountry } from "../http/country.js";
import { askGlobalRateLimit, askUserRateLimit } from "../http/rate-limit.js";
import { openSse } from "../http/sse.js";
import { parseWith } from "../http/validate.js";
import { HttpError, notFound } from "../lib/errors.js";
import { log } from "../lib/log.js";
import { anyFreeWriterOpen, budgetGuard } from "../llm/budget.js";
import type { PaidModeDecision } from "../llm/budget-math.js";
import { llmConfig } from "../llm/config.js";
import { eligibility } from "../llm/eligibility.js";
import { getChain, runDeadline } from "../llm/index.js";
import { llmStore } from "../llm/store.js";
import { secondsUntilUtcMidnight, utcDate } from "../llm/time.js";
import type { ProviderChain } from "../llm/types.js";
import { consumeUsage, ownsConversation, readConsent, recentTurns } from "../repo/ask.js";
import { getDailyUsage } from "../repo/profiles.js";
import { planFor } from "../repo/quota.js";

export const askRouter: Router = Router();

/** Guests together get 25 paid questions a day (8.10). */
const GUEST_PAID_POOL = 25;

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

/** 409 and 503 refusals carry pausedReason (9.1, 9.3); Retry-After only for the daily reasons. */
function refusalError(r: GuardRefusal): HttpError {
  return new HttpError(r.code, `${PAUSED_MESSAGES[r.pausedReason]} ${PAUSED_SUFFIX}`, {
    retryable: r.code === "budget_reached",
    pausedReason: r.pausedReason,
    retryAfterSeconds: r.retryAfterMidnight ? secondsUntilUtcMidnight(new Date()) : undefined,
  });
}

askRouter.post("/ask", askUserRateLimit, askGlobalRateLimit, async (req, res) => {
  const caller = auth(res);
  const body = parseWith(AskRequest, req.body);
  const cfg = llmConfig();
  const store = llmStore();

  const switches = await store.killSwitches();
  if (!switches.asking) {
    throw new HttpError(
      "provider_unavailable",
      "Asking is paused. Reading and deleting still work.",
      {
        retryable: true,
      },
    );
  }
  if (body.conversationId && !(await ownsConversation(caller.db, body.conversationId))) {
    throw notFound();
  }
  const scope = await resolveScope(caller.db, body.documentIds ?? null);
  if (scope.kind === "not_found") throw notFound();
  const chain = answerChain();

  // Refusals that do not depend on counting are decided first, so a refused ask never uses up one
  // of the caller's questions: asking disabled, an unknown conversation or scope (above), and consent
  // or budget when paid mode is already off (here).
  const docs = scope.docs;
  const paid = paidOverride ?? (await budgetGuard().paidModeDetail());
  const profile = await readConsent(caller.db, caller.userId);
  const country = callerCountry(req);
  const plan = planFor(caller.isGuest);
  // Read only when paid mode is off for this caller: the free allowance then decides (3.5, 3.7).
  let freeLeft: boolean | undefined;
  const freeQuotaLeft = async () => {
    if (freeLeft === undefined) {
      const used = await getDailyUsage(caller.db, caller.userId, utcDate(new Date()));
      freeLeft = used.freeAnswers < plan.freeAnswersPerDay;
    }
    return freeLeft;
  };
  const decide = async (userQuotaExceeded: boolean) => {
    const elig = eligibility({
      ownerId: caller.userId,
      isGuest: caller.isGuest,
      profile,
      allSamples: docs.length > 0 && docs.every((d) => d.isSample),
      country,
      paid: { mode: paid.mode, pausedReason: paid.pausedReason },
      userQuotaExceeded,
      switches,
      cfg,
    });
    const off = elig.paidMode === "off";
    const refusal = guardRefusal({
      paidMode: elig.paidMode,
      pausedReason: elig.pausedReason,
      freeAllowed: elig.freeAllowed,
      consented: elig.consented,
      // Gemini counts only for a caller who may use it; a caller without consent cannot.
      freeOpen:
        off &&
        switches.free &&
        (await anyFreeWriterOpen(store, cfg, { geminiAllowed: elig.geminiAllowed })),
      freeQuotaLeft: off ? await freeQuotaLeft() : true,
    });
    return { elig, refusal };
  };
  const refuse = (refusal: GuardRefusal): never => {
    log.info("ask_refused", { code: refusal.code, pausedReason: refusal.pausedReason });
    throw refusalError(refusal);
  };

  let decision = await decide(false);
  if (decision.refusal) refuse(decision.refusal);

  if (!(await consumeUsage(caller.userId, "questions", plan.questionsPerDay))) {
    throw new HttpError(
      "quota_exceeded",
      "You have asked today's questions. Asking resumes at 00:00 UTC.",
      {
        retryable: true,
        retryAfterSeconds: secondsUntilUtcMidnight(new Date()),
      },
    );
  }

  // Paid allowance (8.10): consumed once per question whenever paid mode is not off. Only this
  // refusal depends on a counter, so it is the one decided after the question was counted.
  if (paid.mode !== "off") {
    let ok = await consumeUsage(caller.userId, "paid_questions", plan.paidQuestionsPerDay);
    if (ok && caller.isGuest) {
      ok = await store.reserveWithLimits(
        "guest-paid-questions",
        utcDate(new Date()),
        1,
        0,
        GUEST_PAID_POOL,
        null,
      );
    }
    if (!ok) {
      decision = await decide(true);
      if (decision.refusal) refuse(decision.refusal);
    }
  }
  const elig = decision.elig;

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
