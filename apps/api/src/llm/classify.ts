import { APICallError, NoObjectGeneratedError, NoOutputGeneratedError } from "ai";
import {
  nextPacificMidnight,
  nextUtcMidnight,
  parseDurationMs,
  parseRetryAfterMs,
} from "./time.js";
import { type Classified, InvalidOutputError, type SlotSpec } from "./types.js";

// Table-driven error classifier (docs/DECISIONS.md 3.4, day-1 results section 4 and 5.8 to 5.12).
// It branches on statuses, structured fields and headers only, never on message text. Each table
// row has a unit test in classify.test.ts.

const MIN = 60_000;

/** What the chain knows about the attempt that the error alone cannot say. */
export interface ClassifyOptions {
  now?: Date;
  /** The run signal (client disconnect) had fired. */
  runAborted?: boolean;
  /** The attempt's own timeout fired; `clipped` when the run deadline had cut it below the cap. */
  attemptTimedOut?: boolean;
  attemptClipped?: boolean;
  /** Finish reason seen in onEnd, when the error itself does not carry one. */
  finishReason?: string;
  /** The app's own daily token counter for this Groq model is at its cap (3.4). */
  groqDailyAtCap?: boolean;
}

/** Facts read from an error. Codes, types, numbers and header values only; never messages. */
export interface ErrorFacts {
  kind: "api" | "no_object" | "no_output" | "invalid" | "abort" | "timeout" | "network" | "other";
  status?: number;
  headers: Record<string, string>;
  limitSource?: string;
  reason?: string;
  errorType?: string;
  googleStatus?: string;
  googleReason?: string;
  quotaIds: string[];
  retryDelayMs?: number;
  hasQuotaFailure: boolean;
  hasRetryInfo: boolean;
  finishReason?: string;
  textNonEmpty: boolean;
}

function rec(v: unknown): Record<string, unknown> | undefined {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;
}

function json(text: string | undefined): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function strField(v: unknown): string | undefined {
  return typeof v === "string" && v.length <= 200 ? v : undefined;
}

function lowerHeaders(h: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h ?? {})) out[k.toLowerCase()] = v;
  return out;
}

function errName(err: unknown): string | undefined {
  return err instanceof Error ? err.name : rec(err) ? strField(rec(err)?.name) : undefined;
}

/** Reads the facts the tables key on. */
export function readFacts(err: unknown, opts: ClassifyOptions = {}): ErrorFacts {
  const base: ErrorFacts = {
    kind: "other",
    headers: {},
    quotaIds: [],
    hasQuotaFailure: false,
    hasRetryInfo: false,
    finishReason: opts.finishReason,
    textNonEmpty: false,
  };
  if (APICallError.isInstance(err)) {
    const body = rec(json(err.responseBody));
    const data = rec(err.data);
    const dataError = rec(data?.error) ?? (data && "message" in data ? data : undefined);
    const bodyError = rec(body?.error) ?? dataError;
    const metadata = rec(bodyError?.metadata);
    let status = err.statusCode;
    // OpenRouter's "200 with an error payload": classify on the inner numeric code (3.4).
    const innerCode = bodyError?.code;
    if ((status === undefined || status === 200) && typeof innerCode === "number") {
      status = innerCode;
    }
    const details = Array.isArray(bodyError?.details) ? bodyError.details.map(rec) : [];
    const quotaFailure = details.find((d) => String(d?.["@type"] ?? "").endsWith("QuotaFailure"));
    const retryInfo = details.find((d) => String(d?.["@type"] ?? "").endsWith("RetryInfo"));
    const errorInfo = details.find((d) => String(d?.["@type"] ?? "").endsWith("ErrorInfo"));
    const violations = Array.isArray(quotaFailure?.violations) ? quotaFailure.violations : [];
    return {
      ...base,
      kind: status === undefined ? "network" : "api",
      status,
      headers: lowerHeaders(err.responseHeaders),
      limitSource: strField(metadata?.limit_source),
      reason: strField(metadata?.reason),
      errorType: strField(dataError?.type) ?? strField(bodyError?.type),
      googleStatus: strField(bodyError?.status),
      googleReason: strField(errorInfo?.reason),
      quotaIds: violations.map((v) => strField(rec(v)?.quotaId)).filter((x) => x !== undefined),
      retryDelayMs: parseDurationMs(strField(retryInfo?.retryDelay)),
      hasQuotaFailure: quotaFailure !== undefined,
      hasRetryInfo: retryInfo !== undefined,
    };
  }
  if (NoObjectGeneratedError.isInstance(err)) {
    return {
      ...base,
      kind: "no_object",
      finishReason: err.finishReason ?? opts.finishReason,
      textNonEmpty: typeof err.text === "string" && err.text.length > 0,
    };
  }
  if (NoOutputGeneratedError.isInstance(err)) return { ...base, kind: "no_output" };
  if (err instanceof InvalidOutputError || errName(err) === "ZodError") {
    return { ...base, kind: "invalid" };
  }
  const name = errName(err);
  if (name === "TimeoutError") return { ...base, kind: "timeout" };
  if (name === "AbortError") return { ...base, kind: "abort" };
  if (err instanceof TypeError) return { ...base, kind: "network" };
  return base;
}

