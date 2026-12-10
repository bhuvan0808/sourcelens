/**
 * The web app's security headers (IMPLEMENTATION.md 11.4), built in one place and sent from two:
 *
 * - next.config.ts `headers()` sends them on every response. That needs no per-request work, so
 *   the marketing pages stay static.
 * - proxy.ts replaces the policy on the pages that are rendered per request (`usesNonce`) with
 *   the same policy carrying a nonce in place of 'unsafe-inline' scripts.
 *
 * This module is also loaded by next.config.ts, outside the app bundle: it imports nothing and
 * reads no environment itself (no `@/` alias, no `lib/env`).
 *
 * The policy starts from `default-src 'self'`. Every source beyond 'self' has its reason written
 * next to it; add one only with a reason.
 */

/** Cloudflare Turnstile, the bot check on guest sign-in: its script, and the frame it draws. */
const TURNSTILE = "https://challenges.cloudflare.com";

/** The player for YouTube documents: the privacy-enhanced embed, which sets no cookies until play. */
const YOUTUBE_PLAYER = "https://www.youtube-nocookie.com";

/** YouTube video thumbnails, shown beside YouTube documents. */
const YOUTUBE_THUMBNAILS = "https://i.ytimg.com";

export type CspMode = "report-only" | "enforce";

export type CspInput = {
  /** NEXT_PUBLIC_API_URL. */
  apiUrl: string | undefined;
  /** NEXT_PUBLIC_SUPABASE_URL. */
  supabaseUrl: string | undefined;
  /** True under `next dev` only. */
  isDev?: boolean;
  /** Per-request nonce (proxy.ts). Without one, inline scripts are allowed: see script-src. */
  nonce?: string;
};

/**
 * Pages that get a nonce. Only pages rendered on every request can: Next.js writes the nonce
 * into its inline scripts while rendering, and a prerendered page has none. These are the home
 * ("/", which reads the session and can show the person's chat and document titles), the
 * signed-in sections, which show document text, and /sign-in. If one of them is ever made static,
 * remove it here first, or its scripts will be blocked.
 *
 * The list is exact routes, not prefixes, and must match the ƒ pages in the build's route table.
 * An address under one of them that matches no route (/library/xyz) is answered with the
 * prerendered not-found page; under a nonce policy every inline script on it would be blocked.
 *
 * A policy belongs to the document, not the route: a page reached without a full page load keeps
 * the policy of the document it started in. Links from the static pages to these routes are
 * therefore full page loads (components/shell/document-link.tsx).
 */
const NONCE_ROUTES = [
  /^\/$/,
  /^\/sign-in$/,
  /^\/library$/,
  /^\/workspace$/,
  /^\/receipts$/,
  /^\/receipts\/[^/]+$/,
  /^\/account$/,
];

export function usesNonce(pathname: string): boolean {
  return NONCE_ROUTES.some((route) => route.test(pathname));
}

export function cspHeaderName(mode: CspMode): string {
  return mode === "enforce" ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only";
}

/**
 * The origin of an http(s) URL, or null. An unset or malformed variable adds no source, so a
 * mistake can only make the policy stricter; `lib/env.ts` is what fails the build when one is
 * missing.
 */
function httpOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

export function buildCsp({ apiUrl, supabaseUrl, isDev = false, nonce }: CspInput): string {
  const api = httpOrigin(apiUrl);
  const supabase = httpOrigin(supabaseUrl);
  // https -> wss (http -> ws locally): Supabase Realtime uses a WebSocket on the same host.
  const supabaseSocket = supabase?.replace(/^http/, "ws") ?? null;

  const directives: Array<[name: string, sources: Array<string | null | false>]> = [
    // Anything not listed below (media, manifests, prefetches) may come from this site only.
    ["default-src", ["'self'"]],
    [
      "script-src",
      [
        "'self'",
        // Next.js starts every page with inline scripts (the data React hydrates from). Pages
        // rendered per request carry a nonce on them. The marketing pages are prerendered, so
        // they cannot, and their inline scripts differ per page and per build, so hashes are not
        // practical either: there, and on any path proxy.ts does not cover, 'unsafe-inline'.
        // Those pages show no document text and no user content.
        nonce ? `'nonce-${nonce}'` : "'unsafe-inline'",
        // pdf.js compiles its JPEG 2000, JBIG2 and colour decoders (public/pdfjs/wasm) with
        // WebAssembly.instantiate, in the worker. This allows WebAssembly only, not eval().
        "'wasm-unsafe-eval'",
        TURNSTILE,
        // Development only: React's dev build and Turbopack's hot reload evaluate strings.
        isDev && "'unsafe-eval'",
      ],
    ],
    // 'unsafe-inline' for two things a nonce cannot cover. React writes `style` attributes into
    // the HTML (the answer-flow diagram, reader highlights, toasts), and attributes take no
    // nonce or hash. Libraries add <style> elements at run time (sonner on every page). Styles
    // run no script, and img-src, font-src and connect-src below leave injected CSS nowhere to
    // send anything.
    ["style-src", ["'self'", "'unsafe-inline'"]],
    // Signed PDF URLs are fetched by pdf.js (connect-src), never shown as images. The one remote
    // image origin is YouTube's thumbnail host, for YouTube documents. Answers still cannot show
    // images: the allow-listed Markdown component drops them (11.3 threat table).
    ["img-src", ["'self'", "blob:", "data:", YOUTUBE_THUMBNAILS]],
    ["font-src", ["'self'"]],
    // The API, and Supabase: auth, Realtime, and Storage for uploads and the signed PDF URLs.
    ["connect-src", ["'self'", api, supabase, supabaseSocket]],
    // The pdf.js worker is bundled and served from this origin; blob: is pdf.js's fallback.
    ["worker-src", ["'self'", "blob:"]],
    // Turnstile's challenge, and the YouTube player for YouTube documents.
    ["frame-src", [TURNSTILE, YOUTUBE_PLAYER]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
    ["form-action", ["'self'"]],
    ["frame-ancestors", ["'none'"]],
  ];

  return directives
    .map(([name, sources]) => [name, ...sources.filter(Boolean)].join(" "))
    .join("; ");
}

/**
 * CSP_MODE, read when the app is built: unset or "report-only" sends Content-Security-Policy-Report-Only (browsers log
 * violations and block nothing); "enforce" sends Content-Security-Policy. Any other value is an
 * error, so a typo cannot leave the policy off without anyone noticing.
 */
export function parseCspMode(value: string | undefined): CspMode {
  if (value === undefined || value === "" || value === "report-only") return "report-only";
  if (value === "enforce") return "enforce";
  throw new Error('CSP_MODE must be "report-only" or "enforce".');
}

export function securityHeaders(
  input: CspInput & { mode: CspMode },
): Array<{ key: string; value: string }> {
  return [
    {
      key: cspHeaderName(input.mode),
      value: buildCsp(input),
    },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    // For browsers that do not read frame-ancestors; also in force while the CSP only reports.
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  ];
}
