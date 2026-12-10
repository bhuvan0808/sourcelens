/**
 * Route rules shared by proxy.ts, the (app) layout, the sign-in page and the OAuth callback.
 * Plain functions with no imports, so they run anywhere (proxy, server, browser).
 */

/** Signed-out visitors to these sections go to /sign-in?next=<path>. */
export const PROTECTED_PREFIXES = ["/library", "/workspace", "/receipts", "/account"] as const;

/** Where a signed-in visitor lands when there is no usable `next`: the home, inside the app shell. */
export const DEFAULT_SIGNED_IN_PATH = "/";

/** Request header proxy.ts sets to the current path and query, so server layouts can build `next`. */
export const PATHNAME_HEADER = "x-sl-pathname";

export function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

const PLACEHOLDER_ORIGIN = "https://sourcelens.invalid";

/**
 * Returns `raw` only when it is a same-site relative path ("/workspace?d=1"); otherwise
 * `fallback`. Blocks open redirects: absolute URLs, protocol-relative "//host", backslash tricks,
 * control characters, and loops back into the sign-in flow.
 */
export function safeNextPath(
  raw: string | null | undefined,
  fallback: string = DEFAULT_SIGNED_IN_PATH,
): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2048) return fallback;
  if (!raw.startsWith("/") || raw.startsWith("//")) return fallback;
  // Backslashes and control characters: browsers normalise "/\evil.com" to "//evil.com".
  for (const char of raw) {
    const code = char.charCodeAt(0);
    if (char === "\\" || code < 0x20 || code === 0x7f) return fallback;
  }

  let url: URL;
  try {
    url = new URL(raw, PLACEHOLDER_ORIGIN);
  } catch {
    return fallback;
  }
  if (url.origin !== PLACEHOLDER_ORIGIN) return fallback;
  if (url.pathname === "/sign-in" || url.pathname.startsWith("/auth/")) return fallback;

  return `${url.pathname}${url.search}${url.hash}`;
}

export type SignInMethod = "google" | "guest";

/** Builds "/sign-in?next=...". `next` is sanitised; the default destination is left implicit. */
export function signInHref(next?: string | null, options: { method?: SignInMethod } = {}): string {
  const params = new URLSearchParams();
  const safe = safeNextPath(next, "");
  if (safe && safe !== DEFAULT_SIGNED_IN_PATH) params.set("next", safe);
  if (options.method) params.set("method", options.method);
  const query = params.toString();
  return query ? `/sign-in?${query}` : "/sign-in";
}
