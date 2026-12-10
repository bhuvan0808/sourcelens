import { ErrorBody, type ErrorCode, type PausedReason } from "@sourcelens/shared";
import type { z } from "zod";

import { env } from "@/lib/env";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

/**
 * The browser's client for apps/api. Every request carries the Supabase access token as a Bearer
 * token; nothing else identifies the caller. Never log a request or response body, the token or
 * a signed URL (CLAUDE.md invariant 15).
 */

export interface ApiErrorInit {
  /** HTTP status, or 0 when no response arrived (network failure, client-side check). */
  status: number;
  code: ErrorCode;
  /** A short, user-safe sentence. The API writes these; `describeError` adds the next step. */
  message: string;
  retryable: boolean;
  /** Seconds from the Retry-After header, when the API sent one. */
  retryAfterSeconds?: number | null;
  /** Why paid answering is paused, on `fallback_consent_required` and `budget_reached` (DECISIONS.md 3.7). */
  pausedReason?: PausedReason | null;
}

export class ApiError extends Error {
  override readonly name = "ApiError";
  readonly status: number;
  readonly code: ErrorCode;
  readonly retryable: boolean;
  readonly retryAfterSeconds: number | null;
  readonly pausedReason: PausedReason | null;

  constructor(init: ApiErrorInit) {
    super(init.message);
    this.status = init.status;
    this.code = init.code;
    this.retryable = init.retryable;
    this.retryAfterSeconds = init.retryAfterSeconds ?? null;
    this.pausedReason = init.pausedReason ?? null;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

/** True for a fetch or stream cancelled through an AbortSignal. Aborts are never ApiErrors. */
export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException &&
      (error.name === "AbortError" || error.name === "TimeoutError")) ||
    (error instanceof Error && error.name === "AbortError")
  );
}

export const NETWORK_ERROR_MESSAGE =
  "Could not reach SourceLens. Check your connection and try again.";

/** Refresh the access token when it expires within this many seconds. */
const REFRESH_MARGIN_SECONDS = 60;

function unauthorized(): ApiError {
  return new ApiError({
    status: 401,
    code: "unauthorized",
    message: "Your session has ended. Sign in again to continue.",
    retryable: false,
  });
}

/**
 * The current access token, refreshed first when it is missing or about to expire.
 * Throws ApiError "unauthorized" when there is no session to refresh.
 */
export async function getAccessToken(options: { forceRefresh?: boolean } = {}): Promise<string> {
  const auth = getSupabaseBrowserClient().auth;
  const { data } = await auth.getSession();
  const session = data.session;
  if (!session) throw unauthorized();

  const expiresAt = session.expires_at ?? 0;
  const fresh = expiresAt - Math.floor(Date.now() / 1000) > REFRESH_MARGIN_SECONDS;
  if (fresh && !options.forceRefresh) return session.access_token;

  const refreshed = await auth.refreshSession();
  if (refreshed.error || !refreshed.data.session) throw unauthorized();
  return refreshed.data.session.access_token;
}

/** Parses Retry-After as delta-seconds or an HTTP date. */
export function parseRetryAfter(value: string | null, now: number = Date.now()): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return null;
  return Math.max(0, Math.ceil((date - now) / 1000));
}

export interface AuthorizedRequest {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  body?: string;
  /** Set when there is a body. The API accepts application/json only. */
  contentType?: "application/json";
  accept: "application/json" | "text/event-stream";
  signal?: AbortSignal;
}

async function send(url: string, request: AuthorizedRequest, token: string): Promise<Response> {
  const headers = new Headers({ Accept: request.accept, Authorization: `Bearer ${token}` });
  if (request.contentType) headers.set("Content-Type", request.contentType);
  try {
    return await fetch(url, {
      method: request.method,
      headers,
      body: request.body,
      signal: request.signal,
      credentials: "omit",
      cache: "no-store",
    });
  } catch (error) {
    if (request.signal?.aborted || isAbortError(error)) throw error;
    throw new ApiError({
      status: 0,
      code: "internal",
      message: NETWORK_ERROR_MESSAGE,
      retryable: true,
    });
  }
}

/**
 * fetch() against the API with the caller's token. On a 401 it refreshes the session once and
 * retries once, in case the token was rotated between the check and the request.
 * Returns the raw Response; callers check `ok` (see `errorFromResponse`).
 */
export async function authorizedFetch(path: string, request: AuthorizedRequest): Promise<Response> {
  const url = `${env.apiUrl}${path}`;
  const response = await send(url, request, await getAccessToken());
  if (response.status !== 401) return response;

  await response.body?.cancel().catch(() => undefined);
  return send(url, request, await getAccessToken({ forceRefresh: true }));
}

/** Turns a non-2xx response into an ApiError. Bodies that are not the shared ErrorBody become "internal". */
export async function errorFromResponse(response: Response): Promise<ApiError> {
  const retryAfterSeconds = parseRetryAfter(response.headers.get("Retry-After"));
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // Not JSON (a proxy or platform error page). Fall through to the generic error.
  }
  const parsed = ErrorBody.safeParse(body);
  if (parsed.success) {
    const { code, message, retryable, pausedReason } = parsed.data.error;
    return new ApiError({
      status: response.status,
      code,
      message,
      retryable,
      retryAfterSeconds,
      pausedReason,
    });
  }
  return new ApiError({
    status: response.status,
    code: "internal",
    message: "Something went wrong on our side.",
    retryable: response.status >= 500 || response.status === 429,
    retryAfterSeconds,
  });
}

export interface ApiFetchOptions<T> {
  method?: AuthorizedRequest["method"];
  /** Sent as JSON. */
  body?: unknown;
  /** Validates the success body. Omit it for routes that answer 204 or whose body is unused. */
  schema?: z.ZodType<T>;
  signal?: AbortSignal;
}

/**
 * Calls the API and returns the validated body. Throws ApiError for any non-2xx response, for a
 * network failure (status 0, retryable), and for a success body that fails the schema.
 * An aborted request rejects with the abort reason, never with an ApiError.
 */
export async function apiFetch<T = undefined>(
  path: string,
  { method = "GET", body, schema, signal }: ApiFetchOptions<T> = {},
): Promise<T> {
  const response = await authorizedFetch(path, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    contentType: body === undefined ? undefined : "application/json",
    accept: "application/json",
    signal,
  });

  if (!response.ok) throw await errorFromResponse(response);

  if (response.status === 204 || !schema) {
    await response.body?.cancel().catch(() => undefined);
    return undefined as T;
  }

  let json: unknown;
  try {
    json = await response.json();
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) throw error;
    throw new ApiError({
      status: response.status,
      code: "internal",
      message: "The response from SourceLens could not be read. Try again.",
      retryable: true,
    });
  }

  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new ApiError({
      status: response.status,
      code: "internal",
      message: "SourceLens sent a response this page does not understand. Reload the page.",
      retryable: false,
    });
  }
  return parsed.data;
}
