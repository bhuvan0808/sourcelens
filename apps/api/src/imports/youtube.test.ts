import { CONSENT_VERSION_GROQ_30D, DocBlock, GEMINI_CONSENT_VERSION } from "@sourcelens/shared";
import { describe, expect, it } from "vitest";
import { HttpError } from "../lib/errors.js";
import { buildLlmConfig } from "../llm/config.js";
import type { ConsentProfile } from "../llm/eligibility.js";
import { memoryStore } from "../llm/store.js";
import type { SafeFetchResult } from "./safe-fetch.js";
import { SafeFetchError } from "./safe-fetch.js";
import {
  assertTranscript,
  assertYoutubeAllowed,
  CONSENT_MESSAGE,
  cleanSegments,
  formatTimestamp,
  GEMINI_NOTE,
  geminiTranscriber,
  groupSegments,
  NO_SPEECH,
  parseClock,
  prepareYoutubeVideo,
  readVideoMeta,
  type Segment,
  TRANSCRIBE_INSTRUCTIONS,
  TRANSCRIBE_MAX_ATTEMPTS,
  TRANSCRIBE_RETRY_PAUSES_MS,
  TranscribeError,
  type Transcriber,
  transcriptBlocks,
  UNAVAILABLE_HERE,
  YOUTUBE_DEADLINE_MS,
} from "./youtube.js";

const VIDEO = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

function cfgWith(extra: Record<string, string> = {}) {
  return buildLlmConfig({ NODE_ENV: "test", GEMINI_API_KEY: "test-key", ...extra });
}

function httpError(fn: () => unknown): HttpError | null {
  try {
    fn();
    return null;
  } catch (err) {
    if (err instanceof HttpError) return err;
    throw err;
  }
}

async function httpErrorOf(promise: Promise<unknown>): Promise<HttpError | null> {
  try {
    await promise;
    return null;
  } catch (err) {
    if (err instanceof HttpError) return err;
    throw err;
  }
}

/** Ten segments of ordinary speech, 10 seconds apart. */
function speech(count = 10): Segment[] {
  return Array.from({ length: count }, (_, i) => ({
    start: i * 10,
    text: `Sentence number ${i + 1} of the talk, spoken clearly enough to be written down.`,
  }));
}

describe("formatTimestamp", () => {
  it("writes [m:ss] under an hour and [h:mm:ss] from an hour", () => {
    expect(formatTimestamp(0)).toBe("[0:00]");
    expect(formatTimestamp(7.9)).toBe("[0:07]");
    expect(formatTimestamp(75)).toBe("[1:15]");
    expect(formatTimestamp(599.99)).toBe("[9:59]");
    expect(formatTimestamp(3599)).toBe("[59:59]");
    expect(formatTimestamp(3600)).toBe("[1:00:00]");
    expect(formatTimestamp(3725)).toBe("[1:02:05]");
    expect(formatTimestamp(36_061)).toBe("[10:01:01]");
  });

  it("treats negative and missing times as the start", () => {
    expect(formatTimestamp(-5)).toBe("[0:00]");
    expect(formatTimestamp(Number.NaN)).toBe("[0:00]");
  });
});

describe("parseClock", () => {
  it("reads m:ss, mm:ss and h:mm:ss clock strings as seconds", () => {
    expect(parseClock("0:07")).toBe(7);
    expect(parseClock("1:05")).toBe(65);
    expect(parseClock("12:40")).toBe(760);
    expect(parseClock("75:10")).toBe(4510);
    expect(parseClock("1:02:03")).toBe(3723);
    expect(parseClock("[2:30]")).toBe(150);
    expect(parseClock(" 1:05.5 ")).toBe(65);
    expect(parseClock("42")).toBe(42);
  });

  it("refuses what is not a clock", () => {
    expect(parseClock("1:75")).toBeNull();
    expect(parseClock("1:60:00")).toBeNull();
    expect(parseClock("soon")).toBeNull();
    expect(parseClock("")).toBeNull();
    expect(parseClock("-5")).toBeNull();
  });
});

