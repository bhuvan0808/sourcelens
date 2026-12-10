import { ServerEvent } from "@sourcelens/shared";
import { describe, expect, it } from "vitest";
import {
  ANSWER_EVENTS,
  IDS,
  SAMPLE_ABSTENTION,
  SAMPLE_ANSWER,
  toSseText,
} from "./sample-events.js";
import { createSseParser, isTerminal, type ParsedSse, parseSseText, traceOf } from "./sse.js";

const types = (parsed: ParsedSse[]) =>
  parsed.map((p) => (p.kind === "event" ? p.event.type : `invalid:${p.reason}`));

describe("sample events", () => {
  it("are valid against the shared ServerEvent schema", () => {
    for (const event of ANSWER_EVENTS) expect(ServerEvent.safeParse(event).success).toBe(true);
  });
});

describe("parseSseText", () => {
  it("reads a recorded answer stream in order and skips comment lines", () => {
    const parsed = parseSseText(toSseText(ANSWER_EVENTS));
    expect(parsed).toHaveLength(ANSWER_EVENTS.length);
    expect(types(parsed)).toEqual(ANSWER_EVENTS.map((e) => e.type));
    const terminal = parsed.find((p) => p.kind === "event" && isTerminal(p.event));
    expect(terminal).toEqual({ kind: "event", event: { type: "answer", answer: SAMPLE_ANSWER } });
  });

  it("gives the same events whatever the chunking, down to one character", () => {
    const text = toSseText(ANSWER_EVENTS);
    const whole = parseSseText(text);
    for (const size of [1, 2, 7, 64]) {
      const parser = createSseParser();
      const out: ParsedSse[] = [];
      for (let at = 0; at < text.length; at += size)
        out.push(...parser.feed(text.slice(at, at + size)));
      out.push(...parser.flush());
      expect(out).toEqual(whole);
    }
  });

  it("accepts CRLF line ends, also when a chunk splits the CR from the LF", () => {
    const text = toSseText(ANSWER_EVENTS, "\r\n");
    expect(types(parseSseText(text))).toEqual(ANSWER_EVENTS.map((e) => e.type));
    const parser = createSseParser();
    const out: ParsedSse[] = [];
    for (const ch of text) out.push(...parser.feed(ch));
    expect(types(out)).toEqual(ANSWER_EVENTS.map((e) => e.type));
  });

  it("joins a payload split over several data lines", () => {
    const json = JSON.stringify({ type: "done", timingsMs: { total: 12 } }, null, 2);
    const text = `${json
      .split("\n")
      .map((line) => `data: ${line}`)
      .join("\n")}\n\n`;
    expect(parseSseText(text)).toEqual([
      { kind: "event", event: { type: "done", timingsMs: { total: 12 } } },
    ]);
  });

  it("reports a payload that is not JSON, and one the shared schema rejects, as invalid", () => {
    const noCitation = {
      type: "answer",
      answer: {
        ...SAMPLE_ANSWER,
        // No citation, no sentence: the shared schema refuses a segment without citations.
        segments: [{ text: "An unsupported sentence.", citations: [], verdict: "supported" }],
      },
    };
    const text = [
      "data: {not json\n\n",
      `data: ${JSON.stringify(noCitation)}\n\n`,
      `data: ${JSON.stringify({ type: "token", text: "partial" })}\n\n`,
      `data: ${JSON.stringify({ type: "abstain", abstention: SAMPLE_ABSTENTION })}\n\n`,
    ].join("");
    expect(types(parseSseText(text))).toEqual([
      "invalid:not_json",
      "invalid:schema",
      "invalid:schema",
      "abstain",
    ]);
  });

  it("drops an event that the stream never closed with a blank line", () => {
    const cut = `${toSseText(ANSWER_EVENTS.slice(0, 2))}event: message\ndata: {"type":"done","timingsMs":{}}\n`;
    expect(types(parseSseText(cut))).toEqual(["run.started", "step"]);
  });

  it("reads an error event and a stream with only comments", () => {
    const error = {
      type: "error",
      code: "deadline_exceeded",
      message: "This took too long.",
      retryable: true,
    };
    const parsed = parseSseText(toSseText([error]));
    expect(parsed).toEqual([{ kind: "event", event: error }]);
    expect(parsed[0]?.kind === "event" && isTerminal(parsed[0].event)).toBe(true);
    expect(parseSseText(": open\n\n: keep-alive\n\n")).toEqual([]);
  });
});

describe("traceOf", () => {
  it("keeps the type, step key, status, counts and detail, and no answer text", () => {
    const traces = ANSWER_EVENTS.map((event, i) => traceOf(event, i * 100.4));
    expect(traces[0]).toEqual({ type: "run.started", atMs: 0 });
    expect(traces[1]).toEqual({
      type: "step",
      atMs: 100,
      key: "plan",
      status: "started",
      counts: { documents: 1 },
    });
    expect(traces[7]).toEqual({
      type: "step",
      atMs: 703,
      key: "write",
      status: "waiting",
      detail: { kind: "waiting", waitMs: 1500 },
    });
    const text = JSON.stringify(traces);
    expect(text).not.toContain("invoices");
    expect(text).not.toContain(IDS.message);
  });
});