type Row = {
  /** Short name; one unit test per row. */
  name: string;
  when: (f: ErrorFacts, slot: SlotSpec, o: ClassifyOptions) => boolean;
  result: (
    f: ErrorFacts,
    slot: SlotSpec,
    now: Date,
  ) => Omit<Classified, "httpStatus" | "limitSource">;
};

const BUDGET_SOURCES = new Set([
  "openrouter_key_limit",
  "openrouter_credits",
  "openrouter_guardrail_budget",
  "openrouter_workspace_budget",
]);

const inMs = (now: Date, ms: number) => new Date(now.getTime() + ms);
const retryAfter = (f: ErrorFacts, now: Date) => parseRetryAfterMs(f.headers["retry-after"], now);
const isOR = (s: SlotSpec) => s.provider === "openrouter" || s.provider === "openrouter_free";
const is4xx = (f: ErrorFacts) => f.status !== undefined && f.status >= 400 && f.status < 500;

/** Run-level rows, checked first for every provider. */
const RUN_ROWS: Row[] = [
  {
    name: "aborted",
    when: (_f, _s, o) => o.runAborted === true,
    result: () => ({ outcome: "aborted", scope: "none" }),
  },
  {
    name: "timeout_clipped",
    when: (f, _s, o) =>
      (o.attemptTimedOut === true || f.kind === "timeout") && o.attemptClipped === true,
    result: () => ({ outcome: "deadline", scope: "none" }),
  },
  {
    name: "timeout_full_cap",
    when: (f, _s, o) => o.attemptTimedOut === true || f.kind === "timeout" || f.kind === "abort",
    result: (_f, _s, now) => ({
      outcome: "unavailable",
      scope: "model",
      openUntil: inMs(now, 30_000),
    }),
  },
];

