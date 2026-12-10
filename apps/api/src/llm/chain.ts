import { waitUntil } from "@vercel/functions";
import { log } from "../lib/log.js";
import { FREE_ANSWERS_PER_DAY } from "./budget-math.js";
import type { Captured, SlotCaller } from "./call.js";
import { classify, unavailableBackoffMs } from "./classify.js";
import type { LlmConfig } from "./config.js";
import {
  buildSlots,
  keyScope,
  modelScope,
  privacyFor,
  quotaLimits,
  writerFamilies,
} from "./models.js";
import type { LlmStore } from "./store.js";
import { nextPacificMidnight, pacificDate, utcDate } from "./time.js";
import {
  type Attempt,
  type BudgetGuard,
  type CallContext,
  ChainExhaustedError,
  type ChainFailure,
  type ChainResult,
  type Classified,
  type Eligibility,
  type ModelUsageRow,
  type Outcome,
  type ProviderChain,
  type Role,
  type SchemaLevel,
  type SlotSpec,
  type StructuredTask,
} from "./types.js";

// The provider chain (docs/DECISIONS.md 3.5, 4.2 to 4.5). Code decides the order; the model has
// no tools and no say in which slot runs next (invariant 8). Every attempt that reached a
// provider writes exactly one model_usage row, without owner or content (8.7).

/** Attempt caps per role (4.4). */
export const ROLE_CAP_MS: Readonly<Record<Role, number>> = {
  planner: 8_000,
  writer: 25_000,
  judge: 20_000,
  brief_writer: 60_000,
  brief_judge: 45_000,
};
/** Skip a slot with less attempt time than this (3.5, 4.4). */
export const MIN_ATTEMPT_MS = 5_000;
/** Groq's per-request ceiling: input plus max output at most 7,500 tokens (3.2). */
const GROQ_REQUEST_TOKENS = 7_500;
const LEVEL_CACHE_MS = 3_600_000;

export interface ChainDeps {
  cfg: LlmConfig;
  store: LlmStore;
  budget: BudgetGuard;
  call: SlotCaller;
  now?: () => number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true },
    );
  });
}

function hasKey(slot: SlotSpec, cfg: LlmConfig): boolean {
  switch (slot.provider) {
    case "openrouter":
      return cfg.openrouterKey !== undefined;
    case "openrouter_free":
      return cfg.openrouterFreeKey !== undefined && slot.model.endsWith(":free");
    case "gemini":
      return cfg.geminiKey !== undefined && cfg.geminiFreeEnabled;
    case "groq":
      return cfg.groqKey !== undefined;
  }
}

/** 3.5 fallback order, by slot ID patterns, before keys and circuits are considered. */
export function orderFor(role: Role, e: Eligibility, all: readonly SlotSpec[]): SlotSpec[] {
  const byId = (id: string) => all.filter((s) => s.id === id);
  const byPrefix = (p: string) => all.filter((s) => s.id.startsWith(p));
  const paidOn = e.paidMode !== "off";
  const out: SlotSpec[] = [];
  switch (role) {
    case "planner":
      if (paidOn) out.push(...byId("or-planner"));
      if (e.freeAllowed) out.push(...byId("groq-planner"));
      break;
    case "writer":
      if (paidOn) out.push(...byId("or-writer"), ...byPrefix("or-writer-fb"));
      if (e.freeAllowed) {
        if (e.geminiAllowed) out.push(...byId("gemini-a"), ...byId("gemini-b"));
        out.push(...byId("or-free"), ...byId("groq-writer"));
      }
      break;
    case "judge":
    case "brief_judge":
      if (e.paidMode === "full") {
        out.push(...byId("or-judge"), ...byPrefix("or-judge-fb"), ...byId("or-judge-economy"));
      } else if (e.paidMode === "economy") {
        out.push(...byId("or-judge-economy"), ...byPrefix("or-judge-fb"));
      }
      if (role === "judge" && e.freeAllowed) {
        out.push(...byId("groq-judge"), ...byId("groq-judge-alt"), ...byId("or-free"));
        if (e.geminiAllowed) out.push(...byId("gemini-b"));
      }
      break;
    case "brief_writer":
      if (e.paidMode === "full") out.push(...byId("or-brief"));
      break;
  }
  const excluded = new Set(e.excludeFamilies);
  return out.filter((s) => s.roles.includes(role) && !excluded.has(s.family));
}

/** The chain's failure reason when no slot produced a value. */
function failureReason(
  role: Role,
  e: Eligibility,
  attempts: Attempt[],
  noSlots: boolean,
): ChainFailure {
  if (role === "judge" || role === "brief_judge") {
    if (noSlots) return "no_independent_judge";
  }
  if (noSlots && e.paidMode === "off" && !e.freeAllowed) return "consent_required";
  if (attempts.some((a) => a.outcome === "deadline")) return "deadline";
  if (attempts.length > 0 && attempts.every((a) => a.outcome === "budget_exhausted")) {
    return "budget_reached";
  }
  if (noSlots) return e.paidMode === "off" ? "budget_reached" : "provider_unavailable";
  return "provider_unavailable";
}

