"use client";

import { cn } from "cn";
import { CircleAlertIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { describeError } from "@/lib/api/errors";
import { signInHref } from "@/lib/auth/paths";

/**
 * An error in place of the content that failed, on a card with an icon: what happened, then what
 * to do, never coral (DESIGN.md section 8). Pass the error from a query, mutation, `askStream` or
 * `uploadPdf`, and `onRetry` (for example `query.refetch`) so "Try again" can work. Copy comes
 * from `describeError`.
 */
export function ErrorState({
  error,
  onRetry,
  className,
}: {
  error: unknown;
  onRetry?: () => void;
  className?: string;
}) {
  const pathname = usePathname();
  const { title, message, action } = describeError(error);

  let next: ReactNode = null;
  if (action.kind === "sign-in") {
    next = (
      <Button variant="outline" nativeButton={false} render={<Link href={signInHref(pathname)} />}>
        Sign in
      </Button>
    );
  } else if (action.kind === "retry" && onRetry) {
    next = (
      <Button variant="outline" onClick={onRetry}>
        {action.label}
      </Button>
    );
  } else if (action.kind === "link") {
    next = (
      <Button variant="outline" nativeButton={false} render={<Link href={action.href} />}>
        {action.label}
      </Button>
    );
  }

  return (
    <div
      role="alert"
      className={cn(
        "flex items-start gap-3 rounded-2xl border border-border bg-card p-4 text-left",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="grid size-9 shrink-0 place-items-center rounded-full bg-status-error-soft"
      >
        <CircleAlertIcon className="size-4 text-status-error" />
      </span>
      <div className="flex min-w-0 flex-col items-start gap-1">
        <p className="type-ui font-medium text-foreground">{title}</p>
        <p className="max-w-measure type-ui text-foreground-soft">{message}</p>
        {next && <div className="mt-2">{next}</div>}
      </div>
    </div>
  );
}
