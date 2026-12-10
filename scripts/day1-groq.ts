// Day-1 check for docs/DECISIONS.md 0.1 item 10 (and the Groq half of item 2):
//   A. one tiny structured call per Groq slot model with the 3.2 / 4.3 settings, recording each
//      model's x-ratelimit-* headers to see whether every model has its own bucket;
//   B. one request whose input exceeds openai/gpt-oss-20b's tokens-per-minute limit (a 413?);
//   C. at most 40 minimal requests in quick succession to openai/gpt-oss-20b, stopping at the
//      first 429;
//   D. right after that 429, one minimal request to openai/gpt-oss-120b (its own bucket?).
//
//   node --env-file=.env --import tsx scripts/day1-groq.ts
//
// Prints only statuses, finish reasons, latencies, token counts, model IDs, rate-limit header
// values, error types and codes, and the field names of error bodies. Never a message or body.
import { createGroq } from "@ai-sdk/groq";
import { APICallError, generateText, jsonSchema, Output } from "ai";
import {
  type EndFacts,
  endFacts,
  errorFacts,
  fixture,
  line,
  ms,
  type Role,
  rateHeaders,
  statusRecorder,
  usagePairs,
} from "./day1-shared.js";

const KEY = process.env.GROQ_API_KEY;
if (!KEY) {
  console.error("GROQ_API_KEY is not set. Nothing was called.");
  process.exit(1);
}

const SAFETY_TIMEOUT_MS = 60_000;
const SMALL_MODEL = "openai/gpt-oss-20b";
const OTHER_MODEL = "openai/gpt-oss-120b";
const MAX_BURST = 40;
const BURST_BATCH = 4;

interface GroqSlot {
  id: string;
  model: string;
  role: Role;
  maxOutputTokens: number;
  capMs: number;
  reasoningFormat?: "hidden";
}

// 3.1 and 3.2: one call per slot model. groq-judge-alt shares openai/gpt-oss-120b with
// groq-writer, so the writer call covers that model.
const SLOTS: GroqSlot[] = [
  { id: "groq-planner", model: SMALL_MODEL, role: "planner", maxOutputTokens: 600, capMs: 8_000 },
  { id: "groq-writer", model: OTHER_MODEL, role: "writer", maxOutputTokens: 2_000, capMs: 25_000 },
  {
    id: "groq-judge",
    model: "qwen/qwen3.8-27b",
    role: "judge",
    maxOutputTokens: 1_200,
    capMs: 20_000,
    reasoningFormat: "hidden",
  },
];

const headersByModel = new Map<string, Record<string, string>>();

// ---------------------------------------------------------------------------------------------
// A. Structured slot calls, exactly as 4.3.

async function callSlot(slot: GroqSlot): Promise<void> {
  const recorder = statusRecorder();
  const groq = createGroq({ apiKey: KEY, fetch: recorder.fetch });
  const f = fixture(slot.role);
  let end: EndFacts | undefined;
  const started = performance.now();
  const base = { slot: slot.id, requested: slot.model, maxOut: slot.maxOutputTokens };
  try {
    const result = await generateText({
      model: groq(slot.model),
      instructions: f.instructions,
      prompt: f.prompt,
      output: Output.object({ schema: jsonSchema(f.schema), name: f.schemaName }),
      maxOutputTokens: slot.maxOutputTokens,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(SAFETY_TIMEOUT_MS),
      onEnd: (e) => {
        end = endFacts(e);
      },
      providerOptions: {
        groq: {
          structuredOutputs: true,
          strictJsonSchema: true,
          reasoningEffort: "low",
          ...(slot.reasoningFormat ? { reasoningFormat: slot.reasoningFormat } : {}),
        },
      },
    });
    const latencyMs = ms(started);
    let parsed: boolean;
    let note: string;
    try {
      ({ parsed, note } = f.check(result.output));
    } catch (err) {
      parsed = false;
      note = errorFacts(err).error;
    }
    console.log(
      line({
        ...base,
        reported: end?.reported,
        status: recorder.status(),
        finish: end?.finish,
        rawFinish: end?.rawFinish,
        parsed,
        check: note,
        latencyMs,
        capMs: slot.capMs,
        withinCap: latencyMs <= slot.capMs,
        ...usagePairs(end?.usage),
        warnings: end?.warnings,
      }),
    );
    const headers = rateHeaders(end?.headers);
    headersByModel.set(slot.model, headers);
    console.log(line({ headersFor: slot.model, ...headers }));
  } catch (err) {
    const facts = errorFacts(err);
    console.log(
      line({
        ...base,
        reported: end?.reported,
        httpStatus: recorder.status(),
        ...facts,
        finish: end?.finish ?? facts.finish,
        rawFinish: end?.rawFinish,
        parsed: false,
        latencyMs: ms(started),
        ...usagePairs(end?.usage),
        warnings: end?.warnings,
      }),
    );
    const headers = APICallError.isInstance(err)
      ? rateHeaders(err.responseHeaders)
      : rateHeaders(end?.headers);
    if (Object.keys(headers).length > 0) {
      headersByModel.set(slot.model, headers);
      console.log(line({ headersFor: slot.model, ...headers }));
    }
  }
}

