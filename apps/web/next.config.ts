import type { NextConfig } from "next";

import { parseCspMode, securityHeaders } from "./lib/security/csp";

/** One switch for both senders of the policy: read once, here, when the app is built. */
const cspMode = parseCspMode(process.env.CSP_MODE);

const nextConfig: NextConfig = {
  // Local only: lets parallel dev servers and builds each use their own output folder
  // (NEXT_DIST_DIR=.next-agent2). Unset everywhere else, including on Vercel.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  transpilePackages: ["@sourcelens/shared"],
  // Compiles the build's CSP_MODE into proxy.ts, so its policy can never disagree with headers().
  env: { CSP_MODE: cspMode },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  /**
   * Security headers on every response (lib/security/csp.ts). Sent from here, so they need no
   * per-request work and the marketing pages stay static; proxy.ts swaps in a policy with a
   * nonce on the pages rendered per request. Static files get them too, so the pdf.js worker
   * script carries the same policy as the page that starts it.
   *
   * These are fixed when the app is built: changing CSP_MODE or a NEXT_PUBLIC_ origin takes a
   * new build (on Vercel, a redeploy).
   */
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders({
          mode: cspMode,
          apiUrl: process.env.NEXT_PUBLIC_API_URL,
          supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
          isDev: process.env.NODE_ENV === "development",
        }),
      },
    ];
  },
};

export default nextConfig;