export function createChain(deps: ChainDeps): ProviderChain & {
  allSlots: SlotSpec[];
} {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? defaultSleep;
  const allSlots = buildSlots(deps.cfg);
  const levelCache = new Map<string, { level: SchemaLevel; until: number }>();

  function slotsFor(role: Role, e: Eligibility): SlotSpec[] {
    return orderFor(role, e, allSlots).filter((s) => hasKey(s, deps.cfg));
  }

  async function record(row: ModelUsageRow, aborted: boolean): Promise<void> {
    const write = deps.budget.record(row).catch((err: unknown) => {
      log.error("llm.usage_write_failed", {
        slot: row.slot,
        error: err instanceof Error && /^db:[\w:]+$/.test(err.message) ? err.message : "unknown",
      });
    });
    if (aborted) {
      // The client went away; keep the function alive until the row is written (4.4).
      waitUntil(write);
      return;
    }
    await write;
  }

  async function openCircuit(slot: SlotSpec, c: Classified): Promise<void> {
    if (c.scope === "none" || !c.openUntil) return;
    const scope = c.scope === "key" ? keyScope(slot) : modelScope(slot);
    if (!scope) return;
    let until = c.openUntil;
    if (c.outcome === "unavailable") {
      const failures = (await deps.store.failures(scope).catch(() => 0)) + 1;
      until = new Date(now() + unavailableBackoffMs(failures));
    }
    await deps.store.open(scope, c.outcome, until).catch(() => undefined);
  }

  async function run<T, C>(
    task: StructuredTask<T, C>,
    ctx: CallContext,
  ): Promise<ChainResult<T, C>> {
    const role = task.role;
    const e = ctx.eligibility;
    const attempts: Attempt[] = [];
    const slots = slotsFor(role, e);
    let calls = ctx.callsSoFar ?? 0;
    let freeAnswer: boolean | undefined;
    let firstTried = false;

    const fail = (reason: ChainFailure): never => {
      throw new ChainExhaustedError(role, reason, attempts);
    };

    for (const slot of slots) {
      if (ctx.signal.aborted) fail("aborted");
      if (calls >= deps.cfg.maxModelCalls) break;
      const key = keyScope(slot);
      if (key && (await deps.store.isOpen(key))) continue;
      if (await deps.store.isOpen(modelScope(slot))) continue;

      if (slot.tier === "free" && role === "writer" && freeAnswer === undefined) {
        const limit = e.isGuest ? FREE_ANSWERS_PER_DAY.guest : FREE_ANSWERS_PER_DAY.user;
        freeAnswer = ctx.consumeFreeAnswer
          ? await ctx.consumeFreeAnswer()
          : await deps.store.consumeFreeAnswer(e.ownerId, limit);
      }
      if (slot.tier === "free" && role === "writer" && freeAnswer === false) continue;

      let level: SchemaLevel = 0;
      const cached = levelCache.get(slot.id);
      if (cached && cached.until > now()) level = cached.level;
      let shrink = false;
      let waits = 0;
      let shrinkRetried = false;
      let levelRetried = false;

      // Same-slot retry loop (4.4).
      for (;;) {
        if (ctx.signal.aborted) fail("aborted");
        if (calls >= deps.cfg.maxModelCalls) break;
        const cap = ROLE_CAP_MS[role];
        const budgetMs = ctx.deadlineAt - now() - ctx.reserveAfterMs;
        const attemptMs = Math.min(cap, budgetMs);
        if (attemptMs < MIN_ATTEMPT_MS) {
          // No slot can get 5 s any more: every later one would be skipped too.
          attempts.push({ slotId: slot.id, outcome: "deadline", latencyMs: 0 });
          fail("deadline");
        }
        const built = task.build(slot, level, shrink);
        if (!built) break; // cannot fit this slot
        const maxOut = slot.maxOutputTokens[role] ?? 0;
        if (built.inputTokensEstimate > slot.maxInputTokens) {
          if (!shrink) {
            shrink = true;
            continue;
          }
          break;
        }
        if (slot.provider === "groq" && built.inputTokensEstimate + maxOut > GROQ_REQUEST_TOKENS) {
          if (!shrink) {
            shrink = true;
            continue;
          }
          break;
        }
        if (!(await deps.budget.canAfford(slot, built.inputTokensEstimate, maxOut))) {
          attempts.push({ slotId: slot.id, outcome: "budget_exhausted", latencyMs: 0 });
          break;
        }
        if (slot.quotaScope) {
          const lim = quotaLimits(slot.quotaScope, deps.cfg);
          const day =
            slot.provider === "gemini" ? pacificDate(new Date(now())) : utcDate(new Date(now()));
          const tokens = slot.provider === "groq" ? built.inputTokensEstimate + maxOut : 0;
          const ok = await deps.store.reserveWithLimits(
            slot.quotaScope,
            day,
            1,
            tokens,
            lim.maxRequests,
            lim.maxTokens,
          );
          if (!ok) {
            attempts.push({ slotId: slot.id, outcome: "quota_exhausted", latencyMs: 0 });
            break;
          }
        }

        if (firstTried && waits === 0 && !shrinkRetried && !levelRetried) ctx.onFallback?.(slot);
        firstTried = true;
        calls++;
        const timeout = AbortSignal.timeout(attemptMs);
        const signal = AbortSignal.any([ctx.signal, timeout]);
        let captured: Captured | undefined;
        const started = now();
        let outcome: Outcome = "ok";
        let classified: Classified | undefined;
        let value: T | undefined;
        let modelReported = slot.model;
        let upstream: string | null = null;
        try {
          const res = await deps.call(slot, role, built as never, signal, (c) => {
            captured = c;
          });
          captured = res;
          modelReported = res.modelReported;
          upstream = res.upstream;
          value = task.parse(res.output, built);
        } catch (err) {
          classified = classify(err, slot, {
            now: new Date(now()),
            runAborted: ctx.signal.aborted,
            attemptTimedOut: timeout.aborted && !ctx.signal.aborted,
            attemptClipped: attemptMs < cap,
            finishReason: captured?.finishReason,
          });
          outcome = classified.outcome;
          if (captured) {
            modelReported = captured.modelReported;
            upstream = captured.upstream;
          }
        }
        const latencyMs = now() - started;

        // Gemini 429 without details: the second one in a Pacific day means the daily quota (3.4).
        if (
          classified?.bareGemini429 === true &&
          slot.provider === "gemini" &&
          classified.outcome === "wait"
        ) {
          const first = await deps.store
            .reserveWithLimits(
              `gemini429:${slot.model}`,
              pacificDate(new Date(now())),
              1,
              0,
              1,
              null,
            )
            .catch(() => false);
          if (!first) {
            classified = {
              ...classified,
              outcome: "quota_exhausted",
              openUntil: nextPacificMidnight(new Date(now())),
              retryAfterMs: undefined,
            };
            outcome = "quota_exhausted";
          }
        }

        const privacy = privacyFor(slot, upstream, deps.cfg.groqZdrConfirmed);
        const usage = captured?.usage ?? {
          inputTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
          costUsd: 0,
        };
        await record(
          {
            provider: slot.provider,
            slot: slot.id,
            modelRequested: slot.model,
            model: modelReported,
            upstream,
            privacy: captured ? privacy : null,
            role,
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
            reasoningTokens: usage.reasoningTokens,
            costUsd: usage.costUsd,
            latencyMs,
            outcome,
            httpStatus: classified?.httpStatus ?? (classified ? null : 200),
            limitSource: classified?.limitSource ?? null,
            runId: ctx.runId ?? null,
            jobId: ctx.jobId ?? null,
            documentIds: ctx.documentIds,
          },
          ctx.signal.aborted,
        );
        attempts.push({
          slotId: slot.id,
          outcome,
          latencyMs,
          ...(classified?.httpStatus !== undefined ? { httpStatus: classified.httpStatus } : {}),
          ...(classified?.limitSource ? { limitSource: classified.limitSource } : {}),
        });
        log.info("llm.attempt", {
          runId: ctx.runId,
          jobId: ctx.jobId,
          role,
          slot: slot.id,
          outcome,
          status: classified?.httpStatus,
          latencyMs,
          inTokens: usage.inputTokens,
          outTokens: usage.outputTokens,
        });

        if (!classified && value !== undefined) {
          void deps.store.success(modelScope(slot)).catch(() => undefined);
          levelCache.set(slot.id, { level, until: now() + LEVEL_CACHE_MS });
          return {
            value,
            built,
            slot,
            modelReported,
            upstream,
            usage,
            attempts,
            privacy,
            families: writerFamilies(slot, modelReported),
          };
        }
        const c = classified as Classified;
        switch (c.outcome) {
          case "aborted":
            fail("aborted");
            break;
          case "refused":
            fail("refused");
            break;
          case "deadline":
            fail("deadline");
            break;
          case "wait": {
            const ms = c.retryAfterMs ?? Number.POSITIVE_INFINITY;
            const maxWaits = c.scope === "none" ? 2 : 1;
            const timeLeft = ctx.deadlineAt - now() - ctx.reserveAfterMs - ms;
            if (ms <= 5_000 && waits < maxWaits && timeLeft >= MIN_ATTEMPT_MS) {
              waits++;
              ctx.onWait?.(ms);
              await sleep(ms, ctx.signal);
              continue;
            }
            await openCircuit(slot, c);
            break;
          }
          case "too_large":
          case "truncated":
            if (!shrinkRetried) {
              shrinkRetried = true;
              shrink = true;
              continue;
            }
            break;
          case "schema_rejected":
            if (!levelRetried && level < 2) {
              levelRetried = true;
              level = (level + 1) as SchemaLevel;
              continue;
            }
            break;
          default:
            await openCircuit(slot, c);
        }
        break; // next slot
      }
    }
    return fail(failureReason(role, e, attempts, slots.length === 0));
  }

  return { slotsFor, run, allSlots };
}
