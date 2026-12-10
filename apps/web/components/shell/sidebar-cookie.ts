// The docked sidebar's open or closed choice (DESIGN.md section 7), kept in a cookie so the
// server layouts render the sidebar the way the person left it, with no flash after load. Not a
// "use client" module: the server layouts import it too.

export const SIDEBAR_COOKIE = "sl-sidebar";

/** A year, in seconds. */
export const SIDEBAR_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** Open unless the cookie says "closed" (no cookie, or anything else, is open). */
export function sidebarOpenFromCookie(value: string | null | undefined): boolean {
  return value !== "closed";
}

/** The cookie's value in a `document.cookie` string, or null when it is not set. */
export function readSidebarCookie(cookies: string): string | null {
  for (const part of cookies.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SIDEBAR_COOKIE) return rest.join("=");
  }
  return null;
}

/** The `document.cookie` assignment that keeps the choice: SameSite=Lax, a year, the whole site. */
export function sidebarCookieString(open: boolean, secure: boolean): string {
  return `${SIDEBAR_COOKIE}=${open ? "open" : "closed"}; Path=/; Max-Age=${SIDEBAR_COOKIE_MAX_AGE}; SameSite=Lax${secure ? "; Secure" : ""}`;
}