describe("cleanSegments", () => {
  it("reads clock strings, so 1:05 is 65 seconds and never 105", () => {
    // Regression: asked for seconds as a number, Gemini wrote 1:05 as 105 (10 December 2026).
    expect(
      cleanSegments([
        { start: "0:50", text: "a" },
        { start: "0:56", text: "b" },
        { start: "1:05", text: "c" },
        { start: "1:02:03", text: "d" },
      ]).map((s) => s.start),
    ).toEqual([50, 56, 65, 3723]);
  });

  it("collapses whitespace, drops empty text and keeps times from going backwards", () => {
    expect(
      cleanSegments([
        { start: 0, text: "  Hello \n there  " },
        { start: 5, text: "   " },
        { start: 12, text: "Next" },
        { start: 3, text: "Earlier time" },
        { start: Number.NaN, text: "No time" },
        { start: 30, text: 42 },
        { start: 40, text: `Tab\tand${String.fromCodePoint(0x200b)}zero width` },
      ]),
    ).toEqual([
      { start: 0, text: "Hello there" },
      { start: 12, text: "Next" },
      { start: 12, text: "Earlier time" },
      { start: 12, text: "No time" },
      { start: 40, text: "Tab and zero width" },
    ]);
  });
});

describe("groupSegments and transcriptBlocks", () => {
  it("groups about 45 to 60 seconds into each paragraph", () => {
    const groups = groupSegments(speech(13)); // 0 to 120 s, every 10 s
    expect(groups.map((g) => g.start)).toEqual([0, 50, 100]);
    expect(groups[0]?.text.startsWith("Sentence number 1 of")).toBe(true);
    expect(groups[0]?.text).toContain("Sentence number 5 of");
    expect(groups[0]?.text).not.toContain("Sentence number 6 of");
  });

  it("starts a new paragraph when the text gets long, even without times", () => {
    const flat = Array.from({ length: 40 }, () => ({ start: 0, text: "x".repeat(100) }));
    const groups = groupSegments(flat);
    expect(groups.length).toBeGreaterThan(2);
    expect(groups.every((g) => g.text.length <= 1_600)).toBe(true);
  });

  it("lays out the title, channel, the note on who wrote it and timestamped paragraphs", () => {
    const blocks = transcriptBlocks({
      title: "A talk",
      channel: "Some Channel",
      segments: [...speech(6), { start: 3_700, text: "Late remark in the second hour." }],
    });
    expect(DocBlock.array().safeParse(blocks).success).toBe(true);
    expect(blocks[0]).toEqual({ type: "heading", level: 1, text: "A talk" });
    expect(blocks[1]).toEqual({ type: "paragraph", text: "Channel: Some Channel" });
    expect(blocks[2]).toEqual({ type: "paragraph", text: GEMINI_NOTE });
    const body = blocks.slice(3).map((b) => (b.type === "paragraph" ? b.text : ""));
    expect(body[0]?.startsWith("[0:00] Sentence number 1")).toBe(true);
    expect(body[1]?.startsWith("[0:50] Sentence number 6")).toBe(true);
    expect(body[2]).toBe("[1:01:40] Late remark in the second hour.");
  });

  it("leaves the channel out when it is unknown", () => {
    const blocks = transcriptBlocks({ title: "T", channel: null, segments: speech(3) });
    expect(blocks[1]).toEqual({ type: "paragraph", text: GEMINI_NOTE });
  });
});

describe("assertTranscript", () => {
  it("refuses fewer than 3 segments or under 200 characters", () => {
    expect(httpError(() => assertTranscript(speech(2)))?.message).toBe(NO_SPEECH);
    const short = [0, 1, 2, 3].map((i) => ({ start: i, text: "Hi." }));
    const err = httpError(() => assertTranscript(short));
    expect(err?.code).toBe("invalid_input");
    expect(err?.status).toBe(400);
    expect(httpError(() => assertTranscript(speech(4)))).toBeNull();
  });
});

