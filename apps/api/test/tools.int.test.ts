// POST /tools/:kind end to end against local Supabase, with AI_MOCK=1 (mock chain wrapped by
// tools/mock.ts, mock embeddings) and real accounts. Passages are seeded directly with the admin
// client, as in ask.int.test.ts, so these tests do not depend on ingestion. Each account stays
// under the per-user asking limit (6 a minute), which tool runs share with /ask.
import { randomUUID } from "node:crypto";
import { EMBEDDING_MODEL_ID, type ToolEvent, type ToolKind } from "@sourcelens/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { vectorLiteral } from "../src/answer/wiring.js";
import { adminClient } from "../src/db/clients.js";
import { mockVector } from "../src/embed/client.js";
import { setToolsDeadlineForTests } from "../src/routes/tools.js";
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
let docA: string;

const SECTIONS: Array<[string, string]> = [
  [
    "Parties",
    "This agreement is between Northwind Supplies and Harbor Lane Gardens. It starts on the date both parties sign it.",
  ],
  [
    "Fees",
    "The annual fee is 1.25% of assets under management. Fees are charged quarterly in arrears.",
  ],
  [
    "Delivery",
    "Orders are delivered within 10 working days of confirmation. Late deliveries earn a credit of 5% of the order value.",
  ],
  [
    "Notice",
    "Either party may end the agreement with 30 days notice in writing. Notice must be sent by registered post.",
  ],
  [
    "Liability",
    "The supplier's liability is capped at the fees paid in the prior twelve months. Neither party is liable for indirect losses.",
  ],
  [
    "Data",
    "Customer records are stored in the European Union. They are deleted within 90 days after the agreement ends.",
  ],
];

async function ins(p: PromiseLike<{ error: unknown }>) {
  const { error } = await p;
  if (error) throw error;
}

/** A ready document with one chunk per section, or (`ready: false`) one still being indexed. */
async function seed(owner: TestUser, title: string, ready = true): Promise<string> {
  const db = adminClient();
  const documentId = randomUUID();
  const versionId = randomUUID();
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
      status: ready ? "ready" : "processing",
      page_count: SECTIONS.length,
      embedding_model: EMBEDDING_MODEL_ID,
    }),
  );
  if (!ready) return documentId;
  await ins(
    db.from("chunks").insert(
      SECTIONS.map(([heading, content], i) => ({
        id: randomUUID(),
        version_id: versionId,
        document_id: documentId,
        owner_id: owner.id,
        ordinal: i,
        page_no: i + 1,
        page_end: i + 1,
        kind: "prose",
        heading_path: [heading],
        content,
        context: `${title} (v1) › ${heading} › p. ${i + 1}`,
        layout: [{ s: 0, e: content.length, p: i + 1, x: 10, y: 20, w: 80, h: 2 }],
        token_count: Math.ceil(content.length / 4),
        embedding: vectorLiteral(mockVector(content)),
      })),
    ),
  );
  await ins(db.from("documents").update({ active_version_id: versionId }).eq("id", documentId));
  return documentId;
}

interface ToolCall {
  status: number;
  events: ToolEvent[];
  raw: string;
  json: { error?: { code: string } } | undefined;
}

