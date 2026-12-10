// Cloudflare Workers AI embeddings, @cf/baai/bge-small-en-v1.5 with CLS pooling (DECISIONS.md
// section 6; observed behaviour in docs/day1-results-embed.md). One HTTP call per invocation; the
// caller (the ingest step, the answer path) decides retries and fallbacks. Errors carry status
// and Cloudflare error codes only, never request or response text.
import { createHash } from "node:crypto";
import { EMBEDDING_MODEL_ID } from "@sourcelens/shared";
import { getEnv } from "../config/env.js";
import { estimateTokens } from "../ingest/chunk.js";
import { log } from "../lib/log.js";

export type EmbedKind = "passage" | "query";

export { EMBEDDING_MODEL_ID };

export const EMBED_MODEL = "@cf/baai/bge-small-en-v1.5";
export const EMBED_DIMENSIONS = 384;
/** Texts per call. The service accepted 101 without complaint (day-1 check 3), so code enforces it. */
export const MAX_TEXTS_PER_CALL = 100;
/** Tokens per text the model reads, [CLS] and [SEP] included; longer texts are cut silently. */
export const MAX_INPUT_TOKENS = 512;
/** Up to this many queries go in one call (section 6). */
export const MAX_QUERIES_PER_CALL = 3;
export const QUERY_PREFIX = "Represent this sentence for searching relevant passages: ";
export const PASSAGE_TIMEOUT_MS = 20_000;
export const QUERY_TIMEOUT_MS = 4_000;
/** Daily token meter for the 'workers-ai' quota scope (7.4). */
export const WORKERS_AI_DAILY_TOKENS = 4_300_000;

export type EmbedErrorCode =
  /** 429 with code 3036: the day's neurons are spent. Ingest parks until 00:05 UTC. */
  | "embedding_quota"
  /** 3040, 429 otherwise, 5xx, timeout or network failure: worth a retry. */
  | "embedding_unavailable"
  /** 400: the request was refused. */
  | "embed_bad_request"
  /** 200 with a body that is not 384-dimensional CLS vectors, one per text. */
  | "embed_bad_response"
  /** A text the model would cut at 512 tokens, or an empty text: a chunker bug. */
  | "embed_text_too_long"
  | "embed_empty_text"
  /** More texts than one call allows. */
  | "embed_batch_too_large"
  /** Credentials missing. */
  | "embed_config";

export class EmbedError extends Error {
  readonly code: EmbedErrorCode;
  readonly status: number | undefined;
  readonly cfCodes: number[];

  constructor(code: EmbedErrorCode, details: { status?: number; cfCodes?: number[] } = {}) {
    super(`Embedding failed: ${code}`);
    this.name = "EmbedError";
    this.code = code;
    this.status = details.status;
    this.cfCodes = details.cfCodes ?? [];
  }

  /** Worth another try in a moment (3040, 5xx, timeout, network). */
  get retryable(): boolean {
    return this.code === "embedding_unavailable";
  }
}

export function isEmbedError(value: unknown): value is EmbedError {
  return value instanceof EmbedError;
}

/** The text the model sees for a query. Stored passage vectors never carry the prefix. */
export function queryText(query: string): string {
  return QUERY_PREFIX + query;
}

/** Tokens the model would read for `text`, [CLS] and [SEP] included (an upper estimate). */
export function inputTokens(text: string): number {
  return estimateTokens(text) + 2;
}

/**
 * Tokens the service bills for one call: texts × the longest text, at most 512 each (day-1
 * check 5). Reserve this, not the sum of the estimates.
 */
export function paddedTokens(texts: string[]): number {
  if (texts.length === 0) return 0;
  const longest = Math.max(...texts.map(inputTokens));
  return texts.length * Math.min(MAX_INPUT_TOKENS, longest);
}

/** The next 00:05 UTC after `now`: when the Workers AI daily allowance has certainly reset. */
export function nextQuotaReset(now: Date = new Date()): Date {
  const reset = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 5, 0, 0),
  );
  if (reset.getTime() <= now.getTime()) reset.setUTCDate(reset.getUTCDate() + 1);
  return reset;
}

/** Scales to unit length; refuses non-finite and zero vectors. */
export function normalise(values: ArrayLike<number>): Float32Array {
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i] as number;
    if (!Number.isFinite(v)) throw new EmbedError("embed_bad_response");
    sum += v * v;
  }
  const norm = Math.sqrt(sum);
  if (!(norm > 1e-12)) throw new EmbedError("embed_bad_response");
  const out = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) out[i] = (values[i] as number) / norm;
  return out;
}

function checkInputs(texts: string[], kind: EmbedKind): string[] {
  const limit = kind === "query" ? MAX_QUERIES_PER_CALL : MAX_TEXTS_PER_CALL;
  if (texts.length > limit) throw new EmbedError("embed_batch_too_large");
  const inputs = kind === "query" ? texts.map(queryText) : texts;
  for (const text of texts) {
    if (text.trim().length === 0) throw new EmbedError("embed_empty_text");
  }
  for (const input of inputs) {
    if (inputTokens(input) > MAX_INPUT_TOKENS) throw new EmbedError("embed_text_too_long");
  }
  return inputs;
}

// ---------- Mock (AI_MOCK=1): deterministic, no network ----------

const WORD = /\p{L}[\p{L}\p{M}\p{N}]*|\p{N}+/gu;