describe("assertYoutubeAllowed", () => {
  const consented: ConsentProfile = {
    allow_free_fallback: true,
    free_fallback_consent_version: CONSENT_VERSION_GROQ_30D,
    age_confirmed_at: "2026-12-10T00:00:00.000Z",
    allow_gemini_free: true,
    gemini_consent_version: GEMINI_CONSENT_VERSION,
  };
  const on = { free: true };

  it("lets a consenting caller in an allowed country through", () => {
    expect(
      httpError(() =>
        assertYoutubeAllowed({ cfg: cfgWith(), country: "US", profile: consented, switches: on }),
      ),
    ).toBeNull();
  });

  it("answers 503 when Gemini is off, unkeyed, switched off or not offered in the country", () => {
    const cases = [
      { cfg: cfgWith({ GEMINI_FREE_ENABLED: "false" }), country: "US", switches: on },
      { cfg: buildLlmConfig({ NODE_ENV: "test" }), country: "US", switches: on },
      { cfg: cfgWith(), country: "US", switches: { free: false } },
      { cfg: cfgWith(), country: null, switches: on },
      { cfg: cfgWith(), country: "DE", switches: on },
      { cfg: cfgWith(), country: "GB", switches: on },
    ];
    for (const c of cases) {
      const err = httpError(() => assertYoutubeAllowed({ ...c, profile: consented }));
      expect(err?.code).toBe("provider_unavailable");
      expect(err?.status).toBe(503);
      expect(err?.message).toBe(UNAVAILABLE_HERE);
    }
  });

  it("answers 409 without the current Gemini consent", () => {
    const withoutGemini = { ...consented, allow_gemini_free: false };
    const oldVersion = { ...consented, gemini_consent_version: "2026-01-01" };
    const noBase = { ...consented, allow_free_fallback: false };
    for (const profile of [null, withoutGemini, oldVersion, noBase]) {
      const err = httpError(() =>
        assertYoutubeAllowed({ cfg: cfgWith(), country: "IN", profile, switches: on }),
      );
      expect(err?.code).toBe("fallback_consent_required");
      expect(err?.status).toBe(409);
      expect(err?.message).toBe(CONSENT_MESSAGE);
    }
  });

  it("checks availability before consent", () => {
    const err = httpError(() =>
      assertYoutubeAllowed({ cfg: cfgWith(), country: "FR", profile: null, switches: on }),
    );
    expect(err?.code).toBe("provider_unavailable");
  });
});

describe("readVideoMeta", () => {
  const answer = (status: number, body: string): SafeFetchResult => ({
    finalUrl: "https://www.youtube.com/oembed",
    status,
    contentType: "application/json",
    bytes: new Uint8Array(Buffer.from(body)),
    redirects: 0,
  });

  it("reads the title and channel from oEmbed for the canonical address", async () => {
    const asked: string[] = [];
    const meta = await readVideoMeta("dQw4w9WgXcQ", {
      fetcher: async (url) => {
        asked.push(url);
        return answer(200, JSON.stringify({ title: "  A\n video ", author_name: "Channel X" }));
      },
    });
    expect(meta).toEqual({ title: "A video", channel: "Channel X" });
    expect(asked).toEqual([
      `https://www.youtube.com/oembed?url=${encodeURIComponent(VIDEO)}&format=json`,
    ]);
  });

  it("refuses unknown and private videos before Gemini is asked", async () => {
    for (const status of [400, 404, 401, 403]) {
      const err = await httpErrorOf(
        readVideoMeta("dQw4w9WgXcQ", { fetcher: async () => answer(status, "") }),
      );
      expect(err?.code).toBe("invalid_input");
    }
  });

  it("goes on without a title when oEmbed fails otherwise", async () => {
    const none = { title: null, channel: null };
    expect(await readVideoMeta("dQw4w9WgXcQ", { fetcher: async () => answer(500, "") })).toEqual(
      none,
    );
    expect(
      await readVideoMeta("dQw4w9WgXcQ", { fetcher: async () => answer(200, "not json") }),
    ).toEqual(none);
    expect(
      await readVideoMeta("dQw4w9WgXcQ", {
        fetcher: async () => {
          throw new SafeFetchError("timeout");
        },
      }),
    ).toEqual(none);
  });
});

