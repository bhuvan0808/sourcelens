// Day-1 check for docs/DECISIONS.md 0.1 item 2 (and the OpenRouter error shapes of 3.4):
// calls every paid OpenRouter slot of 3.1 on key A with the exact 3.2 / 4.3 settings
// (zdr, data_collection "deny", require_parameters, response healing, the slot's reasoning
// effort, strict structured output, maxRetries 0, an explicit maxOutputTokens) and the real
// 5.2 / 5.5 schemas, on a tiny synthetic passage set.
//
//   node --env-file=.env --import tsx scripts/day1-openrouter.ts
//   node --env-file=.env --import tsx scripts/day1-openrouter.ts --only or-judge-fb1   (some slots)
//   node --env-file=.env --import tsx scripts/day1-openrouter.ts --key-only   (usage re-read only)
//
// Prints only statuses, finish reasons, latencies, token counts, costs, model IDs, upstream
// names, limit values and error codes. Key B (OPENROUTER_FREE_API_KEY) is never read: it is on
// another account (0.2 question 3). Item 1 (a spent key) needs a temporary key and is not run.
//
// Spend guard: before each call, the actual cost so far plus a worst-case estimate for the next
// call (input estimated at 3 characters a token, the full maxOutputTokens, twice the 3.1 list
// price to cover priority endpoints) must stay under $0.045. GET /api/v1/key is read before and
// after, and the usage delta is reported against the $0.05 cap.
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { generateText, jsonSchema, Output } from "ai";
import {
  asRecord,
  type EndFacts,
  endFacts,
  errorFacts,
  type Fixture,
  fixture,
  fixtureChars,
  ident,
  line,
  ms,
  providerName,
  type Role,
  rateHeaders,
  sleep,
  statusRecorder,
  usagePairs,
} from "./day1-shared.js";

const KEY = process.env.OPENROUTER_API_KEY;
if (!KEY) {
  console.error("OPENROUTER_API_KEY is not set. Nothing was called.");
  process.exit(1);
}

const CAP_USD = 0.05;
const GUARD_USD = 0.045;
const SAFETY_TIMEOUT_MS = 120_000;

interface PaidSlot {
  id: string;
  model: string;
  role: Role;
  effort: "none" | "minimal" | "low";
  maxOutputTokens: number;
  /** 3.1 list price, USD per million tokens. */
  inPerM: number;
  outPerM: number;
  /** 4.4 attempt cap for the role, shown for comparison only (the call itself is not cut). */
  capMs: number;
}

// 3.1 and 3.2, in that order of slots.
const SLOTS: PaidSlot[] = [
  {
    id: "or-planner",
    model: "openai/gpt-6-luna",
    role: "planner",
    effort: "none",
    maxOutputTokens: 400,
    inPerM: 0.1,
    outPerM: 0.5,
    capMs: 8_000,
  },
  {
    id: "or-writer",
    model: "openai/gpt-6-luna",
    role: "writer",
    effort: "low",
    maxOutputTokens: 2_500,
    inPerM: 0.1,
    outPerM: 0.5,
    capMs: 25_000,
  },
  {
    id: "or-writer-fb1",
    model: "anthropic/claude-haiku-5.5",
    role: "writer",
    effort: "low",
    maxOutputTokens: 2_500,
    inPerM: 0.1,
    outPerM: 0.5,
    capMs: 25_000,
  },
  {
    id: "or-judge",
    model: "google/gemini-4-hydrogen",
    role: "judge",
    effort: "low",
    maxOutputTokens: 2_000,
    inPerM: 1.5,
    outPerM: 7.5,
    capMs: 20_000,
  },
  {
    // 3.2 changed this slot from "low" to "minimal" after the first run on 10 December.
    id: "or-judge-fb1",
    model: "google/gemini-3.1-flash-lite",
    role: "judge",
    effort: "minimal",
    maxOutputTokens: 1_200,
    inPerM: 0.25,
    outPerM: 1.5,
    capMs: 20_000,
  },
  {
    id: "or-judge-economy",
    model: "anthropic/claude-haiku-5.5",
    role: "judge",
    effort: "low",
    maxOutputTokens: 1_200,
    inPerM: 0.1,
    outPerM: 0.5,
    capMs: 20_000,
  },
  {
    id: "or-brief",
    model: "openai/gpt-6-luna",
    role: "brief_writer",
    effort: "low",
    maxOutputTokens: 3_000,
    inPerM: 0.1,
    outPerM: 0.5,
    capMs: 60_000,
  },
];

