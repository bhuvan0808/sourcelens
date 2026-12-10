// Day-1 check for docs/DECISIONS.md 0.1 item 9 (and the Gemini half of item 2): one tiny
// structured call per Gemini slot of 3.1 with the 3.2 / 4.3 settings (structuredOutputs,
// thinkingLevel "low" with includeThoughts false, maxRetries 0, an explicit maxOutputTokens),
// on a tiny synthetic passage set. At most two calls per model.
//
//   node --env-file=.env --import tsx scripts/day1-gemini.ts
//
// Prints only statuses, finish reasons, latencies, token counts, model IDs, quota identifiers
// and error codes. On a refusal it prints Google's structured details (QuotaFailure quotaId and
// metric, RetryInfo retryDelay, ErrorInfo reason), never the message.
import { createGoogle } from "@ai-sdk/google";
import { APICallError, generateText, jsonSchema, Output } from "ai";
import {
  asRecord,
  type EndFacts,
  endFacts,
  errorFacts,
  fixture,
  ident,
  line,
  ms,
  type Pairs,
  type Role,
  rateHeaders,
  statusRecorder,
  usagePairs,
} from "./day1-shared.js";

const KEY = process.env.GEMINI_API_KEY;
if (!KEY) {
  console.error("GEMINI_API_KEY is not set. Nothing was called.");
  process.exit(1);
}

const SAFETY_TIMEOUT_MS = 90_000;

interface GeminiCall {
  slot: string;
  model: string;
  role: Role;
  maxOutputTokens: number;
  capMs: number;
}

// 3.1 and 3.2: gemini-a writes; gemini-b writes and judges. Two calls per model at most.
const CALLS: GeminiCall[] = [
  {
    slot: "gemini-a",
    model: "gemini-3.5-flash-lite",
    role: "writer",
    maxOutputTokens: 4_096,
    capMs: 25_000,
  },
  {
    slot: "gemini-b",
    model: "gemini-3.1-flash-lite",
    role: "writer",
    maxOutputTokens: 4_096,
    capMs: 25_000,
  },
  {
    slot: "gemini-b",
    model: "gemini-3.1-flash-lite",
    role: "judge",
    maxOutputTokens: 1_500,
    capMs: 20_000,
  },
];

/** Google's structured error details: types, quota IDs and metrics, retry delay, reason. */
function googleDetails(err: unknown): Pairs {
  if (!APICallError.isInstance(err)) return {};
  let body: unknown;
  try {
    body = err.responseBody ? JSON.parse(err.responseBody) : undefined;
  } catch {
    return {};
  }
  const details = asRecord(asRecord(body)?.error)?.details;
  if (!Array.isArray(details)) return {};
  const types: string[] = [];
  const quotaIds: string[] = [];
  const quotaMetrics: string[] = [];
  const quotaValues: string[] = [];
  const quotaModels: string[] = [];
  let retryDelay: string | undefined;
  let reason: string | undefined;
  let domain: string | undefined;
  for (const d of details.map(asRecord)) {
    const type = ident(d?.["@type"]);
    if (type) types.push(type.replace("type.googleapis.com/", ""));
    if (type?.endsWith("QuotaFailure") && Array.isArray(d?.violations)) {
      for (const v of d.violations.map(asRecord)) {
        const id = ident(v?.quotaId);
        const metric = ident(v?.quotaMetric);
        const value = ident(v?.quotaValue);
        const model = ident(asRecord(v?.quotaDimensions)?.model);
        if (id) quotaIds.push(id);
        if (metric) quotaMetrics.push(metric);
        if (value) quotaValues.push(value);
        if (model) quotaModels.push(model);
      }
    }
    if (type?.endsWith("RetryInfo")) retryDelay = ident(d?.retryDelay);
    if (type?.endsWith("ErrorInfo")) {
      reason = ident(d?.reason);
      domain = ident(d?.domain);
    }
  }
  return {
    detailTypes: types.join(",") || undefined,
    quotaId: quotaIds.join(",") || undefined,
    quotaMetric: quotaMetrics.join(",") || undefined,
    quotaValue: quotaValues.join(",") || undefined,
    quotaModel: quotaModels.join(",") || undefined,
    retryDelay,
    errorInfoReason: reason,
    errorInfoDomain: domain,
  };
}

