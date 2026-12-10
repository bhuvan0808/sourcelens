// Day-1 smoke test for Cloudflare Workers AI embeddings: docs/DECISIONS.md 0.1 item 4 and section 6.
//
//   node --env-file=.env --import tsx scripts/smoke-embed.ts    (from the repository root)
//   node --import tsx scripts/smoke-embed.ts --plan             (input sizes only, no calls)
//
// Checks the response shape, pooling, the batch limit, long inputs (rejected or silently
// truncated), latency, determinism and the BGE query prefix, in at most MAX_CALLS requests (17 on
// 10 December 2026, when long inputs were truncated; about 66 neurons). Every input is synthetic
// and fictional. Prints only statuses, error codes, sanitised error messages, latency, header
// names, limit and usage header values, shapes and summary numbers (sizes, L2 norms, cosines):
// never the token, the account ID, input text or vector values. Results: docs/day1-results-embed.md.

const MODEL = "@cf/baai/bge-small-en-v1.5";
const DIMENSIONS = 384;
/** The query prefix DECISIONS.md section 6 names. */
const QUERY_PREFIX = "Represent this sentence for searching relevant passages: ";
/** BERT's 512 positions minus [CLS] and [SEP]. */
const CONTENT_TOKENS = 510;
const MAX_CALLS = 29;
const TIMEOUT_MS = 30_000;
/** Response headers whose values may be printed: limits, quotas and usage. */
const LIMIT_HEADER = /rate|limit|retry|quota|neuron|usage|remaining/i;
/** Prose prefixes, in words and punctuation marks, compared with the whole text. */
const PROSE_CUTS = [256, 400, 500, 505, 508, 509, 510, 511, 512, 520];
/** The table sweep compares prefixes of this many rows and more with the whole table. */
const FIRST_TABLE_ROWS = 8;

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID ?? "";
const apiToken = process.env.CLOUDFLARE_API_TOKEN ?? "";
const baseUrl = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai`;

type Vector = number[];
type Json = Record<string, unknown>;

interface ApiMessage {
  code: string;
  message: string;
}

interface Call {
  n: number;
  label: string;
  texts: number;
  /** 0 when no HTTP response arrived. */
  status: number;
  ms: number;
  success: boolean | null;
  failure: string;
  topKeys: string[];
  resultKeys: string[];
  shape: string;
  pooling: string;
  usage: string;
  vectors: Vector[] | null;
  errors: ApiMessage[];
  messages: ApiMessage[];
  headerNames: string[];
  limitHeaders: string[];
}

// ---------- Synthetic inputs (fictional) ----------

const SHORT_1 =
  "The lighthouse keeper on Varn Island records the tide height every morning at six.";
const SHORT_2 = "Orchard Lane Bakery sells dark rye bread only on Tuesdays and Fridays.";
const SHORT_3 = "The Meridian Choir rehearses in the old grain hall after the harvest fair.";

const PAIRS = [
  {
    question: "How often does the Varn Island ferry sail in winter?",
    answer:
      "From November to March the Varn Island ferry sails twice a day, at 07:30 and 16:00, weather permitting. Summer crossings run every hour.",
    distractor:
      "The Varn Island ferry was built at the Tessel Bay yard in 1962 and repainted blue and white in 2019. It carries forty cars.",
  },
  {
    question: "Who signed the renewal of the Orchard Lane lease?",
    answer:
      "The renewal of the Orchard Lane lease was signed by Mara Quill, acting director of Tessel Holdings, on 4 March, for a term of five years.",
    distractor:
      "The Orchard Lane premises have three floors: a bakery at street level, storage above it and a small flat at the top.",
  },
  {
    question: "At what temperature does Kestrel-9 coolant boil?",
    answer:
      "Kestrel-9 coolant boils at 187 degrees Celsius at sea-level pressure. It should be replaced every 18 months or after any leak.",
    distractor:
      "Kestrel-9 coolant is sold in green ten-litre drums and must be stored away from direct sunlight and open flames.",
  },
];

function pick(list: readonly string[], i: number): string {
  return list[i % list.length] ?? "";
}

/** `count` distinct one-sentence notices; `run` keeps the texts of different calls apart. */
function notices(count: number, run: string): string[] {
  const things = ["ferry", "bakery", "library", "clinic", "bridge", "market", "museum"];
  const places = ["Varn Island", "Orchard Lane", "Tessel Bay", "Mill Street", "Kestrel Ridge"];
  return Array.from(
    { length: count },
    (_, i) =>
      `Notice ${run}-${i + 1}: the ${pick(things, i)} at ${pick(places, i * 3)} reopens on day ${((i * 7) % 28) + 1} of the month.`,
  );
}

interface Table {
  text: string;
  /** rowEnds[k - 1] is the length of the first k complete rows. */
  rowEnds: number[];
}

function money(value: number): string {
  const [whole = "0", fraction = "0"] = value.toFixed(1).split(".");
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${fraction}`;
}

