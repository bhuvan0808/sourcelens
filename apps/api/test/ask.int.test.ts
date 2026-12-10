// POST /ask end to end against local Supabase, with AI_MOCK=1 (mock chain, mock embeddings) and
// real accounts. Passages are seeded directly with the admin client, so these tests do not
// depend on ingestion.
import { randomUUID } from "node:crypto";
import { EMBEDDING_MODEL_ID, type ServerEvent } from "@sourcelens/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { vectorLiteral } from "../src/answer/wiring.js";
import { adminClient } from "../src/db/clients.js";
import { mockVector } from "../src/embed/client.js";
import { getChain, type ProviderChain } from "../src/llm/index.js";
import {
  setAskChainForTests,
  setAskDeadlineForTests,
  setAskPaidModeForTests,
} from "../src/routes/ask.js";
import {
  createTestUser,
  deleteTestUser,
  type RunningApi,
  startApi,
  type TestUser,
} from "./helpers.js";

let api: RunningApi;
let a: TestUser;
let b: TestUser;
let c: TestUser;
let d: TestUser;
let docA: Seeded;
let cKeep: Seeded;
let cGone: Seeded;

interface Seeded {
  documentId: string;
  versionId: string;
  chunkId: string;
  content: string;
}

/** The claim llm/mock.ts writes for [mock:unsupported]; it is in no passage. */
const UNSUPPORTED_CLAIM = "999 moon credits";
const FEE = "The annual management fee is 1.25% of assets, charged quarterly in arrears.";

async function seed(owner: TestUser, title: string, content: string): Promise<Seeded> {
  const db = adminClient();
  const documentId = randomUUID();
  const versionId = randomUUID();
  const chunkId = randomUUID();
  const ins = async (p: PromiseLike<{ error: unknown }>) => {
    const { error } = await p;
    if (error) throw error;
  };
  await ins(db.from("documents").insert({ id: documentId, owner_id: owner.id, title }));
  await ins(
    db.from("document_versions").insert({
      id: versionId,
      document_id: documentId,
      owner_id: owner.id,
      version_no: 1,
      file_name: "seed.pdf",
      object_path: `${owner.id}/${documentId}/${versionId}.pdf`,
      byte_size: 1000,
      status: "ready",
      page_count: 1,
      embedding_model: EMBEDDING_MODEL_ID,
    }),
  );
  await ins(
    db.from("chunks").insert({
      id: chunkId,
      version_id: versionId,
      document_id: documentId,
      owner_id: owner.id,
      ordinal: 0,
      page_no: 1,
      page_end: 1,
      kind: "prose",
      heading_path: ["Fees"],
      content,
      context: `${title} (v1) › Fees › p. 1`,
      layout: [{ s: 0, e: content.length, p: 1, x: 10, y: 20, w: 80, h: 2 }],
      token_count: Math.ceil(content.length / 4),
      embedding: vectorLiteral(mockVector(content)),
    }),
  );
  await ins(db.from("documents").update({ active_version_id: versionId }).eq("id", documentId));
  return { documentId, versionId, chunkId, content };
}

interface AskResult {
  status: number;
  events: ServerEvent[];
  raw: string;
  json: { error?: { code: string; pausedReason?: string } } | undefined;
}

