"use client";

import { Turnstile, type TurnstileInstance } from "@marsidev/react-turnstile";
import { PLAN_LIMITS } from "@sourcelens/shared";
import { LoaderCircleIcon, LockKeyholeIcon, UserRoundIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { GoogleG } from "@/app/sign-in/google-g";
import { Logo } from "@/components/brand/logo";
import { StatusLine } from "@/components/common/status-line";
import { DocumentLink } from "@/components/shell/document-link";
import { Button } from "@/components/ui/button";
import { AuthActionError, signInAsGuest, signInWithGoogle } from "@/lib/auth/client";
import { AUTH_ERROR_MESSAGES, type AuthErrorCode } from "@/lib/auth/messages";
import type { SignInMethod } from "@/lib/auth/paths";
import { env } from "@/lib/env";
import { formatBytes, pluralize } from "@/lib/format";

type CaptchaState = "loading" | "ready" | "failed";

const guest = PLAN_LIMITS.guest;
const user = PLAN_LIMITS.user;

function messageOf(error: unknown, fallback: string): string {
  return error instanceof AuthActionError ? error.message : fallback;
}

/** The card every state of the page sits in: the logo, the welcome and the actions. */
function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="flex w-full max-w-md flex-col gap-7 rounded-2xl border border-border bg-card p-6 shadow-raised sm:p-8">
      <div className="flex flex-col items-center gap-5 text-center">
        {/* The heading names SourceLens, so the logo is decorative here. */}
        <Logo variant="on-dark" height={30} title="" />
        <div className="flex flex-col gap-2">
          <h1 className="type-display text-foreground">Welcome to SourceLens</h1>
          <p className="type-ui text-foreground-soft">
            Ask your documents. Each sentence of an answer is checked against the passage it cites,
            and only your account can open your documents.
          </p>
        </div>
      </div>
      {children}
    </div>
  );
}

/**
 * The two ways in: Google (keeps the workspace) and a guest session behind a Turnstile check.
 * `method` ("google" | "guest") moves focus to that action, for links like /sign-in?method=guest.
 */
