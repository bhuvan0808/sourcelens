"use client";

import { Turnstile, type TurnstileInstance } from "@marsidev/react-turnstile";
import { PLAN_LIMITS } from "@sourcelens/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { StatusLine } from "@/components/common/status-line";
import { Button } from "@/components/ui/button";
import { Marker, MarkerContent } from "@/components/ui/marker";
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
      <div className="flex flex-col items-start gap-6">
        {error && (
          <StatusLine tone="danger" as="div" className="type-ui">
            {AUTH_ERROR_MESSAGES[error]}
          </StatusLine>
        )}
        <Button size="lg" nativeButton={false} render={<Link href={next} />}>
          Return to your library
        </Button>
      </div>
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
  if (pending === "guest") guestStatus = "Starting your guest session.";
  else if (captchaState === "failed")
    guestStatus = "The security check could not run. Reload the page, or continue with Google.";
  else if (captchaState === "loading") guestStatus = "Running a quick security check.";
  else guestStatus = "Security check passed.";

  return (
    <div className="flex flex-col gap-8">
      {error && (
        <StatusLine tone="danger" as="div" className="type-ui">
          <span role="alert">{AUTH_ERROR_MESSAGES[error]}</span>
        </StatusLine>
      )}

      <section aria-labelledby="sign-in-google" className="flex flex-col items-start gap-3">
        <h2 id="sign-in-google" className="type-title text-foreground">
          Continue with Google
        </h2>
        <p className="type-ui text-muted-foreground">
          Your workspace stays until you delete it: up to {pluralize(user.maxDocuments, "document")}
          , each up to {formatBytes(user.maxFileBytes)} and {user.maxPages} pages.
        </p>
        <Button
          ref={googleRef}
          size="lg"
          className="w-full sm:w-auto"
          onClick={continueWithGoogle}
          disabled={pending !== null}
          focusableWhenDisabled
        >
          {pending === "google" ? "Opening Google" : "Continue with Google"}
        </Button>
      </section>

      <Marker variant="separator">
        <MarkerContent>or</MarkerContent>
      </Marker>

      <section aria-labelledby="sign-in-guest" className="flex flex-col items-start gap-3">
        <h2 id="sign-in-guest" className="type-title text-foreground">
          Try as a guest
        </h2>
        <ul className="flex list-disc flex-col gap-1 pl-5 type-ui text-muted-foreground marker:text-ink-subtle">
          <li>
            {pluralize(guest.maxDocuments, "document")}, each up to{" "}
            {formatBytes(guest.maxFileBytes)} and {guest.maxPages} pages
          </li>
          <li>{pluralize(guest.questionsPerDay, "question")} a day</li>
          <li>
            Deleted {guest.workspaceDays} days after you last use it, unless you link a Google
            account
          </li>
        </ul>
        <Turnstile
          ref={turnstileRef}
          siteKey={env.turnstileSiteKey}
          options={{
            theme: "light",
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
          className="w-full sm:w-auto"
          onClick={continueAsGuest}
          disabled={!captchaToken || pending !== null}
          focusableWhenDisabled
        >
          {pending === "guest" ? "Starting" : "Try as guest"}
        </Button>
        <p aria-live="polite" className="type-ui-sm text-muted-foreground">
          {guestStatus}
        </p>
        <p className="type-meta text-muted-foreground">
          Guest sign-in is protected by Cloudflare Turnstile.
        </p>
      </section>

      {actionError && (
        <StatusLine tone="danger" as="div" className="type-ui">
          <span role="alert">{actionError}</span>
        </StatusLine>
      )}
    </div>
  );
}