/** Rows like "Q3 2026: Revenue 1,284.5; Cost 902.1; Margin 29.8%", one a line, cut at maxChars. */
function numericTable(maxChars: number): Table {
  let text = "";
  const rowEnds: number[] = [];
  for (let year = 2018; year <= 2026; year += 1) {
    for (let quarter = 1; quarter <= 4; quarter += 1) {
      const i = (year - 2018) * 4 + quarter;
      const revenue = 980 + i * 21.7 + ((i * 37) % 11) * 4.3;
      const cost = revenue * (0.66 + ((i * 13) % 9) / 100);
      const margin = ((revenue - cost) / revenue) * 100;
      const row = `Q${quarter} ${year}: Revenue ${money(revenue)}; Cost ${money(cost)}; Margin ${margin.toFixed(1)}%`;
      text = text ? `${text}\n${row}` : row;
      if (text.length <= maxChars) rowEnds.push(text.length);
    }
  }
  if (text.length < maxChars) throw new Error("The table generator made too little text.");
  return { text: text.slice(0, maxChars), rowEnds };
}

interface Prose {
  text: string;
  /** unitEnds[n - 1] is the length of the first n words and punctuation marks. */
  unitEnds: number[];
}

interface Topic {
  adjs: string[];
  nouns: string[];
  verbs: string[];
  things: string[];
}

// Common words that should each be one token in the BERT uncased vocabulary, so a sentence of nine
// words and a full stop is ten tokens. The topic changes at 420 and 540 tokens, so the text on
// either side of token 510 differs.
const VILLAGE: Topic = {
  adjs: ["old", "small", "green", "quiet", "warm", "busy"],
  nouns: ["garden", "village", "house", "farm", "school", "market"],
  verbs: ["opened", "painted", "closed", "visited", "watched", "built"],
  things: ["gate", "window", "door", "wall", "road", "field"],
};
const SEA: Topic = {
  adjs: ["long", "white", "fast", "dark", "cold", "wide"],
  nouns: ["ship", "boat", "bay", "port", "island", "coast"],
  verbs: ["carried", "pulled", "crossed", "followed", "reached", "left"],
  things: ["wave", "sail", "rope", "fish", "storm", "light"],
};
const HILLS: Topic = {
  adjs: ["high", "blue", "bright", "deep", "clear", "still"],
  nouns: ["mountain", "valley", "forest", "lake", "river", "hill"],
  verbs: ["climbed", "found", "covered", "passed", "named", "held"],
  things: ["snow", "tree", "stone", "path", "bird", "cloud"],
};

function topicAt(units: number): Topic {
  if (units < 420) return VILLAGE;
  if (units < 540) return SEA;
  return HILLS;
}

function prose(minChars: number, seed: number): Prose {
  const sentences: string[] = [];
  let length = 0;
  for (let k = 0; length < minChars; k += 1) {
    const t = topicAt(k * 10);
    const sentence = `The ${pick(t.adjs, k + seed)} ${pick(t.nouns, k * 5 + seed)} ${pick(t.verbs, k * 7 + seed)} the ${pick(t.things, k * 3 + seed)} by the ${pick(t.nouns, k * 11 + seed + 1)}.`;
    sentences.push(sentence);
    length += sentence.length + 1;
  }
  const text = sentences.join(" ");
  const unitEnds = Array.from(
    text.matchAll(/[A-Za-z0-9]+|[^\sA-Za-z0-9]/g),
    (m) => (m.index ?? 0) + m[0].length,
  );
  return { text, unitEnds };
}

