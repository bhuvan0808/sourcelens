"use client";

import { CircleAlertIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { AuthActionError, linkGoogle } from "@/lib/auth/client";
import type { ImportErrorView } from "@/lib/import/messages";

/**
 * An import error in words with an icon (no status colours yet, DESIGN.md section 2), then the
 * next action as a link-styled control: try again, open a page, or link a Google account.
 * Render it inside a `role="alert"` region.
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
    <span className="inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-foreground">
      <CircleAlertIcon aria-hidden="true" className="size-4 shrink-0 text-status-error" />
      <span>{linkError ?? error.message}</span>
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
            setLinkError(null);
            // Keeps the guest workspace: the callback links Google to this account.
            linkGoogle("/").catch((cause: unknown) => {
              setLinkError(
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
    </span>
  );
}
