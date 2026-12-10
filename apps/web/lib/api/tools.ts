import {
  API_ROUTES,
  SSE_EVENT_NAME,
  TOOL_LIMITS,
  ToolEvent,
  type ToolKind,
  ToolRequest,
} from "@sourcelens/shared";
import { createParser } from "eventsource-parser";

import { ApiError, authorizedFetch, errorFromResponse, isAbortError } from "@/lib/api/client";
import { formatCount } from "@/lib/format";

export interface ToolStreamOptions {
  /** Abort to stop the run; the API stops working when the connection closes. */
  signal?: AbortSignal;
  /** Called for each valid event, in order. `error` events arrive here too. */
  onEvent: (event: ToolEvent) => void;
}

/** Largest single event the parser will buffer, in characters (a long deck or summary). */
const MAX_EVENT_CHARS = 4 * 1024 * 1024;

/** Event types after which the run is over. A stream that ends before one of these was cut off. */
const FINAL_TYPES = new Set<ToolEvent["type"]>(["tool.result", "abstain", "error", "done"]);

function dropped(): ApiError {
  return new ApiError({
    status: 0,
    code: "internal",
    message: "The connection dropped before the result was finished. Try again.",
    retryable: true,
  });
}

/**
 * POST /tools/:kind and read its Server-Sent Events, like `askStream` (lib/api/ask.ts). Resolves
 * when the stream ends. Comments, other event names and events that fail the shared `ToolEvent`
 * schema are ignored. Throws ApiError for a non-2xx response (rate limits, consent, budget,
 * a document still indexing: see `describeError`) or a dropped stream; rejects with the abort
 * reason when aborted. Never log the instruction or any event: they carry document text.
 */
export async function toolStream(
  kind: ToolKind,
  request: ToolRequest,
  { signal, onEvent }: ToolStreamOptions,
): Promise<void> {
  const body = ToolRequest.safeParse(request);
  if (!body.success) {
    throw new ApiError({
      status: 0,
      code: "invalid_input",
      message: `Instructions can be 1 to ${formatCount(TOOL_LIMITS.instructionMaxChars)} characters long.`,
      retryable: false,
    });
  }

  const response = await authorizedFetch(API_ROUTES.tool(kind), {
    method: "POST",
    body: JSON.stringify(body.data),
    contentType: "application/json",
    accept: "text/event-stream",
    signal,
  });
  if (!response.ok) throw await errorFromResponse(response);

  const contentType = response.headers.get("Content-Type") ?? "";
  if (!response.body || !contentType.includes("text/event-stream")) {
    await response.body?.cancel().catch(() => undefined);
    throw new ApiError({
      status: response.status,
      code: "internal",
      message: "SourceLens sent a response this page does not understand. Try again.",
      retryable: true,
    });
  }

  let sawFinal = false;
  let overflow = false;
  const parser = createParser({
    maxBufferSize: MAX_EVENT_CHARS,
    onEvent(message) {
      if (message.event !== undefined && message.event !== SSE_EVENT_NAME) return;
      let json: unknown;
      try {
        json = JSON.parse(message.data);
      } catch {
        return;
      }
      const parsed = ToolEvent.safeParse(json);
      if (!parsed.success) return;
      if (FINAL_TYPES.has(parsed.data.type)) sawFinal = true;
      onEvent(parsed.data);
    },
    onError(error) {
      if (error.type === "max-buffer-size-exceeded") overflow = true;
    },
  });

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let finished = false;
  try {
    while (true) {
      let chunk: ReadableStreamReadResult<string>;
      try {
        chunk = await reader.read();
      } catch (error) {
        if (signal?.aborted || isAbortError(error)) throw signal?.reason ?? error;
        throw dropped();
      }
      if (chunk.done) break;
      parser.feed(chunk.value);
      if (overflow) {
        throw new ApiError({
          status: response.status,
          code: "internal",
          message: "The result was too large to read. Try a shorter request.",
          retryable: false,
        });
      }
    }
    finished = true;
    parser.reset({ consume: true });
  } finally {
    if (!finished) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }

  if (signal?.aborted) throw signal.reason;
  if (!sawFinal) throw dropped();
}
