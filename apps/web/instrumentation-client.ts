import { z } from "zod";

/**
 * Runs in the browser before any other app code (a Next.js file convention).
 *
 * Zod speeds up object parsing by compiling code with `new Function`, and probes for it the
 * first time an object schema is built. The Content-Security-Policy forbids that
 * (lib/security/csp.ts has no 'unsafe-eval'), so the probe would be reported as a violation on
 * every page. Turning the compiler off here, before the first schema exists, skips the probe.
 * Parsing behaves the same; the server keeps the compiler.
 */
z.config({ jitless: true });