describe("prepareYoutubeVideo", () => {
  const meta = async (): Promise<SafeFetchResult> => ({
    finalUrl: "https://www.youtube.com/oembed",
    status: 200,
    contentType: "application/json",
    bytes: new Uint8Array(Buffer.from(JSON.stringify({ title: "Talk", author_name: "Ch" }))),
    redirects: 0,
  });
  const deps = (transcriber: Transcriber, store = memoryStore(), mock = false) => ({
    cfg: cfgWith(),
    store,
    transcriber,
    fetcher: meta,
    mock,
  });
  const args = (d: ReturnType<typeof deps>) => ({
    runId: "00000000-0000-4000-8000-000000000001",
    clientSignal: new AbortController().signal,
    deadlineAt: Date.now() + 60_000,
    deps: d,
  });

  it("builds the PDF and records the call with the document once it exists", async () => {
    const store = memoryStore();
    const asked: string[] = [];
    const transcriber: Transcriber = async ({ url }) => {
      asked.push(url);
      return {
        segments: speech(8),
        modelReported: "gemini-3.5-flash-lite",
        usage: { inputTokens: 900, outputTokens: 300, reasoningTokens: 10, costUsd: 0 },
      };
    };
    const d = deps(transcriber, store);
    const prepared = await prepareYoutubeVideo("https://youtu.be/dQw4w9WgXcQ?t=42", args(d));
    expect(asked).toEqual([VIDEO]);
    expect(prepared.title).toBe("Talk");
    expect(prepared.sourceUrl).toBe(VIDEO);
    expect(Buffer.from(prepared.bytes.subarray(0, 5)).toString("latin1")).toBe("%PDF-");
    expect(prepared.pageCount).toBeGreaterThanOrEqual(1);
    expect(prepared.stats.segments).toBe(8);
    expect(store.usage).toHaveLength(0);

    await prepared.recordUsage(["doc-1"]);
    expect(store.usage).toHaveLength(1);
    expect(store.usage[0]).toMatchObject({
      provider: "gemini",
      slot: "gemini-youtube",
      model: "gemini-3.5-flash-lite",
      role: "writer",
      privacy: "may_train",
      costUsd: 0,
      outcome: "ok",
      httpStatus: 200,
      inputTokens: 900,
      outputTokens: 300,
      documentIds: ["doc-1"],
    });
  });

  it("refuses a transcript without speech and still records the call", async () => {
    const store = memoryStore();
    const transcriber: Transcriber = async () => ({
      segments: [{ start: 0, text: "Music." }],
      modelReported: "m",
      usage: { inputTokens: 1, outputTokens: 1, reasoningTokens: 0, costUsd: 0 },
    });
    const err = await httpErrorOf(prepareYoutubeVideo(VIDEO, args(deps(transcriber, store))));
    expect(err?.message).toBe(NO_SPEECH);
    expect(store.usage).toHaveLength(1);
    expect(store.usage[0]).toMatchObject({ outcome: "ok", documentIds: [] });
  });

  it("answers 503 when Gemini is out of quota, and records the failed call", async () => {
    const store = memoryStore();
    const transcriber: Transcriber = async () => {
      throw new TranscribeError("quota_exhausted", { httpStatus: 429 });
    };
    const err = await httpErrorOf(prepareYoutubeVideo(VIDEO, args(deps(transcriber, store))));
    expect(err?.code).toBe("provider_unavailable");
    expect(store.usage[0]).toMatchObject({
      outcome: "quota_exhausted",
      httpStatus: 429,
      documentIds: [],
    });
  });

  it("does not call Gemini when the daily allowance is used up", async () => {
    const store = memoryStore();
    store.reserveWithLimits = async () => false;
    let called = false;
    const transcriber: Transcriber = async () => {
      called = true;
      throw new Error("not reached");
    };
    const err = await httpErrorOf(prepareYoutubeVideo(VIDEO, args(deps(transcriber, store))));
    expect(err?.code).toBe("provider_unavailable");
    expect(called).toBe(false);
    expect(store.usage).toHaveLength(0);
  });

  /** A transcriber that is overloaded (503) for its first `failures` calls, then answers. */
  const overloaded = (failures: number) => {
    const state = { calls: 0 };
    const transcriber: Transcriber = async () => {
      state.calls++;
      if (state.calls <= failures) throw new TranscribeError("unavailable", { httpStatus: 503 });
      return {
        segments: speech(8),
        modelReported: "m",
        usage: { inputTokens: 1, outputTokens: 1, reasoningTokens: 0, costUsd: 0 },
      };
    };
    return { state, transcriber };
  };
  /** The route's own deadline, long enough for every attempt and pause. */
  const routeArgs = (d: ReturnType<typeof deps>) => ({
    ...args(d),
    deadlineAt: Date.now() + YOUTUBE_DEADLINE_MS,
  });
  /** Counts the requests taken from the daily allowance. */
  const countReservations = (store: ReturnType<typeof memoryStore>) => {
    const counted = { reserved: 0 };
    const reserve = store.reserveWithLimits.bind(store);
    store.reserveWithLimits = async (...a: Parameters<typeof reserve>) => {
      counted.reserved++;
      return reserve(...a);
    };
    return counted;
  };

  it("tries again while Gemini is overloaded, with a request and a usage row per attempt", async () => {
    const store = memoryStore();
    const counted = countReservations(store);
    const { state, transcriber } = overloaded(2);
    const slept: number[] = [];
    const d = {
      ...deps(transcriber, store),
      sleep: async (ms: number) => {
        slept.push(ms);
      },
    };
    const prepared = await prepareYoutubeVideo(VIDEO, routeArgs(d));
    expect(state.calls).toBe(3);
    expect(slept).toEqual(TRANSCRIBE_RETRY_PAUSES_MS.slice(0, 2));
    expect(counted.reserved).toBe(3);
    expect(store.usage.map((u) => [u.outcome, u.httpStatus])).toEqual([
      ["unavailable", 503],
      ["unavailable", 503],
    ]);
    await prepared.recordUsage(["doc-1"]);
    expect(store.usage[2]).toMatchObject({ outcome: "ok", documentIds: ["doc-1"] });
  });

  it("gives up after the last attempt, and tries no other failure again", async () => {
    const store = memoryStore();
    const always = overloaded(Number.POSITIVE_INFINITY);
    const d = { ...deps(always.transcriber, store), sleep: async () => {} };
    const err = await httpErrorOf(prepareYoutubeVideo(VIDEO, routeArgs(d)));
    expect(err?.code).toBe("provider_unavailable");
    expect(err?.message).toMatch(/not answering right now/);
    expect(always.state.calls).toBe(TRANSCRIBE_MAX_ATTEMPTS);
    expect(store.usage).toHaveLength(TRANSCRIBE_MAX_ATTEMPTS);

    let refusedCalls = 0;
    const refused: Transcriber = async () => {
      refusedCalls++;
      throw new TranscribeError("refused", { httpStatus: 200 });
    };
    const d2 = { ...deps(refused, memoryStore()), sleep: async () => {} };
    expect((await httpErrorOf(prepareYoutubeVideo(VIDEO, args(d2))))?.code).toBe("invalid_input");
    expect(refusedCalls).toBe(1);
  });

  it("does not try again without enough time left or another request from the allowance", async () => {
    const late = overloaded(1);
    const d = { ...deps(late.transcriber), sleep: async () => {} };
    const err = await httpErrorOf(
      prepareYoutubeVideo(VIDEO, { ...args(d), deadlineAt: Date.now() + 40_000 }),
    );
    expect(err?.code).toBe("provider_unavailable");
    expect(late.state.calls).toBe(1);

    const store = memoryStore();
    let reservations = 0;
    store.reserveWithLimits = async () => ++reservations === 1;
    const spent = overloaded(1);
    const d2 = { ...deps(spent.transcriber, store), sleep: async () => {} };
    const err2 = await httpErrorOf(prepareYoutubeVideo(VIDEO, args(d2)));
    // The overload the person met, not "no more videos today".
    expect(err2?.message).toMatch(/not answering right now/);
    expect(spent.state.calls).toBe(1);
    expect(reservations).toBe(2);
  });

  it("refuses an address that is not a video before anything is fetched", async () => {
    let fetched = false;
    const d = {
      ...deps(async () => {
        throw new Error("not reached");
      }),
      fetcher: async () => {
        fetched = true;
        return meta();
      },
    };
    const err = await httpErrorOf(prepareYoutubeVideo("https://www.youtube.com/@channel", args(d)));
    expect(err?.code).toBe("invalid_input");
    expect(fetched).toBe(false);
  });
});

