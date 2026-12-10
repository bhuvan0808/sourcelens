import {
  API_ROUTES,
  ImportResponse,
  ImportTextRequest,
  ImportUrlRequest,
  ImportYoutubeRequest,
} from "@sourcelens/shared";
import type { z } from "zod";

import { ApiError, apiFetch } from "@/lib/api/client";

/**
 * The import routes (packages/shared/src/imports.ts): a document made from blocks the browser
 * converted or text the person pasted, from a public web page or linked PDF, or from a public
 * YouTube video. Each answers 201 with the new document, version 1 queued for indexing.
 * Requests carry the caller's bearer token through `apiFetch`; errors are ApiErrors parsed from
 * the shared ErrorBody. Never log a request body: it is document text (invariant 15).
 */

type Opts = { signal?: AbortSignal };

function checked<S extends z.ZodType>(schema: S, body: z.input<S>): z.output<S> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError({
      status: 0,
      code: "invalid_input",
      message: "That could not be sent as it is. Check it and try again.",
      retryable: false,
    });
  }
  return parsed.data;
}

/** POST /imports/text: a converted file or pasted text. */
export function importText(
  body: ImportTextRequest,
  { signal }: Opts = {},
): Promise<ImportResponse> {
  return apiFetch(API_ROUTES.importText, {
    method: "POST",
    body: checked(ImportTextRequest, body),
    schema: ImportResponse,
    signal,
  });
}

/** POST /imports/url: a public web page, or a public link to a PDF. */
export function importUrl(body: ImportUrlRequest, { signal }: Opts = {}): Promise<ImportResponse> {
  return apiFetch(API_ROUTES.importUrl, {
    method: "POST",
    body: checked(ImportUrlRequest, body),
    schema: ImportResponse,
    signal,
  });
}

/**
 * POST /imports/youtube: a public YouTube video, transcribed by Google Gemini's free tier.
 * 409 `fallback_consent_required` until the person has allowed Gemini; 503
 * `provider_unavailable` where Gemini is not offered.
 */
export function importYoutube(
  body: ImportYoutubeRequest,
  { signal }: Opts = {},
): Promise<ImportResponse> {
  return apiFetch(API_ROUTES.importYoutube, {
    method: "POST",
    body: checked(ImportYoutubeRequest, body),
    schema: ImportResponse,
    signal,
  });
}
