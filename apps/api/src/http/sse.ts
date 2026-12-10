import { ServerEvent, SSE_EVENT_NAME, SSE_HEARTBEAT_MS } from "@sourcelens/shared";
import type { Response } from "express";
import type { z } from "zod";
import { log } from "../lib/log.js";

/** A Server-Sent Events channel for one request (IMPLEMENTATION.md section 8.6). */
export interface SseChannel<E = ServerEvent> {
  /** Aborts when the client disconnects or the channel is closed. Pass it to every awaited call. */
  readonly signal: AbortSignal;
  readonly closed: boolean;
  /** Validates and sends one event. Fields outside the shared schema are stripped, never sent. */
  send(event: E): void;
  /** Ends the response. Safe to call more than once. */
  close(): void;
}

/**
 * Opens an event stream on the response: no compression, no caching, a comment line every
 * 15 seconds so proxies keep the connection open, and an abort signal tied to the client.
 */
export function openSse(res: Response): SseChannel<ServerEvent> {
  return openEventStream(res, ServerEvent);
}

/**
 * The same channel for another shared event union (POST /tools/:kind sends ToolEvent). Every
 * event is parsed with `schema` before it is written.
 */
export function openEventStream<E extends { type: string }>(
  res: Response,
  schema: z.ZodType<E>,
): SseChannel<E> {
  const controller = new AbortController();
  let closed = false;

  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();
  res.write(": open\n\n");

  const heartbeat = setInterval(() => {
    if (!closed) res.write(": keep-alive\n\n");
  }, SSE_HEARTBEAT_MS);

  const finish = (reason: string) => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    controller.abort(new Error(reason));
  };

  res.on("close", () => finish("client_closed"));

  return {
    signal: controller.signal,
    get closed() {
      return closed;
    },
    send(event) {
      if (closed) return;
      const parsed = schema.safeParse(event);
      if (!parsed.success) {
        log.error("sse_invalid_event", { type: (event as { type?: string }).type ?? "unknown" });
        return;
      }
      res.write(`event: ${SSE_EVENT_NAME}\ndata: ${JSON.stringify(parsed.data)}\n\n`);
    },
    close() {
      if (closed) return;
      finish("server_closed");
      res.end();
    },
  };
}