describe("geminiTranscriber", () => {
  it("sends the video address only as a file part, under fixed instructions", async () => {
    const bodies: unknown[] = [];
    const urls: string[] = [];
    const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      urls.push(String(input));
      bodies.push(JSON.parse(String(init?.body)));
      const text = JSON.stringify({
        segments: speech(4).map((s, i) => ({
          start: `0:${String(i * 10).padStart(2, "0")}`,
          text: s.text,
        })),
      });
      return new Response(
        JSON.stringify({
          candidates: [
            { content: { role: "model", parts: [{ text }] }, finishReason: "STOP", index: 0 },
          ],
          usageMetadata: {
            promptTokenCount: 1200,
            candidatesTokenCount: 150,
            totalTokenCount: 1350,
          },
          modelVersion: "gemini-3.5-flash-lite",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;
    const cfg = cfgWith();
    const transcribe = geminiTranscriber(cfg, undefined, fakeFetch);
    const result = await transcribe({ url: VIDEO, signal: new AbortController().signal });

    expect(result.segments.map((s) => s.start)).toEqual([0, 10, 20, 30]);
    expect(result.usage.inputTokens).toBe(1200);
    expect(result.usage.costUsd).toBe(0);
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain(`/models/${cfg.models.geminiWriter}:generateContent`);

    const body = bodies[0] as {
      systemInstruction: { parts: { text: string }[] };
      contents: { role: string; parts: Record<string, unknown>[] }[];
      generationConfig: Record<string, unknown>;
    };
    const system = body.systemInstruction.parts.map((p) => p.text).join("\n");
    expect(system).toBe(TRANSCRIBE_INSTRUCTIONS);
    expect(system).not.toContain("youtube.com/watch");
    const parts = body.contents[0]?.parts ?? [];
    expect(parts[0]).toMatchObject({
      fileData: { mimeType: "video/mp4", fileUri: VIDEO },
      videoMetadata: { fps: 0.1 },
    });
    expect(parts[1]).toEqual({ text: "Transcribe the speech in this video." });
    expect(body.generationConfig).toMatchObject({
      responseMimeType: "application/json",
      mediaResolution: "MEDIA_RESOLUTION_LOW",
    });
  });

  it("reports a failed call as a TranscribeError with its outcome", async () => {
    const fakeFetch = (async () =>
      new Response(JSON.stringify({ error: { code: 503, message: "x", status: "UNAVAILABLE" } }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;
    const transcribe = geminiTranscriber(cfgWith(), undefined, fakeFetch);
    let caught: unknown;
    try {
      await transcribe({ url: VIDEO, signal: new AbortController().signal });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(TranscribeError);
    expect((caught as TranscribeError).outcome).toBe("unavailable");
    expect((caught as TranscribeError).httpStatus).toBe(503);
  });
});