function prefix(p: Prose, units: number): string {
  return p.text.slice(0, p.unitEnds[units - 1] ?? p.text.length);
}

// ---------- Vector summaries ----------

function dot(a: Vector, b: Vector): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += (a[i] ?? 0) * (b[i] ?? 0);
  return sum;
}

function norm(v: Vector): number {
  return Math.sqrt(dot(v, v));
}

function cosine(a: Vector, b: Vector): number {
  return dot(a, b) / (norm(a) * norm(b));
}

function maxAbsDiff(a: Vector, b: Vector): number {
  let max = 0;
  for (let i = 0; i < a.length; i += 1) max = Math.max(max, Math.abs((a[i] ?? 0) - (b[i] ?? 0)));
  return max;
}

function identical(a: Vector, b: Vector): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** 1 - cosine for pairs of identical inputs (checks 1, 5 and 6). */
const noise: number[] = [];
let sameEpsilon = 1e-6;

function recordNoise(a: Vector | undefined, b: Vector | undefined): void {
  if (a && b) noise.push(1 - cosine(a, b));
}

function same(a: Vector | undefined, b: Vector | undefined): boolean {
  if (!a || !b) return false;
  return identical(a, b) || 1 - cosine(a, b) < sameEpsilon;
}

function compare(a: Vector | undefined, b: Vector | undefined): string {
  if (!a || !b) return "n/a (a vector is missing)";
  const c = cosine(a, b);
  return `cos ${c.toFixed(6)} (1 - cos ${(1 - c).toExponential(2)}), max |diff| ${maxAbsDiff(a, b).toExponential(2)}, bitwise identical ${identical(a, b)}`;
}

function fixed(value: number | undefined, digits = 6): string {
  return value === undefined || Number.isNaN(value) ? "n/a" : value.toFixed(digits);
}

// ---------- Responses ----------

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

/** True when `message` repeats 32 or more consecutive characters of an input. */
function echoesInput(message: string, inputs: readonly string[]): boolean {
  const haystack = message.toLowerCase();
  for (const input of inputs) {
    const lower = input.toLowerCase();
    for (let i = 0; i + 24 <= lower.length; i += 8) {
      if (haystack.includes(lower.slice(i, i + 24))) return true;
    }
  }
  return false;
}

/** Error text without secrets or echoed input, clipped. */
function sanitize(message: string, inputs: readonly string[]): string {
  let text = message;
  for (const secret of [apiToken, accountId]) {
    if (secret) text = text.split(secret).join("<redacted>");
  }
  if (echoesInput(text, inputs)) return `<withheld: it repeats input text; ${text.length} chars>`;
  return clip(text, 240);
}

function readMessages(value: unknown, inputs: readonly string[]): ApiMessage[] {
  if (!Array.isArray(value)) return [];
  return value.map((item: unknown) =>
    isRecord(item)
      ? { code: String(item.code ?? "none"), message: sanitize(String(item.message ?? ""), inputs) }
      : { code: "none", message: sanitize(String(item), inputs) },
  );
}

function readVectors(data: unknown): Vector[] | null {
  if (!Array.isArray(data)) return null;
  const vectors: Vector[] = [];
  for (const row of data) {
    if (!Array.isArray(row) || !row.every((x: unknown) => typeof x === "number")) return null;
    vectors.push(row as number[]);
  }
  return vectors;
}

function describeUsage(value: unknown): string {
  if (!isRecord(value)) return "";
  return Object.entries(value)
    .filter(([, v]) => typeof v === "number")
    .map(([k, v]) => `${k}=${v}`)
    .join(", ");
}

const SCHEMA_FACTS = [
  "type",
  "enum",
  "default",
  "minItems",
  "maxItems",
  "minLength",
  "maxLength",
  "minimum",
  "maximum",
];

