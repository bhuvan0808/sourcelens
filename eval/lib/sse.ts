// Server-Sent Events parsing for POST /ask. The API writes `event: message\ndata: <one JSON
// object>\n\n` per event and comment lines (": open", ": keep-alive") in between; see
// apps/api/src/http/sse.ts. Every data payload is validated with the shared ServerEvent schema.
import { ServerEvent } from "@sourcelens/shared";

export type ParsedSse =
  | { kind: "event"; event: ServerEvent }
  /** A data payload that is not JSON or that the shared schema rejects. Never treated as an event. */
  | { kind: "invalid"; reason: "not_json" | "schema" };

/**
 * An incremental parser: feed it decoded text in any chunking and it returns the events completed
 * so far. Handles LF, CRLF and CR line ends, multi-line `data:` fields and comment lines, as the
 * SSE specification describes. `event:`, `id:` and `retry:` fields are read and ignored: the type
 * lives inside the JSON.
 */
export function createSseParser(): {
  feed: (text: string) => ParsedSse[];
  flush: () => ParsedSse[];
} {
  let buffer = "";
  let dataLines: string[] = [];

  const dispatch = (out: ParsedSse[]) => {
    if (dataLines.length === 0) return;
    const data = dataLines.join("\n");
    dataLines = [];
    let json: unknown;
    try {
      json = JSON.parse(data);
    } catch {
      out.push({ kind: "invalid", reason: "not_json" });
      return;
    }
    const parsed = ServerEvent.safeParse(json);
    if (parsed.success) out.push({ kind: "event", event: parsed.data });
    else out.push({ kind: "invalid", reason: "schema" });
  };

  const line = (text: string, out: ParsedSse[]) => {
    if (text === "") {
      dispatch(out);
      return;
    }
    if (text.startsWith(":")) return;
    const colon = text.indexOf(":");
    const field = colon < 0 ? text : text.slice(0, colon);
    let value = colon < 0 ? "" : text.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "data") dataLines.push(value);
  };

  return {
    feed(text) {
      const out: ParsedSse[] = [];
      buffer += text;
      for (;;) {
        const match = /\r\n|\n|\r/.exec(buffer);
        if (!match) break;
        // A lone CR at the very end may be the first half of a CRLF split across chunks.
        if (match[0] === "\r" && match.index === buffer.length - 1) break;
        line(buffer.slice(0, match.index), out);
        buffer = buffer.slice(match.index + match[0].length);
      }
      return out;
    },
    /** End of stream. An event that was not closed by a blank line is discarded, as the spec says. */
    flush() {
      buffer = "";
      dataLines = [];
      return [];
    },
  };
}

/** Parses a whole recorded stream at once. */
export function parseSseText(text: string): ParsedSse[] {
  const parser = createSseParser();
  return [...parser.feed(text), ...parser.flush()];
}

export type TerminalEvent = Extract<ServerEvent, { type: "answer" | "abstain" | "error" }>;

export function isTerminal(event: ServerEvent): event is TerminalEvent {
  return event.type === "answer" || event.type === "abstain" || event.type === "error";
}

/** What is kept of each event in a record: its type and, for steps, the key, status and counts. */
export interface EventTrace {
  type: ServerEvent["type"];
  atMs: number;
  key?: string;
  status?: string;
  counts?: Record<string, unknown>;
  detail?: Record<string, unknown>;
}

export function traceOf(event: ServerEvent, atMs: number): EventTrace {
  const trace: EventTrace = { type: event.type, atMs: Math.round(atMs) };
  if (event.type === "step") {
    trace.key = event.key;
    trace.status = event.status;
    if (event.counts) trace.counts = event.counts;
    if (event.detail) trace.detail = event.detail;
  }
  return trace;
}
