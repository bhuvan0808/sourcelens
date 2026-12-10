// ApiClient against a stub HTTP server on a random local port that replays hand-written
// responses. This is not the SourceLens API: no database, no model, no network beyond loopback.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { ApiClient, ApiError, DELETE_ACCOUNT_CONFIRMATION } from "./api.js";
import { ANSWER_EVENTS, IDS, SAMPLE_ABSTENTION, toSseText } from "./sample-events.js";

type Handler = (req: IncomingMessage, body: string, res: ServerResponse) => void | Promise<void>;

let server: Server | undefined;

async function stub(handler: Handler): Promise<string> {
  const s = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk: Buffer) => {
      body += chunk.toString("utf8");
    });
    req.on("end", () => void handler(req, body, res));
  });
  server = s;
  await new Promise<void>((done) => s.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}

afterEach(async () => {
  const s = server;
  server = undefined;
  if (!s) return;
  s.closeAllConnections();
  await new Promise<void>((done) => s.close(() => done()));
});

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

function openStream(res: ServerResponse): void {
  res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
  res.write(": open\n\n");
}

describe("ApiClient.ask", () => {
  it("sends the request as the browser does and reads the stream to its terminal event", async () => {
    let seen: { method?: string; url?: string; auth?: string; body?: unknown } = {};
    const base = await stub(async (req, body, res) => {
      seen = {
        method: req.method,
        url: req.url,
        auth: req.headers.authorization,
        body: JSON.parse(body),
      };
      openStream(res);
      // Written in small pieces with pauses, so events arrive split across chunks.
      const text = toSseText(ANSWER_EVENTS);
      for (let at = 0; at < text.length; at += 97) {
        res.write(text.slice(at, at + 97));
        if (at % 5 === 0) await pause(2);
      }
      res.end();
    });
    const result = await new ApiClient(`${base}/`, "token-for-test").ask(
      { question: "When are invoices due?", documentIds: [IDS.document] },
      { timeoutMs: 5_000 },
    );
    expect(seen).toEqual({
      method: "POST",
      url: "/ask",
      auth: "Bearer token-for-test",
      body: { question: "When are invoices due?", documentIds: [IDS.document] },
    });
    expect(result.status).toBe(200);
    expect(result.refusal).toBeNull();
    expect(result.failure).toBeNull();
    expect(result.invalidEvents).toBe(0);
    expect(result.events.map((e) => e.type)).toEqual(ANSWER_EVENTS.map((e) => e.type));
    expect(result.events[1]).toMatchObject({ type: "step", key: "plan", status: "started" });
    expect(result.terminal?.type).toBe("answer");
    expect(result.runId).toBe(IDS.run);
    expect(result.conversationId).toBe(IDS.conversation);
    expect(result.serverTimingsMs).toMatchObject({ total: 9120 });
    const t = result.timingsMs;
    for (const value of [t.headers, t.firstEvent, t.firstStep, t.terminal, t.done]) {
      expect(typeof value).toBe("number");
    }
    expect(t.headers as number).toBeLessThanOrEqual(t.firstEvent as number);
    expect(t.firstEvent as number).toBeLessThanOrEqual(t.firstStep as number);
    expect(t.firstStep as number).toBeLessThanOrEqual(t.terminal as number);
    expect(t.terminal as number).toBeLessThanOrEqual(t.done as number);
  });

  it("returns the JSON error and Retry-After when the API refuses before the stream opens", async () => {
    const base = await stub((_req, _body, res) => {
      res.writeHead(429, { "Content-Type": "application/json", "Retry-After": "23" });
      res.end(
        JSON.stringify({
          error: { code: "rate_limited", message: "Too many requests.", retryable: true },
        }),
      );
    });
    const result = await new ApiClient(base, "t").ask({ question: "q" }, { timeoutMs: 5_000 });
    expect(result.status).toBe(429);
    expect(result.refusal).toEqual({
      status: 429,
      code: "rate_limited",
      message: "Too many requests.",
      pausedReason: null,
      retryAfterSeconds: 23,
    });
    expect(result.terminal).toBeNull();
    expect(result.events).toEqual([]);
    expect(result.timingsMs.firstEvent).toBeNull();
  });

  it("reports a stream that ends without a terminal event, and counts invalid events", async () => {
    const base = await stub((_req, _body, res) => {
      openStream(res);
      res.write(toSseText(ANSWER_EVENTS.slice(0, 3)));
      res.write('event: message\ndata: {"type":"token","text":"unverified"}\n\n');
      res.end();
    });
    const result = await new ApiClient(base, "t").ask({ question: "q" }, { timeoutMs: 5_000 });
    expect(result.terminal).toBeNull();
    expect(result.failure).toBeNull();
    expect(result.events).toHaveLength(3);
    expect(result.invalidEvents).toBe(1);
    expect(result.timingsMs.terminal).toBeNull();
  });

  it("keeps the first terminal event and reads an abstention", async () => {
    const base = await stub((_req, _body, res) => {
      openStream(res);
      res.end(
        toSseText([
          ANSWER_EVENTS[0],
          { type: "abstain", abstention: SAMPLE_ABSTENTION },
          { type: "error", code: "internal", message: "late", retryable: true },
          { type: "done", timingsMs: { total: 4000 } },
        ]),
      );
    });
    const result = await new ApiClient(base, "t").ask({ question: "q" }, { timeoutMs: 5_000 });
    expect(result.terminal).toEqual({ type: "abstain", abstention: SAMPLE_ABSTENTION });
  });

  it("gives up at the client timeout without throwing", async () => {
    const base = await stub((_req, _body, res) => {
      openStream(res);
      res.write(toSseText(ANSWER_EVENTS.slice(0, 2)));
      // Never ends.
    });
    const result = await new ApiClient(base, "t").ask({ question: "q" }, { timeoutMs: 300 });
    expect(result.terminal).toBeNull();
    expect(result.failure).toBe("TimeoutError");
    expect(result.events).toHaveLength(2);
  });

  it("stops when the caller aborts, and reports a server that is not there", async () => {
    const base = await stub((_req, _body, res) => {
      openStream(res);
    });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 100);
    const aborted = await new ApiClient(base, "t").ask(
      { question: "q" },
      { timeoutMs: 5_000, signal: controller.signal },
    );
    expect(aborted.failure).toBe("AbortError");

    const gone = await new ApiClient("http://127.0.0.1:9", "t").ask(
      { question: "q" },
      { timeoutMs: 5_000 },
    );
    expect(gone.status).toBeNull();
    expect(gone.failure).not.toBeNull();
  });

  it("signs in again once when the token has expired", async () => {
    const tokens: (string | undefined)[] = [];
    const base = await stub((req, _body, res) => {
      tokens.push(req.headers.authorization);
      if (req.headers.authorization !== "Bearer fresh") {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: { code: "unauthorized", message: "Sign in.", retryable: false },
          }),
        );
        return;
      }
      openStream(res);
      res.end(toSseText(ANSWER_EVENTS));
    });
    let renewals = 0;
    const client = new ApiClient(base, "stale", async () => {
      renewals += 1;
      return "fresh";
    });
    const result = await client.ask({ question: "q" }, { timeoutMs: 5_000 });
    expect(result.terminal?.type).toBe("answer");
    expect(tokens).toEqual(["Bearer stale", "Bearer fresh"]);
    expect(renewals).toBe(1);
  });
});