function schemaFacts(node: Json): string {
  const facts = SCHEMA_FACTS.filter((key) => key in node).map(
    (key) => `${key} ${JSON.stringify(node[key])}`,
  );
  if (isRecord(node.items)) facts.push(`items {${schemaFacts(node.items)}}`);
  for (const key of ["oneOf", "anyOf"]) {
    const variants = node[key];
    if (!Array.isArray(variants)) continue;
    const parts = variants.map((v: unknown) => (isRecord(v) ? `{${schemaFacts(v)}}` : "?"));
    facts.push(`${key} [${parts.join(" | ")}]`);
  }
  if (isRecord(node.properties)) facts.push(`properties ${Object.keys(node.properties).join("/")}`);
  if (Array.isArray(node.required)) facts.push(`required ${JSON.stringify(node.required)}`);
  return facts.join(", ");
}

/** A summary of a JSON schema: facts and descriptions per property, never the whole body. */
function describeSchema(label: string, node: unknown, depth: number): void {
  if (!isRecord(node) || depth > 6) return;
  const pad = "  ".repeat(depth);
  console.log(`${pad}${label}: ${schemaFacts(node)}`);
  if (typeof node.description === "string") {
    console.log(`${pad}  description: ${clip(node.description, 300)}`);
  }
  if (isRecord(node.properties)) {
    for (const [name, child] of Object.entries(node.properties)) {
      describeSchema(name, child, depth + 1);
    }
  }
  for (const key of ["oneOf", "anyOf"]) {
    const variants = node[key];
    if (!Array.isArray(variants)) continue;
    for (const [i, variant] of variants.entries()) {
      if (isRecord(variant) && isRecord(variant.properties)) {
        describeSchema(`${key}[${i}]`, variant, depth + 1);
      }
    }
  }
  if (isRecord(node.items) && isRecord(node.items.properties)) {
    describeSchema("items", node.items, depth + 1);
  }
}

// ---------- Calls ----------

let callCount = 0;
const calls: Call[] = [];

