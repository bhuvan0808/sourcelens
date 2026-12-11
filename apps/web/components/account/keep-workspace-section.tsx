"use client";

import { PLAN_LIMITS } from "@sourcelens/shared";
import { CircleAlertIcon, LoaderCircleIcon, ShieldCheckIcon } from "lucide-react";
import { useState } from "react";

import { SettingsCard } from "@/components/account/settings-card";
import { Button } from "@/components/ui/button";
import { AuthActionError, linkGoogle } from "@/lib/auth/client";
import { formatCount } from "@/lib/format";

/**
 * Guests only: link a Google account so the workspace is kept (it leaves for Google and comes
 * back here). The guest session's documents, conversations and receipts stay as they are.
 */
export function KeepWorkspaceSection({ headingId }: { headingId: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const link = async () => {
    setPending(true);
    setError(null);
    try {
      // Resolves once the browser is on its way to Google, so `pending` stays on.
      await linkGoogle("/account");
    } catch (caught) {
      setError(
        caught instanceof AuthActionError
          ? caught.message
          : "Google could not be linked. Try again.",
      );
      setPending(false);
    }
  };

  return (
    <SettingsCard id={headingId} title="Keep this workspace" icon={ShieldCheckIcon}>
      <div className="flex max-w-measure flex-col items-start gap-4">
        <p className="type-reading text-foreground">
          This is a guest workspace. It is deleted {PLAN_LIMITS.guest.workspaceDays} days after it
          was last used, and it cannot be opened again once you sign out.
        </p>
        <p className="type-ui text-muted-foreground">
          Link a Google account to keep its documents, conversations and receipts, with room for{" "}
          {formatCount(PLAN_LIMITS.user.maxDocuments)} documents instead of{" "}
          {formatCount(PLAN_LIMITS.guest.maxDocuments)}.
        </p>
        <Button onClick={() => void link()} disabled={pending} aria-busy={pending || undefined}>
          {pending && (
            <LoaderCircleIcon
              aria-hidden="true"
              data-icon="inline-start"
              className="animate-spin motion-reduce:animate-none"
            />
          )}
          Link a Google account
        </Button>
        {error && (
          <p role="alert" className="flex items-start gap-1.5 type-ui-sm text-status-error">
            <CircleAlertIcon aria-hidden="true" className="mt-px size-4 shrink-0" />
            <span className="min-w-0">{error}</span>
          </p>
        )}
      </div>
    </SettingsCard>
  );
}
