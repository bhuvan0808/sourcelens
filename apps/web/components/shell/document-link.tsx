import type { ComponentProps } from "react";

/**
 * A link that loads its destination as a new document, where `next/link` would swap the page in
 * place.
 *
 * Use it for every link from a static page (/how-it-works, /privacy, not-found, the error
 * boundary) to the home "/", /sign-in or a signed-in section: all of them carry a nonce policy. A Content-Security-Policy belongs to the document: after an
 * in-place navigation the app would keep running under the static pages' policy, which allows
 * inline scripts, and never receive the nonce policy that proxy.ts sends for those pages
 * (lib/security/csp.ts).
 */
export function DocumentLink({ children, ...props }: ComponentProps<"a">) {
  return <a {...props}>{children}</a>;
}
