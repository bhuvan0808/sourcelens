import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { currentConsentVersion, GEMINI_CONSENT_VERSION, ImportResponse } from "@sourcelens/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resetEnvForTests } from "../src/config/env.js";
import { adminClient } from "../src/db/clients.js";
import { isPublicAddress, setFetchPolicyForTests } from "../src/imports/safe-fetch.js";
import { NO_READABLE_TEXT } from "../src/imports/url.js";
import { CONSENT_MESSAGE, type Transcriber, UNAVAILABLE_HERE } from "../src/imports/youtube.js";
import { llmConfig, resetLlmConfigForTests } from "../src/llm/config.js";
import { setYoutubeImportForTests } from "../src/routes/imports-remote.js";
import {
  createTestUser,
  deleteTestUser,
  minimalPdf,
  type RunningApi,
  startApi,
  type TestUser,
} from "./helpers.js";

// POST /imports/url and POST /imports/youtube with two accounts. Web pages come from a local HTTP
// server that the import reaches only through the injected resolver (site.test → 127.0.0.1); the
// YouTube oEmbed fetch and the Gemini transcription are stubbed. Nothing leaves this machine.

const ARTICLE = `<!doctype html><html><head><title>Field notes | Example site</title></head><body>
<nav><a href="/">Home</a><a href="/about">About</a></nav>
<article>
  <h1>Field notes from the river survey</h1>
  <p>The survey team measured water quality at twelve stations along the river during the spring.
  Dissolved oxygen stayed above the threshold at every station except the two below the weir.</p>
  <p>Turbidity rose after the April storms and fell back within a week. The team recommends a
  second round of sampling in the autumn, when the flow is lower and the readings are steadier.</p>
  <table><tr><th>Station</th><th>Oxygen</th></tr><tr><td>S1</td><td>8.1</td></tr></table>
</article>
<footer>Copyright example</footer>
</body></html>`;

const NOTES = `Meeting notes\n\nThe budget review moved to Thursday. Everyone should bring the updated
figures for the second quarter, including the revised travel costs and the new hardware quotes.\n
Action items were assigned to the finance team and to the operations lead, with a deadline at the
end of the month for the first drafts.`;

const ENV_KEYS = ["GEMINI_API_KEY", "GEMINI_FREE_ENABLED", "FREE_TIER_GEO_OVERRIDE"] as const;
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

function setEnv(values: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>>) {
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetEnvForTests();
  resetLlmConfigForTests();
}

