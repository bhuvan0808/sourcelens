// A small client for the SourceLens API, as the browser uses it: bearer token, JSON bodies, and
// POST /ask read as Server-Sent Events. Responses are parsed with the shared schemas. Nothing
// here prints: callers log ids, statuses, counts and timings only.
import {
  API_ROUTES,
  type AskRequest,
  CompleteUploadResponse,
  type CreateUploadRequest,
  CreateUploadResponse,
  DeleteResponse,
  DocumentList,
  type DocumentSummary,
  ErrorBody,
  SampleResponse,
} from "@sourcelens/shared";
import type { z } from "zod";
import {
  createSseParser,
  type EventTrace,
  isTerminal,
  type TerminalEvent,
  traceOf,
} from "./sse.js";
import type { Refusal } from "./types.js";

/** The typed confirmation DELETE /account requires (DeleteAccountRequest in the shared package). */
export const DELETE_ACCOUNT_CONFIRMATION = "delete my account";

export class ApiError extends Error {
  readonly refusal: Refusal;
  constructor(what: string, refusal: Refusal) {
    super(`${what}: ${refusal.status} ${refusal.code ?? "unknown"}`);
    this.name = "ApiError";
    this.refusal = refusal;
  }
}

/** Reads the shared error body and Retry-After. The message is the API's user-safe text. */
export function refusalOf(status: number, body: unknown, retryAfter: string | null): Refusal {
  const parsed = ErrorBody.safeParse(body);
  const seconds = retryAfter === null ? Number.NaN : Number(retryAfter);
  return {
    status,
    code: parsed.success ? parsed.data.error.code : null,
    message: parsed.success ? parsed.data.error.message : null,
    pausedReason: parsed.success ? (parsed.data.error.pausedReason ?? null) : null,
    retryAfterSeconds: Number.isFinite(seconds) && seconds >= 0 ? seconds : null,
  };
}

export interface AskResult {
  /** HTTP status; null when the request itself failed (network error or client timeout). */
  status: number | null;
  /** Set when the API answered with JSON instead of opening the stream. */
  refusal: Refusal | null;
  /** Set when the request failed or the stream broke: the error's name, never its message. */
  failure: string | null;
  events: EventTrace[];
  invalidEvents: number;
  terminal: TerminalEvent | null;
  runId: string | null;
  conversationId: string | null;
  serverTimingsMs: Record<string, number> | null;
  timingsMs: {
    headers: number | null;
    firstEvent: number | null;
    firstStep: number | null;
    terminal: number | null;
    done: number | null;
  };
}

type Method = "GET" | "POST" | "PATCH" | "DELETE";

export class ApiClient {
  private token: string;
  private readonly base: string;
  private readonly renew: (() => Promise<string>) | undefined;

  /** `renew` signs in again when the API answers 401 (an expired access token), at most once per call. */
  constructor(base: string, token: string, renew?: () => Promise<string>) {
    this.base = base.replace(/\/+$/, "");
    this.token = token;
    this.renew = renew;
  }

