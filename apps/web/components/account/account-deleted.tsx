"use client";

import { useQueryClient } from "@tanstack/react-query";
import { CircleCheckIcon, HourglassIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { PageContainer, PageHeader } from "@/components/common/page-header";
import { StatusLine } from "@/components/common/status-line";
import { DeletionLimits } from "@/components/receipts/deletion-limits";
import { Button } from "@/components/ui/button";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

const NEXT_STEPS = [
  "Every document’s files, pages, passages and brief are removed, and each removal is checked.",
  "Conversations, saved answers, settings, usage records and receipts are removed.",
  "Then the account itself is deleted.",
] as const;

/**
 * Shown in place of the account page once DELETE /account has been accepted. It signs this
 * browser out (local scope, as the user menu does) and clears every cached query, then confirms in
 * plain words. The account's pages are protected, so the confirmation lives here rather than at a
 * new address; "Go to the home page" is a full page load so nothing of the session remains.
 */
export function AccountDeleted() {
  const queryClient = useQueryClient();
  const headingRef = useRef<HTMLSpanElement>(null);
  const started = useRef(false);
  const [signedOut, setSignedOut] = useState(false);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      try {
        // auth-js removes the stored session before it calls the server, so this browser is
        // signed out even if that request fails (see useSignOut in lib/auth/client.ts).
        await getSupabaseBrowserClient().auth.signOut({ scope: "local" });
      } catch {
        // Only a throwing auth listener lands here, after the session was already removed.
      } finally {
        // The account's sections have unmounted, so no query is observed and none refetches.
        queryClient.clear();
        setSignedOut(true);
      }
    })();
  }, [queryClient]);

  return (
    <PageContainer>
      <PageHeader
        className="border-b-0 pb-0"
        eyebrow="Account"
        title={
          <span ref={headingRef} tabIndex={-1} className="outline-none">
            Your account is being deleted
          </span>
        }
        description="Your documents stopped answering questions when you confirmed. Everything in the account is being removed now, the account itself last."
      />
      <div className="mt-8 flex max-w-2xl flex-col gap-6">
        <div role="status" aria-live="polite">
          {signedOut ? (
            <StatusLine tone="verified" icon={CircleCheckIcon}>
              You are signed out of this browser.
            </StatusLine>
          ) : (
            <StatusLine tone="neutral" icon={HourglassIcon}>
              Signing you out of this browser…
            </StatusLine>
          )}
        </div>

        <section
          aria-labelledby="deletion-steps-title"
          className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 sm:p-6"
        >
          <h2 id="deletion-steps-title" className="type-title text-foreground">
            What happens now
          </h2>
          <ol className="flex flex-col">
            {NEXT_STEPS.map((step, index) => (
              <li
                key={step}
                className="grid grid-cols-[2.25rem_minmax(0,1fr)] items-start border-b border-border py-3 type-ui text-foreground last:border-b-0"
              >
                <span
                  aria-hidden="true"
                  className="grid size-6 place-items-center rounded-full bg-primary-soft type-meta text-foreground"
                >
                  {index + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
          <p className="type-ui-sm text-muted-foreground">
            There is no receipt to keep: receipts are removed with the account. You can start again
            at any time from the home page.
          </p>
        </section>

        <DeletionLimits className="rounded-2xl border border-border bg-card p-5 sm:p-6" />

        <div>
          <Button nativeButton={false} render={<a href="/" />}>
            Go to the home page
          </Button>
        </div>
      </div>
    </PageContainer>
  );
}