const OPENROUTER_ROWS: Row[] = [
  {
    name: "or_402_in_flight",
    when: (f) => f.status === 402 && f.limitSource === "openrouter_in_flight_budget",
    result: (f, _s, now) => ({
      outcome: "wait",
      scope: "none",
      retryAfterMs: Math.min(retryAfter(f, now) ?? 1_000, 5_000),
    }),
  },
  {
    name: "or_402_weight",
    when: (f) =>
      f.status === 402 &&
      f.limitSource === "openrouter_credits" &&
      f.reason === "weight_exceeds_budget",
    result: () => ({ outcome: "too_large", scope: "none" }),
  },
  {
    name: "or_budget",
    when: (f) =>
      (f.status === 402 && (f.limitSource === undefined || BUDGET_SOURCES.has(f.limitSource))) ||
      (f.status === 403 && f.limitSource !== undefined && BUDGET_SOURCES.has(f.limitSource)),
    result: (_f, s, now) => ({
      outcome: "budget_exhausted",
      scope: "key",
      // Key B: a 402 means a negative balance, 24 h (3.4). Key A: until the next UTC day; the
      // budget refresh reopens paid mode when /key shows room again.
      openUntil: s.provider === "openrouter_free" ? inMs(now, 24 * 60 * MIN) : nextUtcMidnight(now),
    }),
  },
  {
    name: "or_403_refused",
    when: (f) => f.status === 403 && f.limitSource === undefined,
    result: () => ({ outcome: "refused", scope: "none" }),
  },
  {
    name: "or_429_free",
    when: (f, s) => f.status === 429 && s.provider === "openrouter_free",
    result: (f, _s, now) => {
      const reset = Number(f.headers["x-ratelimit-reset"]);
      const until =
        Number.isFinite(reset) && reset > now.getTime() ? new Date(reset) : nextUtcMidnight(now);
      return { outcome: "quota_exhausted", scope: "key", openUntil: until };
    },
  },
  {
    // Not in the 3.4 table: a 429 on a paid model is an upstream rate limit; treat it as a short
    // availability failure rather than a 10-minute configuration circuit.
    name: "or_429_paid",
    when: (f) => f.status === 429,
    result: (f, _s, now) => ({
      outcome: "unavailable",
      scope: "model",
      openUntil: inMs(now, Math.max(retryAfter(f, now) ?? 30_000, 30_000)),
    }),
  },
  {
    name: "or_404_503_routing",
    when: (f) => (f.status === 404 && f.limitSource === undefined) || f.status === 503,
    result: (_f, _s, now) => ({
      outcome: "config",
      scope: "model",
      openUntil: inMs(now, 10 * MIN),
    }),
  },
  {
    name: "or_408_5xx",
    when: (f) => f.status === 408 || (f.status !== undefined && f.status >= 500),
    result: (_f, _s, now) => ({
      outcome: "unavailable",
      scope: "model",
      openUntil: inMs(now, 30_000),
    }),
  },
  {
    name: "or_400_schema",
    when: (f) => f.status === 400,
    result: () => ({ outcome: "schema_rejected", scope: "none" }),
  },
  {
    name: "or_401",
    when: (f) => f.status === 401,
    result: (_f, _s, now) => ({ outcome: "config", scope: "key", openUntil: inMs(now, 10 * MIN) }),
  },
  {
    name: "or_other_4xx",
    when: (f) => is4xx(f),
    result: (_f, _s, now) => ({
      outcome: "config",
      scope: "model",
      openUntil: inMs(now, 10 * MIN),
    }),
  },
];

const GEMINI_ROWS: Row[] = [
  {
    name: "gemini_429_per_day",
    when: (f) => f.status === 429 && f.quotaIds.some((q) => q.includes("PerDay")),
    result: (_f, _s, now) => ({
      outcome: "quota_exhausted",
      scope: "model",
      openUntil: nextPacificMidnight(now),
    }),
  },
  {
    name: "gemini_429_per_minute",
    when: (f) => f.status === 429 && (f.hasQuotaFailure || f.hasRetryInfo),
    result: (f, _s, now) => {
      const ms = f.retryDelayMs ?? retryAfter(f, now) ?? 60_000;
      return { outcome: "wait", scope: "model", retryAfterMs: ms, openUntil: inMs(now, ms) };
    },
  },
  {
    // First such 429 for the model that Pacific day: wait, 60 s circuit. The chain then reserves
    // gemini429:{model}; a failed reservation upgrades it to quota_exhausted (3.4).
    name: "gemini_429_bare",
    when: (f) => f.status === 429,
    result: (_f, _s, now) => ({
      outcome: "wait",
      scope: "model",
      retryAfterMs: 60_000,
      openUntil: inMs(now, 60_000),
      bareGemini429: true,
    }),
  },
  {
    name: "gemini_4xx_config",
    when: (f) => is4xx(f),
    result: (_f, _s, now) => ({
      outcome: "config",
      scope: "model",
      openUntil: inMs(now, 10 * MIN),
    }),
  },
  {
    name: "gemini_5xx",
    when: (f) => f.status !== undefined && f.status >= 500,
    result: (_f, _s, now) => ({
      outcome: "unavailable",
      scope: "model",
      openUntil: inMs(now, 30_000),
    }),
  },
];