async function request(
  label: string,
  path: string,
  body: Json | null,
  inputs: readonly string[],
): Promise<{ call: Call; json: unknown }> {
  if (callCount >= MAX_CALLS)
    throw new Error(`Stopped: the budget of ${MAX_CALLS} calls is spent.`);
  callCount += 1;
  const call: Call = {
    n: callCount,
    label,
    texts: inputs.length,
    status: 0,
    ms: 0,
    success: null,
    failure: "",
    topKeys: [],
    resultKeys: [],
    shape: "",
    pooling: "",
    usage: "",
    vectors: null,
    errors: [],
    messages: [],
    headerNames: [],
    limitHeaders: [],
  };
  calls.push(call);
  const headers: Record<string, string> = { Authorization: `Bearer ${apiToken}` };
  if (body) headers["Content-Type"] = "application/json";
  const started = performance.now();
  let json: unknown = null;
  try {
    const response = await fetch(`${baseUrl}${path}`, {
      method: body ? "POST" : "GET",
      headers,
      body: body ? JSON.stringify(body) : null,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const raw = await response.text();
    call.ms = Math.round(performance.now() - started);
    call.status = response.status;
    call.headerNames = [...response.headers.keys()].sort();
    call.limitHeaders = [...response.headers.entries()]
      .filter(([name]) => LIMIT_HEADER.test(name))
      .map(([name, value]) => `${name}=${clip(value, 80)}`);
    try {
      json = JSON.parse(raw);
    } catch {
      const type = response.headers.get("content-type") ?? "no content type";
      call.failure = `the body is not JSON (${type}, ${raw.length} chars)`;
    }
  } catch (err) {
    call.ms = Math.round(performance.now() - started);
    const cause = err instanceof Error && isRecord(err.cause) ? err.cause.code : undefined;
    const name = err instanceof Error ? err.name : "unknown error";
    call.failure = typeof cause === "string" ? `${name} (${cause})` : name;
  }
  if (isRecord(json)) {
    call.topKeys = Object.keys(json);
    call.success = typeof json.success === "boolean" ? json.success : null;
    call.errors = readMessages(json.errors, inputs);
    call.messages = readMessages(json.messages, inputs);
    const result = isRecord(json.result) ? json.result : null;
    if (result) {
      call.resultKeys = Object.keys(result);
      call.shape = JSON.stringify(result.shape ?? null);
      call.pooling = typeof result.pooling === "string" ? result.pooling : "(absent)";
      call.usage = describeUsage(result.usage);
    }
    call.vectors = readVectors(result ? result.data : json.data);
  }
  return { call, json };
}

function printCall(call: Call, detail = false): void {
  const outcome = call.status ? `HTTP ${call.status}` : `no response (${call.failure})`;
  console.log(
    `\n[${call.n}] ${call.label}: ${call.texts} text(s), ${outcome}, ${call.ms} ms, success ${call.success}`,
  );
  if (call.status && call.failure) console.log(`    ${call.failure}`);
  for (const e of call.errors) console.log(`    error code ${e.code}: ${e.message}`);
  for (const m of call.messages) console.log(`    message code ${m.code}: ${m.message}`);
  if (detail) {
    console.log(`    top-level keys: ${call.topKeys.join(", ") || "(none)"}`);
    console.log(`    result keys: ${call.resultKeys.join(", ") || "(none)"}`);
    console.log(`    response header names: ${call.headerNames.join(", ")}`);
  }
  if (call.limitHeaders.length > 0) {
    console.log(`    limit or usage headers: ${call.limitHeaders.join("; ")}`);
  }
  if (call.usage) console.log(`    result.usage: ${call.usage}`);
  const vectors = call.vectors;
  if (!vectors) return;
  const dimensions = [...new Set(vectors.map((v) => v.length))].join(", ");
  const finite = vectors.every((v) => v.every(Number.isFinite));
  const norms = vectors.map(norm);
  console.log(
    `    shape ${call.shape}, pooling echo ${call.pooling}, ${vectors.length} vectors for ${call.texts} inputs, dimensions ${dimensions} (expected ${DIMENSIONS}), all finite ${finite}`,
  );
  console.log(
    `    L2 norm: first ${fixed(norms[0])}, min ${fixed(Math.min(...norms))}, max ${fixed(Math.max(...norms))}`,
  );
}

async function embed(
  label: string,
  texts: readonly string[],
  options: Json = { pooling: "cls" },
  detail = false,
): Promise<Call> {
  const { call } = await request(label, `/run/${MODEL}`, { text: texts, ...options }, texts);
  printCall(call, detail);
  return call;
}

function accepted(call: Call): boolean {
  return call.vectors !== null && call.vectors.length === call.texts;
}

/** A length rejection, as opposed to a quota, capacity or network failure. */
function rejected(call: Call): boolean {
  return call.status >= 400 && call.status < 500 && call.status !== 429;
}

// ---------- Long-input analyses ----------

interface SweepItem {
  name: string;
  p: Prose;
  alone: Call;
}

/** Embeds each accepted prose text with its prefixes in one call and finds the shortest equal one. */
async function proseSweep(items: SweepItem[], options: Json, label: string): Promise<void> {
  const texts: string[] = [];
  const plan: { item: SweepItem; wholeAt: number; cuts: { units: number; at: number }[] }[] = [];
  for (const item of items) {
    const wholeAt = texts.push(item.p.text) - 1;
    const cuts: { units: number; at: number }[] = [];
    for (const units of PROSE_CUTS) {
      if (units < item.p.unitEnds.length) {
        cuts.push({ units, at: texts.push(prefix(item.p, units)) - 1 });
      }
    }
    plan.push({ item, wholeAt, cuts });
  }
  const call = await embed(label, texts, options);
  const vectors = call.vectors;
  if (!vectors || !accepted(call)) return;
  for (const { item, wholeAt, cuts } of plan) {
    const whole = vectors[wholeAt];
    console.log(
      `    ${item.name} (${item.p.unitEnds.length} words and marks), this call vs alone: ${compare(whole, item.alone.vectors?.[0])}`,
    );
    let first = 0;
    for (const cut of cuts) {
      const v = vectors[cut.at];
      console.log(`    ${item.name}, first ${cut.units} vs whole: ${compare(v, whole)}`);
      if (!first && same(v, whole)) first = cut.units;
    }
    console.log(
      first
        ? `    => the whole ${item.name} embeds like its first ${first} words and marks`
        : `    => no prefix of the ${item.name} up to ${PROSE_CUTS.at(-1)} words and marks embeds like the whole text`,
    );
  }
}

/** Rejection mode: is the prose accepted up to 510 words and marks and refused just above? */
async function proseBoundary(p: Prose): Promise<Vector | undefined> {
  const at510 = await embed(
    `4. boundary: first ${CONTENT_TOKENS} words and marks of the 6,000-char prose`,
    [prefix(p, CONTENT_TOKENS)],
  );
  let last = await embed(`4. boundary: first ${CONTENT_TOKENS + 1} words and marks`, [
    prefix(p, CONTENT_TOKENS + 1),
  ]);
  for (const units of [600, 1000]) {
    if (!accepted(last) || units >= p.unitEnds.length) break;
    last = await embed(`4. boundary: first ${units} words and marks`, [prefix(p, units)]);
  }
  return at510.vectors?.[0];
}

/** Embeds the table with its row prefixes in one call and finds the shortest equal prefix. */
async function tableSweep(t: Table, options: Json, label: string, alone: Call | null) {
  const texts = [t.text];
  const counts: number[] = [];
  for (let rows = FIRST_TABLE_ROWS; rows <= t.rowEnds.length; rows += 1) {
    texts.push(t.text.slice(0, t.rowEnds[rows - 1]));
    counts.push(rows);
  }
  const call = await embed(label, texts, options);
  const vectors = call.vectors;
  if (!vectors || !accepted(call)) return;
  const whole = vectors[0];
  if (alone) {
    console.log(`    whole table, this call vs alone: ${compare(whole, alone.vectors?.[0])}`);
  }
  let boundary = 0;
  for (const [i, rows] of counts.entries()) {
    const v = vectors[i + 1];
    console.log(
      `    first ${rows} rows (${t.rowEnds[rows - 1]} chars) vs whole table: ${compare(v, whole)}`,
    );
    if (!boundary && same(v, whole)) boundary = rows;
  }
  if (boundary > FIRST_TABLE_ROWS) {
    const below = t.rowEnds[boundary - 2] ?? 0;
    const at = t.rowEnds[boundary - 1] ?? 0;
    console.log(
      `    => the whole table embeds like its first ${boundary} rows, so token ${CONTENT_TOKENS} falls inside row ${boundary}`,
    );
    console.log(
      `    => ${CONTENT_TOKENS} tokens span ${below} to ${at} chars: ${(below / CONTENT_TOKENS).toFixed(2)} to ${(at / CONTENT_TOKENS).toFixed(2)} chars a token, ${(CONTENT_TOKENS / boundary).toFixed(1)} to ${(CONTENT_TOKENS / (boundary - 1)).toFixed(1)} tokens a row`,
    );
  } else if (boundary === FIRST_TABLE_ROWS) {
    console.log(`    => even the first ${FIRST_TABLE_ROWS} rows embed like the whole table`);
  } else {
    console.log(
      "    => no row prefix embeds like the whole table: the table was not cut (it fits), or the cut is not a clean prefix",
    );
  }
}

/** Rejection mode without truncate_inputs: bisect the row count to the largest accepted prefix. */
async function tableBoundary(t: Table): Promise<void> {
  let ok = 0;
  let refused = t.rowEnds.length + 1; // the whole table, with its cut last row
  for (let probe = 0; probe < 5 && refused - ok > 1; probe += 1) {
    const rows = Math.floor((ok + refused) / 2);
    const call = await embed(`4. table boundary: first ${rows} rows`, [
      t.text.slice(0, t.rowEnds[rows - 1]),
    ]);
    if (accepted(call)) ok = rows;
    else if (rejected(call)) refused = rows;
    else break;
  }
  const refusedText =
    refused > t.rowEnds.length
      ? "the whole table"
      : `${refused} rows (${t.rowEnds[refused - 1] ?? 0} chars)`;
  console.log(
    `    => largest accepted: ${ok} rows (${t.rowEnds[ok - 1] ?? 0} chars); smallest refused: ${refusedText}`,
  );
}

// ---------- Run ----------

const table = numericTable(1800);
const shortProse = prose(3000, 1);
const longProse = prose(6000, 2);

console.log(`smoke-embed: ${MODEL}, ${new Date().toISOString()}`);
console.log(
  `inputs: table ${table.text.length} chars in ${table.rowEnds.length} complete rows; prose ${shortProse.text.length} chars, ${shortProse.unitEnds.length} words and marks; prose ${longProse.text.length} chars, ${longProse.unitEnds.length} words and marks`,
);
if (process.argv.includes("--plan")) process.exit(0);

const missing = [
  ["CLOUDFLARE_ACCOUNT_ID", accountId],
  ["CLOUDFLARE_API_TOKEN", apiToken],
]
  .filter(([, value]) => !value)
  .map(([name]) => name);
if (missing.length > 0) {
  console.error(`Missing environment variables: ${missing.join(", ")}. Nothing was called.`);
  process.exit(1);
}

// 0. The model's published input and output schema (no inference).
const schema = await request(
  "0. model schema",
  `/models/schema?model=${encodeURIComponent(MODEL)}`,
  null,
  [],
);
printCall(schema.call);
let schemaHasTruncate = false;
if (isRecord(schema.json) && isRecord(schema.json.result)) {
  describeSchema("input", schema.json.result.input, 2);
  describeSchema("output", schema.json.result.output, 2);
  schemaHasTruncate = JSON.stringify(schema.json.result.input ?? null).includes(
    '"truncate_inputs"',
  );
}
console.log(`    the input schema names truncate_inputs: ${schemaHasTruncate}`);

// 1. Response shape.
const basicTexts = [SHORT_1, SHORT_2, SHORT_3, SHORT_1];
const shape = await embed(
  "1. shape: 4 short texts (the 4th repeats the 1st), pooling cls",
  basicTexts,
  { pooling: "cls" },
  true,
);
if (!accepted(shape)) {
  console.log("\nStopped: the first embedding call failed, so later checks would repeat it.");
  process.exit(1);
}

// 2. Pooling: cls against the default.
const byDefault = await embed("2. pooling: the same 4 texts, no pooling field", basicTexts, {});
let mean = byDefault;
if (byDefault.pooling !== "mean") {
  mean = await embed("2b. pooling: the same 4 texts, pooling mean", basicTexts, {
    pooling: "mean",
  });
}
for (let i = 0; i < 3; i += 1) {
  console.log(
    `    text ${i + 1}, cls vs no pooling field: ${compare(shape.vectors?.[i], byDefault.vectors?.[i])}`,
  );
  if (mean !== byDefault) {
    console.log(
      `    text ${i + 1}, no pooling field vs mean: ${compare(byDefault.vectors?.[i], mean.vectors?.[i])}`,
    );
  }
}

// 6. Determinism: across calls and within one call.
const again = await embed("6. determinism: the same 4 texts, pooling cls, again", basicTexts);
for (let i = 0; i < 3; i += 1) {
  console.log(
    `    text ${i + 1}, first call vs second call: ${compare(shape.vectors?.[i], again.vectors?.[i])}`,
  );
  recordNoise(shape.vectors?.[i], again.vectors?.[i]);
}
console.log(
  `    text 1 vs its repeat in the same call: ${compare(shape.vectors?.[0], shape.vectors?.[3])}`,
);
recordNoise(shape.vectors?.[0], shape.vectors?.[3]);

// 5. Latency, and 3. the batch limit.
const alone = await embed("5. latency: 1 text (text 1 alone), run 1", [SHORT_1]);
console.log(
  `    text 1 alone vs text 1 in the batch of 4: ${compare(alone.vectors?.[0], shape.vectors?.[0])}`,
);
recordNoise(alone.vectors?.[0], shape.vectors?.[0]);
await embed("5. latency: 1 text, run 2", notices(1, "b"));
await embed("5. latency: 25 texts, run 1", notices(25, "c"));
await embed("5. latency: 25 texts, run 2", notices(25, "d"));
await embed("3 and 5. batch limit and latency: 100 texts, run 1", notices(100, "e"));
await embed("3 and 5. batch limit and latency: 100 texts, run 2", notices(100, "f"));
await embed("3. batch limit: 101 texts", notices(101, "g"));

const noiseFloor = noise.length > 0 ? Math.max(...noise) : 0;
sameEpsilon = Math.max(1e-6, noiseFloor * 10);
console.log(
  `\nnoise floor (largest 1 - cos between identical inputs): ${noiseFloor.toExponential(2)}; "same" means 1 - cos below ${sameEpsilon.toExponential(2)} or bitwise identical`,
);

// 4. Long inputs: accepted or refused, and silently truncated or not.
const tableAlone = await embed("4. long input: numeric table, 1,800 chars", [table.text]);
const shortAlone = await embed("4. long input: prose, about 3,000 chars", [shortProse.text]);
const longAlone = await embed("4. long input: prose, about 6,000 chars", [longProse.text]);

const sweepItems: SweepItem[] = [];
if (accepted(shortAlone)) {
  sweepItems.push({ name: "3,000-char prose", p: shortProse, alone: shortAlone });
}
if (accepted(longAlone)) {
  sweepItems.push({ name: "6,000-char prose", p: longProse, alone: longAlone });
}
if (sweepItems.length > 0) {
  await proseSweep(
    sweepItems,
    { pooling: "cls" },
    "4. truncation: prose vs its prefixes, one call",
  );
}
if (!accepted(longAlone)) {
  const at510 = await proseBoundary(longProse);
  if (schemaHasTruncate) {
    const cut = await embed(
      "4. long input: 6,000-char prose, truncate_inputs true",
      [longProse.text],
      { pooling: "cls", truncate_inputs: true },
    );
    console.log(
      `    truncate_inputs true vs first ${CONTENT_TOKENS} words and marks: ${compare(cut.vectors?.[0], at510)}`,
    );
  }
} else if (schemaHasTruncate) {
  const strict = await embed(
    "4. long input: 6,000-char prose, truncate_inputs false",
    [longProse.text],
    { pooling: "cls", truncate_inputs: false },
  );
  console.log(
    `    truncate_inputs false vs no truncate_inputs field: ${compare(strict.vectors?.[0], longAlone.vectors?.[0])}`,
  );
}
if (accepted(tableAlone)) {
  await tableSweep(
    table,
    { pooling: "cls" },
    "4. truncation: table vs its row prefixes, one call",
    tableAlone,
  );
} else if (schemaHasTruncate) {
  await tableSweep(
    table,
    { pooling: "cls", truncate_inputs: true },
    "4. truncation: table vs its row prefixes, truncate_inputs true",
    null,
  );
} else {
  await tableBoundary(table);
}

// 7. Query prefix: questions with and without it against answers and same-topic distractors.
const questions = PAIRS.map((pair) => pair.question);
const passages = [...PAIRS.map((pair) => pair.answer), ...PAIRS.map((pair) => pair.distractor)];
const queryCall = await embed(
  "7. query prefix: 3 questions plain and prefixed, 3 answers, 3 same-topic distractors",
  [...questions, ...questions.map((q) => `${QUERY_PREFIX}${q}`), ...passages],
);
const qv = queryCall.vectors;
if (qv && accepted(queryCall)) {
  const passageVectors = qv.slice(6);
  for (const [variant, offset] of [
    ["plain", 0],
    ["prefixed", 3],
  ] as const) {
    let answerSum = 0;
    let marginSum = 0;
    for (let i = 0; i < PAIRS.length; i += 1) {
      const q = qv[offset + i];
      if (!q) continue;
      const scores = passageVectors.map((p) => cosine(q, p));
      const answer = scores[i] ?? Number.NaN;
      const distractor = scores[i + PAIRS.length] ?? Number.NaN;
      const others = scores.filter((_, j) => j !== i);
      const bestOther = Math.max(...others);
      const rank = 1 + others.filter((s) => s > answer).length;
      answerSum += answer;
      marginSum += answer - bestOther;
      console.log(
        `    pair ${i + 1}, ${variant}: answer ${fixed(answer, 4)}, same-topic distractor ${fixed(distractor, 4)}, best other passage ${fixed(bestOther, 4)}, margin ${fixed(answer - bestOther, 4)}, answer rank ${rank} of ${scores.length}`,
      );
    }
    console.log(
      `    ${variant}: mean answer cos ${fixed(answerSum / PAIRS.length, 4)}, mean margin ${fixed(marginSum / PAIRS.length, 4)}`,
    );
  }
}

console.log("\nCalls:");
for (const c of calls) {
  const outcome = c.status ? `HTTP ${c.status}` : "no response";
  console.log(`    [${c.n}] ${c.label}: ${c.texts} text(s), ${outcome}, ${c.ms} ms`);
}
console.log(`\n${callCount} calls made (limit ${MAX_CALLS}).`);