describe("ApiClient JSON routes", () => {
  it("sends the typed confirmation to DELETE /account and returns the receipt", async () => {
    let seen: { method?: string; url?: string; body?: unknown } = {};
    const base = await stub((req, body, res) => {
      seen = { method: req.method, url: req.url, body: JSON.parse(body) };
      res.writeHead(202, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ receiptId: IDS.message }));
    });
    await expect(new ApiClient(base, "t").deleteAccount()).resolves.toBe(IDS.message);
    expect(seen).toEqual({
      method: "DELETE",
      url: "/account",
      body: { confirm: DELETE_ACCOUNT_CONFIRMATION },
    });
    expect(DELETE_ACCOUNT_CONFIRMATION).toBe("delete my account");
  });

  it("throws ApiError with the status and code, and rejects a body outside the shared schema", async () => {
    const base = await stub((req, _body, res) => {
      if (req.url === "/samples") {
        res.writeHead(503, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: { code: "provider_unavailable", message: "Not now.", retryable: true },
          }),
        );
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ documents: [{ id: "not-a-uuid" }] }));
    });
    const client = new ApiClient(base, "t");
    const refused = await client.addSamples().catch((err: unknown) => err);
    expect(refused).toBeInstanceOf(ApiError);
    expect((refused as ApiError).refusal).toMatchObject({
      status: 503,
      code: "provider_unavailable",
    });
    expect((refused as ApiError).message).toBe("POST /samples: 503 provider_unavailable");
    await expect(client.listDocuments()).rejects.toThrow("shared schema");
  });
});
