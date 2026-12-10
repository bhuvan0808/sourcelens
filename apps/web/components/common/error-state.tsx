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
 * An error in place of the content that failed: what happened, then what to do (DESIGN.md
 * section 10). Pass the error from a query, mutation, `askStream` or `uploadPdf`, and `onRetry`
 * (for example `query.refetch`) so "Try again" can work. Copy comes from `describeError`.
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
        "flex flex-col items-start gap-2 border-l-2 border-danger py-1 pl-4",
        className,
      )}
    >
      <p className="flex items-center gap-2 type-ui font-medium text-foreground">
        <CircleAlertIcon aria-hidden="true" className="size-4 shrink-0 text-danger" />
        {title}
      </p>
      <p className="max-w-measure type-ui text-muted-foreground">{message}</p>
      {next && <div className="mt-2">{next}</div>}
    </div>
  );
}
