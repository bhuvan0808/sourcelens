// Plain-words errors for imports (DESIGN.md section 8): what happened, then what to do next.
// API messages are user-safe and specific, so they are kept and given a next step for the kind of
// source. Never put document text, an address or a token in a message (invariant 15).
import { PLAN_LIMITS } from "@sourcelens/shared";

import { ApiError, isAbortError, NETWORK_ERROR_MESSAGE } from "@/lib/api/client";
import { pausedMessage } from "@/lib/api/errors";
import { AuthActionError } from "@/lib/auth/client";
import { formatRetryAfter } from "@/lib/format";

import { ImportFileError } from "./blocks";

export type ImportContext = "file" | "web" | "youtube" | "text" | "samples";

/** The next thing the person can do, shown as a button or link beside the message. */
export type ImportErrorAction =
  | { kind: "link"; label: string; href: string }
  | { kind: "link-google"; label: string }
  | { kind: "retry"; label: string };

export interface ImportErrorView {
  message: string;
  action: ImportErrorAction | null;
}

const NEXT_STEP: Record<ImportContext, string> = {
  file: "Try another file, or save it as a PDF and upload that.",
  web: "Try a different link, or paste the text.",
  youtube: "Try another video, or paste the transcript as text.",
  text: "Check the text and try again.",
  samples: "Try again in a minute.",
};

/**
 * When the reader itself is down, busy, out of time or not offered in the person's region. For a
 * video the fault is then not this video, so "try another video" would send the person to the
 * same wall: the transcript as text is the step that works.
 */
const UNAVAILABLE_STEP: Record<ImportContext, string> = {
  ...NEXT_STEP,
  youtube: "You can paste the transcript as text instead.",
};

function withStep(message: string, step: string): string {
  const trimmed = message.trim();
  const sentence = /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
  return `${sentence} ${step}`;
}

export function describeImportError(
  error: unknown,
  context: ImportContext,
  { isGuest }: { isGuest: boolean },
): ImportErrorView {
  if (error instanceof ImportFileError) {
    return { message: error.message, action: null };
  }
  if (error instanceof AuthActionError) {
    return {
      message: error.message,
      action: { kind: "link", label: "Sign in with Google", href: "/sign-in?method=google" },
    };
  }
  if (isAbortError(error)) {
    return { message: "Stopped. Nothing was added.", action: null };
  }
  if (!(error instanceof ApiError)) {
    return {
      message: "Something went wrong on this page. Reload it and try again.",
      action: null,
    };
  }

  const retry: ImportErrorAction = { kind: "retry", label: "Try again" };
  switch (error.code) {
    case "unauthorized":
      return {
        message: "Your session has ended. Sign in again to add this.",
        action: { kind: "link", label: "Sign in", href: "/sign-in" },
      };
    case "quota_exceeded":
      // The API says which limit was reached (documents or storage) and what to do about it.
      return isGuest
        ? {
            message:
              error.message.trim() ||
              `A guest workspace holds up to ${PLAN_LIMITS.guest.maxDocuments} documents. Delete one, or sign in with Google for more room.`,
            action: { kind: "link-google", label: "Sign in with Google" },
          }
        : {
            message:
              error.message.trim() ||
              "You have reached a limit of your plan. Delete a document in your library to make room.",
            action: { kind: "link", label: "Open your library", href: "/library" },
          };
    case "rate_limited":
      return {
        message:
          error.retryAfterSeconds && error.retryAfterSeconds > 0
            ? `You are adding sources faster than SourceLens allows. Try again in ${formatRetryAfter(error.retryAfterSeconds)}.`
            : "You are adding sources faster than SourceLens allows. Wait a few minutes and try again.",
        action: null,
      };
    case "upload_paused":
      return {
        message:
          "Adding documents is paused for everyone because shared storage is nearly full. Reading, asking and deleting still work.",
        action: null,
      };
    case "budget_reached":
      return { message: pausedMessage(error.pausedReason), action: null };
    case "fallback_consent_required":
      // The home and the library open the consent dialog themselves; this is what is left when
      // the answer comes back a second time.
      return {
        message:
          "YouTube videos are transcribed by Google Gemini’s free tier, which needs your permission first. Allow it to add this video, or paste the transcript as text.",
        action: { kind: "link", label: "Review free providers", href: "/account#providers-title" },
      };
    case "too_large":
      return {
        message: error.message.trim()
          ? withStep(error.message, NEXT_STEP[context])
          : "This is too large to add as one document. Split it into smaller parts.",
        action: null,
      };
    case "unsupported_type":
    case "invalid_input":
    case "not_found":
    case "conflict":
      return {
        message: withStep(error.message || "This could not be added.", NEXT_STEP[context]),
        action: null,
      };
    case "provider_unavailable":
    case "deadline_exceeded":
      return {
        message: withStep(
          error.message || "This could not be read right now.",
          UNAVAILABLE_STEP[context],
        ),
        action: error.retryable ? retry : null,
      };
    default:
      if (error.status === 0) return { message: NETWORK_ERROR_MESSAGE, action: retry };
      return {
        message:
          context === "web"
            ? "This web page could not be read. Try a different link, or paste the text."
            : "Something went wrong on our side. It was not your fault. Try again.",
        action: retry,
      };
  }
}