describe("imports from web pages and YouTube", () => {
  let api: RunningApi;
  let site: Server;
  let sitePort = 0;
  let a: TestUser;
  let b: TestUser;
  const transcribed: string[] = [];

  async function post(
    user: TestUser | null,
    path: string,
    body: unknown,
    country: string | null = "US",
  ) {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (user) headers.Authorization = `Bearer ${user.token}`;
    if (country) headers["x-vercel-ip-country"] = country;
    const res = await fetch(`${api.url}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : undefined };
  }

  async function get(user: TestUser, path: string) {
    const res = await fetch(`${api.url}${path}`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : undefined };
  }

  const page = (path: string) => `http://site.test:${sitePort}${path}`;

  async function storedDocument(id: string) {
    const { data, error } = await adminClient()
      .from("documents")
      .select("owner_id, title, source_kind, source_url")
      .eq("id", id)
      .single();
    if (error) throw error;
    return data;
  }

  beforeAll(async () => {
    setEnv({
      GEMINI_API_KEY: "test-key-not-used",
      GEMINI_FREE_ENABLED: "true",
      FREE_TIER_GEO_OVERRIDE: undefined,
    });

    site = createServer((req, res) => {
      switch (req.url) {
        case "/article.html":
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(ARTICLE);
          return;
        case "/report.pdf":
          res.writeHead(200, { "Content-Type": "application/pdf" });
          res.end(Buffer.from(minimalPdf(["Quarterly report", "Revenue grew."])));
          return;
        case "/notes.txt":
          res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
          res.end(NOTES);
          return;
        case "/photo.png":
          res.writeHead(200, { "Content-Type": "image/png" });
          res.end(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
          return;
        case "/app.html":
          res.writeHead(200, { "Content-Type": "text/html" });
          res.end(
            '<!doctype html><html><body><div id="root"></div><script>boot()</script></body></html>',
          );
          return;
        case "/to-metadata":
          res.writeHead(302, { Location: "http://metadata.test/latest/meta-data/" });
          res.end();
          return;
        default:
          res.writeHead(404);
          res.end();
      }
    });
    await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", () => resolve()));
    sitePort = (site.address() as AddressInfo).port;

    const hosts: Record<string, string> = {
      "site.test": "127.0.0.1",
      "metadata.test": "169.254.169.254",
      "intranet.test": "10.0.0.5",
    };
    setFetchPolicyForTests({
      resolve: async (host) => {
        const address = hosts[host];
        if (!address) throw new Error("ENOTFOUND");
        return [{ address, family: 4 }];
      },
      // The local test site, and otherwise exactly the production rule.
      allowAddress: (address) => address === "127.0.0.1" || isPublicAddress(address),
      allowPort: (p) => p === 80 || p === 443 || p === sitePort,
    });

    const transcriber: Transcriber = async ({ url }) => {
      transcribed.push(url);
      return {
        segments: Array.from({ length: 6 }, (_, i) => ({
          start: i * 20,
          text: `Spoken sentence ${i + 1} about the river survey and its water quality results.`,
        })),
        modelReported: "gemini-test",
        usage: { inputTokens: 100, outputTokens: 50, reasoningTokens: 0, costUsd: 0 },
      };
    };
    setYoutubeImportForTests({
      transcriber,
      fetcher: async () => ({
        finalUrl: "https://www.youtube.com/oembed",
        status: 200,
        contentType: "application/json",
        bytes: new Uint8Array(
          Buffer.from(JSON.stringify({ title: "River survey talk", author_name: "Survey Lab" })),
        ),
        redirects: 0,
      }),
    });

    api = await startApi();
    a = await createTestUser("user");
    b = await createTestUser("user");
  });

  afterAll(async () => {
    setYoutubeImportForTests(undefined);
    setFetchPolicyForTests(undefined);
    setEnv(savedEnv);
    if (a) await deleteTestUser(a);
    if (b) await deleteTestUser(b);
    await api?.close();
    site?.closeAllConnections();
    await new Promise<void>((resolve) => (site ? site.close(() => resolve()) : resolve()));
  });

  it("refuses signed-out callers", async () => {
    expect((await post(null, "/imports/url", { url: page("/article.html") })).status).toBe(401);
    expect(
      (await post(null, "/imports/youtube", { url: "https://youtu.be/dQw4w9WgXcQ" })).status,
    ).toBe(401);
  });

  it("refuses invalid addresses with 400", async () => {
    for (const body of [
      {},
      { url: "not a url" },
      { url: "ftp://site.test/file" },
      { url: `http://user:pw@site.test:${sitePort}/article.html` },
      { url: "http://site.test:6379/" },
    ]) {
      const res = await post(a, "/imports/url", body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error.code).toBe("invalid_input");
    }
    for (const body of [{}, { url: "https://example.com/watch?v=dQw4w9WgXcQ" }]) {
      expect((await post(a, "/imports/youtube", body)).status).toBe(400);
    }
  });

  it("sends YouTube links to the YouTube option", async () => {
    const res = await post(a, "/imports/url", {
      url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain("YouTube option");
  });

  it("imports a web page for its owner only, keeping the kind and the final address", async () => {
    const res = await post(a, "/imports/url", { url: page("/article.html") });
    expect(res.status).toBe(201);
    const created = ImportResponse.parse(res.body);
    expect(created.sourceKind).toBe("web");
    // Readability's title: the page title, kept whole when the part before "|" is very short.
    expect(created.title).toBe("Field notes | Example site");

    const stored = await storedDocument(created.documentId);
    expect(stored).toMatchObject({
      owner_id: a.id,
      source_kind: "web",
      source_url: page("/article.html"),
    });

    const mine = await get(a, "/documents");
    const listed = mine.body.documents.find((d: { id: string }) => d.id === created.documentId);
    expect(listed).toMatchObject({ sourceKind: "web", sourceUrl: page("/article.html") });

    const theirs = await get(b, "/documents");
    expect(theirs.body.documents.map((d: { id: string }) => d.id)).not.toContain(
      created.documentId,
    );
    expect((await get(b, `/documents/${created.documentId}`)).status).toBe(404);
  });

  it("keeps a linked PDF as it is, and reads plain text as paragraphs", async () => {
    const pdf = await post(a, "/imports/url", { url: page("/report.pdf") });
    expect(pdf.status).toBe(201);
    expect(pdf.body.sourceKind).toBe("pdf");
    expect(pdf.body.title).toBe("report");
    expect(await storedDocument(pdf.body.documentId)).toMatchObject({
      owner_id: a.id,
      source_kind: "pdf",
      source_url: page("/report.pdf"),
    });

    const text = await post(b, "/imports/url", { url: page("/notes.txt") });
    expect(text.status).toBe(201);
    expect(text.body.sourceKind).toBe("web");
    expect(await storedDocument(text.body.documentId)).toMatchObject({
      owner_id: b.id,
      source_kind: "web",
    });
    expect((await get(a, `/documents/${text.body.documentId}`)).status).toBe(404);
  });

  it("answers 415 for a type it cannot read", async () => {
    const res = await post(a, "/imports/url", { url: page("/photo.png") });
    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe("unsupported_type");
  });

  it("answers 400 for a page without readable text", async () => {
    const res = await post(a, "/imports/url", { url: page("/app.html") });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toBe(NO_READABLE_TEXT);
  });

  it("refuses private addresses, directly or through a redirect, with one message", async () => {
    const direct = await post(a, "/imports/url", { url: "http://intranet.test/" });
    const redirected = await post(a, "/imports/url", { url: page("/to-metadata") });
    const missing = await post(a, "/imports/url", { url: "http://nowhere.test/" });
    for (const res of [direct, redirected, missing]) {
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("invalid_input");
    }
    expect(direct.body.error.message).toBe(missing.body.error.message);
    expect(redirected.body.error.message).toBe(missing.body.error.message);
  });

  it("asks for Gemini consent before reading a YouTube video", async () => {
    const res = await post(b, "/imports/youtube", { url: "https://youtu.be/dQw4w9WgXcQ" });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("fallback_consent_required");
    expect(res.body.error.message).toBe(CONSENT_MESSAGE);
    expect(transcribed).toHaveLength(0);
  });

  it("answers 503 where Gemini's free tier cannot be used", async () => {
    for (const country of ["DE", null]) {
      const res = await post(
        a,
        "/imports/youtube",
        { url: "https://youtu.be/dQw4w9WgXcQ" },
        country,
      );
      expect(res.status).toBe(503);
      expect(res.body.error.message).toBe(UNAVAILABLE_HERE);
    }
    expect(transcribed).toHaveLength(0);
  });

  it("imports a YouTube transcript for a consenting owner and records the model call", async () => {
    const now = new Date().toISOString();
    const { error } = await adminClient()
      .from("profiles")
      .update({
        allow_free_fallback: true,
        free_fallback_consent_at: now,
        free_fallback_consent_version: currentConsentVersion(llmConfig().groqZdrConfirmed),
        age_confirmed_at: now,
        allow_gemini_free: true,
        gemini_consent_at: now,
        gemini_consent_version: GEMINI_CONSENT_VERSION,
      })
      .eq("id", a.id);
    if (error) throw error;

    const res = await post(a, "/imports/youtube", {
      url: "https://www.youtube.com/shorts/dQw4w9WgXcQ",
    });
    expect(res.status).toBe(201);
    const created = ImportResponse.parse(res.body);
    expect(created).toMatchObject({ sourceKind: "youtube", title: "River survey talk" });
    expect(transcribed).toEqual(["https://www.youtube.com/watch?v=dQw4w9WgXcQ"]);
    expect(await storedDocument(created.documentId)).toMatchObject({
      owner_id: a.id,
      source_kind: "youtube",
      source_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    });
    expect((await get(b, `/documents/${created.documentId}`)).status).toBe(404);

    // The call is in model_usage, named with the document so its deletion receipt lists Gemini.
    const { data: rows, error: usageError } = await adminClient()
      .from("model_usage")
      .select("provider, slot, model, role, privacy, cost_usd, outcome, document_ids")
      .contains("document_ids", [created.documentId]);
    if (usageError) throw usageError;
    expect(rows).toHaveLength(1);
    expect(rows?.[0]).toMatchObject({
      provider: "gemini",
      slot: "gemini-youtube",
      model: "gemini-test",
      role: "writer",
      privacy: "may_train",
      outcome: "ok",
    });
    expect(Number(rows?.[0]?.cost_usd)).toBe(0);
  });
});