function hashBytes(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/**
 * A deterministic unit vector from a hash of the text: hashed bag of words (so a query shares
 * dimensions with passages that use its words), plus a small hash of the whole text so distinct
 * texts never share a vector. The query prefix is removed first, as a real model would not match
 * on it either.
 */
export function mockVector(text: string): Float32Array {
  const body = text.startsWith(QUERY_PREFIX) ? text.slice(QUERY_PREFIX.length) : text;
  const values = new Float64Array(EMBED_DIMENSIONS);
  for (const match of body.toLowerCase().matchAll(WORD)) {
    const h = hashBytes(`w:${match[0]}`);
    const index = h.readUInt16BE(0) % EMBED_DIMENSIONS;
    values[index] = (values[index] ?? 0) + ((h[2] ?? 0) & 1 ? 1 : -1);
  }
  const whole = hashBytes(`t:${body}`);
  for (let i = 0; i < EMBED_DIMENSIONS; i++) {
    const byte = whole[i % whole.length] ?? 0;
    values[i] = (values[i] ?? 0) + ((byte / 255) * 2 - 1) * 0.05 * ((i % 7) + 1) * 0.2;
  }
  return normalise(values);
}

// ---------- Real calls ----------

interface CloudflareBody {
  success?: boolean;
  errors?: Array<{ code?: unknown }>;
  result?: {
    shape?: unknown;
    data?: unknown;
    pooling?: unknown;
    usage?: { total_tokens?: unknown };
  };
  data?: unknown;
}

function errorCodes(body: CloudflareBody | null): number[] {
  return (body?.errors ?? []).map((e) => Number(e?.code)).filter((code) => Number.isInteger(code));
}

function classify(status: number, codes: number[]): EmbedError {
  if (codes.includes(3036)) return new EmbedError("embedding_quota", { status, cfCodes: codes });
  if (status === 400 && !codes.includes(3040)) {
    return new EmbedError("embed_bad_request", { status, cfCodes: codes });
  }
  if (status === 401 || status === 403) {
    return new EmbedError("embed_config", { status, cfCodes: codes });
  }
  return new EmbedError("embedding_unavailable", { status, cfCodes: codes });
}

function readVectors(body: CloudflareBody, count: number): Float32Array[] {
  const result = body.result;
  if (result?.pooling !== "cls") throw new EmbedError("embed_bad_response");
  const data = result.data ?? body.data;
  if (!Array.isArray(data) || data.length !== count) throw new EmbedError("embed_bad_response");
  const shape = result.shape;
  if (
    !Array.isArray(shape) ||
    shape.length !== 2 ||
    shape[0] !== count ||
    shape[1] !== EMBED_DIMENSIONS
  ) {
    throw new EmbedError("embed_bad_response");
  }
  return data.map((row) => {
    if (!Array.isArray(row) || row.length !== EMBED_DIMENSIONS) {
      throw new EmbedError("embed_bad_response");
    }
    return normalise(row as number[]);
  });
}

/**
 * Embeds up to 100 passages or 3 queries, in input order, as unit-length 384-dimension vectors.
 * Queries get the section 6 prefix here; pass the bare question. Throws EmbedError; an aborted
 * `signal` rejects with its reason. Metering (reserve_quota) is the caller's job: see
 * `paddedTokens`.
 */
export async function embedTexts(
  texts: string[],
  kind: EmbedKind,
  signal: AbortSignal,
): Promise<Float32Array[]> {
  signal.throwIfAborted();
  if (texts.length === 0) return [];
  const inputs = checkInputs(texts, kind);
  const env = getEnv();
  if (env.AI_MOCK) return inputs.map(mockVector);
  if (!env.CLOUDFLARE_ACCOUNT_ID || !env.CLOUDFLARE_API_TOKEN) throw new EmbedError("embed_config");

  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
    env.CLOUDFLARE_ACCOUNT_ID,
  )}/ai/run/${EMBED_MODEL}`;
  const timeout = AbortSignal.timeout(kind === "query" ? QUERY_TIMEOUT_MS : PASSAGE_TIMEOUT_MS);
  const started = Date.now();
  let res: Response;
  let body: CloudflareBody | null = null;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text: inputs, pooling: "cls" }),
      signal: AbortSignal.any([signal, timeout]),
    });
    body = (await res.json().catch(() => null)) as CloudflareBody | null;
  } catch (err) {
    if (signal.aborted) throw signal.reason;
    log.warn("embed_failed", {
      kind,
      texts: texts.length,
      errorName: err instanceof Error ? err.name : "unknown",
      ms: Date.now() - started,
    });
    throw new EmbedError("embedding_unavailable");
  }

  const codes = errorCodes(body);
  if (!res.ok || !body || body.success === false) {
    const error = classify(res.status, codes);
    log.warn("embed_failed", {
      kind,
      texts: texts.length,
      status: res.status,
      code: error.code,
      cfCode: codes[0],
      ms: Date.now() - started,
    });
    throw error;
  }

  const vectors = readVectors(body, inputs.length);
  const totalTokens = Number(body.result?.usage?.total_tokens);
  // Usage equal to texts × 512 means at least one text reached the cap (day-1 implication 5).
  const capped = totalTokens === inputs.length * MAX_INPUT_TOKENS;
  log.info("embed_ok", {
    kind,
    texts: texts.length,
    tokens: Number.isFinite(totalTokens) ? totalTokens : undefined,
    neurons: res.headers.get("cf-ai-neurons") ?? undefined,
    reqId: res.headers.get("cf-ai-req-id") ?? undefined,
    capped,
    ms: Date.now() - started,
  });
  if (capped) log.warn("embed_cap_reached", { kind, texts: texts.length });
  return vectors;
}