const usd = (n: number | undefined) => (n === undefined ? undefined : n.toFixed(6));

function worstCaseUsd(slot: PaidSlot, f: Fixture): number {
  const inputTokens = Math.ceil(fixtureChars(f) / 3);
  return (2 * (inputTokens * slot.inPerM + slot.maxOutputTokens * slot.outPerM)) / 1e6;
}

function listCostUsd(slot: PaidSlot, input?: number, output?: number): number | undefined {
  if (input === undefined || output === undefined) return undefined;
  return (input * slot.inPerM + output * slot.outPerM) / 1e6;
}

// ---------------------------------------------------------------------------------------------
// Public ZDR endpoint list (no key sent): which endpoints `zdr: true` admits for each model,
// and which are Safety Retention. This is the input for the 3.1 static privacy map.

async function printZdrEndpoints(models: readonly string[]): Promise<void> {
  const started = performance.now();
  let res: Response;
  try {
    res = await fetch("https://openrouter.ai/api/v1/endpoints/zdr", {
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    console.log(line({ zdrList: "failed", ...errorFacts(err) }));
    return;
  }
  const json = asRecord(await res.json().catch(() => undefined));
  const rows = (Array.isArray(json?.data) ? json.data : []).map(asRecord);
  console.log(line({ zdrList: res.status, endpoints: rows.length, latencyMs: ms(started) }));
  for (const model of models) {
    const forModel = rows.filter((r) => r?.model_id === model);
    if (forModel.length === 0) console.log(line({ zdrModel: model, endpoints: 0 }));
    for (const r of forModel) {
      const params = Array.isArray(r?.supported_parameters) ? r.supported_parameters : [];
      const pricing = asRecord(r?.pricing);
      const perM = (v: unknown) => (typeof v === "string" ? Number(v) * 1e6 : undefined);
      console.log(
        line({
          zdrModel: model,
          provider: providerName(r?.provider_name),
          tag: ident(r?.tag),
          tier: ident(r?.service_tier) ?? "standard",
          safetyRetention: r?.safety_retention === true,
          structured_outputs: params.includes("structured_outputs"),
          response_format: params.includes("response_format"),
          max_tokens: params.includes("max_tokens"),
          reasoning: params.includes("reasoning"),
          inPerM: perM(pricing?.prompt)?.toFixed(3),
          outPerM: perM(pricing?.completion)?.toFixed(3),
        }),
      );
    }
  }
}

// ---------------------------------------------------------------------------------------------
// GET /api/v1/key: limit values and usage only. The label is never printed.

interface KeyState {
  usage: number | undefined;
  limitRemaining: number | null | undefined;
}

async function readKey(when: string): Promise<KeyState | undefined> {
  const started = performance.now();
  let res: Response;
  try {
    res = await fetch("https://openrouter.ai/api/v1/key", {
      headers: { Authorization: `Bearer ${KEY}` },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    console.log(line({ key: when, ...errorFacts(err) }));
    return undefined;
  }
  if (!res.ok) {
    console.log(line({ key: when, status: res.status, latencyMs: ms(started) }));
    return undefined;
  }
  const d = asRecord(asRecord(await res.json().catch(() => undefined))?.data);
  const num = (v: unknown) => (typeof v === "number" ? v : undefined);
  const free = asRecord(d?.free_model_daily_requests);
  const budget = asRecord(d?.effective_budget);
  const state: KeyState = {
    usage: num(d?.usage),
    limitRemaining: d?.limit_remaining === null ? null : num(d?.limit_remaining),
  };
  console.log(
    line({
      key: when,
      status: res.status,
      limit: d?.limit === null ? "null" : num(d?.limit),
      limit_reset: d?.limit_reset === null ? "null" : ident(d?.limit_reset),
      limit_remaining: state.limitRemaining === null ? "null" : usd(state.limitRemaining),
      usage: usd(state.usage),
      usage_daily: usd(num(d?.usage_daily)),
      is_free_tier: typeof d?.is_free_tier === "boolean" ? d.is_free_tier : undefined,
      freeDailyLimit: num(free?.limit),
      freeDailyRemaining: num(free?.remaining),
      effectiveBudgetScope: ident(budget?.scope),
      latencyMs: ms(started),
    }),
  );
  if (when === "before") console.log(line({ keyFields: d ? Object.keys(d).join(",") : "none" }));
  return state;
}

// ---------------------------------------------------------------------------------------------
// One slot call, exactly as 4.3 (key A).

interface SlotOutcome {
  costUsd: number | undefined;
  generated: boolean;
}

function openrouterFacts(end: EndFacts | undefined) {
  const meta = asRecord(end?.providerMetadata?.openrouter);
  const usage = asRecord(meta?.usage);
  const cost = typeof usage?.cost === "number" ? usage.cost : undefined;
  return { upstream: providerName(meta?.provider), cost };
}

async function callSlot(slot: PaidSlot, f: Fixture): Promise<SlotOutcome> {
  const recorder = statusRecorder();
  const orPaid = createOpenRouter({ apiKey: KEY, compatibility: "strict", fetch: recorder.fetch });
  let end: EndFacts | undefined;
  const started = performance.now();
  const base = {
    slot: slot.id,
    requested: slot.model,
    effort: slot.effort,
    maxOut: slot.maxOutputTokens,
  };
  try {
    const result = await generateText({
      model: orPaid.chat(slot.model, {
        provider: { zdr: true, data_collection: "deny", require_parameters: true },
        plugins: [{ id: "response-healing" }],
        reasoning: { effort: slot.effort },
        structuredOutputs: { strict: true },
      }),
      instructions: f.instructions,
      prompt: f.prompt,
      output: Output.object({ schema: jsonSchema(f.schema), name: f.schemaName }),
      maxOutputTokens: slot.maxOutputTokens,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(SAFETY_TIMEOUT_MS),
      onEnd: (e) => {
        end = endFacts(e);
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
    const { upstream, cost } = openrouterFacts(end);
    console.log(
      line({
        ...base,
        reported: end?.reported,
        upstream,
        status: recorder.status(),
        finish: end?.finish,
        rawFinish: end?.rawFinish,
        parsed,
        check: note,
        latencyMs,
        capMs: slot.capMs,
        withinCap: latencyMs <= slot.capMs,
        ...usagePairs(end?.usage),
        costUsd: usd(cost),
        listPriceUsd: usd(listCostUsd(slot, end?.usage.inputTokens, end?.usage.outputTokens)),
        warnings: end?.warnings,
      }),
    );
    const headers = rateHeaders(end?.headers);
    if (Object.keys(headers).length > 0) console.log(line({ slot: slot.id, ...headers }));
    return { costUsd: cost, generated: true };
  } catch (err) {
    const latencyMs = ms(started);
    const facts = errorFacts(err);
    const { upstream, cost } = openrouterFacts(end);
    console.log(
      line({
        ...base,
        reported: end?.reported,
        upstream,
        httpStatus: recorder.status(),
        ...facts,
        finish: end?.finish ?? facts.finish,
        rawFinish: end?.rawFinish,
        parsed: false,
        latencyMs,
        ...usagePairs(end?.usage),
        costUsd: usd(cost),
        warnings: end?.warnings,
      }),
    );
    const headers =
      err !== null && typeof err === "object" && "responseHeaders" in err
        ? rateHeaders((err as { responseHeaders?: Record<string, string> }).responseHeaders)
        : rateHeaders(end?.headers);
    if (Object.keys(headers).length > 0) console.log(line({ slot: slot.id, ...headers }));
    return { costUsd: cost, generated: end !== undefined };
  }
}

// ---------------------------------------------------------------------------------------------
// Exit by setting process.exitCode and returning, never process.exit(): on Windows, exiting while
// fetch's sockets are still closing trips a libuv assertion (src\win\async.c line 94).

/** Re-reads key A's usage after accounting has caught up with an earlier run. No model is called. */
async function keyOnly(): Promise<void> {
  console.log("# OpenRouter day-1 check: GET /api/v1/key only (key A), no model calls");
  if (!(await readKey("later"))) process.exitCode = 1;
}

/** The slots named after --only (comma-separated IDs), or every slot; undefined if an ID is unknown. */
function selectedSlots(): PaidSlot[] | undefined {
  const at = process.argv.indexOf("--only");
  if (at === -1) return SLOTS;
  const ids = (process.argv[at + 1] ?? "").split(",").filter((id) => id !== "");
  if (ids.length === 0 || ids.some((id) => !SLOTS.some((s) => s.id === id))) return undefined;
  return SLOTS.filter((s) => ids.includes(s.id));
}

async function runAll(slots: readonly PaidSlot[]): Promise<void> {
  console.log("# OpenRouter day-1 check: key A only, paid slots of DECISIONS.md 3.1");
  console.log(line({ slots: slots.map((s) => s.id).join(",") }));
  await printZdrEndpoints([...new Set(slots.map((s) => s.model))]);

  const before = await readKey("before");
  if (!before) {
    console.error("Could not read GET /api/v1/key for key A. No model was called.");
    process.exitCode = 1;
    return;
  }
  if (typeof before.limitRemaining === "number" && before.limitRemaining < 0.5) {
    console.error("Key A has less than $0.50 of its limit left. No model was called.");
    process.exitCode = 1;
    return;
  }

  let spent = 0;
  let summed = 0;
  for (const slot of slots) {
    const f = fixture(slot.role);
    const estimate = worstCaseUsd(slot, f);
    if (spent + estimate > GUARD_USD) {
      console.log(
        line({
          slot: slot.id,
          skipped: "spend_guard",
          spentUsd: usd(spent),
          nextUsd: usd(estimate),
        }),
      );
      continue;
    }
    const outcome = await callSlot(slot, f);
    if (outcome.costUsd !== undefined) summed += outcome.costUsd;
    // A call that generated without reporting a cost counts at its worst case.
    spent += outcome.costUsd ?? (outcome.generated ? estimate : 0);
  }

  // Usage accounting lags behind the responses (seen: still 0 after 15 s); --key-only re-reads it.
  await sleep(5_000);
  let after = await readKey("after");
  if (
    after?.usage !== undefined &&
    before.usage !== undefined &&
    after.usage - before.usage < summed
  ) {
    await sleep(10_000);
    after = (await readKey("after-retry")) ?? after;
  }
  const delta =
    after?.usage !== undefined && before.usage !== undefined
      ? after.usage - before.usage
      : undefined;
  console.log(
    line({
      summary: "spend",
      reportedCostSumUsd: usd(summed),
      keyUsageDeltaUsd: usd(delta),
      capUsd: usd(CAP_USD),
      underCap: delta === undefined ? undefined : delta < CAP_USD,
    }),
  );
  if (delta !== undefined && delta >= CAP_USD) {
    console.error("WARNING: key A usage rose by $0.05 or more during this run.");
    process.exitCode = 1;
  }
}

if (process.argv.includes("--key-only")) {
  await keyOnly();
} else {
  const slots = selectedSlots();
  if (slots) {
    await runAll(slots);
  } else {
    console.error("--only takes comma-separated slot IDs from SLOTS. Nothing was called.");
    process.exitCode = 1;
  }
}
