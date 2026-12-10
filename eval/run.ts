// Golden-set evaluation against a running SourceLens API (IMPLEMENTATION.md 13, DECISIONS.md 16
// phase 6). See eval/README.md.
//
//   npm run eval -- --target prod
//   npm run eval -- --target local --only prose-01,unans-01
//
// The script behaves like three ordinary signed-in users: it uploads through the public routes,
// waits for the API's own job runner, asks over POST /ask and reads the answers as the browser
// does. The admin client is used for four things only: creating the test users, reading the
// stored passages behind citations, summing model_usage, and removing a user when DELETE /account
// is not accepted. It prints ids, statuses, counts and timings; never a question, an answer, a
// token, a key or a signed URL.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type CompleteUploadResponse, type DocumentSummary, PLAN_LIMITS } from "@sourcelens/shared";
import type { SupabaseClient } from "@supabase/supabase-js";
import { type GoldenFile, type GoldenItem, loadGolden } from "./golden.schema.js";
import { ApiClient, ApiError, type AskResult } from "./lib/api.js";
import {
  PLANTED_INSTRUCTION_PAGES,
  type ResolvedDocument,
  resolveDocuments,
} from "./lib/documents.js";
import {
  type Options,
  parseArgs,
  planUsers,
  selectItems,
  USAGE,
  type UserPlan,
} from "./lib/plan.js";
import { renderReport } from "./lib/report.js";
import { checkCitation, computeGates, countOutcomes } from "./lib/score.js";
import {
  adminClient,
  adminDeleteUser,
  createTestUser,
  loadEnv,
  loadPassages,
  putSignedUpload,
  signIn,
  sumCost,
  supabaseIsLocal,
  testEmail,
  userExists,
} from "./lib/supabase.js";
import type { ActiveVersion, QuestionRecord, RunResults, UserReport } from "./lib/types.js";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const READY_TIMEOUT_MS = 10 * 60_000;
const POLL_MS = 3_000;
/** The API's own deadline is 45 s; the client gives up well after it. */
const ASK_TIMEOUT_MS = 90_000;
const MAX_RATE_LIMIT_RETRIES = 3;
/** A Retry-After longer than this is a daily limit, not a rate limit: do not wait for it. */
const MAX_RETRY_AFTER_S = 120;
/** Assumed cost of the next question until one has been measured (DECISIONS.md plans $0.40 for 30). */
const DEFAULT_QUESTION_USD = 0.02;
const PURGE_WAIT_MS = 45_000;
const COMPLETE_ATTEMPTS = 4;
const COMPLETE_RETRY_MS = 2_000;
/** Bucket used by the admin fallback when no upload told us the bucket name. */
const DEFAULT_BUCKET = "documents";

const say = (line: string) => console.log(line);

