"use client";

import type { ErrorCode } from "@sourcelens/shared";
import { cn } from "cn";
import { CircleAlertIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { Button } from "@/components/ui/button";
import { ApiError, isAbortError } from "@/lib/api/client";
import { describeError } from "@/lib/api/errors";
import { signInHref } from "@/lib/auth/paths";

/**
 * Codes whose message from the API (or from the client-side file check) names the specific
 * limit or conflict, which is more useful than the generic sentence for the code.
 */
export const SPECIFIC_MESSAGE_CODES: readonly ErrorCode[] = [
  "conflict",
  "quota_exceeded",
  "upload_paused",
  "too_large",
  "unsupported_type",
  "invalid_input",
];

/** Title and sentence for an action that failed; the API's own words where they are specific. */
export function actionErrorCopy(
  error: unknown,
  specificCodes: readonly ErrorCode[] = SPECIFIC_MESSAGE_CODES,
): { title: string; message: string } {
  const described = describeError(error);
  if (
    error instanceof ApiError &&
    specificCodes.includes(error.code) &&
    error.message.trim().length > 0
  ) {
    return { title: described.title, message: error.message };
  }
  return { title: described.title, message: described.message };
}

/**
 * Titles for upload failures. The API uses `quota_exceeded` for plan limits (documents, storage)
 * as well as daily allowances, so "Daily limit reached" would often be wrong here.
 */
const UPLOAD_TITLES: Partial<Record<ErrorCode, string>> = {
  quota_exceeded: "No room for this file",
  invalid_input: "This file cannot be added",
  conflict: "This document is busy",
};

export function uploadErrorTitle(error: unknown): string | undefined {
  return error instanceof ApiError ? UPLOAD_TITLES[error.code] : undefined;
}

/** The session has ended: polling should stop, and the next step is signing in again. */
export function isSessionEnded(error: unknown): boolean {
  return error instanceof ApiError && error.code === "unauthorized";
}

/**
 * The failure of something the person just did, shown next to the control (DESIGN.md: errors
 * that have a place on the page are inline, never a toast). Aborts render nothing. `title`
 * replaces the generic heading when the context knows better.
 */
export function InlineError({
  error,
  specificCodes,
  title: titleOverride,
  className,
}: {
  error: unknown;
  specificCodes?: readonly ErrorCode[];
  title?: string;
  className?: string;
}) {
  const pathname = usePathname();
  if (!error || isAbortError(error)) return null;
  const copy = actionErrorCopy(error, specificCodes);
  const title = titleOverride ?? copy.title;
  const { message } = copy;
  const { action } = describeError(error);

  return (
    <div role="alert" className={cn("flex flex-col items-start gap-2", className)}>
      <p className="flex items-start gap-1.5 type-ui-sm text-status-error">
        <CircleAlertIcon aria-hidden="true" className="mt-px size-4 shrink-0" />
        <span className="min-w-0">
          <span className="font-medium">{title}.</span> {message}
        </span>
      </p>
      {action.kind === "sign-in" && (
        <Button
          variant="link"
          size="sm"
          nativeButton={false}
          render={<Link href={signInHref(pathname)} />}
        >
          Sign in again
        </Button>
      )}
      {action.kind === "link" && action.href !== pathname && (
        <Button variant="link" size="sm" nativeButton={false} render={<Link href={action.href} />}>
          {action.label}
        </Button>
      )}
    </div>
  );
}