  private async send(
    method: Method,
    path: string,
    body: unknown,
    signal: AbortSignal | undefined,
    accept: string,
  ): Promise<Response> {
    const once = () => {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${this.token}`,
        Accept: accept,
      };
      if (body !== undefined) headers["Content-Type"] = "application/json";
      return fetch(this.base + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      });
    };
    let res = await once();
    if (res.status === 401 && this.renew) {
      await res.body?.cancel().catch(() => undefined);
      this.token = await this.renew();
      res = await once();
    }
    return res;
  }

  /** A JSON call. Throws ApiError unless the status is `expect`; the body is parsed with `schema`. */
  private async call<T extends z.ZodType>(
    what: string,
    method: Method,
    path: string,
    expect: number,
    schema: T,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<z.output<T>> {
    const res = await this.send(method, path, body, signal, "application/json");
    const text = await res.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }
    if (res.status !== expect) {
      throw new ApiError(what, refusalOf(res.status, json, res.headers.get("retry-after")));
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      throw new Error(`${what}: the response does not match the shared schema.`);
    }
    return parsed.data;
  }

  async ready(signal?: AbortSignal): Promise<{ status: number; body: unknown }> {
    const res = await fetch(this.base + API_ROUTES.ready, { signal });
    const body: unknown = await res.json().catch(() => null);
    return { status: res.status, body };
  }

  async listDocuments(signal?: AbortSignal): Promise<DocumentSummary[]> {
    const list = await this.call(
      "GET /documents",
      "GET",
      API_ROUTES.documents,
      200,
      DocumentList,
      undefined,
      signal,
    );
    return list.documents;
  }

  /** POST /samples: the ids come back in the order of apps/api/samples/manifest.json. */
  async addSamples(signal?: AbortSignal): Promise<string[]> {
    const res = await this.call(
      "POST /samples",
      "POST",
      API_ROUTES.samples,
      201,
      SampleResponse,
      undefined,
      signal,
    );
    return res.documentIds;
  }

  createDocument(body: CreateUploadRequest, signal?: AbortSignal): Promise<CreateUploadResponse> {
    return this.call(
      "POST /documents",
      "POST",
      API_ROUTES.documents,
      201,
      CreateUploadResponse,
      body,
      signal,
    );
  }

  createVersion(
    documentId: string,
    body: CreateUploadRequest,
    signal?: AbortSignal,
  ): Promise<CreateUploadResponse> {
    return this.call(
      "POST /documents/:id/versions",
      "POST",
      API_ROUTES.documentVersions(documentId),
      201,
      CreateUploadResponse,
      body,
      signal,
    );
  }

  completeUpload(
    documentId: string,
    versionId: string,
    signal?: AbortSignal,
  ): Promise<CompleteUploadResponse> {
    return this.call(
      "POST /documents/:id/versions/:vid/complete",
      "POST",
      API_ROUTES.completeVersion(documentId, versionId),
      200,
      CompleteUploadResponse,
      undefined,
      signal,
    );
  }

  /** DELETE /account with the typed confirmation: 202 and a receipt; the purge job does the rest. */
  async deleteAccount(signal?: AbortSignal): Promise<string> {
    const res = await this.call(
      "DELETE /account",
      "DELETE",
      API_ROUTES.account,
      202,
      DeleteResponse,
      { confirm: DELETE_ACCOUNT_CONFIRMATION },
      signal,
    );
    return res.receiptId;
  }

  /**
   * POST /ask. Never throws for an API or stream failure: the result says how it ended. Times are
   * measured on the client from just before the request is sent.
   */
  async ask(
    request: AskRequest,
    opts: { timeoutMs: number; signal?: AbortSignal },
  ): Promise<AskResult> {
    const result: AskResult = {
      status: null,
      refusal: null,
      failure: null,
      events: [],
      invalidEvents: 0,
      terminal: null,
      runId: null,
      conversationId: null,
      serverTimingsMs: null,
      timingsMs: { headers: null, firstEvent: null, firstStep: null, terminal: null, done: null },
    };
    const timeout = AbortSignal.timeout(opts.timeoutMs);
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
    const t0 = performance.now();
    const elapsed = () => Math.round(performance.now() - t0);
    try {
      const res = await this.send("POST", API_ROUTES.ask, request, signal, "text/event-stream");
      result.status = res.status;
      result.timingsMs.headers = elapsed();
      const type = res.headers.get("content-type") ?? "";
      if (!type.includes("text/event-stream") || !res.body) {
        const text = await res.text();
        let json: unknown;
        try {
          json = text ? JSON.parse(text) : undefined;
        } catch {
          json = undefined;
        }
        result.refusal = refusalOf(res.status, json, res.headers.get("retry-after"));
        return result;
      }
      const parser = createSseParser();
      const decoder = new TextDecoder();
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        const text = done ? decoder.decode() : decoder.decode(value, { stream: true });
        for (const parsed of parser.feed(text)) {
          if (parsed.kind === "invalid") {
            result.invalidEvents += 1;
            continue;
          }
          const at = elapsed();
          const event = parsed.event;
          result.events.push(traceOf(event, at));
          if (result.timingsMs.firstEvent === null) result.timingsMs.firstEvent = at;
          if (event.type === "run.started") {
            result.runId = event.runId;
            result.conversationId = event.conversationId;
          } else if (event.type === "step") {
            if (result.timingsMs.firstStep === null) result.timingsMs.firstStep = at;
          } else if (event.type === "done") {
            result.timingsMs.done = at;
            result.serverTimingsMs = event.timingsMs;
          } else if (isTerminal(event) && result.terminal === null) {
            result.terminal = event;
            result.timingsMs.terminal = at;
          }
        }
        if (done) break;
      }
    } catch (err) {
      result.failure = err instanceof Error ? err.name : "unknown";
    }
    return result;
  }
}