async function ask(user: TestUser, body: unknown, signal?: AbortSignal): Promise<AskResult> {
  const res = await fetch(`${api.url}/ask`, {
    method: "POST",
    headers: { Authorization: `Bearer ${user.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const raw = await res.text();
  const events: ServerEvent[] = [];
  for (const line of raw.split("\n")) {
    if (line.startsWith("data: ")) events.push(JSON.parse(line.slice(6)));
  }
  let json: AskResult["json"];
  if (!res.headers.get("content-type")?.includes("event-stream")) {
    try {
      json = JSON.parse(raw);
    } catch {
      json = undefined;
    }
  }
  return { status: res.status, events, raw, json };
}

const terminals = (events: ServerEvent[]) =>
  events.filter((e) => e.type === "answer" || e.type === "abstain" || e.type === "error");

beforeAll(async () => {
  api = await startApi();
  [a, b, c, d] = await Promise.all([
    createTestUser(),
    createTestUser(),
    createTestUser(),
    createTestUser(),
  ]);
  docA = await seed(a, "Fund Terms", FEE);
  cKeep = await seed(c, "Kept Terms", FEE);
  cGone = await seed(c, "Deleted Terms", "The annual fee for the deleted plan is 9.99% of assets.");
});

afterAll(async () => {
  await Promise.all([a, b, c, d].filter(Boolean).map((u) => deleteTestUser(u)));
  await api?.close();
});

describe("POST /ask", () => {
  it("answers with citations resolved from the database", async () => {
    const r = await ask(a, { question: "What is the annual fee?", documentIds: [docA.documentId] });
    expect(r.status).toBe(200);
    expect(r.events[0]?.type).toBe("run.started");
    const t = terminals(r.events);
    expect(t).toHaveLength(1);
    const ev = t[0];
    if (ev?.type !== "answer") throw new Error(`expected answer, got ${JSON.stringify(ev)}`);
    const cit = ev.answer.citations[0];
    expect(cit?.chunkId).toBe(docA.chunkId);
    expect(cit?.documentTitle).toBe("Fund Terms");
    expect(docA.content).toContain(cit?.quote ?? "<none>");
    expect(ev.answer.segments.every((s) => s.citations.length > 0)).toBe(true);
    expect(r.events.at(-1)?.type).toBe("done");
    const search = r.events.find(
      (e) => e.type === "step" && e.key === "search" && e.status === "done",
    );
    expect(search).toMatchObject({ counts: { passages: 1 } });

    const { data } = await adminClient()
      .from("messages")
      .select("id, status, owner_id")
      .eq("id", ev.answer.messageId)
      .single();
    expect(data).toMatchObject({ status: "answered", owner_id: a.id });
  });

  it("[mock:unsupported] abstains and never sends the unverified text", async () => {
    const r = await ask(a, { question: "What is the fee? [mock:unsupported]" });
    const t = terminals(r.events);
    expect(t).toHaveLength(1);
    expect(t[0]?.type).toBe("abstain");
    expect(r.raw).not.toContain(UNSUPPORTED_CLAIM);
    if (t[0]?.type === "abstain") expect(t[0].abstention.closest.length).toBeGreaterThan(0);
  });

  it("[mock:fail] ends in an error", async () => {
    const r = await ask(a, { question: "What is the fee? [mock:fail]" });
    const t = terminals(r.events);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ type: "error", code: "provider_unavailable", retryable: true });
  });

  it("[mock:slow] hits the deadline", async () => {
    setAskDeadlineForTests(1_500);
    try {
      const started = Date.now();
      const r = await ask(a, { question: "What is the fee? [mock:slow]" });
      expect(Date.now() - started).toBeLessThan(10_000);
      const t = terminals(r.events);
      expect(t).toHaveLength(1);
      expect(t[0]).toMatchObject({ type: "error", code: "deadline_exceeded" });
    } finally {
      setAskDeadlineForTests(undefined);
    }
  });

  it("a client abort stops the model call", async () => {
    const controller = new AbortController();
    const res = await fetch(`${api.url}/ask`, {
      method: "POST",
      headers: { Authorization: `Bearer ${a.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ question: "What is the fee? [mock:slow]" }),
      signal: controller.signal,
    });
    const reader = res.body?.getReader();
    // Wait for the writer to start, then leave.
    let seen = "";
    while (reader && !seen.includes('"key":"write"')) {
      const { value, done } = await reader.read();
      if (done) break;
      seen += new TextDecoder().decode(value);
    }
    const runId = /"runId":"([0-9a-f-]{36})"/.exec(seen)?.[1];
    expect(runId).toBeTruthy();
    const started = Date.now();
    controller.abort();
    // The writer attempt ends as `aborted` well before its 25 s cap.
    let outcomes: string[] = [];
    for (let i = 0; i < 80 && !outcomes.includes("aborted"); i++) {
      await new Promise((r) => setTimeout(r, 100));
      const { data } = await adminClient()
        .from("model_usage")
        .select("outcome")
        .eq("run_id", runId as string);
      outcomes = (data ?? []).map((row) => row.outcome);
    }
    expect(outcomes).toContain("aborted");
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("returns 404 when another account asks about a document it does not own", async () => {
    const r = await ask(b, { question: "What is the annual fee?", documentIds: [docA.documentId] });
    expect(r.status).toBe(404);
    expect(r.json?.error?.code).toBe("not_found");
    expect(r.events).toHaveLength(0);
  });

  it("returns 404 for another account's conversation", async () => {
    const first = await ask(a, { question: "What is the annual fee?" });
    const answered = terminals(first.events)[0];
    const conversationId =
      answered?.type === "answer"
        ? answered.answer.conversationId
        : answered?.type === "abstain"
          ? answered.abstention.conversationId
          : null;
    expect(conversationId).toBeTruthy();
    const r = await ask(b, { question: "And the fee?", conversationId });
    expect(r.status).toBe(404);
  });

  it("never searches a document that is being deleted", async () => {
    const { error } = await adminClient()
      .from("documents")
      .update({ status: "deleting" })
      .eq("id", cGone.documentId)
      .eq("owner_id", c.id);
    expect(error).toBeNull();

    const scoped = await ask(c, { question: "annual fee", documentIds: [cGone.documentId] });
    expect(scoped.status).toBe(404);

    const r = await ask(c, { question: "What is the annual fee of the plan?" });
    expect(r.status).toBe(200);
    expect(r.raw).not.toContain(cGone.documentId);
    expect(r.raw).not.toContain(cGone.chunkId);
    expect(r.raw).not.toContain("9.99");
    const started = r.events.find((e) => e.type === "run.started");
    if (started?.type !== "run.started") throw new Error("no run.started");
    expect(started.scope.documentIds).toEqual([cKeep.documentId]);
  });

  it("a document deleted mid-answer gives documents_changed", async () => {
    const doc = await seed(c, "Mid Delete", FEE);
    const real = getChain();
    const wrapper: ProviderChain = {
      slotsFor: (role, e) => real.slotsFor(role, e),
      async run(task, ctx) {
        if (task.role === "judge") {
          // The deletion starts while the answer is being checked.
          await adminClient()
            .from("documents")
            .update({ status: "deleting" })
            .eq("id", doc.documentId)
            .eq("owner_id", c.id);
        }
        return real.run(task, ctx);
      },
    };
    setAskChainForTests(wrapper);
    try {
      const r = await ask(c, {
        question: "What is the annual fee?",
        documentIds: [doc.documentId],
      });
      const t = terminals(r.events);
      expect(t).toHaveLength(1);
      expect(t[0]).toMatchObject({ type: "abstain", abstention: { reason: "documents_changed" } });
      expect(r.raw).not.toContain('"type":"answer"');
    } finally {
      setAskChainForTests(undefined);
    }
  });

  it("a follow-up stays in the caller's conversation and runs the planner", async () => {
    const first = await ask(c, {
      question: "What is the annual fee?",
      documentIds: [cKeep.documentId],
    });
    const t1 = terminals(first.events)[0];
    if (t1?.type !== "answer") throw new Error(`expected answer, got ${JSON.stringify(t1)}`);
    const conversationId = t1.answer.conversationId;
    const second = await ask(c, {
      question: "And how often is it charged?",
      conversationId,
      documentIds: [cKeep.documentId],
    });
    const started = second.events.find((e) => e.type === "run.started");
    expect(started).toMatchObject({ conversationId });
    const plan = second.events.find((e) => e.type === "step" && e.key === "plan");
    expect(plan).toMatchObject({ status: "started" });
    const t2 = terminals(second.events)[0];
    expect(t2?.type === "answer" ? t2.answer.conversationId : null).toBe(conversationId);
    const { count } = await adminClient()
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("conversation_id", conversationId);
    expect(count).toBe(2);
  });

  it("a refused ask uses up no question; an answered one uses exactly one", async () => {
    const e = await createTestUser();
    const other = await createTestUser();
    try {
      const docE = await seed(e, "Refusal Terms", FEE);
      const counters = async (user: TestUser) => {
        const { data, error } = await adminClient()
          .from("usage_daily")
          .select("questions, paid_questions")
          .eq("owner_id", user.id)
          .eq("day", new Date().toISOString().slice(0, 10))
          .maybeSingle();
        if (error) throw error;
        return { questions: data?.questions ?? 0, paid: data?.paid_questions ?? 0 };
      };

      // Paid mode is off and this account has not allowed the free providers: 409 before any
      // stream, and neither daily counter moves.
      setAskPaidModeForTests({ mode: "off", pausedReason: "daily_cap" });
      const refused = await ask(e, {
        question: "What is the annual fee?",
        documentIds: [docE.documentId],
      });
      expect(refused.status).toBe(409);
      expect(refused.json?.error).toMatchObject({
        code: "fallback_consent_required",
        pausedReason: "daily_cap",
      });
      expect(refused.events).toHaveLength(0);
      expect(await counters(e)).toEqual({ questions: 0, paid: 0 });
      setAskPaidModeForTests(undefined);

      // A scope the caller does not own: 404, and still nothing counted.
      const foreign = await ask(e, { question: "annual fee", documentIds: [docA.documentId] });
      expect(foreign.status).toBe(404);
      expect(await counters(e)).toEqual({ questions: 0, paid: 0 });

      // An ask that runs counts one question and one paid question, for this account only.
      const ok = await ask(e, { question: "What is the annual fee?" });
      expect(ok.status).toBe(200);
      expect(terminals(ok.events)).toHaveLength(1);
      expect(await counters(e)).toEqual({ questions: 1, paid: 1 });
      expect(await counters(other)).toEqual({ questions: 0, paid: 0 });
    } finally {
      setAskPaidModeForTests(undefined);
      await Promise.all([deleteTestUser(e), deleteTestUser(other)]);
    }
  });

  it("rate-limits a user to 6 questions a minute with Retry-After, before any stream", async () => {
    const missing = randomUUID();
    const statuses: number[] = [];
    let last: Response | undefined;
    for (let i = 0; i < 7; i++) {
      last = await fetch(`${api.url}/ask`, {
        method: "POST",
        headers: { Authorization: `Bearer ${d.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ question: "fee?", documentIds: [missing] }),
      });
      statuses.push(last.status);
      await last.text();
    }
    // The per-user limit is 6 a minute; the global one (30) can also be reached when this file is
    // re-run within a minute. Either way: 404s until the limit, then 429 before any stream opens.
    const firstLimited = statuses.indexOf(429);
    expect(firstLimited).toBeGreaterThan(-1);
    expect(firstLimited).toBeLessThanOrEqual(6);
    expect(statuses.slice(0, firstLimited).every((s) => s === 404)).toBe(true);
    expect(statuses.slice(firstLimited).every((s) => s === 429)).toBe(true);
    expect(Number(last?.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});