const GROQ_ROWS: Row[] = [
  {
    // Before any retry-after rule: the 413 carries retry-after: 20, but waiting does not help.
    name: "groq_413",
    when: (f) => f.status === 413,
    result: () => ({ outcome: "too_large", scope: "none" }),
  },
  {
    name: "groq_429_daily",
    when: (f, _s, o) =>
      f.status === 429 &&
      (f.headers["x-ratelimit-remaining-requests"] === "0" || o.groqDailyAtCap === true),
    result: (f, _s, now) => {
      const ms = retryAfter(f, now);
      return {
        outcome: "quota_exhausted",
        scope: "model",
        openUntil: ms !== undefined ? inMs(now, ms) : nextUtcMidnight(now),
      };
    },
  },
  {
    // Per-minute requests (data.error.type "requests", requests left) or tokens ("tokens").
    // With no retry-after header Groq is saying the request itself is larger than the model's
    // tokens-per-minute limit (seen with real providers on 10 December 2026: "Requested 1046"
    // against a limit of 1,000 for the default free judge). Waiting cannot help, and the chain
    // retries the same slot after any wait of 5 s or less, which spent two of a tool run's four
    // calls on a model that could not answer. A minute's pause sends the chain to the next slot.
    name: "groq_429_wait",
    when: (f) => f.status === 429,
    result: (f, _s, now) => {
      const ms = retryAfter(f, now) ?? 60_000;
      return { outcome: "wait", scope: "model", retryAfterMs: ms, openUntil: inMs(now, ms) };
    },
  },
  {
    name: "groq_400",
    when: (f) => f.status === 400,
    result: () => ({ outcome: "invalid_output", scope: "none" }),
  },
  {
    name: "groq_401",
    when: (f) => f.status === 401,
    result: (_f, _s, now) => ({
      outcome: "config",
      scope: "model",
      openUntil: inMs(now, 10 * MIN),
    }),
  },
  {
    name: "groq_other_4xx",
    when: (f) => is4xx(f) && f.status !== 498,
    result: (_f, _s, now) => ({
      outcome: "config",
      scope: "model",
      openUntil: inMs(now, 10 * MIN),
    }),
  },
  {
    name: "groq_498_5xx",
    when: (f) => f.status === 498 || (f.status !== undefined && f.status >= 500),
    result: (_f, _s, now) => ({
      outcome: "unavailable",
      scope: "model",
      openUntil: inMs(now, 30_000),
    }),
  },
];

/** After a 200, and anything the provider tables do not match (3.4 "All providers"). */
const OUTPUT_ROWS: Row[] = [
  {
    name: "content_filter",
    when: (f) => f.finishReason === "content-filter",
    result: (_f, s) => ({
      outcome: s.provider === "gemini" ? "invalid_output" : "refused",
      scope: "none",
    }),
  },
  {
    name: "truncated",
    when: (f) => f.kind === "no_object" && f.finishReason === "length" && f.textNonEmpty,
    result: () => ({ outcome: "truncated", scope: "none" }),
  },
  {
    name: "network",
    when: (f) => f.kind === "network",
    result: (_f, _s, now) => ({
      outcome: "unavailable",
      scope: "model",
      openUntil: inMs(now, 30_000),
    }),
  },
  {
    name: "fallthrough_invalid",
    when: () => true,
    result: () => ({ outcome: "invalid_output", scope: "none" }),
  },
];

function providerRows(slot: SlotSpec): Row[] {
  if (isOR(slot)) return OPENROUTER_ROWS;
  if (slot.provider === "gemini") return GEMINI_ROWS;
  return GROQ_ROWS;
}

/** The matched row's name and result. Exported for tests. */
export function classifyWithRow(
  err: unknown,
  slot: SlotSpec,
  opts: ClassifyOptions = {},
): { row: string; result: Classified } {
  const now = opts.now ?? new Date();
  const f = readFacts(err, opts);
  const rows = [...RUN_ROWS, ...(f.kind === "api" ? providerRows(slot) : []), ...OUTPUT_ROWS];
  for (const row of rows) {
    if (row.when(f, slot, opts)) {
      return {
        row: row.name,
        result: { ...row.result(f, slot, now), httpStatus: f.status, limitSource: f.limitSource },
      };
    }
  }
  return { row: "none", result: { outcome: "invalid_output", scope: "none" } };
}

/** Turns any failure into an outcome (4.2). Nothing escapes the chain. */
export function classify(err: unknown, slot: SlotSpec, opts: ClassifyOptions = {}): Classified {
  return classifyWithRow(err, slot, opts).result;
}

/** Unavailable backoff: 30, 60, then 120 s by consecutive failures (3.4). */
export function unavailableBackoffMs(consecutiveFailures: number): number {
  return consecutiveFailures <= 1 ? 30_000 : consecutiveFailures === 2 ? 60_000 : 120_000;
}