// ---------------------------------------------------------------------------------------------
// B to D. Plain (unstructured) minimal requests for the limit checks.

interface PlainResult {
  status: number | undefined;
  latencyMs: number;
  headers: Record<string, string>;
  facts?: ReturnType<typeof errorFacts>;
  usage?: ReturnType<typeof usagePairs>;
  finish?: string;
}

async function plain(model: string, prompt: string, maxOutputTokens: number): Promise<PlainResult> {
  const recorder = statusRecorder();
  const groq = createGroq({ apiKey: KEY, fetch: recorder.fetch });
  const started = performance.now();
  try {
    const result = await generateText({
      model: groq(model),
      prompt,
      maxOutputTokens,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(SAFETY_TIMEOUT_MS),
      providerOptions: { groq: { reasoningEffort: "low" } },
    });
    return {
      status: recorder.status(),
      latencyMs: ms(started),
      headers: rateHeaders(result.finalStep.response.headers),
      usage: usagePairs(result.usage),
      finish: result.finalStep.finishReason,
    };
  } catch (err) {
    return {
      status: APICallError.isInstance(err) ? err.statusCode : recorder.status(),
      latencyMs: ms(started),
      headers: APICallError.isInstance(err) ? rateHeaders(err.responseHeaders) : {},
      facts: errorFacts(err),
    };
  }
}

const MINIMAL_PROMPT = "Reply with the single word OK.";

async function tooLarge(): Promise<void> {
  const tpm = Number(headersByModel.get(SMALL_MODEL)?.["x-ratelimit-limit-tokens"]);
  if (!Number.isFinite(tpm) || tpm <= 0) {
    console.log(line({ check: "413", skipped: "no x-ratelimit-limit-tokens header from part A" }));
    return;
  }
  if (tpm > 20_000) {
    console.log(line({ check: "413", skipped: "tpm_limit_too_high_to_exceed_cheaply", tpm }));
    return;
  }
  // Fictional filler, about 1.4 times the TPM limit at 4 characters a token.
  const sentence = "The lantern keeper of Brindle Isle logged forty gulls and two herons at dawn. ";
  const targetChars = Math.ceil(tpm * 1.4 * 4);
  const prompt = `${sentence.repeat(Math.ceil(targetChars / sentence.length))}\n${MINIMAL_PROMPT}`;
  const r = await plain(SMALL_MODEL, prompt, 16);
  console.log(
    line({
      check: "413",
      model: SMALL_MODEL,
      tpmLimit: tpm,
      promptChars: prompt.length,
      estTokens: Math.round(prompt.length / 4),
      status: r.status,
      latencyMs: r.latencyMs,
      ...r.facts,
      ...r.usage,
      finish: r.finish,
    }),
  );
  console.log(line({ check: "413", ...r.headers }));
}

interface Limited {
  index: number;
  at: number;
  result: PlainResult;
}

async function burst(): Promise<number | undefined> {
  let sent = 0;
  let limited: Limited | undefined;
  while (sent < MAX_BURST && limited === undefined) {
    const size = Math.min(BURST_BATCH, MAX_BURST - sent);
    const results = await Promise.all(
      Array.from({ length: size }, () => plain(SMALL_MODEL, MINIMAL_PROMPT, 8)),
    );
    const settledAt = performance.now();
    for (const r of results) {
      sent += 1;
      console.log(
        line({
          burst: sent,
          status: r.status,
          latencyMs: r.latencyMs,
          remReq: r.headers["x-ratelimit-remaining-requests"],
          remTok: r.headers["x-ratelimit-remaining-tokens"],
          error: r.facts?.error,
        }),
      );
      if (r.status === 429 && limited === undefined) {
        limited = { index: sent, at: settledAt, result: r };
      }
    }
  }
  if (limited === undefined) {
    console.log(line({ check: "429", model: SMALL_MODEL, provoked: false, requests: sent }));
    return undefined;
  }
  const r = limited.result;
  console.log(
    line({
      check: "429",
      model: SMALL_MODEL,
      provoked: true,
      atRequest: limited.index,
      requests: sent,
      status: r.status,
      ...r.facts,
    }),
  );
  console.log(line({ check: "429", ...r.headers }));
  return limited.at;
}

console.log("# Groq day-1 check (DECISIONS.md 0.1 item 10)");
console.log("## A. structured slot calls");
for (const slot of SLOTS) await callSlot(slot);

console.log("## B. one request over the tokens-per-minute limit");
await tooLarge();

console.log(`## C. up to ${MAX_BURST} minimal requests to ${SMALL_MODEL}`);
const limitedAt = await burst();

if (limitedAt !== undefined) {
  console.log(`## D. one minimal request to ${OTHER_MODEL} right after the 429`);
  const r = await plain(OTHER_MODEL, MINIMAL_PROMPT, 8);
  console.log(
    line({
      check: "bucket",
      model: OTHER_MODEL,
      msAfter429: Math.round(performance.now() - limitedAt - r.latencyMs),
      status: r.status,
      latencyMs: r.latencyMs,
      ...r.facts,
    }),
  );
  console.log(line({ check: "bucket", ...r.headers }));
}
