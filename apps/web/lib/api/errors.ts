import {
  type ErrorCode,
  PAUSED_MESSAGES,
  PAUSED_SUFFIX,
  type PausedReason,
  PLAN_LIMITS,
} from "@sourcelens/shared";

import { ApiError, isAbortError, NETWORK_ERROR_MESSAGE } from "@/lib/api/client";
import { formatBytes, formatRetryAfter } from "@/lib/format";

/**
 * Why paid answering is paused, in the words of DECISIONS.md 3.7, without "Reading and deleting
 * still work." Only `daily_cap` and `user_quota` promise a time; an unknown reason promises none.
 */
export function pausedReasonText(reason: PausedReason | null | undefined): string {
  return PAUSED_MESSAGES[reason ?? "disabled"];
}

/** The full paused message: the reason, then "Reading and deleting still work." */
export function pausedMessage(reason: PausedReason | null | undefined): string {
  return `${pausedReasonText(reason)} ${PAUSED_SUFFIX}`;
}

/** The next thing a person can do about an error. */
export type ErrorAction =
  | { kind: "sign-in" }
  | { kind: "retry"; label: string }
  | { kind: "link"; label: string; href: string }
  | { kind: "none" };

export interface ErrorDescription {
  code: ErrorCode;
  /** A short heading in sentence case. */
  title: string;
  /** One or two plain sentences: what happened and what still works. */
  message: string;
  action: ErrorAction;
}

const RETRY: ErrorAction = { kind: "retry", label: "Try again" };

function waitSentence(seconds: number | null, fallback: string): string {
  return seconds !== null && seconds > 0 ? `Try again in ${formatRetryAfter(seconds)}.` : fallback;
}

/**
 * Human copy for any error a screen can meet (DESIGN.md voice: plain, no blame, say what still
 * works). Pass the error from a query, a mutation, `askStream` or `uploadPdf`.
 * Server messages are user-safe and are used where they carry specifics (conflicts, quotas).
 */
export function describeError(error: unknown): ErrorDescription {
  if (isAbortError(error)) {
    return {
      code: "internal",
      title: "Stopped",
      message: "The request was cancelled.",
      action: RETRY,
    };
  }
  if (!(error instanceof ApiError)) {
    return {
      code: "internal",
      title: "Something went wrong",
      message: "This part of the page could not load. Try again.",
      action: RETRY,
    };
  }

  const wait = error.retryAfterSeconds;

  switch (error.code) {
    case "unauthorized":
      return {
        code: error.code,
        title: "Your session has ended",
        message: "Sign in again to continue. Your documents are safe.",
        action: { kind: "sign-in" },
      };
    case "not_found":
      return {
        code: error.code,
        title: "Not found",
        message: "This item does not exist, or it was deleted.",
        action: { kind: "link", label: "Back to your library", href: "/library" },
      };
    case "conflict":
      return {
        code: error.code,
        title: "Something else is in progress",
        message: error.message || "Wait for it to finish, then try again.",
        action: RETRY,
      };
    case "too_large":
      return {
        code: error.code,
        title: "This file is too large",
        message: `Guests can add PDFs up to ${formatBytes(PLAN_LIMITS.guest.maxFileBytes)} and ${PLAN_LIMITS.guest.maxPages} pages. With a Google account the limit is ${formatBytes(PLAN_LIMITS.user.maxFileBytes)} and ${PLAN_LIMITS.user.maxPages} pages.`,
        action: { kind: "none" },
      };
    case "unsupported_type":
      return {
        code: error.code,
        title: "This is not a PDF",
        message: "SourceLens reads PDF files only. Choose a PDF and try again.",
        action: { kind: "none" },
      };
    case "invalid_input":
      return {
        code: error.code,
        title: "That request was not valid",
        message: error.message || "Check what you entered and try again.",
        action: { kind: "none" },
      };
    case "rate_limited":
      return {
        code: error.code,
        title: "Too many requests",
        message: `You are going faster than SourceLens allows. ${waitSentence(wait, "Wait a moment and try again.")}`,
        action: RETRY,
      };
    case "quota_exceeded":
      return {
        code: error.code,
        title: "Daily limit reached",
        message:
          "You have used today's allowance. It resets at 00:00 UTC. Reading and deleting still work.",
        action: { kind: "link", label: "See your usage", href: "/account" },
      };
    case "upload_paused":
      return {
        code: error.code,
        title: "Uploads are paused",
        message:
          "SourceLens is near its storage limit, so new uploads are paused. Asking, reading and deleting still work.",
        action: { kind: "none" },
      };
    case "budget_reached":
      return {
        code: error.code,
        title: "Asking is paused",
        message: pausedMessage(error.pausedReason),
        action: { kind: "link", label: "Account settings", href: "/account" },
      };
    case "fallback_consent_required":
      return {
        code: error.code,
        title: "Free providers need your permission",
        message: `${pausedReasonText(error.pausedReason)} Free AI providers can answer instead if you allow them in your account settings, but they may keep or review the text they receive. ${PAUSED_SUFFIX}`,
        action: { kind: "link", label: "Account settings", href: "/account" },
      };
    case "provider_unavailable":
      return {
        code: error.code,
        title: "The model provider is unavailable",
        message: `No answer was written, so nothing unchecked was shown. ${waitSentence(wait, "Try again in a minute.")}`,
        action: RETRY,
      };
    case "deadline_exceeded":
      return {
        code: error.code,
        title: "That took too long",
        message:
          "SourceLens stops after 45 seconds rather than show an answer it has not checked. Try again, or ask a narrower question.",
        action: RETRY,
      };
    default:
      if (error.status === 0) {
        return {
          code: "internal",
          title: "Could not reach SourceLens",
          message: NETWORK_ERROR_MESSAGE.replace("Could not reach SourceLens. ", ""),
          action: RETRY,
        };
      }
      return {
        code: "internal",
        title: "Something went wrong",
        message: error.retryable
          ? `It was not your fault. ${waitSentence(wait, "Try again.")}`
          : "It was not your fault. Reload the page and try again.",
        action: error.retryable ? RETRY : { kind: "none" },
      };
  }
}
