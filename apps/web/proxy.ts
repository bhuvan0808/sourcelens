import { type CookieOptions, createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";

import { isProtectedPath, PATHNAME_HEADER } from "@/lib/auth/paths";
import { env } from "@/lib/env";
import { buildCsp, cspHeaderName, parseCspMode, usesNonce } from "@/lib/security/csp";

type PendingCookie = { name: string; value: string; options: CookieOptions };

/**
 * Runs before every page request (see `config.matcher`):
 * 1. refreshes the Supabase session and writes the new cookies to both the request and response;
 * 2. tells server layouts the current path (`x-sl-pathname`) so they can build `?next=`;
 * 3. sends signed-out visitors of /library, /workspace, /receipts and /account to /sign-in;
 * 4. on the pages rendered per request, replaces next.config.ts's Content-Security-Policy with
 *    one that carries a nonce (lib/security/csp.ts).
 * The API never trusts this: it verifies the bearer token on every call.
 */
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // Everything Supabase asked us to write, kept so a rebuilt response never drops an earlier write.
  const pendingCookies = new Map<string, PendingCookie>();
  const cacheHeaders: Record<string, string> = {};

  // Next.js reads the nonce from the policy on the request and puts it on its own scripts; the
  // browser checks them against the same policy on the response.
  const csp = usesNonce(pathname)
    ? {
        name: cspHeaderName(parseCspMode(process.env.CSP_MODE)),
        value: buildCsp({
          apiUrl: env.apiUrl,
          supabaseUrl: env.supabaseUrl,
          isDev: process.env.NODE_ENV === "development",
          nonce: Buffer.from(crypto.randomUUID()).toString("base64"),
        }),
      }
    : null;

  const nextResponse = () => {
    const headers = new Headers(request.headers);
    headers.set(PATHNAME_HEADER, `${pathname}${search}`);
    if (csp) headers.set(csp.name, csp.value);
    const next = NextResponse.next({ request: { headers } });
    if (csp) next.headers.set(csp.name, csp.value);
    return next;
  };

  const applyWrites = (response: NextResponse) => {
    for (const { name, value, options } of pendingCookies.values()) {
      response.cookies.set(name, value, options);
    }
    for (const [key, value] of Object.entries(cacheHeaders)) response.headers.set(key, value);
    return response;
  };

  let response = nextResponse();

  const supabase = createServerClient(env.supabaseUrl, env.supabasePublishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const cookie of cookiesToSet) {
          request.cookies.set(cookie.name, cookie.value);
          pendingCookies.set(cookie.name, cookie);
        }
        Object.assign(cacheHeaders, headers);
        // Rebuild so the forwarded request carries the refreshed cookies.
        response = applyWrites(nextResponse());
      },
    },
  });

  // Nothing may run between creating the client and this call (Supabase SSR guidance):
  // getClaims verifies the token and refreshes an expiring session.
  const { data } = await supabase.auth.getClaims();
  const signedIn = typeof data?.claims?.sub === "string";

  if (!signedIn && isProtectedPath(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/sign-in";
    url.search = "";
    url.searchParams.set("next", `${pathname}${search}`);
    const redirect = applyWrites(NextResponse.redirect(url));
    redirect.headers.set("Cache-Control", "private, no-store");
    return redirect;
  }

  return response;
}

export const config = {
  matcher: [
    // pdfjs/: the reader's static decoders, maps and fonts (.wasm, .bcmap, .pfb, .icc) need no session.
    "/((?!_next/static|_next/image|pdfjs/|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|txt|xml|webmanifest|woff2?|map)$).*)",
  ],
};