export function SignInPanel({
  next,
  method,
  error,
  signedIn,
}: {
  next: string;
  method: SignInMethod | null;
  error: AuthErrorCode | null;
  signedIn: boolean;
}) {
  const router = useRouter();
  const googleRef = useRef<HTMLButtonElement>(null);
  const guestRef = useRef<HTMLButtonElement>(null);
  const turnstileRef = useRef<TurnstileInstance>(null);

  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaState, setCaptchaState] = useState<CaptchaState>("loading");
  const [pending, setPending] = useState<SignInMethod | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (method === "google") googleRef.current?.focus();
    else if (method === "guest") guestRef.current?.focus();
  }, [method]);

  if (signedIn) {
    return (
      <Shell>
        {error && (
          <StatusLine tone="danger" as="div" className="type-ui">
            {AUTH_ERROR_MESSAGES[error]}
          </StatusLine>
        )}
        <Button size="lg" className="w-full" nativeButton={false} render={<Link href={next} />}>
          Continue
        </Button>
      </Shell>
    );
  }

  const continueWithGoogle = async () => {
    setActionError(null);
    setPending("google");
    try {
      await signInWithGoogle(next);
      // The browser is now leaving for Google; keep the pending state.
    } catch (cause) {
      setActionError(messageOf(cause, "Google sign-in could not start. Try again."));
      setPending(null);
    }
  };

  const continueAsGuest = async () => {
    if (!captchaToken || pending) return;
    setActionError(null);
    setPending("guest");
    try {
      await signInAsGuest(captchaToken);
      router.replace(next);
      router.refresh();
    } catch (cause) {
      setActionError(messageOf(cause, "A guest session could not be started. Try again."));
      setPending(null);
      // A Turnstile token works once: get a fresh one for the next attempt.
      setCaptchaToken(null);
      setCaptchaState("loading");
      turnstileRef.current?.reset();
    }
  };

  let guestStatus = "";
  if (pending === "guest") guestStatus = "Starting your guest session…";
  else if (captchaState === "failed")
    guestStatus = "The security check could not run. Reload the page, or continue with Google.";
  else if (captchaState === "loading") guestStatus = "Running a quick security check…";
  else guestStatus = "Security check passed.";

  return (
    <Shell>
      {error && (
        <StatusLine tone="danger" as="div" className="type-ui">
          <span role="alert">{AUTH_ERROR_MESSAGES[error]}</span>
        </StatusLine>
      )}

      <section aria-labelledby="sign-in-google" className="flex flex-col gap-2.5">
        <h2 id="sign-in-google" className="sr-only">
          Continue with Google
        </h2>
        <Button
          ref={googleRef}
          size="lg"
          variant="secondary"
          className="w-full border-border-strong"
          onClick={continueWithGoogle}
          disabled={pending !== null}
          focusableWhenDisabled
          aria-busy={pending === "google" || undefined}
        >
          <GoogleG className="size-5" />
          {pending === "google" ? "Opening Google…" : "Continue with Google"}
        </Button>
        <p className="text-center type-ui-sm text-muted-foreground">
          Your workspace stays until you delete it: up to {pluralize(user.maxDocuments, "document")}
          , each up to {formatBytes(user.maxFileBytes)} and {user.maxPages} pages.
        </p>
      </section>

      <div className="flex items-center gap-3" role="presentation">
        <span className="h-px flex-1 bg-border" />
        <span className="type-ui-sm text-muted-foreground">or</span>
        <span className="h-px flex-1 bg-border" />
      </div>

      <section aria-labelledby="sign-in-guest" className="flex flex-col gap-2.5">
        <h2 id="sign-in-guest" className="sr-only">
          Try as a guest
        </h2>
        <Turnstile
          ref={turnstileRef}
          siteKey={env.turnstileSiteKey}
          options={{
            theme: "dark",
            size: "flexible",
            appearance: "interaction-only",
            language: "en",
          }}
          onSuccess={(token) => {
            setCaptchaToken(token);
            setCaptchaState("ready");
          }}
          onExpire={() => {
            setCaptchaToken(null);
            setCaptchaState("loading");
          }}
          onError={() => {
            setCaptchaToken(null);
            setCaptchaState("failed");
          }}
          className="w-full empty:hidden"
        />
        <Button
          ref={guestRef}
          variant="outline"
          size="lg"
          className="w-full"
          onClick={continueAsGuest}
          disabled={!captchaToken || pending !== null}
          focusableWhenDisabled
          aria-busy={pending === "guest" || undefined}
        >
          {pending === "guest" ? (
            <LoaderCircleIcon
              aria-hidden="true"
              data-icon="inline-start"
              className="animate-spin motion-reduce:animate-none"
            />
          ) : (
            <UserRoundIcon aria-hidden="true" data-icon="inline-start" />
          )}
          {pending === "guest" ? "Starting…" : "Try as guest"}
        </Button>
        <p className="text-center type-ui-sm text-muted-foreground">
          {pluralize(guest.maxDocuments, "document")} up to {formatBytes(guest.maxFileBytes)} and{" "}
          {guest.maxPages} pages each, {pluralize(guest.questionsPerDay, "question")} a day, deleted{" "}
          {guest.workspaceDays} days after your last visit unless you link a Google account.
        </p>
        <p aria-live="polite" className="text-center type-ui-sm text-foreground-soft">
          {guestStatus}
        </p>
      </section>

      {actionError && (
        <StatusLine tone="danger" as="div" className="type-ui">
          <span role="alert">{actionError}</span>
        </StatusLine>
      )}

      <div className="flex flex-col items-center gap-1.5 border-t border-border pt-5 text-center">
        <p className="flex items-center gap-1.5 type-meta text-muted-foreground">
          <LockKeyholeIcon aria-hidden="true" className="size-3.5" />
          Guest sign-in runs Cloudflare’s Turnstile check in your browser.
        </p>
        <p className="type-ui-sm text-muted-foreground">
          How your documents are handled:{" "}
          {/* A short word in a sentence: its hit area grows around it (24 px, 44 px for touch)
              and nothing moves. */}
          <DocumentLink
            href="/privacy"
            className="relative text-link underline underline-offset-3 after:absolute after:top-1/2 after:left-1/2 after:size-full after:min-h-6 after:-translate-1/2 hover:decoration-2 pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11"
          >
            Privacy
          </DocumentLink>
        </p>
      </div>
    </Shell>
  );
}
