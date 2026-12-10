import type { ErrorBody, ErrorCode, PausedReason } from "@sourcelens/shared";
import type { ErrorRequestHandler, RequestHandler } from "express";
import { log } from "./log.js";

const STATUS: Record<ErrorCode, number> = {
  invalid_input: 400,
  unauthorized: 401,
  not_found: 404,
  conflict: 409,
  too_large: 413,
  unsupported_type: 415,
  rate_limited: 429,
  quota_exceeded: 429,
  upload_paused: 503,
  budget_reached: 503,
  fallback_consent_required: 409,
  provider_unavailable: 503,
  deadline_exceeded: 504,
  internal: 500,
};

/** An error that maps to the shared `{ error: { code, message, retryable } }` body. Messages are user-safe. */
export class HttpError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;
  readonly retryAfterSeconds: number | undefined;
  /** Why paid answering is paused: set on 409 fallback_consent_required and 503 budget_reached (3.7). */
  readonly pausedReason: PausedReason | undefined;

  constructor(
    code: ErrorCode,
    message: string,
    opts: { retryable?: boolean; retryAfterSeconds?: number; pausedReason?: PausedReason } = {},
  ) {
    super(message);
    this.name = "HttpError";
    this.code = code;
    this.retryable = opts.retryable ?? false;
    this.retryAfterSeconds = opts.retryAfterSeconds;
    this.pausedReason = opts.pausedReason;
  }

  get status(): number {
    return STATUS[this.code];
  }

  toBody(): ErrorBody {
    const error: ErrorBody["error"] = {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
    };
    if (this.pausedReason) error.pausedReason = this.pausedReason;
    return { error };
  }
}

export const notFound = () => new HttpError("not_found", "Not found.");

export function statusFor(code: ErrorCode): number {
  return STATUS[code];
}

/** 404 for unknown routes, in the shared error shape. */
export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json(notFound().toBody());
};

/** Last middleware: never leaks internals; logs the error class and code only. */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (res.headersSent) {
    res.end();
    return;
  }
  if (err instanceof HttpError) {
    if (err.retryAfterSeconds !== undefined)
      res.setHeader("Retry-After", String(err.retryAfterSeconds));
    res.status(err.status).json(err.toBody());
    return;
  }
  // body-parser errors carry a status and type
  const status = typeof err?.status === "number" ? err.status : 500;
  if (status === 413) {
    res.status(413).json(new HttpError("too_large", "Request too large.").toBody());
    return;
  }
  if (status === 400) {
    res.status(400).json(new HttpError("invalid_input", "Invalid request.").toBody());
    return;
  }
  log.error("unhandled_error", {
    route: req.path,
    method: req.method,
    errorName: err?.name ?? "Error",
  });
  res
    .status(500)
    .json(new HttpError("internal", "Something went wrong.", { retryable: true }).toBody());
};
