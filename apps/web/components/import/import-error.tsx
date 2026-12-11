"use client";

import { CircleAlertIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { AuthActionError, linkGoogle } from "@/lib/auth/client";
import type { ImportErrorView } from "@/lib/import/messages";

/**
 * An import error in words with an icon in the error colour (DESIGN.md section 2), then the next
 * action as a link-styled control: try again, review the free providers, open a page, or link a
 * Google account. The icon stays on the first line of the text, however far the text wraps, and
 * the action follows the last word. Render it inside a `role="alert"` region.
 */
export function ImportErrorMessage({
  error,
  onRetry,
}: {
  error: ImportErrorView;
  onRetry: () => void;
}) {
  const [linkError, setLinkError] = useState<string | null>(null);
  const action = error.action;

  return (
    <span className="inline-flex max-w-full items-start gap-2 text-left text-foreground">
      <CircleAlertIcon aria-hidden="true" className="mt-px size-4 shrink-0 text-status-error" />
      <span className="min-w-0">
        {linkError ?? error.message}{" "}
        <ImportErrorAction action={action} onRetry={onRetry} onLinkError={setLinkError} />
      </span>
    </span>
  );
}

function ImportErrorAction({
  action,
  onRetry,
  onLinkError,
}: {
  action: ImportErrorView["action"];
  onRetry: () => void;
  onLinkError: (message: string | null) => void;
}) {
  return (
    <>
      {action?.kind === "retry" ? (
        <Button variant="link" size="xs" className="px-0" onClick={onRetry}>
          {action.label}
        </Button>
      ) : action?.kind === "link" ? (
        <Button
          variant="link"
          size="xs"
          className="px-0"
          nativeButton={false}
          render={<Link href={action.href} />}
        >
          {action.label}
        </Button>
      ) : action?.kind === "link-google" ? (
        <Button
          variant="link"
          size="xs"
          className="px-0"
          onClick={() => {
            onLinkError(null);
            // Keeps the guest workspace: the callback links Google to this account.
            linkGoogle("/").catch((cause: unknown) => {
              onLinkError(
                cause instanceof AuthActionError
                  ? cause.message
                  : "Google could not be linked. Try again.",
              );
            });
          }}
        >
          {action.label}
        </Button>
      ) : null}
    </>
  );
}