/** Model names that contain "flash-lite", from models.list (no generation quota used). */
async function listFlashLiteModels(): Promise<void> {
  const started = performance.now();
  try {
    const res = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
      { headers: { "x-goog-api-key": KEY ?? "" }, signal: AbortSignal.timeout(15_000) },
    );
    const json = asRecord(await res.json().catch(() => undefined));
    const names = (Array.isArray(json?.models) ? json.models : [])
      .map((m) => ident(asRecord(m)?.name))
      .filter((n): n is string => n?.includes("flash-lite") ?? false);
    console.log(
      line({
        modelsList: res.status,
        flashLite: names.join(",") || "none",
        latencyMs: ms(started),
      }),
    );
  } catch (err) {
    console.log(line({ modelsList: "failed", ...errorFacts(err) }));
  }
}

async function call(c: GeminiCall): Promise<number | undefined> {
  const recorder = statusRecorder();
  const gemini = createGoogle({ apiKey: KEY, fetch: recorder.fetch });
  const f = fixture(c.role);
  let end: EndFacts | undefined;
  const started = performance.now();
  const base = { slot: c.slot, role: c.role, requested: c.model, maxOut: c.maxOutputTokens };
  try {
    const result = await generateText({
      model: gemini(c.model),
      instructions: f.instructions,
      prompt: f.prompt,
      output: Output.object({ schema: jsonSchema(f.schema), name: f.schemaName }),
      maxOutputTokens: c.maxOutputTokens,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(SAFETY_TIMEOUT_MS),
      onEnd: (e) => {
        end = endFacts(e);
      },
      providerOptions: {
        google: {
          structuredOutputs: true,
          thinkingConfig: { thinkingLevel: "low", includeThoughts: false },
        },
      },
      // Kept in memory only to read `modelVersion`; the body is never printed.
      include: { responseBody: true },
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
    const google = asRecord(end?.providerMetadata?.google);
    const usageMetadata = asRecord(google?.usageMetadata);
    console.log(
      line({
        ...base,
        reported: end?.reported,
        modelVersion: ident(asRecord(end?.body)?.modelVersion),
        status: recorder.status(),
        finish: end?.finish,
        rawFinish: end?.rawFinish,
        parsed,
        check: note,
        latencyMs,
        capMs: c.capMs,
        withinCap: latencyMs <= c.capMs,
        ...usagePairs(end?.usage),
        serviceTier: ident(google?.serviceTier),
        trafficType: ident(usageMetadata?.trafficType),
        warnings: end?.warnings,
      }),
    );
    const headers = rateHeaders(end?.headers);
    if (Object.keys(headers).length > 0) console.log(line({ slot: c.slot, ...headers }));
    return recorder.status();
  } catch (err) {
    const facts = errorFacts(err);
    console.log(
      line({
        ...base,
        reported: end?.reported,
        httpStatus: recorder.status(),
        ...facts,
        ...googleDetails(err),
        finish: end?.finish ?? facts.finish,
        rawFinish: end?.rawFinish,
        parsed: false,
        latencyMs: ms(started),
        ...usagePairs(end?.usage),
        warnings: end?.warnings,
      }),
    );
    if (APICallError.isInstance(err)) {
      const headers = rateHeaders(err.responseHeaders);
      if (Object.keys(headers).length > 0) console.log(line({ slot: c.slot, ...headers }));
    }
    return APICallError.isInstance(err) ? err.statusCode : recorder.status();
  }
}

console.log("# Gemini day-1 check: one tiny structured call per Gemini slot (DECISIONS.md 3.1)");
const refused = new Set<string>();
let listed = false;
for (const c of CALLS) {
  if (refused.has(c.model)) {
    console.log(line({ slot: c.slot, role: c.role, requested: c.model, skipped: "model_refused" }));
    continue;
  }
  const status = await call(c);
  // A configuration refusal will not change on the second call for the same model.
  if (status === 400 || status === 403 || status === 404) refused.add(c.model);
  if (status === 404 && !listed) {
    listed = true;
    await listFlashLiteModels();
  }
}
