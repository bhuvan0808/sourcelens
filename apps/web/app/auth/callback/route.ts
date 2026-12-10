import { type NextRequest, NextResponse } from "next/server";

import { authErrorFromProvider } from "@/lib/auth/messages";
import { safeNextPath } from "@/lib/auth/paths";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * OAuth return address for "Continue with Google" and for linking Google to a guest.
 * Exchanges the one-time code for a session cookie, then sends the person to `next`, which must be
 * a same-site relative path. Failures go back to /sign-in with one of our own error codes; the
 * provider's message is never echoed.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const next = safeNextPath(searchParams.get("next"));

  const backToSignIn = (code: string | null) => {
    const url = new URL("/sign-in", origin);
    url.searchParams.set("error", authErrorFromProvider(code));
    if (next) url.searchParams.set("next", next);
    return NextResponse.redirect(url);
  };

  const providerError = searchParams.get("error_code") ?? searchParams.get("error");
  if (providerError) return backToSignIn(providerError);

  const code = searchParams.get("code");
  if (!code) return backToSignIn(null);

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return backToSignIn(error.code ?? null);

  return NextResponse.redirect(new URL(next, origin));
}