async function tool(user: TestUser, kind: string, body: unknown): Promise<ToolCall> {
  const res = await fetch(`${api.url}/tools/${kind}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${user.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const raw = await res.text();
  const events: ToolEvent[] = [];
  for (const line of raw.split("\n")) {
    if (line.startsWith("data: ")) events.push(JSON.parse(line.slice(6)));
  }
  let json: ToolCall["json"];
  if (!res.headers.get("content-type")?.includes("event-stream")) {
    try {
      json = JSON.parse(raw);
    } catch {
      json = undefined;
    }
  }
  return { status: res.status, events, raw, json };
}

const terminals = (events: ToolEvent[]) =>
  events.filter((e) => e.type === "tool.result" || e.type === "abstain" || e.type === "error");

async function counters(user: TestUser) {
  const { data, error } = await adminClient()
    .from("usage_daily")
    .select("questions, paid_questions")
    .eq("owner_id", user.id)
    .eq("day", new Date().toISOString().slice(0, 10))
    .maybeSingle();
  if (error) throw error;
  return { questions: data?.questions ?? 0, paid: data?.paid_questions ?? 0 };
}

beforeAll(async () => {
  // Tool runs share the global asking limit (30 a minute) with /ask; an earlier test file may
  // have used it up within the minute. Start this file with a fresh global window.
  await adminClient().from("rate_limits").delete().eq("bucket", "ask:global");
  api = await startApi();
  [a, b, c] = await Promise.all([createTestUser(), createTestUser(), createTestUser()]);
  docA = await seed(a, "Supplier Agreement");
});

afterAll(async () => {
  await Promise.all([a, b, c].filter(Boolean).map((u) => deleteTestUser(u)));
  await api?.close();
});

const BODIES: Record<ToolKind, (id: string) => unknown> = {
  summary: (id) => ({ documentIds: [id] }),
  flashcards: (id) => ({ documentIds: [id], count: 4 }),
  slides: (id) => ({ documentIds: [id] }),
  writer: (id) => ({ documentIds: [id], instruction: "Write a short note about the fees." }),
  research: () => ({ instruction: "What does the agreement say about notice and liability?" }),
};

describe("POST /tools/:kind", () => {
  it.each(Object.keys(BODIES) as ToolKind[])(
    "%s: a checked result whose quotes are the stored text at their offsets",
    async (kind) => {
      const r = await tool(a, kind, BODIES[kind](docA));
      expect(r.status).toBe(200);
      const started = r.events[0];
      expect(started).toMatchObject({ type: "tool.started", kind });
      if (started?.type === "tool.started") expect(started.scope.documentIds).toEqual([docA]);
      expect(r.events.at(-1)?.type).toBe("done");
      const t = terminals(r.events);
      expect(t).toHaveLength(1);
      const ev = t[0];
      if (ev?.type !== "tool.result")
        throw new Error(`expected a result, got ${JSON.stringify(ev)}`);
      expect(ev.result.output.kind).toBe(kind);

      const citations = JSON.stringify(ev.result.output).match(/"chunkId":"[0-9a-f-]{36}"/g) ?? [];
      expect(citations.length).toBeGreaterThan(0);
      const { data: chunks, error } = await adminClient()
        .from("chunks")
        .select("id, content")
        .eq("owner_id", a.id)
        .eq("document_id", docA);
      if (error) throw error;
      const content = new Map((chunks ?? []).map((ch) => [ch.id, ch.content]));
      const walk = (v: unknown): void => {
        if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === "object") {
          const o = v as Record<string, unknown>;
          if (typeof o.chunkId === "string" && typeof o.quote === "string") {
            expect(o.documentId).toBe(docA);
            expect(content.get(o.chunkId)?.slice(o.start as number, o.end as number)).toBe(o.quote);
          }
          Object.values(o).forEach(walk);
        }
      };
      walk(ev.result.output);
    },
  );

  it("another account gets 404 for a document it does not own, and nothing is counted", async () => {
    const before = await counters(b);
    const single = await tool(b, "summary", { documentIds: [docA] });
    expect(single.status).toBe(404);
    expect(single.json?.error?.code).toBe("not_found");
    expect(single.events).toHaveLength(0);
    const writer = await tool(b, "writer", { documentIds: [docA], instruction: "Summarise fees." });
    expect(writer.status).toBe(404);
    expect(await counters(b)).toEqual(before);
  });

  it("input rules: 400 without an instruction or with the wrong number of documents; 409 while indexing; 404 for an unknown tool", async () => {
    const indexing = await seed(c, "Still Indexing", false);
    const ready = await seed(c, "Ready Terms");

    const noInstruction = await tool(c, "writer", { documentIds: [ready] });
    expect(noInstruction.status).toBe(400);
    expect(noInstruction.json?.error?.code).toBe("invalid_input");

    const two = await tool(c, "flashcards", { documentIds: [ready, indexing] });
    expect(two.status).toBe(400);

    const notReady = await tool(c, "summary", { documentIds: [indexing] });
    expect(notReady.status).toBe(409);
    expect(notReady.json?.error?.code).toBe("conflict");
    expect(notReady.events).toHaveLength(0);

    const unknown = await tool(c, "detector", { documentIds: [ready] });
    expect(unknown.status).toBe(404);
  });

  it("writer with no ready document is 409; a run counts exactly one question", async () => {
    const e = await createTestUser();
    try {
      const none = await tool(e, "research", { instruction: "What are the fees?" });
      expect(none.status).toBe(409);
      expect(none.json?.error?.code).toBe("conflict");
      expect(await counters(e)).toEqual({ questions: 0, paid: 0 });

      const doc = await seed(e, "Counted Terms");
      const ok = await tool(e, "slides", { documentIds: [doc], count: 3 });
      expect(ok.status).toBe(200);
      expect(terminals(ok.events)).toHaveLength(1);
      expect(await counters(e)).toEqual({ questions: 1, paid: 1 });
      expect(await counters(b)).toEqual({ questions: 0, paid: 0 });
    } finally {
      await deleteTestUser(e);
    }
  });

  it("[mock:slow] ends with deadline_exceeded inside the run deadline", async () => {
    setToolsDeadlineForTests(1_500);
    try {
      const started = Date.now();
      const r = await tool(b, "writer", { instruction: "Write about the fees [mock:slow]" });
      // b has no document of its own yet: seed one so the run reaches the writer.
      expect(r.status).toBe(409);
      const doc = await seed(b, "Slow Terms");
      const slow = await tool(b, "writer", {
        documentIds: [doc],
        instruction: "Write about the fees [mock:slow]",
      });
      expect(Date.now() - started).toBeLessThan(15_000);
      const t = terminals(slow.events);
      expect(t).toHaveLength(1);
      expect(t[0]).toMatchObject({ type: "error", code: "deadline_exceeded", retryable: true });
      expect(slow.events.at(-1)?.type).toBe("done");
    } finally {
      setToolsDeadlineForTests(undefined);
    }
  });

  it("a client abort stops the writer call (res close, not req close)", async () => {
    const doc = await seed(c, "Abort Terms");
    const controller = new AbortController();
    const res = await fetch(`${api.url}/tools/writer`, {
      method: "POST",
      headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ documentIds: [doc], instruction: "Fees please [mock:slow]" }),
      signal: controller.signal,
    });
    const reader = res.body?.getReader();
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
});