const errorName = (err: unknown): string => {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message.length <= 200 ? err.message : err.name;
  return "unknown error";
};

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((done, fail) => {
    if (signal.aborted) {
      fail(new DOMException("aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      done();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      fail(new DOMException("aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** `20261210T083012Z`: safe in a file name and, lower-cased, in an email address. */
function utcStamp(date: Date): string {
  return `${date.toISOString().slice(0, 19).replace(/[-:]/g, "")}Z`;
}

interface LiveUser {
  n: number;
  id: string;
  email: string;
  password: string;
  client: ApiClient | null;
  bucket: string;
  report: UserReport;
}

interface Run {
  opts: Options;
  admin: SupabaseClient;
  golden: GoldenFile;
  docs: Map<string, ResolvedDocument>;
  results: RunResults;
  records: Map<string, QuestionRecord>;
  stamp: string;
  /** Aborted by Ctrl-C: every request and wait of the main flow stops. Cleanup does not use it. */
  abort: AbortController;
  live: Map<number, LiveUser>;
  /** Set when asking must stop for the rest of the run, with the reason recorded on each question. */
  stopReason: string | null;
  asked: number;
  lastWindowUsd: number;
  maxQuestionUsd: number;
}

function emptyRecord(item: GoldenItem, user: number | null): QuestionRecord {
  return {
    item,
    user,
    askedAt: null,
    outcome: "not_run",
    notRunReason: "not reached",
    refusal: null,
    rateLimitRetries: 0,
    runId: null,
    conversationId: null,
    events: [],
    invalidEvents: 0,
    terminal: null,
    timingsMs: { headers: null, firstEvent: null, firstStep: null, terminal: null, done: null },
    serverTimingsMs: null,
    provenance: null,
    segments: [],
    citations: [],
    citationChecks: [],
    activeVersions: {},
    instructionPages: null,
    plantedPages: PLANTED_INSTRUCTION_PAGES[item.document] ?? [],
    costUsd: null,
  };
}

// ---------- Documents ----------

function describe(doc: DocumentSummary | undefined): string {
  if (!doc) return "missing";
  const pending = doc.pendingVersion;
  if (pending) {
    const p = pending.progress;
    const progress = p ? ` ${p.stage} ${p.pagesDone}/${p.pagesTotal ?? "?"}` : "";
    const wait = p?.waitReason ? ` waiting:${p.waitReason}` : "";
    return `v${pending.versionNo} ${pending.status}${progress}${wait}`;
  }
  if (doc.activeVersion) return `v${doc.activeVersion.versionNo} ${doc.activeVersion.status}`;
  return "no version";
}

/**
 * Polls GET /documents until every wanted document has a ready active version (the named version,
 * when one is given). Indexing is done by the API's job runner; this only watches. Throws when a
 * version fails or after ten minutes.
 */
async function waitUntilReady(
  run: Run,
  user: LiveUser,
  client: ApiClient,
  wanted: { key: string; documentId: string; versionId?: string }[],
): Promise<DocumentSummary[]> {
  const started = Date.now();
  let lastLine = "";
  let lastPrint = 0;
  for (;;) {
    const documents = await client.listDocuments(run.abort.signal);
    const parts: string[] = [];
    let ready = 0;
    for (const want of wanted) {
      const doc = documents.find((d) => d.id === want.documentId);
      parts.push(`${want.key}=${describe(doc)}`);
      const pending = doc?.pendingVersion;
      if (pending?.status === "failed" && (!want.versionId || pending.id === want.versionId)) {
        throw new Error(`${want.key}: indexing failed (${pending.errorCode ?? "no code"})`);
      }
      const active = doc?.activeVersion;
      if (active?.status === "ready" && (!want.versionId || active.id === want.versionId)) {
        ready += 1;
      }
    }
    const waited = Date.now() - started;
    const line = parts.join(", ");
    if (line !== lastLine || Date.now() - lastPrint >= 15_000) {
      say(
        `user ${user.n}: documents ${ready}/${wanted.length} ready after ${Math.round(waited / 1000)} s: ${line}`,
      );
      lastLine = line;
      lastPrint = Date.now();
    }
    if (ready === wanted.length) return documents;
    if (waited > READY_TIMEOUT_MS) {
      throw new Error(`documents not ready after ${READY_TIMEOUT_MS / 60_000} minutes`);
    }
    await sleep(POLL_MS, run.abort.signal);
  }
}

async function pdfBytes(path: string): Promise<Uint8Array<ArrayBuffer>> {
  const file = await readFile(path);
  const bytes = new Uint8Array(new ArrayBuffer(file.byteLength));
  bytes.set(file);
  return bytes;
}

/**
 * POST complete. Storage can take a moment to show an object that was just written; until then
 * the API answers 409 conflict ("not finished uploading"). That one answer is retried a few times.
 */
async function completeUpload(
  run: Run,
  client: ApiClient,
  documentId: string,
  versionId: string,
): Promise<CompleteUploadResponse> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await client.completeUpload(documentId, versionId, run.abort.signal);
    } catch (err) {
      const notStoredYet =
        err instanceof ApiError && err.refusal.status === 409 && err.refusal.code === "conflict";
      if (!notStoredYet || attempt >= COMPLETE_ATTEMPTS) throw err;
      await sleep(COMPLETE_RETRY_MS, run.abort.signal);
    }
  }
}

/** The real upload flow: POST /documents, PUT to the signed upload, POST complete. */
async function uploadDocument(
  run: Run,
  user: LiveUser,
  client: ApiClient,
  doc: Extract<ResolvedDocument, { kind: "fixture" }>,
): Promise<{ documentId: string; versionId: string }> {
  const bytes = await pdfBytes(doc.path);
  const created = await client.createDocument(
    { fileName: doc.fileName, byteSize: bytes.byteLength, contentType: "application/pdf" },
    run.abort.signal,
  );
  user.bucket = created.upload.bucket;
  await putSignedUpload(created.upload, bytes);
  const done = await completeUpload(run, client, created.documentId, created.versionId);
  say(
    `user ${user.n}: uploaded ${doc.key} (${bytes.byteLength} bytes) document ${created.documentId} version ${created.versionId} ${done.outcome}`,
  );
  return { documentId: created.documentId, versionId: created.versionId };
}

/** POST /documents/:id/versions, PUT, complete, then wait until the new version is the active one. */
async function replaceDocument(
  run: Run,
  user: LiveUser,
  client: ApiClient,
  doc: Extract<ResolvedDocument, { kind: "fixture" }>,
  documentId: string,
): Promise<void> {
  if (!doc.v2Path) throw new Error(`${doc.key}: the golden set names no version 2 file`);
  const bytes = await pdfBytes(doc.v2Path);
  const created = await client.createVersion(
    documentId,
    { fileName: basename(doc.v2Path), byteSize: bytes.byteLength, contentType: "application/pdf" },
    run.abort.signal,
  );
  await putSignedUpload(created.upload, bytes);
  const done = await completeUpload(run, client, documentId, created.versionId);
  if (done.outcome !== "queued") {
    throw new Error(`${doc.key}: version 2 was not queued (${done.outcome})`);
  }
  say(`user ${user.n}: uploaded ${doc.key} version ${created.versionNo} (${created.versionId})`);
  await waitUntilReady(run, user, client, [
    { key: doc.key, documentId, versionId: created.versionId },
  ]);
  const entry = user.report.documents.find((d) => d.documentId === documentId);
  if (entry) {
    entry.versionId = created.versionId;
    entry.versionNo = created.versionNo;
  }
}

// ---------- Spend ----------

/**
 * True when the next question may be asked. Fails closed: when model_usage cannot be read, asking
 * stops. The total is every row created since the run started, so indexing, briefs and other
 * callers in the window count against the cap too.
 */
async function withinBudget(run: Run): Promise<boolean> {
  try {
    const spend = run.results.spend;
    const window = (await sumCost(run.admin, { since: spend.windowStart })).totalUsd;
    spend.windowTotalUsd = window;
    // The day total is counted by the database's clock, so its growth also catches rows that a
    // skewed local clock would leave out of the window. The larger figure is held to the cap.
    let totalUsd = window;
    if (spend.dayTotalBeforeUsd !== null) {
      const day = (await sumCost(run.admin, { day: spend.windowStart.slice(0, 10) })).totalUsd;
      totalUsd = Math.max(window, day - spend.dayTotalBeforeUsd);
    }
    spend.runningTotalUsd = totalUsd;
    if (run.asked > 0) {
      run.maxQuestionUsd = Math.max(run.maxQuestionUsd, totalUsd - run.lastWindowUsd);
    }
    run.lastWindowUsd = totalUsd;
    const next = Math.max(DEFAULT_QUESTION_USD, run.maxQuestionUsd);
    if (totalUsd + next > run.opts.maxUsd) {
      run.results.spend.stoppedByCap = true;
      run.stopReason = `spend cap: $${totalUsd.toFixed(4)} spent, next question assumed $${next.toFixed(4)}, cap $${run.opts.maxUsd.toFixed(2)}`;
      say(`stopping: ${run.stopReason}`);
      return false;
    }
    return true;
  } catch (err) {
    run.stopReason = `spend could not be read (${errorName(err)})`;
    say(`stopping: ${run.stopReason}`);
    return false;
  }
}

// ---------- Asking ----------

function applyResult(record: QuestionRecord, result: AskResult): void {
  record.runId = result.runId;
  record.conversationId = result.conversationId;
  record.events = result.events;
  record.invalidEvents = result.invalidEvents;
  record.terminal = result.terminal;
  record.timingsMs = result.timingsMs;
  record.serverTimingsMs = result.serverTimingsMs;
  record.refusal = result.refusal;
  record.notRunReason = null;
  if (result.refusal) {
    record.outcome = "refused";
  } else if (result.terminal?.type === "answer") {
    record.outcome = "answered";
    record.provenance = result.terminal.answer.provenance;
    record.segments = result.terminal.answer.segments;
    record.citations = result.terminal.answer.citations;
  } else if (result.terminal?.type === "abstain") {
    record.outcome = "abstained";
  } else if (result.terminal?.type === "error") {
    record.outcome = "error";
  } else {
    record.outcome = "no_terminal";
    // An answer the local shared schema rejects is dropped by the parser and lands here: say so,
    // because it means the deployed API and packages/shared/dist are different versions.
    record.notRunReason =
      result.failure ??
      (result.invalidEvents > 0
        ? `no terminal event; ${result.invalidEvents} events failed the shared schema (is packages/shared built from the deployed commit?)`
        : "the stream ended without a terminal event");
  }
  // An event the shared schema rejects is a broken contract: the question is not a measurement.
  if (
    result.invalidEvents > 0 &&
    (record.outcome === "answered" || record.outcome === "abstained")
  ) {
    record.outcome = "error";
    record.notRunReason = `${result.invalidEvents} events failed the shared schema`;
  }
}

async function askItem(
  run: Run,
  user: LiveUser,
  client: ApiClient,
  item: GoldenItem,
  documentIds: Map<string, string>,
  pace: { lastAskAt: number },
): Promise<void> {
  const record = run.records.get(item.id) as QuestionRecord;
  const index = [...run.records.keys()].indexOf(item.id) + 1;
  const label = `q ${index}/${run.records.size} ${item.id} user ${user.n}`;
  if (run.stopReason) {
    record.notRunReason = run.stopReason;
    return;
  }
  if (!(await withinBudget(run))) {
    record.notRunReason = run.stopReason;
    return;
  }
  const documentId = documentIds.get(item.document);
  if (!documentId) {
    record.notRunReason = "the document was not added";
    return;
  }

  // The state the question is asked against: active versions and the coverage report.
  const documents = await client.listDocuments(run.abort.signal);
  const activeVersions: Record<string, ActiveVersion> = {};
  for (const [docKey, id] of documentIds) {
    const active = documents.find((d) => d.id === id)?.activeVersion;
    if (active) activeVersions[id] = { docKey, versionId: active.id, versionNo: active.versionNo };
  }
  record.activeVersions = activeVersions;
  const target = documents.find((d) => d.id === documentId);
  record.instructionPages = target?.activeVersion?.coverage?.instructionPages ?? null;
  const wantVersion = item.versionStep === "v2" ? 2 : item.versionStep === "v1" ? 1 : null;
  if (wantVersion !== null && activeVersions[documentId]?.versionNo !== wantVersion) {
    record.notRunReason = `version ${wantVersion} is not the active version`;
    say(`${label}: not run (${record.notRunReason})`);
    return;
  }

  let result: AskResult;
  for (;;) {
    const wait = pace.lastAskAt + run.opts.paceMs - Date.now();
    if (wait > 0) await sleep(wait, run.abort.signal);
    pace.lastAskAt = Date.now();
    record.askedAt = new Date().toISOString();
    result = await client.ask(
      { question: item.question, documentIds: [documentId] },
      { timeoutMs: ASK_TIMEOUT_MS, signal: run.abort.signal },
    );
    const refusal = result.refusal;
    const retryAfter = refusal?.retryAfterSeconds ?? 10;
    if (
      refusal?.status === 429 &&
      refusal.code === "rate_limited" &&
      record.rateLimitRetries < MAX_RATE_LIMIT_RETRIES &&
      retryAfter <= MAX_RETRY_AFTER_S
    ) {
      record.rateLimitRetries += 1;
      say(
        `${label}: 429 rate_limited, waiting ${retryAfter + 1} s (retry ${record.rateLimitRetries})`,
      );
      await sleep((retryAfter + 1) * 1000, run.abort.signal);
      continue;
    }
    break;
  }
  run.asked += 1;
  applyResult(record, result);
  if (run.abort.signal.aborted && record.outcome === "no_terminal") {
    record.notRunReason = "interrupted";
  }

  if (record.outcome === "answered") {
    try {
      const passages = await loadPassages(
        run.admin,
        user.id,
        record.citations.map((c) => c.chunkId),
      );
      record.citationChecks = record.citations.map((c) =>
        checkCitation(c, passages.get(c.chunkId) ?? null),
      );
    } catch (err) {
      say(`${label}: citations could not be checked (${errorName(err)})`);
    }
  }

  const t = record.timingsMs;
  const detail =
    record.outcome === "answered"
      ? ` segments=${record.segments.length} citations=${record.citations.length} valid=${record.citationChecks.filter((c) => c.valid).length} writer=${record.provenance?.writer.provider}/${record.provenance?.writer.model}`
      : record.outcome === "abstained" && record.terminal?.type === "abstain"
        ? ` reason=${record.terminal.abstention.reason}`
        : record.outcome === "error" && record.terminal?.type === "error"
          ? ` code=${record.terminal.code}`
          : record.outcome === "refused"
            ? ` status=${record.refusal?.status} code=${record.refusal?.code}${record.refusal?.pausedReason ? ` paused=${record.refusal.pausedReason}` : ""}`
            : ` ${record.notRunReason ?? ""}`;
  say(
    `${label}: ${record.outcome}${detail} events=${record.events.length} first=${t.firstEvent ?? "-"}ms terminal=${t.terminal ?? "-"}ms`,
  );
}

// ---------- One user ----------

async function runUser(run: Run, plan: UserPlan): Promise<void> {
  const report: UserReport = {
    user: plan.user,
    userId: null,
    documents: [],
    ingestMs: null,
    cleanup: "pending",
    purged: null,
    receiptId: null,
    error: null,
  };
  run.results.users.push(report);
  const signal = run.abort.signal;

  const created = await createTestUser(run.admin, testEmail(run.stamp.toLowerCase(), plan.user));
  const user: LiveUser = { n: plan.user, ...created, client: null, bucket: DEFAULT_BUCKET, report };
  run.live.set(plan.user, user);
  report.userId = created.id;
  say(
    `user ${plan.user}: created ${created.id}, ${plan.items.length} questions on ${plan.docs.join(", ")}`,
  );

  const token = await signIn(created.email, created.password, run.admin);
  const client = new ApiClient(run.opts.api, token, () =>
    signIn(created.email, created.password, run.admin),
  );
  user.client = client;

  // Documents: samples through POST /samples, fixtures through the upload flow.
  const ingestStarted = Date.now();
  const documentIds = new Map<string, string>();
  const wanted: { key: string; documentId: string; versionId?: string }[] = [];
  const planned = plan.docs.map((key) => {
    const doc = run.docs.get(key);
    if (!doc) throw new Error(`unknown document ${key}`);
    return doc;
  });
  if (planned.some((d) => d.kind === "sample")) {
    const sampleIds = await client.addSamples(signal);
    say(`user ${plan.user}: POST /samples returned ${sampleIds.length} documents`);
    for (const doc of planned) {
      if (doc.kind !== "sample") continue;
      const id = sampleIds[doc.sampleIndex];
      if (!id) throw new Error(`POST /samples returned no id for ${doc.key}`);
      documentIds.set(doc.key, id);
      wanted.push({ key: doc.key, documentId: id });
    }
  }
  for (const doc of planned) {
    if (doc.kind !== "fixture") continue;
    const uploaded = await uploadDocument(run, user, client, doc);
    documentIds.set(doc.key, uploaded.documentId);
    wanted.push({ key: doc.key, ...uploaded });
  }
  const documents = await waitUntilReady(run, user, client, wanted);
  report.ingestMs = Date.now() - ingestStarted;
  for (const want of wanted) {
    const active = documents.find((d) => d.id === want.documentId)?.activeVersion;
    if (!active) continue;
    // A sample that is in the manifest but not in the API's title list would be the wrong file.
    const doc = run.docs.get(want.key);
    const title = documents.find((d) => d.id === want.documentId)?.title;
    if (doc?.kind === "sample" && title !== doc.title) {
      throw new Error(`${want.key}: POST /samples order does not match the manifest`);
    }
    report.documents.push({
      docKey: want.key,
      documentId: want.documentId,
      versionId: active.id,
      versionNo: active.versionNo,
    });
  }

  const pace = { lastAskAt: 0 };
  const first = plan.items.filter((item) => item.versionStep !== "v2");
  const second = plan.items.filter((item) => item.versionStep === "v2");
  for (const item of first) await askItem(run, user, client, item, documentIds, pace);

  if (second.length > 0 && !run.stopReason) {
    for (const key of plan.replace) {
      const doc = run.docs.get(key);
      const documentId = documentIds.get(key);
      if (doc?.kind !== "fixture" || !documentId) {
        throw new Error(`${key}: only an uploaded fixture can be replaced`);
      }
      await replaceDocument(run, user, client, doc, documentId);
    }
  }
  for (const item of second) await askItem(run, user, client, item, documentIds, pace);
}

// ---------- Cleanup ----------

/**
 * Removes one test user. First through DELETE /account, so the API's purge runs and writes its
 * receipt; if that is not accepted, through the admin API. Never uses the run's abort signal.
 */
async function cleanupUser(run: Run, user: LiveUser): Promise<void> {
  if (!run.live.has(user.n)) return;
  run.live.delete(user.n);
  const { report } = user;
  let accepted = false;
  if (user.client) {
    try {
      report.receiptId = await user.client.deleteAccount(AbortSignal.timeout(30_000));
      report.cleanup = "api";
      accepted = true;
      say(`user ${user.n}: DELETE /account accepted, receipt ${report.receiptId}`);
    } catch (err) {
      say(`user ${user.n}: DELETE /account failed (${errorName(err)}), using the admin API`);
    }
  }
  if (!accepted) {
    try {
      await adminDeleteUser(run.admin, user.id, user.bucket);
      report.cleanup = "admin";
      report.purged = true;
      say(`user ${user.n}: removed with the admin API`);
    } catch (err) {
      report.cleanup = "failed";
      say(
        `user ${user.n}: CLEANUP FAILED (${errorName(err)}). Remove auth user ${user.id} by hand.`,
      );
    }
    return;
  }
  // The purge job deletes the data and then the auth user. Watch for it, but do not block on it.
  const deadline = Date.now() + PURGE_WAIT_MS;
  try {
    for (;;) {
      if (!(await userExists(run.admin, user.id))) {
        report.purged = true;
        say(`user ${user.n}: purge finished`);
        return;
      }
      if (Date.now() > deadline) break;
      await new Promise((done) => setTimeout(done, POLL_MS));
    }
    report.purged = false;
    say(
      `user ${user.n}: purge still queued after ${PURGE_WAIT_MS / 1000} s; the job runner finishes it`,
    );
  } catch {
    report.purged = null;
  }
}

// ---------- Results ----------

/**
 * Formats the results file with the repository's Biome, so a committed results file does not fail
 * `npm run lint` (JSON.stringify and Biome lay out short arrays differently). Best effort: the
 * file is valid JSON either way.
 */
function formatJson(path: string): void {
  const biome = join(REPO_ROOT, "node_modules", "@biomejs", "biome", "bin", "biome");
  if (!existsSync(biome)) return;
  spawnSync(process.execPath, [biome, "format", "--write", path], {
    cwd: REPO_ROOT,
    stdio: "ignore",
    timeout: 30_000,
  });
}

async function writeResults(run: Run): Promise<{ json: string; md: string }> {
  const dir = resolve(REPO_ROOT, run.opts.out);
  await mkdir(dir, { recursive: true });
  run.results.records = [...run.records.values()];
  const json = join(dir, `${run.stamp}.json`);
  const md = join(dir, `${run.stamp}.md`);
  await writeFile(json, `${JSON.stringify(run.results, null, 2)}\n`, "utf8");
  await writeFile(md, renderReport(run.results), "utf8");
  formatJson(json);
  return { json, md };
}

async function closeSpend(run: Run): Promise<void> {
  const spend = run.results.spend;
  spend.windowEnd = new Date().toISOString();
  try {
    spend.windowTotalUsd = (await sumCost(run.admin, { since: spend.windowStart })).totalUsd;
    // The same UTC day as the "before" figure, also when the run crossed midnight.
    spend.dayTotalAfterUsd = (
      await sumCost(run.admin, { day: spend.windowStart.slice(0, 10) })
    ).totalUsd;
    if (spend.dayTotalBeforeUsd !== null) {
      spend.runningTotalUsd = Math.max(
        spend.windowTotalUsd,
        spend.dayTotalAfterUsd - spend.dayTotalBeforeUsd,
      );
    }
    const runIds = [...run.records.values()].flatMap((r) => (r.runId ? [r.runId] : []));
    const perRun = await sumCost(run.admin, { runIds });
    spend.questionsUsd = perRun.totalUsd;
    for (const record of run.records.values()) {
      if (record.runId) record.costUsd = perRun.byRun.get(record.runId) ?? 0;
    }
  } catch (err) {
    say(`spend: could not be read at the end (${errorName(err)})`);
  }
}

// ---------- Main ----------

async function main(): Promise<number> {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    say(USAGE);
    return 0;
  }
  const loaded = loadEnv(opts.target, REPO_ROOT);
  say(`target ${opts.target}: api ${opts.api}, env files ${loaded.join(", ") || "none"}`);
  if (opts.target === "prod" && supabaseIsLocal()) {
    throw new Error("--target prod, but SUPABASE_URL points at this machine.");
  }
  if (opts.target === "local" && !supabaseIsLocal()) {
    say("warning: --target local, but SUPABASE_URL is not on this machine");
  }

  const goldenPath = resolve(REPO_ROOT, opts.golden);
  const golden = loadGolden(goldenPath);
  const selected = selectItems(golden.items, { only: opts.only, subset: opts.subset });
  if (selected.length === 0) throw new Error("No question selected.");
  const plans = planUsers(selected, { users: opts.users, perUser: opts.perUser });
  if (opts.perUser > PLAN_LIMITS.user.paidQuestionsPerDay) {
    say(
      `warning: --per-user ${opts.perUser} is over the paid allowance of ${PLAN_LIMITS.user.paidQuestionsPerDay} a day; later questions of a user will be refused or answered by free models`,
    );
  }
  const docs = await resolveDocuments(golden, REPO_ROOT);

  const started = new Date();
  const run: Run = {
    opts,
    admin: adminClient(),
    golden,
    docs,
    stamp: utcStamp(started),
    abort: new AbortController(),
    live: new Map(),
    stopReason: null,
    asked: 0,
    lastWindowUsd: 0,
    maxQuestionUsd: 0,
    records: new Map(),
    results: {
      schema: 1,
      startedAt: started.toISOString(),
      finishedAt: null,
      target: opts.target,
      api: opts.api,
      goldenPath: opts.golden,
      selected: selected.length,
      interrupted: false,
      users: [],
      spend: {
        windowStart: started.toISOString(),
        windowEnd: null,
        dayTotalBeforeUsd: null,
        dayTotalAfterUsd: null,
        windowTotalUsd: null,
        runningTotalUsd: null,
        questionsUsd: null,
        maxUsd: opts.maxUsd,
        stoppedByCap: false,
      },
      records: [],
    },
  };
  // Records are kept in asking order: user by user, version 2 questions last.
  for (const plan of plans) {
    for (const item of plan.items) run.records.set(item.id, emptyRecord(item, plan.user));
  }
  say(
    `golden ${opts.golden}: ${selected.length} of ${golden.items.length} questions, ${plans.length} users (${plans.map((p) => `user ${p.user}: ${p.items.length} on ${p.docs.join("+")}`).join("; ")})`,
  );

  // Cleanup runs once, whatever ends the run: the normal end, an error, Ctrl-C or a crash.
  let finishing: Promise<void> | null = null;
  const finish = (): Promise<void> => {
    finishing ??= (async () => {
      for (const user of [...run.live.values()]) await cleanupUser(run, user);
      await closeSpend(run);
      run.results.finishedAt = new Date().toISOString();
      const files = await writeResults(run);
      say(`results: ${files.json}`);
      say(`report:  ${files.md}`);
    })();
    return finishing;
  };
  const onSignal = (name: string) => {
    if (run.results.interrupted) {
      say(`${name} again: leaving now. Test users may remain; see eval/README.md.`);
      process.exit(130);
    }
    run.results.interrupted = true;
    run.stopReason = "interrupted";
    say(`${name}: stopping, then removing the test users`);
    run.abort.abort();
  };
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const) {
    process.on(name, () => onSignal(name));
  }
  const onCrash = (kind: string) => (err: unknown) => {
    say(`${kind}: ${err instanceof Error ? err.name : "unknown"}; removing the test users`);
    finish()
      .catch(() => undefined)
      .finally(() => process.exit(2));
  };
  process.on("uncaughtException", onCrash("uncaughtException"));
  process.on("unhandledRejection", onCrash("unhandledRejection"));

  try {
    const ready = await new ApiClient(opts.api, "").ready(run.abort.signal);
    const body = (ready.body ?? {}) as Record<string, unknown>;
    say(
      `GET /ready: ${ready.status} database=${String(body.database)} config=${String(body.config)} paid=${String(body.paid)}`,
    );
    if (ready.status !== 200) throw new Error("The API is not ready.");
    if (body.paid !== "enabled") {
      say(
        "warning: paid answering is not enabled; questions on uploaded documents will be refused",
      );
    }

    const day = started.toISOString().slice(0, 10);
    run.results.spend.dayTotalBeforeUsd = (await sumCost(run.admin, { day })).totalUsd;
    say(
      `spend: UTC day total before the run $${run.results.spend.dayTotalBeforeUsd.toFixed(4)}, cap for this run $${opts.maxUsd.toFixed(2)}`,
    );

    // One user after another: ask:global allows 30 a minute and the daily budget is small.
    for (const plan of plans) {
      // Checked before a user is created too, so no documents are indexed for nothing.
      if (!run.abort.signal.aborted && !run.stopReason) await withinBudget(run);
      if (run.abort.signal.aborted || run.stopReason) {
        // Asking has stopped (spend cap or Ctrl-C): do not create a user or index documents.
        const reason = run.stopReason ?? "interrupted";
        for (const item of plan.items) {
          const record = run.records.get(item.id);
          if (record?.outcome === "not_run") record.notRunReason = reason;
        }
        say(`user ${plan.user}: skipped (${reason})`);
        continue;
      }
      try {
        await runUser(run, plan);
      } catch (err) {
        const reason = run.abort.signal.aborted ? "interrupted" : errorName(err);
        const report = run.results.users.find((u) => u.user === plan.user);
        if (report) report.error = reason;
        say(`user ${plan.user}: stopped (${reason})`);
        for (const item of plan.items) {
          const record = run.records.get(item.id);
          if (record?.outcome === "not_run" && record.notRunReason === "not reached") {
            record.notRunReason = `user ${plan.user} stopped: ${reason}`;
          }
        }
      }
      const user = run.live.get(plan.user);
      if (user) await cleanupUser(run, user);
      await writeResults(run).catch(() => undefined);
    }
  } finally {
    await finish();
  }

  const records = [...run.records.values()];
  const outcomes = countOutcomes(records);
  say(
    `outcomes: answered=${outcomes.answered} abstained=${outcomes.abstained} error=${outcomes.error} refused=${outcomes.refused} no_terminal=${outcomes.no_terminal} not_run=${outcomes.not_run}`,
  );
  const gates = computeGates(records);
  for (const gate of gates) say(`gate ${gate.id}: ${gate.status} (${gate.value})`);
  if (run.results.interrupted) return 130;
  return gates.every((g) => g.status === "pass") ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(`eval failed: ${errorName(err)}`);
    process.exit(2);
  },
);
