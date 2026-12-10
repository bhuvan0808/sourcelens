"use client";

import { isAuthError } from "@supabase/supabase-js";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";

import { safeNextPath } from "@/lib/auth/paths";
import { env } from "@/lib/env";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

/**
 * Browser-side auth actions. Errors are AuthActionError with a fixed, user-safe message; the
 * provider's own error text is never shown or logged.
 */
export class AuthActionError extends Error {
  override readonly name = "AuthActionError";
}

/** The OAuth return address: our callback, carrying a sanitised `next`. */
export function oauthRedirectTo(next?: string | null): string {
  return `${env.siteUrl}/auth/callback?next=${encodeURIComponent(safeNextPath(next))}`;
}

/** Leaves the page for Google. Resolves only if the redirect could not start. */
export async function signInWithGoogle(next?: string | null): Promise<void> {
  const { error } = await getSupabaseBrowserClient().auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: oauthRedirectTo(next) },
  });
  if (error) throw new AuthActionError("Google sign-in could not start. Try again.");
}

/**
 * Turns the current guest into a Google account, keeping the workspace. Leaves the page for
 * Google; the callback finishes the link.
 */
export async function linkGoogle(next?: string | null): Promise<void> {
  const { error } = await getSupabaseBrowserClient().auth.linkIdentity({
    provider: "google",
    options: { redirectTo: oauthRedirectTo(next) },
  });
  if (error) {
    throw new AuthActionError(
      error.code === "manual_linking_disabled"
        ? "Linking a Google account is turned off right now."
        : "Google could not be linked. Try again.",
    );
  }
}

/** Starts a guest (anonymous) session. `captchaToken` comes from Turnstile and works once. */
export async function signInAsGuest(captchaToken: string): Promise<void> {
  const { error } = await getSupabaseBrowserClient().auth.signInAnonymously({
    options: { captchaToken },
  });
  if (!error) return;

  const code = isAuthError(error) ? error.code : undefined;
  if (error.status === 429 || code === "over_request_rate_limit") {
    throw new AuthActionError(
      "Too many guest sessions were started from this network. Try again in an hour, or continue with Google.",
    );
  }
  if (code === "captcha_failed") {
    throw new AuthActionError("The security check did not pass. Try again.");
  }
  if (code === "anonymous_provider_disabled") {
    throw new AuthActionError(
      "Guest access is turned off right now. Continue with Google instead.",
    );
  }
  throw new AuthActionError("A guest session could not be started. Try again.");
}

/**
 * Signs out of this browser, clears every cached query, and returns to the home page.
 * Never rejects. `pending` is true while it runs.
 */
export function useSignOut(): { signOut: () => Promise<void>; pending: boolean } {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [pending, setPending] = useState(false);

  const signOut = useCallback(async () => {
    setPending(true);
    try {
      // "local" ends this browser's session; other devices stay signed in. auth-js 2.120 removes
      // the stored session before it calls the server, so this device is signed out even when that
      // request fails (only the server-side revoke is lost). Its returned error is not shown.
      await getSupabaseBrowserClient().auth.signOut({ scope: "local" });
    } catch {
      // Only a throwing auth listener lands here, after the session was already removed.
    } finally {
      queryClient.clear();
      router.replace("/");
      router.refresh();
      setPending(false);
    }
  }, [queryClient, router]);

  return { signOut, pending };
}
